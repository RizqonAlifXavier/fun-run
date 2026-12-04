/**
 * Shared server-side security guards for Vercel Serverless Functions
 * and Vite dev/preview middleware (Origin/CSRF checks & sliding-window rate limiting).
 */

const rateBuckets = new Map()

/**
 * Extracts a normalized header value from either a Fetch `Headers` instance
 * or a Node `IncomingMessage.headers` object.
 */
export function getHeader(headers, name) {
  if (!headers) return ''
  const lower = name.toLowerCase()
  if (typeof headers.get === 'function') {
    return String(headers.get(lower) ?? '').trim()
  }
  const raw = headers[lower] ?? headers[name]
  if (Array.isArray(raw)) return String(raw[0] ?? '').trim()
  return String(raw ?? '').trim()
}

export function getClientIp(headers, fallbackIp = 'unknown') {
  const vercelIp = getHeader(headers, 'x-vercel-forwarded-for')
  if (vercelIp) return vercelIp.split(',')[0].trim()

  const forwarded = getHeader(headers, 'x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()

  const realIp = getHeader(headers, 'x-real-ip')
  if (realIp) return realIp.trim()

  return String(fallbackIp || 'unknown').trim()
}

export function isHttpsRequest(headers, env = {}, requestUrl = '') {
  const proto = getHeader(headers, 'x-forwarded-proto').toLowerCase()
  if (proto === 'https') return true
  if (String(requestUrl).startsWith('https://')) return true
  if (env.VERCEL === '1' || env.NODE_ENV === 'production') return true
  return false
}

/**
 * Verifies that a state-changing POST request originates from the same host
 * or an explicitly configured `ALLOWED_ORIGINS` allowlist.
 * Blocks cross-origin CSRF and direct third-party abuse.
 */
export function verifySameOriginRequest(headers, env = {}) {
  const host = (
    getHeader(headers, 'x-forwarded-host') || getHeader(headers, 'host')
  )
    .split(',')[0]
    .trim()
    .toLowerCase()

  const origin = getHeader(headers, 'origin')
  const referer = getHeader(headers, 'referer')
  const candidateUrl = origin || referer

  if (!candidateUrl) {
    return {
      ok: false,
      error: 'Permintaan ditolak: header Origin/Referer tidak ditemukan.',
    }
  }

  let parsed
  try {
    parsed = new URL(candidateUrl)
  } catch {
    return {
      ok: false,
      error: 'Permintaan ditolak: header Origin tidak valid.',
    }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Protokol Origin tidak diizinkan.' }
  }

  const candidateHost = parsed.host.toLowerCase()
  const candidateOrigin = parsed.origin.toLowerCase()

  // Allow explicit allowlist from ALLOWED_ORIGINS (comma-separated)
  const allowlist = String(env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean)

  if (allowlist.length > 0 && allowlist.includes(candidateOrigin)) {
    return { ok: true }
  }

  if (host && candidateHost === host) {
    return { ok: true }
  }

  return {
    ok: false,
    error: 'Permintaan lintas domain (Cross-Origin) tidak diizinkan.',
  }
}

/**
 * In-memory sliding-window rate limiter with bounded bucket cleanup.
 */
export function checkRateLimit(bucketName, key, maxRequests, windowMs, nowMs = Date.now()) {
  let store = rateBuckets.get(bucketName)
  if (!store) {
    store = new Map()
    rateBuckets.set(bucketName, store)
  }

  // Prevent unbounded memory growth on long-lived dev/preview/warm serverless instances
  if (store.size > 1000) {
    for (const [k, timestamps] of store.entries()) {
      const fresh = timestamps.filter((ts) => nowMs - ts < windowMs)
      if (fresh.length === 0) {
        store.delete(k)
      } else {
        store.set(k, fresh)
      }
    }
  }

  const existing = (store.get(key) ?? []).filter((ts) => nowMs - ts < windowMs)
  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? nowMs
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000))
    store.set(key, existing)
    return { allowed: false, retryAfterSec, remaining: 0 }
  }

  existing.push(nowMs)
  store.set(key, existing)
  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: Math.max(0, maxRequests - existing.length),
  }
}

export function resetRateLimitsForTests() {
  rateBuckets.clear()
}
