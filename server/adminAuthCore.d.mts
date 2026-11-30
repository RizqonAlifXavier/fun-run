import type { HeaderSource } from './securityGuard.mjs'

export const ADMIN_COOKIE_NAME: string

export interface AdminAuthMeta {
  headers?: HeaderSource
  remoteAddress?: string
  requestUrl?: string
}

export interface AdminAuthResult {
  status: number
  headers: Record<string, string>
  payload: {
    ok: boolean
    configured: boolean
    authenticated: boolean
    expiresAt?: number | null
    lockoutSec?: number
    error?: string
  }
}

export function createSignedSessionToken(
  env: Record<string, string | undefined>,
  nowMs?: number,
): { token: string; expiresAt: number }
export function parseCookieValue(cookieHeader: string, cookieName: string): string
export function verifySignedSessionToken(
  token: string,
  env: Record<string, string | undefined>,
  nowMs?: number,
): { valid: boolean; expiresAt: number | null }
export function resetAdminAuthRateLimitsForTests(): void
export function processAdminSessionCheck(
  env: Record<string, string | undefined>,
  meta?: AdminAuthMeta,
): AdminAuthResult
export function processAdminAuthAction(
  env: Record<string, string | undefined>,
  body: Record<string, unknown>,
  meta?: AdminAuthMeta,
): AdminAuthResult
