import { EARLY_BIRD_1_VOUCHER_PROGRAM, NATAL_NEW_YEAR_PROMO } from '@/data/defaultConfig'
import type {
  EffectiveSalesStatus,
  NatalPromoPublicInfo,
  PricingTier,
  RaceCategoryId,
  RegistrationOrder,
  SalesMode,
  ScheduleControlMode,
} from '@/types/funrun'
import { sanitizeCsvValue } from '@/utils/security'

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

/** Returns a Date shifted by +07:00 so `getUTC*` fields yield Jakarta WIB wall-clock values. */
function toWibShiftedDate(epochMs: number): Date {
  return new Date(epochMs + WIB_OFFSET_MS)
}

/**
 * Formats a Date into `YYYY-MM-DDTHH:mm` in WIB (+07:00)
 * so `<input type="datetime-local">` binds cleanly across timezones.
 */
export function toLocalDateTimeInput(date: Date): string {
  const wib = toWibShiftedDate(date.getTime())
  const year = wib.getUTCFullYear()
  const month = pad2(wib.getUTCMonth() + 1)
  const day = pad2(wib.getUTCDate())
  const hours = pad2(wib.getUTCHours())
  const minutes = pad2(wib.getUTCMinutes())
  return `${year}-${month}-${day}T${hours}:${minutes}`
}

/**
 * Parses `YYYY-MM-DDTHH:mm` (or ISO string) into epoch milliseconds,
 * always anchoring bare event schedule strings to WIB (+07:00) so buyers across
 * WITA/WIT/overseas timezones see identical countdowns and rollover times as the server.
 */
export function parseLocalDateTime(value: string): number {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return 0
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const wibParsed = Date.parse(`${trimmed}:00+07:00`)
    if (!Number.isNaN(wibParsed)) return wibParsed
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    const wibParsed = Date.parse(`${trimmed}+07:00`)
    if (!Number.isNaN(wibParsed)) return wibParsed
  }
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
export function isNatalPromoWindowWib(
  promo: Pick<NatalPromoPublicInfo, 'startAt' | 'endAt'> | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!promo) return false
  const start = parseLocalDateTime(promo.startAt)
  const end = parseLocalDateTime(promo.endAt)
  return start > 0 && end > start && nowMs >= start && nowMs < end
}

/**
 * Resolves the effective unit price and fallback state per category during Dec 25–27 Promo Natal.
 * When a category's 50 promo slots run out early (or requested qty exceeds remaining promo slots),
 * pricing automatically reverts to the active running period wave (e.g. Presales 185k / Normal 225k / Kids 175k).
 */
export interface EffectiveCategoryOffer {
  categoryId: RaceCategoryId
  isPromoWindow: boolean
  isPromoActive: boolean
  isPromoExhausted: boolean
  isFallbackDueToQty: boolean
  unitPrice: number
  fallbackPrice: number
  promoPrice: number
  fallbackTierId: string
  fallbackTierName: string
  fallbackTierTag: string
  effectiveTierId: string
  effectiveTierName: string
  effectiveTierTag: string
  promoTotalSlots: number
  promoUsedSlots: number
  promoRemainingSlots: number
  promoEndsAtMs: number
  promoStartsAtMs: number
}

export function resolveEffectiveCategoryOffer(params: {
  categoryId: RaceCategoryId
  qtyNeeded?: number
  activeTier: PricingTier
  natalPromo?: NatalPromoPublicInfo
  salesMode?: SalesMode
  categorySalesMode?: ScheduleControlMode
  categoryStatus?: EffectiveSalesStatus
  nowMs?: number
}): EffectiveCategoryOffer {
  const {
    categoryId,
    qtyNeeded = 1,
    activeTier,
    natalPromo,
    salesMode = 'auto',
    categorySalesMode = 'auto',
    categoryStatus,
    nowMs = Date.now(),
  } = params

  const qty = Math.max(1, Math.round(qtyNeeded || 1))
  const promoPrice =
    categoryId === 'kiddash'
      ? (natalPromo?.kiddashPrice ?? natalPromo?.price ?? NATAL_NEW_YEAR_PROMO.kiddashPrice)
      : (natalPromo?.funrunPrice ?? natalPromo?.price ?? NATAL_NEW_YEAR_PROMO.funrunPrice)
  const promoStartsAtMs = parseLocalDateTime(natalPromo?.startAt ?? NATAL_NEW_YEAR_PROMO.startAt)
  const promoEndsAtMs = parseLocalDateTime(natalPromo?.endAt ?? NATAL_NEW_YEAR_PROMO.endAt)
  const isPromoWindow = Boolean(
    natalPromo &&
      salesMode !== 'coming_soon' &&
      salesMode !== 'closed' &&
      categorySalesMode !== 'manual_closed' &&
      promoStartsAtMs > 0 &&
      promoEndsAtMs > promoStartsAtMs &&
      nowMs >= promoStartsAtMs &&
      nowMs < promoEndsAtMs,
  )

  const promoTotalSlots =
    categoryId === 'kiddash'
      ? (natalPromo?.kiddashTotalSlots ?? NATAL_NEW_YEAR_PROMO.kiddashTotalSlots)
      : (natalPromo?.funrunTotalSlots ?? NATAL_NEW_YEAR_PROMO.funrunTotalSlots)
  const promoUsedSlots =
    categoryId === 'kiddash'
      ? (natalPromo?.kiddashUsedSlots ?? 0)
      : (natalPromo?.funrunUsedSlots ?? 0)
  const promoRemainingSlots =
    categoryId === 'kiddash'
      ? (natalPromo?.kiddashRemainingSlots ?? promoTotalSlots)
      : (natalPromo?.funrunRemainingSlots ?? promoTotalSlots)

  const fallbackPrice = getCategoryPrice(activeTier, categoryId)
  const promoCanApplyForStatus = categoryStatus ? categoryStatus === 'OPEN' : true
  const isPromoExhausted = isPromoWindow && promoRemainingSlots <= 0
  const isPromoActive =
    isPromoWindow && promoCanApplyForStatus && promoRemainingSlots >= qty
  const isFallbackDueToQty =
    isPromoWindow && promoCanApplyForStatus && promoRemainingSlots > 0 && qty > promoRemainingSlots

  const effectivePrice = isPromoActive ? Math.min(promoPrice, fallbackPrice) : fallbackPrice
  const effectiveIsCheaperPromo = isPromoActive && promoPrice < fallbackPrice

  return {
    categoryId,
    isPromoWindow,
    isPromoActive: effectiveIsCheaperPromo,
    isPromoExhausted,
    isFallbackDueToQty,
    unitPrice: effectiveIsCheaperPromo ? promoPrice : fallbackPrice,
    fallbackPrice,
    promoPrice,
    fallbackTierId: activeTier.id,
    fallbackTierName: activeTier.name,
    fallbackTierTag: activeTier.tag,
    effectiveTierId: effectiveIsCheaperPromo ? (natalPromo?.id ?? NATAL_NEW_YEAR_PROMO.id) : activeTier.id,
    effectiveTierName: effectiveIsCheaperPromo
      ? (natalPromo?.label ?? NATAL_NEW_YEAR_PROMO.label)
      : activeTier.name,
    effectiveTierTag: effectiveIsCheaperPromo ? NATAL_NEW_YEAR_PROMO.tag : activeTier.tag,
    promoTotalSlots,
    promoUsedSlots,
    promoRemainingSlots,
    promoEndsAtMs,
    promoStartsAtMs,
  }
}

export function resolveCategorySalesStatus(
  cat: { id?: string; salesMode?: ScheduleControlMode; openAt?: string; closeAt?: string } | undefined,
  globalSalesMode: SalesMode,
  pricingPhase: 'COMING_SOON' | 'OPEN' | 'ENDED',
  nowMs: number,
  activeTier?: PricingTier,
  natalPromo?: NatalPromoPublicInfo,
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
  if (cat?.id === 'funrun') {
    const promoHasSeats =
      isNatalPromoWindowWib(natalPromo, nowMs) && (natalPromo?.funrunRemainingSlots ?? 0) > 0
    if (!promoHasSeats && isWaveQuotaExhausted(activeTier)) return 'CLOSED'
  }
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
  const startWib = toWibShiftedDate(startMs)
  const endWib = toWibShiftedDate(adjEndMs)

  const sameDay =
    startWib.getUTCFullYear() === endWib.getUTCFullYear() &&
    startWib.getUTCMonth() === endWib.getUTCMonth() &&
    startWib.getUTCDate() === endWib.getUTCDate()

  const dayMonthFmt = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    timeZone: 'Asia/Jakarta',
  })
  if (sameDay) {
    const startClock = `${pad2(startWib.getUTCHours())}.${pad2(startWib.getUTCMinutes())}`
    const endClock = isMidnightEnd
      ? '24.00'
      : `${pad2(endWib.getUTCHours())}.${pad2(endWib.getUTCMinutes())}`
    return `${dayMonthFmt.format(new Date(startMs))}, ${startClock}–${endClock} WIB`
  }

  const sameMonth =
    startWib.getUTCFullYear() === endWib.getUTCFullYear() &&
    startWib.getUTCMonth() === endWib.getUTCMonth()
  if (sameMonth) {
    const monthYear = new Intl.DateTimeFormat('id-ID', {
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(adjEndMs))
    return `${pad2(startWib.getUTCDate())}–${pad2(endWib.getUTCDate())} ${monthYear}`
  }

  return `${dayMonthFmt.format(new Date(startMs))}–${dayMonthFmt.format(new Date(adjEndMs))}`
}

export interface CategoryCountdownMeta {
  label: string
  targetMs: number
  remainingMs: number
}

export interface TierCountdownMeta {
  label: string
  remainingMs: number
  state: 'upcoming' | 'active' | 'sold_out' | 'ended'
}

/**
 * Hides contingency/additional waves (`normal-2`) from public buyer UI until its period opens
 * (or Admin switches it manually to OPEN), keeping admin management always intact.
 */
export function isAdditionalTierVisible(
  tier: PricingTier,
  nowMs: number,
  globalSalesMode: SalesMode = 'auto',
): boolean {
  if (tier.id !== 'normal-2') return true
  const mode = getTierControlMode(tier)
  if (mode === 'manual_open') return true
  if (mode === 'manual_closed' || globalSalesMode === 'closed') return false
  if (globalSalesMode === 'coming_soon') return false
  const startMs = parseLocalDateTime(tier.startAt)
  return startMs > 0 && nowMs >= startMs
}

/**
 * Resolves live countdown metadata for each wave card in the pricing schedule matrix.
 */
export function resolveTierCountdown(
  tier: PricingTier,
  tierStatus: TierScheduleStatus,
  nowMs: number,
  globalSalesMode: SalesMode = 'auto',
): TierCountdownMeta {
  if (globalSalesMode === 'closed' || tierStatus === 'DISABLED') {
    return { label: 'Status periode', remainingMs: 0, state: 'ended' }
  }
  if (tierStatus === 'SOLD_OUT') {
    return { label: 'Kuota gelombang', remainingMs: 0, state: 'sold_out' }
  }
  if (tierStatus === 'ENDED') {
    return { label: 'Status periode', remainingMs: 0, state: 'ended' }
  }

  const startMs = parseLocalDateTime(tier.startAt)
  const endMs = parseLocalDateTime(tier.endAt)

  if (tierStatus === 'UPCOMING' || (tierStatus === 'STANDBY' && startMs > nowMs)) {
    return {
      label: 'Dibuka dalam',
      remainingMs: startMs > nowMs ? Math.max(0, startMs - nowMs) : 0,
      state: 'upcoming',
    }
  }

  if (tierStatus === 'ACTIVE' || tierStatus === 'MANUAL_OPEN') {
    if (tierStatus === 'ACTIVE' && endMs > nowMs) {
      return {
        label: 'Berakhir dalam',
        remainingMs: Math.max(0, endMs - nowMs),
        state: 'active',
      }
    }
    if (tierStatus === 'MANUAL_OPEN' && endMs > nowMs && nowMs >= startMs) {
      return {
        label: 'Berakhir dalam',
        remainingMs: Math.max(0, endMs - nowMs),
        state: 'active',
      }
    }
    return { label: 'Sedang berlangsung', remainingMs: 0, state: 'active' }
  }

  return { label: 'Menunggu jadwal', remainingMs: 0, state: 'upcoming' }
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
  const ms = typeof value === 'number' ? value : parseLocalDateTime(value)
  if (!ms || Number.isNaN(ms)) return '-'
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(ms))
}

export function formatTierEndID(value: string): string {
  const str = String(value ?? '').trim()
  if (str.endsWith('T00:00')) {
    const ms = parseLocalDateTime(str)
    if (ms > 0) {
      const prevDay = new Date(ms - 60_000)
      const dateLabel = new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      }).format(prevDay)
      return `${dateLabel}, 24.00`
    }
  }
  return formatDateTimeID(str)
}

export function formatTimeOnlyID(value: string | number): string {
  const ms = typeof value === 'number' ? value : parseLocalDateTime(value)
  if (!ms || Number.isNaN(ms)) return '--:--'
  const wib = toWibShiftedDate(ms)
  return `${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())} WIB`
}

export function normalizeEb1VoucherCode(raw: unknown): string {
  const clean = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '')
  const alnum = clean.replace(/-/g, '')
  if (alnum.startsWith('EB1') && alnum.length === 7) {
    return `EB1-${alnum.slice(3)}`
  }
  return clean.slice(0, 24)
}

export function isOfficialEb1VoucherCode(raw: unknown): boolean {
  const code = normalizeEb1VoucherCode(raw)
  return EARLY_BIRD_1_VOUCHER_PROGRAM.codes.includes(code)
}

export interface OrderCategorySplitStats {
  funrunTickets: number
  kidDashTickets: number
  funrunPaidAmount: number
  kidDashPaidAmount: number
  isGiveaway: boolean
  isEb1Voucher: boolean
}

export interface WaveCategoryRevenueSummary {
  id: string
  name: string
  cap: number
  paidTickets: number
  pendingTickets: number
  paidAmount: number
  paidPct: number
  pendingPct: number
}

/**
 * Splits a single order's ticket counts and PAID revenue cleanly between Umum 5K (`funrun`)
 * and Kids Dash 1K (`kiddash`) so mixed checkouts never double-count Kids Dash revenue inside
 * Umum 5K wave charts or Excel recaps.
 */
export function splitOrderCategoryStats(
  order: RegistrationOrder,
  tier?: PricingTier,
): OrderCategorySplitStats {
  const isGiveaway = Boolean(order.isGiveaway || order.payment.channelId === 'giveaway_code')
  const isEb1Voucher = !isGiveaway && isOfficialEb1VoucherCode(order.promoCode)
  const frPax = order.participants.filter((p) => (p.categoryId ?? order.categoryId) !== 'kiddash')
  const kdPax = order.participants.filter((p) => (p.categoryId ?? order.categoryId) === 'kiddash')

  const funrunTickets = frPax.length
  const kidDashTickets = kdPax.length
  const orderTotal = Math.max(0, Number(order.totalAmount) || 0)

  if (order.payment.status !== 'PAID' || isGiveaway || orderTotal <= 0) {
    return {
      funrunTickets,
      kidDashTickets,
      funrunPaidAmount: 0,
      kidDashPaidAmount: 0,
      isGiveaway,
      isEb1Voucher,
    }
  }

  let kidDashPaidAmount = 0
  if (kdPax.length > 0) {
    const allKdHavePrice = kdPax.every(
      (p) => typeof p.unitPrice === 'number' && Number.isFinite(p.unitPrice),
    )
    if (allKdHavePrice) {
      kidDashPaidAmount = kdPax.reduce((sum, p) => sum + Number(p.unitPrice), 0)
    } else if (frPax.length === 0) {
      kidDashPaidAmount = orderTotal
    } else {
      const fallbackKdPrice = Number(tier?.prices?.kiddash ?? 175_000)
      kidDashPaidAmount = kdPax.length * fallbackKdPrice
    }
  }

  let funrunPaidAmount = 0
  if (frPax.length > 0) {
    const allFrHavePrice = frPax.every(
      (p) => typeof p.unitPrice === 'number' && Number.isFinite(p.unitPrice),
    )
    funrunPaidAmount = allFrHavePrice
      ? frPax.reduce((sum, p) => sum + Number(p.unitPrice), 0)
      : Math.max(0, orderTotal - kidDashPaidAmount)
  }

  return {
    funrunTickets,
    kidDashTickets,
    funrunPaidAmount,
    kidDashPaidAmount,
    isGiveaway,
    isEb1Voucher,
  }
}

/**
 * Summarizes paid/held tickets and paid IDR revenue per Umum 5K wave cleanly separated from Kids Dash 1K.
 * Redeemed Early Bird I voucher orders (EB1-XXXX) are attributed directly to Early Bird I (`war-ticket`),
 * and Christmas Promo (`natal-promo`) Umum 5K tickets are broken out as their own dedicated wave row.
 */
export function summarizeWaveAndCategorySales(
  orders: RegistrationOrder[],
  tiers: PricingTier[],
  kidDashQuota = 150,
): WaveCategoryRevenueSummary[] {
  const tierMap = new Map(tiers.map((t) => [t.id, t]))

  const chartWaveSpecs = tiers.map((t) => ({
    id: t.id,
    name: t.name,
    cap: Number(t.waveQuota) || 0,
  }))
  const eb2Idx = chartWaveSpecs.findIndex((w) => w.id === 'early-bird')
  const promoSpec = {
    id: NATAL_NEW_YEAR_PROMO.id,
    name: NATAL_NEW_YEAR_PROMO.label,
    cap: NATAL_NEW_YEAR_PROMO.funrunTotalSlots,
  }
  if (eb2Idx >= 0) {
    chartWaveSpecs.splice(eb2Idx + 1, 0, promoSpec)
  } else {
    chartWaveSpecs.push(promoSpec)
  }

  const rows: WaveCategoryRevenueSummary[] = chartWaveSpecs.map((t) => {
    let paidTickets = 0
    let pendingTickets = 0
    let paidAmount = 0
    for (const ord of orders) {
      const split = splitOrderCategoryStats(ord, tierMap.get(ord.tierId))
      if (split.isGiveaway || split.funrunTickets <= 0) continue
      const belongsToTier = split.isEb1Voucher ? t.id === 'war-ticket' : ord.tierId === t.id
      if (!belongsToTier) continue
      if (ord.payment.status === 'PAID') {
        paidTickets += split.funrunTickets
        paidAmount += split.funrunPaidAmount
      } else if (ord.payment.status === 'WAITING_VERIFICATION' || ord.payment.status === 'PENDING_PROOF') {
        pendingTickets += split.funrunTickets
      }
    }
    const rawCap = Number(t.cap) || 0
    const cap = Math.max(1, rawCap)
    return {
      id: t.id,
      name: t.name,
      cap: rawCap,
      paidTickets,
      pendingTickets,
      paidAmount,
      paidPct: Math.min(100, Math.round((paidTickets / cap) * 100)),
      pendingPct: Math.min(100, Math.round(((paidTickets + pendingTickets) / cap) * 100)),
    }
  })

  let kdPaid = 0
  let kdPending = 0
  let kdAmount = 0
  for (const ord of orders) {
    const split = splitOrderCategoryStats(ord, tierMap.get(ord.tierId))
    if (split.kidDashTickets <= 0) continue
    if (ord.payment.status === 'PAID') {
      kdPaid += split.kidDashTickets
      kdAmount += split.kidDashPaidAmount
    } else if (ord.payment.status === 'WAITING_VERIFICATION' || ord.payment.status === 'PENDING_PROOF') {
      kdPending += split.kidDashTickets
    }
  }
  const kdCap = Math.max(1, Number(kidDashQuota) || 150)
  rows.push({
    id: 'kiddash',
    name: 'Kids Dash 1K',
    cap: Number(kidDashQuota) || 150,
    paidTickets: kdPaid,
    pendingTickets: kdPending,
    paidAmount: kdAmount,
    paidPct: Math.min(100, Math.round((kdPaid / kdCap) * 100)),
    pendingPct: Math.min(100, Math.round(((kdPaid + kdPending) / kdCap) * 100)),
  })

  return rows
}

export interface DailyPurchaseSummaryRow {
  dateKey: string
  dateLabel: string
  shortLabel: string
  totalOrders: number
  totalTickets: number
  paidOrders: number
  paidTickets: number
  paidFunrunTickets: number
  paidKidDashTickets: number
  paidAmount: number
  waitingOrders: number
  waitingTickets: number
  waitingFunrunTickets: number
  waitingKidDashTickets: number
  waitingAmount: number
  pendingHoldOrders: number
  pendingHoldTickets: number
  closedOrders: number
  closedTickets: number
  incomingTickets: number
  incomingAmount: number
}

const wibDateKeyFmt = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Jakarta',
})

const wibShortDateFmt = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  timeZone: 'Asia/Jakarta',
})

const wibFullDateFmt = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Jakarta',
})

/** Returns the calendar date string `YYYY-MM-DD` in Asia/Jakarta (WIB) for an ISO timestamp or ms epoch. */
export function getWibDateKey(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return wibDateKeyFmt.format(d)
}

/**
 * Aggregates incoming money and ticket counts grouped by the buyer's purchase submission date (`createdAt` in WIB).
 * Results are ordered newest date first (`dateKey` descending).
 */
export function summarizeDailyPurchaseStats(
  orders: RegistrationOrder[],
  tiers: PricingTier[],
): DailyPurchaseSummaryRow[] {
  const tierMap = new Map(tiers.map((t) => [t.id, t]))
  const byDay = new Map<string, DailyPurchaseSummaryRow>()

  for (const ord of orders) {
    const d = new Date(ord.createdAt)
    if (Number.isNaN(d.getTime())) continue
    const dateKey = wibDateKeyFmt.format(d)
    let row = byDay.get(dateKey)
    if (!row) {
      row = {
        dateKey,
        dateLabel: wibFullDateFmt.format(d),
        shortLabel: wibShortDateFmt.format(d),
        totalOrders: 0,
        totalTickets: 0,
        paidOrders: 0,
        paidTickets: 0,
        paidFunrunTickets: 0,
        paidKidDashTickets: 0,
        paidAmount: 0,
        waitingOrders: 0,
        waitingTickets: 0,
        waitingFunrunTickets: 0,
        waitingKidDashTickets: 0,
        waitingAmount: 0,
        pendingHoldOrders: 0,
        pendingHoldTickets: 0,
        closedOrders: 0,
        closedTickets: 0,
        incomingTickets: 0,
        incomingAmount: 0,
      }
      byDay.set(dateKey, row)
    }

    const split = splitOrderCategoryStats(ord, tierMap.get(ord.tierId))
    const ticketCount = split.funrunTickets + split.kidDashTickets || ord.participants.length
    const amount = Math.max(0, Number(ord.totalAmount) || 0)

    row.totalOrders += 1
    row.totalTickets += ticketCount

    if (ord.payment.status === 'PAID') {
      row.paidOrders += 1
      row.paidTickets += ticketCount
      row.paidFunrunTickets += split.funrunTickets
      row.paidKidDashTickets += split.kidDashTickets
      row.paidAmount += amount
    } else if (ord.payment.status === 'WAITING_VERIFICATION') {
      row.waitingOrders += 1
      row.waitingTickets += ticketCount
      row.waitingFunrunTickets += split.funrunTickets
      row.waitingKidDashTickets += split.kidDashTickets
      row.waitingAmount += amount
    } else if (ord.payment.status === 'PENDING_PROOF') {
      row.pendingHoldOrders += 1
      row.pendingHoldTickets += ticketCount
    } else {
      row.closedOrders += 1
      row.closedTickets += ticketCount
    }

    row.incomingTickets = row.paidTickets + row.waitingTickets
    row.incomingAmount = row.paidAmount + row.waitingAmount
  }

  return Array.from(byDay.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey))
}

/**
 * Seasonal Christmas theme window in WIB (Asia/Jakarta, UTC+7):
 * Automatically active from December 1 (00:00:00 WIB) through December 31 (23:59:59 WIB),
 * and automatically turns off starting January 1 (00:00:00 WIB) every year.
 */
export function isChristmasSeasonWib(nowMs: number = Date.now()): boolean {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now()
  const wibDate = new Date(safeMs + WIB_OFFSET_MS)
  return wibDate.getUTCMonth() === 11
}

export function escapeCsvCell(val: unknown): string {
  const str = sanitizeCsvValue(val)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}
