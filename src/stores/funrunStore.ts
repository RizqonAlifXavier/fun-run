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

const STORAGE_KEYS = {
  tiers: 'jtownrun_2027_v5_tiers',
  salesMode: 'jtownrun_2027_v5_sales_mode',
  waitlist: 'jtownrun_2027_v5_waitlist',
  broadcast: 'jtownrun_2027_v5_broadcast',
  myWaitlistId: 'jtownrun_2027_v5_my_waitlist',
  pgConfig: 'jtownrun_2027_v5_pg_config',
  orders: 'jtownrun_2027_v5_orders',
  categories: 'jtownrun_2027_v6_categories',
  guardLogs: 'jtownrun_2027_v5_guard_logs',
  adminAuth: 'jtownrun_2027_v5_admin_auth',
}

const SESSION_KEYS = {
  activeOrderId: 'jtownrun_active_order_id',
  checkoutIdempKey: 'jtownrun_checkout_idemp_key',
}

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

const portalMode = ref<PortalMode>(readHashPortalMode())
const buyerView = ref<BuyerView>('home')
const preselectedCategoryId = ref<RaceCategoryId>('funrun')
const lastCheckedQuery = ref('')

const isAdminAuthenticated = ref<boolean>(
  (() => {
    try {
      return sessionStorage.getItem(STORAGE_KEYS.adminAuth) === '1'
    } catch {
      return false
    }
  })(),
)

const categories = ref<RaceCategory[]>(
  safeLoad(STORAGE_KEYS.categories, () => structuredClone(DEFAULT_CATEGORIES)),
)
const tiers = ref<PricingTier[]>(safeLoad(STORAGE_KEYS.tiers, () => createDefaultTiers()))
const pgConfig = ref<PaymentGatewayConfig>(
  safeLoad(STORAGE_KEYS.pgConfig, () => structuredClone(DEFAULT_PG_CONFIG)),
)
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
    nowMs.value = Date.now()
    if (simulatedNowMs.value !== null) {
      simulatedNowMs.value += 1000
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

function persistAll(): void {
  safeSave(STORAGE_KEYS.tiers, tiers.value)
  safeSave(STORAGE_KEYS.salesMode, salesMode.value)
  safeSave(STORAGE_KEYS.waitlist, waitlist.value)
  safeSave(STORAGE_KEYS.broadcast, lastBroadcast.value)
  safeSave(STORAGE_KEYS.myWaitlistId, myWaitlistId.value)
  safeSave(STORAGE_KEYS.pgConfig, pgConfig.value)
  safeSave(STORAGE_KEYS.orders, orders.value)
  safeSave(STORAGE_KEYS.categories, categories.value)
  safeSave(STORAGE_KEYS.guardLogs, guardLogs.value.slice(0, 60))
}

function recordGuardEvent(
  reason: GuardEventLog['reason'],
  message: string,
  orderId?: string,
  idempotencyKey?: string,
): void {
  guardLogs.value.unshift({
    id: `GRD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    reason,
    orderId,
    idempotencyKey,
    message,
  })
  if (guardLogs.value.length > 60) {
    guardLogs.value.length = 60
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
  if (pin.trim() === DEFAULT_EVENT_INFO.demoAdminPin) {
    isAdminAuthenticated.value = true
    try {
      sessionStorage.setItem(STORAGE_KEYS.adminAuth, '1')
    } catch {
      // ignore
    }
    return true
  }
  return false
}

function logoutAdmin(): void {
  isAdminAuthenticated.value = false
  simulatedNowMs.value = null
  try {
    sessionStorage.removeItem(STORAGE_KEYS.adminAuth)
  } catch {
    // ignore
  }
}

export function generateIdempotencyKey(): string {
  return `IDEMP-JTR-${Date.now().toString(36).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 7)
    .toUpperCase()}`
}

function getOrCreateCheckoutIdempotencyKey(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEYS.checkoutIdempKey)
    if (existing) return existing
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
  const email = (lead?.email ?? '').trim().toLowerCase()
  const phone = (lead?.phone ?? '').replace(/\D/g, '')
  return `${email}|${phone}|${categoryId}|${quantity}`
}

function generateOrderId(): string {
  const seq = 1001 + orders.value.length + Math.floor(Math.random() * 50)
  return `JTR-2027-${seq}`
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
 * Creates a new order and bank payment session with 3 layers of Anti Double-Payment protection:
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

  // Layer 3: Active unexpired PENDING duplicate check by buyer fingerprint
  const lead = params.participants[0]
  const fingerprint = buildBuyerFingerprint(lead, params.categoryId, params.participants.length)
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

  inFlightIdempotencyKeys.add(params.idempotencyKey)
  isPaymentLocked.value = true

  try {
    const activeResolution = pricingState.value
    const lockedTier = activeResolution.activeTier
    const unitPrice = getCategoryPrice(lockedTier, params.categoryId)
    const quantity = params.participants.length
    const subtotal = unitPrice * quantity
    const orderId = generateOrderId()

    const paymentSession = await createPaymentSession(
      {
        orderId,
        idempotencyKey: params.idempotencyKey,
        amount: subtotal,
        channel: params.channel,
        customerName: lead?.fullName ?? 'Peserta Fun Run',
        customerEmail: lead?.email ?? 'peserta@jtownfunrun.id',
        customerPhone: lead?.phone ?? '081200000000',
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
      participants: params.participants.map((p) => ({
        ...p,
        bibName: p.bibName.trim().toUpperCase().slice(0, 14),
      })),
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
 * Processes PG webhook status transitions with strict one-time settlement protection.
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
  const q = query.trim().toLowerCase()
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
    tiers.value[idx] = { ...updated, prices: { ...updated.prices } }
    persistAll()
  }
}

function addTier(newTier: PricingTier): void {
  tiers.value.push(newTier)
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
  pgConfig.value = {
    ...next,
    channels: next.channels.map((c) => ({ ...c, instructions: [...c.instructions] })),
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
  const newEntry: WaitlistEntry = {
    ...entry,
    id: `WL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  }
  waitlist.value.unshift(newEntry)
  myWaitlistId.value = newEntry.id
  persistAll()
  return newEntry
}

function formatWaNotificationLink(entry: WaitlistEntry): string {
  const raw = entry.phone.replace(/\D/g, '')
  const normalized = raw.startsWith('0') ? `62${raw.slice(1)}` : raw
  const catLabel = entry.categoryId === 'kiddash' ? 'Kid Dash 1.5K (Anak)' : 'Fun Run 5K (Dewasa)'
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
    'Referensi PG',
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
