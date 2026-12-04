import type {
  EffectiveSalesStatus,
  PricingTier,
  RaceCategoryId,
  SalesMode,
  ScheduleControlMode,
} from '@/types/funrun'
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
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return 0
  const parsed = new Date(trimmed).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

export function getTierControlMode(tier: PricingTier): ScheduleControlMode {
  if (tier.mode === 'manual_open' || tier.mode === 'manual_closed' || tier.mode === 'auto') {
    return tier.mode
  }
  return tier.enabled === false ? 'manual_closed' : 'auto'
}

export type TierScheduleStatus =
  | 'MANUAL_OPEN'
  | 'ACTIVE'
  | 'SOLD_OUT'
  | 'STANDBY'
  | 'UPCOMING'
  | 'ENDED'
  | 'DISABLED'

export function isWaveQuotaExhausted(tier: PricingTier | undefined): boolean {
  if (!tier) return false
  const cap = Number(tier.waveQuota) || 0
  if (cap <= 0) return false
  return Number(tier.waveConfirmedCount ?? 0) >= cap
}

/**
 * Hides public slot numbers & realtime progress exclusively for Umum 5K during Early Bird I (`war-ticket`)
 * so the 25 backend seats remain pure flash-war luck without affecting Kids Dash 1K.
 */
export function shouldHidePublicWaveSlots(
  categoryId: RaceCategoryId,
  tier: PricingTier | undefined,
): boolean {
  return categoryId === 'funrun' && tier?.id === 'war-ticket'
}

/**
 * Masks the public WAR Ticket display quota to 10 slots (while preserving full real capacity on server & Admin).
 */
export function getPublicWaveQuotaDisplay(
  tier: PricingTier | undefined,
  realAvailable?: number,
  realReserved?: number,
  fallbackCap = 0,
): { cap: number; available: number; reserved: number; isMasked: boolean } {
  const waveCap = Math.max(0, Number(tier?.waveQuota ?? 0) || 0)
  const effectiveRealCap = fallbackCap > 0 ? fallbackCap : waveCap
  const isMasked = tier?.id === 'war-ticket' && effectiveRealCap > 10
  const cap = isMasked ? 10 : effectiveRealCap
  const availSrc = typeof realAvailable === 'number' ? realAvailable : cap
  const available = Math.min(cap, Math.max(0, availSrc))
  const reserved = Math.max(0, Math.min(cap - available, realReserved ?? 0))
  return { cap, available, reserved, isMasked }
}

export function getTierStatus(
  tier: PricingTier,
  nowMs: number,
  overrideOpenTierId?: string | null,
): TierScheduleStatus {
  const mode = getTierControlMode(tier)
  if (mode === 'manual_closed') return 'DISABLED'
  if (isWaveQuotaExhausted(tier)) {
    const start = parseLocalDateTime(tier.startAt)
    if (mode === 'manual_open' || nowMs >= start) return 'SOLD_OUT'
  }
  if (mode === 'manual_open') return 'MANUAL_OPEN'
  if (overrideOpenTierId && overrideOpenTierId !== tier.id) {
    const start = parseLocalDateTime(tier.startAt)
    const end = parseLocalDateTime(tier.endAt)
    if (nowMs < start) return 'UPCOMING'
    if (nowMs >= end) return 'ENDED'
    return 'STANDBY'
  }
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
  manualOpenTierId: string | null
}

/**
 * Resolves which of the 4 pricing tiers is active at `nowMs`.
 * Supports per-tier `manual_open`, `manual_closed`, and `auto` (period schedule).
 */
export function resolveActiveTier(tiers: PricingTier[], nowMs: number): ActivePricingResolution {
  const manualOpen = tiers.find((t) => getTierControlMode(t) === 'manual_open') ?? null
  const autoTiers = [...tiers]
    .filter((t) => getTierControlMode(t) === 'auto')
    .sort((a, b) => parseLocalDateTime(a.startAt) - parseLocalDateTime(b.startAt))

  if (manualOpen) {
    const nextTier = autoTiers.find((t) => parseLocalDateTime(t.startAt) > nowMs) ?? null
    return {
      phase: 'OPEN',
      activeTier: manualOpen,
      nextTier,
      msUntilChange: 0,
      isFallbackReguler: false,
      manualOpenTierId: manualOpen.id,
    }
  }

  const active = autoTiers.find((t) => {
    const start = parseLocalDateTime(t.startAt)
    const end = parseLocalDateTime(t.endAt)
    return nowMs >= start && nowMs < end
  })

  if (active) {
    const activeEnd = parseLocalDateTime(active.endAt)
    const nextTier =
      autoTiers.find((t) => parseLocalDateTime(t.startAt) >= activeEnd) ?? null
    return {
      phase: 'OPEN',
      activeTier: active,
      nextTier,
      msUntilChange: Math.max(0, activeEnd - nowMs),
      isFallbackReguler: false,
      manualOpenTierId: null,
    }
  }

  const upcoming = autoTiers.find((t) => parseLocalDateTime(t.startAt) > nowMs) ?? null
  if (upcoming) {
    const upcomingStart = parseLocalDateTime(upcoming.startAt)
    return {
      phase: 'COMING_SOON',
      activeTier: upcoming,
      nextTier: upcoming,
      msUntilChange: Math.max(0, upcomingStart - nowMs),
      isFallbackReguler: false,
      manualOpenTierId: null,
    }
  }

  const fallback =
    autoTiers[autoTiers.length - 1] ??
    tiers[tiers.length - 1] ?? {
      id: 'normal',
      name: 'Normal',
      tag: 'NORMAL',
      description: 'Tarif Normal pendaftaran JTOWN Superhero Run',
      startAt: toLocalDateTimeInput(new Date(nowMs - 3600000)),
      endAt: toLocalDateTimeInput(new Date(nowMs + 86400000 * 30)),
      enabled: true,
      mode: 'auto' as const,
      highlightColor: '#04291D',
      prices: { funrun: 225000, kiddash: 175000 },
    }

  return {
    phase: 'ENDED',
    activeTier: fallback,
    nextTier: null,
    msUntilChange: 0,
    isFallbackReguler: true,
    manualOpenTierId: null,
  }
}

/**
 * Resolves effective open/coming-soon/closed status for an individual race category
 * (`funrun` or `kiddash`), supporting manual open/close and optional custom schedule window.
 */
export function resolveCategorySalesStatus(
  cat: { id?: string; salesMode?: ScheduleControlMode; openAt?: string; closeAt?: string } | undefined,
  globalSalesMode: SalesMode,
  pricingPhase: 'COMING_SOON' | 'OPEN' | 'ENDED',
  nowMs: number,
  activeTier?: PricingTier,
): EffectiveSalesStatus {
  if (globalSalesMode === 'closed') return 'CLOSED'
  if (globalSalesMode === 'coming_soon') return 'COMING_SOON'

  const catMode: ScheduleControlMode =
    cat?.salesMode === 'manual_open' || cat?.salesMode === 'manual_closed'
      ? cat.salesMode
      : 'auto'

  if (catMode === 'manual_open') return 'OPEN'
  if (catMode === 'manual_closed') return 'CLOSED'
  if (globalSalesMode === 'open') return 'OPEN'

  const openMs = cat?.openAt ? parseLocalDateTime(cat.openAt) : 0
  const closeMs = cat?.closeAt ? parseLocalDateTime(cat.closeAt) : 0
  if (openMs > 0 || closeMs > 0) {
    if (openMs > 0 && nowMs < openMs) return 'COMING_SOON'
    if (closeMs > 0 && nowMs >= closeMs) return 'CLOSED'
    return 'OPEN'
  }

  if (pricingPhase === 'COMING_SOON') return 'COMING_SOON'
  if (pricingPhase === 'ENDED') return 'CLOSED'
  if (cat?.id === 'funrun' && isWaveQuotaExhausted(activeTier)) return 'CLOSED'
  return 'OPEN'
}

export function getCategoryPrice(tier: PricingTier, categoryId: RaceCategoryId): number {
  return tier.prices[categoryId] ?? 0
}

/**
 * Finds the highest price (Normal) across the official tiers to display savings cleanly.
 */
export function getNormalPrice(tiers: PricingTier[], categoryId: RaceCategoryId): number {
  const prices = tiers.map((t) => t.prices[categoryId] ?? 0)
  return prices.length > 0 ? Math.max(...prices) : 0
}

/**
 * Returns true when the adult category (`funrun`) is priced below its Normal rate,
 * so UI cards display the crossed-out Normal price until Normal pricing becomes active.
 */
export function shouldShowCrossedNormalPrice(
  tiers: PricingTier[],
  currentTier: PricingTier | undefined,
  categoryId: RaceCategoryId,
): boolean {
  if (categoryId !== 'funrun' || !currentTier) return false
  const normalPrice = getNormalPrice(tiers, categoryId)
  const currentPrice = getCategoryPrice(currentTier, categoryId)
  return normalPrice > 0 && currentPrice < normalPrice
}

/**
 * Formats a concise wave window label for category pricing cards.
 */
export function formatWaveShortPeriod(tier: PricingTier): string {
  const startMs = parseLocalDateTime(tier.startAt)
  const rawEndMs = parseLocalDateTime(tier.endAt)
  if (!startMs || !rawEndMs) return '-'

  const isMidnightEnd = String(tier.endAt ?? '').trim().endsWith('T00:00')
  const adjEndMs = isMidnightEnd ? rawEndMs - 60_000 : rawEndMs
  const startDate = new Date(startMs)
  const endDate = new Date(adjEndMs)

  const sameDay =
    startDate.getFullYear() === endDate.getFullYear() &&
    startDate.getMonth() === endDate.getMonth() &&
    startDate.getDate() === endDate.getDate()

  const dayMonthFmt = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short' })
  if (sameDay) {
    const startClock = `${pad2(startDate.getHours())}.${pad2(startDate.getMinutes())}`
    const endClock = isMidnightEnd
      ? '24.00'
      : `${pad2(endDate.getHours())}.${pad2(endDate.getMinutes())}`
    return `${dayMonthFmt.format(startDate)}, ${startClock}–${endClock} WIB`
  }

  const sameMonth =
    startDate.getFullYear() === endDate.getFullYear() &&
    startDate.getMonth() === endDate.getMonth()
  if (sameMonth) {
    const monthYear = new Intl.DateTimeFormat('id-ID', {
      month: 'short',
      year: 'numeric',
    }).format(endDate)
    return `${pad2(startDate.getDate())}–${pad2(endDate.getDate())} ${monthYear}`
  }

  return `${dayMonthFmt.format(startDate)}–${dayMonthFmt.format(endDate)}`
}

export interface CategoryCountdownMeta {
  label: string
  targetMs: number
  remainingMs: number
}

/**
 * Resolves the live countdown target for an individual category card
 * (`COMING_SOON` opening timer, `OPEN` wave/closing timer, or `CLOSED` next-wave timer).
 */
export function resolveCategoryCountdown(
  cat: { id?: string; openAt?: string; closeAt?: string } | undefined,
  categoryStatus: EffectiveSalesStatus,
  pricingState: ActivePricingResolution,
  nowMs: number,
): CategoryCountdownMeta {
  const openMs = cat?.openAt ? parseLocalDateTime(cat.openAt) : 0
  const closeMs = cat?.closeAt ? parseLocalDateTime(cat.closeAt) : 0

  if (categoryStatus === 'COMING_SOON') {
    const targetMs =
      openMs > nowMs
        ? openMs
        : pricingState.nextTier?.startAt
          ? parseLocalDateTime(pricingState.nextTier.startAt)
          : 0
    if (targetMs > nowMs) {
      return {
        label: 'Dibuka dalam',
        targetMs,
        remainingMs: Math.max(0, targetMs - nowMs),
      }
    }
    return { label: 'Segera dibuka', targetMs: 0, remainingMs: 0 }
  }

  if (categoryStatus === 'OPEN') {
    if (cat?.id === 'funrun' && pricingState.msUntilChange > 0) {
      return {
        label: `${pricingState.activeTier.name} berakhir dlm`,
        targetMs: nowMs + pricingState.msUntilChange,
        remainingMs: pricingState.msUntilChange,
      }
    }
    if (closeMs > nowMs) {
      return {
        label: 'Penjualan ditutup dlm',
        targetMs: closeMs,
        remainingMs: Math.max(0, closeMs - nowMs),
      }
    }
    return { label: 'Pendaftaran aktif', targetMs: 0, remainingMs: 0 }
  }

  const nextStartMs = pricingState.nextTier?.startAt
    ? parseLocalDateTime(pricingState.nextTier.startAt)
    : 0
  if (cat?.id === 'funrun' && nextStartMs > nowMs) {
    return {
      label: `${pricingState.nextTier?.name || 'Gelombang berikutnya'} dlm`,
      targetMs: nextStartMs,
      remainingMs: Math.max(0, nextStartMs - nowMs),
    }
  }

  return { label: 'Penjualan berakhir', targetMs: 0, remainingMs: 0 }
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

export function formatTierEndID(value: string): string {
  const str = String(value ?? '').trim()
  if (str.endsWith('T00:00')) {
    const ms = new Date(str).getTime()
    if (!Number.isNaN(ms)) {
      const prevDay = new Date(ms - 60_000)
      const dateLabel = new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(prevDay)
      return `${dateLabel}, 24.00`
    }
  }
  return formatDateTimeID(str)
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
