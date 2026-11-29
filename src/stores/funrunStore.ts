import { computed, ref } from 'vue'
import {
  createDefaultTiers,
  createSeedOrders,
  DEFAULT_CATEGORIES,
  DEFAULT_EVENT_INFO,
  DEFAULT_PG_CONFIG,
} from '@/data/defaultConfig'
import { applyGatewayWebhook, createPaymentSession } from '@/services/paymentGateway'
import type {
  BankChannel,
  BuyerView,
  CreateOrderResult,
  EffectiveSalesStatus,
  GuardEventLog,
  ParticipantBio,
  PaymentGatewayConfig,
  PaymentStatus,
  PortalMode,
  PricingTier,
  RaceCategory,
  RaceCategoryId,
  RegistrationOrder,
  SalesMode,
  WaitlistBroadcast,
  WaitlistEntry,
} from '@/types/funrun'
import {
  escapeCsvCell,
  getCategoryPrice,
  parseLocalDateTime,
  resolveActiveTier,
} from '@/utils/pricing'
import {
  constantTimeEqual,
  isValidEmail,
  isValidEndpointUrl,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeEmail,
  sanitizePhoneDigits,
  sanitizeText,
  secureRandomDigits,
  secureRandomToken,
  toE164IndonesianPhone,
} from '@/utils/security'

const STORAGE_KEYS = {
  tiers: 'jtownrun_2027_v5_tiers',
  salesMode: 'jtownrun_2027_v5_sales_mode',
  waitlist: 'jtownrun_2027_v5_waitlist',
  broadcast: 'jtownrun_2027_v5_broadcast',
  myWaitlistId: 'jtownrun_2027_v5_my_waitlist',
  pgConfig: 'jtownrun_2027_v6_mandiri_pg_config',
  orders: 'jtownrun_2027_v5_orders',
  categories: 'jtownrun_2027_v6_categories',
  guardLogs: 'jtownrun_2027_v5_guard_logs',
  adminAuth: 'jtownrun_2027_v6_admin_session',
} as const

const SESSION_KEYS = {
  activeOrderId: 'jtownrun_active_order_id',
  checkoutIdempKey: 'jtownrun_checkout_idemp_key',
} as const

const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000
const MAX_ADMIN_PIN_ATTEMPTS = 5
const ADMIN_LOCKOUT_DURATION_MS = 60 * 1000
const MAX_WAITLIST_ENTRIES = 500
const MAX_GUARD_LOGS = 60

function safeLoad<T>(key: string, fallback: () => T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback()
    return JSON.parse(raw) as T
  } catch {
    return fallback()
  }
}

function safeSave<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore quota or storage restriction errors
  }
}

function readHashPortalMode(): PortalMode {
  return window.location.hash.toLowerCase().startsWith('#/admin') ? 'admin' : 'buyer'
}

function readValidAdminSession(): number | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEYS.adminAuth)
    if (!raw) return null
    const expiresAt = Number(raw)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      sessionStorage.removeItem(STORAGE_KEYS.adminAuth)
      return null
    }
    return expiresAt
  } catch {
    return null
  }
}

const portalMode = ref<PortalMode>(readHashPortalMode())
const buyerView = ref<BuyerView>('home')
const preselectedCategoryId = ref<RaceCategoryId>('funrun')
const lastCheckedQuery = ref('')

const adminSessionExpiresAt = ref<number | null>(readValidAdminSession())
const isAdminAuthenticated = ref<boolean>(adminSessionExpiresAt.value !== null)
const adminFailedAttempts = ref<number>(0)
const adminLockoutUntilMs = ref<number>(0)

function loadNormalizedCategories(): RaceCategory[] {
  const loaded = safeLoad(STORAGE_KEYS.categories, () => structuredClone(DEFAULT_CATEGORIES))
  return DEFAULT_CATEGORIES.map((defCat) => {
    const cached = loaded.find((c) => c.id === defCat.id)
    if (!cached) return structuredClone(defCat)
    return {
      ...structuredClone(defCat),
      quota: cached.quota || defCat.quota,
      registeredCount: cached.registeredCount ?? 0,
    }
  })
}

function loadNormalizedPgConfig(): PaymentGatewayConfig {
  const loaded = safeLoad(STORAGE_KEYS.pgConfig, () => structuredClone(DEFAULT_PG_CONFIG))
  if (!loaded.billerCode || !loaded.channels?.some((c) => c.id === 'mandiri_va')) {
    return structuredClone(DEFAULT_PG_CONFIG)
  }
  return {
    ...DEFAULT_PG_CONFIG,
    ...loaded,
    billerCode: loaded.billerCode ?? DEFAULT_PG_CONFIG.billerCode,
    snapChannelId: loaded.snapChannelId ?? DEFAULT_PG_CONFIG.snapChannelId,
  }
}

const categories = ref<RaceCategory[]>(loadNormalizedCategories())
const tiers = ref<PricingTier[]>(safeLoad(STORAGE_KEYS.tiers, () => createDefaultTiers()))
const pgConfig = ref<PaymentGatewayConfig>(loadNormalizedPgConfig())
const orders = ref<RegistrationOrder[]>(
  safeLoad(STORAGE_KEYS.orders, () => createSeedOrders()),
)
const guardLogs = ref<GuardEventLog[]>(safeLoad(STORAGE_KEYS.guardLogs, () => []))
const salesMode = ref<SalesMode>(safeLoad(STORAGE_KEYS.salesMode, () => 'coming_soon'))
const waitlist = ref<WaitlistEntry[]>(safeLoad(STORAGE_KEYS.waitlist, () => []))
const lastBroadcast = ref<WaitlistBroadcast | null>(
  safeLoad(STORAGE_KEYS.broadcast, () => null),
)
const myWaitlistId = ref<string | null>(safeLoad(STORAGE_KEYS.myWaitlistId, () => null))

// Anti Double-Payment synchronous locks
const inFlightIdempotencyKeys = new Set<string>()
const settlingOrderIds = new Set<string>()
const isPaymentLocked = ref(false)

// Live 1-second clock & optional time simulator (Admin-only)
const nowMs = ref<number>(Date.now())
const simulatedNowMs = ref<number | null>(null)
let initialized = false

function ensureInitialized(): void {
  if (initialized) return
  initialized = true

  window.setInterval(() => {
    const currentNow = Date.now()
    nowMs.value = currentNow
    if (simulatedNowMs.value !== null) {
      simulatedNowMs.value += 1000
    }
    if (
      isAdminAuthenticated.value &&
      adminSessionExpiresAt.value !== null &&
      currentNow > adminSessionExpiresAt.value
    ) {
      logoutAdmin()
    }
    if (isSalesOpen.value && waitlist.value.some((w) => !w.notifiedAt)) {
      notifyWaitlistNow()
    }
  }, 1000)

  window.addEventListener('hashchange', () => {
    portalMode.value = readHashPortalMode()
  })
}

const effectiveNowMs = computed<number>(() => simulatedNowMs.value ?? nowMs.value)
const pricingState = computed(() => resolveActiveTier(tiers.value, effectiveNowMs.value))
const effectiveSalesStatus = computed<EffectiveSalesStatus>(() => {
  if (salesMode.value === 'coming_soon') return 'COMING_SOON'
  if (salesMode.value === 'closed') return 'CLOSED'
  if (salesMode.value === 'open') return 'OPEN'
  if (pricingState.value.phase === 'COMING_SOON') return 'COMING_SOON'
  if (pricingState.value.phase === 'ENDED') return 'CLOSED'
  return 'OPEN'
})
const isSalesOpen = computed<boolean>(() => effectiveSalesStatus.value === 'OPEN')
const myWaitlistEntry = computed<WaitlistEntry | null>(
  () => waitlist.value.find((w) => w.id === myWaitlistId.value) ?? waitlist.value[0] ?? null,
)
const enabledChannels = computed<BankChannel[]>(() =>
  pgConfig.value.channels.filter((c) => c.enabled),
)
const adminLockoutRemainingSec = computed<number>(() =>
  Math.max(0, Math.ceil((adminLockoutUntilMs.value - nowMs.value) / 1000)),
)

function persistAll(): void {
  safeSave(STORAGE_KEYS.tiers, tiers.value)
  safeSave(STORAGE_KEYS.salesMode, salesMode.value)
  safeSave(STORAGE_KEYS.waitlist, waitlist.value.slice(0, MAX_WAITLIST_ENTRIES))
  safeSave(STORAGE_KEYS.broadcast, lastBroadcast.value)
  safeSave(STORAGE_KEYS.myWaitlistId, myWaitlistId.value)
  safeSave(STORAGE_KEYS.pgConfig, pgConfig.value)
  safeSave(STORAGE_KEYS.orders, orders.value)
  safeSave(STORAGE_KEYS.categories, categories.value)
  safeSave(STORAGE_KEYS.guardLogs, guardLogs.value.slice(0, MAX_GUARD_LOGS))
}

function recordGuardEvent(
  reason: GuardEventLog['reason'],
  message: string,
  orderId?: string,
  idempotencyKey?: string,
): void {
  guardLogs.value.unshift({
    id: `GRD-${Date.now()}-${secureRandomToken(4)}`,
    timestamp: new Date().toISOString(),
    reason,
    orderId,
    idempotencyKey,
    message: sanitizeText(message, 220),
  })
  if (guardLogs.value.length > MAX_GUARD_LOGS) {
    guardLogs.value.length = MAX_GUARD_LOGS
  }
  safeSave(STORAGE_KEYS.guardLogs, guardLogs.value)
}

function switchPortal(mode: PortalMode): void {
  portalMode.value = mode
  const targetHash = mode === 'admin' ? '#/admin' : '#/'
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash
  }
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function setBuyerView(view: BuyerView): void {
  if (portalMode.value !== 'buyer') {
    switchPortal('buyer')
  }
  buyerView.value = view
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function startRegistration(categoryId?: RaceCategoryId): void {
  if (categoryId) {
    preselectedCategoryId.value = categoryId
  }
  setBuyerView('register')
}

function loginAdmin(pin: string): boolean {
  const currentNow = Date.now()
  if (currentNow < adminLockoutUntilMs.value) {
    return false
  }

  const cleanPin = sanitizeText(pin, 32)
  if (constantTimeEqual(cleanPin, DEFAULT_EVENT_INFO.demoAdminPin)) {
    const expiresAt = currentNow + ADMIN_SESSION_TTL_MS
    adminSessionExpiresAt.value = expiresAt
    isAdminAuthenticated.value = true
    adminFailedAttempts.value = 0
    adminLockoutUntilMs.value = 0
    try {
      sessionStorage.setItem(STORAGE_KEYS.adminAuth, String(expiresAt))
    } catch {
      // ignore
    }
    return true
  }

  adminFailedAttempts.value += 1
  if (adminFailedAttempts.value >= MAX_ADMIN_PIN_ATTEMPTS) {
    adminLockoutUntilMs.value = currentNow + ADMIN_LOCKOUT_DURATION_MS
    adminFailedAttempts.value = 0
    recordGuardEvent(
      'RATE_LIMIT_LOCK',
      'Terlalu banyak percobaan PIN Admin gagal (5x). Login dikunci selama 60 detik.',
    )
  }
  return false
}

function logoutAdmin(): void {
  isAdminAuthenticated.value = false
  adminSessionExpiresAt.value = null
  simulatedNowMs.value = null
  try {
    sessionStorage.removeItem(STORAGE_KEYS.adminAuth)
  } catch {
    // ignore
  }
}

export function generateIdempotencyKey(): string {
  return `IDEMP-JTR-${Date.now().toString(36).toUpperCase()}-${secureRandomToken(6)}`
}

function getOrCreateCheckoutIdempotencyKey(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEYS.checkoutIdempKey)
    if (existing && /^IDEMP-JTR-[A-Z0-9-]+$/.test(existing)) return existing
    const fresh = generateIdempotencyKey()
    sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
    return fresh
  } catch {
    return generateIdempotencyKey()
  }
}

function rotateCheckoutIdempotencyKey(): string {
  const fresh = generateIdempotencyKey()
  try {
    sessionStorage.setItem(SESSION_KEYS.checkoutIdempKey, fresh)
    sessionStorage.removeItem(SESSION_KEYS.activeOrderId)
  } catch {
    // ignore
  }
  return fresh
}

function saveActiveOrderId(orderId: string | null): void {
  try {
    if (orderId) {
      sessionStorage.setItem(SESSION_KEYS.activeOrderId, orderId)
    } else {
      sessionStorage.removeItem(SESSION_KEYS.activeOrderId)
    }
  } catch {
    // ignore
  }
}

function getActiveSessionOrder(): RegistrationOrder | null {
  try {
    const activeId = sessionStorage.getItem(SESSION_KEYS.activeOrderId)
    if (!activeId) return null
    return orders.value.find((o) => o.orderId === activeId) ?? null
  } catch {
    return null
  }
}

function buildBuyerFingerprint(
  lead: ParticipantBio | undefined,
  categoryId: RaceCategoryId,
  quantity: number,
): string {
  const email = sanitizeEmail(lead?.email ?? '')
  const phone = sanitizePhoneDigits(lead?.phone ?? '')
  return `${email}|${phone}|${categoryId}|${quantity}`
}

function generateOrderId(): string {
  const seq = 1001 + orders.value.length
  const rand = secureRandomDigits(2)
  return `JTR-2027-${seq}${rand}`
}

function sanitizeParticipantBio(p: ParticipantBio): ParticipantBio {
  const fullName = sanitizeText(p.fullName, 80)
  const rawBib = p.bibName ? sanitizeBibName(p.bibName) : sanitizeBibName(fullName)
  return {
    ...p,
    fullName,
    bibName: rawBib || 'RUNNER',
    email: sanitizeEmail(p.email),
    phone: sanitizePhoneDigits(p.phone),
    emergencyName: sanitizeText(p.emergencyName, 80),
    emergencyPhone: sanitizePhoneDigits(p.emergencyPhone),
  }
}

/**
 * Generates sequential, collision-free BIB numbers per category (`FR-1001`, `KD-2001`).
 */
function assignBibNumbersForOrder(order: RegistrationOrder): ParticipantBio[] {
  const category = categories.value.find((c) => c.id === order.categoryId)
  const prefix = category?.bibPrefix ?? (order.categoryId === 'kiddash' ? 'KD' : 'FR')
  const baseNumber = category?.bibStartNumber ?? 1001

  let highestUsed = baseNumber - 1
  for (const existing of orders.value) {
    if (existing.categoryId !== order.categoryId) continue
    for (const p of existing.participants) {
      if (!p.assignedBibNumber) continue
      const parts = p.assignedBibNumber.split('-')
      const numPart = Number(parts[1])
      if (!Number.isNaN(numPart) && numPart > highestUsed) {
        highestUsed = numPart
      }
    }
  }

  return order.participants.map((p) => {
    if (p.assignedBibNumber) return p
    highestUsed += 1
    return {
      ...p,
      assignedBibNumber: `${prefix}-${highestUsed}`,
    }
  })
}

/**
 * Creates a new order and Bank Mandiri SNAP BI payment session with 3 layers of Anti Double-Payment protection:
 * 1. Synchronous in-flight mutex + cooldown lock (`inFlightIdempotencyKeys` & `isPaymentLocked`)
 * 2. Idempotency key match (returns existing order instead of creating a second charge)
 * 3. Active unexpired PENDING order match for the same buyer fingerprint
 */
async function createOrderAndPayment(params: {
  categoryId: RaceCategoryId
  participants: ParticipantBio[]
  waiverAccepted: boolean
  channel: BankChannel
  idempotencyKey: string
  cardLast4?: string
}): Promise<CreateOrderResult> {
  if (!isSalesOpen.value) {
    throw new Error(
      effectiveSalesStatus.value === 'COMING_SOON'
        ? 'Penjualan tiket masih Coming Soon dan belum dibuka.'
        : 'Penjualan tiket sudah ditutup.',
    )
  }

  if (!params.waiverAccepted) {
    throw new Error('Pernyataan kesehatan dan ketentuan peserta wajib disetujui.')
  }

  if (params.participants.length < 1 || params.participants.length > 5) {
    throw new Error('Jumlah peserta per transaksi harus antara 1 hingga 5 orang.')
  }

  // Layer 1: Synchronous mutex / double-click guard
  if (isPaymentLocked.value || inFlightIdempotencyKeys.has(params.idempotencyKey)) {
    recordGuardEvent(
      'IN_FLIGHT_CLICK',
      'Klik ganda terdeteksi saat transaksi sedang diproses. Permintaan kedua diblokir.',
      undefined,
      params.idempotencyKey,
    )
    const existing = orders.value.find((o) => o.idempotencyKey === params.idempotencyKey)
    if (existing) {
      return {
        order: existing,
        blockedDuplicate: true,
        guardMessage:
          'Permintaan pembayaran sedang diproses. Tombol dikunci untuk mencegah pemotongan saldo ganda.',
      }
    }
    throw new Error('Transaksi sedang diproses, mohon tunggu sebentar agar tidak terjadi double bayar.')
  }

  // Layer 2: Idempotency key check against existing orders
  const byIdemp = orders.value.find((o) => o.idempotencyKey === params.idempotencyKey)
  if (byIdemp) {
    recordGuardEvent(
      'IDEMPOTENCY_HIT',
      `Idempotency Key ${params.idempotencyKey} sudah dipakai pada ${byIdemp.orderId}. Tagihan lama dikembalikan tanpa membuat tagihan baru.`,
      byIdemp.orderId,
      params.idempotencyKey,
    )
    saveActiveOrderId(byIdemp.orderId)
    return {
      order: byIdemp,
      blockedDuplicate: true,
      guardMessage:
        byIdemp.payment.status === 'PAID'
          ? `Order ${byIdemp.orderId} sudah LUNAS. Sistem memblokir pembayaran ulang agar saldo tidak terpotong dua kali.`
          : `Tagihan aktif ${byIdemp.orderId} sudah tersedia. Menampilkan transaksi yang sama tanpa membuat tagihan baru.`,
    }
  }

  const sanitizedParticipants = params.participants.map(sanitizeParticipantBio)
  const lead = sanitizedParticipants[0]

  // Layer 3: Active unexpired PENDING duplicate check by buyer fingerprint
  const fingerprint = buildBuyerFingerprint(lead, params.categoryId, sanitizedParticipants.length)
  const nowEpoch = Date.now()
  const activePending = orders.value.find((o) => {
    if (o.buyerFingerprint !== fingerprint) return false
    if (o.payment.status !== 'PENDING') return false
    return new Date(o.payment.expiresAt).getTime() > nowEpoch
  })

  if (activePending) {
    recordGuardEvent(
      'ACTIVE_PENDING_ORDER',
      `Peserta dengan kontak sama masih memiliki tagihan PENDING aktif (${activePending.orderId}). Tagihan baru diblokir.`,
      activePending.orderId,
      params.idempotencyKey,
    )
    saveActiveOrderId(activePending.orderId)
    return {
      order: activePending,
      blockedDuplicate: true,
      guardMessage: `Anda masih memiliki tagihan aktif (${activePending.orderId}) yang belum dibayar. Sistem mengalihkan ke tagihan tersebut agar tidak terjadi pembayaran ganda.`,
    }
  }

  const category = categories.value.find((c) => c.id === params.categoryId)
  if (!category) {
    throw new Error('Kategori tiket tidak ditemukan.')
  }

  if (category.registeredCount + sanitizedParticipants.length > category.quota) {
    throw new Error(`Kuota kategori ${category.name} tidak mencukupi.`)
  }

  inFlightIdempotencyKeys.add(params.idempotencyKey)
  isPaymentLocked.value = true

  try {
    const activeResolution = pricingState.value
    const lockedTier = activeResolution.activeTier
    const unitPrice = getCategoryPrice(lockedTier, params.categoryId)
    const quantity = sanitizedParticipants.length
    const subtotal = unitPrice * quantity
    const orderId = generateOrderId()

    const paymentSession = await createPaymentSession(
      {
        orderId,
        idempotencyKey: params.idempotencyKey,
        amount: subtotal,
        channel: params.channel,
        customerName: lead?.fullName || 'Peserta Fun Run',
        customerEmail: lead?.email || 'info@jtown.id',
        customerPhone: lead?.phone || '081200000000',
        description: `Pendaftaran ${category.name} (${quantity} tiket) — ${lockedTier.name}`,
        cardLast4: params.cardLast4,
      },
      pgConfig.value,
    )

    const newOrder: RegistrationOrder = {
      orderId,
      idempotencyKey: params.idempotencyKey,
      buyerFingerprint: fingerprint,
      createdAt: new Date().toISOString(),
      pricingTimestampUsed: new Date(effectiveNowMs.value).toISOString(),
      categoryId: category.id,
      categoryName: category.name,
      tierId: lockedTier.id,
      tierName: lockedTier.name,
      unitPrice,
      quantity,
      subtotal,
      adminFee: paymentSession.adminFee,
      totalAmount: paymentSession.totalAmount,
      waiverAccepted: params.waiverAccepted,
      participants: sanitizedParticipants,
      payment: paymentSession,
    }

    orders.value.unshift(newOrder)
    saveActiveOrderId(newOrder.orderId)
    persistAll()
    return {
      order: newOrder,
      blockedDuplicate: false,
    }
  } finally {
    inFlightIdempotencyKeys.delete(params.idempotencyKey)
    window.setTimeout(() => {
      isPaymentLocked.value = false
    }, 1500)
  }
}

/**
 * Processes Bank Mandiri SNAP BI webhook status transitions with strict one-time settlement protection.
 */
function handlePaymentWebhook(
  orderId: string,
  nextStatus: PaymentStatus,
  note?: string,
): { order: RegistrationOrder | null; blocked: boolean; message?: string } {
  const idx = orders.value.findIndex((o) => o.orderId === orderId)
  if (idx === -1) return { order: null, blocked: false }

  const existing = orders.value[idx]
  if (!existing) return { order: null, blocked: false }

  if (existing.payment.status === 'PAID') {
    const msg = `Transaksi ${orderId} sudah berstatus LUNAS. Pembayaran ulang diblokir agar saldo tidak terpotong berkali-kali.`
    recordGuardEvent('ALREADY_PAID_LOCK', msg, orderId, existing.idempotencyKey)
    return { order: existing, blocked: true, message: msg }
  }

  if (settlingOrderIds.has(orderId)) {
    const msg = `Settlement ${orderId} sedang berjalan — permintaan berulang diblokir.`
    recordGuardEvent('IN_FLIGHT_CLICK', msg, orderId, existing.idempotencyKey)
    return { order: existing, blocked: true, message: msg }
  }

  settlingOrderIds.add(orderId)
  try {
    const updatedPayment = applyGatewayWebhook(existing.payment, nextStatus, note)

    let updatedParticipants = existing.participants
    if (nextStatus === 'PAID') {
      updatedParticipants = assignBibNumbersForOrder(existing)
      const cat = categories.value.find((c) => c.id === existing.categoryId)
      if (cat) {
        cat.registeredCount += existing.participants.length
      }
    }

    const updatedOrder: RegistrationOrder = {
      ...existing,
      participants: updatedParticipants,
      payment: updatedPayment,
    }

    orders.value[idx] = updatedOrder
    persistAll()
    return { order: updatedOrder, blocked: false }
  } finally {
    settlingOrderIds.delete(orderId)
  }
}

function findOrders(query: string): RegistrationOrder[] {
  const q = sanitizeText(query, 80).toLowerCase()
  if (!q) return orders.value
  return orders.value.filter((o) => {
    if (o.orderId.toLowerCase().includes(q)) return true
    return o.participants.some(
      (p) =>
        p.email.toLowerCase().includes(q) ||
        p.fullName.toLowerCase().includes(q) ||
        p.bibName.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        (p.assignedBibNumber?.toLowerCase().includes(q) ?? false),
    )
  })
}

function updateTier(updated: PricingTier): void {
  const idx = tiers.value.findIndex((t) => t.id === updated.id)
  if (idx !== -1) {
    tiers.value[idx] = {
      ...updated,
      name: sanitizeText(updated.name, 48) || 'Tier Tiket',
      tag: sanitizeText(updated.tag, 24).toUpperCase() || 'TIER',
      prices: {
        funrun: Math.max(0, Math.round(Number(updated.prices.funrun) || 0)),
        kiddash: Math.max(0, Math.round(Number(updated.prices.kiddash) || 0)),
      },
    }
    persistAll()
  }
}

function addTier(newTier: PricingTier): void {
  tiers.value.push({
    ...newTier,
    name: sanitizeText(newTier.name, 48) || 'Gelombang Baru',
    tag: sanitizeText(newTier.tag, 24).toUpperCase() || 'TIER',
  })
  persistAll()
}

function deleteTier(tierId: string): void {
  if (tiers.value.length <= 1) return
  tiers.value = tiers.value.filter((t) => t.id !== tierId)
  persistAll()
}

function resetTiersToDefault(): void {
  tiers.value = createDefaultTiers()
  simulatedNowMs.value = null
  persistAll()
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

function updatePgConfig(next: PaymentGatewayConfig): void {
  const safeApiUrl = isValidEndpointUrl(next.apiBaseUrl)
    ? next.apiBaseUrl.trim()
    : DEFAULT_PG_CONFIG.apiBaseUrl
  const safeWebhookUrl = isValidEndpointUrl(next.webhookUrl)
    ? next.webhookUrl.trim()
    : DEFAULT_PG_CONFIG.webhookUrl

  pgConfig.value = {
    ...next,
    partnerBankName: sanitizeText(next.partnerBankName, 60) || 'Bank Mandiri',
    apiBaseUrl: safeApiUrl,
    merchantId: sanitizeText(next.merchantId, 40) || DEFAULT_PG_CONFIG.merchantId,
    clientKey: sanitizeText(next.clientKey, 64) || DEFAULT_PG_CONFIG.clientKey,
    billerCode: (next.billerCode ?? '89508').replace(/\D/g, '').slice(0, 8) || '89508',
    snapChannelId: (next.snapChannelId ?? '95221').replace(/\D/g, '').slice(0, 8) || '95221',
    webhookUrl: safeWebhookUrl,
    expiryMinutes: Math.max(5, Math.min(1440, Math.round(Number(next.expiryMinutes) || 15))),
    channels: next.channels.map((c) => ({
      ...c,
      adminFee: Math.max(0, Math.round(Number(c.adminFee) || 0)),
      instructions: c.instructions.map((ins) => sanitizeText(ins, 180)),
    })),
  }
  persistAll()
}

function notifyWaitlistNow(): number {
  const pending = waitlist.value.filter((w) => !w.notifiedAt)
  if (pending.length === 0) return 0
  const nowIso = new Date().toISOString()
  waitlist.value = waitlist.value.map((w) =>
    w.notifiedAt ? w : { ...w, notifiedAt: nowIso },
  )
  lastBroadcast.value = {
    sentAt: nowIso,
    recipientCount: pending.length,
    message: `Penjualan tiket ${DEFAULT_EVENT_INFO.brandName} telah DIBUKA! Pemberitahuan dikirim ke ${pending.length} pendaftar alert.`,
  }
  persistAll()
  return pending.length
}

function setSalesMode(mode: SalesMode): void {
  salesMode.value = mode
  if (isSalesOpen.value) {
    notifyWaitlistNow()
  }
  persistAll()
}

function addWaitlistEntry(entry: Omit<WaitlistEntry, 'id' | 'createdAt'>): WaitlistEntry {
  const cleanName = sanitizeText(entry.name, 80)
  const cleanEmail = sanitizeEmail(entry.email)
  const cleanPhone = sanitizePhoneDigits(entry.phone)

  if (cleanName.length < 2) {
    throw new Error('Nama lengkap minimal 2 karakter.')
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Format email tidak valid.')
  }
  if (!isValidIndonesianPhone(cleanPhone)) {
    throw new Error('Nomor WhatsApp tidak valid.')
  }

  // Deduplicate existing entry with the same email or phone to prevent spam flooding
  const existingIdx = waitlist.value.findIndex(
    (w) => w.email === cleanEmail || w.phone === cleanPhone,
  )
  if (existingIdx !== -1) {
    const existing = waitlist.value[existingIdx]!
    const updated: WaitlistEntry = {
      ...existing,
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      categoryId: entry.categoryId,
    }
    waitlist.value[existingIdx] = updated
    myWaitlistId.value = updated.id
    persistAll()
    return updated
  }

  const newEntry: WaitlistEntry = {
    id: `WL-${Date.now()}-${secureRandomToken(4)}`,
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    categoryId: entry.categoryId,
    createdAt: new Date().toISOString(),
  }
  waitlist.value.unshift(newEntry)
  if (waitlist.value.length > MAX_WAITLIST_ENTRIES) {
    waitlist.value.length = MAX_WAITLIST_ENTRIES
  }
  myWaitlistId.value = newEntry.id
  persistAll()
  return newEntry
}

function formatWaNotificationLink(entry: WaitlistEntry): string {
  const normalized = toE164IndonesianPhone(entry.phone)
  const catLabel = entry.categoryId === 'kiddash' ? 'Kids Dash 1K (Anak)' : 'Fun Run 5K (Dewasa)'
  const text = `Halo ${entry.name}, kabar baik! Penjualan tiket ${DEFAULT_EVENT_INFO.brandName} untuk kategori ${catLabel} di ${DEFAULT_EVENT_INFO.venue} (24 Januari 2027) SUDAH DIBUKA. Yuk amankan slot Anda sekarang!`
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`
}

function resetDemoData(): void {
  categories.value = structuredClone(DEFAULT_CATEGORIES)
  tiers.value = createDefaultTiers()
  salesMode.value = 'coming_soon'
  waitlist.value = []
  lastBroadcast.value = null
  myWaitlistId.value = null
  pgConfig.value = structuredClone(DEFAULT_PG_CONFIG)
  orders.value = createSeedOrders()
  guardLogs.value = []
  simulatedNowMs.value = null
  rotateCheckoutIdempotencyKey()
  persistAll()
}

function exportParticipantsCsv(): string {
  const headers = [
    'Order ID',
    'Idempotency Key',
    'Status Pembayaran',
    'BIB Number',
    'Kategori',
    'Tier Harga',
    'Harga Tiket',
    'Nama Lengkap',
    'Nama Hero di BIB',
    'Email',
    'WhatsApp',
    'Gender',
    'Tanggal Lahir',
    'Golongan Darah',
    'Ukuran Jersey',
    'Kontak Darurat / Wali',
    'HP Darurat',
    'Bank / Channel PG',
    'Referensi SNAP PG',
  ]

  const rows: string[] = [headers.map(escapeCsvCell).join(',')]

  for (const order of orders.value) {
    for (const p of order.participants) {
      rows.push(
        [
          order.orderId,
          order.idempotencyKey,
          order.payment.status,
          p.assignedBibNumber ?? 'BELUM TERBIT',
          order.categoryName,
          order.tierName,
          order.unitPrice,
          p.fullName,
          p.bibName,
          p.email,
          p.phone,
          p.gender,
          p.birthDate,
          p.bloodType,
          p.jerseySize,
          p.emergencyName,
          p.emergencyPhone,
          order.payment.channelName,
          order.payment.pgReference,
        ]
          .map(escapeCsvCell)
          .join(','),
      )
    }
  }

  return rows.join('\n')
}

export function useFunrunStore() {
  ensureInitialized()

  return {
    portalMode,
    buyerView,
    isAdminAuthenticated,
    adminLockoutRemainingSec,
    preselectedCategoryId,
    lastCheckedQuery,
    categories,
    tiers,
    pgConfig,
    enabledChannels,
    orders,
    guardLogs,
    salesMode,
    effectiveSalesStatus,
    isSalesOpen,
    waitlist,
    lastBroadcast,
    myWaitlistEntry,
    isPaymentLocked,
    nowMs,
    simulatedNowMs,
    effectiveNowMs,
    pricingState,
    switchPortal,
    setBuyerView,
    startRegistration,
    loginAdmin,
    logoutAdmin,
    setSalesMode,
    addWaitlistEntry,
    notifyWaitlistNow,
    formatWaNotificationLink,
    getOrCreateCheckoutIdempotencyKey,
    rotateCheckoutIdempotencyKey,
    saveActiveOrderId,
    getActiveSessionOrder,
    createOrderAndPayment,
    handlePaymentWebhook,
    findOrders,
    updateTier,
    addTier,
    deleteTier,
    resetTiersToDefault,
    setSimulatedTime,
    jumpToTier,
    updatePgConfig,
    resetDemoData,
    exportParticipantsCsv,
  }
}
