import { computed, ref, watch, type WatchStopHandle } from 'vue'
import {
  createDefaultTiers,
  DEFAULT_CATEGORIES,
  DEFAULT_EVENT_INFO,
  DEFAULT_PAYMENT_INFO,
  EARLY_BIRD_1_VOUCHER_PROGRAM,
  GIVEAWAY_PROGRAM,
  NATAL_NEW_YEAR_PROMO,
  OFFICIAL_QRIS_IMAGE_URL,
  OFFICIAL_QRIS_MERCHANT,
  OFFICIAL_QRIS_SHA256,
} from '@/data/defaultConfig'
import {
  exportDailyPurchaseRecapXlsx,
  exportFullReportXlsx,
  exportParticipantsBiodataXlsx,
  exportPaymentsRecapXlsx,
  normalizeProofImageForExcel,
  type NormalizedExcelImage,
} from '@/utils/excelExport'
import type {
  BuyerContact,
  BuyerView,
  CreateOrderResult,
  EffectiveSalesStatus,
  GiveawayPublicInfo,
  ManualPaymentMethod,
  NatalPromoPublicInfo,
  ParticipantBio,
  PaymentInfoConfig,
  PortalMode,
  PricingTier,
  RaceCategory,
  RaceCategoryId,
  RegistrationOrder,
  SalesMode,
  ScheduleControlMode,
  VoucherPublicInfo,
  WaitlistBroadcast,
  WaitlistEntry,
} from '@/types/funrun'
import {
  escapeCsvCell,
  getTierControlMode,
  isChristmasSeasonWib,
  isNatalPromoWindowWib,
  parseLocalDateTime,
  resolveActiveTier,
  resolveCategorySalesStatus,
} from '@/utils/pricing'
import {
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeEmail,
  sanitizePhoneDigits,
  sanitizeText,
  secureRandomToken,
  toE164IndonesianPhone,
} from '@/utils/security'

export const MAX_TICKETS_PER_ORDER = 4

export type ApiTransport = (input: string, init?: RequestInit) => Promise<Response>

let customTransport: ApiTransport | null = null

/** Allows headless Node tests to wire the real Fetch handlers directly without an HTTP socket. */
export function setApiTransportForTests(transport: ApiTransport | null): void {
  customTransport = transport
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (customTransport) {
    return customTransport(path, init)
  }
  return fetch(path, {
    credentials: 'same-origin',
    ...init,
  })
}

const SESSION_KEYS = {
  activeOrder: 'jtownrun_active_order_v7',
  checkoutIdempKey: 'jtownrun_checkout_idemp_key',
  holdSecrets: 'jtownrun_hold_secrets_v7',
  myWaitlist: 'jtownrun_my_waitlist_v7',
} as const

const hasSessionStorage = (): boolean =>
  typeof globalThis !== 'undefined' && typeof globalThis.sessionStorage !== 'undefined'

function readSessionJson<T>(key: string, fallback: T): T {
  if (!hasSessionStorage()) return fallback
  try {
    const raw = globalThis.sessionStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeSessionJson(key: string, value: unknown): void {
  if (!hasSessionStorage()) return
  try {
    if (value === null || value === undefined) {
      globalThis.sessionStorage.removeItem(key)
    } else {
      globalThis.sessionStorage.setItem(key, JSON.stringify(value))
    }
  } catch {
    // ignore quota errors
  }
}

const memoryHoldSecrets = new Map<string, string>()

function readHoldSecrets(): Record<string, string> {
  const persisted = readSessionJson<Record<string, string>>(SESSION_KEYS.holdSecrets, {})
  for (const [k, v] of memoryHoldSecrets.entries()) {
    persisted[k] = v
  }
  return persisted
}

function saveHoldSecret(orderId: string, secret: string): void {
  memoryHoldSecrets.set(orderId, secret)
  const map = readHoldSecrets()
  map[orderId] = secret
  writeSessionJson(SESSION_KEYS.holdSecrets, map)
}

function getHoldSecret(orderId: string): string {
  return memoryHoldSecrets.get(orderId) ?? readHoldSecrets()[orderId] ?? ''
}

function removeHoldSecret(orderId: string): void {
  memoryHoldSecrets.delete(orderId)
  const map = readHoldSecrets()
  delete map[orderId]
  writeSessionJson(SESSION_KEYS.holdSecrets, map)
}

function readHashPortalMode(): PortalMode {
  if (typeof window === 'undefined') return 'buyer'
  const hash = window.location.hash.toLowerCase()
  const pathname = window.location.pathname.toLowerCase()
  if (
    hash.startsWith('#/admin') ||
    hash === '#admin' ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  ) {
    return 'admin'
  }
  return 'buyer'
}

function scrollWindowTop(): void {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

// --- Reactive Global Store State ---
const portalMode = ref<PortalMode>(readHashPortalMode())
const buyerView = ref<BuyerView>('home')
const preselectedCategoryId = ref<RaceCategoryId>('funrun')

const storageMode = ref<'supabase' | 'memory'>('memory')
const categories = ref<RaceCategory[]>(structuredClone(DEFAULT_CATEGORIES))
const tiers = ref<PricingTier[]>(createDefaultTiers())
const giveaway = ref<GiveawayPublicInfo>({
  codeLabel: GIVEAWAY_PROGRAM.code,
  promoPeriodLabel: GIVEAWAY_PROGRAM.promoPeriodLabel,
  announcementLabel: GIVEAWAY_PROGRAM.announcementLabel,
  totalSlots: GIVEAWAY_PROGRAM.totalSlots,
  usedSlots: 0,
  remainingSlots: GIVEAWAY_PROGRAM.totalSlots,
  activeFrom: GIVEAWAY_PROGRAM.activeFrom,
  activeUntil: GIVEAWAY_PROGRAM.activeUntil,
})
const voucherProgram = ref<VoucherPublicInfo>({
  label: EARLY_BIRD_1_VOUCHER_PROGRAM.label,
  price: EARLY_BIRD_1_VOUCHER_PROGRAM.price,
  totalSlots: EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots,
  usedSlots: 0,
  remainingSlots: EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots,
})
const natalPromo = ref<NatalPromoPublicInfo>({
  id: NATAL_NEW_YEAR_PROMO.id,
  label: NATAL_NEW_YEAR_PROMO.label,
  price: NATAL_NEW_YEAR_PROMO.price,
  funrunPrice: NATAL_NEW_YEAR_PROMO.funrunPrice,
  kiddashPrice: NATAL_NEW_YEAR_PROMO.kiddashPrice,
  startAt: NATAL_NEW_YEAR_PROMO.startAt,
  endAt: NATAL_NEW_YEAR_PROMO.endAt,
  funrunTotalSlots: NATAL_NEW_YEAR_PROMO.funrunTotalSlots,
  funrunConfirmedSlots: 0,
  funrunReservedSlots: 0,
  funrunUsedSlots: 0,
  funrunRemainingSlots: NATAL_NEW_YEAR_PROMO.funrunTotalSlots,
  kiddashTotalSlots: NATAL_NEW_YEAR_PROMO.kiddashTotalSlots,
  kiddashConfirmedSlots: 0,
  kiddashReservedSlots: 0,
  kiddashUsedSlots: 0,
  kiddashRemainingSlots: NATAL_NEW_YEAR_PROMO.kiddashTotalSlots,
})
const salesMode = ref<SalesMode>('auto')
const paymentInfo = ref<PaymentInfoConfig>({ ...DEFAULT_PAYMENT_INFO })
const orders = ref<RegistrationOrder[]>([])
const waitlist = ref<WaitlistEntry[]>([])
const lastBroadcast = ref<WaitlistBroadcast | null>(null)
const myWaitlistEntry = ref<WaitlistEntry | null>(
  readSessionJson<WaitlistEntry | null>(SESSION_KEYS.myWaitlist, null),
)

const isSubmittingCheckout = ref(false)
const isUploadingProof = ref(false)
const isSyncingPublic = ref(false)
const lastLookupError = ref('')
const registrationResetTick = ref(0)

const adminSessionExpiresAt = ref<number | null>(null)
const isAdminAuthenticated = ref<boolean>(false)
const isCheckingAdminSession = ref<boolean>(false)
const adminLockoutUntilMs = ref<number>(0)

const nowMs = ref<number>(Date.now())
const simulatedNowMs = ref<number | null>(null)
let serverClockOffsetMs = 0
let initialized = false
let intervalHandle: ReturnType<typeof globalThis.setInterval> | null = null
let scheduleSyncWatchHandle: WatchStopHandle | null = null
let boundarySyncTimer: ReturnType<typeof globalThis.setTimeout> | null = null

interface ServerCategorySummary {
  id: RaceCategoryId
  name: string
  quota: number
  salesMode?: ScheduleControlMode
  openAt?: string
  closeAt?: string
  confirmedCount: number
  reservedCount: number
  availableCount: number
}

function mergeServerCategories(serverCats: ServerCategorySummary[]): void {
  if (!Array.isArray(serverCats) || serverCats.length === 0) return
  categories.value = DEFAULT_CATEGORIES.map((defCat) => {
    const srv = serverCats.find((c) => c.id === defCat.id)
    if (!srv) return structuredClone(defCat)
    return {
      ...structuredClone(defCat),
      quota: srv.quota,
      salesMode: srv.salesMode ?? 'auto',
      openAt: srv.openAt ?? '',
      closeAt: srv.closeAt ?? '',
      registeredCount: srv.confirmedCount,
      reservedCount: srv.reservedCount,
      availableCount: srv.availableCount,
    }
  })
}

function upsertOrderInList(order: RegistrationOrder): void {
  const idx = orders.value.findIndex((o) => o.orderId === order.orderId)
  if (idx >= 0) {
    orders.value[idx] = order
  } else {
    orders.value.unshift(order)
  }
}

function ensureInitialized(): void {
  if (initialized) return
  initialized = true

  // Restore any active buyer order saved in this tab session so refresh is effortless
  const cachedOrder = readSessionJson<RegistrationOrder | null>(SESSION_KEYS.activeOrder, null)
  if (cachedOrder) {
    upsertOrderInList(cachedOrder)
  }

  if (typeof window !== 'undefined') {
    intervalHandle = globalThis.setInterval(() => {
      const currentNow = Date.now() + serverClockOffsetMs
      nowMs.value = currentNow
      if (simulatedNowMs.value !== null) {
        simulatedNowMs.value += 1000
      }
      if (
        isAdminAuthenticated.value &&
        adminSessionExpiresAt.value !== null &&
        currentNow > adminSessionExpiresAt.value
      ) {
        void logoutAdmin()
      }
    }, 1000)

    const syncPortalFromUrl = () => {
      portalMode.value = readHashPortalMode()
    }
    window.addEventListener('hashchange', syncPortalFromUrl)
    window.addEventListener('popstate', syncPortalFromUrl)

    // Immediately pull live server quotas & pricing
    void refreshPublicState()

    // Automatically re-sync live server quotas right after any scheduled wave/category rollover
    scheduleSyncWatchHandle = watch(
      () => `${pricingState.value.phase}:${pricingState.value.activeTier.id}:${effectiveSalesStatus.value}`,
      (_next, prev) => {
        if (!prev) return
        if (boundarySyncTimer !== null) {
          globalThis.clearTimeout(boundarySyncTimer)
        }
        boundarySyncTimer = globalThis.setTimeout(() => {
          boundarySyncTimer = null
          void refreshPublicState()
        }, 2500)
      },
    )
  }
}

export function stopStoreClock(): void {
  if (intervalHandle !== null) {
    globalThis.clearInterval(intervalHandle)
    intervalHandle = null
  }
  if (scheduleSyncWatchHandle !== null) {
    scheduleSyncWatchHandle()
    scheduleSyncWatchHandle = null
  }
  if (boundarySyncTimer !== null) {
    globalThis.clearTimeout(boundarySyncTimer)
    boundarySyncTimer = null
  }
  serverClockOffsetMs = 0
  initialized = false
}

const effectiveNowMs = computed<number>(() => simulatedNowMs.value ?? nowMs.value)
const isChristmasSeason = computed<boolean>(() => isChristmasSeasonWib(effectiveNowMs.value))
const pricingState = computed(() => resolveActiveTier(tiers.value, effectiveNowMs.value))

function getCategorySalesStatus(categoryId: RaceCategoryId): EffectiveSalesStatus {
  const cat = categories.value.find((c) => c.id === categoryId)
  return resolveCategorySalesStatus(
    cat,
    salesMode.value,
    pricingState.value.phase,
    effectiveNowMs.value,
    pricingState.value.activeTier,
    natalPromo.value,
  )
}

const effectiveSalesStatus = computed<EffectiveSalesStatus>(() => {
  if (salesMode.value === 'coming_soon') return 'COMING_SOON'
  if (salesMode.value === 'closed') return 'CLOSED'
  const statuses = categories.value.map((c) => getCategorySalesStatus(c.id))
  if (statuses.includes('OPEN')) return 'OPEN'
  if (statuses.includes('COMING_SOON')) return 'COMING_SOON'
  return 'CLOSED'
})
const isSalesOpen = computed<boolean>(() => effectiveSalesStatus.value === 'OPEN')
const adminLockoutRemainingSec = computed<number>(() =>
  Math.max(0, Math.ceil((adminLockoutUntilMs.value - nowMs.value) / 1000)),
)

const isNatalPromoLive = computed<boolean>(() => {
  if (effectiveSalesStatus.value !== 'OPEN') return false
  if (!isNatalPromoWindowWib(natalPromo.value, effectiveNowMs.value)) return false
  const funrunOpen =
    getCategorySalesStatus('funrun') === 'OPEN' && natalPromo.value.funrunRemainingSlots > 0
  const kiddashOpen =
    getCategorySalesStatus('kiddash') === 'OPEN' && natalPromo.value.kiddashRemainingSlots > 0
  return funrunOpen || kiddashOpen
})

const isNatalPromoFunrunLive = computed<boolean>(() => isNatalPromoFunrunActiveNow())

const msUntilNatalPromoEnd = computed<number>(() => {
  if (!isNatalPromoLive.value) return 0
  return Math.max(0, parseLocalDateTime(natalPromo.value.endAt) - effectiveNowMs.value)
})

function isNatalPromoFunrunActiveNow(): boolean {
  return (
    salesMode.value !== 'closed' &&
    salesMode.value !== 'coming_soon' &&
    isNatalPromoWindowWib(natalPromo.value, effectiveNowMs.value) &&
    natalPromo.value.funrunRemainingSlots > 0
  )
}

function getCategoryQuotaCap(categoryId: RaceCategoryId): number {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return 0
  if (categoryId === 'funrun') {
    if (isNatalPromoFunrunActiveNow() && cat.quota >= natalPromo.value.funrunTotalSlots) {
      return natalPromo.value.funrunTotalSlots
    }
    const waveCap = Number(pricingState.value.activeTier.waveQuota) || 0
    if (waveCap > 0 && cat.quota >= waveCap) return waveCap
  }
  return cat.quota
}

function getReservedPendingCount(categoryId: RaceCategoryId): number {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return 0
  if (categoryId === 'funrun') {
    if (isNatalPromoFunrunActiveNow()) {
      return natalPromo.value.funrunReservedSlots
    }
    const t = pricingState.value.activeTier
    const waveCap = Number(t.waveQuota) || 0
    if (waveCap > 0 && cat.quota >= waveCap && typeof t.waveReservedCount === 'number') {
      return t.waveReservedCount
    }
  }
  return cat.reservedCount ?? 0
}

function getAvailableQuota(categoryId: RaceCategoryId): number {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return 0
  const catAvailable =
    typeof cat.availableCount === 'number'
      ? Math.max(0, cat.availableCount)
      : Math.max(0, cat.quota - cat.registeredCount - (cat.reservedCount ?? 0))
  if (categoryId === 'funrun') {
    if (isNatalPromoFunrunActiveNow()) {
      return Math.min(catAvailable, Math.max(0, natalPromo.value.funrunRemainingSlots))
    }
    const t = pricingState.value.activeTier
    const waveCap = Number(t.waveQuota) || 0
    if (waveCap > 0 && typeof t.waveAvailableCount === 'number') {
      return Math.min(catAvailable, Math.max(0, t.waveAvailableCount))
    }
  }
  return catAvailable
}

function clearAdminOrdersFromPublicMemory(): void {
  const active = readSessionJson<RegistrationOrder | null>(SESSION_KEYS.activeOrder, null)
  orders.value = active ? [active] : []
}

function clearNonPendingSessionOrder(): boolean {
  const saved = getActiveSessionOrder()
  const isUnexpiredPending =
    saved?.payment.status === 'PENDING_PROOF' &&
    new Date(saved.payment.expiresAt).getTime() > nowMs.value

  // Allow buyers who already uploaded proof or finished/failed an order to start cleanly via CTAs
  if (saved && !isUnexpiredPending) {
    saveActiveOrder(null)
    clearAdminOrdersFromPublicMemory()
    rotateCheckoutIdempotencyKey()
    registrationResetTick.value += 1
    return true
  }
  return false
}

function switchPortal(mode: PortalMode): void {
  portalMode.value = mode
  if (mode === 'buyer') {
    clearAdminOrdersFromPublicMemory()
  }
  if (typeof window !== 'undefined') {
    const targetHash = mode === 'admin' ? '#/admin' : '#/'
    if (mode === 'buyer' && window.location.pathname.toLowerCase().startsWith('/admin')) {
      window.history.replaceState(null, '', '/')
    }
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
  }
  scrollWindowTop()
}

function setBuyerView(view: BuyerView): void {
  if (portalMode.value !== 'buyer') {
    switchPortal('buyer')
  }
  buyerView.value = view
  scrollWindowTop()
}

function startRegistration(categoryId?: RaceCategoryId): void {
  if (categoryId) {
    preselectedCategoryId.value = categoryId
  }
  clearNonPendingSessionOrder()
  setBuyerView('register')
  void refreshPublicState()
}

function openRegistrationTab(): void {
  clearNonPendingSessionOrder()
  setBuyerView('register')
  void refreshPublicState()
}

// --- Public Server API Sync ---
function applyLockedPaymentInfo(serverPaymentInfo?: PaymentInfoConfig): void {
  paymentInfo.value = {
    ...DEFAULT_PAYMENT_INFO,
    ...(serverPaymentInfo ?? {}),
    qrisImageUrl: OFFICIAL_QRIS_IMAGE_URL,
    qrisSha256: OFFICIAL_QRIS_SHA256,
    qrisMerchantName: OFFICIAL_QRIS_MERCHANT,
  }
}
async function refreshPublicState(): Promise<void> {
  if (typeof window === 'undefined' && !customTransport) return
  isSyncingPublic.value = true
  try {
    const res = await apiFetch('/api/tickets', { method: 'GET' })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      serverNowMs?: number
      storageMode?: 'supabase' | 'memory'
      salesMode?: SalesMode
      tiers?: PricingTier[]
      categories?: ServerCategorySummary[]
      giveaway?: GiveawayPublicInfo
      voucherProgram?: VoucherPublicInfo
      natalPromo?: NatalPromoPublicInfo
      paymentInfo?: PaymentInfoConfig
    }
    if (res.ok && data.ok) {
      if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
        const rawDelta = data.serverNowMs - Date.now()
        serverClockOffsetMs = Math.abs(rawDelta) > 10_000 ? rawDelta : 0
        nowMs.value = Date.now() + serverClockOffsetMs
      }
      if (data.storageMode) storageMode.value = data.storageMode
      if (data.salesMode) salesMode.value = data.salesMode
      if (Array.isArray(data.tiers) && data.tiers.length > 0) tiers.value = data.tiers
      if (Array.isArray(data.categories)) mergeServerCategories(data.categories)
      if (data.giveaway) giveaway.value = { ...giveaway.value, ...data.giveaway }
      if (data.voucherProgram) voucherProgram.value = { ...voucherProgram.value, ...data.voucherProgram }
      if (data.natalPromo) natalPromo.value = { ...natalPromo.value, ...data.natalPromo }
      if (data.paymentInfo) applyLockedPaymentInfo(data.paymentInfo)
    }
  } catch {
    // keep last known snapshot on transient network drop
  } finally {
    isSyncingPublic.value = false
  }
}

export function generateIdempotencyKey(): string {
  return `IDEMP-JTR-${Date.now().toString(36).toUpperCase()}-${secureRandomToken(8)}`
}

function getOrCreateCheckoutIdempotencyKey(): string {
  if (!hasSessionStorage()) return generateIdempotencyKey()
  try {
    const existing = globalThis.sessionStorage.getItem(SESSION_KEYS.checkoutIdempKey)
    if (existing && /^IDEMP-JTR-[A-Z0-9-]+$/.test(existing)) return existing
    const fresh = generateIdempotencyKey()
    globalThis.sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
    return fresh
  } catch {
    return generateIdempotencyKey()
  }
}

function rotateCheckoutIdempotencyKey(): string {
  const fresh = generateIdempotencyKey()
  if (hasSessionStorage()) {
    try {
      globalThis.sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
    } catch {
      // ignore
    }
  }
  return fresh
}

function saveActiveOrder(order: RegistrationOrder | null): void {
  writeSessionJson(SESSION_KEYS.activeOrder, order)
  if (order) {
    upsertOrderInList(order)
  }
}

function getActiveSessionOrder(): RegistrationOrder | null {
  const saved = readSessionJson<RegistrationOrder | null>(SESSION_KEYS.activeOrder, null)
  if (!saved) return null
  return orders.value.find((o) => o.orderId === saved.orderId) ?? saved
}

function getOrderById(orderId: string): RegistrationOrder | null {
  return orders.value.find((o) => o.orderId === orderId) ?? null
}

function canCancelHold(orderId: string): boolean {
  return Boolean(getHoldSecret(orderId))
}

/**
 * Atomic server-side Ticket War checkout triggered immediately when the buyer clicks
 * "Lanjut ke Pembayaran" (locks adult Fun Run 5K and/or child Kids Dash 1K seats for 10m).
 */
async function checkoutAndLockSeats(params: {
  buyer: BuyerContact
  participants: ParticipantBio[]
  waiverAccepted: boolean
  preferredMethod?: ManualPaymentMethod
  idempotencyKey: string
  expectedTierId?: string
  expectedTotalAmount?: number
  promoCode?: string
}): Promise<CreateOrderResult> {
  if (!params.waiverAccepted) {
    throw new Error('Pernyataan kesehatan dan ketentuan peserta wajib disetujui.')
  }
  if (params.participants.length < 1 || params.participants.length > MAX_TICKETS_PER_ORDER) {
    throw new Error(`Maksimal pembelian adalah ${MAX_TICKETS_PER_ORDER} tiket per pemesanan.`)
  }

  isSubmittingCheckout.value = true
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'checkout',
        idempotencyKey: params.idempotencyKey,
        preferredMethod: 'qris_statis',
        expectedTierId: params.expectedTierId,
        expectedTotalAmount: params.expectedTotalAmount,
        promoCode: params.promoCode ? sanitizeText(params.promoCode, 24).toUpperCase() : undefined,
        buyer: {
          fullName: sanitizeText(params.buyer.fullName, 80),
          email: sanitizeEmail(params.buyer.email),
          phone: sanitizePhoneDigits(params.buyer.phone),
        },
        participants: params.participants,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      resumed?: boolean
      order?: RegistrationOrder
      holdSecret?: string
      existingOrder?: RegistrationOrder
      code?: string
      error?: string
    }

    await refreshPublicState()

    if (res.ok && data.ok && data.order) {
      if (data.holdSecret) {
        saveHoldSecret(data.order.orderId, data.holdSecret)
      }
      saveActiveOrder(data.order)
      return {
        order: data.order,
        resumed: Boolean(data.resumed),
        holdSecret: data.holdSecret,
        guardMessage: data.resumed
          ? `Melanjutkan pesanan aktif Anda (${data.order.bookingCode}) agar tidak terjadi pemesanan ganda.`
          : undefined,
      }
    }

    throw new Error(data.error || 'Gagal mengunci kuota tiket. Silakan coba lagi.')
  } finally {
    isSubmittingCheckout.value = false
  }
}

async function uploadOrderPaymentProof(params: {
  orderId: string
  bookingCode: string
  paymentMethod: ManualPaymentMethod
  paymentUniqueId?: string
  fileBase64: string
  senderName?: string
  note?: string
}): Promise<{ ok: boolean; order?: RegistrationOrder; message: string }> {
  isUploadingProof.value = true
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'upload_proof',
        orderId: params.orderId,
        bookingCode: params.bookingCode,
        paymentMethod: 'qris_statis',
        paymentUniqueId: params.paymentUniqueId,
        fileBase64: params.fileBase64,
        senderName: sanitizeText(params.senderName ?? '', 80),
        note: sanitizeText(params.note ?? '', 160),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      error?: string
    }

    await refreshPublicState()

    if (res.ok && data.ok && data.order) {
      removeHoldSecret(data.order.orderId)
      saveActiveOrder(data.order)
      rotateCheckoutIdempotencyKey()
      return {
        ok: true,
        order: data.order,
        message:
          'Bukti pembayaran berhasil dikirim! Kuota tiket Anda aman terkunci menunggu verifikasi panitia.',
      }
    }

    return {
      ok: false,
      message: data.error || 'Gagal mengunggah bukti pembayaran.',
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Koneksi terputus saat mengunggah bukti.',
    }
  } finally {
    isUploadingProof.value = false
  }
}

async function checkEb1VoucherCode(promoCode: string): Promise<{
  ok: boolean
  promoCode?: string
  price?: number
  label?: string
  message: string
}> {
  const clean = sanitizeText(promoCode, 24).toUpperCase()
  if (!clean) {
    return { ok: false, message: 'Masukkan kode voucher terlebih dahulu.' }
  }
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'check_voucher', promoCode: clean }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      promoCode?: string
      price?: number
      label?: string
      error?: string
    }
    if (res.ok && data.ok && data.promoCode) {
      return {
        ok: true,
        promoCode: data.promoCode,
        price: data.price ?? EARLY_BIRD_1_VOUCHER_PROGRAM.price,
        label: data.label ?? EARLY_BIRD_1_VOUCHER_PROGRAM.label,
        message: `Voucher ${data.promoCode} aktif! Harga tiket menjadi Rp ${(data.price ?? EARLY_BIRD_1_VOUCHER_PROGRAM.price).toLocaleString('id-ID')}.`,
      }
    }
    return { ok: false, message: data.error || 'Kode voucher tidak valid atau sudah digunakan.' }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal memeriksa kode voucher ke server.',
    }
  }
}

async function applyEb1VoucherToOrder(params: {
  orderId: string
  bookingCode: string
  promoCode: string
}): Promise<{ ok: boolean; order?: RegistrationOrder; message: string }> {
  isUploadingProof.value = true
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'apply_voucher',
        orderId: params.orderId,
        bookingCode: params.bookingCode,
        promoCode: sanitizeText(params.promoCode, 24).toUpperCase(),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      error?: string
    }
    await refreshPublicState()
    if (res.ok && data.ok && data.order) {
      saveActiveOrder(data.order)
      return {
        ok: true,
        order: data.order,
        message: `Voucher ${data.order.promoCode} aktif! Silakan bayar pas Rp ${data.order.totalAmount.toLocaleString('id-ID')} via QRIS lalu unggah bukti transfer.`,
      }
    }
    return {
      ok: false,
      message: data.error || 'Gagal menerapkan kode voucher pada pesanan ini.',
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Koneksi terputus saat menerapkan kode voucher.',
    }
  } finally {
    isUploadingProof.value = false
  }
}

async function claimGiveawayCode(params: {
  orderId: string
  bookingCode: string
  promoCode: string
  senderName?: string
}): Promise<{ ok: boolean; order?: RegistrationOrder; message: string }> {
  isUploadingProof.value = true
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'claim_giveaway',
        orderId: params.orderId,
        bookingCode: params.bookingCode,
        promoCode: sanitizeText(params.promoCode, 24).toUpperCase(),
        senderName: sanitizeText(params.senderName ?? '', 80),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      error?: string
    }

    await refreshPublicState()

    if (res.ok && data.ok && data.order) {
      removeHoldSecret(data.order.orderId)
      saveActiveOrder(data.order)
      rotateCheckoutIdempotencyKey()
      return {
        ok: true,
        order: data.order,
        message: 'Kode referal berhasil diklaim! Menunggu persetujuan panitia untuk penerbitan E-Ticket.',
      }
    }

    return {
      ok: false,
      message: data.error || 'Gagal memproses kode referal.',
    }
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Koneksi terputus saat memproses kode referal.',
    }
  } finally {
    isUploadingProof.value = false
  }
}

async function cancelActiveHold(
  orderId: string,
  bookingCode: string,
): Promise<{ ok: boolean; message: string }> {
  const holdSecret = getHoldSecret(orderId)
  if (!holdSecret) {
    return { ok: false, message: 'Kunci kuota hanya dapat dibatalkan dari sesi pembuat pesanan.' }
  }
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'cancel_hold',
        orderId,
        bookingCode,
        holdSecret,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (res.ok && data.ok) {
      removeHoldSecret(orderId)
      saveActiveOrder(null)
      rotateCheckoutIdempotencyKey()
      await refreshPublicState()
      return { ok: true, message: 'Kunci slot dibatalkan. Anda dapat mengubah pesanan sekarang.' }
    }
    return { ok: false, message: data.error || 'Gagal membatalkan kunci slot.' }
  } catch {
    return { ok: false, message: 'Gagal terhubung ke server untuk membatalkan kunci slot.' }
  }
}

async function lookupOrdersFromServer(query: string): Promise<RegistrationOrder[]> {
  lastLookupError.value = ''
  const q = sanitizeText(query, 100)
  if (q.length < 4) return []
  try {
    const res = await apiFetch(`/api/tickets?lookup=${encodeURIComponent(q)}`, { method: 'GET' })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      orders?: RegistrationOrder[]
      categories?: ServerCategorySummary[]
      error?: string
    }
    if (res.ok && data.ok) {
      if (Array.isArray(data.categories)) mergeServerCategories(data.categories)
      const list = Array.isArray(data.orders) ? data.orders : []
      for (const ord of list) {
        if (ord.orderId) upsertOrderInList(ord)
      }
      return list
    }
    lastLookupError.value =
      data.error ||
      (res.status === 429
        ? 'Terlalu banyak permintaan cek status. Tunggu sebentar lalu coba lagi.'
        : 'Gagal memeriksa status pesanan dari server.')
    return []
  } catch {
    lastLookupError.value = 'Koneksi ke server terputus saat memeriksa status pesanan.'
    return []
  }
}

async function addWaitlistEntry(
  entry: Omit<WaitlistEntry, 'id' | 'createdAt'>,
): Promise<WaitlistEntry> {
  const cleanName = sanitizeText(entry.name, 80)
  const cleanEmail = sanitizeEmail(entry.email)
  const cleanPhone = sanitizePhoneDigits(entry.phone)
  if (cleanName.length < 2) throw new Error('Nama lengkap minimal 2 karakter.')
  if (!isValidEmail(cleanEmail)) throw new Error('Format email tidak valid.')
  if (!isValidIndonesianPhone(cleanPhone)) throw new Error('Nomor WhatsApp tidak valid.')

  const res = await apiFetch('/api/tickets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'waitlist',
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      categoryId: entry.categoryId,
    }),
  })
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean
    entry?: WaitlistEntry
    error?: string
  }
  if (!res.ok || !data.ok || !data.entry) {
    throw new Error(data.error || 'Gagal menyimpan pendaftaran pengingat.')
  }
  myWaitlistEntry.value = data.entry
  writeSessionJson(SESSION_KEYS.myWaitlist, data.entry)
  return data.entry
}

// --- Admin Authentication & Server Orders Management ---
async function checkAdminSession(): Promise<boolean> {
  if (typeof window === 'undefined' && !customTransport) {
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  }
  isCheckingAdminSession.value = true
  try {
    const res = await apiFetch('/api/admin-auth', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
    const data = (await res.json().catch(() => ({}))) as {
      authenticated?: boolean
      expiresAt?: number | null
    }
    if (res.ok && data.authenticated) {
      isAdminAuthenticated.value = true
      adminSessionExpiresAt.value = typeof data.expiresAt === 'number' ? data.expiresAt : null
      await refreshAdminSnapshot()
      return true
    }
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  } catch {
    isAdminAuthenticated.value = false
    adminSessionExpiresAt.value = null
    return false
  } finally {
    isCheckingAdminSession.value = false
  }
}

async function loginAdmin(
  pin: string,
): Promise<{ ok: boolean; error?: string; lockoutSec?: number }> {
  const currentNow = Date.now()
  if (currentNow < adminLockoutUntilMs.value) {
    const remaining = Math.max(1, Math.ceil((adminLockoutUntilMs.value - currentNow) / 1000))
    return {
      ok: false,
      lockoutSec: remaining,
      error: `Terlalu banyak percobaan gagal. Coba lagi dalam ${remaining} detik.`,
    }
  }
  const cleanPin = sanitizeText(pin, 64)
  if (!cleanPin) return { ok: false, error: 'Masukkan PIN Admin terlebih dahulu.' }

  try {
    const res = await apiFetch('/api/admin-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', pin: cleanPin }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      authenticated?: boolean
      expiresAt?: number | null
      lockoutSec?: number
      error?: string
    }

    if (res.ok && data.ok && data.authenticated) {
      isAdminAuthenticated.value = true
      adminSessionExpiresAt.value = typeof data.expiresAt === 'number' ? data.expiresAt : null
      adminLockoutUntilMs.value = 0
      await refreshAdminSnapshot()
      return { ok: true }
    }

    if (typeof data.lockoutSec === 'number' && data.lockoutSec > 0) {
      adminLockoutUntilMs.value = Date.now() + data.lockoutSec * 1000
    }
    return { ok: false, lockoutSec: data.lockoutSec, error: data.error || 'PIN Admin tidak sesuai.' }
  } catch {
    return { ok: false, error: 'Gagal terhubung ke server autentikasi Admin.' }
  }
}

async function logoutAdmin(): Promise<void> {
  isAdminAuthenticated.value = false
  adminSessionExpiresAt.value = null
  simulatedNowMs.value = null
  clearAdminOrdersFromPublicMemory()
  try {
    await apiFetch('/api/admin-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' }),
    })
  } catch {
    // ignore
  }
}

async function refreshAdminSnapshot(opts?: { preserveConfigEdits?: boolean }): Promise<void> {
  try {
    const res = await apiFetch('/api/admin-orders', { method: 'GET' })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      storageMode?: 'supabase' | 'memory'
      salesMode?: SalesMode
      tiers?: PricingTier[]
      categories?: ServerCategorySummary[]
      giveaway?: GiveawayPublicInfo
      orders?: RegistrationOrder[]
      waitlist?: WaitlistEntry[]
      paymentInfo?: PaymentInfoConfig
    }
    if (res.ok && data.ok) {
      if (data.storageMode) storageMode.value = data.storageMode
      if (data.salesMode) salesMode.value = data.salesMode
      if (!opts?.preserveConfigEdits) {
        if (Array.isArray(data.tiers) && data.tiers.length > 0) tiers.value = data.tiers
        if (Array.isArray(data.categories)) mergeServerCategories(data.categories)
      }
      if (data.giveaway) giveaway.value = { ...giveaway.value, ...data.giveaway }
      if (Array.isArray(data.orders)) orders.value = data.orders
      if (Array.isArray(data.waitlist)) waitlist.value = data.waitlist
      if (data.paymentInfo) applyLockedPaymentInfo(data.paymentInfo)
    }
  } catch {
    // ignore transient drops
  }
}

async function adminApproveOrder(orderId: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', orderId }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      error?: string
    }
    if (res.ok && data.ok && data.order) {
      upsertOrderInList(data.order)
      await refreshPublicState()
      return {
        ok: true,
        message: `Pesanan ${data.order.bookingCode} disetujui! BIB & E-Ticket diterbitkan (${data.order.eticket?.lastNote ?? 'siap diunduh'}).`,
      }
    }
    return { ok: false, message: data.error || 'Gagal menyetujui pesanan.' }
  } catch {
    return { ok: false, message: 'Gagal terhubung ke server saat menyetujui pesanan.' }
  }
}

async function adminRejectOrder(
  orderId: string,
  reason = '',
): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reject', orderId, reason }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      error?: string
    }
    if (res.ok && data.ok && data.order) {
      upsertOrderInList(data.order)
      await refreshPublicState()
      return {
        ok: true,
        message: `Pesanan ${data.order.bookingCode} ditolak dan kuota telah dilepas kembali ke publik.`,
      }
    }
    return { ok: false, message: data.error || 'Gagal menolak pesanan.' }
  } catch {
    return { ok: false, message: 'Gagal terhubung ke server saat menolak pesanan.' }
  }
}

async function adminAttachPaymentProof(params: {
  orderId: string
  fileBase64: string
  senderName: string
  note?: string
  approveImmediately?: boolean
}): Promise<{ ok: boolean; approved?: boolean; order?: RegistrationOrder; message: string }> {
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'attach_proof',
        orderId: params.orderId,
        fileBase64: params.fileBase64,
        senderName: sanitizeText(params.senderName, 80),
        note: sanitizeText(params.note ?? '', 160),
        approveImmediately: Boolean(params.approveImmediately),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      approved?: boolean
      order?: RegistrationOrder
      error?: string
    }
    if (data.order) {
      upsertOrderInList(data.order)
      await refreshPublicState()
    }
    if (res.ok && data.ok && data.order) {
      return {
        ok: true,
        approved: Boolean(data.approved),
        order: data.order,
        message: data.approved
          ? `Bukti dari WhatsApp tersimpan & pesanan ${data.order.bookingCode} disetujui LUNAS (${data.order.eticket?.lastNote ?? 'E-Ticket diterbitkan'}).`
          : `Bukti transfer dari WhatsApp untuk ${data.order.bookingCode} tersimpan — siap disetujui di antrean Menunggu Verifikasi.`,
      }
    }
    return {
      ok: false,
      order: data.order,
      message: data.error || 'Gagal mengunggah bukti titipan ke server.',
    }
  } catch {
    return { ok: false, message: 'Gagal terhubung ke server saat mengunggah bukti pesanan.' }
  }
}

async function resendOrderETicketEmail(
  orderId: string,
  overrideEmail?: string,
): Promise<{ ok: boolean; message: string }> {
  const existing = getOrderById(orderId)
  if (!existing || existing.payment.status !== 'PAID') {
    return { ok: false, message: 'E-Ticket hanya dapat dikirim untuk pesanan yang sudah disetujui.' }
  }
  // Admin portal resends via authenticated admin endpoint; buyer portal calls /api/send-eticket directly
  if (portalMode.value === 'admin' && isAdminAuthenticated.value) {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend_email', orderId, email: overrideEmail }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      message?: string
      error?: string
    }
    if (res.ok && data.ok && data.order) {
      upsertOrderInList(data.order)
      return { ok: true, message: data.message || 'Email E-Ticket berhasil dikirim ulang.' }
    }
    return { ok: false, message: data.error || 'Gagal mengirim ulang email E-Ticket.' }
  }

  // Buyer portal resends strictly via server-verified PAID order endpoint (never client-forged payloads)
  try {
    const res = await apiFetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'resend_eticket',
        orderId: existing.orderId,
        bookingCode: existing.bookingCode,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      order?: RegistrationOrder
      message?: string
      error?: string
    }
    if (res.ok && data.ok && data.order) {
      upsertOrderInList(data.order)
      return { ok: true, message: data.message || 'Email E-Ticket berhasil dikirim ulang.' }
    }
    return { ok: false, message: data.error || 'Gagal mengirim ulang email E-Ticket.' }
  } catch {
    return { ok: false, message: 'Gagal terhubung ke server saat mengirim ulang email E-Ticket.' }
  }
}

async function updateCategoryQuota(
  categoryId: RaceCategoryId,
  nextQuota: number,
): Promise<{ ok: boolean; error?: string }> {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return { ok: false, error: 'Kategori tidak ditemukan.' }
  const safeQuota = Math.max(cat.registeredCount, Math.round(Number(nextQuota) || 0))
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_quota', categoryId, quota: safeQuota }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (!res.ok || !data.ok) {
      await refreshPublicState()
      return { ok: false, error: data.error || 'Gagal menyimpan kuota ke server.' }
    }
    cat.quota = safeQuota
    await refreshPublicState()
    return { ok: true }
  } catch {
    await refreshPublicState()
    return { ok: false, error: 'Gagal terhubung ke server saat menyimpan kuota.' }
  }
}

async function updateCategorySchedule(
  categoryId: RaceCategoryId,
  payload: { salesMode: ScheduleControlMode; openAt?: string; closeAt?: string },
): Promise<{ ok: boolean; error?: string }> {
  const cat = categories.value.find((c) => c.id === categoryId)
  if (!cat) return { ok: false, error: 'Kategori tidak ditemukan.' }
  const cleanOpenAt = sanitizeText(payload.openAt ?? '', 32)
  const cleanCloseAt = sanitizeText(payload.closeAt ?? '', 32)
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_category_schedule',
        categoryId,
        salesMode: payload.salesMode,
        openAt: cleanOpenAt,
        closeAt: cleanCloseAt,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (!res.ok || !data.ok) {
      await refreshPublicState()
      return { ok: false, error: data.error || 'Gagal menyimpan pengaturan kategori ke server.' }
    }
    cat.salesMode = payload.salesMode
    cat.openAt = cleanOpenAt
    cat.closeAt = cleanCloseAt
    await refreshPublicState()
    return { ok: true }
  } catch {
    await refreshPublicState()
    return { ok: false, error: 'Gagal terhubung ke server saat menyimpan pengaturan kategori.' }
  }
}

async function persistTiersToServer(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_tiers', tiers: tiers.value }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (!res.ok || !data.ok) {
      await refreshPublicState()
      return { ok: false, error: data.error || 'Gagal menyimpan gelombang harga ke server.' }
    }
    await refreshPublicState()
    return { ok: true }
  } catch {
    await refreshPublicState()
    return { ok: false, error: 'Gagal terhubung ke server saat menyimpan gelombang harga.' }
  }
}

async function updateTier(updated: PricingTier): Promise<{ ok: boolean; error?: string }> {
  const idx = tiers.value.findIndex((t) => t.id === updated.id)
  if (idx === -1) return { ok: false, error: 'Gelombang harga tidak ditemukan.' }
  const nextMode: ScheduleControlMode = getTierControlMode(updated)

  // If this tier is set to manual_open, reset any other manual_open tier back to auto so only 1 price is active
  if (nextMode === 'manual_open') {
    tiers.value = tiers.value.map((t) =>
      t.id !== updated.id && getTierControlMode(t) === 'manual_open'
        ? { ...t, mode: 'auto', enabled: true }
        : t,
    )
  }

  tiers.value[idx] = {
    ...updated,
    name: sanitizeText(updated.name, 48) || 'Tier Tiket',
    tag: sanitizeText(updated.tag, 24).toUpperCase() || 'TIER',
    mode: nextMode,
    enabled: nextMode !== 'manual_closed',
    waveQuota: Math.max(0, Math.round(Number(updated.waveQuota) || 0)),
    prices: {
      funrun: Math.max(0, Math.round(Number(updated.prices.funrun) || 0)),
      kiddash: Math.max(0, Math.round(Number(updated.prices.kiddash) || 0)),
    },
  }
  return persistTiersToServer()
}

async function resetTiersToDefault(): Promise<{ ok: boolean; error?: string }> {
  tiers.value = createDefaultTiers()
  simulatedNowMs.value = null
  return persistTiersToServer()
}

async function setSalesMode(mode: SalesMode): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await apiFetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_sales_mode', salesMode: mode }),
    })
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
    if (!res.ok || !data.ok) {
      await refreshPublicState()
      return { ok: false, error: data.error || 'Gagal menyimpan status penjualan ke server.' }
    }
    salesMode.value = mode
    await refreshPublicState()
    return { ok: true }
  } catch {
    await refreshPublicState()
    return { ok: false, error: 'Gagal terhubung ke server saat mengubah status penjualan.' }
  }
}

function setSimulatedTime(epochMs: number | null): void {
  simulatedNowMs.value = epochMs
}

function jumpToTier(tierId: string): void {
  const target = tiers.value.find((t) => t.id === tierId)
  if (!target) return
  const start = parseLocalDateTime(target.startAt)
  const end = parseLocalDateTime(target.endAt)
  if (start > 0 && end > start) {
    const offset = Math.min(2 * 60 * 1000, Math.floor((end - start) / 4))
    simulatedNowMs.value = start + offset
  }
}

function formatWaNotificationLink(entry: WaitlistEntry): string {
  const normalized = toE164IndonesianPhone(entry.phone)
  const catLabel = entry.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K'
  const text = `Halo ${entry.name}, kabar baik! Penjualan tiket ${DEFAULT_EVENT_INFO.brandName} untuk kategori ${catLabel} di ${DEFAULT_EVENT_INFO.venue} (24 Januari 2027) SUDAH DIBUKA. Yuk amankan slot Anda sekarang!`
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`
}

async function resetDemoData(): Promise<void> {
  categories.value = structuredClone(DEFAULT_CATEGORIES)
  tiers.value = createDefaultTiers()
  giveaway.value = {
    codeLabel: GIVEAWAY_PROGRAM.code,
    promoPeriodLabel: GIVEAWAY_PROGRAM.promoPeriodLabel,
    announcementLabel: GIVEAWAY_PROGRAM.announcementLabel,
    totalSlots: GIVEAWAY_PROGRAM.totalSlots,
    usedSlots: 0,
    remainingSlots: GIVEAWAY_PROGRAM.totalSlots,
    activeFrom: GIVEAWAY_PROGRAM.activeFrom,
    activeUntil: GIVEAWAY_PROGRAM.activeUntil,
  }
  voucherProgram.value = {
    label: EARLY_BIRD_1_VOUCHER_PROGRAM.label,
    price: EARLY_BIRD_1_VOUCHER_PROGRAM.price,
    totalSlots: EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots,
    usedSlots: 0,
    remainingSlots: EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots,
  }
  natalPromo.value = {
    id: NATAL_NEW_YEAR_PROMO.id,
    label: NATAL_NEW_YEAR_PROMO.label,
    price: NATAL_NEW_YEAR_PROMO.price,
    funrunPrice: NATAL_NEW_YEAR_PROMO.funrunPrice,
    kiddashPrice: NATAL_NEW_YEAR_PROMO.kiddashPrice,
    startAt: NATAL_NEW_YEAR_PROMO.startAt,
    endAt: NATAL_NEW_YEAR_PROMO.endAt,
    funrunTotalSlots: NATAL_NEW_YEAR_PROMO.funrunTotalSlots,
    funrunConfirmedSlots: 0,
    funrunReservedSlots: 0,
    funrunUsedSlots: 0,
    funrunRemainingSlots: NATAL_NEW_YEAR_PROMO.funrunTotalSlots,
    kiddashTotalSlots: NATAL_NEW_YEAR_PROMO.kiddashTotalSlots,
    kiddashConfirmedSlots: 0,
    kiddashReservedSlots: 0,
    kiddashUsedSlots: 0,
    kiddashRemainingSlots: NATAL_NEW_YEAR_PROMO.kiddashTotalSlots,
  }
  salesMode.value = 'auto'
  orders.value = []
  waitlist.value = []
  lastBroadcast.value = null
  myWaitlistEntry.value = null
  simulatedNowMs.value = null
  memoryHoldSecrets.clear()
  writeSessionJson(SESSION_KEYS.activeOrder, null)
  writeSessionJson(SESSION_KEYS.holdSecrets, {})
  rotateCheckoutIdempotencyKey()
}

function exportParticipantsCsv(): string {
  const headers = [
    'Kode Booking',
    'Order ID',
    'No. E-Ticket',
    'Status Pembayaran',
    'Email E-Ticket Terkirim',
    'BIB Number',
    'Kategori Tiket',
    'Tier Harga',
    'Harga Tiket',
    'Nama Pemesan',
    'Email Pemesan',
    'WA Pemesan',
    'Nama Peserta (Pemegang Tiket)',
    'Nama di BIB',
    'Gender',
    'Tanggal Lahir',
    'Golongan Darah',
    'Ukuran Jersey',
    'Kontak Darurat / Wali',
    'HP Darurat',
    'Metode Bayar',
    'Nama Pengirim Bukti',
  ]

  const rows: string[] = [headers.map(escapeCsvCell).join(',')]
  for (const order of orders.value) {
    for (const p of order.participants) {
      rows.push(
        [
          order.bookingCode,
          order.orderId,
          p.ticketNumber ?? 'BELUM TERBIT',
          order.payment.status,
          order.eticket?.status === 'SENT' ? `TERKIRIM (${order.eticket.recipientEmail})` : 'BELUM',
          p.assignedBibNumber ?? 'BELUM TERBIT',
          p.categoryName ?? order.categoryName,
          order.tierName,
          p.unitPrice ?? order.unitPrice,
          order.buyer.fullName,
          order.buyer.email,
          order.buyer.phone,
          p.fullName,
          p.bibName,
          p.gender,
          p.birthDate,
          p.bloodType,
          p.jerseySize,
          p.emergencyName,
          p.emergencyPhone,
          order.payment.channelName,
          order.payment.proofSenderName ?? '-',
        ]
          .map(escapeCsvCell)
          .join(','),
      )
    }
  }
  return rows.join('\n')
}

async function collectOrderProofImagesForExcel(
  targetOrders: RegistrationOrder[],
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, NormalizedExcelImage>> {
  const withProofs = targetOrders.filter(
    (ord) =>
      Boolean(ord.payment.hasProofImage || ord.payment.proofUploadedAt || ord.payment.proofStoragePath) &&
      !ord.isGiveaway,
  )
  const imageMap = new Map<string, NormalizedExcelImage>()
  const total = withProofs.length
  if (total === 0) return imageMap

  let cursor = 0
  let done = 0
  onProgress?.(0, total)

  const workerCount = Math.min(4, total)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < total) {
        const idx = cursor
        cursor += 1
        const ord = withProofs[idx]
        if (!ord) continue
        try {
          const res = await apiFetch(
            `/api/admin-orders?proofOrderId=${encodeURIComponent(ord.orderId)}`,
            { method: 'GET' },
          )
          if (res.ok) {
            const contentType = res.headers.get('content-type') || 'image/jpeg'
            const rawBuf = new Uint8Array(await res.arrayBuffer())
            const normalized = await normalizeProofImageForExcel(rawBuf, contentType)
            if (normalized) {
              imageMap.set(ord.orderId, normalized)
            }
          }
        } catch {
          // Leave missing image text cleanly instead of failing workbook export
        } finally {
          done += 1
          onProgress?.(done, total)
        }
      }
    }),
  )

  return imageMap
}

async function exportFullWorkbookWithProofsXlsx(
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const proofMap = await collectOrderProofImagesForExcel(orders.value, onProgress)
  return exportFullReportXlsx(orders.value, categories.value, tiers.value, proofMap)
}

async function exportPaymentsWithProofsXlsx(
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const proofMap = await collectOrderProofImagesForExcel(orders.value, onProgress)
  return exportPaymentsRecapXlsx(orders.value, proofMap)
}

export function useFunrunStore() {
  ensureInitialized()

  return {
    portalMode,
    buyerView,
    storageMode,
    registrationResetTick,
    isAdminAuthenticated,
    isCheckingAdminSession,
    adminLockoutRemainingSec,
    preselectedCategoryId,
    categories,
    tiers,
    giveaway,
    voucherProgram,
    natalPromo,
    paymentInfo,
    orders,
    salesMode,
    effectiveSalesStatus,
    isSalesOpen,
    waitlist,
    lastBroadcast,
    myWaitlistEntry,
    isSubmittingCheckout,
    isUploadingProof,
    isSyncingPublic,
    lastLookupError,
    nowMs,
    simulatedNowMs,
    effectiveNowMs,
    isChristmasSeason,
    isNatalPromoLive,
    isNatalPromoFunrunLive,
    msUntilNatalPromoEnd,
    pricingState,
    getCategorySalesStatus,
    getCategoryQuotaCap,
    getReservedPendingCount,
    getAvailableQuota,
    switchPortal,
    setBuyerView,
    startRegistration,
    openRegistrationTab,
    clearNonPendingSessionOrder,
    refreshPublicState,
    checkAdminSession,
    loginAdmin,
    logoutAdmin,
    setSalesMode,
    addWaitlistEntry,
    formatWaNotificationLink,
    getOrCreateCheckoutIdempotencyKey,
    rotateCheckoutIdempotencyKey,
    saveActiveOrder,
    getOrderById,
    getActiveSessionOrder,
    canCancelHold,
    checkoutAndLockSeats,
    checkEb1VoucherCode,
    applyEb1VoucherToOrder,
    uploadOrderPaymentProof,
    claimGiveawayCode,
    cancelActiveHold,
    lookupOrdersFromServer,
    refreshAdminSnapshot,
    adminApproveOrder,
    adminRejectOrder,
    adminAttachPaymentProof,
    resendOrderETicketEmail,
    updateCategoryQuota,
    updateCategorySchedule,
    updateTier,
    resetTiersToDefault,
    setSimulatedTime,
    jumpToTier,
    resetDemoData,
    exportParticipantsCsv,
    exportFullWorkbookXlsx: () =>
      exportFullReportXlsx(orders.value, categories.value, tiers.value),
    exportFullWorkbookWithProofsXlsx,
    exportParticipantsXlsx: () => exportParticipantsBiodataXlsx(orders.value),
    exportDailyRecapXlsx: (filterDateKey?: string) =>
      exportDailyPurchaseRecapXlsx(orders.value, tiers.value, filterDateKey),
    exportPaymentsXlsx: () => exportPaymentsRecapXlsx(orders.value),
    exportPaymentsWithProofsXlsx,
  }
}
