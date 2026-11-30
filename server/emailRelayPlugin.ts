import type { IncomingMessage, ServerResponse } from 'node:http'
import { loadEnv, type Plugin } from 'vite'
import { processAdminAuthAction, processAdminSessionCheck } from './adminAuthCore.mjs'
import { processSendETicketRequest } from './emailCore.mjs'

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf-8')
      if (raw.length > 500_000) {
        reject(new Error('Payload terlalu besar'))
      }
    })
    req.on('end', () => {
      try {
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {})
      } catch {
        reject(new Error('JSON tidak valid'))
      }
    })
    req.on('error', reject)
  })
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

function attachApiMiddleware(
  rootDir: string,
  middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void
  },
): void {
  middlewares.use(async (req, res, next) => {
    const url = req.url?.split('?')[0] ?? ''
    if (url !== '/api/send-eticket' && url !== '/api/admin-auth') {
      next()
      return
    }

    const env = loadEnv('', rootDir, '')
    const remoteAddress = req.socket?.remoteAddress ?? '127.0.0.1'

    if (url === '/api/admin-auth') {
      if (req.method === 'GET') {
        const result = processAdminSessionCheck(env, {
          headers: req.headers,
          remoteAddress,
          requestUrl: req.url ?? '',
        })
        sendJson(res, result.status, result.payload, result.headers)
        return
      }

      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req)
          const result = processAdminAuthAction(env, body, {
            headers: req.headers,
            remoteAddress,
            requestUrl: req.url ?? '',
          })
          sendJson(res, result.status, result.payload, result.headers)
        } catch (err) {
          sendJson(res, 400, {
            ok: false,
            configured: true,
            authenticated: false,
            error: err instanceof Error ? err.message : 'Payload tidak valid.',
          })
        }
        return
      }

      sendJson(res, 405, { ok: false, error: 'Method not allowed' })
      return
    }

    // POST /api/send-eticket (Hardened server-side template renderer)
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' })
      return
    }

    try {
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
        error: err instanceof Error ? err.message : 'Gagal mengirim email melalui server.',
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
