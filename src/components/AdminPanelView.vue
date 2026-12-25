<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Calendar,
  Check,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Image as ImageIcon,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Ticket,
  Upload,
  X,
} from '@lucide/vue'
import TimeSimulatorBar from '@/components/TimeSimulatorBar.vue'
import {
  ADULT_JERSEY_CHART,
  DEFAULT_EVENT_INFO,
  EARLY_BIRD_1_VOUCHER_PROGRAM,
  KIDS_JERSEY_CHART,
} from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import { compressProofImageToBase64 } from '@/utils/imageProofCompressor'
import type {
  JerseySize,
  PaymentStatus,
  PricingTier,
  RaceCategory,
  RegistrationOrder,
  ScheduleControlMode,
} from '@/types/funrun'
import {
  formatDateTimeID,
  formatIDR,
  getTierControlMode,
  getTierStatus,
  getWibDateKey,
  normalizeEb1VoucherCode,
  summarizeDailyPurchaseStats,
  summarizeWaveAndCategorySales,
} from '@/utils/pricing'

const store = useFunrunStore()
const activeTab = ref<'orders' | 'tickets' | 'vouchers' | 'participants'>('orders')
const orderStatusFilter = ref<'WAITING_VERIFICATION' | 'PENDING_PROOF' | 'PAID' | 'CLOSED' | 'ALL'>(
  'WAITING_VERIFICATION',
)
const orderSearch = ref('')
const orderDateFilter = ref('')
const purchaseDateFilter = ref('')
const participantSearch = ref('')
const savedNotice = ref('')
const errorNotice = ref('')
const pinInput = ref('')
const pinError = ref('')
const isSubmittingPin = ref(false)
const isRefreshing = ref(false)
const isExportingExcel = ref(false)
const excelProgressLabel = ref('')
const showAnalyticsCharts = ref(true)
const busyOrderId = ref<string | null>(null)

// Proof Review Modal State
const proofModalOrderId = ref<string | null>(null)
const proofImageError = ref(false)
const proofCacheBust = ref(Date.now())
const modalError = ref('')
const mutationConfirmedInModal = ref(false)
const rejectionReasonInput = ref('Bukti transfer tidak terbaca / nominal mutasi belum masuk')

const proofModalOrder = computed<RegistrationOrder | null>(() =>
  proofModalOrderId.value ? store.getOrderById(proofModalOrderId.value) : null,
)

// Admin Attach WA Proof Modal State (Opsi B: PENDING_PROOF / EXPIRED rescue)
const attachModalOrderId = ref<string | null>(null)
const attachModalFallbackOrder = ref<RegistrationOrder | null>(null)
const attachFileInputRef = ref<HTMLInputElement | null>(null)
const attachErrorRef = ref<HTMLElement | null>(null)
const attachProofBase64 = ref('')
const attachProofPreviewUrl = ref('')
const attachProofSizeKb = ref(0)
const attachSenderName = ref('')
const attachNote = ref('Bukti transfer dari WhatsApp diunggah panitia')
const attachError = ref('')
const isCompressingAttach = ref(false)
const mutationConfirmedForAttach = ref(false)

const attachModalOrder = computed<RegistrationOrder | null>(() => {
  if (!attachModalOrderId.value) return null
  return store.getOrderById(attachModalOrderId.value) ?? attachModalFallbackOrder.value
})

let adminPollHandle: number | null = null
let noticeTimer: number | null = null

function handleAdminVisibilitySync(): void {
  if (document.visibilityState === 'visible' && store.isAdminAuthenticated.value && !busyOrderId.value) {
    void store.refreshAdminSnapshot({ preserveConfigEdits: activeTab.value === 'tickets' })
  }
}

onMounted(() => {
  void store.checkAdminSession()
  adminPollHandle = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return
    if (store.isAdminAuthenticated.value && !busyOrderId.value) {
      void store.refreshAdminSnapshot({ preserveConfigEdits: activeTab.value === 'tickets' })
    }
  }, 15000)
  document.addEventListener('visibilitychange', handleAdminVisibilitySync)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleAdminVisibilitySync)
  if (adminPollHandle !== null) {
    window.clearInterval(adminPollHandle)
    adminPollHandle = null
  }
  if (noticeTimer !== null) {
    window.clearTimeout(noticeTimer)
    noticeTimer = null
  }
})

function showNotice(msg: string, isErr = false): void {
  if (noticeTimer !== null) window.clearTimeout(noticeTimer)
  if (isErr) {
    errorNotice.value = msg
    savedNotice.value = ''
  } else {
    savedNotice.value = msg
    errorNotice.value = ''
  }
  noticeTimer = window.setTimeout(() => {
    savedNotice.value = ''
    errorNotice.value = ''
  }, 4200)
}

async function handleRefreshAdmin(): Promise<void> {
  if (isRefreshing.value) return
  isRefreshing.value = true
  try {
    await store.refreshAdminSnapshot()
    showNotice('Data pesanan dan kuota terbaru berhasil dimuat.')
  } finally {
    isRefreshing.value = false
  }
}

async function submitPin(): Promise<void> {
  if (isSubmittingPin.value) return
  if (store.adminLockoutRemainingSec.value > 0) {
    pinError.value = `Terlalu banyak percobaan gagal. Coba lagi dalam ${store.adminLockoutRemainingSec.value} detik.`
    return
  }

  isSubmittingPin.value = true
  pinError.value = ''
  try {
    const res = await store.loginAdmin(pinInput.value)
    if (res.ok) {
      pinError.value = ''
      pinInput.value = ''
    } else {
      pinError.value = res.error || 'PIN Admin tidak sesuai.'
    }
  } finally {
    isSubmittingPin.value = false
  }
}

async function saveQuotaEdit(cat: RaceCategory): Promise<void> {
  const res = await store.updateCategoryQuota(cat.id, cat.quota)
  if (!res.ok) {
    showNotice(res.error || `Gagal menyimpan kuota "${cat.name}".`, true)
    return
  }
  showNotice(`Kuota tiket "${cat.name}" disimpan (${cat.quota} slot).`)
}

async function saveCategorySchedule(
  cat: RaceCategory,
  nextMode?: ScheduleControlMode,
  clearDates = false,
): Promise<void> {
  const mode = nextMode ?? cat.salesMode ?? 'auto'
  const openAt = clearDates ? '' : (cat.openAt ?? '')
  const closeAt = clearDates ? '' : (cat.closeAt ?? '')
  cat.salesMode = mode
  cat.openAt = openAt
  cat.closeAt = closeAt
  const res = await store.updateCategorySchedule(cat.id, {
    salesMode: mode,
    openAt,
    closeAt,
  })
  if (!res.ok) {
    showNotice(res.error || `Gagal menyimpan status kategori "${cat.name}".`, true)
    return
  }
  const modeLabel =
    mode === 'manual_open'
      ? 'Dibuka Manual'
      : mode === 'manual_closed'
        ? 'Ditutup Manual'
        : 'Otomatis sesuai Periode'
  showNotice(`Kategori "${cat.name}" diset ke ${modeLabel}.`)
}

async function setTierMode(tier: PricingTier, mode: ScheduleControlMode): Promise<void> {
  tier.mode = mode
  tier.enabled = mode !== 'manual_closed'
  const res = await store.updateTier(tier)
  if (!res.ok) {
    showNotice(res.error || `Gagal mengubah mode "${tier.name}".`, true)
    return
  }
  const modeLabel =
    mode === 'manual_open'
      ? 'Dibuka Manual (Aktif Sekarang)'
      : mode === 'manual_closed'
        ? 'Ditutup Manual'
        : 'Otomatis sesuai Periode Waktu'
  showNotice(`Gelombang "${tier.name}" diset ke ${modeLabel}.`)
}

async function saveTierEdit(tier: PricingTier): Promise<void> {
  const res = await store.updateTier(tier)
  if (!res.ok) {
    showNotice(res.error || `Gagal menyimpan "${tier.name}".`, true)
    return
  }
  showNotice(`Harga & jadwal "${tier.name}" tersimpan.`)
}

async function handleResetTiers(): Promise<void> {
  const res = await store.resetTiersToDefault()
  if (!res.ok) {
    showNotice(res.error || 'Gagal mengembalikan jadwal default.', true)
    return
  }
  showNotice('5 Gelombang harga & kuota dikembalikan ke default (Early Bird I 135rb · Early Bird II 155rb · Presales 185rb · Normal 225rb · Tambahan 225rb).')
}

function tierStatusPill(tier: PricingTier): { label: string; cls: string } {
  const st = getTierStatus(
    tier,
    store.effectiveNowMs.value,
    store.pricingState.value.manualOpenTierId,
  )
  if (st === 'SOLD_OUT') return { label: 'SOLD OUT', cls: 'badge-danger' }
  if (st === 'MANUAL_OPEN') return { label: 'DIBUKA MANUAL', cls: 'badge-lime' }
  if (st === 'ACTIVE') return { label: 'AKTIF OTOMATIS', cls: 'badge-lime' }
  if (st === 'STANDBY') return { label: 'TERTAHAN MANUAL', cls: 'badge-warning' }
  if (st === 'UPCOMING') return { label: 'SEGERA HADIR', cls: 'badge-bank' }
  if (st === 'DISABLED') return { label: 'TUTUP MANUAL', cls: 'badge-danger' }
  return { label: 'BERAKHIR', cls: 'badge-neutral' }
}

async function handleSalesModeChange(mode: 'coming_soon' | 'auto' | 'open' | 'closed'): Promise<void> {
  const res = await store.setSalesMode(mode)
  if (!res.ok) {
    showNotice(res.error || 'Gagal mengubah status penjualan tiket.', true)
    return
  }
  const labels = {
    coming_soon: 'Mode penjualan diset ke Coming Soon.',
    auto: 'Mode penjualan mengikuti jadwal gelombang otomatis.',
    open: 'Penjualan tiket resmi DIBUKA.',
    closed: 'Penjualan tiket DITUTUP.',
  }
  showNotice(labels[mode])
}

function proofImageUrl(orderId: string): string {
  return `/api/admin-orders?proofOrderId=${encodeURIComponent(orderId)}&t=${proofCacheBust.value}`
}

function hasUploadedProof(order: RegistrationOrder): boolean {
  return Boolean(order.payment.proofUploadedAt || order.payment.hasProofImage)
}

function canApproveOrder(order: RegistrationOrder): boolean {
  if (order.payment.status !== 'WAITING_VERIFICATION') return false
  if (order.isGiveaway && order.totalAmount === 0) return true
  return hasUploadedProof(order)
}

function openProofModal(order: RegistrationOrder): void {
  proofModalOrderId.value = order.orderId
  proofImageError.value = false
  modalError.value = ''
  mutationConfirmedInModal.value = false
  proofCacheBust.value = Date.now()
  rejectionReasonInput.value =
    order.payment.rejectionReason || 'Bukti transfer tidak terbaca / nominal mutasi belum masuk'
}

function closeProofModal(): void {
  proofModalOrderId.value = null
  proofImageError.value = false
  modalError.value = ''
  mutationConfirmedInModal.value = false
}

function canAdminAttachProof(order: RegistrationOrder): boolean {
  return (
    (order.payment.status === 'PENDING_PROOF' || order.payment.status === 'EXPIRED') &&
    !hasUploadedProof(order)
  )
}

function openAttachProofModal(order: RegistrationOrder): void {
  proofModalOrderId.value = null
  attachModalOrderId.value = order.orderId
  attachModalFallbackOrder.value = order
  attachProofBase64.value = ''
  attachProofPreviewUrl.value = ''
  attachProofSizeKb.value = 0
  attachSenderName.value = order.buyer.fullName || ''
  attachNote.value = 'Bukti transfer dari WhatsApp diunggah panitia'
  attachError.value = ''
  isCompressingAttach.value = false
  mutationConfirmedForAttach.value = false
  if (attachFileInputRef.value) attachFileInputRef.value.value = ''
}

function closeAttachProofModal(): void {
  attachModalOrderId.value = null
  attachModalFallbackOrder.value = null
  attachProofBase64.value = ''
  attachProofPreviewUrl.value = ''
  attachProofSizeKb.value = 0
  attachError.value = ''
  isCompressingAttach.value = false
  mutationConfirmedForAttach.value = false
}

function showAttachError(message: string): void {
  attachError.value = message
  void nextTick(() => {
    attachErrorRef.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}

async function processAttachProofFile(file: File): Promise<void> {
  attachError.value = ''
  isCompressingAttach.value = true
  try {
    const compressed = await compressProofImageToBase64(file)
    attachProofBase64.value = compressed.base64
    attachProofPreviewUrl.value = compressed.previewUrl
    attachProofSizeKb.value = Math.max(1, Math.round(compressed.sizeBytes / 1024))
  } catch (err) {
    attachProofBase64.value = ''
    attachProofPreviewUrl.value = ''
    attachProofSizeKb.value = 0
    showAttachError(
      err instanceof Error ? err.message : 'Gagal membaca file gambar bukti pembayaran.',
    )
  } finally {
    isCompressingAttach.value = false
  }
}

async function onAttachProofSelected(ev: Event): Promise<void> {
  const input = ev.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return
  try {
    await processAttachProofFile(file)
  } finally {
    if (input) input.value = ''
  }
}

async function onAttachProofDrop(ev: DragEvent): Promise<void> {
  if (isCompressingAttach.value || busyOrderId.value) return
  const file = ev.dataTransfer?.files?.[0]
  if (file) await processAttachProofFile(file)
}

async function submitAdminAttachProof(approveImmediately: boolean): Promise<void> {
  const ord = attachModalOrder.value
  if (!ord) {
    showAttachError('Data pesanan tidak ditemukan. Tutup modal lalu buka ulang dari daftar pesanan.')
    return
  }
  if (busyOrderId.value) return
  if (isCompressingAttach.value) {
    showAttachError('Gambar sedang dikompres, tunggu beberapa detik hingga preview selesai dimuat.')
    return
  }
  if (!attachProofBase64.value) {
    showAttachError('Pilih file screenshot bukti pembayaran dari WhatsApp terlebih dahulu.')
    return
  }
  const cleanSender = attachSenderName.value.trim()
  if (cleanSender.length < 2) {
    showAttachError('Nama pengirim rekening wajib diisi (minimal 2 karakter).')
    return
  }
  if (approveImmediately && ord.totalAmount > 0 && !mutationConfirmedForAttach.value) {
    showAttachError('Centang konfirmasi double-check mutasi QRIS sebelum menyetujui E-Ticket.')
    return
  }

  busyOrderId.value = ord.orderId
  attachError.value = ''
  try {
    const res = await store.adminAttachPaymentProof({
      orderId: ord.orderId,
      fileBase64: attachProofBase64.value,
      senderName: cleanSender,
      note: attachNote.value.trim(),
      approveImmediately,
    })
    if (res.ok) {
      showNotice(res.message)
      closeAttachProofModal()
      await store.refreshAdminSnapshot()
    } else {
      showAttachError(res.message)
      showNotice(res.message, true)
    }
  } finally {
    busyOrderId.value = null
  }
}

async function handleApproveOrder(order: RegistrationOrder): Promise<void> {
  if (busyOrderId.value) return
  busyOrderId.value = order.orderId
  modalError.value = ''
  try {
    const res = await store.adminApproveOrder(order.orderId)
    if (res.ok) {
      showNotice(res.message)
      if (proofModalOrderId.value === order.orderId) {
        closeProofModal()
      }
      await store.refreshAdminSnapshot()
    } else {
      if (proofModalOrderId.value === order.orderId) {
        modalError.value = res.message
      }
      showNotice(res.message, true)
    }
  } finally {
    busyOrderId.value = null
  }
}

async function handleRejectOrder(order: RegistrationOrder, customReason?: string): Promise<void> {
  if (busyOrderId.value) return
  busyOrderId.value = order.orderId
  modalError.value = ''
  try {
    const reason = (customReason ?? rejectionReasonInput.value).trim()
    const res = await store.adminRejectOrder(
      order.orderId,
      reason || 'Bukti pembayaran tidak valid atau nominal tidak sesuai.',
    )
    if (res.ok) {
      showNotice(res.message)
      if (proofModalOrderId.value === order.orderId) {
        closeProofModal()
      }
      await store.refreshAdminSnapshot()
    } else {
      if (proofModalOrderId.value === order.orderId) {
        modalError.value = res.message
      }
      showNotice(res.message, true)
    }
  } finally {
    busyOrderId.value = null
  }
}

async function resendETicketFromAdmin(orderId: string): Promise<void> {
  if (busyOrderId.value) return
  busyOrderId.value = orderId
  try {
    const res = await store.resendOrderETicketEmail(orderId)
    showNotice(res.message, !res.ok)
  } finally {
    busyOrderId.value = null
  }
}

function statusBadgeMeta(status: PaymentStatus): { label: string; cls: string } {
  switch (status) {
    case 'PAID':
      return { label: 'DISETUJUI / LUNAS', cls: 'badge-success' }
    case 'WAITING_VERIFICATION':
      return { label: 'MENUNGGU VERIFIKASI', cls: 'badge-bank' }
    case 'PENDING_PROOF':
      return { label: 'HOLD 10 MENIT', cls: 'badge-warning' }
    case 'REJECTED':
      return { label: 'DITOLAK', cls: 'badge-danger' }
    case 'CANCELLED':
      return { label: 'DIBATALKAN', cls: 'badge-neutral' }
    case 'EXPIRED':
      return { label: 'KEDALUWARSA', cls: 'badge-neutral' }
  }
}

const orderCounts = computed(() => {
  let waiting = 0
  let pending = 0
  let paid = 0
  let closed = 0
  for (const ord of store.orders.value) {
    if (ord.payment.status === 'WAITING_VERIFICATION') waiting += 1
    else if (ord.payment.status === 'PENDING_PROOF') pending += 1
    else if (ord.payment.status === 'PAID') paid += 1
    else closed += 1
  }
  return {
    waiting,
    pending,
    paid,
    closed,
    all: store.orders.value.length,
  }
})

function waitingSlaMeta(
  order: RegistrationOrder,
): { label: string; cls: string; uploadedWib: string; deadlineWib: string } | null {
  if (order.payment.status !== 'WAITING_VERIFICATION') return null
  const baseIso = order.payment.proofUploadedAt || order.createdAt
  const baseMs = Date.parse(baseIso)
  if (!Number.isFinite(baseMs)) return null
  const elapsedMs = Math.max(0, store.nowMs.value - baseMs)
  const hours = Math.floor(elapsedMs / 3_600_000)
  const mins = Math.floor((elapsedMs % 3_600_000) / 60_000)
  const uploadedWib = `${formatDateTimeID(baseMs)} WIB`
  const deadlineWib = `${formatDateTimeID(baseMs + 86_400_000)} WIB`

  if (elapsedMs >= 86_400_000) {
    return { label: `> 1x24j (${hours}j) · Tetap Bisa Approve`, cls: 'badge-danger', uploadedWib, deadlineWib }
  }
  if (elapsedMs >= 18 * 3_600_000) {
    return { label: `Mendekati 1x24j (${hours}j ${mins}m)`, cls: 'badge-warning', uploadedWib, deadlineWib }
  }
  if (hours >= 1) {
    return { label: `Antre ${hours}j ${mins}m`, cls: 'badge-neutral', uploadedWib, deadlineWib }
  }
  return { label: `Antre ${mins} mnt`, cls: 'badge-neutral', uploadedWib, deadlineWib }
}

const filteredOrders = computed(() => {
  const q = orderSearch.value.trim().toLowerCase()
  const list = store.orders.value.filter((ord) => {
    const st = ord.payment.status
    if (orderStatusFilter.value === 'WAITING_VERIFICATION' && st !== 'WAITING_VERIFICATION')
      return false
    if (orderStatusFilter.value === 'PENDING_PROOF' && st !== 'PENDING_PROOF') return false
    if (orderStatusFilter.value === 'PAID' && st !== 'PAID') return false
    if (orderStatusFilter.value === 'CLOSED' && st !== 'REJECTED' && st !== 'EXPIRED' && st !== 'CANCELLED')
      return false
    if (orderDateFilter.value && getWibDateKey(ord.createdAt) !== orderDateFilter.value)
      return false

    if (!q) return true
    const qDigits = q.replace(/\D/g, '')
    const payUniqueId = ord.paymentUniqueId ?? ord.payment.paymentUniqueId ?? ''
    const participantsStr = ord.participants.map((p) => `${p.fullName} ${p.bibName}`).join(' ')
    const hay =
      `${ord.bookingCode} ${ord.orderId} ${payUniqueId} ${ord.promoCode ?? ''} ${ord.totalAmount} ${ord.buyer.fullName} ${ord.buyer.email} ${ord.buyer.phone} ${ord.payment.proofSenderName ?? ''} ${participantsStr}`.toLowerCase()
    if (hay.includes(q)) return true
    return Boolean(qDigits && String(ord.totalAmount).includes(qDigits))
  })

  if (orderStatusFilter.value === 'WAITING_VERIFICATION') {
    // Process oldest proof uploads first (FIFO) so early buyers never breach 1x24h SLA
    return [...list].sort((a, b) => {
      const aMs = Date.parse(a.payment.proofUploadedAt || a.createdAt) || 0
      const bMs = Date.parse(b.payment.proofUploadedAt || b.createdAt) || 0
      return aMs - bMs
    })
  }
  return list
})

function getDuplicateProofSiblings(order: RegistrationOrder): RegistrationOrder[] {
  const hash = order.payment.proofHash
  if (!hash) return []
  return store.orders.value.filter(
    (o) =>
      o.orderId !== order.orderId &&
      o.payment.proofHash === hash &&
      (o.payment.status === 'WAITING_VERIFICATION' ||
        o.payment.status === 'PAID' ||
        o.payment.status === 'REJECTED'),
  )
}

const modalDuplicateSiblings = computed(() =>
  proofModalOrder.value ? getDuplicateProofSiblings(proofModalOrder.value) : [],
)

type VoucherAuditRow = {
  index: number
  code: string
  status: 'PAID' | 'WAITING_VERIFICATION' | 'PENDING_PROOF' | 'AVAILABLE'
  statusLabel: string
  badgeClass: string
  order: RegistrationOrder | null
}

const copiedVoucherKey = ref('')

const voucherAuditRows = computed<VoucherAuditRow[]>(() => {
  const now = store.nowMs.value
  return EARLY_BIRD_1_VOUCHER_PROGRAM.codes.map((code, idx) => {
    const normalized = normalizeEb1VoucherCode(code)
    const matching = store.orders.value.filter(
      (o) => !o.isGiveaway && normalizeEb1VoucherCode(o.promoCode) === normalized,
    )
    const paidOrder = matching.find((o) => o.payment.status === 'PAID')
    const waitingOrder = matching.find((o) => o.payment.status === 'WAITING_VERIFICATION')
    const activeHoldOrder = matching.find(
      (o) => o.payment.status === 'PENDING_PROOF' && Date.parse(o.payment.expiresAt) > now,
    )

    if (paidOrder) {
      return {
        index: idx + 1,
        code,
        status: 'PAID',
        statusLabel: 'Lunas (Terpakai)',
        badgeClass: 'badge-success',
        order: paidOrder,
      }
    }
    if (waitingOrder) {
      return {
        index: idx + 1,
        code,
        status: 'WAITING_VERIFICATION',
        statusLabel: 'Menunggu Verifikasi',
        badgeClass: 'badge-warning',
        order: waitingOrder,
      }
    }
    if (activeHoldOrder) {
      return {
        index: idx + 1,
        code,
        status: 'PENDING_PROOF',
        statusLabel: 'Hold 10 Menit',
        badgeClass: 'badge-coral',
        order: activeHoldOrder,
      }
    }
    return {
      index: idx + 1,
      code,
      status: 'AVAILABLE',
      statusLabel: 'Tersedia',
      badgeClass: 'badge-lime',
      order: null,
    }
  })
})

const voucherAuditSummary = computed(() => {
  const rows = voucherAuditRows.value
  return {
    total: rows.length,
    available: rows.filter((r) => r.status === 'AVAILABLE').length,
    holding: rows.filter((r) => r.status === 'PENDING_PROOF').length,
    waiting: rows.filter((r) => r.status === 'WAITING_VERIFICATION').length,
    paid: rows.filter((r) => r.status === 'PAID').length,
  }
})

async function copyVoucherText(key: string, text: string, noticeLabel: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
    } else {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    copiedVoucherKey.value = key
    showNotice(noticeLabel)
    setTimeout(() => {
      if (copiedVoucherKey.value === key) copiedVoucherKey.value = ''
    }, 2000)
  } catch {
    showNotice('Gagal menyalin ke clipboard. Silakan salin kode secara manual.', true)
  }
}

function buildVoucherWaMessage(code: string): string {
  return [
    `Halo! Ini kode *Voucher Early Bird I (Rp 135.000)* khusus untuk pendaftaran 1 tiket kategori *Umum 5K* — ${DEFAULT_EVENT_INFO.eventTitle}:`,
    ``,
    `Kode Voucher: *${code}*`,
    ``,
    `Cara pakai di website:`,
    `1. Pilih 1 tiket *Umum 5K* lalu isi biodata peserta dan klik *Lanjut ke Pembayaran*.`,
    `2. Pada halaman pembayaran, masukkan kode *${code}* pada kolom *Kode Referal / Voucher Panitia* lalu klik *Gunakan Kode*.`,
    `3. Nominal langsung terpotong menjadi *Rp 135.000* (masuk Early Bird I), lalu selesaikan pembayaran via QRIS Statis JTOWN.`,
    ``,
    `Catatan: Kode hanya berlaku 1x pemakaian untuk 1 orang (1 tiket Umum 5K).`,
  ].join('\n')
}

function copyAllAvailableVouchers(): void {
  const availableCodes = voucherAuditRows.value
    .filter((r) => r.status === 'AVAILABLE')
    .map((r, i) => `${i + 1}. ${r.code}`)
  if (availableCodes.length === 0) {
    showNotice(`Semua ${EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots} kode voucher sudah terpakai atau sedang dikunci.`, true)
    return
  }
  const text = [
    `Daftar Kode Voucher Early Bird I (Rp 135.000) — ${DEFAULT_EVENT_INFO.eventTitle}:`,
    ...availableCodes,
    `Masing-masing kode berlaku untuk 1 orang (1 tiket Umum 5K).`,
  ].join('\n')
  void copyVoucherText('ALL_AVAILABLE', text, `${availableCodes.length} kode voucher tersedia berhasil disalin.`)
}

function openVoucherOrderCard(order: RegistrationOrder): void {
  activeTab.value = 'orders'
  orderStatusFilter.value = 'ALL'
  orderDateFilter.value = ''
  orderSearch.value = order.bookingCode
}

const stats = computed(() => {
  let revenuePaid = 0
  let funRunPaid = 0
  let kidDashPaid = 0

  for (const order of store.orders.value) {
    if (order.payment.status === 'PAID') {
      revenuePaid += order.totalAmount
      for (const p of order.participants) {
        const pCat = p.categoryId ?? order.categoryId
        if (pCat === 'funrun') funRunPaid += 1
        if (pCat === 'kiddash') kidDashPaid += 1
      }
    }
  }

  const funRunCat = store.categories.value.find((c) => c.id === 'funrun')
  const kidDashCat = store.categories.value.find((c) => c.id === 'kiddash')

  return {
    revenuePaid,
    waitingCount: orderCounts.value.waiting,
    funRunPaid,
    funRunHeld: funRunCat?.reservedCount ?? 0,
    funRunQuota: funRunCat?.quota ?? 0,
    kidDashPaid,
    kidDashHeld: kidDashCat?.reservedCount ?? 0,
    kidDashQuota: kidDashCat?.quota ?? 0,
  }
})

const allParticipantRows = computed(() => {
  const q = participantSearch.value.trim().toLowerCase()
  const rows: Array<{
    order: RegistrationOrder
    orderId: string
    bookingCode: string
    ticketNumber: string
    eticketSent: boolean
    buyerEmail: string
    status: PaymentStatus
    categoryName: string
    tierName: string
    bibNumber: string
    fullName: string
    bibName: string
    jerseySize: JerseySize
    bloodType: string
    totalAmount: number
  }> = []

  for (const order of store.orders.value) {
    for (const p of order.participants) {
      const bibNumber = p.assignedBibNumber ?? 'BELUM TERBIT'
      const ticketNumber = p.ticketNumber ?? '-'
      const hay =
        `${order.bookingCode} ${order.orderId} ${ticketNumber} ${bibNumber} ${p.fullName} ${p.bibName} ${order.buyer.email} ${p.email}`.toLowerCase()
      if (q && !hay.includes(q)) continue
      rows.push({
        order,
        orderId: order.orderId,
        bookingCode: order.bookingCode,
        ticketNumber,
        eticketSent: order.eticket?.status === 'SENT',
        buyerEmail: order.buyer.email,
        status: order.payment.status,
        categoryName: p.categoryName ?? order.categoryName,
        tierName: order.tierName,
        bibNumber,
        fullName: p.fullName,
        bibName: p.bibName,
        jerseySize: p.jerseySize,
        bloodType: p.bloodType,
        totalAmount: order.totalAmount,
      })
    }
  }
  return rows
})

const allJerseySizes: JerseySize[] = [
  ...ADULT_JERSEY_CHART.map((j) => j.size),
  ...KIDS_JERSEY_CHART.map((j) => j.size),
]

const jerseyRecap = computed(() => {
  const counts: Record<JerseySize, number> = {
    S: 0,
    M: 0,
    L: 0,
    XL: 0,
    '2XL': 0,
    '3XL': 0,
    'Kids S': 0,
    'Kids M': 0,
    'Kids L': 0,
    'Kids XL': 0,
    'Kids 2XL': 0,
  }
  for (const order of store.orders.value) {
    if (order.payment.status !== 'PAID') continue
    for (const p of order.participants) {
      const normalized = (p.jerseySize as string) === 'XXL' ? '2XL' : p.jerseySize
      if (normalized in counts) {
        counts[normalized] = (counts[normalized] ?? 0) + 1
      }
    }
  }
  return counts
})

const paymentStatusChart = computed(() => {
  const buckets = [
    { key: 'PAID', label: 'Lunas (Disetujui)', color: '#0d6e42', orders: 0, tickets: 0, amount: 0 },
    {
      key: 'WAITING_VERIFICATION',
      label: 'Menunggu Verifikasi',
      color: '#d97706',
      orders: 0,
      tickets: 0,
      amount: 0,
    },
    { key: 'PENDING_PROOF', label: 'Hold 10 Menit', color: '#0f766e', orders: 0, tickets: 0, amount: 0 },
    { key: 'CLOSED', label: 'Ditolak / Batal / Expired', color: '#dc2626', orders: 0, tickets: 0, amount: 0 },
  ]
  for (const ord of store.orders.value) {
    const st = ord.payment.status
    const target =
      st === 'PAID'
        ? buckets[0]!
        : st === 'WAITING_VERIFICATION'
          ? buckets[1]!
          : st === 'PENDING_PROOF'
            ? buckets[2]!
            : buckets[3]!
    target.orders += 1
    target.tickets += ord.participants.length
    target.amount += ord.totalAmount
  }
  const totalOrders = Math.max(1, store.orders.value.length)
  return buckets.map((b) => ({
    ...b,
    pct: Math.round((b.orders / totalOrders) * 100),
  }))
})

const waveRevenueChart = computed(() => {
  const kdCat = store.categories.value.find((c) => c.id === 'kiddash')
  return summarizeWaveAndCategorySales(store.orders.value, store.tiers.value, kdCat?.quota ?? 150)
})

const dailyPurchaseRows = computed(() =>
  summarizeDailyPurchaseStats(store.orders.value, store.tiers.value),
)

const todayWibKey = computed(() => getWibDateKey(store.nowMs.value))

const dailyRecapFilteredRows = computed(() => {
  if (!purchaseDateFilter.value) return dailyPurchaseRows.value
  return dailyPurchaseRows.value.filter((r) => r.dateKey === purchaseDateFilter.value)
})

const dailyRecapTotals = computed(() => {
  const acc = {
    totalOrders: 0,
    totalTickets: 0,
    paidOrders: 0,
    paidTickets: 0,
    paidFunrunTickets: 0,
    paidKidDashTickets: 0,
    paidAmount: 0,
    waitingOrders: 0,
    waitingTickets: 0,
    waitingAmount: 0,
    pendingHoldTickets: 0,
    closedTickets: 0,
    incomingTickets: 0,
    incomingAmount: 0,
  }
  for (const r of dailyRecapFilteredRows.value) {
    acc.totalOrders += r.totalOrders
    acc.totalTickets += r.totalTickets
    acc.paidOrders += r.paidOrders
    acc.paidTickets += r.paidTickets
    acc.paidFunrunTickets += r.paidFunrunTickets
    acc.paidKidDashTickets += r.paidKidDashTickets
    acc.paidAmount += r.paidAmount
    acc.waitingOrders += r.waitingOrders
    acc.waitingTickets += r.waitingTickets
    acc.waitingAmount += r.waitingAmount
    acc.pendingHoldTickets += r.pendingHoldTickets
    acc.closedTickets += r.closedTickets
    acc.incomingTickets += r.incomingTickets
    acc.incomingAmount += r.incomingAmount
  }
  return acc
})

function filterOrdersByPurchaseDate(dateKey: string): void {
  orderDateFilter.value = dateKey
  activeTab.value = 'orders'
  orderStatusFilter.value = 'ALL'
}

const dailyTrendChart = computed(() => {
  const items = dailyPurchaseRows.value
    .slice(0, 10)
    .reverse()
    .map((r) => ({
      sortKey: r.dateKey,
      label: r.shortLabel,
      totalRev: r.incomingAmount,
      paidRev: r.paidAmount,
      orderCount: r.incomingTickets,
    }))
  const maxRev = Math.max(1, ...items.map((x) => x.totalRev))
  return items.map((x) => ({
    ...x,
    totalHeightPct: x.totalRev > 0 ? Math.max(6, Math.round((x.totalRev / maxRev) * 100)) : 0,
    paidHeightPct: x.paidRev > 0 ? Math.max(6, Math.round((x.paidRev / maxRev) * 100)) : 0,
  }))
})

const jerseyChartBars = computed(() => {
  const maxCount = Math.max(1, ...allJerseySizes.map((sz) => jerseyRecap.value[sz] || 0))
  return allJerseySizes.map((sz) => ({
    size: sz,
    count: jerseyRecap.value[sz] || 0,
    pct: Math.round(((jerseyRecap.value[sz] || 0) / maxCount) * 100),
  }))
})

async function downloadExcelReport(kind: 'full' | 'payments' | 'biodata' | 'daily'): Promise<void> {
  if (isExportingExcel.value) return
  isExportingExcel.value = true
  excelProgressLabel.value = 'Menyiapkan Excel...'
  try {
    await store.refreshAdminSnapshot()
    const updateProgress = (done: number, total: number) => {
      excelProgressLabel.value =
        total > 0 ? `Memuat Bukti (${done}/${total})...` : 'Menyusun File Excel...'
    }
    const bytes =
      kind === 'daily'
        ? store.exportDailyRecapXlsx(purchaseDateFilter.value || undefined)
        : kind === 'biodata'
          ? store.exportParticipantsXlsx()
          : kind === 'payments'
            ? await store.exportPaymentsWithProofsXlsx(updateProgress)
            : await store.exportFullWorkbookWithProofsXlsx(updateProgress)
    const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const blob = new Blob([arrayBuf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    const dateSlug = new Date().toISOString().slice(0, 10)
    const fileLabel =
      kind === 'daily'
        ? `rekap-harian-jtown-${purchaseDateFilter.value || dateSlug}.xlsx`
        : kind === 'biodata'
          ? `biodata-peserta-jtown-${dateSlug}.xlsx`
          : kind === 'payments'
            ? `rekap-bukti-nominal-jtown-${dateSlug}.xlsx`
            : `laporan-lengkap-jtown-${dateSlug}.xlsx`
    link.href = url
    link.download = fileLabel
    link.click()
    URL.revokeObjectURL(url)
    showNotice(
      kind === 'daily' || kind === 'biodata'
        ? `Berhasil mengunduh ${fileLabel} dari database terbaru.`
        : `Berhasil mengunduh ${fileLabel} beserta foto bukti pembayaran.`,
    )
  } finally {
    isExportingExcel.value = false
    excelProgressLabel.value = ''
  }
}

function downloadCsv(): void {
  const csv = store.exportParticipantsCsv()
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `peserta-tiket-jtown-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="admin-shell">
    <!-- DEDICATED ADMIN TOPBAR -->
    <header class="admin-topbar">
      <div class="container admin-topbar-inner">
        <div class="admin-brand">
          <span class="admin-badge">Admin Tiket</span>
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
        </div>

        <div class="admin-topbar-actions">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="store.switchPortal('buyer')"
          >
            <ArrowLeft :size="16" />
            <span>Lihat Halaman Publik</span>
          </button>
          <button
            v-if="store.isAdminAuthenticated.value"
            type="button"
            class="btn btn-dark btn-sm"
            @click="store.logoutAdmin()"
          >
            <LogOut :size="16" />
            <span>Keluar Admin</span>
          </button>
        </div>
      </div>
    </header>

    <!-- PIN LOGIN GATE -->
    <main v-if="!store.isAdminAuthenticated.value" class="container admin-gate-wrap">
      <form class="card-elevated admin-gate-card" @submit.prevent="submitPin">
        <span class="badge badge-coral">Akses Panitia</span>
        <h1>Masuk Panel Pengaturan Tiket</h1>
        <p class="field-hint">
          Masukkan PIN Panitia untuk memverifikasi bukti pembayaran, mengatur status penjualan,
          kuota tiket, jadwal gelombang harga, serta rekap peserta.
        </p>

        <div class="field-group">
          <label class="field-label" for="admin-pin">PIN / Kata Sandi Admin</label>
          <input
            id="admin-pin"
            v-model="pinInput"
            type="password"
            autocomplete="current-password"
            class="input mono"
            placeholder="Masukkan PIN Admin"
            :disabled="isSubmittingPin || store.isCheckingAdminSession.value"
            autofocus
          />
          <span v-if="pinError" class="field-error">{{ pinError }}</span>
        </div>

        <button
          type="submit"
          class="btn btn-primary btn-lg"
          :disabled="isSubmittingPin || store.isCheckingAdminSession.value"
        >
          {{
            store.isCheckingAdminSession.value
              ? 'Memeriksa Sesi...'
              : isSubmittingPin
                ? 'Memverifikasi PIN...'
                : 'Masuk ke Panel Tiket'
          }}
        </button>
      </form>
    </main>

    <!-- AUTHENTICATED ADMIN WORKSPACE -->
    <main v-else class="container admin-page">
      <div class="admin-head card">
        <div>
          <div class="admin-head-badges">
            <span class="badge badge-lime">Manajemen Tiket Panitia</span>
            <span
              class="badge"
              :class="store.storageMode.value === 'supabase' ? 'badge-success' : 'badge-warning'"
            >
              <Database :size="14" />
              {{
                store.storageMode.value === 'supabase'
                  ? 'Supabase Terhubung'
                  : 'Mode Memori Lokal — Set SUPABASE_URL di Vercel untuk Live'
              }}
            </span>
          </div>
          <h1>Verifikasi Bukti Bayar, Kuota &amp; Harga Tiket</h1>
        </div>
        <div class="admin-head-actions">
          <button
            type="button"
            class="btn btn-lime btn-sm"
            :disabled="isExportingExcel"
            @click="downloadExcelReport('full')"
          >
            <FileSpreadsheet :size="14" />
            <span>{{ isExportingExcel ? (excelProgressLabel || 'Menyiapkan Excel...') : 'Download Excel Lengkap (.XLSX)' }}</span>
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="showAnalyticsCharts = !showAnalyticsCharts"
          >
            <BarChart3 :size="14" />
            <span>{{ showAnalyticsCharts ? 'Sembunyikan Grafik' : 'Tampilkan Grafik' }}</span>
          </button>
          <button
            type="button"
            class="btn btn-outline btn-sm"
            :disabled="isRefreshing"
            @click="handleRefreshAdmin"
          >
            <RefreshCw :size="14" />
            <span>{{ isRefreshing ? 'Memuat...' : 'Refresh Data' }}</span>
          </button>
        </div>
      </div>

      <div v-if="savedNotice" class="admin-toast toast-ok" role="status">
        <Check :size="16" />
        <span>{{ savedNotice }}</span>
      </div>
      <div v-if="errorNotice" class="admin-toast toast-err" role="alert">
        <X :size="16" />
        <span>{{ errorNotice }}</span>
      </div>

      <!-- SALES STATUS CONTROL CARD -->
      <div class="card sales-control-card">
        <div>
          <div class="sales-title-row">
            <strong>Status Penjualan Tiket Publik</strong>
            <span
              class="badge"
              :class="
                store.effectiveSalesStatus.value === 'OPEN'
                  ? 'badge-success'
                  : store.effectiveSalesStatus.value === 'COMING_SOON'
                    ? 'badge-bank'
                    : 'badge-danger'
              "
            >
              {{
                store.effectiveSalesStatus.value === 'OPEN'
                  ? 'DIBUKA'
                  : store.effectiveSalesStatus.value === 'COMING_SOON'
                    ? 'COMING SOON'
                    : 'DITUTUP'
              }}
            </span>
          </div>
          <p class="field-hint">
            Mode aktif: <strong class="mono">{{ store.salesMode.value }}</strong>. Perubahan status
            langsung sinkron ke halaman publik.
          </p>
        </div>
        <div class="sales-control-btns">
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'coming_soon' ? 'btn-bank' : 'btn-outline'"
            @click="handleSalesModeChange('coming_soon')"
          >
            Coming Soon
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'auto' ? 'btn-dark' : 'btn-outline'"
            @click="handleSalesModeChange('auto')"
          >
            Otomatis Sesuai Jadwal
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'open' ? 'btn-lime' : 'btn-outline'"
            @click="handleSalesModeChange('open')"
          >
            Buka Penjualan Sekarang
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'closed' ? 'btn-primary' : 'btn-outline'"
            @click="handleSalesModeChange('closed')"
          >
            Tutup Penjualan
          </button>
        </div>
      </div>

      <!-- KPI RINGKASAN TIKET -->
      <div class="kpi-grid">
        <div class="card kpi-card">
          <small>Pendapatan Mutasi QRIS Disetujui</small>
          <strong class="mono">{{ formatIDR(stats.revenuePaid) }}</strong>
        </div>
        <div
          class="card kpi-card"
          :class="{ 'kpi-alert': stats.waitingCount > 0 }"
        >
          <small>Menunggu Verifikasi Bukti</small>
          <strong class="mono">{{ stats.waitingCount }} pesanan</strong>
        </div>
        <div class="card kpi-card">
          <small>Umum 5K (Total Lunas / Kuota)</small>
          <strong class="mono">{{ stats.funRunPaid }} / {{ stats.funRunQuota }}</strong>
          <span class="field-hint">
            {{ stats.funRunHeld }} dikunci &middot; Gelombang aktif:
            {{ store.pricingState.value.activeTier.name }} &middot;
            Promo Natal: {{ store.natalPromo.value.funrunUsedSlots }}/{{ store.natalPromo.value.funrunTotalSlots }}
          </span>
        </div>
        <div class="card kpi-card">
          <small>Kids Dash 1K (Lunas / Kuota)</small>
          <strong class="mono">{{ stats.kidDashPaid }} / {{ stats.kidDashQuota }}</strong>
          <span class="field-hint">
            {{ stats.kidDashHeld }} slot dikunci &middot; Promo Natal:
            {{ store.natalPromo.value.kiddashUsedSlots }}/{{ store.natalPromo.value.kiddashTotalSlots }} &middot;
            Referal: {{ store.giveaway.value.usedSlots }}/{{ store.giveaway.value.totalSlots }}
          </span>
        </div>
      </div>

      <!-- ANALYTICS CHARTS & DATABASE EXCEL EXTRACTION -->
      <section v-if="showAnalyticsCharts" class="analytics-wrap">
        <div class="analytics-header-bar card">
          <div>
            <strong>Grafik Penjualan &amp; Penarikan Laporan Excel dari Database</strong>
            <p class="field-hint">
              Pantau pemasukan QRIS per gelombang, status verifikasi bukti bayar, tren harian,
              serta tarik laporan (.XLSX) dilengkapi foto bukti pembayaran.
            </p>
          </div>
          <div class="excel-actions-row">
            <button
              type="button"
              class="btn btn-dark btn-sm"
              :disabled="isExportingExcel"
              @click="downloadExcelReport('payments')"
            >
              <FileSpreadsheet :size="14" />
              <span>{{ isExportingExcel ? (excelProgressLabel || 'Menyiapkan Excel...') : 'Rekap Bukti & Nominal (.XLSX)' }}</span>
            </button>
            <button
              type="button"
              class="btn btn-outline btn-sm"
              :disabled="isExportingExcel"
              @click="downloadExcelReport('biodata')"
            >
              <Download :size="14" />
              <span>Data Biodata Pembeli &amp; Peserta (.XLSX)</span>
            </button>
          </div>
        </div>

        <div class="admin-charts-grid">
          <!-- Chart 1: Gelombang & Kuota -->
          <div class="card chart-card">
            <div class="chart-card-head">
              <strong>Penjualan Tiket &amp; Nominal Lunas per Gelombang</strong>
              <span class="badge badge-neutral">Real-Time DB</span>
            </div>
            <div class="wave-bars-stack">
              <div v-for="w in waveRevenueChart" :key="w.id" class="wave-bar-item">
                <div class="wave-bar-top">
                  <span>{{ w.name }}</span>
                  <span class="mono">
                    {{ w.paidTickets }}/{{ w.cap }} lunas &middot;
                    <strong>{{ formatIDR(w.paidAmount) }}</strong>
                  </span>
                </div>
                <div class="wave-bar-track">
                  <div
                    class="wave-bar-pending"
                    :style="{ width: `${w.pendingPct}%` }"
                    :title="`Hold / Menunggu: ${w.pendingTickets}`"
                  />
                  <div
                    class="wave-bar-paid"
                    :style="{ width: `${w.paidPct}%` }"
                    :title="`Lunas: ${w.paidTickets}`"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- Chart 2: Proporsi Status & Rekap Nominal -->
          <div class="card chart-card">
            <div class="chart-card-head">
              <strong>Rekap Status Pesanan &amp; Nominal Masuk</strong>
              <span class="badge badge-success">QRIS JTOWN</span>
            </div>
            <div class="status-stacked-track">
              <div
                v-for="b in paymentStatusChart"
                :key="b.key"
                class="status-stacked-seg"
                :style="{ width: `${b.pct}%`, background: b.color }"
                :title="`${b.label}: ${b.orders} pesanan (${formatIDR(b.amount)})`"
              />
            </div>
            <div class="status-legend-list">
              <div v-for="b in paymentStatusChart" :key="b.key" class="status-legend-row">
                <span class="legend-dot-wrap">
                  <span class="legend-dot" :style="{ background: b.color }" aria-hidden="true" />
                  <span>{{ b.label }}</span>
                </span>
                <span class="mono legend-val">
                  {{ b.orders }} order ({{ b.tickets }} tiket) &middot;
                  <strong>{{ formatIDR(b.amount) }}</strong>
                </span>
              </div>
            </div>
          </div>

          <!-- Chart 3: Tren Harian Pemasukan -->
          <div class="card chart-card">
            <div class="chart-card-head">
              <strong>Grafik Tren Pemasukan Harian (QRIS Terverifikasi vs Masuk)</strong>
            </div>
            <p v-if="dailyTrendChart.length === 0" class="field-hint">
              Belum ada pesanan masuk untuk ditampilkan di grafik tren harian.
            </p>
            <div v-else class="trend-bars-grid">
              <div v-for="d in dailyTrendChart" :key="d.sortKey" class="trend-col">
                <span class="trend-top-label mono" :title="`${d.orderCount} tiket masuk (${formatIDR(d.totalRev)})`">{{ d.orderCount }}</span>
                <div class="trend-bar-rail">
                  <div
                    class="trend-bar-total"
                    :style="{ height: `${d.totalHeightPct}%` }"
                    :title="`Masuk: ${formatIDR(d.totalRev)}`"
                  />
                  <div
                    v-if="d.paidHeightPct > 0"
                    class="trend-bar-paid"
                    :style="{ height: `${d.paidHeightPct}%` }"
                    :title="`Lunas: ${formatIDR(d.paidRev)}`"
                  />
                </div>
                <span class="trend-day-label mono">{{ d.label }}</span>
              </div>
            </div>
          </div>

          <!-- Chart 4: Distribusi Ukuran Jersey -->
          <div class="card chart-card">
            <div class="chart-card-head">
              <strong>Distribusi Ukuran Jersey Peserta Lunas</strong>
            </div>
            <div class="jersey-bars-list">
              <div v-for="j in jerseyChartBars" :key="j.size" class="jersey-bar-row">
                <span class="mono jersey-size-label">{{ j.size }}</span>
                <div class="jersey-bar-track">
                  <div class="jersey-bar-fill" :style="{ width: `${j.pct}%` }" />
                </div>
                <strong class="mono jersey-count-label">{{ j.count }}</strong>
              </div>
            </div>
          </div>
        </div>

        <!-- Tabel Perhitungan Uang & Tiket Masuk per Tanggal Input Pembelian User -->
        <div class="card daily-recap-card">
          <div class="daily-recap-head">
            <div>
              <span class="badge badge-neutral">
                <Calendar :size="13" />
                Tanggal Input Pembelian User (WIB)
              </span>
              <h3>Rekap Uang &amp; Tiket Masuk Harian</h3>
              <p class="field-hint">
                Dihitung otomatis berdasarkan tanggal user mengirimkan form pendaftaran (waktu checkout WIB).
              </p>
            </div>
            <div class="daily-filter-controls">
              <input
                v-model="purchaseDateFilter"
                type="date"
                class="input date-filter-input"
                aria-label="Filter tanggal pembelian"
              />
              <button
                type="button"
                class="btn btn-sm"
                :class="purchaseDateFilter === todayWibKey ? 'btn-dark' : 'btn-outline'"
                @click="purchaseDateFilter = todayWibKey"
              >
                Hari Ini
              </button>
              <button
                v-if="purchaseDateFilter"
                type="button"
                class="btn btn-outline btn-sm"
                @click="purchaseDateFilter = ''"
              >
                Semua Tanggal
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="isExportingExcel || dailyRecapFilteredRows.length === 0"
                @click="downloadExcelReport('daily')"
              >
                <FileSpreadsheet :size="14" />
                <span>
                  {{
                    isExportingExcel
                      ? 'Menyiapkan Excel...'
                      : purchaseDateFilter
                        ? `Download Excel (${purchaseDateFilter})`
                        : 'Download Excel Harian (.XLSX)'
                  }}
                </span>
              </button>
            </div>
          </div>

          <div class="voucher-kpi-strip">
            <div class="vkpi-item">
              <small>Uang Masuk Lunas (PAID)</small>
              <strong class="mono">{{ formatIDR(dailyRecapTotals.paidAmount) }}</strong>
              <span class="field-hint">{{ dailyRecapTotals.paidOrders }} pesanan disetujui</span>
            </div>
            <div class="vkpi-item">
              <small>Tiket Masuk Lunas (PAID)</small>
              <strong class="mono">{{ dailyRecapTotals.paidTickets }} tiket</strong>
              <span class="field-hint">
                {{ dailyRecapTotals.paidFunrunTickets }} Umum 5K &middot;
                {{ dailyRecapTotals.paidKidDashTickets }} Kids Dash
              </span>
            </div>
            <div class="vkpi-item">
              <small>Menunggu Verifikasi (Bukti Masuk)</small>
              <strong class="mono">
                {{ dailyRecapTotals.waitingTickets }} tiket &middot; {{ formatIDR(dailyRecapTotals.waitingAmount) }}
              </strong>
              <span class="field-hint">
                Total Potensi Masuk: {{ dailyRecapTotals.incomingTickets }} tiket &middot;
                {{ formatIDR(dailyRecapTotals.incomingAmount) }}
              </span>
            </div>
            <div class="vkpi-item">
              <small>Total Input Checkout User</small>
              <strong class="mono">
                {{ dailyRecapTotals.totalOrders }} order ({{ dailyRecapTotals.totalTickets }} tiket)
              </strong>
              <span class="field-hint">
                Hold 10m: {{ dailyRecapTotals.pendingHoldTickets }} &middot; Batal/Expired: {{ dailyRecapTotals.closedTickets }}
              </span>
            </div>
          </div>

          <p v-if="dailyRecapFilteredRows.length === 0" class="field-hint">
            Belum ada pembelian masuk{{ purchaseDateFilter ? ` pada tanggal ${purchaseDateFilter}` : '' }}.
          </p>
          <div v-else class="table-wrap">
            <table class="data-table daily-recap-table">
              <thead>
                <tr>
                  <th>Tanggal Beli (WIB)</th>
                  <th>Input User</th>
                  <th>Tiket Lunas</th>
                  <th>Uang Lunas (QRIS)</th>
                  <th>Antre Verifikasi</th>
                  <th>Hold / Hangus</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in dailyRecapFilteredRows" :key="row.dateKey">
                  <td>
                    <strong class="mono">{{ row.dateLabel }}</strong>
                  </td>
                  <td class="mono">
                    {{ row.totalOrders }} order ({{ row.totalTickets }} tiket)
                  </td>
                  <td>
                    <strong class="mono">{{ row.paidTickets }} tiket</strong>
                    <div class="field-hint mono">
                      {{ row.paidFunrunTickets }} Umum 5K &middot; {{ row.paidKidDashTickets }} Kids
                    </div>
                  </td>
                  <td>
                    <strong class="mono daily-paid-amount">{{ formatIDR(row.paidAmount) }}</strong>
                    <div class="field-hint mono">{{ row.paidOrders }} order lunas</div>
                  </td>
                  <td>
                    <span class="mono">{{ row.waitingTickets }} tiket</span>
                    <div class="field-hint mono">{{ formatIDR(row.waitingAmount) }}</div>
                  </td>
                  <td class="mono">
                    <span class="field-hint">
                      {{ row.pendingHoldTickets }} hold &middot; {{ row.closedTickets }} closed
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="btn btn-outline btn-sm"
                      @click="filterOrdersByPurchaseDate(row.dateKey)"
                    >
                      Lihat Order
                    </button>
                  </td>
                </tr>
              </tbody>
              <tfoot v-if="dailyRecapFilteredRows.length > 1">
                <tr>
                  <td><strong>Total ({{ dailyRecapFilteredRows.length }} hari)</strong></td>
                  <td class="mono">
                    <strong>{{ dailyRecapTotals.totalOrders }} order ({{ dailyRecapTotals.totalTickets }} tiket)</strong>
                  </td>
                  <td>
                    <strong class="mono">{{ dailyRecapTotals.paidTickets }} tiket</strong>
                    <div class="field-hint mono">
                      {{ dailyRecapTotals.paidFunrunTickets }} Umum &middot; {{ dailyRecapTotals.paidKidDashTickets }} Kids
                    </div>
                  </td>
                  <td>
                    <strong class="mono daily-paid-amount">{{ formatIDR(dailyRecapTotals.paidAmount) }}</strong>
                  </td>
                  <td class="mono">
                    <strong>{{ dailyRecapTotals.waitingTickets }} tiket &middot; {{ formatIDR(dailyRecapTotals.waitingAmount) }}</strong>
                  </td>
                  <td class="mono">
                    {{ dailyRecapTotals.pendingHoldTickets }} hold &middot; {{ dailyRecapTotals.closedTickets }} closed
                  </td>
                  <td>-</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      <!-- 3 FOCUSED ADMIN TABS -->
      <div class="admin-tabs">
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'orders' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'orders'"
        >
          Verifikasi Pembayaran ({{ orderCounts.waiting }} baru)
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'tickets' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'tickets'"
        >
          Kuota &amp; Harga Tiket
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'vouchers' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'vouchers'"
        >
          Voucher 135rb ({{ voucherAuditSummary.available }}/{{ voucherAuditSummary.total }})
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'participants' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'participants'"
        >
          Data Peserta &amp; Waitlist ({{ allParticipantRows.length }})
        </button>
      </div>

      <!-- TAB 1: VERIFIKASI BUKTI PEMBAYARAN (QRIS STATIS JTOWN) -->
      <section v-if="activeTab === 'orders'" class="tab-content">
        <div class="order-filter-bar card">
          <div class="filter-pills">
            <button
              type="button"
              class="btn btn-sm"
              :class="orderStatusFilter === 'WAITING_VERIFICATION' ? 'btn-primary' : 'btn-outline'"
              @click="orderStatusFilter = 'WAITING_VERIFICATION'"
            >
              Menunggu Verifikasi ({{ orderCounts.waiting }})
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="orderStatusFilter === 'PENDING_PROOF' ? 'btn-dark' : 'btn-outline'"
              @click="orderStatusFilter = 'PENDING_PROOF'"
            >
              Hold 10 Menit ({{ orderCounts.pending }})
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="orderStatusFilter === 'PAID' ? 'btn-lime' : 'btn-outline'"
              @click="orderStatusFilter = 'PAID'"
            >
              Disetujui / Lunas ({{ orderCounts.paid }})
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="orderStatusFilter === 'CLOSED' ? 'btn-dark' : 'btn-outline'"
              @click="orderStatusFilter = 'CLOSED'"
            >
              Ditolak / Kedaluwarsa ({{ orderCounts.closed }})
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :class="orderStatusFilter === 'ALL' ? 'btn-dark' : 'btn-outline'"
              @click="orderStatusFilter = 'ALL'"
            >
              Semua ({{ orderCounts.all }})
            </button>
          </div>

          <div class="order-search-wrap">
            <button
              v-if="orderDateFilter"
              type="button"
              class="btn btn-lime btn-sm"
              @click="orderDateFilter = ''"
            >
              Tanggal Beli: {{ orderDateFilter }} &times;
            </button>
            <input
              v-model="orderSearch"
              type="search"
              class="input order-search-input"
              placeholder="Cari Kode Booking, ID Bayar, nominal, atau nama"
            />
          </div>
        </div>

        <div v-if="filteredOrders.length === 0" class="card empty-queue-card">
          <ShieldCheck :size="24" />
          <strong>Tidak ada pesanan pada filter ini</strong>
          <span class="field-hint">
            Pesanan baru yang mengunggah bukti bayar QRIS Statis JTOWN akan muncul otomatis di sini.
          </span>
        </div>

        <div v-else class="orders-queue-stack">
          <article
            v-for="ord in filteredOrders"
            :key="ord.orderId"
            class="card order-review-card"
            :class="{ 'is-waiting': ord.payment.status === 'WAITING_VERIFICATION' }"
          >
            <div class="orc-top">
              <div class="orc-id-group">
                <span class="badge" :class="statusBadgeMeta(ord.payment.status).cls">
                  {{ statusBadgeMeta(ord.payment.status).label }}
                </span>
                <strong class="mono orc-booking">{{ ord.bookingCode }}</strong>
                <span class="field-hint mono">{{ formatDateTimeID(ord.createdAt) }} WIB</span>
                <span
                  v-if="waitingSlaMeta(ord)"
                  class="badge"
                  :class="waitingSlaMeta(ord)!.cls"
                  :title="`Upload: ${waitingSlaMeta(ord)!.uploadedWib} | Estimasi 1x24j: ${waitingSlaMeta(ord)!.deadlineWib}`"
                >
                  <Clock :size="14" />
                  {{ waitingSlaMeta(ord)!.label }}
                </span>
              </div>
              <div class="orc-amount-group">
                <span
                  v-if="getDuplicateProofSiblings(ord).length > 0"
                  class="badge badge-danger"
                >
                  <AlertTriangle :size="14" />
                  Hash Sama ({{ getDuplicateProofSiblings(ord).map((m) => m.bookingCode).join(', ') }})
                </span>
                <span v-if="ord.isGiveaway || ord.payment.channelId === 'giveaway_code'" class="badge badge-lime">
                  REFERAL {{ ord.promoCode || 'JTOWNRUN' }}
                </span>
                <span
                  v-if="ord.promoCode && !ord.isGiveaway && ord.payment.channelId !== 'giveaway_code'"
                  class="badge badge-lime mono"
                >
                  VOUCHER {{ ord.promoCode }}
                </span>
                <span
                  v-if="!ord.isGiveaway && ord.payment.channelId !== 'giveaway_code' && (ord.paymentUniqueId ?? ord.payment.paymentUniqueId)"
                  class="badge badge-lime mono"
                >
                  {{ ord.paymentUniqueId ?? ord.payment.paymentUniqueId }}
                </span>
                <span class="badge badge-neutral">{{ ord.payment.channelName }}</span>
                <strong class="mono orc-total">{{ formatIDR(ord.totalAmount) }}</strong>
              </div>
            </div>

            <div class="orc-body-grid">
              <div>
                <small class="orc-label">Pemesan &amp; Tujuan E-Ticket</small>
                <strong>{{ ord.buyer.fullName }}</strong>
                <div class="field-hint">{{ ord.buyer.email }} &middot; {{ ord.buyer.phone }}</div>
                <div v-if="ord.payment.proofSenderName" class="field-hint">
                  Nama Pengirim Bukti: <strong>{{ ord.payment.proofSenderName }}</strong>
                </div>
                <div v-if="ord.payment.proofNote" class="field-hint">
                  Catatan: "{{ ord.payment.proofNote }}"
                </div>
                <div v-if="ord.payment.rejectionReason" class="field-error">
                  Alasan ditolak: {{ ord.payment.rejectionReason }}
                </div>
              </div>

              <div>
                <small class="orc-label">Peserta ({{ ord.participants.length }} Tiket)</small>
                <div class="orc-participants-list">
                  <div v-for="(p, idx) in ord.participants" :key="p.id" class="orc-p-chip">
                    <strong>{{ idx + 1 }}. {{ p.fullName }}</strong>
                    <span>
                      {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K' }} &middot;
                      {{ p.jerseySize }}
                      <template v-if="p.assignedBibNumber">
                        &middot; <strong class="mono">{{ p.assignedBibNumber }}</strong>
                      </template>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div class="orc-actions">
              <button
                v-if="hasUploadedProof(ord)"
                type="button"
                class="btn btn-outline btn-sm"
                @click="openProofModal(ord)"
              >
                <Eye :size="14" />
                <span>Lihat Bukti Bayar</span>
              </button>

              <template v-if="ord.payment.status === 'WAITING_VERIFICATION'">
                <span v-if="waitingSlaMeta(ord)" class="field-hint inline-clock">
                  <Clock :size="14" />
                  Estimasi 1x24j: {{ waitingSlaMeta(ord)!.deadlineWib }}
                </span>
                <button
                  v-if="canApproveOrder(ord)"
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="busyOrderId === ord.orderId"
                  @click="handleApproveOrder(ord)"
                >
                  <Check :size="14" />
                  <span>
                    {{
                      busyOrderId === ord.orderId
                        ? 'Memproses...'
                        : 'Setujui & Kirim E-Ticket'
                    }}
                  </span>
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm btn-danger-outline"
                  :disabled="busyOrderId === ord.orderId"
                  @click="openProofModal(ord)"
                >
                  <X :size="14" />
                  <span>Tolak &amp; Lepas Kuota</span>
                </button>
              </template>

              <template v-else-if="ord.payment.status === 'PENDING_PROOF'">
                <span class="field-hint inline-clock">
                  <Clock :size="14" />
                  Menunggu bukti bayar QRIS s/d {{ formatDateTimeID(ord.payment.expiresAt) }} WIB
                </span>
                <button
                  v-if="canAdminAttachProof(ord)"
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="busyOrderId === ord.orderId"
                  @click="openAttachProofModal(ord)"
                >
                  <Upload :size="14" />
                  <span>Upload Bukti dari WA</span>
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm btn-danger-outline"
                  :disabled="busyOrderId === ord.orderId"
                  @click="handleRejectOrder(ord, 'Dibatalkan oleh panitia')"
                >
                  <X :size="14" />
                  <span>Batalkan Hold</span>
                </button>
              </template>

              <template v-else-if="ord.payment.status === 'EXPIRED' && canAdminAttachProof(ord)">
                <span class="field-hint inline-clock">
                  <Clock :size="14" />
                  Waktu 10 menit habis — pulihkan jika pembeli sudah transfer via WA
                </span>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="busyOrderId === ord.orderId"
                  @click="openAttachProofModal(ord)"
                >
                  <Upload :size="14" />
                  <span>Upload Bukti dari WA &amp; Pulihkan</span>
                </button>
              </template>

              <template v-else-if="ord.payment.status === 'PAID'">
                <span
                  class="badge"
                  :class="ord.eticket?.status === 'SENT' ? 'badge-success' : 'badge-warning'"
                >
                  {{
                    ord.eticket?.status === 'SENT'
                      ? 'Email E-Ticket Terkirim'
                      : ord.eticket?.lastNote || 'E-Ticket Terbit'
                  }}
                </span>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  :disabled="busyOrderId === ord.orderId"
                  @click="resendETicketFromAdmin(ord.orderId)"
                >
                  <Mail :size="14" />
                  <span>Kirim Ulang Email E-Ticket</span>
                </button>
              </template>

              <template v-else>
                <span class="field-hint">
                  Pesanan non-aktif (tidak dapat disetujui tanpa bukti pembayaran baru).
                </span>
              </template>
            </div>
          </article>
        </div>
      </section>

      <!-- TAB 2: KUOTA TIKET & JADWAL HARGA TIKET -->
      <section v-else-if="activeTab === 'tickets'" class="tab-content">
        <div class="card quota-config-card">
          <div>
            <h3>Kuota &amp; Kontrol Buka/Tutup per Kategori Lari</h3>
            <p class="field-hint">
              Setiap kategori (<strong>Umum 5K</strong> &amp; <strong>Kids Dash 1K</strong>)
              dapat dibuka/ditutup secara <strong>Manual</strong> atau <strong>Otomatis</strong>
              berdasarkan periode waktu.
            </p>
          </div>

          <div class="grid-2">
            <div
              v-for="cat in store.categories.value"
              :key="cat.id"
              class="quota-item-box"
            >
              <div class="quota-item-head">
                <div>
                  <strong>{{ cat.name }} &middot; {{ cat.distanceLabel }}</strong>
                  <span class="field-hint">
                    Terjual lunas: {{ cat.registeredCount }} &middot; Dikunci bayar:
                    {{ store.getReservedPendingCount(cat.id) }} &middot; Tersedia:
                    {{ store.getAvailableQuota(cat.id) }} slot
                  </span>
                </div>
                <span
                  class="badge"
                  :class="
                    store.getCategorySalesStatus(cat.id) === 'OPEN'
                      ? 'badge-success'
                      : store.getCategorySalesStatus(cat.id) === 'COMING_SOON'
                        ? 'badge-bank'
                        : 'badge-danger'
                  "
                >
                  {{
                    store.getCategorySalesStatus(cat.id) === 'OPEN'
                      ? 'DIBUKA'
                      : store.getCategorySalesStatus(cat.id) === 'COMING_SOON'
                        ? 'COMING SOON'
                        : 'DITUTUP'
                  }}
                </span>
              </div>

              <div class="mode-switch-group">
                <span class="field-label">Kontrol Buka / Tutup Kategori</span>
                <div class="mode-pills">
                  <button
                    type="button"
                    class="btn btn-sm"
                    :class="(cat.salesMode ?? 'auto') === 'auto' ? 'btn-dark' : 'btn-outline'"
                    @click="saveCategorySchedule(cat, 'auto')"
                  >
                    Otomatis (Periode)
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    :class="cat.salesMode === 'manual_open' ? 'btn-lime' : 'btn-outline'"
                    @click="saveCategorySchedule(cat, 'manual_open')"
                  >
                    Buka Manual
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    :class="cat.salesMode === 'manual_closed' ? 'btn-danger-solid' : 'btn-outline'"
                    @click="saveCategorySchedule(cat, 'manual_closed')"
                  >
                    Tutup Manual
                  </button>
                </div>
              </div>

              <div v-if="(cat.salesMode ?? 'auto') === 'auto'" class="cat-schedule-grid">
                <div class="field-group">
                  <label class="field-label">Mulai Buka Otomatis (Opsional)</label>
                  <input
                    v-model="cat.openAt"
                    type="datetime-local"
                    class="input"
                    @change="saveCategorySchedule(cat)"
                  />
                </div>
                <div class="field-group">
                  <label class="field-label">Tutup Otomatis (Opsional)</label>
                  <input
                    v-model="cat.closeAt"
                    type="datetime-local"
                    class="input"
                    @change="saveCategorySchedule(cat)"
                  />
                </div>
                <div class="cat-schedule-hint">
                  <span class="field-hint">
                    Kosongkan jadwal di atas agar mengikuti periode 4 gelombang harga aktif.
                  </span>
                  <button
                    v-if="cat.openAt || cat.closeAt"
                    type="button"
                    class="btn btn-ghost btn-sm"
                    @click="saveCategorySchedule(cat, 'auto', true)"
                  >
                    Reset Jadwal
                  </button>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">Total Kuota Tiket</label>
                <input
                  v-model.number="cat.quota"
                  type="number"
                  min="1"
                  step="10"
                  class="input mono"
                  @change="saveQuotaEdit(cat)"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- SIMULASI WAKTU GELOMBANG HARGA -->
        <div class="card sim-control-card">
          <div>
            <strong>Cek Simulasi Perpindahan Periode Harga (Early Bird I · Early Bird II · Presales · Normal · Gel. Tambahan)</strong>
            <p class="field-hint">
              Jam efektif saat ini:
              <strong class="mono">{{ formatDateTimeID(store.effectiveNowMs.value) }} WIB</strong> —
              Gelombang aktif:
              <span class="badge badge-coral">{{ store.pricingState.value.activeTier.name }}</span>
            </p>
          </div>
          <div class="sim-btn-row">
            <button
              type="button"
              class="btn btn-sm"
              :class="store.simulatedNowMs.value === null ? 'btn-dark' : 'btn-outline'"
              @click="store.setSimulatedTime(null)"
            >
              Jam Real-Time
            </button>
            <button
              v-for="t in store.tiers.value"
              :key="t.id"
              type="button"
              class="btn btn-sm btn-outline"
              @click="store.jumpToTier(t.id)"
            >
              Cek {{ t.tag }}
            </button>
          </div>
        </div>

        <div class="tier-editor-header">
          <div>
            <h3>5 Gelombang Umum 5K &amp; Tarif Tetap Kids Dash (Rp 175rb)</h3>
            <p class="field-hint">
              Setiap gelombang memiliki jadwal otomatis, tombol buka/tutup manual, serta kuota
              khusus Umum 5K (otomatis Sold Out saat kuota gelombang habis). Promo Natal &amp; Tahun Baru
              (25–27 Des 2026 &middot; Umum 5K @ Rp 160rb, Kids Dash @ Rp 150rb): Umum 5K
              <strong>{{ store.natalPromo.value.funrunUsedSlots }}/{{ store.natalPromo.value.funrunTotalSlots }}</strong>
              (diambil 50 slot dari Early Bird II), Kids Dash 1K
              <strong>{{ store.natalPromo.value.kiddashUsedSlots }}/{{ store.natalPromo.value.kiddashTotalSlots }}</strong>.
              Kode Referal Gratis
              (<strong class="mono">JTOWNRUN1</strong> &amp; <strong class="mono">JTOWNRUN2</strong>):
              terpakai <strong>{{ store.giveaway.value.usedSlots }} / {{ store.giveaway.value.totalSlots }}</strong>
              slot (aktif 9 Des 2026).
            </p>
          </div>
          <div class="tier-editor-btns">
            <button type="button" class="btn btn-outline btn-sm" @click="handleResetTiers">
              Reset Jadwal &amp; Harga Default
            </button>
          </div>
        </div>

        <div class="tier-cards-stack">
          <div v-for="tier in store.tiers.value" :key="tier.id" class="card tier-edit-card">
            <div class="tier-edit-top">
              <div class="tier-title-group">
                <span class="badge" :class="tierStatusPill(tier).cls">
                  {{ tierStatusPill(tier).label }}
                </span>
                <input
                  v-model="tier.name"
                  type="text"
                  class="input input-inline"
                  @change="saveTierEdit(tier)"
                />
                <input
                  v-model="tier.tag"
                  type="text"
                  class="input input-tag mono"
                  @change="saveTierEdit(tier)"
                />
              </div>

              <div class="mode-pills">
                <button
                  type="button"
                  class="btn btn-sm"
                  :class="getTierControlMode(tier) === 'auto' ? 'btn-dark' : 'btn-outline'"
                  @click="setTierMode(tier, 'auto')"
                >
                  Otomatis (Periode)
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  :class="getTierControlMode(tier) === 'manual_open' ? 'btn-lime' : 'btn-outline'"
                  @click="setTierMode(tier, 'manual_open')"
                >
                  Buka Manual
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  :class="
                    getTierControlMode(tier) === 'manual_closed'
                      ? 'btn-danger-solid'
                      : 'btn-outline'
                  "
                  @click="setTierMode(tier, 'manual_closed')"
                >
                  Tutup Manual
                </button>
              </div>
            </div>

            <div class="tier-edit-grid">
              <div class="field-group">
                <label class="field-label">Mulai Berlaku (Periode Otomatis)</label>
                <input
                  v-model="tier.startAt"
                  type="datetime-local"
                  class="input"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Berakhir (Periode Otomatis)</label>
                <input
                  v-model="tier.endAt"
                  type="datetime-local"
                  class="input"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Harga Umum 5K (Rp)</label>
                <input
                  v-model.number="tier.prices.funrun"
                  type="number"
                  step="5000"
                  class="input mono"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Harga Kids Dash 1K (Rp)</label>
                <input
                  v-model.number="tier.prices.kiddash"
                  type="number"
                  step="5000"
                  class="input mono"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Kuota Umum 5K Gelombang Ini (Slot)</label>
                <input
                  v-model.number="tier.waveQuota"
                  type="number"
                  min="0"
                  step="5"
                  class="input mono"
                  @change="saveTierEdit(tier)"
                />
                <small class="field-hint">
                  Terpakai: {{ tier.waveConfirmedCount ?? 0 }} + Hold:
                  {{ tier.waveReservedCount ?? 0 }} / {{ tier.waveQuota ?? 0 }} slot
                </small>
              </div>
            </div>
          </div>
        </div>

        <!-- Tabel Perhitungan Uang & Tiket Masuk per Tanggal Input Pembelian User -->
        <div class="card daily-recap-card">
          <div class="daily-recap-head">
            <div>
              <span class="badge badge-neutral">
                <Calendar :size="13" />
                Tanggal Input Pembelian User (WIB)
              </span>
              <h3>Rekap Uang &amp; Tiket Masuk Harian</h3>
              <p class="field-hint">
                Dihitung otomatis berdasarkan tanggal user mengirimkan form pendaftaran (waktu checkout WIB).
              </p>
            </div>
            <div class="daily-filter-controls">
              <input
                v-model="purchaseDateFilter"
                type="date"
                class="input date-filter-input"
                aria-label="Filter tanggal pembelian"
              />
              <button
                type="button"
                class="btn btn-sm"
                :class="purchaseDateFilter === todayWibKey ? 'btn-dark' : 'btn-outline'"
                @click="purchaseDateFilter = todayWibKey"
              >
                Hari Ini
              </button>
              <button
                v-if="purchaseDateFilter"
                type="button"
                class="btn btn-outline btn-sm"
                @click="purchaseDateFilter = ''"
              >
                Semua Tanggal
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="isExportingExcel || dailyRecapFilteredRows.length === 0"
                @click="downloadExcelReport('daily')"
              >
                <FileSpreadsheet :size="14" />
                <span>
                  {{
                    isExportingExcel
                      ? 'Menyiapkan Excel...'
                      : purchaseDateFilter
                        ? `Download Excel (${purchaseDateFilter})`
                        : 'Download Excel Harian (.XLSX)'
                  }}
                </span>
              </button>
            </div>
          </div>

          <div class="voucher-kpi-strip">
            <div class="vkpi-item">
              <small>Uang Masuk Lunas (PAID)</small>
              <strong class="mono">{{ formatIDR(dailyRecapTotals.paidAmount) }}</strong>
              <span class="field-hint">{{ dailyRecapTotals.paidOrders }} pesanan disetujui</span>
            </div>
            <div class="vkpi-item">
              <small>Tiket Masuk Lunas (PAID)</small>
              <strong class="mono">{{ dailyRecapTotals.paidTickets }} tiket</strong>
              <span class="field-hint">
                {{ dailyRecapTotals.paidFunrunTickets }} Umum 5K &middot;
                {{ dailyRecapTotals.paidKidDashTickets }} Kids Dash
              </span>
            </div>
            <div class="vkpi-item">
              <small>Menunggu Verifikasi (Bukti Masuk)</small>
              <strong class="mono">
                {{ dailyRecapTotals.waitingTickets }} tiket &middot; {{ formatIDR(dailyRecapTotals.waitingAmount) }}
              </strong>
              <span class="field-hint">
                Total Potensi Masuk: {{ dailyRecapTotals.incomingTickets }} tiket &middot;
                {{ formatIDR(dailyRecapTotals.incomingAmount) }}
              </span>
            </div>
            <div class="vkpi-item">
              <small>Total Input Checkout User</small>
              <strong class="mono">
                {{ dailyRecapTotals.totalOrders }} order ({{ dailyRecapTotals.totalTickets }} tiket)
              </strong>
              <span class="field-hint">
                Hold 10m: {{ dailyRecapTotals.pendingHoldTickets }} &middot; Batal/Expired: {{ dailyRecapTotals.closedTickets }}
              </span>
            </div>
          </div>

          <p v-if="dailyRecapFilteredRows.length === 0" class="field-hint">
            Belum ada pembelian masuk{{ purchaseDateFilter ? ` pada tanggal ${purchaseDateFilter}` : '' }}.
          </p>
          <div v-else class="table-wrap">
            <table class="data-table daily-recap-table">
              <thead>
                <tr>
                  <th>Tanggal Beli (WIB)</th>
                  <th>Input User</th>
                  <th>Tiket Lunas</th>
                  <th>Uang Lunas (QRIS)</th>
                  <th>Antre Verifikasi</th>
                  <th>Hold / Hangus</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in dailyRecapFilteredRows" :key="row.dateKey">
                  <td>
                    <strong class="mono">{{ row.dateLabel }}</strong>
                  </td>
                  <td class="mono">
                    {{ row.totalOrders }} order ({{ row.totalTickets }} tiket)
                  </td>
                  <td>
                    <strong class="mono">{{ row.paidTickets }} tiket</strong>
                    <div class="field-hint mono">
                      {{ row.paidFunrunTickets }} Umum 5K &middot; {{ row.paidKidDashTickets }} Kids
                    </div>
                  </td>
                  <td>
                    <strong class="mono daily-paid-amount">{{ formatIDR(row.paidAmount) }}</strong>
                    <div class="field-hint mono">{{ row.paidOrders }} order lunas</div>
                  </td>
                  <td>
                    <span class="mono">{{ row.waitingTickets }} tiket</span>
                    <div class="field-hint mono">{{ formatIDR(row.waitingAmount) }}</div>
                  </td>
                  <td class="mono">
                    <span class="field-hint">
                      {{ row.pendingHoldTickets }} hold &middot; {{ row.closedTickets }} closed
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="btn btn-outline btn-sm"
                      @click="filterOrdersByPurchaseDate(row.dateKey)"
                    >
                      Lihat Order
                    </button>
                  </td>
                </tr>
              </tbody>
              <tfoot v-if="dailyRecapFilteredRows.length > 1">
                <tr>
                  <td><strong>Total ({{ dailyRecapFilteredRows.length }} hari)</strong></td>
                  <td class="mono">
                    <strong>{{ dailyRecapTotals.totalOrders }} order ({{ dailyRecapTotals.totalTickets }} tiket)</strong>
                  </td>
                  <td>
                    <strong class="mono">{{ dailyRecapTotals.paidTickets }} tiket</strong>
                    <div class="field-hint mono">
                      {{ dailyRecapTotals.paidFunrunTickets }} Umum &middot; {{ dailyRecapTotals.paidKidDashTickets }} Kids
                    </div>
                  </td>
                  <td>
                    <strong class="mono daily-paid-amount">{{ formatIDR(dailyRecapTotals.paidAmount) }}</strong>
                  </td>
                  <td class="mono">
                    <strong>{{ dailyRecapTotals.waitingTickets }} tiket &middot; {{ formatIDR(dailyRecapTotals.waitingAmount) }}</strong>
                  </td>
                  <td class="mono">
                    {{ dailyRecapTotals.pendingHoldTickets }} hold &middot; {{ dailyRecapTotals.closedTickets }} closed
                  </td>
                  <td>-</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      <!-- TAB 3: DATA PESERTA, REKAP JERSEY & WAITLIST -->
      <section v-else-if="activeTab === 'participants'" class="tab-content">
        <div class="card jersey-recap-bar">
          <strong>Rekap Ukuran Jersey Tiket Lunas:</strong>
          <div class="jersey-pills">
            <span v-for="sz in allJerseySizes" :key="sz" class="badge badge-neutral">
              {{ sz }}: {{ jerseyRecap[sz] }}
            </span>
          </div>
        </div>

        <div class="participants-toolbar">
          <input
            v-model="participantSearch"
            type="search"
            class="input"
            placeholder="Cari Kode Booking, nama peserta, email, atau BIB"
          />
          <button
            type="button"
            class="btn btn-primary"
            :disabled="isExportingExcel"
            @click="downloadExcelReport('full')"
          >
            <FileSpreadsheet :size="16" />
            <span>{{ isExportingExcel ? (excelProgressLabel || 'Menyiapkan Excel...') : 'Download Excel Lengkap (.XLSX)' }}</span>
          </button>
          <button
            type="button"
            class="btn btn-dark"
            :disabled="isExportingExcel"
            @click="downloadExcelReport('biodata')"
          >
            <Download :size="16" />
            <span>Tarik Biodata (.XLSX)</span>
          </button>
          <button type="button" class="btn btn-outline" @click="downloadCsv">
            <Download :size="16" />
            <span>CSV</span>
          </button>
        </div>

        <div class="card table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>BIB / E-Ticket</th>
                <th>Kode Booking</th>
                <th>Pemegang Tiket</th>
                <th>Kategori &amp; Gelombang</th>
                <th>Jersey / Darah</th>
                <th>Email Pemesan</th>
                <th>Status Tiket</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="allParticipantRows.length === 0">
                <td colspan="8" class="field-hint" style="text-align: center; padding: 24px">
                  Belum ada data pemesanan tiket.
                </td>
              </tr>
              <tr v-for="(row, i) in allParticipantRows" :key="`${row.orderId}-${i}`">
                <td class="mono">
                  <strong>{{ row.bibNumber }}</strong>
                  <div class="field-hint">{{ row.ticketNumber }}</div>
                </td>
                <td class="mono">
                  <strong>{{ row.bookingCode }}</strong>
                  <div class="field-hint">{{ row.orderId }}</div>
                </td>
                <td>
                  <strong>{{ row.fullName }}</strong>
                  <div class="field-hint">BIB: {{ row.bibName }}</div>
                </td>
                <td>
                  <div>{{ row.categoryName }}</div>
                  <small class="field-hint">
                    {{ row.tierName }} &middot; {{ formatIDR(row.totalAmount) }}
                  </small>
                </td>
                <td>{{ row.jerseySize }} / Gol. {{ row.bloodType }}</td>
                <td>
                  <div>{{ row.buyerEmail }}</div>
                  <span v-if="row.eticketSent" class="badge badge-success">E-Ticket Terkirim</span>
                </td>
                <td>
                  <span class="badge" :class="statusBadgeMeta(row.status).cls">
                    {{ statusBadgeMeta(row.status).label }}
                  </span>
                </td>
                <td>
                  <button
                    v-if="hasUploadedProof(row.order) && row.status === 'WAITING_VERIFICATION'"
                    type="button"
                    class="btn btn-primary btn-sm"
                    @click="openProofModal(row.order)"
                  >
                    <Eye :size="14" />
                    <span>Verifikasi</span>
                  </button>
                  <button
                    v-else-if="row.status === 'PAID'"
                    type="button"
                    class="btn btn-outline btn-sm"
                    :disabled="busyOrderId === row.orderId"
                    @click="resendETicketFromAdmin(row.orderId)"
                  >
                    <Mail :size="14" />
                    <span>Kirim E-Ticket</span>
                  </button>
                  <span v-else class="field-hint">-</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card waitlist-admin-card">
          <div class="waitlist-admin-head">
            <div>
              <h3>Daftar Pengingat / Waitlist Pembukaan Tiket ({{ store.waitlist.value.length }})</h3>
              <p class="field-hint">
                Calon pembeli yang meminta pengingat saat penjualan tiket dibuka.
              </p>
            </div>
          </div>
          <p v-if="store.waitlist.value.length === 0" class="field-hint">
            Belum ada pendaftar alert pengingat pembukaan tiket.
          </p>
          <div v-else class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Waktu Daftar</th>
                  <th>Nama</th>
                  <th>Email</th>
                  <th>No. WhatsApp</th>
                  <th>Kategori Diminati</th>
                  <th>Aksi WA</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="w in store.waitlist.value" :key="w.id">
                  <td class="mono">{{ formatDateTimeID(w.createdAt) }}</td>
                  <td><strong>{{ w.name }}</strong></td>
                  <td>{{ w.email }}</td>
                  <td class="mono">{{ w.phone }}</td>
                  <td>
                    <span class="badge badge-neutral">
                      {{
                        w.categoryId === 'kiddash'
                          ? 'Kids Dash 1K'
                          : 'Umum 5K'
                      }}
                    </span>
                  </td>
                  <td>
                    <a
                      :href="store.formatWaNotificationLink(w)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="btn btn-lime btn-sm"
                    >
                      Kirim WA
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- TAB 4: VOUCHER EARLY BIRD I (13 KODE @ Rp 135.000) -->
      <section v-else-if="activeTab === 'vouchers'" class="tab-content">
        <div class="card voucher-admin-hero">
          <div class="voucher-admin-head">
            <div>
              <span class="badge badge-lime">
                <Ticket :size="13" />
                Kuota Khusus {{ EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots }} Orang · Early Bird I (Rp 135.000)
              </span>
              <h3>Daftar {{ EARLY_BIRD_1_VOUCHER_PROGRAM.totalSlots }} Kode Voucher Early Bird I</h3>
              <p class="field-hint">
                Bagikan <strong>1 kode unik</strong> kepada <strong>1 peserta</strong> untuk membeli
                <strong>1 tiket Umum 5K</strong> seharga <strong>{{ formatIDR(EARLY_BIRD_1_VOUCHER_PROGRAM.price) }}</strong>.
                Kode otomatis terbuka kembali jika hold 10 menit hangus atau pesanan dibatalkan/ditolak.
              </p>
            </div>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="voucherAuditSummary.available === 0"
              @click="copyAllAvailableVouchers"
            >
              <Copy :size="14" />
              <span>
                {{
                  copiedVoucherKey === 'ALL_AVAILABLE'
                    ? 'Tersalin!'
                    : `Salin ${voucherAuditSummary.available} Kode Tersedia`
                }}
              </span>
            </button>
          </div>

          <div class="voucher-kpi-strip">
            <div class="vkpi-item">
              <small>Tersedia</small>
              <strong class="mono">{{ voucherAuditSummary.available }} / {{ voucherAuditSummary.total }}</strong>
            </div>
            <div class="vkpi-item">
              <small>Sedang Hold 10m</small>
              <strong class="mono">{{ voucherAuditSummary.holding }}</strong>
            </div>
            <div class="vkpi-item">
              <small>Menunggu Verifikasi</small>
              <strong class="mono">{{ voucherAuditSummary.waiting }}</strong>
            </div>
            <div class="vkpi-item">
              <small>Lunas Terpakai</small>
              <strong class="mono">{{ voucherAuditSummary.paid }}</strong>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table voucher-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Kode Voucher</th>
                  <th>Status</th>
                  <th>Pemesan / Redeem</th>
                  <th>Aksi Salin</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in voucherAuditRows" :key="row.code">
                  <td class="mono">{{ row.index }}</td>
                  <td>
                    <code class="voucher-code-pill">{{ row.code }}</code>
                  </td>
                  <td>
                    <span class="badge" :class="row.badgeClass">{{ row.statusLabel }}</span>
                  </td>
                  <td>
                    <template v-if="row.order">
                      <div>
                        <strong>{{ row.order.buyer.fullName }}</strong>
                        <span class="field-hint">
                          &middot;
                          <button
                            type="button"
                            class="btn-link-inline mono"
                            @click="openVoucherOrderCard(row.order)"
                          >
                            {{ row.order.bookingCode }}
                          </button>
                        </span>
                      </div>
                      <div class="field-hint mono">
                        {{ row.order.buyer.phone }} &middot; {{ formatIDR(row.order.totalAmount) }}
                      </div>
                    </template>
                    <span v-else class="field-hint">Belum digunakan</span>
                  </td>
                  <td>
                    <div class="voucher-row-actions">
                      <button
                        type="button"
                        class="btn btn-outline btn-sm"
                        @click="copyVoucherText(`code:${row.code}`, row.code, `Kode ${row.code} disalin.`)"
                      >
                        <Copy :size="13" />
                        <span>{{ copiedVoucherKey === `code:${row.code}` ? 'Disalin!' : 'Salin Kode' }}</span>
                      </button>
                      <button
                        type="button"
                        class="btn btn-lime btn-sm"
                        @click="
                          copyVoucherText(
                            `wa:${row.code}`,
                            buildVoucherWaMessage(row.code),
                            `Pesan WA untuk voucher ${row.code} disalin.`,
                          )
                        "
                      >
                        <Copy :size="13" />
                        <span>{{ copiedVoucherKey === `wa:${row.code}` ? 'Pesan Disalin!' : 'Salin Pesan WA' }}</span>
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </main>

    <!-- PROOF VERIFICATION MODAL -->
    <div
      v-if="proofModalOrder"
      class="proof-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi Bukti Pembayaran"
      @click.self="closeProofModal"
    >
      <div class="card-elevated proof-modal-card">
        <div class="proof-modal-head">
          <div>
            <span class="badge" :class="statusBadgeMeta(proofModalOrder.payment.status).cls">
              {{ statusBadgeMeta(proofModalOrder.payment.status).label }}
            </span>
            <h2>Bukti Pembayaran &middot; {{ proofModalOrder.bookingCode }}</h2>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeProofModal">
            <X :size="18" />
          </button>
        </div>

        <div class="proof-modal-grid">
          <div class="proof-img-stage">
            <img
              v-if="!proofImageError"
              :src="proofImageUrl(proofModalOrder.orderId)"
              :alt="`Bukti bayar ${proofModalOrder.bookingCode}`"
              class="proof-modal-img"
              @error="proofImageError = true"
            />
            <div v-else class="proof-img-fallback">
              <strong>Gambar bukti pembayaran tidak dapat dimuat</strong>
              <span class="field-hint">
                Pastikan sesi admin aktif atau buka tautan di bawah untuk memeriksa respons server.
              </span>
            </div>
            <a
              :href="proofImageUrl(proofModalOrder.orderId)"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-outline btn-sm"
            >
              <ExternalLink :size="14" />
              <span>Buka Gambar Ukuran Penuh</span>
            </a>
          </div>

          <div class="proof-modal-details">
            <div class="proof-amount-pill">
              <div>
                <small>Nominal Mutasi Rekening QRIS</small>
                <div
                  v-if="proofModalOrder.paymentUniqueId ?? proofModalOrder.payment.paymentUniqueId"
                  class="proof-sub-breakdown mono"
                >
                  ID Unik: {{ proofModalOrder.paymentUniqueId ?? proofModalOrder.payment.paymentUniqueId }}
                </div>
              </div>
              <strong class="mono">{{ formatIDR(proofModalOrder.totalAmount) }}</strong>
            </div>

            <div v-if="modalDuplicateSiblings.length > 0" class="admin-toast toast-err" role="alert">
              <AlertTriangle :size="16" />
              <span>
                <strong>Peringatan Hash Bukti Identik:</strong> SHA-256 gambar ini sama dengan
                pesanan lain ({{
                  modalDuplicateSiblings
                    .map(
                      (m) =>
                        `${m.bookingCode}${m.paymentUniqueId ? ` / ${m.paymentUniqueId}` : ''} [${statusBadgeMeta(m.payment.status).label}]`,
                    )
                    .join('; ')
                }}). <strong>Wajib double-check mutasi rekening QRIS</strong> sebelum menyetujui.
              </span>
            </div>

            <dl class="proof-dl">
              <div>
                <dt>Metode Bayar</dt>
                <dd>{{ proofModalOrder.payment.channelName }}</dd>
              </div>
              <div>
                <dt>ID Unik Pembayaran</dt>
                <dd class="mono">
                  {{ proofModalOrder.paymentUniqueId ?? proofModalOrder.payment.paymentUniqueId ?? '-' }}
                </dd>
              </div>
              <div>
                <dt>Pemesan</dt>
                <dd>{{ proofModalOrder.buyer.fullName }} ({{ proofModalOrder.buyer.phone }})</dd>
              </div>
              <div>
                <dt>Email E-Ticket</dt>
                <dd>{{ proofModalOrder.buyer.email }}</dd>
              </div>
              <div>
                <dt>Nama Pengirim</dt>
                <dd>{{ proofModalOrder.payment.proofSenderName || '-' }}</dd>
              </div>
              <div v-if="proofModalOrder.payment.proofNote">
                <dt>Catatan</dt>
                <dd>{{ proofModalOrder.payment.proofNote }}</dd>
              </div>
              <div>
                <dt>Waktu Upload</dt>
                <dd class="mono">
                  {{
                    proofModalOrder.payment.proofUploadedAt
                      ? `${formatDateTimeID(proofModalOrder.payment.proofUploadedAt)} WIB`
                      : '-'
                  }}
                </dd>
              </div>
              <div v-if="proofModalOrder.payment.proofHash">
                <dt>SHA-256 Bukti</dt>
                <dd class="mono">{{ proofModalOrder.payment.proofHash.slice(0, 18) }}…</dd>
              </div>
            </dl>

            <div class="orc-participants-list">
              <div
                v-for="(p, idx) in proofModalOrder.participants"
                :key="p.id"
                class="orc-p-chip"
              >
                <strong>{{ idx + 1 }}. {{ p.fullName }}</strong>
                <span>
                  {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K' }} &middot;
                  {{ p.jerseySize }}
                </span>
              </div>
            </div>

            <div
              v-if="proofModalOrder.payment.status !== 'PAID'"
              class="proof-modal-review-box"
            >
              <div v-if="modalError" class="admin-toast toast-err" role="alert">
                <X :size="16" />
                <span>{{ modalError }}</span>
              </div>

              <div class="field-group">
                <label class="field-label">Alasan Penolakan (jika ditolak)</label>
                <input
                  v-model="rejectionReasonInput"
                  type="text"
                  class="input"
                  maxlength="160"
                  placeholder="Misal: Nominal kurang / screenshot buram"
                />
              </div>

              <label
                v-if="canApproveOrder(proofModalOrder) && proofModalOrder.totalAmount > 0"
                class="mutation-confirm-check"
              >
                <input v-model="mutationConfirmedInModal" type="checkbox" />
                <span>
                  Saya sudah <strong>double-check mutasi rekening QRIS merchant resmi JTOWN</strong> dan dana masuk pas
                  <strong class="mono">{{ formatIDR(proofModalOrder.totalAmount) }}</strong>
                  <template v-if="proofModalOrder.paymentUniqueId ?? proofModalOrder.payment.paymentUniqueId">
                    (ID <strong class="mono">{{ proofModalOrder.paymentUniqueId ?? proofModalOrder.payment.paymentUniqueId }}</strong>)
                  </template>
                </span>
              </label>

              <div class="proof-modal-actions">
                <button
                  v-if="canApproveOrder(proofModalOrder)"
                  type="button"
                  class="btn btn-primary"
                  :disabled="
                    busyOrderId === proofModalOrder.orderId ||
                    (proofModalOrder.totalAmount > 0 && !mutationConfirmedInModal)
                  "
                  @click="handleApproveOrder(proofModalOrder)"
                >
                  <Check :size="16" />
                  <span>
                    {{
                      busyOrderId === proofModalOrder.orderId
                        ? 'Menyetujui & Kirim Email...'
                        : 'Konfirmasi Mutasi & Kirim E-Ticket'
                    }}
                  </span>
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-danger-outline"
                  :disabled="busyOrderId === proofModalOrder.orderId"
                  @click="handleRejectOrder(proofModalOrder)"
                >
                  <X :size="16" />
                  <span>Tolak &amp; Lepas Kuota</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ADMIN ATTACH WA PROOF MODAL (OPSI B RESCUE) -->
    <div
      v-if="attachModalOrder"
      class="proof-modal-backdrop"
      @click.self="closeAttachProofModal"
    >
      <div class="proof-modal-card card-elevated" role="dialog" aria-modal="true">
        <div class="proof-modal-head">
          <div>
            <span class="badge" :class="statusBadgeMeta(attachModalOrder.payment.status).cls">
              {{ statusBadgeMeta(attachModalOrder.payment.status).label }}
            </span>
            <h2>Upload Bukti dari WhatsApp &middot; {{ attachModalOrder.bookingCode }}</h2>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeAttachProofModal">
            <X :size="18" />
          </button>
        </div>

        <div class="proof-modal-details">
          <div class="proof-amount-pill">
            <div>
              <small>Nominal yang Harus Cocok di Mutasi QRIS</small>
              <div
                v-if="attachModalOrder.paymentUniqueId ?? attachModalOrder.payment.paymentUniqueId"
                class="proof-sub-breakdown mono"
              >
                ID Unik: {{ attachModalOrder.paymentUniqueId ?? attachModalOrder.payment.paymentUniqueId }}
              </div>
            </div>
            <strong class="mono">{{ formatIDR(attachModalOrder.totalAmount) }}</strong>
          </div>

          <div class="field-hint">
            Pemesan: <strong>{{ attachModalOrder.buyer.fullName }}</strong> ({{ attachModalOrder.buyer.email }} &middot; {{ attachModalOrder.buyer.phone }})
          </div>

          <div class="admin-attach-upload-wrap" @dragover.prevent @drop="onAttachProofDrop">
            <input
              id="admin-attach-file-input"
              ref="attachFileInputRef"
              type="file"
              accept="image/*"
              class="admin-attach-file-input"
              @change="onAttachProofSelected"
            />
            <div v-if="attachProofPreviewUrl" class="admin-attach-dropzone has-preview">
              <img :src="attachProofPreviewUrl" alt="Preview bukti WA" class="attach-preview-thumb" />
              <div class="attach-preview-meta">
                <span class="badge badge-success">
                  <Check :size="14" /> Foto siap diunggah ({{ attachProofSizeKb }} KB)
                </span>
                <label for="admin-attach-file-input" class="btn btn-outline btn-sm">
                  Ganti Gambar
                </label>
              </div>
            </div>
            <label v-else for="admin-attach-file-input" class="admin-attach-dropzone">
              <ImageIcon :size="24" />
              <strong>
                {{
                  isCompressingAttach
                    ? 'Mengompres gambar...'
                    : 'Pilih Screenshot Bukti Transfer dari Chat WhatsApp'
                }}
              </strong>
              <small class="field-hint">JPG, PNG, WebP · otomatis dikompres &lt;512 KB</small>
              <span class="btn btn-outline btn-sm attach-pick-btn">
                <Upload :size="14" />
                <span>{{ isCompressingAttach ? 'Mengompres...' : 'Pilih Foto / Screenshot' }}</span>
              </span>
            </label>
          </div>

          <div class="field-group">
            <label class="field-label">Nama Pengirim Rekening / e-Wallet *</label>
            <input
              v-model="attachSenderName"
              type="text"
              class="input"
              maxlength="80"
              placeholder="Nama sesuai bukti transfer pengirim"
            />
          </div>

          <div class="field-group">
            <label class="field-label">Catatan Panitia (Opsional)</label>
            <input
              v-model="attachNote"
              type="text"
              class="input"
              maxlength="160"
              placeholder="Misal: Konfirmasi screenshot via WA panitia"
            />
          </div>

          <label
            v-if="attachModalOrder.totalAmount > 0"
            class="mutation-confirm-check"
          >
            <input v-model="mutationConfirmedForAttach" type="checkbox" />
            <span>
              Saya sudah <strong>double-check mutasi QRIS merchant JTOWN</strong> menerima pas
              <strong class="mono">{{ formatIDR(attachModalOrder.totalAmount) }}</strong>
              sebelum langsung menerbitkan E-Ticket.
            </span>
          </label>

          <div v-if="attachError" ref="attachErrorRef" class="admin-toast toast-err" role="alert">
            <X :size="16" />
            <span>{{ attachError }}</span>
          </div>

          <div class="proof-modal-actions">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="busyOrderId === attachModalOrder.orderId"
              @click="submitAdminAttachProof(true)"
            >
              <Check :size="16" />
              <span>
                {{
                  busyOrderId === attachModalOrder.orderId
                    ? 'Memproses...'
                    : 'Simpan Bukti & Setujui E-Ticket'
                }}
              </span>
            </button>
            <button
              type="button"
              class="btn btn-outline"
              :disabled="busyOrderId === attachModalOrder.orderId"
              @click="submitAdminAttachProof(false)"
            >
              <Upload :size="16" />
              <span>Simpan ke Antrean Verifikasi</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <TimeSimulatorBar v-if="store.isAdminAuthenticated.value" />
  </div>
</template>

<style scoped>
.admin-shell {
  min-height: 100vh;
  background: var(--bg-page);
}

.admin-topbar {
  background: var(--bg-dark);
  color: #ffffff;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.admin-topbar-inner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  min-height: 64px;
  padding-top: 8px;
  padding-bottom: 8px;
  gap: 12px;
}

.admin-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.admin-badge {
  background: var(--hero-gold);
  color: var(--hero-gold-ink);
  font-size: 0.75rem;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 6px;
}

.admin-topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.admin-gate-wrap {
  padding: 64px 20px;
  display: flex;
  justify-content: center;
}

.admin-gate-card {
  width: 100%;
  max-width: 480px;
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.admin-page {
  padding: 28px 20px 80px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.admin-head {
  padding: 20px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.admin-head > div {
  min-width: 0;
  max-width: 100%;
}

.admin-head-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.admin-head-badges .badge {
  max-width: 100%;
  white-space: normal;
  line-height: 1.3;
}

.admin-head h1 {
  font-size: 1.42rem;
  margin-top: 8px;
}

.admin-head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.admin-toast {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-radius: 10px;
  font-size: 0.88rem;
  font-weight: 600;
}

.toast-ok {
  background: #ecfdf5;
  border: 1px solid #86efac;
  color: #14532d;
}

.toast-err {
  background: #fef2f2;
  border: 1px solid #fca5a5;
  color: #991b1b;
}

.sales-control-card {
  padding: 20px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  border-left: 4px solid var(--hero-red);
}

.sales-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.sales-control-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.kpi-card {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kpi-card.kpi-alert {
  background: #ecfdf5;
  border-color: #0d6e42;
}

.kpi-card small {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-muted);
}

.kpi-card strong {
  font-size: 1.32rem;
}

.admin-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.analytics-wrap {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.analytics-header-bar {
  padding: 16px 20px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.excel-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.admin-charts-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.chart-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.chart-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.chart-card-head strong {
  font-size: 0.92rem;
}

.wave-bars-stack,
.status-legend-list,
.jersey-bars-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.wave-bar-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
  margin-bottom: 4px;
}

.wave-bar-track {
  position: relative;
  height: 8px;
  border-radius: 4px;
  background: var(--bg-muted);
  overflow: hidden;
}

.wave-bar-pending,
.wave-bar-paid {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  border-radius: 4px;
}

.wave-bar-pending {
  background: #f59e0b;
}

.wave-bar-paid {
  background: #0d6e42;
}

.status-stacked-track {
  display: flex;
  height: 12px;
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg-muted);
}

.status-stacked-seg {
  height: 100%;
  min-width: 2px;
}

.status-legend-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.8rem;
}

.legend-dot-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.trend-bars-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(40px, 1fr));
  gap: 8px;
  align-items: end;
  min-height: 132px;
  padding-top: 8px;
}

.trend-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.trend-top-label,
.trend-day-label {
  font-size: 0.7rem;
  color: var(--text-muted);
}

.trend-bar-rail {
  position: relative;
  width: 22px;
  height: 86px;
  border-radius: 6px;
  background: var(--bg-muted);
  overflow: hidden;
  display: flex;
  align-items: flex-end;
}

.trend-bar-total,
.trend-bar-paid {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  border-radius: 6px 6px 0 0;
}

.trend-bar-total {
  background: #bbf7d0;
}

.trend-bar-paid {
  background: #0d6e42;
}

.jersey-bar-row {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 32px;
  align-items: center;
  gap: 12px;
  font-size: 0.8rem;
}

.jersey-bar-track {
  height: 8px;
  border-radius: 4px;
  background: var(--bg-muted);
  overflow: hidden;
}

.jersey-bar-fill {
  height: 100%;
  border-radius: 4px;
  background: #0f766e;
}

.jersey-count-label {
  text-align: right;
}

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Verification Queue */
.order-filter-bar {
  padding: 12px 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.order-search-input {
  min-width: 240px;
  max-width: 340px;
  flex: 1;
}

.empty-queue-card {
  padding: 36px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  color: var(--text-secondary);
}

.orders-queue-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.order-review-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.order-review-card.is-waiting {
  border-left: 4px solid #0d6e42;
}

.orc-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.orc-id-group,
.orc-amount-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.orc-booking {
  font-size: 1rem;
  color: var(--bg-dark);
}

.orc-total {
  font-size: 1.15rem;
  color: var(--bg-dark);
}

.orc-body-grid {
  display: grid;
  grid-template-columns: 1fr 1.1fr;
  gap: 16px;
}

.orc-label {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 4px;
  font-weight: 600;
}

.orc-participants-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.orc-p-chip {
  background: var(--bg-muted);
  border-radius: 8px;
  padding: 8px 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.82rem;
}

.orc-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
}

.inline-clock {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
}

.btn-danger-outline {
  color: #b91c1c;
  border-color: #fca5a5;
}

.btn-danger-outline:hover {
  background: #fef2f2;
  border-color: #ef4444;
}

/* Proof Modal */
.proof-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(4, 41, 29, 0.72);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.proof-modal-card {
  width: min(920px, 100%);
  max-height: 92vh;
  overflow-y: auto;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  background: #ffffff;
}

.proof-modal-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.proof-modal-head h2 {
  font-size: 1.25rem;
  margin-top: 6px;
}

.proof-modal-grid {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 20px;
  align-items: start;
}

.proof-img-stage {
  background: #f8fafc;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.proof-modal-img {
  width: 100%;
  max-height: 460px;
  object-fit: contain;
  border-radius: 8px;
  background: #ffffff;
}

.proof-img-fallback {
  padding: 36px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.proof-modal-details {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.proof-amount-pill {
  background: var(--bg-dark);
  color: #ffffff;
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.proof-amount-pill small {
  color: #a7f3d0;
  font-size: 0.78rem;
}

.proof-amount-pill strong {
  font-size: 1.25rem;
  color: #dcfce7;
}

.proof-sub-breakdown {
  font-size: 0.76rem;
  color: #86efac;
  margin-top: 2px;
}

.mutation-confirm-check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  background: #ecfdf5;
  border: 1px solid #86efac;
  border-radius: 8px;
  font-size: 0.83rem;
  color: #064e3b;
  cursor: pointer;
}

.mutation-confirm-check input {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  accent-color: var(--primary);
  flex-shrink: 0;
}

.proof-dl {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.85rem;
}

.proof-dl > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-color);
}

.proof-dl dt {
  color: var(--text-muted);
}

.proof-dl dd {
  margin: 0;
  font-weight: 600;
  text-align: right;
}

.proof-modal-review-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
}

.proof-modal-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.proof-modal-actions .btn {
  flex: 1;
  justify-content: center;
}

/* Quota & Tier Styles */
.quota-config-card {
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.quota-item-box {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quota-item-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
}

.quota-item-head strong {
  display: block;
  margin-bottom: 2px;
}

.mode-switch-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mode-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn-danger-solid {
  background: #dc2626;
  color: #ffffff;
  border: 1px solid #dc2626;
}

.btn-danger-solid:hover {
  background: #b91c1c;
  border-color: #b91c1c;
}

.cat-schedule-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #ffffff;
  border: 1px solid var(--border-color);
}

.cat-schedule-hint {
  grid-column: 1 / -1;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.sim-control-card {
  padding: 20px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  background: #f0fdf4;
  border-color: #86efac;
}

.sim-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tier-editor-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.tier-editor-btns {
  display: flex;
  gap: 8px;
}

.tier-cards-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.tier-edit-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tier-edit-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.tier-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.input-inline {
  width: 220px;
  font-weight: 600;
}

.input-tag {
  width: 130px;
  font-weight: 600;
}

.tier-controls {
  display: flex;
  align-items: center;
  gap: 12px;
}

.toggle-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 0.88rem;
}

.tier-edit-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.jersey-recap-bar {
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.jersey-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.participants-toolbar {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.participants-toolbar .input {
  flex: 1;
  min-width: 240px;
}

.table-wrap {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  min-width: 800px;
  font-size: 0.86rem;
}

.data-table th,
.data-table td {
  padding: 12px 16px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
  vertical-align: top;
}

.data-table th {
  font-size: 0.75rem;
  color: var(--text-muted);
  background: var(--bg-muted);
}

.waitlist-admin-card {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.waitlist-admin-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

@media (max-width: 1020px) {
  .kpi-grid,
  .tier-edit-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .orc-body-grid,
  .proof-modal-grid,
  .admin-charts-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 600px) {
  .kpi-grid,
  .tier-edit-grid,
  .cat-schedule-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .admin-page {
    padding: 16px 16px 96px;
    gap: 16px;
  }

  .admin-head,
  .sales-control-card,
  .analytics-header-bar,
  .chart-card,
  .order-review-card,
  .quota-config-card,
  .tier-edit-card,
  .sim-control-card,
  .waitlist-admin-card {
    padding: 16px;
  }

  .admin-head-actions,
  .excel-actions-row,
  .sales-control-btns,
  .orc-actions,
  .proof-modal-actions,
  .tier-editor-btns,
  .admin-tabs {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
  }

  .admin-tabs .btn {
    width: 100%;
  }

  .inline-clock {
    width: 100%;
    margin-right: 0;
  }

  .tier-controls {
    width: 100%;
    flex-wrap: wrap;
  }

  .wave-bar-top,
  .status-legend-row,
  .proof-amount-pill,
  .proof-dl > div {
    flex-wrap: wrap;
    gap: 4px 8px;
  }

  .proof-dl dd {
    text-align: left;
  }

  .admin-head-actions .btn,
  .excel-actions-row .btn,
  .participants-toolbar .btn,
  .sales-control-btns .btn,
  .orc-actions .btn,
  .proof-modal-actions .btn,
  .tier-editor-btns .btn {
    width: 100%;
  }

  .order-search-input,
  .participants-toolbar .input,
  .input-inline,
  .input-tag {
    min-width: 0;
    width: 100%;
    max-width: none;
  }

  .admin-topbar-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .proof-modal-backdrop {
    padding: 12px;
  }

  .proof-modal-card {
    padding: 16px;
  }
}

.admin-attach-upload-wrap {
  position: relative;
}

.admin-attach-dropzone {
  position: relative;
  border: 2px dashed rgba(13, 110, 66, 0.35);
  border-radius: 12px;
  background: var(--bg-muted);
  padding: 20px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  cursor: pointer;
}

.admin-attach-dropzone.has-preview {
  cursor: default;
  border-style: solid;
  border-color: #86efac;
  background: #f0fdf4;
}

.admin-attach-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
  opacity: 0;
  pointer-events: none;
}

.attach-pick-btn {
  margin-top: 4px;
}

.attach-preview-thumb {
  max-height: 180px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  object-fit: contain;
}

.attach-preview-meta {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.voucher-admin-hero {
  display: grid;
  gap: 16px;
}

.voucher-admin-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.voucher-admin-head h3 {
  margin: 8px 0 4px;
}

.voucher-kpi-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.vkpi-item {
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--border-color);
  background: var(--bg-soft, #f8fafc);
  display: grid;
  gap: 4px;
}

.vkpi-item small {
  color: var(--text-muted);
  font-weight: 600;
}

.vkpi-item strong {
  font-size: 1.15rem;
}

.voucher-code-pill {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 8px;
  background: #0f172a;
  color: #d9f99d;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-weight: 800;
  letter-spacing: 0.06em;
  font-size: 0.92rem;
}

.voucher-row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.btn-link-inline {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--brand-emerald, #047857);
  font-weight: 700;
  text-decoration: underline;
  cursor: pointer;
}

.daily-recap-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.daily-recap-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.daily-recap-head h3 {
  margin: 8px 0 4px;
}

.daily-filter-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.date-filter-input {
  width: auto;
  min-width: 155px;
}

.daily-paid-amount {
  color: #0d6e42;
}

.daily-recap-table tfoot td {
  background: var(--bg-muted);
  border-top: 2px solid var(--border-color);
  border-bottom: none;
}

.order-search-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  flex: 1;
  gap: 8px;
}
</style>
