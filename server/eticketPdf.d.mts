import type { ServerETicketOrder } from './emailCore.mjs'
import type { HeaderSource } from './securityGuard.mjs'

export function createETicketDownloadToken(
  order: ServerETicketOrder,
  env?: Record<string, string | undefined>,
  nowMs?: number,
): string

export function verifyETicketDownloadToken(
  token: string,
  env?: Record<string, string | undefined>,
  nowMs?: number,
): { ok: true; order: ServerETicketOrder } | { ok: false; error: string }

export function generateServerQrMatrix(payload: string): boolean[][]

export function generateETicketPdfBuffer(order: ServerETicketOrder): Buffer

export function processDownloadETicketRequest(
  env: Record<string, string | undefined>,
  tokenParam: string,
  meta?: { headers?: HeaderSource; remoteAddress?: string },
): {
  status: number
  headers: Record<string, string>
  body: Buffer
}
