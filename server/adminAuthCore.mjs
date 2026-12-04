import crypto from 'node:crypto'
import {
  getClientIp,
  getHeader,
  isHttpsRequest,
  verifySameOriginRequest,
} from './securityGuard.mjs'

export const ADMIN_COOKIE_NAME = 'jtown_admin_sess'
const SESSION_TTL_MS = 30 * 60 * 1000 // 30 minutes
const MAX_FAILED_ATTEMPTS = 5
const LOCKOUT_DURATION_MS = 60 * 1000 // 60 seconds
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000

// Per-IP brute-force tracking map: ip -> { attempts: number[], lockedUntil: number }
const loginAttemptMap = new Map()

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value), 'utf-8').digest()
}

function timingSafeStringMatch(a, b) {
  const hashA = sha256Buffer(a)
  const hashB = sha256Buffer(b)
  return crypto.timingSafeEqual(hashA, hashB)
}

function getConfiguredAdminPin(env = {}) {
  const pin = String(env.ADMIN_PIN ?? '').trim()
  return pin.length >= 4 ? pin : ''
}

function getSessionSigningKey(env = {}) {
  const explicitSecret = String(env.ADMIN_SESSION_SECRET ?? '').trim()
  if (explicitSecret.length >= 16) {
    return sha256Buffer(`jtown-session-secret:${explicitSecret}`)
  }
  const pin = getConfiguredAdminPin(env)
  return sha256Buffer(`jtown-derived-session-key:v1:${pin}`)
}

export function createSignedSessionToken(env, nowMs = Date.now()) {
  const expiresAt = nowMs + SESSION_TTL_MS
  const nonce = crypto.randomBytes(16).toString('hex')
  const payload = `${expiresAt}.${nonce}`
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey(env))
    .update(payload)
    .digest('hex')
  return {
    token: `${payload}.${sig}`,
    expiresAt,
  }
}

export function parseCookieValue(cookieHeader, cookieName) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return ''
  const parts = cookieHeader.split(';')
  for (const part of parts) {
    const eqIdx = part.indexOf('=')
    if (eqIdx < 0) continue
    const k = part.slice(0, eqIdx).trim()
    if (k === cookieName) {
      return part.slice(eqIdx + 1).trim()
    }
  }
  return ''
}

export function verifySignedSessionToken(token, env, nowMs = Date.now()) {
  if (!token || typeof token !== 'string' || !getConfiguredAdminPin(env)) {
    return { valid: false, expiresAt: null }
  }
  const segments = token.split('.')
  if (segments.length !== 3) {
    return { valid: false, expiresAt: null }
  }
  const [expStr, nonce, sigHex] = segments
  const expiresAt = Number(expStr)
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) {
    return { valid: false, expiresAt: null }
  }
  if (!/^[a-f0-9]{32}$/i.test(nonce ?? '') || !/^[a-f0-9]{64}$/i.test(sigHex ?? '')) {
    return { valid: false, expiresAt: null }
  }

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey(env))
    .update(`${expStr}.${nonce}`)
    .digest('hex')

  const bufActual = Buffer.from(sigHex, 'hex')
  const bufExpected = Buffer.from(expectedSig, 'hex')
  if (bufActual.length !== bufExpected.length || !crypto.timingSafeEqual(bufActual, bufExpected)) {
    return { valid: false, expiresAt: null }
  }

  return { valid: true, expiresAt }
}

function buildSessionCookieHeader(value, maxAgeSec, secure) {
  const parts = [
    `${ADMIN_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
  ]
  if (secure) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

function getLockoutRemainingSec(ip, nowMs) {
  const rec = loginAttemptMap.get(ip)
  if (!rec || rec.lockedUntil <= nowMs) return 0
  return Math.max(1, Math.ceil((rec.lockedUntil - nowMs) / 1000))
}

function recordFailedLoginAttempt(ip, nowMs) {
  if (loginAttemptMap.size > 1000) {
    for (const [k, rec] of loginAttemptMap.entries()) {
      const fresh = rec.attempts.filter((ts) => nowMs - ts < ATTEMPT_WINDOW_MS)
      if (rec.lockedUntil <= nowMs && fresh.length === 0) {
        loginAttemptMap.delete(k)
      } else {
        loginAttemptMap.set(k, { attempts: fresh, lockedUntil: rec.lockedUntil })
      }
    }
  }
  const existing = loginAttemptMap.get(ip) ?? { attempts: [], lockedUntil: 0 }
  const recent = existing.attempts.filter((ts) => nowMs - ts < ATTEMPT_WINDOW_MS)
  recent.push(nowMs)

  if (recent.length >= MAX_FAILED_ATTEMPTS) {
    loginAttemptMap.set(ip, { attempts: [], lockedUntil: nowMs + LOCKOUT_DURATION_MS })
    return Math.ceil(LOCKOUT_DURATION_MS / 1000)
  }

  loginAttemptMap.set(ip, { attempts: recent, lockedUntil: 0 })
  return 0
}

function clearFailedLoginAttempts(ip) {
  loginAttemptMap.delete(ip)
}

export function resetAdminAuthRateLimitsForTests() {
  loginAttemptMap.clear()
}

/**
 * Handles GET /api/admin-auth (verifies signed HttpOnly session cookie).
 */
export function processAdminSessionCheck(env, meta = {}) {
  const configured = Boolean(getConfiguredAdminPin(env))
  const cookieHeader = getHeader(meta.headers, 'cookie')
  const token = parseCookieValue(cookieHeader, ADMIN_COOKIE_NAME)
  const verified = verifySignedSessionToken(token, env)

  return {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    payload: {
      ok: true,
      configured,
      authenticated: verified.valid,
      expiresAt: verified.expiresAt,
    },
  }
}

/**
 * Handles POST /api/admin-auth ({ action: 'login' | 'logout', pin?: string }).
 */
export function processAdminAuthAction(env, body, meta = {}) {
  const originCheck = verifySameOriginRequest(meta.headers, env)
  if (!originCheck.ok) {
    return {
      status: 403,
      headers: { 'Cache-Control': 'no-store' },
      payload: {
        ok: false,
        configured: true,
        authenticated: false,
        error: originCheck.error,
      },
    }
  }

  const secureCookie = isHttpsRequest(meta.headers, env, meta.requestUrl)
  const action = typeof body?.action === 'string' ? body.action.trim().toLowerCase() : 'login'

  if (action === 'logout') {
    return {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': buildSessionCookieHeader('', 0, secureCookie),
      },
      payload: {
        ok: true,
        configured: Boolean(getConfiguredAdminPin(env)),
        authenticated: false,
        expiresAt: null,
      },
    }
  }

  const configuredPin = getConfiguredAdminPin(env)
  if (!configuredPin) {
    return {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
      payload: {
        ok: false,
        configured: false,
        authenticated: false,
        error:
          'ADMIN_PIN belum diatur pada Environment Variables server (.env lokal atau Vercel Settings).',
      },
    }
  }

  const nowMs = Date.now()
  const ip = getClientIp(meta.headers, meta.remoteAddress)
  const activeLockoutSec = getLockoutRemainingSec(ip, nowMs)
  if (activeLockoutSec > 0) {
    return {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': String(activeLockoutSec),
      },
      payload: {
        ok: false,
        configured: true,
        authenticated: false,
        lockoutSec: activeLockoutSec,
        error: `Terlalu banyak percobaan PIN gagal. Akun dikunci selama ${activeLockoutSec} detik.`,
      },
    }
  }

  const submittedPin = typeof body?.pin === 'string' ? body.pin.trim().slice(0, 64) : ''
  if (!submittedPin || !timingSafeStringMatch(submittedPin, configuredPin)) {
    const newLockoutSec = recordFailedLoginAttempt(ip, nowMs)
    if (newLockoutSec > 0) {
      return {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(newLockoutSec),
        },
        payload: {
          ok: false,
          configured: true,
          authenticated: false,
          lockoutSec: newLockoutSec,
          error: `Batas 5x percobaan PIN terlampaui. Login dikunci selama ${newLockoutSec} detik.`,
        },
      }
    }

    return {
      status: 401,
      headers: { 'Cache-Control': 'no-store' },
      payload: {
        ok: false,
        configured: true,
        authenticated: false,
        error: 'PIN Admin tidak sesuai.',
      },
    }
  }

  clearFailedLoginAttempts(ip)
  const { token, expiresAt } = createSignedSessionToken(env, nowMs)
  return {
    status: 200,
    headers: {
      'Cache-Control': 'no-store',
      'Set-Cookie': buildSessionCookieHeader(
        token,
        Math.floor(SESSION_TTL_MS / 1000),
        secureCookie,
      ),
    },
    payload: {
      ok: true,
      configured: true,
      authenticated: true,
      expiresAt,
    },
  }
}
