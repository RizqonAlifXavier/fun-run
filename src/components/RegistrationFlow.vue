<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Lock,
  Mail,
  Minus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Upload,
  UserCheck,
  Users,
  X,
} from '@lucide/vue'
import QrisCode from '@/components/QrisCode.vue'
import VerifiedQrisCard from '@/components/VerifiedQrisCard.vue'
import WhatsAppBadge from '@/components/WhatsAppBadge.vue'
import XmasPropSvg from '@/components/christmas/XmasPropSvg.vue'
import XmasSectionGarnish from '@/components/christmas/XmasSectionGarnish.vue'
import {
  ADULT_JERSEY_CHART,
  DEFAULT_EVENT_INFO,
  KIDS_JERSEY_CHART,
  NATAL_NEW_YEAR_PROMO,
} from '@/data/defaultConfig'
import { buildETicketEmailHtml } from '@/services/emailTicketService'
import { MAX_TICKETS_PER_ORDER, useFunrunStore } from '@/stores/funrunStore'
import type {
  BloodType,
  BuyerContact,
  Gender,
  JerseySize,
  ParticipantBio,
  RaceCategoryId,
  RegistrationOrder,
} from '@/types/funrun'
import {
  downloadAllETicketsPng,
  downloadIndividualETicketPng,
} from '@/utils/eticketDownload'
import { compressProofImageToBase64 } from '@/utils/imageProofCompressor'
import {
  formatCountdown,
  formatDateTimeID,
  formatIDR,
  formatTierEndID,
  formatWaveShortPeriod,
  getCategoryPrice,
  getNormalPrice,
  getPublicWaveQuotaDisplay,
  isAdditionalTierVisible,
  isOfficialEb1VoucherCode,
  isWaveQuotaExhausted,
  normalizeEb1VoucherCode,
  resolveEffectiveCategoryOffer,
  shouldHidePublicWaveSlots,
  shouldShowCrossedNormalPrice,
  type EffectiveCategoryOffer,
} from '@/utils/pricing'
import {
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeText,
  toE164IndonesianPhone,
} from '@/utils/security'

const store = useFunrunStore()
const isChristmasSeason = store.isChristmasSeason

// Streamlined 2-step flow:
// Step 1: Pilih Tiket (max 4) + Data Pemesan & Peserta -> klik "Lanjut ke Pembayaran" langsung kunci kuota 10 menit
// Step 2: Pembayaran (1 metode tunggal QRIS Statis JTOWN + 1x upload bukti) -> Waiting Verification -> E-Ticket PAID
const step = ref<1 | 2>(1)
const showSizeChart = ref(false)
const waiverAccepted = ref(false)
const qrisIntegrityOk = ref(false)
const qrisCardRef = ref<InstanceType<typeof VerifiedQrisCard> | null>(null)

// Multi-category ticket counters in 1 booking (Dewasa Fun Run 5K + Anak Kids Dash 1K)
const ticketCounts = reactive<Record<RaceCategoryId, number>>({
  funrun: store.preselectedCategoryId.value === 'funrun' ? 1 : 0,
  kiddash: store.preselectedCategoryId.value === 'kiddash' ? 1 : 0,
})

// Primary Booker / Buyer Contact (receives invoice & all E-Tickets via email)
const buyerContact = reactive<BuyerContact>({
  fullName: '',
  email: '',
  phone: '',
})
const firstTicketSameAsBuyer = ref(store.preselectedCategoryId.value !== 'kiddash')
const firstBibEditedByUser = ref(false)
const syncEmergencyFromFirst = ref(false)

function defaultJerseyFor(catId: RaceCategoryId): JerseySize {
  return catId === 'kiddash' ? 'Kids M' : 'M'
}

function createBlankParticipant(idx: number, catId: RaceCategoryId): ParticipantBio {
  const catObj = store.categories.value.find((c) => c.id === catId)
  return {
    id: `p-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    categoryId: catId,
    categoryName:
      catObj?.name ?? (catId === 'kiddash' ? 'Kids Dash (Anak-anak)' : 'Fun Run (Dewasa)'),
    fullName: '',
    bibName: '',
    email: '',
    phone: '',
    gender: 'Laki-laki',
    birthDate: catId === 'kiddash' ? '2018-06-15' : '1996-01-15',
    bloodType: 'O',
    jerseySize: defaultJerseyFor(catId),
    emergencyName: '',
    emergencyPhone: '',
  }
}

const participants = ref<ParticipantBio[]>([])

function syncParticipantsWithCounts(): void {
  const existingByCat: Record<RaceCategoryId, ParticipantBio[]> = {
    funrun: participants.value.filter((p) => (p.categoryId ?? 'funrun') === 'funrun'),
    kiddash: participants.value.filter((p) => p.categoryId === 'kiddash'),
  }

  const nextList: ParticipantBio[] = []
  for (const catId of ['funrun', 'kiddash'] as const) {
    const desired = ticketCounts[catId]
    const pool = existingByCat[catId]
    for (let i = 0; i < desired; i++) {
      const existing = pool[i]
      if (existing) {
        nextList.push(existing)
      } else {
        nextList.push(createBlankParticipant(nextList.length, catId))
      }
    }
  }
  participants.value = nextList

  if (firstTicketSameAsBuyer.value && participants.value[0]) {
    applyBuyerToFirstParticipant()
  }
  if (nextList.length <= 1) {
    syncEmergencyFromFirst.value = false
  } else if (syncEmergencyFromFirst.value) {
    applyFirstEmergencyToOthers()
  }
}

syncParticipantsWithCounts()

watch(
  () => [ticketCounts.funrun, ticketCounts.kiddash],
  () => {
    syncParticipantsWithCounts()
  },
)

watch(
  () => store.preselectedCategoryId.value,
  (val) => {
    if (step.value === 1 && totalTickets.value <= 1) {
      ticketCounts.funrun = val === 'funrun' ? 1 : 0
      ticketCounts.kiddash = val === 'kiddash' ? 1 : 0
    }
  },
)

watch(
  () => store.registrationResetTick.value,
  () => {
    if (step.value === 2 && createdOrder.value?.payment.status !== 'PENDING_PROOF') {
      startNewOrder(store.preselectedCategoryId.value)
    } else if (step.value === 1) {
      startNewOrder(store.preselectedCategoryId.value)
    }
  },
)

function applyBuyerToFirstParticipant(): void {
  const first = participants.value[0]
  if (!first || !firstTicketSameAsBuyer.value) return
  if (buyerContact.fullName.trim()) {
    first.fullName = buyerContact.fullName
    if (!firstBibEditedByUser.value || !first.bibName.trim()) {
      first.bibName = sanitizeBibName(buyerContact.fullName)
    }
  }
  first.email = buyerContact.email
  first.phone = buyerContact.phone
}

watch(firstTicketSameAsBuyer, (val) => {
  if (val) {
    firstBibEditedByUser.value = false
    applyBuyerToFirstParticipant()
  }
})

watch(
  () => [
    buyerContact.fullName,
    buyerContact.email,
    buyerContact.phone,
    firstTicketSameAsBuyer.value,
  ],
  () => {
    if (firstTicketSameAsBuyer.value) {
      applyBuyerToFirstParticipant()
    }
  },
)

function copyBuyerAsEmergency(p: ParticipantBio): void {
  p.emergencyName = buyerContact.fullName
  p.emergencyPhone = buyerContact.phone
}

function copyFirstTicketEmergency(p: ParticipantBio): void {
  const first = participants.value[0]
  if (!first) return
  p.emergencyName = first.emergencyName
  p.emergencyPhone = first.emergencyPhone
}

function applyFirstEmergencyToOthers(): void {
  const first = participants.value[0]
  if (!first || !syncEmergencyFromFirst.value || participants.value.length <= 1) return
  for (let i = 1; i < participants.value.length; i += 1) {
    const target = participants.value[i]
    if (!target) continue
    target.emergencyName = first.emergencyName
    target.emergencyPhone = first.emergencyPhone
  }
}

watch(
  () => [
    syncEmergencyFromFirst.value,
    participants.value[0]?.emergencyName ?? '',
    participants.value[0]?.emergencyPhone ?? '',
    participants.value.length,
  ],
  () => {
    if (syncEmergencyFromFirst.value) {
      applyFirstEmergencyToOthers()
    }
  },
)

const fieldErrors = reactive<Record<string, string>>({})
const checkoutIdempotencyKey = ref(store.getOrCreateCheckoutIdempotencyKey())
const isLockingSeats = ref(false)
const isCancellingHold = ref(false)
const isCheckingStatus = ref(false)
const submitError = ref('')
const guardAlert = ref('')
const syncFeedback = ref('')
const activeOrderId = ref<string | null>(null)
const lookedUpFallbackOrder = ref<RegistrationOrder | null>(null)
const createdOrder = computed<RegistrationOrder | null>(() => {
  if (activeOrderId.value) {
    return store.getOrderById(activeOrderId.value) ?? lookedUpFallbackOrder.value
  }
  return lookedUpFallbackOrder.value
})

watch(
  () => createdOrder.value?.orderId ?? '',
  (nextOrderId, prevOrderId) => {
    if (nextOrderId !== prevOrderId) {
      clearProofSelection()
    }
  },
)

// Copy feedback states
const copiedAmount = ref(false)

// Proof upload state (Step 2 — 1x pengiriman saja per order)
const proofFileInputRef = ref<HTMLInputElement | null>(null)
const proofBase64 = ref('')
const proofPreviewUrl = ref('')
const proofFileSizeKb = ref(0)
const proofSenderName = ref('')
const proofNote = ref('')
const proofError = ref('')
const isCompressingProof = ref(false)
const submittedProofOrderIds = reactive(new Set<string>())
const isProofLockedForOrder = computed(() => {
  const ord = createdOrder.value
  if (!ord) return false
  const isUploadableStatus =
    ord.payment.status === 'PENDING_PROOF' || ord.payment.status === 'EXPIRED'
  return (
    !isUploadableStatus ||
    Boolean(ord.payment.hasProofImage) ||
    Boolean(ord.payment.proofUploadedAt) ||
    submittedProofOrderIds.has(ord.orderId)
  )
})
const giveawayCodeInput = ref('')
const giveawayError = ref('')

// E-Ticket Email Preview & Resend Controls (Step 2 PAID)
const showEmailPreview = ref(false)
const resendNotice = ref('')
const isResendingEmail = ref(false)

// 1-Box Order Lookup
const orderLookupQuery = ref('')
const orderLookupError = ref('')
const isLookingUpOrder = ref(false)
const lookupMatches = ref<RegistrationOrder[]>([])

const activeTier = computed(() => store.pricingState.value.activeTier)
const upcomingTier = computed(() => store.pricingState.value.nextTier ?? activeTier.value)
const displayTier = computed(() =>
  store.effectiveSalesStatus.value === 'COMING_SOON' ? upcomingTier.value : activeTier.value,
)
const visibleTiersForStep1 = computed(() =>
  store.tiers.value.filter((t) =>
    isAdditionalTierVisible(t, store.effectiveNowMs.value, store.salesMode.value),
  ),
)
const saleCountdownText = computed(() => formatCountdown(store.pricingState.value.msUntilChange))
const hasSaleCountdown = computed(() => store.pricingState.value.msUntilChange > 0)
const totalTickets = computed(() => ticketCounts.funrun + ticketCounts.kiddash)

function categoryDisplayQuota(catId: RaceCategoryId) {
  return getPublicWaveQuotaDisplay(
    catId === 'funrun' ? activeTier.value : undefined,
    store.getAvailableQuota(catId),
    store.getReservedPendingCount(catId),
    store.getCategoryQuotaCap(catId),
  )
}

const subtotal = computed(() => {
  const frPrice = funrunOffer.value.unitPrice * ticketCounts.funrun
  const kdPrice = kiddashOffer.value.unitPrice * ticketCounts.kiddash
  return frPrice + kdPrice
})

const funrunOffer = computed<EffectiveCategoryOffer>(() => {
  const cat = store.categories.value.find((c) => c.id === 'funrun')
  return resolveEffectiveCategoryOffer({
    categoryId: 'funrun',
    qtyNeeded: Math.max(1, ticketCounts.funrun),
    activeTier: displayTier.value,
    natalPromo: store.natalPromo.value,
    salesMode: store.salesMode.value,
    categorySalesMode: cat?.salesMode,
    categoryStatus: store.getCategorySalesStatus('funrun'),
    nowMs: store.effectiveNowMs.value,
  })
})

const kiddashOffer = computed<EffectiveCategoryOffer>(() => {
  const cat = store.categories.value.find((c) => c.id === 'kiddash')
  return resolveEffectiveCategoryOffer({
    categoryId: 'kiddash',
    qtyNeeded: Math.max(1, ticketCounts.kiddash),
    activeTier: displayTier.value,
    natalPromo: store.natalPromo.value,
    salesMode: store.salesMode.value,
    categorySalesMode: cat?.salesMode,
    categoryStatus: store.getCategorySalesStatus('kiddash'),
    nowMs: store.effectiveNowMs.value,
  })
})

function step1OfferForCategory(catId: RaceCategoryId): EffectiveCategoryOffer {
  return catId === 'kiddash' ? kiddashOffer.value : funrunOffer.value
}

function shouldShowStep1CrossedPrice(catId: RaceCategoryId): boolean {
  const offer = step1OfferForCategory(catId)
  if (catId === 'kiddash') {
    return offer.isPromoActive && offer.unitPrice < offer.fallbackPrice
  }
  return shouldShowCrossedNormalPrice(store.tiers.value, displayTier.value, catId) || offer.isPromoActive
}

function getStep1NormalComparePrice(catId: RaceCategoryId): number {
  const offer = step1OfferForCategory(catId)
  if (catId === 'kiddash') return offer.fallbackPrice
  return getNormalPrice(store.tiers.value, catId)
}

const step1ExpectedTierId = computed(() => {
  if (ticketCounts.funrun > 0) return funrunOffer.value.effectiveTierId
  if (kiddashOffer.value.isPromoActive) return kiddashOffer.value.effectiveTierId
  return activeTier.value.id
})

const step1SummaryWaveTag = computed(() => {
  const frUsesPromo = ticketCounts.funrun > 0 && funrunOffer.value.isPromoActive
  const kdUsesPromo = ticketCounts.kiddash > 0 && kiddashOffer.value.isPromoActive
  if (frUsesPromo && (ticketCounts.kiddash === 0 || kdUsesPromo)) return funrunOffer.value.effectiveTierTag
  if (kdUsesPromo && ticketCounts.funrun === 0) return kiddashOffer.value.effectiveTierTag
  if (frUsesPromo || kdUsesPromo) return `${activeTier.value.tag} + PROMO`
  return activeTier.value.tag
})

const bookingCategorySummary = computed(() => {
  const parts: string[] = []
  if (ticketCounts.funrun > 0) parts.push(`${ticketCounts.funrun}x Umum 5K`)
  if (ticketCounts.kiddash > 0) parts.push(`${ticketCounts.kiddash}x Kids Dash 1K`)
  return parts.join(' + ') || 'Belum ada tiket dipilih'
})

const paymentRemainingMs = computed(() => {
  if (!createdOrder.value || createdOrder.value.payment.status !== 'PENDING_PROOF') return 0
  const expiresMs = new Date(createdOrder.value.payment.expiresAt).getTime()
  return Math.max(0, expiresMs - store.nowMs.value)
})

const waitingVerificationTiming = computed(() => {
  const uploadedIso = createdOrder.value?.payment.proofUploadedAt
  if (!uploadedIso) return null
  const uploadedMs = Date.parse(uploadedIso)
  if (!Number.isFinite(uploadedMs)) return null
  const targetMs = uploadedMs + 86_400_000
  return {
    uploadedWib: `${formatDateTimeID(uploadedMs)} WIB`,
    deadlineWib: `${formatDateTimeID(targetMs)} WIB`,
    isOver24h: store.nowMs.value >= targetMs,
  }
})

const canCancelCurrentHold = computed(() => {
  const ord = createdOrder.value
  if (!ord || ord.payment.status !== 'PENDING_PROOF') return false
  return store.canCancelHold(ord.orderId)
})

let expiryRetryHandle: number | null = null
let hasTriggeredExpirySync = false
watch(paymentRemainingMs, (ms) => {
  const ord = createdOrder.value
  if (ord && ord.payment.status === 'PENDING_PROOF' && ms === 0 && !hasTriggeredExpirySync) {
    hasTriggeredExpirySync = true
    void refreshActiveOrderFromServer(true).then(() => {
      // Handle small client clock drift ahead of server clock by retrying once after 2.5s
      if (createdOrder.value?.payment.status === 'PENDING_PROOF') {
        expiryRetryHandle = window.setTimeout(() => {
          void refreshActiveOrderFromServer(true)
        }, 2500)
      }
    })
  }
  if (ms > 0) {
    hasTriggeredExpirySync = false
  }
})

let publicPollHandle: number | null = null
let orderPollHandle: number | null = null

async function refreshActiveOrderFromServer(silent = false): Promise<void> {
  const ord = createdOrder.value
  if (!ord) return
  if (!silent) {
    isCheckingStatus.value = true
    syncFeedback.value = ''
  }
  try {
    const matches = await store.lookupOrdersFromServer(ord.bookingCode)
    if (store.lastLookupError.value) {
      if (!silent) syncFeedback.value = store.lastLookupError.value
      return
    }
    const fresh = matches.find((o) => o.orderId && o.orderId === ord.orderId) ?? matches[0]
    if (fresh) {
      activeOrderId.value = fresh.orderId || null
      lookedUpFallbackOrder.value = fresh
      if (fresh.orderId) store.saveActiveOrder(fresh)
      if (fresh.payment.status === 'EXPIRED' || fresh.payment.status === 'CANCELLED') {
        checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
      }
      if (fresh.payment.status === 'PAID') {
        syncFeedback.value = ''
      } else if (!silent) {
        syncFeedback.value =
          fresh.payment.status === 'WAITING_VERIFICATION'
            ? 'Status: Menunggu verifikasi panitia. Kuota tiket Anda tetap aman terkunci.'
            : fresh.payment.status === 'EXPIRED'
              ? 'Batas waktu 10 menit telah berakhir dan slot dilepas kembali.'
              : fresh.payment.status === 'CANCELLED'
                ? 'Kunci slot dibatalkan.'
                : fresh.payment.status === 'REJECTED'
                  ? 'Bukti pembayaran ditolak oleh panitia.'
                  : 'Menunggu unggah bukti pembayaran.'
      }
    }
  } finally {
    if (!silent) isCheckingStatus.value = false
  }
}

onMounted(async () => {
  await store.refreshPublicState()

  // Auto-resume active order saved in this browser tab so page reload is seamless
  const savedOrder = store.getActiveSessionOrder()
  if (savedOrder) {
    const matches = await store.lookupOrdersFromServer(savedOrder.bookingCode)
    const serverOrder = matches.find(
      (o) =>
        (savedOrder.orderId && o.orderId === savedOrder.orderId) ||
        o.bookingCode === savedOrder.bookingCode,
    )

    if (serverOrder) {
      const status = serverOrder.payment.status
      const isUnexpiredPending =
        status === 'PENDING_PROOF' &&
        new Date(serverOrder.payment.expiresAt).getTime() > store.nowMs.value

      if (
        status === 'PAID' ||
        status === 'WAITING_VERIFICATION' ||
        status === 'REJECTED' ||
        isUnexpiredPending
      ) {
        activeOrderId.value = serverOrder.orderId || null
        lookedUpFallbackOrder.value = serverOrder
        if (serverOrder.orderId) store.saveActiveOrder(serverOrder)
        if (status === 'REJECTED') {
          checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
        }
        step.value = 2
        if (isUnexpiredPending) {
          guardAlert.value = `Kunci kuota pesanan aktif (${serverOrder.bookingCode}) dipulihkan otomatis. Selesaikan pembayaran sebelum timer habis.`
        }
      } else if (status === 'EXPIRED' || status === 'CANCELLED') {
        store.saveActiveOrder(null)
        checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
      }
    } else if (!store.lastLookupError.value) {
      // Order no longer exists on the active backend (e.g., cleared/expired/server reset): wipe ghost state
      store.saveActiveOrder(null)
      checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
    } else {
      // Offline fallback only for a genuinely active unexpired 10-minute hold
      const isUnexpiredPending =
        savedOrder.payment.status === 'PENDING_PROOF' &&
        new Date(savedOrder.payment.expiresAt).getTime() > store.nowMs.value
      if (isUnexpiredPending) {
        activeOrderId.value = savedOrder.orderId || null
        lookedUpFallbackOrder.value = savedOrder
        step.value = 2
        guardAlert.value = `Kunci kuota pesanan aktif (${savedOrder.bookingCode}) dipulihkan sementara. Periksa koneksi Anda.`
      } else {
        store.saveActiveOrder(null)
        checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
      }
    }
  }

  // Keep live quota updated during Ticket War while tab is active on Step 1
  publicPollHandle = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return
    if (step.value === 1 && store.isSalesOpen.value) {
      void store.refreshPublicState()
    }
  }, 12000)

  // Auto-poll server every 20s while waiting for Admin approval (pauses when tab hidden)
  orderPollHandle = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return
    if (step.value === 2 && createdOrder.value?.payment.status === 'WAITING_VERIFICATION') {
      void refreshActiveOrderFromServer(true)
    }
  }, 20000)

  document.addEventListener('visibilitychange', handleTabVisibilitySync)
})

function handleTabVisibilitySync(): void {
  if (document.visibilityState !== 'visible') return
  if (step.value === 1 && store.isSalesOpen.value) {
    void store.refreshPublicState()
  } else if (step.value === 2 && createdOrder.value?.payment.status === 'WAITING_VERIFICATION') {
    void refreshActiveOrderFromServer(true)
  }
}

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleTabVisibilitySync)
  if (publicPollHandle !== null) {
    window.clearInterval(publicPollHandle)
    publicPollHandle = null
  }
  if (orderPollHandle !== null) {
    window.clearInterval(orderPollHandle)
    orderPollHandle = null
  }
  if (expiryRetryHandle !== null) {
    window.clearTimeout(expiryRetryHandle)
    expiryRetryHandle = null
  }
})

function jerseyOptionsFor(catId: RaceCategoryId | undefined): Array<{ size: JerseySize; label: string }> {
  if (catId === 'kiddash') {
    return KIDS_JERSEY_CHART.map((j) => ({
      size: j.size,
      label: `${j.shortLabel} (${j.ageRange.replace(' tahun', ' thn')})`,
    }))
  }
  return ADULT_JERSEY_CHART.map((j) => ({
    size: j.size,
    label: j.shortLabel,
  }))
}

function adjustCategoryCount(catId: RaceCategoryId, delta: number): void {
  if (delta > 0 && store.getCategorySalesStatus(catId) !== 'OPEN') return
  const nextVal = Math.max(0, ticketCounts[catId] + delta)
  const otherCat: RaceCategoryId = catId === 'funrun' ? 'kiddash' : 'funrun'
  if (nextVal + ticketCounts[otherCat] > MAX_TICKETS_PER_ORDER) return
  const maxAvail = store.getAvailableQuota(catId)
  if (delta > 0 && nextVal > maxAvail) return
  ticketCounts[catId] = nextVal
  submitError.value = ''
}

function hasTypedBiodataForCategory(catId: RaceCategoryId): boolean {
  return participants.value.some(
    (p) =>
      (p.categoryId ?? 'funrun') === catId &&
      (p.fullName.trim().length > 0 ||
        p.emergencyName.trim().length > 0 ||
        p.emergencyPhone.trim().length > 0),
  )
}

watch(
  () => [
    store.getCategorySalesStatus('funrun'),
    store.getCategorySalesStatus('kiddash'),
  ],
  ([frStatus, kdStatus], prev) => {
    if (frStatus !== 'OPEN' && ticketCounts.funrun > 0 && !hasTypedBiodataForCategory('funrun')) {
      ticketCounts.funrun = 0
    }
    if (kdStatus !== 'OPEN' && ticketCounts.kiddash > 0 && !hasTypedBiodataForCategory('kiddash')) {
      ticketCounts.kiddash = 0
    }

    // When a category transitions into OPEN (e.g. 21:00 launch or 00:00 Early Bird II rollover),
    // immediately sync live quotas and auto-select 1 ticket if the buyer hasn't chosen any yet.
    const frOpened = Boolean(prev && prev[0] !== 'OPEN' && frStatus === 'OPEN')
    const kdOpened = Boolean(prev && prev[1] !== 'OPEN' && kdStatus === 'OPEN')
    if (
      (frOpened || kdOpened) &&
      step.value === 1 &&
      !createdOrder.value
    ) {
      void store.refreshPublicState()
      if (ticketCounts.funrun === 0 && ticketCounts.kiddash === 0) {
        const preferKd = store.preselectedCategoryId.value === 'kiddash'
        if ((preferKd || kdOpened) && kdStatus === 'OPEN' && store.getAvailableQuota('kiddash') > 0 && !(frOpened && !preferKd)) {
          ticketCounts.kiddash = 1
        } else if (frStatus === 'OPEN' && store.getAvailableQuota('funrun') > 0) {
          ticketCounts.funrun = 1
        } else if (kdStatus === 'OPEN' && store.getAvailableQuota('kiddash') > 0) {
          ticketCounts.kiddash = 1
        }
      }
    }
  },
  { immediate: true },
)

function syncBibNameSuggestion(p: ParticipantBio): void {
  if (!p.bibName.trim() && p.fullName.trim()) {
    p.bibName = sanitizeBibName(p.fullName)
  }
}

function clearErrors(): void {
  for (const key of Object.keys(fieldErrors)) {
    delete fieldErrors[key]
  }
}

function validateBookingAndParticipants(): boolean {
  clearErrors()

  if (totalTickets.value < 1) {
    fieldErrors.tickets = 'Pilih minimal 1 tiket (Umum 5K atau Kids Dash 1K).'
  } else if (totalTickets.value > MAX_TICKETS_PER_ORDER) {
    fieldErrors.tickets = `Maksimal pembelian adalah ${MAX_TICKETS_PER_ORDER} tiket per pemesanan.`
  } else if (ticketCounts.funrun > 0 && store.getCategorySalesStatus('funrun') !== 'OPEN') {
    fieldErrors.tickets =
      store.getCategorySalesStatus('funrun') === 'COMING_SOON'
        ? 'Umum 5K sedang jeda pergantian gelombang menuju 00.00 WIB — biodata Anda tetap aman, silakan lanjutkan sesaat lagi.'
        : 'Penjualan Umum 5K gelombang ini sudah ditutup / Sold Out. Kurangi tiket Umum 5K untuk melanjutkan.'
  } else if (ticketCounts.kiddash > 0 && store.getCategorySalesStatus('kiddash') !== 'OPEN') {
    fieldErrors.tickets = 'Penjualan Kids Dash 1K saat ini belum dibuka atau sudah ditutup.'
  }

  buyerContact.fullName = sanitizeText(buyerContact.fullName, 80)
  if (buyerContact.fullName.length < 3) {
    fieldErrors.buyer_fullName = 'Nama lengkap pemesan minimal 3 karakter.'
  }
  if (!isValidEmail(buyerContact.email)) {
    fieldErrors.buyer_email = 'Masukkan email aktif untuk pengiriman E-Ticket resmi.'
  }
  if (!isValidIndonesianPhone(buyerContact.phone)) {
    fieldErrors.buyer_phone = 'Nomor WhatsApp pemesan tidak valid (contoh: 0812xxxxxxxx).'
  }

  if (firstTicketSameAsBuyer.value) {
    applyBuyerToFirstParticipant()
  }

  participants.value.forEach((p, idx) => {
    const prefix = `p${idx}_`
    p.fullName = sanitizeText(p.fullName, 80)
    p.bibName = p.bibName ? sanitizeBibName(p.bibName) : sanitizeBibName(p.fullName)
    p.email = sanitizeText(p.email, 120).toLowerCase()
    p.phone = sanitizeText(p.phone, 20)
    p.emergencyName = sanitizeText(p.emergencyName, 80)

    if (p.fullName.length < 3) {
      fieldErrors[`${prefix}fullName`] = `Nama lengkap pemegang Tiket #${idx + 1} wajib diisi.`
    }
    if (!p.bibName) {
      fieldErrors[`${prefix}bibName`] = 'Nama di BIB wajib diisi (maks 14 karakter).'
    }
    if (p.email.trim() && !isValidEmail(p.email)) {
      fieldErrors[`${prefix}email`] = 'Format email peserta tidak valid.'
    }
    if (p.phone.trim() && !isValidIndonesianPhone(p.phone)) {
      fieldErrors[`${prefix}phone`] =
        'Nomor HP / WhatsApp peserta tidak valid (contoh: 0812xxxxxxxx).'
    }

    if (!p.birthDate) {
      fieldErrors[`${prefix}birthDate`] = 'Tanggal lahir wajib diisi.'
    }
    if (p.emergencyName.length < 2) {
      fieldErrors[`${prefix}emergencyName`] =
        p.categoryId === 'kiddash'
          ? 'Nama Orang Tua / Wali pendamping wajib diisi.'
          : 'Nama kontak darurat wajib diisi.'
    }
    if (!isValidIndonesianPhone(p.emergencyPhone)) {
      fieldErrors[`${prefix}emergencyPhone`] = 'Nomor HP darurat / wali tidak valid.'
    }
  })

  if (!waiverAccepted.value) {
    fieldErrors.waiver = 'Setujui pernyataan kesehatan & ketentuan acara untuk seluruh peserta.'
  }

  return Object.keys(fieldErrors).length === 0
}

/**
 * Primary Step 1 CTA: Validates form and IMMEDIATELY locks seats on the server for 10 minutes.
 * Never clears form state if a Ticket War race condition (409) occurs.
 */
async function submitAndLockSeats(): Promise<void> {
  if (isLockingSeats.value) return
  submitError.value = ''
  guardAlert.value = ''

  if (!validateBookingAndParticipants()) {
    const firstErrEl = document.querySelector('.has-error, .field-error')
    if (firstErrEl instanceof HTMLElement) {
      firstErrEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    return
  }

  isLockingSeats.value = true
  try {
    const result = await store.checkoutAndLockSeats({
      buyer: { ...buyerContact },
      participants: participants.value,
      waiverAccepted: waiverAccepted.value,
      preferredMethod: 'qris_statis',
      idempotencyKey: checkoutIdempotencyKey.value,
      expectedTierId: step1ExpectedTierId.value,
      expectedTotalAmount: subtotal.value,
    })

    activeOrderId.value = result.order.orderId
    lookedUpFallbackOrder.value = result.order
    syncFeedback.value = ''
    clearProofSelection()

    if (result.order.payment.status !== 'PENDING_PROOF') {
      checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
    }

    if (result.guardMessage) {
      guardAlert.value = result.guardMessage
    }

    step.value = 2
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } catch (err) {
    submitError.value =
      err instanceof Error ? err.message : 'Gagal mengunci kuota tiket. Silakan coba lagi.'
  } finally {
    isLockingSeats.value = false
  }
}

function clearProofSelection(): void {
  proofBase64.value = ''
  proofPreviewUrl.value = ''
  proofFileSizeKb.value = 0
  proofError.value = ''
  giveawayError.value = ''
  if (proofFileInputRef.value) {
    proofFileInputRef.value.value = ''
  }
}

async function processProofFile(file: File): Promise<void> {
  proofError.value = ''
  isCompressingProof.value = true
  try {
    const compressed = await compressProofImageToBase64(file)
    proofBase64.value = compressed.base64
    proofPreviewUrl.value = compressed.previewUrl
    proofFileSizeKb.value = Math.max(1, Math.round(compressed.sizeBytes / 1024))
  } catch (err) {
    clearProofSelection()
    proofError.value =
      err instanceof Error ? err.message : 'Gagal memproses gambar bukti pembayaran.'
  } finally {
    isCompressingProof.value = false
  }
}

async function onProofFileSelected(ev: Event): Promise<void> {
  if (isProofLockedForOrder.value) return
  const input = ev.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (!file) return
  try {
    await processProofFile(file)
  } finally {
    if (input) input.value = ''
  }
}

async function onProofDrop(ev: DragEvent): Promise<void> {
  if (isProofLockedForOrder.value || isCompressingProof.value || store.isUploadingProof.value) {
    return
  }
  const file = ev.dataTransfer?.files?.[0]
  if (file) await processProofFile(file)
}

async function submitProofUpload(): Promise<void> {
  const ord = createdOrder.value
  if (!ord || store.isUploadingProof.value || isProofLockedForOrder.value) return
  if (ord.payment.status === 'PENDING_PROOF') {
    const qrisVerifiedNow = qrisCardRef.value
      ? await qrisCardRef.value.verifyNow()
      : qrisIntegrityOk.value
    if (!qrisIntegrityOk.value || !qrisVerifiedNow) {
      proofError.value =
        'Verifikasi keamanan QRIS JTOWN belum lolos atau terdeteksi modifikasi DOM/canvas. Muat ulang halaman sebelum mengirim bukti.'
      return
    }
  }
  if (!proofBase64.value) {
    proofError.value = 'Pilih foto atau screenshot bukti pembayaran QRIS terlebih dahulu.'
    return
  }
  const cleanSender = sanitizeText(proofSenderName.value, 80)
  if (cleanSender.length < 2) {
    proofError.value =
      'Nama pengirim / pemilik akun e-wallet atau m-banking wajib diisi (min. 2 karakter) untuk verifikasi panitia.'
    return
  }

  proofError.value = ''
  submittedProofOrderIds.add(ord.orderId)
  const res = await store.uploadOrderPaymentProof({
    orderId: ord.orderId,
    bookingCode: ord.bookingCode,
    paymentMethod: 'qris_statis',
    paymentUniqueId: ord.paymentUniqueId ?? ord.payment.paymentUniqueId,
    fileBase64: proofBase64.value,
    senderName: cleanSender,
    note: proofNote.value.trim(),
  })

  if (!res.ok) {
    if (!res.message.toLowerCase().includes('sudah diterima')) {
      submittedProofOrderIds.delete(ord.orderId)
    }
    proofError.value = res.message
    // If the proof actually succeeded on the server right before a network timeout/409,
    // sync the latest order state so the buyer immediately sees WAITING_VERIFICATION.
    await refreshActiveOrderFromServer(true)
    return
  }

  if (res.order) {
    activeOrderId.value = res.order.orderId
    lookedUpFallbackOrder.value = res.order
    guardAlert.value = ''
    syncFeedback.value = res.message
    clearProofSelection()
    proofSenderName.value = ''
    proofNote.value = ''
    checkoutIdempotencyKey.value = store.getOrCreateCheckoutIdempotencyKey()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

async function submitGiveawayClaim(): Promise<void> {
  const ord = createdOrder.value
  if (!ord || store.isUploadingProof.value) return
  const cleanCode = giveawayCodeInput.value.trim().toUpperCase()
  if (!cleanCode) {
    giveawayError.value = 'Masukkan kode voucher atau referal terlebih dahulu.'
    return
  }

  giveawayError.value = ''
  const isVoucherAttempt = isOfficialEb1VoucherCode(cleanCode) || cleanCode.startsWith('EB1')
  const res = isVoucherAttempt
    ? await store.applyEb1VoucherToOrder({
        orderId: ord.orderId,
        bookingCode: ord.bookingCode,
        promoCode: normalizeEb1VoucherCode(cleanCode),
      })
    : await store.claimGiveawayCode({
        orderId: ord.orderId,
        bookingCode: ord.bookingCode,
        promoCode: cleanCode,
        senderName: buyerContact.fullName || ord.buyer.fullName,
      })

  if (!res.ok) {
    giveawayError.value = res.message
    return
  }

  if (res.order) {
    activeOrderId.value = res.order.orderId
    lookedUpFallbackOrder.value = res.order
    giveawayCodeInput.value = ''
    guardAlert.value = ''
    syncFeedback.value = res.message
    clearProofSelection()
    checkoutIdempotencyKey.value = store.getOrCreateCheckoutIdempotencyKey()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

async function handleCancelHold(): Promise<void> {
  const ord = createdOrder.value
  if (!ord || isCancellingHold.value) return
  isCancellingHold.value = true
  proofError.value = ''
  try {
    const res = await store.cancelActiveHold(ord.orderId, ord.bookingCode)
    if (!res.ok) {
      proofError.value = res.message
      return
    }
    activeOrderId.value = null
    lookedUpFallbackOrder.value = null
    lookupMatches.value = []
    guardAlert.value = ''
    syncFeedback.value = ''
    clearProofSelection()
    checkoutIdempotencyKey.value = store.getOrCreateCheckoutIdempotencyKey()
    step.value = 1
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } finally {
    isCancellingHold.value = false
  }
}

async function handleResendEmail(): Promise<void> {
  if (!createdOrder.value || isResendingEmail.value) return
  isResendingEmail.value = true
  resendNotice.value = ''
  try {
    const res = await store.resendOrderETicketEmail(createdOrder.value.orderId)
    resendNotice.value = res.message
  } finally {
    isResendingEmail.value = false
  }
}

function printETickets(): void {
  window.print()
}

function handleDownloadAllETickets(): void {
  if (!createdOrder.value) return
  downloadAllETicketsPng(createdOrder.value)
}

function handleDownloadSingleETicket(participant: ParticipantBio, idx: number): void {
  if (!createdOrder.value) return
  downloadIndividualETicketPng(createdOrder.value, participant, idx)
}

function lookupStatusLabel(status: RegistrationOrder['payment']['status']): string {
  switch (status) {
    case 'PENDING_PROOF':
      return 'Belum Bayar'
    case 'WAITING_VERIFICATION':
      return 'Cek Admin'
    case 'PAID':
      return 'Lunas'
    case 'REJECTED':
      return 'Ditolak'
    case 'EXPIRED':
      return 'Kedaluwarsa'
    case 'CANCELLED':
      return 'Dibatalkan'
  }
}

async function selectLookedUpOrder(found: RegistrationOrder): Promise<void> {
  activeOrderId.value = found.orderId || null
  lookedUpFallbackOrder.value = found
  if (found.orderId) store.saveActiveOrder(found)
  guardAlert.value = ''
  syncFeedback.value = ''
  step.value = 2
}

async function lookupExistingOrder(): Promise<void> {
  if (isLookingUpOrder.value) return
  orderLookupError.value = ''
  const q = orderLookupQuery.value.trim()
  if (q.length < 4) {
    orderLookupError.value = 'Masukkan Kode Booking, email pemesan, atau nomor WhatsApp.'
    return
  }

  isLookingUpOrder.value = true
  try {
    const matches = await store.lookupOrdersFromServer(q)
    if (store.lastLookupError.value) {
      orderLookupError.value = store.lastLookupError.value
      return
    }
    const found = matches[0]
    if (!found) {
      lookupMatches.value = []
      orderLookupError.value =
        'Pemesanan tidak ditemukan. Pastikan Kode Booking, email pemesan, atau nomor WA sesuai.'
      return
    }
    lookupMatches.value = matches
    await selectLookedUpOrder(found)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } finally {
    isLookingUpOrder.value = false
  }
}

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    copiedAmount.value = true
    window.setTimeout(() => {
      copiedAmount.value = false
    }, 1800)
  } catch {
    // clipboard unavailable
  }
}

function returnToStep1ForRetry(): void {
  activeOrderId.value = null
  lookedUpFallbackOrder.value = null
  lookupMatches.value = []
  store.saveActiveOrder(null)
  guardAlert.value = ''
  syncFeedback.value = ''
  proofError.value = ''
  clearProofSelection()
  checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
  step.value = 1
  void store.refreshPublicState()
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function startNewOrder(preferredCategory?: RaceCategoryId): void {
  step.value = 1
  const frOpen =
    store.getCategorySalesStatus('funrun') === 'OPEN' && store.getAvailableQuota('funrun') > 0
  const kdOpen =
    store.getCategorySalesStatus('kiddash') === 'OPEN' && store.getAvailableQuota('kiddash') > 0

  if (preferredCategory === 'kiddash' && kdOpen) {
    ticketCounts.funrun = 0
    ticketCounts.kiddash = 1
    firstTicketSameAsBuyer.value = false
    participants.value = [createBlankParticipant(0, 'kiddash')]
  } else if (frOpen) {
    ticketCounts.funrun = 1
    ticketCounts.kiddash = 0
    firstTicketSameAsBuyer.value = true
    participants.value = [createBlankParticipant(0, 'funrun')]
  } else if (kdOpen) {
    ticketCounts.funrun = 0
    ticketCounts.kiddash = 1
    firstTicketSameAsBuyer.value = false
    participants.value = [createBlankParticipant(0, 'kiddash')]
  } else {
    ticketCounts.funrun = 0
    ticketCounts.kiddash = 0
    firstTicketSameAsBuyer.value = true
    participants.value = []
  }
  buyerContact.fullName = ''
  buyerContact.email = ''
  buyerContact.phone = ''
  waiverAccepted.value = false
  firstBibEditedByUser.value = false
  syncEmergencyFromFirst.value = false
  activeOrderId.value = null
  lookedUpFallbackOrder.value = null
  lookupMatches.value = []
  store.saveActiveOrder(null)
  showEmailPreview.value = false
  resendNotice.value = ''
  guardAlert.value = ''
  syncFeedback.value = ''
  submitError.value = ''
  proofError.value = ''
  giveawayCodeInput.value = ''
  giveawayError.value = ''
  clearProofSelection()
  proofSenderName.value = ''
  proofNote.value = ''
  checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
  clearErrors()
  void store.refreshPublicState()
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function exitToHome(): void {
  if (step.value === 2 && createdOrder.value?.payment.status !== 'PENDING_PROOF') {
    startNewOrder(store.preselectedCategoryId.value)
  }
  store.clearNonPendingSessionOrder()
  store.setBuyerView('home')
}

const bloodOptions: BloodType[] = ['A', 'B', 'AB', 'O', 'Tidak Tahu']
const genderOptions: Gender[] = ['Laki-laki', 'Perempuan']

// Coming Soon Waitlist state
const waitlistForm = reactive({
  name: '',
  email: '',
  phone: '',
  categoryId: store.preselectedCategoryId.value as RaceCategoryId,
})
const waitlistError = ref('')
const waitlistSaved = ref(false)
const isSubmittingWaitlist = ref(false)

async function submitWaitlist(): Promise<void> {
  if (isSubmittingWaitlist.value) return
  isSubmittingWaitlist.value = true
  try {
    waitlistError.value = ''
    await store.addWaitlistEntry({
      name: waitlistForm.name,
      email: waitlistForm.email,
      phone: waitlistForm.phone,
      categoryId: waitlistForm.categoryId,
    })
    waitlistSaved.value = true
    waitlistForm.name = ''
    waitlistForm.email = ''
    waitlistForm.phone = ''
  } catch (err) {
    waitlistError.value =
      err instanceof Error ? err.message : 'Gagal menyimpan pengingat pembukaan tiket.'
  } finally {
    isSubmittingWaitlist.value = false
  }
}
</script>

<template>
  <div :class="{ 'reg-xmas-shell': isChristmasSeason, 'is-xmas': isChristmasSeason }">
    <XmasSectionGarnish v-if="isChristmasSeason" variant="bauble-corners" class="no-print" />
    <div class="container reg-page">
      <!-- FESTIVE HEADER STRIP (DEC 1–31 WIB) -->
      <div v-if="isChristmasSeason" class="reg-xmas-header no-print" aria-hidden="true">
        <XmasSectionGarnish variant="section-divider" />
      </div>

      <!-- ALWAYS ACCESSIBLE: 1-BOX ORDER LOOKUP WHEN VIEWING STEP 1 (EVEN AFTER SALES CLOSE!) -->
      <form
        v-if="step === 1"
        class="card lookup-bar no-print"
        @submit.prevent="lookupExistingOrder"
      >
        <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
        <div class="lookup-copy">
          <strong class="lookup-title-row">
            <XmasPropSvg v-if="isChristmasSeason" name="santa-hat" class="inline-santa-hat" />
            <span>Sudah memesan tiket? Cek Status Bayar &amp; Download E-Ticket</span>
          </strong>
        <span class="field-hint">
          Masukkan Kode Booking (contoh: JTR-XXXXXX), email pemesan, atau No. WA.
        </span>
      </div>
      <div class="lookup-controls">
        <input
          v-model="orderLookupQuery"
          type="search"
          class="input"
          placeholder="Kode Booking, email, atau No. WA"
        />
        <button type="submit" class="btn btn-outline" :disabled="isLookingUpOrder">
          <Search :size="16" />
          <span>{{ isLookingUpOrder ? 'Mencari...' : 'Cek Pesanan' }}</span>
        </button>
      </div>
      <p v-if="orderLookupError" class="field-error lookup-err">{{ orderLookupError }}</p>
    </form>

    <!-- STEP 2 IS ALWAYS ACCESSIBLE (EVEN AFTER SALES CLOSE) FOR ACTIVE HOLDS, VERIFICATION & E-TICKETS -->
    <template v-if="step === 2 && createdOrder">
      <div class="stepper stepper-2 card no-print">
        <div class="step-item done">
          <span class="step-circle"><Check :size="16" /></span>
          <div>
            <strong>Pilih Tiket &amp; Data Peserta</strong>
            <small class="step-sub">Maks {{ MAX_TICKETS_PER_ORDER }} tiket (Dewasa &amp; Anak)</small>
          </div>
        </div>

        <div
          class="step-item active"
          :class="{ done: createdOrder.payment.status === 'PAID' }"
        >
          <span class="step-circle">
            <Check v-if="createdOrder.payment.status === 'PAID'" :size="16" />
            <template v-else>2</template>
          </span>
          <div>
            <strong>Pembayaran &amp; E-Ticket</strong>
            <small class="step-sub">QRIS Statis Resmi JTOWN</small>
          </div>
        </div>
      </div>

      <section class="checkout-section">
        <div v-if="lookupMatches.length > 1" class="lookup-switcher card no-print">
          <div class="lookup-switcher-head">
            <Ticket :size="16" />
            <strong>Ditemukan {{ lookupMatches.length }} Pesanan dengan Kontak Ini</strong>
          </div>
          <p class="field-hint">
            Pilih pesanan yang ingin dilihat status pembayaran, upload bukti, atau E-Ticket-nya:
          </p>
          <div class="chip-row">
            <button
              v-for="ord in lookupMatches"
              :key="ord.orderId"
              type="button"
              class="choice-chip lookup-switcher-chip"
              :class="{ active: ord.orderId === createdOrder.orderId }"
              @click="selectLookedUpOrder(ord)"
            >
              <span class="mono">{{ ord.bookingCode }}</span>
              <span>&middot; {{ ord.categoryName }} ({{ ord.participants.length }} tiket)</span>
              <span class="lookup-status-pill">{{ lookupStatusLabel(ord.payment.status) }}</span>
            </button>
          </div>
        </div>

        <div v-if="guardAlert" class="guard-alert card no-print">
          <div class="guard-alert-head">
            <ShieldCheck :size="18" />
            <strong>Kunci Kuota Pesanan Aktif</strong>
          </div>
          <p>{{ guardAlert }}</p>
        </div>

        <!-- STATE A: PENDING_PROOF (10-MINUTE LOCKED SLOT — QRIS STATIS JTOWN + 1x UPLOAD BUKTI) -->
        <div v-if="createdOrder.payment.status === 'PENDING_PROOF'" class="pending-grid">
          <div class="card checkout-main">
            <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
            <div class="checkout-head">
              <div>
                <span class="badge badge-lime">
                  <Lock :size="14" />
                  Slot Tiket Terkunci
                  <XmasPropSvg v-if="isChristmasSeason" name="santa-hat" class="inline-santa-hat" />
                </span>
                <h2>Selesaikan Pembayaran via QRIS</h2>
                <p class="field-hint">
                  Kode Booking <strong class="mono">{{ createdOrder.bookingCode }}</strong> &middot;
                  {{ createdOrder.participants.length }} tiket ({{ createdOrder.categoryName }} &middot;
                  <strong>{{ createdOrder.tierName }}</strong>)
                </p>
              </div>
              <div class="expiry-box">
                <small>Sisa Waktu Kunci Slot</small>
                <strong class="mono">{{ formatCountdown(paymentRemainingMs) }}</strong>
              </div>
            </div>

            <div class="amount-banner">
              <div>
                <span>
                  Total Bayar Pas ({{ createdOrder.participants.length }} Tiket)
                  <span
                    v-if="createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId"
                    class="unique-code-inline mono"
                  >
                    &middot; ID {{ createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId }}
                  </span>
                </span>
                <small class="amount-email-note">
                  Tanpa biaya admin &middot; Nominal pas sesuai harga tiket &middot; E-Ticket ke
                  {{ createdOrder.buyer.email }}
                </small>
              </div>
              <div class="amount-right-group">
                <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>
                <button
                  type="button"
                  class="btn-copy-light"
                  @click="copyText(String(createdOrder.totalAmount))"
                >
                  <Check v-if="copiedAmount" :size="14" />
                  <Copy v-else :size="14" />
                  <span>{{ copiedAmount ? 'Tersalin' : 'Salin Nominal' }}</span>
                </button>
              </div>
            </div>

            <div class="qris-only-header">
              <QrCode :size="18" />
              <div>
                <strong>1 Metode Pembayaran: QRIS Statis Resmi JTOWN</strong>
                <small>Bisa discan dari seluruh aplikasi m-Banking, GoPay, OVO, DANA &amp; ShopeePay</small>
              </div>
            </div>

            <div class="payment-detail-box">
              <VerifiedQrisCard
                ref="qrisCardRef"
                :amount="createdOrder.totalAmount"
                :payment-unique-id="createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId"
                :image-url="store.paymentInfo.value.qrisImageUrl"
                :expected-sha256="store.paymentInfo.value.qrisSha256"
                @integrity-change="(ok) => (qrisIntegrityOk = ok)"
              />

              <ol class="pay-steps-list">
                <li>
                  Buka aplikasi <strong>m-Banking</strong> (Livin', BCA Mobile, BRImo, BNI, SeaBank)
                  atau <strong>e-Wallet</strong> (GoPay, OVO, DANA, ShopeePay).
                </li>
                <li>
                  Pilih menu <strong>Scan QRIS</strong>, arahkan ke QRIS di atas atau unggah file
                  <strong>QRIS-Resmi-JTOWN.jpg</strong> yang baru disimpan dari tombol di atas.
                </li>
                <li>
                  Pastikan nama merchant tertulis tepat <strong>JTOWN</strong>, masukkan nominal pas
                  <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>, lalu simpan
                  screenshot bukti transaksi berhasil untuk diunggah di sebelah kanan.
                </li>
              </ol>
            </div>

            <div class="order-mini-manifest">
              <div class="manifest-mini-head">
                <strong>Daftar Tiket yang Dikunci ({{ createdOrder.participants.length }})</strong>
                <span class="mono">{{ createdOrder.bookingCode }}</span>
              </div>
              <div class="manifest-mini-items">
                <div v-for="(p, idx) in createdOrder.participants" :key="p.id" class="manifest-mini-row">
                  <span>
                    {{ idx + 1 }}. <strong>{{ p.fullName }}</strong>
                    ({{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K' }} &middot;
                    {{ p.jerseySize }})
                  </span>
                  <span class="mono">{{ formatIDR(p.unitPrice ?? createdOrder.unitPrice) }}</span>
                </div>
              </div>
            </div>

            <div v-if="canCancelCurrentHold" class="sync-status-bar">
              <span class="field-hint">Ingin ubah jumlah tiket atau data peserta?</span>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="isCancellingHold"
                @click="handleCancelHold"
              >
                <ArrowLeft :size="14" />
                <span>
                  {{
                    isCancellingHold
                      ? 'Melepas Kunci Slot...'
                      : 'Ubah Pesanan / Lepas Kunci Slot'
                  }}
                </span>
              </button>
            </div>
          </div>

          <!-- RIGHT COLUMN: 1-TAP UPLOAD BUKTI PEMBAYARAN -->
          <aside class="card upload-proof-card">
            <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
            <span class="badge badge-bank">Langkah Terakhir</span>
            <h3>Kirim Bukti Pembayaran</h3>

            <template v-if="!createdOrder.orderId">
              <p class="field-hint">
                Demi keamanan kuota Anda, unggah bukti pembayaran hanya dapat dilakukan melalui
                perangkat yang membuat pesanan atau dengan memasukkan
                <strong>Kode Booking lengkap</strong> (<strong class="mono">{{ createdOrder.bookingCode }}</strong>) pada kolom pencarian di halaman sebelumnya.
              </p>
              <button type="button" class="btn btn-outline" @click="returnToStep1ForRetry">
                <ArrowLeft :size="16" />
                <span>Cari Menggunakan Kode Booking</span>
              </button>
            </template>

            <template v-else>
              <div
                v-if="createdOrder.promoCode && !createdOrder.isGiveaway"
                class="voucher-applied-banner"
              >
                <span class="badge badge-lime">Voucher {{ createdOrder.promoCode }} · {{ createdOrder.tierName }} Aktif</span>
                <p class="field-hint">
                  Harga otomatis dipotong ke <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong> (tarif <strong>{{ createdOrder.tierName }}</strong>). Silakan transfer pas sesuai nominal di atas via QRIS lalu unggah bukti bayar.
                </p>
              </div>
              <div v-else class="giveaway-claim-box">
                <div class="giveaway-claim-head">
                  <span class="badge badge-lime">Voucher / Kode Khusus</span>
                  <XmasPropSvg v-if="isChristmasSeason" name="gift-gold" class="voucher-xmas-gift" />
                </div>
                <p class="field-hint">
                  Punya kode voucher khusus? Silakan redeem pada bagian ini:
                </p>
                <div class="giveaway-input-row">
                  <input
                    v-model="giveawayCodeInput"
                    type="text"
                    class="input mono"
                    maxlength="24"
                    placeholder="Masukkan kode voucher"
                    @keyup.enter="submitGiveawayClaim"
                  />
                  <button
                    type="button"
                    class="btn btn-lime btn-sm"
                    :disabled="store.isUploadingProof.value || !giveawayCodeInput.trim()"
                    @click="submitGiveawayClaim"
                  >
                    {{ store.isUploadingProof.value ? 'Memproses...' : 'Redeem' }}
                  </button>
                </div>
                <p v-if="giveawayError" class="field-error">{{ giveawayError }}</p>
              </div>

              <div class="proof-method-divider">
                <span>atau unggah 1x bukti pembayaran QRIS Resmi JTOWN</span>
              </div>

              <p class="field-hint">
                Pengiriman bukti bayar <strong>hanya dapat dilakukan 1 kali</strong> untuk pesanan
                ini agar tidak terjadi duplikasi. Pastikan nominal transfer dan nama merchant
                <strong>JTOWN</strong> terlihat jelas pada screenshot. Setelah terkirim, kuota
                terkunci aman &amp; verifikasi panitia berestimasi <strong>1x24 jam</strong>.
              </p>

              <div class="proof-upload-wrap" @dragover.prevent @drop="onProofDrop">
                <input
                  id="buyer-proof-file-input"
                  ref="proofFileInputRef"
                  type="file"
                  accept="image/*"
                  class="proof-file-input"
                  :disabled="isProofLockedForOrder"
                  @change="onProofFileSelected"
                />

                <div v-if="proofPreviewUrl" class="proof-dropzone has-preview">
                  <img :src="proofPreviewUrl" alt="Preview bukti pembayaran" class="proof-thumb" />
                  <div class="proof-thumb-meta">
                    <span class="badge badge-success">
                      <Check :size="14" /> Foto siap dikirim ({{ proofFileSizeKb }} KB)
                    </span>
                    <label
                      v-if="!isProofLockedForOrder"
                      for="buyer-proof-file-input"
                      class="btn btn-outline btn-sm"
                    >
                      Ganti Foto Sebelum Kirim
                    </label>
                  </div>
                </div>

                <label v-else for="buyer-proof-file-input" class="proof-dropzone">
                  <div class="proof-drop-icon">
                    <ImageIcon :size="24" />
                  </div>
                  <strong>
                    {{
                      isCompressingProof
                        ? 'Mengoptimalkan ukuran foto...'
                        : 'Ketuk untuk Pilih Foto / Screenshot Bukti QRIS'
                    }}
                  </strong>
                  <small class="field-hint">JPG, PNG, WebP, atau foto HP (otomatis dikompres hemat kuota &lt;150 KB)</small>
                  <span v-if="!isProofLockedForOrder" class="btn btn-outline btn-sm proof-pick-btn">
                    <Upload :size="14" />
                    <span>{{ isCompressingProof ? 'Mengoptimalkan...' : 'Pilih Foto / Screenshot' }}</span>
                  </span>
                </label>
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>Nama Pengirim / Pemilik Akun QRIS <span class="field-required">*</span></span>
                  <small class="field-hint">Wajib sesuai akun e-Wallet / m-Banking pengirim</small>
                </label>
                <input
                  v-model="proofSenderName"
                  type="text"
                  class="input"
                  maxlength="80"
                  :disabled="isProofLockedForOrder"
                  placeholder="Contoh: Budi Santoso (Akun GoPay / BCA / Livin')"
                />
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>Catatan / Nama Aplikasi</span>
                  <small class="field-hint">Opsional</small>
                </label>
                <input
                  v-model="proofNote"
                  type="text"
                  class="input"
                  maxlength="160"
                  :disabled="isProofLockedForOrder"
                  placeholder="Misal: Bayar via QRIS BCA / GoPay jam 21.15"
                />
              </div>

              <p v-if="proofError" class="field-error">{{ proofError }}</p>

              <button
                type="button"
                class="btn btn-primary btn-lg upload-cta"
                :disabled="
                  store.isUploadingProof.value ||
                  isCompressingProof ||
                  isProofLockedForOrder
                "
                @click="submitProofUpload"
              >
                <Upload :size="16" />
                <span>
                  {{
                    isProofLockedForOrder
                      ? 'Bukti Sudah Terkirim (Maks 1x)'
                      : store.isUploadingProof.value
                        ? 'Mengirim Bukti Pembayaran...'
                        : 'Kirim Bukti Pembayaran (1x)'
                  }}
                </span>
              </button>

              <div class="upload-footnote">
                <ShieldCheck :size="14" />
                <span>
                  ID Pembayaran:
                  <strong class="mono">{{ createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId ?? createdOrder.bookingCode }}</strong>
                  (1x kirim)
                </span>
              </div>

              <div class="pending-wa-help">
                <span class="field-hint">Mengalami kendala saat pembayaran QRIS?</span>
                <WhatsAppBadge
                  label="Butuh Bantuan Bayar via WA"
                  :message="`Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya butuh bantuan pembayaran QRIS untuk pesanan ${createdOrder.bookingCode} (Total ${formatIDR(createdOrder.totalAmount)}) a.n. ${createdOrder.buyer.fullName}.`"
                />
              </div>
            </template>
          </aside>
        </div>

        <!-- STATE B: WAITING_VERIFICATION -->
        <div
          v-else-if="createdOrder.payment.status === 'WAITING_VERIFICATION'"
          class="waiting-verification-card card-elevated"
        >
          <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
          <div class="wv-head">
            <div class="wv-badge-row">
              <span class="badge badge-success">
                <ShieldCheck :size="14" />
                {{
                  createdOrder.isGiveaway || createdOrder.payment.channelId === 'giveaway_code'
                    ? 'Kode Referal Diterima · Kuota Terkunci'
                    : 'Bukti Diterima · Kuota Terkunci'
                }}
              </span>
              <XmasPropSvg v-if="isChristmasSeason" name="bell" class="wv-xmas-bell" />
            </div>
            <h2>
              {{
                createdOrder.isGiveaway || createdOrder.payment.channelId === 'giveaway_code'
                  ? 'Klaim Kode Referal Sedang Diverifikasi Panitia'
                  : 'Bukti Pembayaran Sedang Diverifikasi Panitia'
              }}
            </h2>
            <p class="field-hint">
              Timer 10 menit telah dihentikan. Kuota <strong>{{ createdOrder.participants.length }} tiket</strong>
              Anda aman terkunci dan tidak akan terbeli orang lain. Proses verifikasi panitia berestimasi
              <strong>1x24 jam</strong> (jika antrean padat dan membutuhkan waktu lebih dari 1x24 jam,
              pesanan Anda tetap aman menunggu dan tidak hangus). Begitu disetujui, nomor BIB &amp;
              E-Ticket resmi langsung dikirim otomatis ke
              <strong>{{ createdOrder.buyer.email }}</strong> dan halaman ini otomatis diperbarui.
            </p>
          </div>

          <div class="wv-summary-grid">
            <div class="wv-stat">
              <small>Kode Booking</small>
              <strong class="mono">{{ createdOrder.bookingCode }}</strong>
            </div>
            <div class="wv-stat">
              <small>Metode Pembayaran</small>
              <strong>{{ createdOrder.payment.channelName }}</strong>
            </div>
            <div class="wv-stat">
              <small>Nominal Dibayarkan</small>
              <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>
              <span
                v-if="createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId"
                class="field-hint mono"
              >
                ID: {{ createdOrder.paymentUniqueId ?? createdOrder.payment.paymentUniqueId }}
              </span>
            </div>
            <div class="wv-stat">
              <small>Waktu Upload Bukti</small>
              <strong class="mono">
                {{ waitingVerificationTiming ? waitingVerificationTiming.uploadedWib : '-' }}
              </strong>
              <span
                v-if="waitingVerificationTiming"
                class="field-hint"
                :class="{ mono: !waitingVerificationTiming.isOver24h }"
              >
                {{
                  waitingVerificationTiming.isOver24h
                    ? 'Lebih dari 1x24 jam (antrean padat) · kuota Anda tetap aman terkunci menunggu persetujuan.'
                    : `Estimasi 1x24j: s/d ${waitingVerificationTiming.deadlineWib}`
                }}
              </span>
            </div>
          </div>

          <div class="order-mini-manifest">
            <div class="manifest-mini-head">
              <strong>Peserta Terdaftar ({{ createdOrder.participants.length }} Tiket)</strong>
              <span v-if="createdOrder.payment.proofSenderName" class="field-hint">
                Pengirim: <strong>{{ createdOrder.payment.proofSenderName }}</strong>
              </span>
            </div>
            <div class="manifest-mini-items">
              <div v-for="(p, idx) in createdOrder.participants" :key="p.id" class="manifest-mini-row">
                <span>
                  {{ idx + 1 }}. <strong>{{ p.fullName }}</strong>
                  ({{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K' }} &middot;
                  Jersey {{ p.jerseySize }})
                </span>
                <span class="badge badge-neutral">Menunggu BIB</span>
              </div>
            </div>
          </div>

          <p v-if="syncFeedback" class="field-hint">{{ syncFeedback }}</p>

          <div class="wv-actions">
            <button
              type="button"
              class="btn btn-primary"
              :disabled="isCheckingStatus"
              @click="refreshActiveOrderFromServer(false)"
            >
              <RefreshCw :size="16" />
              <span>{{ isCheckingStatus ? 'Memeriksa...' : 'Cek Status Sekarang' }}</span>
            </button>
            <button
              v-if="store.isSalesOpen.value"
              type="button"
              class="btn btn-dark"
              @click="startNewOrder()"
            >
              <Plus :size="16" />
              <span>Pesan Tiket Baru</span>
            </button>
            <WhatsAppBadge
              label="Konfirmasi Cepat via WA Panitia"
              :message="`Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya sudah upload bukti pembayaran QRIS untuk pesanan ${createdOrder.bookingCode} (Total ${formatIDR(createdOrder.totalAmount)}) a.n. ${createdOrder.buyer.fullName}. Mohon dibantu verifikasinya.`"
            />
            <button type="button" class="btn btn-outline" @click="exitToHome">
              <span>Kembali ke Beranda</span>
            </button>
          </div>
          <p class="field-hint">
            Ingin memesan tiket lagi (misalnya <strong>Kids Dash</strong> untuk anak atau teman)? Klik
            <strong>Pesan Tiket Baru</strong> &mdash; status pesanan
            <strong class="mono">{{ createdOrder.bookingCode }}</strong> tetap aman tersimpan dan bisa
            dipantau di <strong>Cek Pesanan</strong> memakai Email, WA, atau Kode Booking yang sama.
          </p>
        </div>

        <!-- STATE C: PAID (BOARDING-PASS E-TICKETS) -->
        <div v-else-if="createdOrder.payment.status === 'PAID'" class="paid-view">
          <div class="email-dispatched-banner card-elevated no-print">
            <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
            <div class="edb-main">
              <div class="edb-badges">
                <span
                  class="badge"
                  :class="
                    createdOrder.eticket?.status === 'SENT'
                      ? 'badge-success'
                      : createdOrder.eticket?.status === 'SENDING'
                        ? 'badge-bank'
                        : 'badge-warning'
                  "
                >
                  <Mail :size="14" />
                  {{
                    createdOrder.eticket?.status === 'SENT'
                      ? 'Email E-Ticket Terkirim ke Inbox'
                      : createdOrder.eticket?.status === 'SENDING'
                        ? 'Sedang Mengirim Email...'
                        : 'E-Ticket Siap Diunduh / Dicetak'
                  }}
                </span>
                <XmasPropSvg v-if="isChristmasSeason" name="wreath" class="paid-xmas-wreath" />
              </div>

              <h2>
                {{
                  createdOrder.eticket?.status === 'SENT'
                    ? 'E-Ticket Resmi Telah Terbit & Terkirim ke Email Anda'
                    : 'E-Ticket Resmi Anda Telah Terbit'
                }}
              </h2>
              <p class="field-hint">
                Kode Booking <strong class="mono">{{ createdOrder.bookingCode }}</strong> &middot;
                Tujuan Email:
                <strong>
                  {{ createdOrder.eticket?.recipientEmail ?? createdOrder.buyer.email }}
                </strong>
              </p>

              <div
                v-if="
                  createdOrder.eticket &&
                  createdOrder.eticket.status !== 'SENT' &&
                  createdOrder.eticket.status !== 'SENDING'
                "
                class="smtp-hint-alert"
              >
                <strong>Info Pengiriman Email:</strong> {{ createdOrder.eticket.lastNote }}
                <span>
                  Anda tetap dapat langsung mengunduh E-Ticket (PNG), melihat format email, atau
                  mencetak / menyimpan PDF dari halaman ini.
                </span>
              </div>
            </div>

            <div class="paid-actions">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                @click="handleDownloadAllETickets"
              >
                <Download :size="14" />
                <span>
                  {{
                    createdOrder.participants.length > 1
                      ? `Download Semua E-Ticket (${createdOrder.participants.length} Tiket)`
                      : 'Download E-Ticket (PNG)'
                  }}
                </span>
              </button>
              <button type="button" class="btn btn-dark btn-sm" @click="printETickets">
                <Printer :size="14" />
                <span>Cetak / PDF</span>
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="showEmailPreview = !showEmailPreview"
              >
                <Eye :size="14" />
                <span>
                  {{ showEmailPreview ? 'Tutup Preview Email' : 'Lihat Email Terkirim' }}
                </span>
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="isResendingEmail"
                @click="handleResendEmail"
              >
                <Send :size="14" />
                <span>{{ isResendingEmail ? 'Mengirim...' : 'Kirim Ulang ke Email Pemesan' }}</span>
              </button>
              <button
                v-if="store.isSalesOpen.value"
                type="button"
                class="btn btn-outline btn-sm"
                @click="startNewOrder()"
              >
                <span>Pesan Tiket Baru</span>
              </button>
              <WhatsAppBadge
                label="Bantuan Panitia via WA"
                :message="`Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya ingin bertanya mengenai pesanan LUNAS ${createdOrder.bookingCode} a.n. ${createdOrder.buyer.fullName}.`"
              />
            </div>

            <p v-if="resendNotice" class="field-hint">{{ resendNotice }}</p>

            <div v-if="showEmailPreview" class="email-inbox-preview">
              <div class="eip-meta">
                <div>
                  <strong>Subjek:</strong> {{ createdOrder.eticket?.subject }}
                </div>
                <div>
                  <strong>Kepada:</strong>
                  {{ createdOrder.eticket?.recipientEmail ?? createdOrder.buyer.email }}
                  <span v-if="createdOrder.eticket?.sentAt" class="mono">
                    &middot; {{ formatDateTimeID(createdOrder.eticket.sentAt) }} WIB
                  </span>
                </div>
                <div>
                  <strong>Lampiran Email:</strong>
                  <a
                    v-if="createdOrder.eticket?.downloadUrl"
                    :href="createdOrder.eticket.downloadUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="eip-attachment-link mono"
                  >
                    ETicket-{{ createdOrder.bookingCode }}-{{ createdOrder.participants.length }}-Tiket.pdf
                  </a>
                  <span v-else class="mono">
                    ETicket-{{ createdOrder.bookingCode }}-{{ createdOrder.participants.length }}-Tiket.pdf
                  </span>
                </div>
              </div>
              <iframe
                class="eip-frame"
                title="Preview Email E-Ticket"
                sandbox="allow-popups allow-popups-to-escape-sandbox allow-downloads"
                :srcdoc="buildETicketEmailHtml(createdOrder, createdOrder.eticket?.downloadUrl)"
              />
            </div>
          </div>

          <div class="eticket-stack">
            <article
              v-for="(p, idx) in createdOrder.participants"
              :key="p.id"
              class="boarding-ticket card"
            >
              <div class="bt-main">
                <div class="bt-top-bar">
                  <div class="bt-brand">
                    <Ticket :size="16" />
                    <span>E-TICKET RESMI &middot; {{ DEFAULT_EVENT_INFO.brandName }}</span>
                  </div>
                  <span class="bt-seq mono">
                    TIKET {{ idx + 1 }} DARI {{ createdOrder.participants.length }}
                  </span>
                </div>

                <div class="bt-holder-row">
                  <div>
                    <small class="bt-label">Nama Pemegang Tiket</small>
                    <h3 class="bt-holder-name">{{ p.fullName }}</h3>
                  </div>
                  <div class="bt-pnr-box">
                    <small class="bt-label">Kode Booking</small>
                    <strong class="bt-pnr mono">{{ createdOrder.bookingCode }}</strong>
                  </div>
                </div>

                <div class="bt-info-grid">
                  <div>
                    <small class="bt-label">No. E-Ticket</small>
                    <strong class="mono">{{ p.ticketNumber || '-' }}</strong>
                  </div>
                  <div>
                    <small class="bt-label">Kategori Lari</small>
                    <strong>{{ p.categoryName || createdOrder.categoryName }}</strong>
                  </div>
                  <div>
                    <small class="bt-label">Ukuran Jersey</small>
                    <strong>{{ p.jerseySize }}</strong>
                  </div>
                  <div>
                    <small class="bt-label">Alokasi BIB &amp; Nama</small>
                    <strong class="mono">{{ p.assignedBibNumber }} ({{ p.bibName }})</strong>
                  </div>
                </div>

                <div class="bt-footer-note">
                  <span>
                    <strong>Pengambilan Race Pack &amp; Perlengkapan Lainnya:</strong>
                    {{ DEFAULT_EVENT_INFO.racePackLocation }} &middot; Wajib bawa E-Ticket &amp; kartu identitas (tidak buka di hari-H) &middot; Open Gate 24 Jan pk. 05.30 WIB (Flag Off 5K 06.00 / 1K 07.00 WIB).
                  </span>
                </div>
              </div>

              <div class="bt-stub">
                <QrisCode
                  variant="eticket"
                  :payload="p.ticketQrPayload || `${createdOrder.bookingCode}-${p.assignedBibNumber}`"
                  :caption="p.assignedBibNumber || 'VERIFIED'"
                />
                <button
                  type="button"
                  class="btn btn-outline btn-sm bt-dl-btn no-print"
                  @click="handleDownloadSingleETicket(p, idx)"
                >
                  <Download :size="14" />
                  <span>Download Tiket</span>
                </button>
              </div>
            </article>
          </div>
        </div>

        <!-- STATE D: REJECTED, EXPIRED, OR CANCELLED -->
        <div v-else class="waiting-verification-card card-elevated">
          <div class="wv-head">
            <span class="badge badge-danger">
              <X :size="14" />
              {{
                createdOrder.payment.status === 'REJECTED'
                  ? 'Pembayaran Ditolak Panitia'
                  : createdOrder.payment.status === 'CANCELLED'
                    ? 'Kunci Slot Dibatalkan'
                    : 'Batas Waktu Bayar Habis'
              }}
            </span>
            <h2>
              {{
                createdOrder.payment.status === 'REJECTED'
                  ? `Pesanan ${createdOrder.bookingCode} Ditolak`
                  : createdOrder.payment.status === 'CANCELLED'
                    ? `Pesanan ${createdOrder.bookingCode} Dibatalkan`
                    : `Kunci Kuota ${createdOrder.bookingCode} Kedaluwarsa`
              }}
            </h2>
            <p class="field-hint">
              <template v-if="createdOrder.payment.status === 'REJECTED'">
                Alasan panitia:
                <strong>
                  {{
                    createdOrder.payment.rejectionReason ||
                    'Bukti pembayaran tidak sesuai atau tidak dapat diverifikasi.'
                  }}
                </strong>
                Kuota tiket telah dilepas kembali ke publik.
              </template>
              <template v-else-if="createdOrder.payment.status === 'CANCELLED'">
                Kunci kuota dibatalkan atas permintaan pemesan dan slot telah dilepas kembali.
              </template>
              <template v-else>
                Batas waktu {{ store.paymentInfo.value.holdMinutes }} menit untuk mengunggah bukti
                pembayaran telah berakhir sehingga kuota dilepas sementara. Jika Anda sudah
                terlanjur mentransfer <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>,
                Anda dapat mengunggah bukti bayar susulan di bawah (selama kuota &amp; gelombang
                masih tersedia) atau menghubungi admin WhatsApp dengan menyertakan kode booking
                <strong class="mono">{{ createdOrder.bookingCode }}</strong>.
              </template>
            </p>
          </div>

          <div
            v-if="
              createdOrder.payment.status === 'EXPIRED' &&
              !createdOrder.payment.hasProofImage &&
              !createdOrder.payment.proofUploadedAt
            "
            class="expired-late-upload-box"
          >
            <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
            <div class="expired-late-head">
              <span class="badge badge-lime">
                <XmasPropSvg v-if="isChristmasSeason" name="santa-hat" class="inline-santa-hat" />
                Pemulihan Bukti Susulan
              </span>
              <h3>Sudah Terlanjur Transfer QRIS? Unggah Bukti di Sini</h3>
              <p class="field-hint">
                Tidak perlu mengisi biodata ulang. Pastikan screenshot bukti bayar ke merchant
                <strong>JTOWN</strong> senilai <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong> terlihat jelas.
              </p>
            </div>

            <template v-if="!createdOrder.orderId">
              <div class="expired-lookup-hint">
                <span>
                  Untuk keamanan transaksi, masukkan <strong>Kode Booking lengkap</strong>
                  (<strong class="mono">{{ createdOrder.bookingCode }}</strong>) pada kolom
                  <strong>Cek Pesanan</strong> di halaman sebelumnya agar tombol unggah bukti susulan terbuka.
                </span>
                <button type="button" class="btn btn-outline btn-sm" @click="returnToStep1ForRetry">
                  <ArrowLeft :size="14" />
                  <span>Cari dengan Kode Booking</span>
                </button>
              </div>
            </template>

            <template v-else>
              <div class="proof-upload-wrap" @dragover.prevent @drop="onProofDrop">
                <input
                  id="buyer-expired-proof-file-input"
                  ref="proofFileInputRef"
                  type="file"
                  accept="image/*"
                  class="proof-file-input"
                  :disabled="isProofLockedForOrder"
                  @change="onProofFileSelected"
                />

                <div v-if="proofPreviewUrl" class="proof-dropzone has-preview">
                  <img :src="proofPreviewUrl" alt="Preview bukti pembayaran susulan" class="proof-thumb" />
                  <div class="proof-thumb-meta">
                    <span class="badge badge-success">
                      <Check :size="14" /> Foto siap dikirim ({{ proofFileSizeKb }} KB)
                    </span>
                    <label
                      v-if="!isProofLockedForOrder"
                      for="buyer-expired-proof-file-input"
                      class="btn btn-outline btn-sm"
                    >
                      Ganti Foto Sebelum Kirim
                    </label>
                  </div>
                </div>

                <label v-else for="buyer-expired-proof-file-input" class="proof-dropzone">
                  <div class="proof-drop-icon">
                    <ImageIcon :size="24" />
                  </div>
                  <strong>
                    {{
                      isCompressingProof
                        ? 'Mengoptimalkan ukuran foto...'
                        : 'Ketuk untuk Pilih Screenshot Bukti Bayar QRIS'
                    }}
                  </strong>
                  <small class="field-hint">JPG, PNG, atau WebP (maks. 512 KB)</small>
                  <span v-if="!isProofLockedForOrder" class="btn btn-outline btn-sm proof-pick-btn">
                    <Upload :size="14" />
                    <span>{{ isCompressingProof ? 'Mengoptimalkan...' : 'Pilih Foto / Screenshot' }}</span>
                  </span>
                </label>
              </div>

              <div class="grid-2">
                <div class="field-group">
                  <label class="field-label">
                    <span>Nama Pengirim / Pemilik Akun QRIS <span class="field-required">*</span></span>
                  </label>
                  <input
                    v-model="proofSenderName"
                    type="text"
                    class="input"
                    maxlength="80"
                    :disabled="isProofLockedForOrder"
                    placeholder="Contoh: Budi Santoso (GoPay / BCA / Livin')"
                  />
                </div>

                <div class="field-group">
                  <label class="field-label">
                    <span>Catatan / Nama Aplikasi <small class="field-hint">Opsional</small></span>
                  </label>
                  <input
                    v-model="proofNote"
                    type="text"
                    class="input"
                    maxlength="160"
                    :disabled="isProofLockedForOrder"
                    placeholder="Misal: Transfer jam 21.15 lupa upload"
                  />
                </div>
              </div>

              <p v-if="proofError" class="field-error">{{ proofError }}</p>

              <button
                type="button"
                class="btn btn-primary btn-lg upload-cta"
                :disabled="store.isUploadingProof.value || isCompressingProof || isProofLockedForOrder"
                @click="submitProofUpload"
              >
                <Upload :size="16" />
                <span>
                  {{
                    store.isUploadingProof.value
                      ? 'Mengirim Bukti Susulan...'
                      : 'Kirim Bukti Pembayaran Susulan (1x)'
                  }}
                </span>
              </button>
            </template>
          </div>

          <div class="wv-actions">
            <button
              v-if="store.isSalesOpen.value"
              type="button"
              class="btn btn-primary"
              @click="returnToStep1ForRetry"
            >
              <RefreshCw :size="16" />
              <span>Pesan Ulang Tiket Sekarang</span>
            </button>
            <button v-else type="button" class="btn btn-outline" @click="returnToStep1ForRetry">
              <ArrowLeft :size="16" />
              <span>Kembali</span>
            </button>
            <WhatsAppBadge
              label="Hubungi Admin via WA"
              :message="`Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya butuh bantuan terkait pesanan ${createdOrder.bookingCode} (Status: ${createdOrder.payment.status}) a.n. ${createdOrder.buyer.fullName}.`"
            />
          </div>
        </div>
      </section>
    </template>

    <!-- COMING SOON / CLOSED GATE (WHEN ON STEP 1 AND SALES ARE NOT OPEN) -->
    <section v-else-if="!store.isSalesOpen.value" class="coming-soon-gate">
      <div class="gate-hero track-surface">
        <template v-if="isChristmasSeason">
          <XmasSectionGarnish variant="string-lights" />
          <XmasPropSvg name="tree" class="gate-xmas-tree" />
          <XmasPropSvg name="santa-wave" class="gate-xmas-santa" />
        </template>
        <div class="gate-inner">
          <span
            class="badge"
            :class="store.effectiveSalesStatus.value === 'COMING_SOON' ? 'badge-lime' : 'badge-danger'"
          >
            <Clock :size="14" />
            {{
              store.effectiveSalesStatus.value === 'COMING_SOON'
                ? 'Penjualan Tiket Coming Soon'
                : 'Penjualan Tiket Ditutup'
            }}
          </span>

          <h1>
            {{
              store.effectiveSalesStatus.value === 'COMING_SOON'
                ? 'Penjualan Tiket JTOWN Superhero Run Segera Dibuka'
                : 'Periode Penjualan Tiket Telah Berakhir'
            }}
          </h1>

          <p class="gate-desc">
            {{
              store.effectiveSalesStatus.value === 'COMING_SOON'
                ? `Pendaftaran untuk acara ${DEFAULT_EVENT_INFO.eventDateLabel} di ${DEFAULT_EVENT_INFO.venue} belum dibuka. Satu pemesan nantinya dapat membeli hingga ${MAX_TICKETS_PER_ORDER} tiket sekaligus (dewasa & anak) dan menerima E-Ticket langsung via email.`
                : `Terima kasih atas antusiasme Anda pada ${DEFAULT_EVENT_INFO.brandName} di ${DEFAULT_EVENT_INFO.venue}.`
            }}
          </p>

          <div
            v-if="store.effectiveSalesStatus.value === 'COMING_SOON'"
            class="gate-countdown-box"
          >
            <div>
              <small>Pembukaan Penjualan Berikutnya &middot; {{ upcomingTier.name }}</small>
              <div class="gate-countdown mono">
                {{ hasSaleCountdown ? saleCountdownText : formatDateTimeID(upcomingTier.startAt) }}
              </div>
              <small>
                {{ formatDateTimeID(upcomingTier.startAt) }} &ndash; {{ formatDateTimeID(upcomingTier.endAt) }}
                &middot; Pelaksanaan Acara {{ DEFAULT_EVENT_INFO.eventDateLabel }}
              </small>
            </div>
            <div class="gate-preview-prices">
              <div v-for="cat in store.categories.value" :key="cat.id" class="gate-price-chip">
                <span>{{ cat.name }} &middot; {{ cat.distanceLabel }}</span>
                <div class="gate-chip-rates">
                  <strong class="mono">{{ formatIDR(getCategoryPrice(displayTier, cat.id)) }}</strong>
                  <s
                    v-if="shouldShowCrossedNormalPrice(store.tiers.value, displayTier, cat.id)"
                    class="strike-inline mono"
                  >
                    {{ formatIDR(getNormalPrice(store.tiers.value, cat.id)) }}
                  </s>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="store.effectiveSalesStatus.value === 'COMING_SOON'"
        class="card waitlist-card"
      >
        <div class="alert-flow-box">
          <strong>Alur Pemberitahuan Saat Tiket Dibuka:</strong>
          <div class="alert-flow-steps">
            <div class="af-step">
              <span>1</span>
              <p><strong>Pasang Alert</strong> — Isi nama, email, &amp; nomor WhatsApp Anda.</p>
            </div>
            <div class="af-step">
              <span>2</span>
              <p><strong>Masuk Prioritas</strong> — Kontak tersimpan di daftar siaga panitia.</p>
            </div>
            <div class="af-step">
              <span>3</span>
              <p><strong>Kabar Langsung</strong> — Notifikasi WhatsApp/Email &amp; banner situs aktif begitu tiket dijual.</p>
            </div>
          </div>
        </div>

        <div v-if="store.myWaitlistEntry.value && !waitlistSaved" class="active-alert-banner">
          <div>
            <span class="badge badge-success">
              <Check :size="14" /> Alert Anda Aktif
            </span>
            <p class="field-hint">
              Terdaftar atas nama <strong>{{ store.myWaitlistEntry.value.name }}</strong>
              ({{ store.myWaitlistEntry.value.phone }} &middot; {{ store.myWaitlistEntry.value.email }})
              &mdash; Status:
              <strong>
                {{
                  store.myWaitlistEntry.value.notifiedAt
                    ? 'Pemberitahuan Sudah Dikirim'
                    : 'Menunggu Pembukaan Tiket'
                }}
              </strong>
            </p>
          </div>
          <WhatsAppBadge label="Chat Admin WA" />
        </div>

        <div v-if="waitlistSaved" class="waitlist-success">
          <span class="badge badge-success">
            <Check :size="14" />
            Alert Pengingat Berhasil Dipasang
          </span>
          <h2>Kontak Anda masuk daftar prioritas pembukaan</h2>
          <p class="field-hint">
            Saat panitia membuka penjualan tiket <strong>Umum 5K</strong> atau
            <strong>Kids Dash 1K</strong>, pemberitahuan langsung dikirimkan ke WhatsApp &amp; email
            Anda serta muncul otomatis di website.
          </p>
          <div class="waitlist-actions">
            <div class="waitlist-left-actions">
              <button type="button" class="btn btn-outline" @click="waitlistSaved = false">
                Daftarkan Kontak Lain
              </button>
              <WhatsAppBadge label="Tanya Admin via WA" />
            </div>
            <button type="button" class="btn btn-primary" @click="store.setBuyerView('home')">
              Kembali ke Beranda
            </button>
          </div>
        </div>

        <form v-else class="waitlist-form" @submit.prevent="submitWaitlist">
          <div class="waitlist-form-head">
            <div>
              <h2>Pasang Alert Pembukaan Tiket</h2>
              <p class="field-hint">
                Isi data di bawah ini agar Anda langsung diberi tahu saat tiket mulai dijual.
              </p>
            </div>
            <WhatsAppBadge label="Tanya Admin via WA" />
          </div>

          <div class="grid-2">
            <div class="field-group">
              <label class="field-label">Nama Lengkap <span class="field-required">*</span></label>
              <input
                v-model="waitlistForm.name"
                type="text"
                class="input"
                placeholder="Contoh: Budi Santoso"
              />
            </div>

            <div class="field-group">
              <label class="field-label">Kategori Diminati</label>
              <div class="chip-row">
                <button
                  v-for="cat in store.categories.value"
                  :key="cat.id"
                  type="button"
                  class="choice-chip"
                  :class="{ active: waitlistForm.categoryId === cat.id }"
                  @click="waitlistForm.categoryId = cat.id"
                >
                  {{ cat.name }} &middot; {{ cat.distanceLabel }}
                </button>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label">Email <span class="field-required">*</span></label>
              <input
                v-model="waitlistForm.email"
                type="email"
                class="input"
                placeholder="nama@email.com"
              />
            </div>

            <div class="field-group">
              <label class="field-label">No. WhatsApp <span class="field-required">*</span></label>
              <input
                v-model="waitlistForm.phone"
                type="tel"
                class="input"
                placeholder="0812xxxxxxxx"
              />
            </div>
          </div>

          <p v-if="waitlistError" class="field-error">{{ waitlistError }}</p>

          <div class="waitlist-actions">
            <button type="button" class="btn btn-outline" @click="store.setBuyerView('home')">
              <ArrowLeft :size="16" />
              <span>Kembali ke Beranda</span>
            </button>
            <button type="submit" class="btn btn-primary btn-lg" :disabled="isSubmittingWaitlist">
              <Bell :size="16" />
              <span>
                {{ isSubmittingWaitlist ? 'Menyimpan...' : 'Simpan Pengingat Pembukaan' }}
              </span>
            </button>
          </div>
        </form>
      </div>

      <div v-else class="card waitlist-card">
        <div class="waitlist-actions">
          <button type="button" class="btn btn-primary" @click="store.setBuyerView('home')">
            <ArrowLeft :size="16" />
            <span>Kembali ke Beranda</span>
          </button>
        </div>
      </div>
    </section>

    <!-- OPEN REGISTRATION: FRICTIONLESS 2-STEP FLOW -->
    <template v-else>
      <!-- 2-STEP STEPPER -->
      <div class="stepper stepper-2 card no-print">
        <div
          class="step-item"
          :class="{ active: step === 1, done: step === 2 }"
        >
          <span class="step-circle">
            <Check v-if="step === 2" :size="16" />
            <template v-else>1</template>
          </span>
          <div>
            <strong>Pilih Tiket &amp; Data Peserta</strong>
            <small class="step-sub">Maks {{ MAX_TICKETS_PER_ORDER }} tiket (Dewasa &amp; Anak)</small>
          </div>
        </div>

        <div
          class="step-item"
          :class="{ active: step === 2, done: createdOrder?.payment.status === 'PAID' }"
        >
          <span class="step-circle">
            <Check v-if="createdOrder?.payment.status === 'PAID'" :size="16" />
            <template v-else>2</template>
          </span>
          <div>
            <strong>Pembayaran &amp; E-Ticket</strong>
            <small class="step-sub">QRIS Statis Resmi JTOWN</small>
          </div>
        </div>
      </div>

      <!-- STEP 1: PILIH TIKET + DATA PEMESAN & PESERTA -> KLIK LANJUT LANGSUNG KUNCI KUOTA 10 MENIT -->
      <section v-if="step === 1" class="step-panel">
        <!-- ACTIVE TIER BANNER -->
        <div class="tier-banner card">
          <div>
            <span class="badge badge-lime">
              <XmasPropSvg v-if="isChristmasSeason" name="santa-hat" class="inline-santa-hat" />
              {{
                funrunOffer.isPromoActive
                  ? 'PROMO NATAL Aktif'
                  : kiddashOffer.isPromoActive
                    ? `${activeTier.tag} + PROMO KIDS`
                    : `${activeTier.tag} Aktif`
              }}
            </span>
            <h2>Pilih Tiket &amp; Lengkapi Data Peserta</h2>
            <p class="field-hint">
              Maksimal <strong>{{ MAX_TICKETS_PER_ORDER }} tiket</strong> per pemesanan (boleh
              gabung <strong>Umum 5K</strong> &amp; <strong>Kids Dash 1K</strong>).
              Nominal pas tanpa biaya admin &amp; tanpa kode unik.
            </p>
          </div>

          <div class="tier-banner-right">
            <XmasPropSvg v-if="isChristmasSeason" name="gift-red" class="tier-banner-gift" />
            <div class="tier-window-pill">
              <small>
                {{
                  funrunOffer.isPromoActive
                    ? `Promo Natal 25–27 Des (${activeTier.name} Dijeda)`
                    : `Gelombang Aktif ${activeTier.name}`
                }}
              </small>
              <strong class="mono">
                s/d
                {{
                  formatTierEndID(
                    funrunOffer.isPromoActive ? NATAL_NEW_YEAR_PROMO.endAt : activeTier.endAt,
                  )
                }}
                WIB
              </strong>
            </div>
          </div>
        </div>

        <!-- TICKET CATEGORY COUNTERS -->
        <div class="grid-2">
          <div
            v-for="cat in store.categories.value"
            :key="cat.id"
            class="cat-select-card card"
            :class="{
              selected: ticketCounts[cat.id] > 0,
              soldout:
                store.getAvailableQuota(cat.id) <= 0 ||
                store.getCategorySalesStatus(cat.id) !== 'OPEN',
            }"
          >
            <div class="cat-select-thumb">
              <img :src="cat.imageUrl" :alt="cat.name" loading="lazy" />
              <XmasPropSvg
                v-if="isChristmasSeason"
                :name="cat.id === 'funrun' ? 'star-ornament' : 'snowflake-ornament'"
                class="reg-cat-ornament"
              />
            </div>

            <div class="cat-select-body">
              <div class="cat-select-top">
                <span class="cat-badge">{{ cat.audienceLabel }} &middot; {{ cat.distanceLabel }}</span>
                <span
                  v-if="store.getCategorySalesStatus(cat.id) === 'CLOSED'"
                  class="badge badge-danger"
                >
                  {{ cat.id === 'funrun' && isWaveQuotaExhausted(activeTier) ? `${activeTier.name} Sold Out` : 'Kategori Ditutup' }}
                </span>
                <span
                  v-else-if="store.getCategorySalesStatus(cat.id) === 'COMING_SOON'"
                  class="badge badge-bank"
                >
                  Segera Dibuka
                </span>
                <span v-else-if="ticketCounts[cat.id] > 0" class="badge badge-lime">
                  {{ ticketCounts[cat.id] }} Tiket Dipilih
                </span>
                <span
                  v-else-if="store.getAvailableQuota(cat.id) <= 0 && store.getReservedPendingCount(cat.id) > 0"
                  class="badge badge-warning"
                >
                  Sedang Dikunci Pembeli Lain
                </span>
                <span v-else-if="store.getAvailableQuota(cat.id) <= 0" class="badge badge-danger">
                  Kuota Habis
                </span>
              </div>

              <h3>{{ cat.name }}</h3>
              <p class="cat-sub">{{ cat.subtitle }}</p>

              <div class="cat-select-waves">
                <div class="csw-head">
                  <span>Harga per Gelombang</span>
                  <span
                    v-if="shouldShowCrossedNormalPrice(store.tiers.value, displayTier, cat.id)"
                    class="csw-note"
                  >
                    Normal <s class="mono">{{ formatIDR(getNormalPrice(store.tiers.value, 'funrun')) }}</s>
                  </span>
                  <span v-else-if="cat.id === 'kiddash'" class="csw-note">Tarif tetap</span>
                </div>
                <div class="csw-list">
                  <div
                    v-if="step1OfferForCategory(cat.id).isPromoWindow"
                    class="csw-row"
                    :class="{ 'is-active': step1OfferForCategory(cat.id).isPromoActive }"
                  >
                    <span class="csw-name">
                      Promo Natal
                      <small>(25–27 Des &middot; sisa {{ step1OfferForCategory(cat.id).promoRemainingSlots }}/50)</small>
                    </span>
                    <span class="csw-price-group">
                      <s class="strike-inline mono">
                        {{ formatIDR(step1OfferForCategory(cat.id).fallbackPrice) }}
                      </s>
                      <strong class="mono">
                        {{
                          step1OfferForCategory(cat.id).isPromoExhausted
                            ? 'HABIS'
                            : formatIDR(step1OfferForCategory(cat.id).promoPrice)
                        }}
                      </strong>
                    </span>
                  </div>
                  <div
                    v-for="tier in visibleTiersForStep1"
                    :key="`step1-${cat.id}-${tier.id}`"
                    class="csw-row"
                    :class="{
                      'is-active': !step1OfferForCategory(cat.id).isPromoActive && tier.id === displayTier.id,
                      'is-paused':
                        step1OfferForCategory(cat.id).isPromoActive &&
                        tier.id === activeTier.id &&
                        store.getCategorySalesStatus(cat.id) === 'OPEN',
                    }"
                  >
                    <span class="csw-name">
                      <s
                        v-if="
                          step1OfferForCategory(cat.id).isPromoActive &&
                          tier.id === activeTier.id &&
                          store.getCategorySalesStatus(cat.id) === 'OPEN'
                        "
                      >
                        {{ tier.name }}
                      </s>
                      <template v-else>{{ tier.name }}</template>
                      <small>({{ formatWaveShortPeriod(tier) }})</small>
                    </span>
                    <span
                      v-if="
                        step1OfferForCategory(cat.id).isPromoActive &&
                        tier.id === activeTier.id &&
                        store.getCategorySalesStatus(cat.id) === 'OPEN'
                      "
                      class="csw-price-group"
                    >
                      <s class="strike-inline mono">
                        {{ formatIDR(getCategoryPrice(tier, cat.id)) }}
                      </s>
                      <span class="csw-paused-pill">DIJEDA</span>
                    </span>
                    <span v-else class="csw-price-group">
                      <s
                        v-if="
                          shouldShowCrossedNormalPrice(store.tiers.value, displayTier, cat.id) &&
                          getCategoryPrice(tier, cat.id) < getNormalPrice(store.tiers.value, 'funrun')
                        "
                        class="strike-inline mono"
                      >
                        {{ formatIDR(getNormalPrice(store.tiers.value, 'funrun')) }}
                      </s>
                      <strong class="mono">{{ formatIDR(getCategoryPrice(tier, cat.id)) }}</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div class="cat-counter-row">
                <div class="cat-price-col">
                  <strong class="cat-price-num mono">
                    {{ formatIDR(step1OfferForCategory(cat.id).unitPrice) }}
                  </strong>
                  <small>
                    / tiket
                    <span
                      v-if="shouldShowStep1CrossedPrice(cat.id)"
                      class="cat-normal-compare"
                    >
                      Normal
                      <s class="strike-inline mono">
                        {{ formatIDR(getStep1NormalComparePrice(cat.id)) }}
                      </s>
                    </span>
                  </small>
                  <span
                    v-if="step1OfferForCategory(cat.id).isPromoActive"
                    class="step1-promo-note"
                  >
                    Promo Natal (25&ndash;27 Des) &middot; Sisa
                    <strong class="mono">
                      {{ step1OfferForCategory(cat.id).promoRemainingSlots }}/{{ step1OfferForCategory(cat.id).promoTotalSlots }}
                    </strong>
                    slot
                  </span>
                  <span
                    v-else-if="step1OfferForCategory(cat.id).isFallbackDueToQty"
                    class="step1-promo-fallback"
                  >
                    Sisa promo tinggal {{ step1OfferForCategory(cat.id).promoRemainingSlots }} slot &mdash; untuk
                    {{ ticketCounts[cat.id] }} tiket berlaku {{ step1OfferForCategory(cat.id).fallbackTierName }}
                    ({{ formatIDR(step1OfferForCategory(cat.id).fallbackPrice) }})
                  </span>
                  <span
                    v-else-if="step1OfferForCategory(cat.id).isPromoExhausted"
                    class="step1-promo-fallback"
                  >
                    Kuota promo 50 tiket habis &middot; Berlaku {{ step1OfferForCategory(cat.id).fallbackTierName }}
                    ({{ formatIDR(step1OfferForCategory(cat.id).fallbackPrice) }})
                  </span>
                </div>

                <div class="qty-stepper">
                  <button
                    type="button"
                    class="qty-btn"
                    :disabled="ticketCounts[cat.id] <= 0"
                    :aria-label="`Kurangi tiket ${cat.name}`"
                    @click="adjustCategoryCount(cat.id, -1)"
                  >
                    <Minus :size="16" />
                  </button>
                  <strong class="qty-count mono">{{ ticketCounts[cat.id] }}</strong>
                  <button
                    type="button"
                    class="qty-btn"
                    :disabled="
                      store.getCategorySalesStatus(cat.id) !== 'OPEN' ||
                      totalTickets >= MAX_TICKETS_PER_ORDER ||
                      ticketCounts[cat.id] >= store.getAvailableQuota(cat.id)
                    "
                    :aria-label="`Tambah tiket ${cat.name}`"
                    @click="adjustCategoryCount(cat.id, 1)"
                  >
                    <Plus :size="16" />
                  </button>
                </div>
              </div>

              <div class="cat-meta-foot">
                <span>{{ cat.ageRequirement }}</span>
                <span
                  v-if="!shouldHidePublicWaveSlots(cat.id, activeTier)"
                  class="quota-live-pill"
                >
                  <strong class="mono">Tersedia {{ categoryDisplayQuota(cat.id).available }}</strong> /
                  {{ categoryDisplayQuota(cat.id).cap }} slot
                  <template v-if="categoryDisplayQuota(cat.id).reserved > 0">
                    &middot;
                    <span class="hold-count-text">
                      {{ categoryDisplayQuota(cat.id).reserved }} dikunci bayar
                    </span>
                  </template>
                </span>
              </div>
            </div>
          </div>
        </div>

        <p v-if="fieldErrors.tickets" class="field-error">{{ fieldErrors.tickets }}</p>

        <!-- BUYER + PARTICIPANTS + STICKY SUMMARY -->
        <div v-if="totalTickets > 0" class="bio-layout">
          <div class="passenger-stack">
            <!-- CARD A: DATA PEMESAN -->
            <div class="card buyer-contact-card">
              <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
              <div class="card-section-head">
                <div class="head-icon-wrap">
                  <Mail :size="18" />
                </div>
                <div>
                  <span class="badge badge-bank">Kontak Utama Pemesan</span>
                  <h2>Data Pemesan &amp; Tujuan E-Ticket</h2>
                  <p class="field-hint">
                    E-Ticket resmi seluruh peserta dikirim otomatis ke email pemesan begitu bukti
                    bayar disetujui panitia.
                  </p>
                </div>
              </div>

              <div class="buyer-fields-grid">
                <div class="field-group buyer-name-span">
                  <label class="field-label">
                    <span>Nama Lengkap Pemesan <span class="field-required">*</span></span>
                  </label>
                  <input
                    v-model="buyerContact.fullName"
                    type="text"
                    class="input"
                    :class="{ 'has-error': fieldErrors.buyer_fullName }"
                    placeholder="Contoh: Budi Santoso"
                  />
                  <span v-if="fieldErrors.buyer_fullName" class="field-error">
                    {{ fieldErrors.buyer_fullName }}
                  </span>
                </div>

                <div class="field-group">
                  <label class="field-label">
                    <span>Email Penerima E-Ticket <span class="field-required">*</span></span>
                  </label>
                  <input
                    v-model="buyerContact.email"
                    type="email"
                    class="input"
                    :class="{ 'has-error': fieldErrors.buyer_email }"
                    placeholder="budi@email.com"
                  />
                  <span v-if="fieldErrors.buyer_email" class="field-error">
                    {{ fieldErrors.buyer_email }}
                  </span>
                </div>

                <div class="field-group">
                  <label class="field-label">
                    <span>No. WhatsApp Pemesan <span class="field-required">*</span></span>
                  </label>
                  <input
                    v-model="buyerContact.phone"
                    type="tel"
                    class="input"
                    :class="{ 'has-error': fieldErrors.buyer_phone }"
                    placeholder="0812xxxxxxxx"
                  />
                  <span v-if="fieldErrors.buyer_phone" class="field-error">
                    {{ fieldErrors.buyer_phone }}
                  </span>
                </div>
              </div>
            </div>

            <!-- PANDUAN UKURAN JERSEY -->
            <div class="size-guide-bar card">
              <div>
                <strong>Panduan Ukuran Jersey Resmi (Dewasa &amp; Anak)</strong>
                <span class="field-hint">
                  Ukuran lebar dada &amp; panjang badan (cm) &middot; Toleransi jahitan 1&ndash;2 cm.
                </span>
              </div>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="showSizeChart = !showSizeChart"
              >
                {{ showSizeChart ? 'Sembunyikan Tabel Ukuran' : 'Lihat Tabel Ukuran Jersey' }}
              </button>

              <div v-if="showSizeChart" class="size-chart-dual">
                <div class="size-chart">
                  <strong>Jersey Dewasa &mdash; Umum 5K (S &ndash; 3XL)</strong>
                  <table>
                    <thead>
                      <tr>
                        <th>Size</th>
                        <th>Lebar Dada</th>
                        <th>Panjang Badan</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="row in ADULT_JERSEY_CHART" :key="row.size">
                        <td><strong>{{ row.shortLabel }}</strong></td>
                        <td>{{ row.chestCm }}</td>
                        <td>{{ row.lengthCm }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div class="size-chart">
                  <strong>Jersey Anak &mdash; Kids Dash 1K (S &ndash; 2XL)</strong>
                  <table>
                    <thead>
                      <tr>
                        <th>Size</th>
                        <th>Lebar Dada</th>
                        <th>Panjang Badan</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="row in KIDS_JERSEY_CHART" :key="row.size">
                        <td>
                          <strong>{{ row.shortLabel }}</strong>
                          <small class="size-age-sub">{{ row.ageRange }}</small>
                        </td>
                        <td>{{ row.chestCm }}</td>
                        <td>{{ row.lengthCm }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
              <p v-if="showSizeChart" class="size-guide-note">
                Note: Toleransi jahitan 1&ndash;2 cm. Untuk Kids Dash, rekomendasi usia bersifat perkiraan &mdash; sesuaikan dengan lebar dada anak.
              </p>
            </div>

            <!-- NOTICE: MULTI-TICKET SHARED / OPTIONAL PARTICIPANT CONTACT -->
            <div v-if="participants.length > 1" class="multi-pax-notice">
              <Users :size="16" />
              <div>
                <strong>
                  Pembelian {{ participants.length }} Tiket Sekaligus (Keluarga / Rombongan)
                </strong>
                <span>
                  Email dan No. HP/WhatsApp masing-masing peserta bersifat opsional dan boleh sama
                  dengan kontak pemesan/orang tua. Pastikan Nama Lengkap dan Nama BIB tiap peserta
                  sudah sesuai.
                </span>
              </div>
            </div>

            <!-- CARD B: DAFTAR PEMEGANG TIKET -->
            <div
              v-for="(p, idx) in participants"
              :key="p.id"
              class="card passenger-card"
            >
              <div class="passenger-card-head">
                <div class="passenger-title-row">
                  <span class="passenger-num mono">Tiket #{{ idx + 1 }}</span>
                  <div>
                    <h3>
                      {{
                        p.categoryId === 'kiddash'
                          ? 'Kids Dash 1K'
                          : 'Umum 5K'
                      }}
                    </h3>
                    <span class="field-hint">
                      {{
                        idx === 0
                          ? participants.length > 1
                            ? 'Pemegang Tiket #1 (centang "Sama dengan Pemesan" jika tiket untuk Anda sendiri)'
                            : 'Identitas pemegang tiket ke-1 (boleh berbeda dari pemesan)'
                          : p.categoryId === 'kiddash'
                            ? `Identitas anak pemegang Tiket #${idx + 1} (Email/No. HP anak opsional)`
                            : `Lengkapi biodata pemegang Tiket #${idx + 1} (Email/No. HP peserta opsional)`
                      }}
                    </span>
                  </div>
                </div>

                <label v-if="idx === 0" class="same-buyer-toggle">
                  <input v-model="firstTicketSameAsBuyer" type="checkbox" />
                  <span>Sama dengan Pemesan</span>
                </label>
              </div>

              <div class="form-fields">
                <div class="grid-2">
                  <div class="field-group">
                    <label class="field-label">
                      <span>
                        Nama Lengkap Peserta #{{ idx + 1 }} <span class="field-required">*</span>
                      </span>
                    </label>
                    <input
                      v-model="p.fullName"
                      type="text"
                      class="input"
                      :class="{ 'has-error': fieldErrors[`p${idx}_fullName`] }"
                      :placeholder="
                        p.categoryId === 'kiddash'
                          ? 'Contoh: Arka Putra Santoso'
                          : 'Contoh: Siti Rahmawati'
                      "
                      @input="idx === 0 && (firstTicketSameAsBuyer = false)"
                      @blur="syncBibNameSuggestion(p)"
                    />
                    <span v-if="fieldErrors[`p${idx}_fullName`]" class="field-error">
                      {{ fieldErrors[`p${idx}_fullName`] }}
                    </span>
                  </div>

                  <div class="field-group">
                    <label class="field-label">
                      <span>Nama Tercetak di BIB <span class="field-required">*</span></span>
                      <small class="field-hint">Maks 14 karakter</small>
                    </label>
                    <input
                      v-model="p.bibName"
                      type="text"
                      maxlength="14"
                      class="input mono"
                      :class="{ 'has-error': fieldErrors[`p${idx}_bibName`] }"
                      placeholder="SITI R."
                      @input="p.bibName = p.bibName.toUpperCase(); idx === 0 && (firstBibEditedByUser = true)"
                    />
                    <span v-if="fieldErrors[`p${idx}_bibName`]" class="field-error">
                      {{ fieldErrors[`p${idx}_bibName`] }}
                    </span>
                  </div>
                </div>

                <div class="grid-2">
                  <div class="field-group">
                    <label class="field-label">
                      <span>Email Peserta</span>
                      <small class="field-hint">Opsional (CC E-Ticket)</small>
                    </label>
                    <input
                      v-model="p.email"
                      type="email"
                      class="input"
                      :class="{ 'has-error': fieldErrors[`p${idx}_email`] }"
                      :placeholder="
                        p.categoryId === 'kiddash'
                          ? 'Opsional (ikut email pemesan/wali)'
                          : 'Opsional (ikut email pemesan)'
                      "
                      @input="idx === 0 && (firstTicketSameAsBuyer = false)"
                    />
                    <span v-if="fieldErrors[`p${idx}_email`]" class="field-error">
                      {{ fieldErrors[`p${idx}_email`] }}
                    </span>
                  </div>

                  <div class="field-group">
                    <label class="field-label">
                      <span>No. HP / WhatsApp Peserta</span>
                      <small class="field-hint">Opsional</small>
                    </label>
                    <input
                      v-model="p.phone"
                      type="tel"
                      class="input"
                      :class="{ 'has-error': fieldErrors[`p${idx}_phone`] }"
                      :placeholder="
                        p.categoryId === 'kiddash'
                          ? 'Opsional (ikut WA wali/pemesan)'
                          : 'Opsional (ikut WA pemesan)'
                      "
                      @input="idx === 0 && (firstTicketSameAsBuyer = false)"
                    />
                    <span v-if="fieldErrors[`p${idx}_phone`]" class="field-error">
                      {{ fieldErrors[`p${idx}_phone`] }}
                    </span>
                  </div>
                </div>

                <div class="grid-2">
                  <div class="field-group">
                    <label class="field-label">
                      <span>Tanggal Lahir <span class="field-required">*</span></span>
                    </label>
                    <input
                      v-model="p.birthDate"
                      type="date"
                      class="input"
                      :class="{ 'has-error': fieldErrors[`p${idx}_birthDate`] }"
                    />
                    <span v-if="fieldErrors[`p${idx}_birthDate`]" class="field-error">
                      {{ fieldErrors[`p${idx}_birthDate`] }}
                    </span>
                  </div>

                  <div class="field-group">
                    <label class="field-label"><span>Golongan Darah</span></label>
                    <select v-model="p.bloodType" class="select">
                      <option v-for="bt in bloodOptions" :key="bt" :value="bt">{{ bt }}</option>
                    </select>
                  </div>
                </div>

                <div class="field-group">
                  <label class="field-label"><span>Jenis Kelamin</span></label>
                  <div class="chip-row">
                    <button
                      v-for="g in genderOptions"
                      :key="g"
                      type="button"
                      class="choice-chip"
                      :class="{ active: p.gender === g }"
                      @click="p.gender = g"
                    >
                      {{ g }}
                    </button>
                  </div>
                </div>

                <div class="field-group">
                  <label class="field-label">
                    <span>
                      Ukuran Jersey ({{ p.categoryId === 'kiddash' ? 'Anak: S–2XL' : 'Dewasa: S–3XL' }})
                    </span>
                    <button
                      type="button"
                      class="inline-size-btn"
                      @click="showSizeChart = !showSizeChart"
                    >
                      {{ showSizeChart ? 'Tutup Panduan' : 'Cek Panduan Ukuran (cm)' }}
                    </button>
                  </label>
                  <div class="chip-row">
                    <button
                      v-for="opt in jerseyOptionsFor(p.categoryId)"
                      :key="opt.size"
                      type="button"
                      class="choice-chip"
                      :class="{ active: p.jerseySize === opt.size }"
                      @click="p.jerseySize = opt.size"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                  <small class="field-hint">Toleransi jahitan 1&ndash;2 cm.</small>
                </div>

                <div class="emergency-section">
                  <div class="emergency-head">
                    <div class="emergency-title-group">
                      <strong>
                        {{
                          p.categoryId === 'kiddash'
                            ? 'Data Orang Tua / Wali Pendamping'
                            : 'Kontak Darurat Peserta'
                        }}
                      </strong>
                      <span class="emergency-sub">
                        Dihubungi panitia apabila diperlukan kondisi darurat saat lomba
                      </span>
                    </div>
                    <div class="emergency-actions">
                      <label
                        v-if="idx === 0 && participants.length > 1"
                        class="same-emergency-toggle"
                      >
                        <input v-model="syncEmergencyFromFirst" type="checkbox" />
                        <span>
                          Samakan untuk {{ participants.length - 1 }} tiket lainnya
                        </span>
                      </label>
                      <button
                        v-if="buyerContact.fullName && buyerContact.phone"
                        type="button"
                        class="btn-autofill"
                        @click="copyBuyerAsEmergency(p)"
                      >
                        <UserCheck :size="14" />
                        <span>Gunakan Kontak Pemesan</span>
                      </button>
                      <button
                        v-if="
                          idx > 0 &&
                          !syncEmergencyFromFirst &&
                          (participants[0]?.emergencyName.trim() ||
                            participants[0]?.emergencyPhone.trim())
                        "
                        type="button"
                        class="btn-autofill"
                        @click="copyFirstTicketEmergency(p)"
                      >
                        <UserCheck :size="14" />
                        <span>Samakan dengan Tiket #1</span>
                      </button>
                    </div>
                  </div>

                  <p
                    v-if="idx > 0 && syncEmergencyFromFirst"
                    class="emergency-synced-note"
                  >
                    Mengikuti kontak darurat Tiket #1. Anda tetap dapat mengubahnya langsung jika
                    berbeda untuk peserta ini.
                  </p>

                  <div class="grid-2">
                    <div class="field-group">
                      <label class="field-label">
                        <span>
                          {{
                            p.categoryId === 'kiddash'
                              ? 'Nama Orang Tua / Wali'
                              : 'Nama Kontak Darurat'
                          }}
                          <span class="field-required">*</span>
                        </span>
                      </label>
                      <input
                        v-model="p.emergencyName"
                        type="text"
                        class="input"
                        :class="{ 'has-error': fieldErrors[`p${idx}_emergencyName`] }"
                        :placeholder="
                          p.categoryId === 'kiddash'
                            ? 'Masukkan nama orang tua / wali'
                            : 'Masukkan nama kontak darurat'
                        "
                        @input="idx > 0 && (syncEmergencyFromFirst = false)"
                      />
                      <span v-if="fieldErrors[`p${idx}_emergencyName`]" class="field-error">
                        {{ fieldErrors[`p${idx}_emergencyName`] }}
                      </span>
                    </div>

                    <div class="field-group">
                      <label class="field-label">
                        <span>No. HP / WhatsApp Darurat <span class="field-required">*</span></span>
                      </label>
                      <input
                        v-model="p.emergencyPhone"
                        type="tel"
                        class="input"
                        :class="{ 'has-error': fieldErrors[`p${idx}_emergencyPhone`] }"
                        placeholder="Contoh: 0895xxxxxxxx"
                        @input="idx > 0 && (syncEmergencyFromFirst = false)"
                      />
                      <span v-if="fieldErrors[`p${idx}_emergencyPhone`]" class="field-error">
                        {{ fieldErrors[`p${idx}_emergencyPhone`] }}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- WAIVER & INSTANT SEAT-LOCK CTA -->
            <div class="card waiver-submit-card">
              <div class="waiver-snk-panel">
                <strong class="waiver-snk-title">
                  Syarat &amp; Ketentuan Kesehatan Peserta
                </strong>
                <ul class="waiver-snk-list">
                  <li>
                    <strong>Peserta wajib dalam kondisi sehat</strong> saat mengikuti acara guna
                    menghindari hal-hal yang dapat merugikan diri sendiri.
                  </li>
                  <li>
                    Apabila terjadi <strong>kambuh penyakit bawaan</strong> atau gangguan kesehatan
                    pribadi selama acara berlangsung, hal tersebut
                    <strong>bukan tanggung jawab pihak penyelenggara</strong>.
                  </li>
                </ul>
              </div>

              <label class="waiver-box">
                <input v-model="waiverAccepted" type="checkbox" />
                <span>
                  Saya menyatakan seluruh data pemesan dan
                  <strong>{{ participants.length }} peserta</strong> di atas benar, menyetujui
                  Syarat &amp; Ketentuan di {{ DEFAULT_EVENT_INFO.venue }}, bahwa peserta wajib
                  dalam kondisi sehat saat mengikuti acara untuk menghindari hal-hal yang dapat
                  merugikan diri sendiri, serta memahami apabila terjadi kambuh penyakit bawaan bukan
                  tanggung jawab penyelenggara.
                </span>
              </label>
              <span v-if="fieldErrors.waiver" class="field-error">{{ fieldErrors.waiver }}</span>

              <div class="lock-notice-box">
                <Lock :size="16" />
                <span>
                  Menekan <strong>Lanjut ke Pembayaran</strong> langsung mengunci
                  <strong>{{ participants.length }} kuota tiket</strong> atas nama Anda selama
                  <strong>{{ store.paymentInfo.value.holdMinutes }} menit</strong> agar tidak
                  terbeli orang lain saat proses bayar.
                </span>
              </div>

              <div v-if="submitError" class="ticket-war-alert" role="alert">
                <AlertTriangle :size="18" />
                <div>
                  <strong>Pemesanan Tidak Dapat Dilanjutkan</strong>
                  <p>{{ submitError }}</p>
                  <small>Tenang, seluruh data yang sudah Anda isi tetap tersimpan di atas dan dapat diperiksa kembali.</small>
                </div>
              </div>

              <div class="form-footer">
                <div class="footer-total-inline">
                  <small>Total Bayar Pas ({{ participants.length }} tiket)</small>
                  <strong class="mono">{{ formatIDR(subtotal) }}</strong>
                </div>
                <button
                  type="button"
                  class="btn btn-primary btn-lg"
                  :disabled="isLockingSeats || totalTickets < 1"
                  @click="submitAndLockSeats"
                >
                  <Lock v-if="!isLockingSeats" :size="16" />
                  <span>
                    {{
                      isLockingSeats
                        ? 'Mengunci Kuota Tiket...'
                        : `Lanjut ke Pembayaran (${formatIDR(subtotal)})`
                    }}
                  </span>
                  <ArrowRight v-if="!isLockingSeats" :size="16" />
                </button>
              </div>
            </div>
          </div>

          <!-- STICKY MANIFEST SIDEBAR -->
          <aside class="bib-preview-col">
            <div class="sticky-preview">
              <div class="preview-summary card-elevated">
                <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="reg-corner-holly" />
                <div class="preview-caption">
                  <div class="manifest-title">
                    <Users :size="16" />
                    <strong>Ringkasan Pemesanan</strong>
                    <XmasPropSvg v-if="isChristmasSeason" name="candy-cane" class="preview-xmas-prop" />
                  </div>
                  <span>Bayar via QRIS Statis Resmi JTOWN</span>
                </div>

                <div class="ps-row">
                  <span>Pemesan</span>
                  <strong>{{ buyerContact.fullName || '-' }}</strong>
                </div>
                <div class="ps-row">
                  <span>Email E-Ticket</span>
                  <strong class="truncate-email">{{ buyerContact.email || '-' }}</strong>
                </div>

                <div class="ps-divider"></div>

                <div class="manifest-list">
                  <div
                    v-for="(p, i) in participants"
                    :key="p.id"
                    class="manifest-item"
                  >
                    <div>
                      <strong>{{ i + 1 }}. {{ p.fullName || `Peserta #${i + 1}` }}</strong>
                      <small>
                        {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Umum 5K' }} &middot;
                        Jersey {{ p.jerseySize }}
                      </small>
                    </div>
                    <span class="mono manifest-price">
                      {{ formatIDR(step1OfferForCategory(p.categoryId ?? 'funrun').unitPrice) }}
                    </span>
                  </div>
                </div>

                <div class="ps-divider"></div>

                <div class="ps-row">
                  <span>Gelombang Tarif</span>
                  <span class="badge badge-coral">{{ step1SummaryWaveTag }}</span>
                </div>
                <div class="ps-row">
                  <span>Biaya Admin</span>
                  <strong class="mono">Rp 0</strong>
                </div>
                <span class="field-hint">
                  Nominal bayar pas sesuai harga tiket. No. ID Pembayaran Unik dibuat otomatis di backend saat lanjut ke tahap pembayaran.
                </span>
                <div class="ps-row ps-total">
                  <span>Total Pas ({{ participants.length }} tiket)</span>
                  <strong class="mono">{{ formatIDR(subtotal) }}</strong>
                </div>
              </div>
            </div>
          </aside>
        </div>

        <div v-else class="card empty-selection-card">
          <strong>Pilih minimal 1 tiket di atas untuk mengisi data peserta</strong>
          <span class="field-hint">
            Anda dapat membeli hingga {{ MAX_TICKETS_PER_ORDER }} tiket dalam sekali pesan (Fun Run
            5K Dewasa dan/atau Kids Dash 1K Anak).
          </span>
        </div>
      </section>
    </template>
    </div>
  </div>
</template>

<style scoped>
.coming-soon-gate {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.gate-hero {
  position: relative;
  overflow: hidden;
  background-color: var(--bg-dark);
  border: 1px solid rgba(134, 239, 172, 0.2);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  color: #ffffff;
  padding: 32px;
}

.is-xmas .gate-hero {
  border-color: rgba(231, 203, 143, 0.34);
  padding-top: 52px;
}

.gate-xmas-tree {
  position: absolute;
  top: 40px;
  right: 84px;
  width: 82px;
  height: 82px;
  opacity: 0.94;
  z-index: 1;
}

.gate-xmas-santa {
  position: absolute;
  top: 48px;
  right: 22px;
  width: 58px;
  height: auto;
  opacity: 0.96;
  z-index: 1;
}

.gate-inner {
  position: relative;
  z-index: 3;
}

@media (max-width: 860px) {
  .gate-xmas-tree,
  .gate-xmas-santa {
    display: none;
  }
}

.gate-inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 14px;
}

.gate-inner h1 {
  color: #ffffff;
  font-size: clamp(1.55rem, 2.8vw, 2.15rem);
  letter-spacing: -0.02em;
}

.gate-desc {
  color: rgba(226, 248, 236, 0.88);
  font-size: 0.95rem;
  max-width: 64ch;
}

.gate-countdown-box {
  width: 100%;
  background: rgba(3, 25, 17, 0.5);
  border: 1px solid rgba(167, 243, 208, 0.22);
  border-radius: 12px;
  padding: 16px 20px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  color: #d1fae5;
}

.gate-countdown-box small {
  color: #a7f3d0;
  font-size: 0.76rem;
}

.gate-countdown {
  font-size: 1.625rem;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #ffffff;
  margin: 4px 0;
}

.gate-preview-prices {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.gate-price-chip {
  background: rgba(255, 255, 255, 0.96);
  border-radius: 10px;
  padding: 12px 16px;
  min-width: 170px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.gate-price-chip span {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.gate-price-chip strong {
  font-size: 0.98rem;
  font-weight: 600;
  color: var(--bg-dark);
}

.gate-chip-rates {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.gate-chip-rates .strike-inline {
  font-size: 0.78rem;
}

.waitlist-card {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.alert-flow-box {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.alert-flow-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.af-step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 0.84rem;
  color: var(--text-secondary);
  line-height: 1.5;
}

.af-step span {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--bg-dark);
  color: #86efac;
  font-weight: 600;
  font-size: 0.74rem;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.active-alert-banner {
  background: #ecfdf5;
  border: 1px solid #86efac;
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.active-alert-banner p {
  margin-top: 6px;
}

.waitlist-form-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}

.waitlist-left-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.waitlist-form,
.waitlist-success {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.waitlist-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.reg-xmas-shell {
  position: relative;
  overflow-x: clip;
  padding-top: 6px;
}

.reg-xmas-header {
  margin-bottom: -4px;
}

.reg-page {
  position: relative;
  z-index: 2;
  padding: 32px 20px 76px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.is-xmas .reg-page {
  padding-top: 28px;
}

/* 2-Step Stepper */
.stepper {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 16px 20px;
}

.is-xmas .stepper {
  border-color: rgba(184, 141, 62, 0.3);
}

.step-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.step-sub {
  display: block;
  font-size: 0.74rem;
  color: var(--text-muted);
  font-weight: 400;
}

.step-circle {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  font-weight: 600;
  background: var(--bg-muted);
  color: var(--text-secondary);
  flex-shrink: 0;
}

.step-item.active {
  color: var(--text-primary);
}

.step-item.active .step-circle {
  background: var(--hero-red);
  color: #ffffff;
}

.is-xmas .step-item.active .step-circle {
  background: var(--season-crimson, #9b2226);
}

.step-item.done {
  color: var(--status-success);
}

.step-item.done .step-circle {
  background: var(--status-success);
  color: #ffffff;
}

.step-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.tier-banner {
  position: relative;
  overflow: hidden;
  padding: 20px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.is-xmas .tier-banner {
  border-color: rgba(184, 141, 62, 0.32);
  background: linear-gradient(135deg, #ffffff 0%, #fbf8f1 100%);
}

.tier-banner-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tier-banner-gift {
  width: 44px;
  height: 44px;
}

.tier-banner h2 {
  margin: 6px 0 4px;
}

.tier-window-pill {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: right;
}

.tier-window-pill small {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.tier-window-pill strong {
  font-size: 0.84rem;
  color: var(--bg-dark);
}

.cat-select-card {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 1.5px solid var(--border-color);
  transition: border-color 0.16s var(--ease-out), box-shadow 0.16s var(--ease-out);
}

.cat-select-card.selected {
  border-color: var(--hero-red);
  box-shadow: var(--shadow-md);
}

.is-xmas .cat-select-card.selected {
  border-color: var(--season-gold, #b88d3e);
}

.cat-select-card.soldout {
  opacity: 0.82;
}

.cat-select-thumb {
  position: relative;
  aspect-ratio: 16 / 8;
  background: var(--bg-dark);
  overflow: hidden;
}

.reg-cat-ornament {
  position: absolute;
  top: 0;
  right: 12px;
  width: 38px;
  height: auto;
  z-index: 2;
}

.cat-select-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
}

.cat-select-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.cat-select-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.cat-badge {
  font-weight: 600;
  font-size: 0.78rem;
  color: var(--hero-red);
}

.cat-sub {
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.cat-select-waves {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.csw-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-secondary);
  padding-bottom: 5px;
  border-bottom: 1px dashed var(--border-strong);
}

.csw-note {
  font-weight: 500;
  color: var(--text-muted);
}

.csw-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.csw-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 0.76rem;
}

.csw-row.is-active {
  background: #ffffff;
  border: 1px solid rgba(13, 110, 66, 0.25);
}

.csw-row.is-paused {
  background: #fffbeb;
  border: 1px dashed #fcd34d;
}

.csw-row.is-paused .csw-name s {
  color: var(--text-muted);
  text-decoration-thickness: 1.5px;
}

.csw-paused-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}

.csw-name {
  color: var(--text-primary);
  font-weight: 500;
}

.csw-name small {
  color: var(--text-muted);
  font-size: 0.7rem;
}

.csw-price-group {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  flex-shrink: 0;
}

.csw-price-group .strike-inline {
  font-size: 0.7rem;
}

.cat-normal-compare {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  margin-left: 4px;
}

.cat-counter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0 4px;
  margin-top: auto;
}

.cat-price-col {
  display: flex;
  flex-direction: column;
}

.cat-price-num {
  font-size: 1.32rem;
  font-weight: 600;
  color: var(--text-primary);
}

.cat-price-col small {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.qty-stepper {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  padding: 4px 8px;
  border-radius: 10px;
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
}

.qty-count {
  min-width: 24px;
  text-align: center;
  font-size: 1rem;
}

.qty-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--text-primary);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.qty-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.cat-meta-foot {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--text-muted);
  border-top: 1px solid var(--border-color);
  padding-top: 10px;
}

.quota-live-pill strong {
  color: var(--bg-dark);
}

.hold-count-text {
  color: #b45309;
  font-weight: 600;
}

.step1-promo-note {
  margin-top: 4px;
  display: inline-block;
  font-size: 0.74rem;
  font-weight: 600;
  color: #065f46;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  padding: 2px 8px;
  border-radius: 6px;
}

.step1-promo-fallback {
  margin-top: 4px;
  display: inline-block;
  font-size: 0.73rem;
  color: #92400e;
  line-height: 1.35;
}

.empty-selection-card {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: center;
}

/* Buyer & Participants Grid */
.bio-layout {
  display: grid;
  grid-template-columns: 1.42fr 0.78fr;
  gap: 24px;
  align-items: start;
}

.passenger-stack {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.multi-pax-notice {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 10px;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  color: #14532d;
  font-size: 0.84rem;
  line-height: 1.5;
}

.multi-pax-notice svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--hero-red);
}

.multi-pax-notice div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.multi-pax-notice span {
  font-size: 0.8rem;
  color: #166534;
}

.buyer-contact-card,
.passenger-card,
.waiver-submit-card {
  position: relative;
  overflow: hidden;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card-section-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.head-icon-wrap {
  width: 40px;
  height: 40px;
  border-radius: 8px;
  background: var(--bg-dark);
  color: #86efac;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.card-section-head h2 {
  font-size: 1.18rem;
  margin: 4px 0;
}

.size-guide-bar {
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.size-guide-bar strong {
  display: block;
  font-size: 0.9rem;
}

.size-chart-dual {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding-top: 8px;
}

.size-chart {
  background: var(--bg-muted);
  border-radius: 10px;
  padding: 12px;
  overflow-x: auto;
}

.size-chart strong {
  font-size: 0.82rem;
  margin-bottom: 6px;
}

.size-chart table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}

.size-chart th,
.size-chart td {
  padding: 6px 8px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
  vertical-align: middle;
}

.size-age-sub {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
  font-weight: 500;
}

.size-guide-note {
  width: 100%;
  margin: 2px 0 0;
  font-size: 0.78rem;
  color: var(--text-muted);
  font-weight: 500;
}

.inline-size-btn {
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--brand-green, #0d6e42);
  font-size: 0.78rem;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
}

.passenger-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.passenger-title-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.passenger-num {
  background: var(--bg-dark);
  color: #86efac;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 6px;
  white-space: nowrap;
}

.passenger-title-row h3 {
  font-size: 1.06rem;
  margin-bottom: 2px;
}

.same-buyer-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--hero-red);
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  padding: 8px 12px;
  border-radius: 8px;
  cursor: pointer;
}

.form-fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.choice-chip {
  min-height: 36px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: #ffffff;
  color: var(--text-secondary);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  transition: background-color 0.16s var(--ease-out), border-color 0.16s var(--ease-out),
    color 0.16s var(--ease-out);
}

.choice-chip:hover {
  border-color: var(--border-strong);
  background: var(--bg-muted);
}

.choice-chip.active {
  background: var(--bg-dark);
  border-color: var(--bg-dark);
  color: #ffffff;
}

.buyer-fields-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 18px;
}

.buyer-name-span {
  grid-column: 1 / -1;
}

.emergency-section {
  background: #edf5f0;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.emergency-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(13, 66, 44, 0.1);
}

.emergency-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.emergency-title-group strong {
  font-size: 0.92rem;
  color: var(--text-primary);
}

.emergency-sub {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.emergency-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.same-emergency-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--text-primary);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}

.emergency-synced-note {
  margin: -4px 0 0;
  font-size: 0.78rem;
  color: var(--hero-red);
  font-weight: 500;
}

.btn-autofill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--hero-red);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.btn-autofill:hover {
  background: #f5faf7;
  border-color: var(--hero-red);
}

.waiver-snk-panel {
  border: 1px solid var(--border-color);
  border-left: 3px solid var(--hero-red);
  background: #f7faf8;
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.waiver-snk-title {
  font-size: 0.86rem;
  font-weight: 600;
  color: var(--text-primary);
}

.waiver-snk-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--text-secondary);
}

.waiver-box {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  background: var(--bg-muted);
  padding: 12px 16px;
  border-radius: 10px;
  font-size: 0.86rem;
  line-height: 1.55;
  cursor: pointer;
}

.waiver-box input {
  margin-top: 4px;
  flex-shrink: 0;
  accent-color: var(--hero-red);
}

.lock-notice-box {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 10px;
  background: #ecfdf5;
  border: 1px solid #86efac;
  color: #14532d;
  font-size: 0.84rem;
  line-height: 1.5;
}

.lock-notice-box svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: #0d6e42;
}

.ticket-war-alert {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  border-radius: 10px;
  background: #fef2f2;
  border: 1px solid #fca5a5;
  color: #991b1b;
  font-size: 0.86rem;
}

.ticket-war-alert svg {
  flex-shrink: 0;
  margin-top: 2px;
}

.ticket-war-alert p {
  margin: 2px 0 4px;
}

.ticket-war-alert small {
  color: #7f1d1d;
  font-size: 0.78rem;
}

.form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.footer-total-inline {
  display: flex;
  flex-direction: column;
}

.footer-total-inline small {
  font-size: 0.76rem;
  color: var(--text-muted);
}

.footer-total-inline strong {
  font-size: 1.25rem;
  color: var(--bg-dark);
}

/* Sticky Sidebar */
.sticky-preview {
  position: sticky;
  top: 88px;
}

.preview-summary {
  position: relative;
  overflow: hidden;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.86rem;
}

.is-xmas .preview-summary {
  border: 1px solid rgba(184, 141, 62, 0.32);
}

.preview-xmas-prop {
  width: 24px;
  height: auto;
}

.manifest-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.95rem;
  color: var(--text-primary);
}

.preview-caption {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.preview-caption span {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.truncate-email {
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.manifest-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.manifest-item {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  background: var(--bg-muted);
  padding: 8px 10px;
  border-radius: 8px;
}

.manifest-item strong {
  display: block;
  font-size: 0.82rem;
}

.manifest-item small {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.manifest-price {
  font-size: 0.8rem;
  font-weight: 600;
  white-space: nowrap;
}

.ps-divider {
  border-top: 1px solid var(--border-color);
  margin: 2px 0;
}

.ps-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}

.ps-total {
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
  font-size: 1.02rem;
}

.strike-inline {
  color: var(--text-muted);
  text-decoration: line-through;
}

/* Step 2: Payment & Upload Proof */
.guard-alert {
  background: #f0fdf4;
  border: 1px solid #86efac;
  color: #14532d;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 16px;
}

.guard-alert-head {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.lookup-switcher {
  background: #f8fafc;
  border: 1px solid var(--border-color);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}

.lookup-switcher-head {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.92rem;
}

.lookup-switcher-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.lookup-status-pill {
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.08);
  font-size: 0.75rem;
  font-weight: 600;
}

.choice-chip.active .lookup-status-pill {
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
}

.pending-grid {
  display: grid;
  grid-template-columns: 1.32fr 0.88fr;
  gap: 24px;
  align-items: start;
}

.checkout-main,
.upload-proof-card {
  position: relative;
  overflow: hidden;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.checkout-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}

.checkout-head h2 {
  margin: 6px 0 4px;
}

.expiry-box {
  background: #fef3c7;
  color: #92400e;
  padding: 8px 16px;
  border-radius: 10px;
  text-align: right;
  border: 1px solid #fcd34d;
}

.is-xmas .expiry-box {
  background: linear-gradient(135deg, #fff8eb 0%, #fef2f2 100%);
  color: #9b2226;
  border-color: rgba(184, 141, 62, 0.45);
}

.expiry-box small {
  display: block;
  font-size: 0.72rem;
  font-weight: 600;
}

.expiry-box strong {
  font-size: 1.25rem;
}

.amount-banner {
  background: var(--bg-dark);
  color: #ffffff;
  padding: 16px 20px;
  border-radius: 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.amount-email-note {
  display: block;
  font-size: 0.75rem;
  color: #a7f3d0;
  margin-top: 2px;
}

.unique-code-inline {
  display: inline-block;
  margin-left: 6px;
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(134, 239, 172, 0.18);
  color: #bbf7d0;
  font-size: 0.75rem;
  font-weight: 600;
}

.amount-right-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.amount-banner strong {
  font-size: 1.35rem;
  color: #dcfce7;
}

.btn-copy-light {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid rgba(167, 243, 208, 0.35);
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.btn-copy-light:hover {
  background: rgba(255, 255, 255, 0.18);
}

.qris-only-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1.5px solid var(--hero-red);
  background: #ecfdf5;
  color: var(--text-primary);
}

.qris-only-header svg {
  color: var(--hero-red);
  flex-shrink: 0;
}

.qris-only-header strong {
  display: block;
  font-size: 0.9rem;
}

.qris-only-header small {
  display: block;
  font-size: 0.76rem;
  color: var(--text-secondary);
}

.payment-detail-box {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pay-steps-list {
  margin: 0;
  padding-left: 20px;
  font-size: 0.83rem;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  gap: 6px;
  line-height: 1.5;
}

.order-mini-manifest {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.manifest-mini-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.84rem;
}

.manifest-mini-items {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.manifest-mini-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  font-size: 0.82rem;
  padding-top: 6px;
  border-top: 1px solid rgba(13, 66, 44, 0.08);
}

/* Proof Upload Card */
.proof-dropzone {
  position: relative;
  border: 2px dashed var(--border-strong);
  border-radius: 12px;
  padding: 24px 16px;
  background: #f8fbf9;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.proof-dropzone:hover {
  border-color: var(--hero-red);
  background: #ecfdf5;
}

.proof-dropzone.has-preview {
  padding: 16px;
  border-style: solid;
  border-color: #86efac;
  background: #f0fdf4;
  cursor: default;
}

.proof-upload-wrap {
  position: relative;
}

.proof-file-input {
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

.proof-pick-btn {
  margin-top: 4px;
}

.proof-drop-icon {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: var(--bg-dark);
  color: #86efac;
  display: grid;
  place-items: center;
}

.proof-thumb {
  width: 100%;
  max-height: 240px;
  object-fit: contain;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: #ffffff;
}

.proof-thumb-meta {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.giveaway-claim-box {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.giveaway-claim-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.giveaway-input-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
}

.giveaway-input-row .input {
  flex: 1;
  min-width: 0;
}

.proof-method-divider {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 500;
  letter-spacing: 0;
}

.proof-method-divider::before,
.proof-method-divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--border-color);
}

.upload-cta {
  width: 100%;
  justify-content: center;
}

.upload-footnote {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--text-muted);
}

.pending-wa-help {
  margin-top: 6px;
  padding-top: 12px;
  border-top: 1px dashed var(--border-color);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

/* Waiting Verification & Rejected/Expired Card */
.voucher-xmas-gift {
  width: 26px;
  height: 26px;
}

.waiting-verification-card {
  position: relative;
  overflow: hidden;
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: 820px;
  margin: 0 auto;
  width: 100%;
}

.wv-badge-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.wv-xmas-bell {
  width: 30px;
  height: 30px;
}

.wv-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.wv-head h2 {
  font-size: 1.42rem;
}

.wv-summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.wv-stat {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wv-stat small {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.wv-stat strong {
  font-size: 0.92rem;
  color: var(--bg-dark);
}

.wv-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.expired-late-upload-box {
  position: relative;
  overflow: hidden;
  background: var(--bg-muted);
  border: 1px solid rgba(16, 185, 129, 0.35);
  border-radius: 12px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.is-xmas .expired-late-upload-box {
  border-color: rgba(184, 141, 62, 0.4);
}

.expired-late-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.expired-late-head h3 {
  font-size: 1.05rem;
}

.expired-lookup-hint {
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.86rem;
  line-height: 1.5;
}

/* Paid E-Ticket & Email Preview */
.paid-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.email-dispatched-banner {
  position: relative;
  overflow: hidden;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.is-xmas .email-dispatched-banner {
  border: 1px solid rgba(184, 141, 62, 0.36);
}

.paid-xmas-wreath {
  width: 28px;
  height: 28px;
}

.edb-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.edb-main h2 {
  font-size: 1.35rem;
  margin-bottom: 4px;
}

.smtp-hint-alert {
  margin-top: 12px;
  padding: 12px 16px;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #fcd34d;
  color: #92400e;
  font-size: 0.82rem;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.paid-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.resend-email-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.resend-email-row .input {
  max-width: 320px;
}

.email-inbox-preview {
  border: 1px solid var(--border-color);
  border-radius: 12px;
  overflow: hidden;
  background: #f8faf9;
}

.eip-meta {
  padding: 12px 16px;
  background: var(--bg-muted);
  border-bottom: 1px solid var(--border-color);
  font-size: 0.82rem;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.eip-attachment-link {
  margin-left: 8px;
  color: var(--hero-red);
  font-weight: 600;
  text-decoration: underline;
}

.eip-frame {
  width: 100%;
  height: 620px;
  border: none;
  background: #f2f7f4;
  display: block;
}

/* Boarding-Pass Style E-Tickets */
.eticket-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.boarding-ticket {
  display: grid;
  grid-template-columns: 1fr 205px;
  overflow: hidden;
  border: 1px solid var(--border-strong);
}

.is-xmas .boarding-ticket {
  border: 1.5px solid rgba(184, 141, 62, 0.42);
  box-shadow: var(--shadow-md);
}

.bt-main {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.bt-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.bt-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--hero-red);
}

.bt-seq {
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted);
}

.bt-holder-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}

.bt-label {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 2px;
}

.bt-holder-name {
  font-size: 1.28rem;
  font-weight: 600;
  letter-spacing: 0;
}

.bt-pnr-box {
  text-align: right;
}

.bt-pnr {
  font-size: 1.15rem;
  color: var(--bg-dark);
  background: var(--bg-muted);
  padding: 4px 12px;
  border-radius: 6px;
}

.voucher-applied-banner {
  padding: 12px 14px;
  border-radius: 10px;
  background: #ecfdf5;
  border: 1px solid #86efac;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bt-info-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  background: var(--bg-muted);
  padding: 12px 16px;
  border-radius: 10px;
}

.bt-info-grid strong {
  font-size: 0.86rem;
  color: var(--text-primary);
}

.bt-footer-note {
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.bt-stub {
  background: #f5faf7;
  border-left: 2px dashed var(--border-strong);
  padding: 20px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.bt-dl-btn {
  width: 100%;
  justify-content: center;
  background: #ffffff;
}

.lookup-bar {
  position: relative;
  overflow: hidden;
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.lookup-title-row {
  display: inline-flex;
  align-items: flex-start;
  gap: 6px;
}

.lookup-title-row .inline-santa-hat {
  margin-top: 2px;
}

.reg-corner-holly {
  position: absolute;
  top: 0;
  right: 0;
  width: 56px;
  height: auto;
  z-index: 1;
}

.inline-santa-hat {
  width: 20px;
  height: auto;
}

.lookup-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lookup-copy strong {
  font-size: 0.9rem;
}

.lookup-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: min(100%, 300px);
  max-width: 440px;
}

.lookup-err {
  width: 100%;
  margin: 0;
}

.sync-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
}

@media print {
  .no-print {
    display: none !important;
  }

  .boarding-ticket {
    break-inside: avoid;
    box-shadow: none;
    border: 1.5px solid #04291d;
    margin-bottom: 16px;
  }
}

@media (max-width: 920px) {
  .bio-layout,
  .pending-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .buyer-fields-grid,
  .size-chart-dual,
  .wv-summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

.bt-info-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .sticky-preview {
    position: static;
  }
}

@media (max-width: 720px) {
  .boarding-ticket {
    grid-template-columns: minmax(0, 1fr);
  }

  .bt-stub {
    border-left: none;
    border-top: 2px dashed var(--border-strong);
  }
}

@media (max-width: 640px) {
  .reg-page {
    padding: 16px 16px 88px;
    gap: 16px;
  }

  .gate-hero {
    padding: 20px;
  }

  .gate-countdown-box {
    padding: 16px;
    gap: 12px;
  }

  .gate-countdown {
    font-size: 1.35rem;
  }

  .gate-preview-prices,
  .alert-flow-steps,
  .buyer-fields-grid,
  .size-chart-dual,
  .wv-summary-grid {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .gate-price-chip {
    min-width: 0;
  }

  .cat-select-body {
    padding: 16px;
  }

  .csw-row {
    align-items: flex-start;
  }

  .csw-name {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .qty-btn {
    width: 40px;
    height: 40px;
  }

  .choice-chip {
    min-height: 40px;
    padding: 8px 12px;
  }

  .emergency-actions {
    width: 100%;
  }

  .same-emergency-toggle {
    min-height: 40px;
    width: 100%;
    justify-content: flex-start;
  }

  .btn-autofill {
    min-height: 40px;
    width: 100%;
    justify-content: center;
  }

  .waitlist-card,
  .buyer-contact-card,
  .passenger-card,
  .waiver-submit-card,
  .checkout-main,
  .upload-proof-card,
  .waiting-verification-card,
  .email-dispatched-banner,
  .bt-main {
    padding: 16px;
    gap: 12px;
  }

  .waitlist-form-head,
  .waitlist-actions,
  .waitlist-left-actions,
  .form-footer,
  .lookup-bar,
  .lookup-controls,
  .sync-status-bar,
  .wv-actions,
  .giveaway-input-row,
  .paid-actions {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
  }

  .bt-pnr-box {
    text-align: left;
  }

  .expiry-box {
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .amount-right-group {
    width: 100%;
    justify-content: space-between;
  }

  .truncate-email {
    max-width: 60%;
  }

  .lookup-controls {
    min-width: 0;
    max-width: none;
  }

  .resend-email-row .input {
    max-width: none;
  }

  .waitlist-actions .btn,
  .waitlist-left-actions .btn,
  .form-footer .btn,
  .lookup-controls .btn,
  .sync-status-bar .btn,
  .wv-actions .btn,
  .paid-actions .btn {
    width: 100%;
  }

  .stepper {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    padding: 12px;
  }

  .tier-banner {
    padding: 16px;
  }

  .eip-frame {
    height: 420px;
  }

.bt-info-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
