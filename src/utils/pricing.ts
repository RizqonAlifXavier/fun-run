import type { PricingTier, RaceCategoryId } from '@/types/funrun'
import { sanitizeCsvValue } from '@/utils/security'

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Formats a Date into `YYYY-MM-DDTHH:mm` in local browser timezone
 * so `<input type="datetime-local">` binds cleanly.
 */
export function toLocalDateTimeInput(date: Date): string {
  const year = date.getFullYear()
  const month = pad2(date.getMonth() + 1)
  const day = pad2(date.getDate())
  const hours = pad2(date.getHours())
  const minutes = pad2(date.getMinutes())
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

/**
 * Parses `YYYY-MM-DDTHH:mm` (or ISO string) into epoch milliseconds.
 */
export function parseLocalDateTime(value: string): number {
  const parsed = new Date(value).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

export type TierScheduleStatus = 'ACTIVE' | 'UPCOMING' | 'ENDED' | 'DISABLED'

export function getTierStatus(tier: PricingTier, nowMs: number): TierScheduleStatus {
  if (!tier.enabled) return 'DISABLED'
  const start = parseLocalDateTime(tier.startAt)
  const end = parseLocalDateTime(tier.endAt)
  if (nowMs < start) return 'UPCOMING'
  if (nowMs >= start && nowMs < end) return 'ACTIVE'
  return 'ENDED'
}

export interface ActivePricingResolution {
  phase: 'COMING_SOON' | 'OPEN' | 'ENDED'
  activeTier: PricingTier
  nextTier: PricingTier | null
  msUntilChange: number
  isFallbackReguler: boolean
}

/**
 * Resolves which pricing tier is active at `nowMs` (based on date + hour/minute),
 * along with whether sales are still COMING_SOON before the first tier starts.
 */
export function resolveActiveTier(tiers: PricingTier[], nowMs: number): ActivePricingResolution {
  const enabledTiers = [...tiers]
    .filter((t) => t.enabled)
    .sort((a, b) => parseLocalDateTime(a.startAt) - parseLocalDateTime(b.startAt))

  const active = enabledTiers.find((t) => {
    const start = parseLocalDateTime(t.startAt)
    const end = parseLocalDateTime(t.endAt)
    return nowMs >= start && nowMs < end
  })

  if (active) {
    const activeEnd = parseLocalDateTime(active.endAt)
    const nextTier =
      enabledTiers.find((t) => parseLocalDateTime(t.startAt) >= activeEnd) ?? null
    return {
      phase: 'OPEN',
      activeTier: active,
      nextTier,
      msUntilChange: Math.max(0, activeEnd - nowMs),
      isFallbackReguler: false,
    }
  }

  const firstTier = enabledTiers[0]
  if (firstTier && nowMs < parseLocalDateTime(firstTier.startAt)) {
    const firstStart = parseLocalDateTime(firstTier.startAt)
    return {
      phase: 'COMING_SOON',
      activeTier: firstTier,
      nextTier: firstTier,
      msUntilChange: Math.max(0, firstStart - nowMs),
      isFallbackReguler: false,
    }
  }

  const upcoming = enabledTiers.find((t) => parseLocalDateTime(t.startAt) > nowMs) ?? null
  const fallback =
    enabledTiers[enabledTiers.length - 1] ??
    tiers[tiers.length - 1] ?? {
      id: 'fallback',
      name: 'Harga Reguler',
      tag: 'REGULER',
      description: 'Tarif normal pendaftaran JTOWN Superhero Run',
      startAt: toLocalDateTimeInput(new Date(nowMs - 3600000)),
      endAt: toLocalDateTimeInput(new Date(nowMs + 86400000 * 30)),
      enabled: true,
      highlightColor: '#0B1120',
      prices: { funrun: 225000, kiddash: 165000 },
    }

  return {
    phase: upcoming ? 'OPEN' : 'ENDED',
    activeTier: fallback,
    nextTier: upcoming,
    msUntilChange: upcoming ? Math.max(0, parseLocalDateTime(upcoming.startAt) - nowMs) : 0,
    isFallbackReguler: true,
  }
}

export function getCategoryPrice(tier: PricingTier, categoryId: RaceCategoryId): number {
  return tier.prices[categoryId] ?? 0
}

/**
 * Finds the highest enabled price (Reguler) to display savings percentage accurately.
 */
export function getNormalPrice(tiers: PricingTier[], categoryId: RaceCategoryId): number {
  const prices = tiers.map((t) => t.prices[categoryId] ?? 0)
  return prices.length > 0 ? Math.max(...prices) : 0
}

export function getSavingsPercent(activePrice: number, normalPrice: number): number {
  if (normalPrice <= 0 || activePrice >= normalPrice) return 0
  return Math.round(((normalPrice - activePrice) / normalPrice) * 100)
}

export function formatIDR(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount)
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return '00:00:00'
  const totalSeconds = Math.floor(ms / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (days > 0) {
    return `${days} Hari · ${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
  }
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
}

export function formatDateTimeID(value: string | number): string {
  const date = typeof value === 'number' ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function formatTimeOnlyID(value: string | number): string {
  const date = typeof value === 'number' ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--'
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())} WIB`
}

export function escapeCsvCell(val: unknown): string {
  const str = sanitizeCsvValue(val)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}
