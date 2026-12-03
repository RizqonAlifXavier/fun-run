import { validateAndNormalizeETicketOrder } from '../server/emailCore.mjs'
import {
  createETicketDownloadToken,
  processDownloadETicketRequest,
} from '../server/eticketPdf.mjs'
import { isHttpsRequest, verifySameOriginRequest } from '../server/securityGuard.mjs'

/**
 * Vercel Serverless Function:
 * - GET  /api/download-eticket?token=... -> Verifies HMAC token & downloads official PDF E-Ticket
 * - POST /api/download-eticket           -> Issues a signed PDF download URL for same-origin preview
 */
export async function GET(request) {
  const url = new URL(request.url)
  const token = url.searchParams.get('token') ?? ''
  const result = processDownloadETicketRequest(process.env, token, {
    headers: request.headers,
  })
  return new Response(result.body, {
    status: result.status,
    headers: result.headers,
  })
}

export async function POST(request) {
  const originCheck = verifySameOriginRequest(request.headers, process.env)
  if (!originCheck.ok) {
    return Response.json(
      { ok: false, error: originCheck.error },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  let body = {}
  try {
    body = await request.json()
  } catch {
    return Response.json(
      { ok: false, error: 'Payload JSON tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const validated = validateAndNormalizeETicketOrder(body?.order)
  if (!validated.ok) {
    return Response.json(
      { ok: false, error: validated.error },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const token = createETicketDownloadToken(validated.order, process.env)
  if (!token) {
    return Response.json(
      { ok: false, error: 'Kunci penandatangan server belum dikonfigurasi.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const proto = isHttpsRequest(request.headers, process.env, request.url) ? 'https' : 'http'
  const host =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    new URL(request.url).host
  const downloadUrl = `${proto}://${host}/api/download-eticket?token=${encodeURIComponent(token)}`

  return Response.json(
    { ok: true, downloadUrl },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  )
}
