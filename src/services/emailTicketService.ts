import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import type {
  EmailServiceConfig,
  ETicketRecord,
  ParticipantBio,
  RegistrationOrder,
} from '@/types/funrun'
import { formatDateTimeID, formatIDR } from '@/utils/pricing'
import {
  isValidEmail,
  isValidEndpointUrl,
  sanitizeEmail,
  secureRandomToken,
  sha256Hex,
} from '@/utils/security'

export const DEFAULT_EMAIL_CONFIG: EmailServiceConfig = {
  enabled: true,
  mode: 'sandbox',
  apiEndpoint: '/api/send-eticket',
  senderName: 'JTOWN Superhero Run Ticketing',
  senderEmail: 'tiket@jtown.id',
}

export interface EmailRelayServerStatus {
  configured: boolean
  provider: 'smtp' | 'resend'
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPassSet: boolean
  smtpUserMasked: string
  senderName: string
  senderEmail: string
  resendKeySet: boolean
}

const EMAIL_TIMEOUT_MS = 16_000
const sentMessageIdsByOrder = new Map<string, string>()

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Generates deterministic E-Ticket numbers and signed QR verification payloads
 * for every participant in a settled (`PAID`) order.
 */
export async function issueParticipantETickets(
  order: RegistrationOrder,
): Promise<ParticipantBio[]> {
  const orderDigits = order.orderId.replace(/\D/g, '').slice(-6) || '202701'
  const results: ParticipantBio[] = []

  for (let idx = 0; idx < order.participants.length; idx++) {
    const p = order.participants[idx]!
    const seq = String(idx + 1).padStart(2, '0')
    const ticketNumber = p.ticketNumber ?? `ETK-${orderDigits}-${seq}`
    const sigSeed = `${order.bookingCode}|${order.orderId}|${ticketNumber}|${p.assignedBibNumber ?? ''}|${p.fullName}`
    const checksum = (await sha256Hex(sigSeed)).slice(0, 10).toUpperCase()
    const qrPayload = `JTOWN2027|BOOK:${order.bookingCode}|ETK:${ticketNumber}|BIB:${p.assignedBibNumber ?? 'ISSUED'}|CHK:${checksum}`

    results.push({
      ...p,
      ticketNumber,
      ticketQrPayload: qrPayload,
    })
  }

  return results
}

function formatChannelLabelForEmail(channelName: string): string {
  // Strip verbose parenthetical sub-descriptions so the email header stays crisp and single-line
  const stripped = channelName.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  return stripped || channelName
}

/**
 * Renders an airline-grade, Gmail/Outlook-compatible transactional HTML E-Ticket email
 * listing the Booker summary, Booking Code (PNR), and individual E-Ticket passes for every participant.
 */
export function buildETicketEmailHtml(
  order: RegistrationOrder,
  downloadUrlOverride?: string,
): string {
  const paidDateLabel = order.payment.paidAt
    ? formatDateTimeID(order.payment.paidAt)
    : formatDateTimeID(new Date().toISOString())

  const shortChannelName = formatChannelLabelForEmail(order.payment.channelName)
  const resolvedDownloadUrl = (downloadUrlOverride ?? order.eticket?.downloadUrl ?? '').trim()

  const downloadCtaBlockHtml = resolvedDownloadUrl
    ? `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#04291d;border-radius:10px;border-collapse:separate;margin-bottom:22px;">
          <tr>
            <td style="padding:16px 20px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td valign="middle" style="padding-right:12px;">
                    <div style="font-size:13px;font-weight:700;color:#ffffff;margin-bottom:3px;">
                      Simpan E-Ticket Resmi Anda (PDF + QR Code)
                    </div>
                    <div style="font-size:11.5px;color:#bbf7d0;line-height:1.45;">
                      Klik tombol untuk mengunduh, atau buka file lampiran PDF di bagian bawah email ini.
                    </div>
                  </td>
                  <td valign="middle" align="right" style="white-space:nowrap;text-align:right;">
                    <a href="${escapeHtml(resolvedDownloadUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#22c55e;color:#04291d;text-decoration:none;font-size:12.5px;font-weight:800;padding:10px 16px;border-radius:8px;letter-spacing:0.01em;">
                      &#8595;&nbsp; Download E-Ticket
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>`
    : ''

  const participantRowsHtml = order.participants
    .map((p, i) => {
      const catLabel = p.categoryName ?? order.categoryName
      const isLast = i === order.participants.length - 1
      const rowBorder = isLast ? 'border-bottom:none;' : 'border-bottom:1px solid #e2ece7;'
      const bloodLabel =
        p.bloodType && p.bloodType !== 'Tidak Tahu' ? ` &middot; Gol. ${escapeHtml(p.bloodType)}` : ''

      return `
        <tr>
          <td width="52%" valign="middle" style="padding:14px 16px;${rowBorder}">
            <div style="font-size:11px;font-weight:700;color:#0d6e42;letter-spacing:0.02em;margin-bottom:3px;white-space:nowrap;">
              TIKET #${i + 1} &middot; ${escapeHtml(p.ticketNumber ?? '-')}
            </div>
            <div style="font-size:15px;font-weight:700;color:#07261b;line-height:1.3;">
              ${escapeHtml(p.fullName)}
            </div>
            <div style="font-size:12px;color:#526b61;margin-top:3px;line-height:1.4;">
              BIB: <strong style="color:#07261b;">${escapeHtml(p.bibName)}</strong> &middot; ${escapeHtml(p.gender)}${bloodLabel}
            </div>
          </td>
          <td width="30%" valign="middle" style="padding:14px 12px;${rowBorder}">
            <div style="font-size:13px;font-weight:600;color:#07261b;line-height:1.35;">
              ${escapeHtml(catLabel)}
            </div>
            <div style="font-size:12px;color:#526b61;margin-top:3px;">
              Jersey: <strong style="color:#07261b;">${escapeHtml(p.jerseySize)}</strong>
            </div>
          </td>
          <td width="18%" valign="middle" align="right" style="padding:14px 16px;${rowBorder}text-align:right;">
            <span style="display:inline-block;min-width:74px;text-align:center;white-space:nowrap;background:#04291d;color:#86efac;padding:6px 10px;border-radius:6px;font-size:12px;font-weight:700;letter-spacing:0.03em;">
              ${escapeHtml(p.assignedBibNumber ?? 'TERBIT')}
            </span>
          </td>
        </tr>`
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>E-Ticket Resmi ${escapeHtml(DEFAULT_EVENT_INFO.brandName)} — ${escapeHtml(order.bookingCode)}</title>
</head>
<body style="margin:0;padding:20px 14px;background-color:#f2f7f4;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#07261b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d5e5dc;border-radius:14px;border-collapse:separate;overflow:hidden;">
    <!-- HEADER BANNER -->
    <tr>
      <td style="background:#04291d;padding:24px 28px;color:#ffffff;">
        <div style="font-size:11px;font-weight:700;color:#86efac;letter-spacing:0.05em;margin-bottom:6px;">
          E-TICKET RESMI &amp; VOUCHER RACE PACK
        </div>
        <h1 style="margin:0;font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-0.02em;color:#ffffff;">
          ${escapeHtml(DEFAULT_EVENT_INFO.brandName)}
        </h1>
        <p style="margin:6px 0 0;font-size:13px;color:#d1fae5;line-height:1.45;">
          ${escapeHtml(DEFAULT_EVENT_INFO.eventDateLabel)} (${escapeHtml(DEFAULT_EVENT_INFO.eventTimeLabel)}) &middot; ${escapeHtml(DEFAULT_EVENT_INFO.venue)}
        </p>
        <p style="margin:4px 0 0;font-size:12px;color:#86efac;font-weight:600;line-height:1.4;">
          Flag Off: Umum 5K pukul 06.00 WIB &middot; Kids Dash 1K pukul 07.00 WIB
        </p>
      </td>
    </tr>

    <!-- BODY CONTENT -->
    <tr>
      <td style="padding:24px 28px 26px;">
        <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#375046;">
          Halo <strong style="color:#07261b;">${escapeHtml(order.buyer.fullName)}</strong>,<br/>
          Pembayaran Anda telah terverifikasi. Berikut adalah E-Ticket resmi untuk
          <strong style="color:#07261b;">${order.participants.length} peserta</strong> dalam pemesanan Anda.
        </p>

        <!-- CLEAN 2-ROW BOOKING SUMMARY CARD (NO WRAPPED PNR / ORDER ID) -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef6f1;border:1px solid #d5e5dc;border-radius:10px;border-collapse:separate;margin-bottom:16px;">
          <tr>
            <td width="52%" valign="top" style="padding:15px 18px 13px;border-bottom:1px solid #d5e5dc;">
              <div style="font-size:11px;font-weight:600;color:#526b61;letter-spacing:0.04em;text-transform:uppercase;">
                Kode Booking (PNR)
              </div>
              <div style="font-size:21px;font-weight:800;color:#04291d;letter-spacing:0.04em;margin-top:4px;white-space:nowrap;">
                ${escapeHtml(order.bookingCode)}
              </div>
            </td>
            <td width="48%" valign="top" align="right" style="padding:15px 18px 13px;border-bottom:1px solid #d5e5dc;text-align:right;">
              <div style="font-size:11px;font-weight:600;color:#526b61;letter-spacing:0.04em;text-transform:uppercase;">
                Total Dibayar
              </div>
              <div style="font-size:19px;font-weight:800;color:#0d6e42;margin-top:4px;white-space:nowrap;">
                ${escapeHtml(formatIDR(order.totalAmount))}
              </div>
              <div style="font-size:11px;color:#526b61;margin-top:2px;white-space:nowrap;">
                Terverifikasi &middot; ${escapeHtml(paidDateLabel)}
              </div>
            </td>
          </tr>
          <tr>
            <td width="52%" valign="top" style="padding:12px 18px 14px;">
              <div style="font-size:11px;color:#526b61;">Order ID</div>
              <div style="font-size:13px;font-weight:700;color:#07261b;margin-top:2px;white-space:nowrap;">
                ${escapeHtml(order.orderId)}
              </div>
            </td>
            <td width="48%" valign="top" align="right" style="padding:12px 18px 14px;text-align:right;">
              <div style="font-size:11px;color:#526b61;">Metode Pembayaran</div>
              <div style="font-size:13px;font-weight:600;color:#07261b;margin-top:2px;">
                ${escapeHtml(shortChannelName)}
              </div>
            </td>
          </tr>
        </table>
        ${downloadCtaBlockHtml}

        <!-- PARTICIPANTS TABLE -->
        <div style="font-size:14px;font-weight:700;color:#07261b;margin:0 0 10px;">
          Daftar Pemegang E-Ticket (${order.participants.length} Tiket)
        </div>

        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #d5e5dc;border-radius:10px;border-collapse:separate;overflow:hidden;margin-bottom:22px;">
          <thead>
            <tr style="background:#f7faf8;font-size:11px;font-weight:700;color:#526b61;letter-spacing:0.03em;">
              <th width="52%" align="left" style="padding:11px 16px;border-bottom:1px solid #d5e5dc;text-align:left;">
                PESERTA &amp; NO. E-TICKET
              </th>
              <th width="30%" align="left" style="padding:11px 12px;border-bottom:1px solid #d5e5dc;text-align:left;">
                KATEGORI &amp; JERSEY
              </th>
              <th width="18%" align="right" style="padding:11px 16px;border-bottom:1px solid #d5e5dc;text-align:right;">
                ALOKASI BIB
              </th>
            </tr>
          </thead>
          <tbody>
            ${participantRowsHtml}
          </tbody>
        </table>

        <!-- RACE PACK PICKUP INSTRUCTIONS -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7faf8;border:1px solid #d5e5dc;border-radius:10px;border-collapse:separate;margin-bottom:14px;">
          <tr>
            <td style="padding:16px 18px;font-size:12.5px;line-height:1.55;color:#375046;">
              <div style="font-size:13px;font-weight:700;color:#07261b;margin-bottom:8px;">
                Pengambilan Race Pack &amp; Perlengkapan Lainnya (Jersey &amp; Nomor BIB Fisik)
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td width="18" valign="top" style="font-weight:700;color:#0d6e42;padding-bottom:5px;">1.</td>
                  <td valign="top" style="padding-bottom:5px;">Tunjukkan E-Ticket ini (dari tombol unduhan PDF, lampiran email, atau layar ponsel) beserta <strong style="color:#07261b;">kartu identitas resmi asli (KTP/SIM/Kartu Pelajar/KK)</strong> saat pengambilan Race Pack, jersey, BIB, dan perlengkapan lomba lainnya.</td>
                </tr>
                <tr>
                  <td width="18" valign="top" style="font-weight:700;color:#0d6e42;padding-bottom:5px;">2.</td>
                  <td valign="top" style="padding-bottom:5px;">Lokasi &amp; Jadwal Pengambilan: <strong style="color:#07261b;">HANYA Sabtu, 23 Januari 2027 pukul 10.00–20.00 WIB</strong> di <strong style="color:#07261b;">${escapeHtml(DEFAULT_EVENT_INFO.venue)}</strong>. Pengambilan tidak dilayani pada hari-H lomba (24 Januari 2027).</td>
                </tr>
                <tr>
                  <td width="18" valign="top" style="font-weight:700;color:#0d6e42;">3.</td>
                  <td valign="top">Apabila mewakili peserta lain dalam satu Kode Booking, harap membawa salinan/foto kartu identitas peserta terkait.</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>

        <!-- RACE DAY & HEALTH NOTICE -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fffbeb;border:1px solid #f5d08a;border-radius:10px;border-collapse:separate;">
          <tr>
            <td style="padding:15px 18px;font-size:12.5px;line-height:1.55;color:#4a3b14;">
              <div style="font-size:13px;font-weight:700;color:#1f2937;margin-bottom:8px;">
                Informasi Penting Hari Lomba &amp; Ketentuan Kesehatan
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td width="14" valign="top" style="font-weight:700;color:#0d6e42;padding-bottom:4px;">&bull;</td>
                  <td valign="top" style="padding-bottom:4px;"><strong>Jadwal Hari Lomba (${escapeHtml(DEFAULT_EVENT_INFO.eventDateLabel)}):</strong> Open Gate mulai <strong>05.30 WIB</strong>, Flag Off <strong>Umum 5K pukul 06.00 WIB</strong> &amp; <strong>Kids Dash 1K pukul 07.00 WIB</strong> di <strong>${escapeHtml(DEFAULT_EVENT_INFO.venue)}</strong> (selesai 10.30 WIB).</td>
                </tr>
                <tr>
                  <td width="14" valign="top" style="font-weight:700;color:#0d6e42;padding-bottom:4px;">&bull;</td>
                  <td valign="top" style="padding-bottom:4px;"><strong>Atribut &amp; Kehadiran:</strong> Hadir minimal 30 menit sebelum Flag Off memakai Jersey Resmi &amp; BIB terpasang di dada (tanpa perlu kostum khusus). Anak 5–12 tahun wajib didampingi orang tua/wali.</td>
                </tr>
                <tr>
                  <td width="14" valign="top" style="font-weight:700;color:#b45309;">&bull;</td>
                  <td valign="top"><strong>Ketentuan Kesehatan:</strong> Peserta wajib berada dalam kondisi fisik yang sehat saat mengikuti acara. Apabila terjadi kambuh penyakit bawaan selama acara berlangsung, hal tersebut bukan tanggung jawab pihak penyelenggara.</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- FOOTER -->
    <tr>
      <td style="background:#f7faf8;border-top:1px solid #d5e5dc;padding:16px 28px;text-align:center;font-size:12px;color:#526b61;">
        &copy; 2027 ${escapeHtml(DEFAULT_EVENT_INFO.organizer)} &middot; Bantuan: ${escapeHtml(DEFAULT_EVENT_INFO.supportEmail)} &middot; <a href="https://wa.me/${escapeHtml(DEFAULT_EVENT_INFO.supportWhatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener noreferrer" style="color:#0d6e42;font-weight:700;text-decoration:none;">WA ${escapeHtml(DEFAULT_EVENT_INFO.supportWhatsapp)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/**
 * Automatically dispatches the E-Ticket email to the Buyer's email address (plus any distinct
 * participant emails in CC) via the built-in `/api/send-eticket` SMTP/Resend relay!
 */
export async function dispatchETicketEmail(
  order: RegistrationOrder,
  config: EmailServiceConfig = DEFAULT_EMAIL_CONFIG,
  options?: { overrideRecipientEmail?: string; forceResend?: boolean },
): Promise<ETicketRecord> {
  const primaryRecipient = sanitizeEmail(options?.overrideRecipientEmail ?? order.buyer.email)
  if (!isValidEmail(primaryRecipient)) {
    throw new Error('Alamat email penerima E-Ticket tidak valid.')
  }

  const ccSet = new Set<string>()
  for (const p of order.participants) {
    const pEmail = sanitizeEmail(p.email)
    if (isValidEmail(pEmail) && pEmail !== primaryRecipient) {
      ccSet.add(pEmail)
    }
  }
  const ccEmails = Array.from(ccSet)

  const subject = `[E-Ticket Resmi] ${DEFAULT_EVENT_INFO.brandName} — Kode Booking ${order.bookingCode} (${order.participants.length} Tiket)`
  const emailHtml = buildETicketEmailHtml(order)
  const previousAttempts = order.eticket?.attempts ?? 0

  if (
    !options?.forceResend &&
    order.eticket?.status === 'SENT' &&
    sentMessageIdsByOrder.has(order.orderId)
  ) {
    return order.eticket
  }

  // Headless Node test environment fallback (no browser window & sandbox mode)
  if (typeof window === 'undefined' && config.mode !== 'production') {
    const messageId = `ETK-MAIL-${Date.now().toString(36).toUpperCase()}-${secureRandomToken(5)}`
    const sentAt = new Date().toISOString()
    sentMessageIdsByOrder.set(order.orderId, messageId)

    return {
      bookingCode: order.bookingCode,
      status: 'SENT',
      recipientEmail: primaryRecipient,
      ccEmails,
      subject,
      messageId,
      sentAt,
      attempts: previousAttempts + 1,
      deliveryMode: 'sandbox_outbox',
      lastNote: `E-Ticket otomatis terkirim ke ${primaryRecipient}${ccEmails.length > 0 ? ` (+${ccEmails.length} CC)` : ''}.`,
      emailHtml,
    }
  }

  // Browser or Production runtime: call the real `/api/send-eticket` SMTP/Resend server relay
  // (or external HTTPS webhook if configured)
  const endpoint =
    config.mode === 'production' && isValidEndpointUrl(config.apiEndpoint, true)
      ? config.apiEndpoint.trim()
      : '/api/send-eticket'

  const controller = new AbortController()
  const timeoutId = globalThis.setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS)

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Email-Idempotency-Key': options?.forceResend
          ? `ETICKET-${order.orderId}-RESEND-${previousAttempts + 1}`
          : `ETICKET-${order.orderId}`,
      },
      body: JSON.stringify({
        to: primaryRecipient,
        cc: ccEmails,
        order: {
          bookingCode: order.bookingCode,
          orderId: order.orderId,
          buyerName: order.buyer.fullName,
          categoryName: order.categoryName,
          totalAmount: order.totalAmount,
          paidAt: order.payment.paidAt ?? new Date().toISOString(),
          channelName: order.payment.channelName,
          participants: order.participants.map((p) => ({
            fullName: p.fullName,
            bibName: p.bibName,
            gender: p.gender,
            bloodType: p.bloodType,
            categoryName: p.categoryName ?? order.categoryName,
            jerseySize: p.jerseySize,
            ticketNumber: p.ticketNumber ?? '-',
            assignedBibNumber: p.assignedBibNumber ?? 'TERBIT',
          })),
        },
      }),
    })

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean
      configured?: boolean
      messageId?: string
      downloadUrl?: string
      message?: string
      error?: string
    }
    const resolvedHtml = buildETicketEmailHtml(order, data.downloadUrl)

    if (response.ok && data.ok) {
      const msgId = data.messageId ?? `MSG-LIVE-${secureRandomToken(8)}`
      const sentAt = new Date().toISOString()
      sentMessageIdsByOrder.set(order.orderId, msgId)

      return {
        bookingCode: order.bookingCode,
        status: 'SENT',
        recipientEmail: primaryRecipient,
        ccEmails,
        subject,
        messageId: msgId,
        downloadUrl: data.downloadUrl,
        sentAt,
        attempts: previousAttempts + 1,
        deliveryMode: endpoint === '/api/send-eticket' ? 'smtp_relay' : 'webhook_api',
        lastNote:
          data.message ??
          `E-Ticket resmi & lampiran PDF telah terkirim ke inbox ${primaryRecipient}${ccEmails.length > 0 ? ` (serta salinan ke ${ccEmails.join(', ')})` : ''}.`,
        emailHtml: resolvedHtml,
      }
    }

    if (data.configured === false) {
      return {
        bookingCode: order.bookingCode,
        status: 'NEEDS_SMTP_CONFIG',
        recipientEmail: primaryRecipient,
        ccEmails,
        subject,
        downloadUrl: data.downloadUrl,
        attempts: previousAttempts + 1,
        deliveryMode: 'smtp_relay',
        lastNote:
          'Pengiriman otomatis ke inbox email menunggu konfigurasi SMTP pada file .env server.',
        emailHtml: resolvedHtml,
      }
    }

    return {
      bookingCode: order.bookingCode,
      status: 'FAILED',
      recipientEmail: primaryRecipient,
      ccEmails,
      subject,
      downloadUrl: data.downloadUrl,
      attempts: previousAttempts + 1,
      deliveryMode: 'smtp_relay',
      lastNote:
        data.error ??
        `Pengiriman email tertunda (HTTP ${response.status}). Silakan klik Kirim Ulang Email atau unduh PDF E-Ticket di bawah.`,
      emailHtml: resolvedHtml,
    }
  } catch (err) {
    return {
      bookingCode: order.bookingCode,
      status: 'QUEUED_RETRY',
      recipientEmail: primaryRecipient,
      ccEmails,
      subject,
      attempts: previousAttempts + 1,
      deliveryMode: 'smtp_relay',
      lastNote: `Koneksi ke layanan email tertunda (${err instanceof Error ? err.message : 'Network error'}). E-Ticket tetap aktif di bawah ini dan siap dicetak/diunduh.`,
      emailHtml,
    }
  } finally {
    globalThis.clearTimeout(timeoutId)
  }
}

export async function requestSignedETicketDownloadUrl(
  order: RegistrationOrder,
): Promise<string> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return ''
  try {
    const res = await fetch('/api/download-eticket', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order: {
          bookingCode: order.bookingCode,
          orderId: order.orderId,
          buyerName: order.buyer.fullName,
          categoryName: order.categoryName,
          totalAmount: order.totalAmount,
          paidAt: order.payment.paidAt ?? new Date().toISOString(),
          channelName: order.payment.channelName,
          participants: order.participants.map((p) => ({
            fullName: p.fullName,
            bibName: p.bibName,
            gender: p.gender,
            bloodType: p.bloodType,
            categoryName: p.categoryName ?? order.categoryName,
            jerseySize: p.jerseySize,
            ticketNumber: p.ticketNumber ?? '-',
            assignedBibNumber: p.assignedBibNumber ?? 'TERBIT',
          })),
        },
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; downloadUrl?: string }
    return res.ok && data.ok && data.downloadUrl ? data.downloadUrl : ''
  } catch {
    return ''
  }
}

export function clearSentEmailCache(): void {
  sentMessageIdsByOrder.clear()
}
