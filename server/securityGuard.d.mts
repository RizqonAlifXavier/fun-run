export type HeaderSource = Headers | Record<string, string | string[] | undefined> | undefined

export function getHeader(headers: HeaderSource, name: string): string
export function getClientIp(headers: HeaderSource, fallbackIp?: string): string
export function isHttpsRequest(
  headers: HeaderSource,
  env?: Record<string, string | undefined>,
  requestUrl?: string,
): boolean
export function verifySameOriginRequest(
  headers: HeaderSource,
  env?: Record<string, string | undefined>,
): { ok: boolean; error?: string }
export function checkRateLimit(
  bucketName: string,
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs?: number,
): { allowed: boolean; retryAfterSec: number; remaining: number }
export function resetRateLimitsForTests(): void
