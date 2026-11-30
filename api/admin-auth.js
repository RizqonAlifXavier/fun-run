import { processAdminAuthAction, processAdminSessionCheck } from '../server/adminAuthCore.mjs'

/**
 * Vercel Serverless Function: GET & POST /api/admin-auth
 *
 * Verifies Admin PIN strictly on the server against `process.env.ADMIN_PIN`
 * and issues an HMAC-SHA256 signed `HttpOnly; SameSite=Strict; Secure` cookie.
 */
export async function GET(request) {
  const result = processAdminSessionCheck(process.env, {
    headers: request.headers,
    requestUrl: request.url,
  })
  return Response.json(result.payload, {
    status: result.status,
    headers: result.headers,
  })
}

export async function POST(request) {
  const contentType = String(request.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return Response.json(
      { ok: false, configured: true, authenticated: false, error: 'Content-Type harus application/json.' },
      { status: 415, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  let body = {}
  try {
    body = await request.json()
  } catch {
    return Response.json(
      { ok: false, configured: true, authenticated: false, error: 'Payload JSON tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const result = processAdminAuthAction(process.env, body, {
    headers: request.headers,
    requestUrl: request.url,
  })
  return Response.json(result.payload, {
    status: result.status,
    headers: result.headers,
  })
}
