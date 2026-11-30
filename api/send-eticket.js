import { processSendETicketRequest } from '../server/emailCore.mjs'

/**
 * Vercel Serverless Function: POST /api/send-eticket
 *
 * Hardened against Open Email Relay abuse:
 * - Requires same-origin request (Origin/Referer matching Host or ALLOWED_ORIGINS)
 * - Accepts ONLY structured E-Ticket order payloads (raw HTML/subject ignored)
 * - Renders official E-Ticket HTML strictly on the server
 * - Applies per-IP & per-Order sliding-window rate limits
 */
export async function POST(request) {
  const contentType = String(request.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json')) {
    return Response.json(
      { ok: false, configured: true, error: 'Content-Type harus application/json.' },
      { status: 415 },
    )
  }

  let body = {}
  try {
    body = await request.json()
  } catch {
    return Response.json(
      { ok: false, configured: true, error: 'Payload JSON tidak valid.' },
      { status: 400 },
    )
  }

  try {
    const result = await processSendETicketRequest(process.env, body, {
      headers: request.headers,
    })
    return Response.json(result.payload, {
      status: result.status,
      headers: {
        'Cache-Control': 'no-store',
        ...(result.headers ?? {}),
      },
    })
  } catch (err) {
    return Response.json(
      {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Gagal mengirim email melalui server.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export async function GET() {
  return Response.json(
    { ok: false, error: 'Method not allowed' },
    { status: 405, headers: { 'Cache-Control': 'no-store' } },
  )
}
