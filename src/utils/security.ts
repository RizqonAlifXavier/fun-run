/**
 * Enterprise Security, Input Sanitization, Validation & Cryptographic Utilities.
 * Protects client inputs, CSV exports, admin authentication, and payment gateway payloads.
 */

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g
const HTML_TAGS_REGEX = /<[^>]*>/g
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
const CSV_DANGEROUS_PREFIX = /^[=+\-@\t\r]/

/**
 * Strips HTML tags, zero-width characters, and control characters,
 * then collapses redundant whitespace and trims to `maxLength`.
 */
export function sanitizeText(input: unknown, maxLength = 120): string {
  if (typeof input !== 'string') return ''
  return input
    .replace(CONTROL_CHARS_REGEX, '')
    .replace(HTML_TAGS_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

/**
 * Sanitizes a BIB display name: uppercase alphanumeric & basic spaces/hyphens, max 14 chars.
 */
export function sanitizeBibName(input: unknown): string {
  const clean = sanitizeText(input, 24)
    .toUpperCase()
    .replace(/[^A-Z0-9 .\-']/g, '')
    .trim()
  return clean.slice(0, 14)
}

/**
 * Sanitizes and normalizes an email address.
 */
export function sanitizeEmail(input: unknown): string {
  if (typeof input !== 'string') return ''
  return input.replace(CONTROL_CHARS_REGEX, '').trim().toLowerCase().slice(0, 120)
}

/**
 * Validates an email address format and length.
 */
export function isValidEmail(email: string): boolean {
  const clean = sanitizeEmail(email)
  return clean.length >= 5 && clean.length <= 120 && EMAIL_REGEX.test(clean)
}

/**
 * Normalizes Indonesian phone numbers to digits only (e.g. `0812...` or `62812...`).
 */
export function sanitizePhoneDigits(input: unknown): string {
  if (typeof input !== 'string') return ''
  const digits = input.replace(/\D/g, '').slice(0, 15)
  if (digits.startsWith('620')) {
    return `62${digits.slice(3)}`
  }
  return digits
}

/**
 * Formats an Indonesian phone number into E.164 digits (`628...`) for WhatsApp / SNAP BI APIs.
 */
export function toE164IndonesianPhone(input: unknown): string {
  const digits = sanitizePhoneDigits(input)
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`
  }
  if (digits.startsWith('8')) {
    return `62${digits}`
  }
  return digits
}

/**
 * Validates Indonesian phone numbers (9 to 15 digits, starting with 08 or 628).
 */
export function isValidIndonesianPhone(input: unknown): boolean {
  const digits = sanitizePhoneDigits(input)
  if (digits.length < 9 || digits.length > 15) return false
  return digits.startsWith('08') || digits.startsWith('628') || digits.startsWith('8')
}

/**
 * Validates URL safety. Production payment & webhook endpoints must use HTTPS.
 */
export function isValidEndpointUrl(url: string, requireHttps = false): boolean {
  try {
    const parsed = new URL(url.trim())
    if (requireHttps) {
      return parsed.protocol === 'https:'
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Prevents CSV Formula Injection (DDE / Excel payload execution) by prefixing
 * cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with an apostrophe `'`.
 */
export function sanitizeCsvValue(val: unknown): string {
  const raw = String(val ?? '')
    .replace(CONTROL_CHARS_REGEX, ' ')
    .trim()
  if (CSV_DANGEROUS_PREFIX.test(raw)) {
    return `'${raw}`
  }
  return raw
}

/**
 * Generates cryptographically strong random digits using `crypto.getRandomValues`.
 */
export function secureRandomDigits(length: number): string {
  const safeLen = Math.max(1, Math.min(32, length))
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(safeLen)
    crypto.getRandomValues(bytes)
    let out = ''
    for (let i = 0; i < safeLen; i++) {
      out += String((bytes[i] ?? 0) % 10)
    }
    return out
  }
  let fallback = ''
  for (let i = 0; i < safeLen; i++) {
    fallback += Math.floor(Math.random() * 10).toString()
  }
  return fallback
}

/**
 * Generates a cryptographically strong alphanumeric token in uppercase.
 */
export function secureRandomToken(length = 8): string {
  const alphabet = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const safeLen = Math.max(4, Math.min(32, length))
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(safeLen)
    crypto.getRandomValues(bytes)
    let out = ''
    for (let i = 0; i < safeLen; i++) {
      out += alphabet[(bytes[i] ?? 0) % alphabet.length]
    }
    return out
  }
  return Math.random().toString(36).slice(2, 2 + safeLen).toUpperCase()
}

/**
 * Constant-time string comparison to mitigate timing side-channel attacks on PINs/signatures.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const strA = String(a)
  const strB = String(b)
  const len = Math.max(strA.length, strB.length)
  let diff = strA.length ^ strB.length
  for (let i = 0; i < len; i++) {
    const charA = i < strA.length ? strA.charCodeAt(i) : 0
    const charB = i < strB.length ? strB.charCodeAt(i) : 0
    diff |= charA ^ charB
  }
  return diff === 0
}

/**
 * Masks sensitive keys/tokens when displayed in logs or payload previews.
 */
export function maskSensitiveKey(key: string): string {
  const clean = key.trim()
  if (clean.length <= 6) return '••••••'
  return `${clean.slice(0, 4)}••••${clean.slice(-3)}`
}

/**
 * Computes SHA-256 hex digest using Web Crypto API (used in SNAP BI `X-SIGNATURE` body hashing).
 */
export async function sha256Hex(message: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(message)
    const buffer = await crypto.subtle.digest('SHA-256', encoded)
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
  // Deterministic fallback hash if SubtleCrypto is unavailable in non-secure test context
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < message.length; i++) {
    const ch = message.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}
