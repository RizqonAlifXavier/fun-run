import net from 'node:net'
import tls from 'node:tls'
import {
  createETicketDownloadToken,
  generateETicketPdfBuffer,
} from './eticketPdf.mjs'
import {
  checkRateLimit,
  getClientIp,
  getHeader,
  isHttpsRequest,
  verifySameOriginRequest,
} from './securityGuard.mjs'

const SMTP_SOCKET_TIMEOUT_MS = 12_000
const STRICT_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
const BOOKING_CODE_REGEX = /^JTR-[A-Z0-9]{4,12}$/
const ORDER_ID_REGEX = /^JTR-\d{4}-\d{3,6}-[A-Z0-9]{3,8}$/
const URL_PATTERN_REGEX = /(?:https?:\/\/|www\.|javascript:|data:)\S*/gi
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g
const HTML_TAGS_REGEX = /<[^>]*>/g

const EVENT_BRAND = {
  brandName: 'JTOWN SUPERHERO RUN 2027',
  eventDateLabel: 'Minggu, 24 Januari 2027',
  eventTimeLabel: '05.30 – 10.30 WIB',
  flagOffLabel: 'Umum 5K pukul 06.00 WIB · Kids Dash 1K pukul 07.00 WIB',
  venue: 'JTOWN Food & Entertainment Center',
  racePackLocation: 'JTOWN Food & Entertainment Center — Sabtu, 23 Januari 2027 (10.00–20.00 WIB)',
  organizer: 'JTOWN Superhero Run',
  supportEmail: 'info@jtown.id',
  supportWhatsapp: '+62 851-8327-9695',
}

/**
 * Parses SMTP / Resend credentials strictly from server environment variables.
 * Never exposed to client-side bundles or Admin UI.
 */
export function parseServerEmailConfig(env = {}) {
  const resendApiKey = String(env.RESEND_API_KEY ?? '').trim()
  const smtpHost = String(env.SMTP_HOST ?? '').trim() || 'smtp.gmail.com'
  const smtpPort = Number(env.SMTP_PORT) || 465
  const smtpUser = String(env.SMTP_USER ?? '').trim()
  const smtpPass = String(env.SMTP_PASS ?? '').trim()
  const senderName = String(env.SMTP_FROM_NAME ?? '').trim() || 'JTOWN Superhero Run Ticketing'
  const senderEmail =
    String(env.SMTP_FROM_EMAIL ?? '').trim() || smtpUser || 'tiket@jtown.id'

  return {
    provider: resendApiKey ? 'resend' : 'smtp',
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPass,
    senderName,
    senderEmail,
    resendApiKey,
  }
}

export function isEmailRelayConfigured(cfg) {
  if (cfg.provider === 'resend') {
    return Boolean(cfg.resendApiKey && !cfg.resendApiKey.startsWith('re_isi_'))
  }
  const hasRealUser = Boolean(cfg.smtpUser && !cfg.smtpUser.includes('emailanda@'))
  const hasRealPass = Boolean(cfg.smtpPass && !cfg.smtpPass.includes('xxxx'))
  return Boolean(cfg.smtpHost && hasRealUser && hasRealPass)
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Sanitizes text fields used in server-rendered E-Ticket emails.
 * Strips control chars, HTML tags, and URLs/links to prevent phishing smuggling.
 */
function sanitizeEmailField(value, maxLen = 80) {
  if (typeof value !== 'string') return ''
  return value
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(HTML_TAGS_REGEX, '')
    .replace(URL_PATTERN_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

function isValidStrictEmail(raw) {
  if (typeof raw !== 'string') return false
  const clean = raw.replace(CONTROL_CHARS_REGEX, '').trim().toLowerCase()
  return clean.length >= 5 && clean.length <= 120 && STRICT_EMAIL_REGEX.test(clean)
}

function formatIdrServer(amount) {
  const safe = Math.max(0, Math.round(Number(amount) || 0))
  return `Rp ${safe.toLocaleString('id-ID')}`
}

function formatDateTimeIdServer(iso) {
  const date = iso ? new Date(iso) : new Date()
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(date)
}

function formatChannelLabel(channelName) {
  const stripped = channelName.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  return stripped || channelName || 'QRIS Statis Resmi JTOWN'
}

function resolvePublicOrigin(headers, env = {}) {
  const originHeader = getHeader(headers, 'origin')
  if (originHeader) {
    try {
      const parsed = new URL(originHeader)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin
      }
    } catch {
      // fall through
    }
  }

  const host = (getHeader(headers, 'x-forwarded-host') || getHeader(headers, 'host'))
    .split(',')[0]
    .trim()
  if (host) {
    const proto = isHttpsRequest(headers, env) ? 'https' : 'http'
    return `${proto}://${host}`
  }

  return ''
}

/**
 * Strictly validates structured E-Ticket order payload so this endpoint
 * can NEVER be abused as an open HTML / phishing email relay.
 */
export function validateAndNormalizeETicketOrder(rawOrder) {
  if (!rawOrder || typeof rawOrder !== 'object') {
    return { ok: false, error: 'Data pesanan E-Ticket tidak lengkap.' }
  }

  const bookingCode = sanitizeEmailField(rawOrder.bookingCode, 20).toUpperCase()
  if (!BOOKING_CODE_REGEX.test(bookingCode)) {
    return { ok: false, error: 'Format Kode Booking (PNR) tidak valid.' }
  }

  const orderId = sanitizeEmailField(rawOrder.orderId, 32).toUpperCase()
  if (!ORDER_ID_REGEX.test(orderId)) {
    return { ok: false, error: 'Format Order ID tidak valid.' }
  }

  const buyerName = sanitizeEmailField(rawOrder.buyerName, 80)
  if (buyerName.length < 2) {
    return { ok: false, error: 'Nama pemesan tidak valid.' }
  }

  const totalAmount = Number(rawOrder.totalAmount)
  if (!Number.isFinite(totalAmount) || totalAmount < 0 || totalAmount > 50_000_000) {
    return { ok: false, error: 'Nominal pembayaran tidak valid.' }
  }

  const rawParticipants = Array.isArray(rawOrder.participants) ? rawOrder.participants : []
  if (rawParticipants.length < 1 || rawParticipants.length > 10) {
    return { ok: false, error: 'Jumlah peserta harus antara 1 hingga 10 orang.' }
  }

  const defaultCategory = sanitizeEmailField(rawOrder.categoryName, 60) || 'Umum 5K'
  const participants = []
  for (let i = 0; i < rawParticipants.length; i++) {
    const p = rawParticipants[i]
    if (!p || typeof p !== 'object') {
      return { ok: false, error: `Data peserta #${i + 1} tidak valid.` }
    }
    const fullName = sanitizeEmailField(p.fullName, 80)
    if (fullName.length < 2) {
      return { ok: false, error: `Nama peserta #${i + 1} tidak valid.` }
    }
    participants.push({
      fullName,
      bibName:
        sanitizeEmailField(p.bibName, 14).toUpperCase() || fullName.slice(0, 14).toUpperCase(),
      gender: p.gender === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
      bloodType: sanitizeEmailField(p.bloodType, 16) || 'Tidak Tahu',
      categoryName: sanitizeEmailField(p.categoryName, 60) || defaultCategory,
      jerseySize: sanitizeEmailField(p.jerseySize, 16) || '-',
      ticketNumber: sanitizeEmailField(p.ticketNumber, 32).toUpperCase() || '-',
      assignedBibNumber: sanitizeEmailField(p.assignedBibNumber, 20).toUpperCase() || 'TERBIT',
    })
  }

  return {
    ok: true,
    order: {
      bookingCode,
      orderId,
      buyerName,
      totalAmount: Math.round(totalAmount),
      paidAt: typeof rawOrder.paidAt === 'string' ? rawOrder.paidAt : new Date().toISOString(),
      channelName: sanitizeEmailField(rawOrder.channelName, 80) || 'QRIS Statis Resmi JTOWN',
      participants,
    },
  }
}

/**
 * Renders the official JTOWN Superhero Run 2027 HTML E-Ticket strictly on the server,
 * including a 1-click signed PDF E-Ticket download button right inside the email body.
 */
export function renderServerETicketHtml(order, downloadUrl = '') {
  const paidDateLabel = formatDateTimeIdServer(order.paidAt)
  const shortChannelName = formatChannelLabel(order.channelName)

  const downloadCtaBlockHtml = downloadUrl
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
                    <a href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#22c55e;color:#04291d;text-decoration:none;font-size:12.5px;font-weight:800;padding:10px 16px;border-radius:8px;letter-spacing:0.01em;">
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
      const isLast = i === order.participants.length - 1
      const rowBorder = isLast ? 'border-bottom:none;' : 'border-bottom:1px solid #e2ece7;'
      const bloodLabel =
        p.bloodType && p.bloodType !== 'Tidak Tahu' ? ` &middot; Gol. ${escapeHtml(p.bloodType)}` : ''

      return `
        <tr>
          <td width="52%" valign="middle" style="padding:14px 16px;${rowBorder}">
            <div style="font-size:11px;font-weight:700;color:#0d6e42;letter-spacing:0.02em;margin-bottom:3px;white-space:nowrap;">
              TIKET #${i + 1} &middot; ${escapeHtml(p.ticketNumber)}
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
              ${escapeHtml(p.categoryName)}
            </div>
            <div style="font-size:12px;color:#526b61;margin-top:3px;">
              Jersey: <strong style="color:#07261b;">${escapeHtml(p.jerseySize)}</strong>
            </div>
          </td>
          <td width="18%" valign="middle" align="right" style="padding:14px 16px;${rowBorder}text-align:right;">
            <span style="display:inline-block;min-width:74px;text-align:center;white-space:nowrap;background:#04291d;color:#86efac;padding:6px 10px;border-radius:6px;font-size:12px;font-weight:700;letter-spacing:0.03em;">
              ${escapeHtml(p.assignedBibNumber)}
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
  <title>E-Ticket Resmi ${escapeHtml(EVENT_BRAND.brandName)} — ${escapeHtml(order.bookingCode)}</title>
</head>
<body style="margin:0;padding:20px 14px;background-color:#f2f7f4;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#07261b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d5e5dc;border-radius:14px;border-collapse:separate;overflow:hidden;">
    <tr>
      <td style="background:#04291d;padding:24px 28px;color:#ffffff;">
        <div style="font-size:11px;font-weight:700;color:#86efac;letter-spacing:0.05em;margin-bottom:6px;">
          E-TICKET RESMI &amp; VOUCHER RACE PACK
        </div>
        <h1 style="margin:0;font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-0.02em;color:#ffffff;">
          ${escapeHtml(EVENT_BRAND.brandName)}
        </h1>
        <p style="margin:6px 0 0;font-size:13px;color:#d1fae5;line-height:1.45;">
          ${escapeHtml(EVENT_BRAND.eventDateLabel)} (${escapeHtml(EVENT_BRAND.eventTimeLabel)}) &middot; ${escapeHtml(EVENT_BRAND.venue)}
        </p>
        <p style="margin:4px 0 0;font-size:12px;color:#86efac;font-weight:600;line-height:1.4;">
          Flag Off: ${escapeHtml(EVENT_BRAND.flagOffLabel)}
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px 26px;">
        <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#375046;">
          Halo <strong style="color:#07261b;">${escapeHtml(order.buyerName)}</strong>,<br/>
          Pembayaran Anda telah terverifikasi. Berikut adalah E-Ticket resmi untuk
          <strong style="color:#07261b;">${order.participants.length} peserta</strong> dalam pemesanan Anda.
        </p>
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
                ${escapeHtml(formatIdrServer(order.totalAmount))}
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
                  <td valign="top" style="padding-bottom:5px;">Lokasi &amp; Jadwal Pengambilan: <strong style="color:#07261b;">HANYA Sabtu, 23 Januari 2027 pukul 10.00–20.00 WIB</strong> di <strong style="color:#07261b;">${escapeHtml(EVENT_BRAND.venue)}</strong>. Pengambilan tidak dilayani pada hari-H lomba (24 Januari 2027).</td>
                </tr>
                <tr>
                  <td width="18" valign="top" style="font-weight:700;color:#0d6e42;">3.</td>
                  <td valign="top">Apabila mewakili peserta lain dalam satu Kode Booking, harap membawa salinan/foto kartu identitas peserta terkait.</td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fffbeb;border:1px solid #f5d08a;border-radius:10px;border-collapse:separate;">
          <tr>
            <td style="padding:15px 18px;font-size:12.5px;line-height:1.55;color:#4a3b14;">
              <div style="font-size:13px;font-weight:700;color:#1f2937;margin-bottom:8px;">
                Informasi Penting Hari Lomba &amp; Ketentuan Kesehatan
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td width="14" valign="top" style="font-weight:700;color:#0d6e42;padding-bottom:4px;">&bull;</td>
                  <td valign="top" style="padding-bottom:4px;"><strong>Jadwal Hari Lomba (${escapeHtml(EVENT_BRAND.eventDateLabel)}):</strong> Open Gate mulai <strong>05.30 WIB</strong>, Flag Off <strong>Umum 5K pukul 06.00 WIB</strong> &amp; <strong>Kids Dash 1K pukul 07.00 WIB</strong> di <strong>${escapeHtml(EVENT_BRAND.venue)}</strong> (selesai 10.30 WIB).</td>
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
    <tr>
      <td style="background:#f7faf8;border-top:1px solid #d5e5dc;padding:16px 28px;text-align:center;font-size:12px;color:#526b61;">
        &copy; 2027 ${escapeHtml(EVENT_BRAND.organizer)} &middot; Bantuan: ${escapeHtml(EVENT_BRAND.supportEmail)} &middot; <a href="https://wa.me/${escapeHtml(EVENT_BRAND.supportWhatsapp.replace(/\D/g, ''))}" style="color:#0d6e42;font-weight:700;text-decoration:none;">WA ${escapeHtml(EVENT_BRAND.supportWhatsapp)}</a>
      </td>
    </tr>
  </table>
</body>
</html>`
}

/**
 * Generates plain-text email fallback matching the HTML E-Ticket so text-only clients
 * always see exact Race Pack pickup dates, Flag Off times, and health terms.
 */
export function renderServerETicketText(order, downloadUrl = '') {
  const paidDateLabel = formatDateTimeIdServer(order.paidAt)
  const participantLines = order.participants
    .map(
      (p, i) =>
        `  ${i + 1}. ${p.fullName} | ${p.categoryName} | Jersey ${p.jerseySize} | Tiket ${p.ticketNumber} | BIB ${p.assignedBibNumber} (${p.bibName})`,
    )
    .join('\n')

  return [
    `E-TICKET RESMI - ${EVENT_BRAND.brandName}`,
    `${EVENT_BRAND.eventDateLabel} (${EVENT_BRAND.eventTimeLabel}) - ${EVENT_BRAND.venue}`,
    `Flag Off: ${EVENT_BRAND.flagOffLabel}`,
    '',
    `Halo ${order.buyerName},`,
    `Pembayaran Anda telah terverifikasi (${paidDateLabel}).`,
    `Kode Booking : ${order.bookingCode}`,
    `Order ID     : ${order.orderId}`,
    `Total Bayar  : ${formatIdrServer(order.totalAmount)} (${formatChannelLabel(order.channelName)})`,
    ...(downloadUrl ? [`Unduh PDF    : ${downloadUrl}`] : []),
    '',
    `Daftar Pemegang E-Ticket (${order.participants.length} Tiket):`,
    participantLines,
    '',
    'PENGAMBILAN RACE PACK & PERLENGKAPAN LAINNYA (JERSEY & BIB FISIK):',
    `1. Jadwal & Lokasi: HANYA Sabtu, 23 Januari 2027 pukul 10.00-20.00 WIB di ${EVENT_BRAND.venue} (tidak buka saat hari-H lomba 24 Januari 2027).`,
    '2. Tunjukkan E-Ticket ini (PDF/layar ponsel) beserta kartu identitas resmi asli (KTP/SIM/Kartu Pelajar/KK).',
    '3. Jika mewakili peserta lain dalam satu Kode Booking, wajib membawa salinan identitas peserta terkait.',
    '',
    'INFORMASI PENTING HARI LOMBA & KESEHATAN:',
    `- Hari Lomba: ${EVENT_BRAND.eventDateLabel} | Open Gate 05.30 WIB | ${EVENT_BRAND.flagOffLabel}.`,
    '- Peserta wajib berada dalam kondisi fisik sehat; kambuh penyakit bawaan bukan tanggung jawab penyelenggara.',
    '',
    `Bantuan Panitia: ${EVENT_BRAND.supportEmail} | ${EVENT_BRAND.supportWhatsapp}`,
  ].join('\n')
}

function wrapBase64Buffer(buf) {
  const b64 = Buffer.isBuffer(buf) ? buf.toString('base64') : Buffer.from(String(buf), 'utf-8').toString('base64')
  const lines = []
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76))
  }
  return lines.join('\r\n')
}

function encodeMimeHeader(text) {
  return `=?UTF-8?B?${Buffer.from(text, 'utf-8').toString('base64')}?=`
}

function sanitizeHeaderAddr(addr) {
  return String(addr ?? '').replace(/[\r\n<>"]/g, '').trim()
}

function sanitizeFilename(name) {
  return String(name ?? 'ETicket.pdf').replace(/[^a-zA-Z0-9._-]/g, '-')
}

/**
 * Minimal, dependency-free RFC-5321 / RFC-5322 / RFC-2046 SMTP client supporting
 * Implicit TLS (Port 465), STARTTLS (Port 587), and PDF file attachments (`multipart/mixed`).
 */
export async function sendViaSmtp(cfg, mail) {
  const host = cfg.smtpHost.trim()
  const port = Number(cfg.smtpPort) || 465
  const user = cfg.smtpUser.trim()
  const pass = host.toLowerCase().includes('gmail')
    ? cfg.smtpPass.replace(/\s+/g, '')
    : cfg.smtpPass.trim()
  const fromAddr = sanitizeHeaderAddr(cfg.senderEmail || user)
  const fromName = encodeMimeHeader(cfg.senderName || 'JTOWN Superhero Run')
  const toAddr = sanitizeHeaderAddr(mail.to)
  const ccList = (mail.cc ?? []).map(sanitizeHeaderAddr).filter(Boolean)
  const allRecipients = Array.from(new Set([toAddr, ...ccList]))

  const connectPlainOrTls = () =>
    new Promise((resolve, reject) => {
      const onError = (err) => reject(err)
      if (port === 465) {
        const sock = tls.connect(
          { host, port, servername: host, rejectUnauthorized: true },
          () => {
            sock.removeListener('error', onError)
            resolve(sock)
          },
        )
        sock.setTimeout(SMTP_SOCKET_TIMEOUT_MS, () =>
          sock.destroy(new Error('SMTP connection timeout')),
        )
        sock.once('error', onError)
      } else {
        const sock = net.connect({ host, port }, () => {
          sock.removeListener('error', onError)
          resolve(sock)
        })
        sock.setTimeout(SMTP_SOCKET_TIMEOUT_MS, () =>
          sock.destroy(new Error('SMTP connection timeout')),
        )
        sock.once('error', onError)
      }
    })

  let socket = await connectPlainOrTls()
  let buffer = ''

  const readReply = () =>
    new Promise((resolve, reject) => {
      const tryParse = () => {
        const lines = buffer.split('\r\n')
        for (let i = 0; i < lines.length - 1; i++) {
          const line = lines[i] ?? ''
          if (/^\d{3} /.test(line) || line.length === 3) {
            const consumed = lines.slice(0, i + 1).join('\r\n')
            buffer = lines.slice(i + 1).join('\r\n')
            const code = Number(line.slice(0, 3))
            resolve({ code, text: consumed })
            return true
          }
        }
        return false
      }

      if (tryParse()) return

      const onData = (chunk) => {
        buffer += chunk.toString('utf-8')
        if (tryParse()) {
          cleanup()
        }
      }
      const onErr = (err) => {
        cleanup()
        reject(err)
      }
      const onClose = () => {
        cleanup()
        reject(new Error('Koneksi SMTP terputus sebelum selesai.'))
      }
      const cleanup = () => {
        socket.removeListener('data', onData)
        socket.removeListener('error', onErr)
        socket.removeListener('close', onClose)
      }

      socket.on('data', onData)
      socket.once('error', onErr)
      socket.once('close', onClose)
    })

  const sendCommand = async (cmd, expectedCodes) => {
    socket.write(`${cmd}\r\n`)
    const reply = await readReply()
    if (!expectedCodes.includes(reply.code)) {
      if (reply.code === 535 || reply.code === 534) {
        throw new Error(
          `Autentikasi SMTP gagal (${reply.code}). Periksa SMTP_USER & SMTP_PASS (16 digit Google App Password) pada Environment Variables.`,
        )
      }
      throw new Error(`SMTP Error (${reply.code}): ${reply.text}`)
    }
    return reply.text
  }

  try {
    const greeting = await readReply()
    if (greeting.code !== 220) {
      throw new Error(`Greeting SMTP gagal: ${greeting.text}`)
    }

    await sendCommand('EHLO jtownfunrun.local', [250])

    if (port !== 465) {
      await sendCommand('STARTTLS', [220])
      buffer = ''
      socket = await new Promise((resolve, reject) => {
        const tlsSock = tls.connect(
          { socket, servername: host, rejectUnauthorized: true },
          () => resolve(tlsSock),
        )
        tlsSock.once('error', reject)
      })
      await sendCommand('EHLO jtownfunrun.local', [250])
    }

    await sendCommand('AUTH LOGIN', [334])
    await sendCommand(Buffer.from(user, 'utf-8').toString('base64'), [334])
    await sendCommand(Buffer.from(pass, 'utf-8').toString('base64'), [235])

    await sendCommand(`MAIL FROM:<${fromAddr}>`, [250])
    for (const rcpt of allRecipients) {
      await sendCommand(`RCPT TO:<${rcpt}>`, [250, 251])
    }

    await sendCommand('DATA', [354])

    const msgId = `<etk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@jtown.id>`
    const baseHeaders = [
      `From: ${fromName} <${fromAddr}>`,
      `To: <${toAddr}>`,
      ...(ccList.length > 0 ? [`Cc: ${ccList.map((c) => `<${c}>`).join(', ')}`] : []),
      `Subject: ${encodeMimeHeader(mail.subject)}`,
      `Message-ID: ${msgId}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
    ]

    let mimeData = ''
    if (mail.attachment && mail.attachment.content) {
      const boundary = `----=_Part_JTown_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
      const safeFile = sanitizeFilename(mail.attachment.filename)
      const headers = [
        ...baseHeaders,
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
      ]
      const bodyParts = [
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64Buffer(mail.html),
        `--${boundary}`,
        `Content-Type: ${mail.attachment.contentType || 'application/pdf'}; name="${safeFile}"`,
        `Content-Disposition: attachment; filename="${safeFile}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64Buffer(mail.attachment.content),
        `--${boundary}--`,
      ]
      mimeData = `${headers.join('\r\n')}\r\n\r\n${bodyParts.join('\r\n')}\r\n.`
    } else {
      const headers = [
        ...baseHeaders,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
      ]
      mimeData = `${headers.join('\r\n')}\r\n\r\n${wrapBase64Buffer(mail.html)}\r\n.`
    }

    await sendCommand(mimeData, [250])
    socket.write('QUIT\r\n')
    socket.end()

    return { messageId: msgId }
  } catch (err) {
    socket.destroy()
    throw err
  }
}

export async function sendViaResend(cfg, mail) {
  const fromEmail = sanitizeHeaderAddr(cfg.senderEmail || 'onboarding@resend.dev')
  const fromField = `${cfg.senderName || 'JTOWN Superhero Run'} <${fromEmail}>`

  const attachments =
    mail.attachment && mail.attachment.content
      ? [
          {
            filename: sanitizeFilename(mail.attachment.filename),
            content: Buffer.isBuffer(mail.attachment.content)
              ? mail.attachment.content.toString('base64')
              : Buffer.from(String(mail.attachment.content)).toString('base64'),
          },
        ]
      : undefined

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.resendApiKey.trim()}`,
    },
    body: JSON.stringify({
      from: fromField,
      to: [mail.to],
      cc: mail.cc && mail.cc.length > 0 ? mail.cc : undefined,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      attachments,
    }),
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    throw new Error(`Resend API Error (${response.status}): ${errText || response.statusText}`)
  }

  const data = await response.json()
  return { messageId: data.id ?? `resend-${Date.now()}` }
}

/**
 * Internal trusted server dispatch used by authenticated Admin approvals & verified PAID order
 * resends so batch Admin approvals never collide with public IP rate limits.
 */
export async function dispatchTrustedServerETicketEmail(env, body, meta = {}) {
  const to = typeof body?.to === 'string' ? body.to.trim().toLowerCase() : ''
  if (!isValidStrictEmail(to)) {
    return {
      status: 400,
      headers: {},
      payload: {
        ok: false,
        configured: true,
        error: 'Alamat email tujuan tidak valid.',
      },
    }
  }

  const cc = Array.isArray(body?.cc)
    ? Array.from(
        new Set(
          body.cc
            .filter((item) => isValidStrictEmail(item))
            .map((item) => item.trim().toLowerCase())
            .filter((item) => item !== to),
        ),
      ).slice(0, 5)
    : []

  const validated = validateAndNormalizeETicketOrder(body?.order)
  if (!validated.ok) {
    return {
      status: 400,
      headers: {},
      payload: {
        ok: false,
        configured: true,
        error: validated.error,
      },
    }
  }

  // Build signed stateless PDF download link
  const publicOrigin = resolvePublicOrigin(meta.headers, env)
  const downloadToken = createETicketDownloadToken(validated.order, env)
  const downloadUrl =
    downloadToken && publicOrigin
      ? `${publicOrigin}/api/download-eticket?token=${encodeURIComponent(downloadToken)}`
      : downloadToken
        ? `/api/download-eticket?token=${encodeURIComponent(downloadToken)}`
        : ''

  const cfg = parseServerEmailConfig(env)
  if (!isEmailRelayConfigured(cfg)) {
    return {
      status: 200,
      headers: {},
      payload: {
        ok: false,
        configured: false,
        downloadUrl: downloadUrl || undefined,
        error: 'Kredensial SMTP / Resend pada Environment Variables server belum dikonfigurasi.',
      },
    }
  }

  const subject = `[E-Ticket Resmi] ${EVENT_BRAND.brandName} — Kode Booking ${validated.order.bookingCode} (${validated.order.participants.length} Tiket)`
  const html = renderServerETicketHtml(validated.order, downloadUrl)
  const text = renderServerETicketText(validated.order, downloadUrl)
  const pdfBuffer = generateETicketPdfBuffer(validated.order)
  const pdfFilename = `ETicket-${validated.order.bookingCode}-${validated.order.participants.length}-Tiket.pdf`

  const attachment = {
    filename: pdfFilename,
    contentType: 'application/pdf',
    content: pdfBuffer,
  }

  const result =
    cfg.provider === 'resend'
      ? await sendViaResend(cfg, { to, cc, subject, text, html, attachment })
      : await sendViaSmtp(cfg, { to, cc, subject, text, html, attachment })

  return {
    status: 200,
    headers: {},
    payload: {
      ok: true,
      configured: true,
      messageId: result.messageId,
      downloadUrl: downloadUrl || undefined,
      message: `Email & PDF E-Ticket berhasil dikirim ke ${to}${cc.length > 0 ? ` (+${cc.length} CC)` : ''}.`,
    },
  }
}

/**
 * Hardened handler logic for both local Vite dev middleware and Vercel Serverless Functions.
 */
export async function processSendETicketRequest(env, body, meta = {}) {
  // 1. Block cross-origin or headerless third-party abuse
  const originCheck = verifySameOriginRequest(meta.headers, env)
  if (!originCheck.ok) {
    return {
      status: 403,
      headers: {},
      payload: {
        ok: false,
        configured: true,
        error: originCheck.error,
      },
    }
  }

  // 2. Per-IP sliding-window rate limit (max 8 sends / 10 minutes per IP)
  const ip = getClientIp(meta.headers, meta.remoteAddress)
  const ipLimit = checkRateLimit('eticket-ip', ip, 8, 10 * 60 * 1000)
  if (!ipLimit.allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': String(ipLimit.retryAfterSec) },
      payload: {
        ok: false,
        configured: true,
        error: `Terlalu banyak permintaan pengiriman email. Coba lagi dalam ${ipLimit.retryAfterSec} detik.`,
      },
    }
  }

  // 3. Validate destination emails & order payload
  const validated = validateAndNormalizeETicketOrder(body?.order)
  if (!validated.ok) {
    return {
      status: 400,
      headers: {},
      payload: {
        ok: false,
        configured: true,
        error: validated.error,
      },
    }
  }

  // 4. Per-Order resend flood guard (max 4 sends / 15 minutes per Order ID)
  const orderLimit = checkRateLimit('eticket-order', validated.order.orderId, 4, 15 * 60 * 1000)
  if (!orderLimit.allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': String(orderLimit.retryAfterSec) },
      payload: {
        ok: false,
        configured: true,
        error: `Batas kirim ulang email untuk pesanan ini tercapai. Coba lagi dalam ${orderLimit.retryAfterSec} detik.`,
      },
    }
  }

  return dispatchTrustedServerETicketEmail(env, body, meta)
}
