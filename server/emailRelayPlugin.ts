import type { IncomingMessage, ServerResponse } from 'node:http'
import { loadEnv, type Plugin } from 'vite'
import { processAdminAuthAction, processAdminSessionCheck } from './adminAuthCore.mjs'
import { processSendETicketRequest, validateAndNormalizeETicketOrder } from './emailCore.mjs'
import {
  createETicketDownloadToken,
  processDownloadETicketRequest,
} from './eticketPdf.mjs'
import { isHttpsRequest, verifySameOriginRequest } from './securityGuard.mjs'
import {
  handleAdminOrdersGet,
  handleAdminOrdersPost,
  handleTicketsGet,
  handleTicketsPost,
} from './ticketApiHandlers.mjs'

const MAX_BODY_BYTES = 4_000_000

function readRawBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload terlalu besar'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = (await readRawBody(req)).toString('utf-8')
  try {
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
  } catch {
    throw new Error('JSON tidak valid')
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  for (const [key, value] of Object.entries(extraHeaders)) {
    res.setHeader(key, value)
  }
  res.end(JSON.stringify(payload))
}

/** Converts a Node request into a Fetch `Request` so the same handlers run on Vite and Vercel. */
async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const host = String(req.headers.host ?? 'localhost:5173')
  const url = `http://${host}${req.url ?? '/'}`
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) headers.set(key, value.join(', '))
    else if (typeof value === 'string') headers.set(key, value)
  }
  const method = req.method ?? 'GET'
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers })
  }
  const body = await readRawBody(req)
  return new Request(url, { method, headers, body })
}

async function sendWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status
  response.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(Buffer.from(await response.arrayBuffer()))
}

const API_PATHS = new Set([
  '/api/send-eticket',
  '/api/admin-auth',
  '/api/download-eticket',
  '/api/tickets',
  '/api/admin-orders',
])

function attachApiMiddleware(
  rootDir: string,
  middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void
  },
): void {
  middlewares.use(async (req, res, next) => {
    const rawUrl = req.url ?? ''
    const pathname = rawUrl.split('?')[0] ?? ''

    if (!API_PATHS.has(pathname)) {
      next()
      return
    }

    const env = loadEnv('', rootDir, '')
    const remoteAddress = req.socket?.remoteAddress ?? '127.0.0.1'

    try {
      // 1. Ticket War public API & Admin orders API (shared with Vercel handlers)
      if (pathname === '/api/tickets' || pathname === '/api/admin-orders') {
        const webReq = await toWebRequest(req)
        let response: Response
        if (pathname === '/api/tickets') {
          if (req.method === 'GET') response = await handleTicketsGet(webReq, env)
          else if (req.method === 'POST') response = await handleTicketsPost(webReq, env)
          else response = Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 })
        } else if (req.method === 'GET') {
          response = await handleAdminOrdersGet(webReq, env)
        } else if (req.method === 'POST') {
          response = await handleAdminOrdersPost(webReq, env)
        } else {
          response = Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 })
        }
        await sendWebResponse(res, response)
        return
      }

      // 2. /api/download-eticket (GET downloads signed PDF; POST issues signed URL for preview)
      if (pathname === '/api/download-eticket') {
        if (req.method === 'GET') {
          const queryIdx = rawUrl.indexOf('?')
          const params = new URLSearchParams(queryIdx >= 0 ? rawUrl.slice(queryIdx + 1) : '')
          const token = params.get('token') ?? ''
          const result = processDownloadETicketRequest(env, token, {
            headers: req.headers,
            remoteAddress,
          })
          res.statusCode = result.status
          for (const [key, value] of Object.entries(result.headers)) {
            res.setHeader(key, value)
          }
          res.end(result.body)
          return
        }

        if (req.method === 'POST') {
          const originCheck = verifySameOriginRequest(req.headers, env)
          if (!originCheck.ok) {
            sendJson(res, 403, { ok: false, error: originCheck.error })
            return
          }
          const body = await readJsonBody(req)
          const validated = validateAndNormalizeETicketOrder(body.order)
          if (!validated.ok) {
            sendJson(res, 400, { ok: false, error: validated.error })
            return
          }
          const token = createETicketDownloadToken(validated.order, env)
          if (!token) {
            sendJson(res, 503, { ok: false, error: 'Kunci server belum dikonfigurasi.' })
            return
          }
          const proto = isHttpsRequest(req.headers, env, rawUrl) ? 'https' : 'http'
          const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost:5173')
          const downloadUrl = `${proto}://${host}/api/download-eticket?token=${encodeURIComponent(token)}`
          sendJson(res, 200, { ok: true, downloadUrl })
          return
        }

        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }

      // 3. /api/admin-auth
      if (pathname === '/api/admin-auth') {
        if (req.method === 'GET') {
          const result = processAdminSessionCheck(env, {
            headers: req.headers,
            remoteAddress,
            requestUrl: rawUrl,
          })
          sendJson(res, result.status, result.payload, result.headers)
          return
        }

        if (req.method === 'POST') {
          const body = await readJsonBody(req)
          const result = processAdminAuthAction(env, body, {
            headers: req.headers,
            remoteAddress,
            requestUrl: rawUrl,
          })
          sendJson(res, result.status, result.payload, result.headers)
          return
        }

        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }

      // 4. POST /api/send-eticket
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' })
        return
      }
      const body = await readJsonBody(req)
      const result = await processSendETicketRequest(env, body, {
        headers: req.headers,
        remoteAddress,
      })
      sendJson(res, result.status, result.payload, result.headers)
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Terjadi kesalahan pada server.',
      })
    }
  })
}

export function emailRelayPlugin(): Plugin {
  let rootDir = process.cwd()
  return {
    name: 'jtown-api-middleware',
    configResolved(resolved) {
      rootDir = resolved.root
    },
    configureServer(server) {
      attachApiMiddleware(rootDir, server.middlewares)
    },
    configurePreviewServer(server) {
      attachApiMiddleware(rootDir, server.middlewares)
    },
  }
}
