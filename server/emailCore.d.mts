import type { HeaderSource } from './securityGuard.mjs'

export interface ServerEmailCredentials {
  provider: 'smtp' | 'resend'
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string
  senderName: string
  senderEmail: string
  resendApiKey: string
}

export interface EmailAttachment {
  filename: string
  contentType?: string
  content: Buffer
}

export interface OutgoingEmailPayload {
  to: string
  cc?: string[]
  subject: string
  html: string
  attachment?: EmailAttachment
}

export interface ServerETicketParticipant {
  fullName: string
  bibName: string
  gender: 'Laki-laki' | 'Perempuan'
  bloodType: string
  categoryName: string
  jerseySize: string
  ticketNumber: string
  assignedBibNumber: string
}

export interface ServerETicketOrder {
  bookingCode: string
  orderId: string
  buyerName: string
  totalAmount: number
  paidAt: string
  channelName: string
  participants: ServerETicketParticipant[]
}

export interface ProcessEmailMeta {
  headers?: HeaderSource
  remoteAddress?: string
}

export interface ProcessEmailResult {
  status: number
  headers: Record<string, string>
  payload: {
    ok: boolean
    configured: boolean
    messageId?: string
    downloadUrl?: string
    message?: string
    error?: string
  }
}

export function parseServerEmailConfig(
  env?: Record<string, string | undefined>,
): ServerEmailCredentials
export function isEmailRelayConfigured(cfg: ServerEmailCredentials): boolean
export function validateAndNormalizeETicketOrder(
  rawOrder: unknown,
): { ok: true; order: ServerETicketOrder } | { ok: false; error: string }
export function renderServerETicketHtml(order: ServerETicketOrder, downloadUrl?: string): string
export function sendViaSmtp(
  cfg: ServerEmailCredentials,
  mail: OutgoingEmailPayload,
): Promise<{ messageId: string }>
export function sendViaResend(
  cfg: ServerEmailCredentials,
  mail: OutgoingEmailPayload,
): Promise<{ messageId: string }>
export function dispatchTrustedServerETicketEmail(
  env: Record<string, string | undefined>,
  body: Record<string, unknown>,
  meta?: ProcessEmailMeta,
): Promise<ProcessEmailResult>
export function processSendETicketRequest(
  env: Record<string, string | undefined>,
  body: Record<string, unknown>,
  meta?: ProcessEmailMeta,
): Promise<ProcessEmailResult>
