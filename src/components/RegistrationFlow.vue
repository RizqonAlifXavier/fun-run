<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  Check,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  Mail,
  Minus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Ticket,
  UserCheck,
  Users,
  X,
} from 'lucide-vue-next'
import QrisCode from '@/components/QrisCode.vue'
import WhatsAppBadge from '@/components/WhatsAppBadge.vue'
import { ADULT_JERSEY_CHART, DEFAULT_EVENT_INFO, KIDS_JERSEY_CHART } from '@/data/defaultConfig'
import { buildETicketEmailHtml } from '@/services/emailTicketService'
import { MAX_TICKETS_PER_ORDER, useFunrunStore } from '@/stores/funrunStore'
import type {
  BankChannelId,
  BloodType,
  BuyerContact,
  Gender,
  JerseySize,
  ParticipantBio,
  RaceCategoryId,
  RegistrationOrder,
} from '@/types/funrun'
import {
  formatCountdown,
  formatDateTimeID,
  formatIDR,
  getCategoryPrice,
  getNormalPrice,
} from '@/utils/pricing'
import {
  downloadAllETicketsPng,
  downloadIndividualETicketPng,
} from '@/utils/eticketDownload'
import {
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeText,
} from '@/utils/security'

const store = useFunrunStore()

const step = ref<1 | 2 | 3>(1)
const showSizeChart = ref(false)
const waiverAccepted = ref(false)

// Airline-style multi-category ticket counters in 1 booking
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
const firstTicketSameAsBuyer = ref(true)

function defaultJerseyFor(catId: RaceCategoryId): JerseySize {
  return catId === 'kiddash' ? 'Kids M' : 'M'
}

function createBlankParticipant(idx: number, catId: RaceCategoryId): ParticipantBio {
  const catObj = store.categories.value.find((c) => c.id === catId)
  return {
    id: `p-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    categoryId: catId,
    categoryName: catObj?.name ?? (catId === 'kiddash' ? 'Kids Dash (Anak-anak)' : 'Fun Run (Dewasa)'),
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

function applyBuyerToFirstParticipant(): void {
  const first = participants.value[0]
  if (!first || !firstTicketSameAsBuyer.value) return
  if (buyerContact.fullName.trim()) {
    first.fullName = buyerContact.fullName
    if (!first.bibName.trim()) {
      first.bibName = sanitizeBibName(buyerContact.fullName)
    }
  }
  first.email = buyerContact.email
  first.phone = buyerContact.phone
}

watch(
  () => [buyerContact.fullName, buyerContact.email, buyerContact.phone, firstTicketSameAsBuyer.value],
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

const fieldErrors = reactive<Record<string, string>>({})
const selectedChannelId = ref<BankChannelId>(
  store.enabledChannels.value[0]?.id ?? 'mandiri_va',
)
const cardLast4 = ref('4242')

const checkoutIdempotencyKey = ref(store.getOrCreateCheckoutIdempotencyKey())
const isSubmittingOrder = ref(false)
const isCheckingStatus = ref(false)
const cooldownSeconds = ref(0)
const submitError = ref('')
const guardAlert = ref('')
const syncFeedback = ref('')
const activeOrderId = ref<string | null>(null)
const createdOrder = computed<RegistrationOrder | null>(() =>
  activeOrderId.value ? store.getOrderById(activeOrderId.value) : null,
)
const copiedVa = ref(false)

// E-Ticket Email Preview & Resend Controls
const showEmailPreview = ref(false)
const showResendBox = ref(false)
const resendEmailInput = ref('')
const resendNotice = ref('')
const isResendingEmail = ref(false)

const orderLookupQuery = ref('')
const orderLookupError = ref('')

let cooldownTimer: number | null = null

function startCooldown(sec: number): void {
  cooldownSeconds.value = sec
  if (cooldownTimer !== null) {
    window.clearInterval(cooldownTimer)
  }
  cooldownTimer = window.setInterval(() => {
    if (cooldownSeconds.value <= 1) {
      cooldownSeconds.value = 0
      if (cooldownTimer !== null) {
        window.clearInterval(cooldownTimer)
        cooldownTimer = null
      }
    } else {
      cooldownSeconds.value -= 1
    }
  }, 1000)
}

onMounted(() => {
  store.sweepExpiredPendingOrders()
  const existingSessionOrder = store.getActiveSessionOrder()
  if (!existingSessionOrder) return

  if (existingSessionOrder.payment.status === 'PAID') {
    activeOrderId.value = existingSessionOrder.orderId
    resendEmailInput.value = existingSessionOrder.buyer.email
    step.value = 3
    return
  }

  if (existingSessionOrder.payment.status === 'PENDING') {
    const notExpired =
      new Date(existingSessionOrder.payment.expiresAt).getTime() > Date.now()
    if (notExpired) {
      activeOrderId.value = existingSessionOrder.orderId
      step.value = 3
      guardAlert.value = `Pemesanan aktif (${existingSessionOrder.bookingCode}) dipulihkan otomatis agar tidak terjadi pembayaran ganda.`
    }
  }
})

const activeTier = computed(() => store.pricingState.value.activeTier)
const totalTickets = computed(() => ticketCounts.funrun + ticketCounts.kiddash)

const subtotal = computed(() => {
  const frPrice = getCategoryPrice(activeTier.value, 'funrun') * ticketCounts.funrun
  const kdPrice = getCategoryPrice(activeTier.value, 'kiddash') * ticketCounts.kiddash
  return frPrice + kdPrice
})

const bookingCategorySummary = computed(() => {
  const parts: string[] = []
  if (ticketCounts.funrun > 0) parts.push(`${ticketCounts.funrun}x Fun Run 5K`)
  if (ticketCounts.kiddash > 0) parts.push(`${ticketCounts.kiddash}x Kids Dash 1K`)
  return parts.join(' + ') || 'Belum ada tiket dipilih'
})

const selectedChannel = computed(
  () =>
    store.enabledChannels.value.find((c) => c.id === selectedChannelId.value) ??
    store.enabledChannels.value[0],
)
const adminFee = computed(() => selectedChannel.value?.adminFee ?? 0)
const grandTotal = computed(() => subtotal.value + adminFee.value)

const paymentRemainingMs = computed(() => {
  if (!createdOrder.value) return 0
  const expiresMs = new Date(createdOrder.value.payment.expiresAt).getTime()
  return Math.max(0, expiresMs - store.nowMs.value)
})

const isPayButtonDisabled = computed(
  () =>
    isSubmittingOrder.value ||
    store.isPaymentLocked.value ||
    cooldownSeconds.value > 0 ||
    createdOrder.value !== null,
)

function jerseySizesFor(catId: RaceCategoryId | undefined): JerseySize[] {
  return catId === 'kiddash'
    ? KIDS_JERSEY_CHART.map((j) => j.size)
    : ADULT_JERSEY_CHART.map((j) => j.size)
}

function adjustCategoryCount(catId: RaceCategoryId, delta: number): void {
  const nextVal = Math.max(0, ticketCounts[catId] + delta)
  const otherCat: RaceCategoryId = catId === 'funrun' ? 'kiddash' : 'funrun'
  if (nextVal + ticketCounts[otherCat] > MAX_TICKETS_PER_ORDER) return
  const maxAvail = store.getAvailableQuota(catId)
  if (delta > 0 && nextVal > maxAvail) return
  ticketCounts[catId] = nextVal
}

function goToStep2(): void {
  if (totalTickets.value < 1) return
  syncParticipantsWithCounts()
  step.value = 2
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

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

function goToStep3(): void {
  if (validateBookingAndParticipants()) {
    step.value = 3
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

async function submitAndCreatePayment(): Promise<void> {
  if (isPayButtonDisabled.value) {
    guardAlert.value =
      'Tombol bayar terkunci sementara untuk mencegah transaksi berulang / saldo terpotong ganda.'
    return
  }
  if (!selectedChannel.value) {
    submitError.value = 'Belum ada kanal pembayaran yang aktif.'
    return
  }

  submitError.value = ''
  guardAlert.value = ''
  isSubmittingOrder.value = true
  startCooldown(5)

  const primaryCat: RaceCategoryId =
    ticketCounts.funrun >= ticketCounts.kiddash ? 'funrun' : 'kiddash'

  try {
    const result = await store.createOrderAndPayment({
      categoryId: primaryCat,
      buyer: { ...buyerContact },
      participants: participants.value,
      waiverAccepted: waiverAccepted.value,
      channel: selectedChannel.value,
      idempotencyKey: checkoutIdempotencyKey.value,
      cardLast4: cardLast4.value,
    })

    activeOrderId.value = result.order.orderId
    resendEmailInput.value = result.order.buyer.email
    syncFeedback.value = ''
    if (result.blockedDuplicate && result.guardMessage) {
      guardAlert.value = result.guardMessage
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } catch (err) {
    submitError.value =
      err instanceof Error ? err.message : 'Gagal memproses transaksi pembayaran.'
  } finally {
    isSubmittingOrder.value = false
  }
}

async function checkPaymentStatusNow(): Promise<void> {
  if (!createdOrder.value || isCheckingStatus.value) return
  isCheckingStatus.value = true
  syncFeedback.value = ''
  try {
    const res = await store.syncOrderPaymentStatus(createdOrder.value.orderId)
    syncFeedback.value = res.message
  } catch (err) {
    syncFeedback.value =
      err instanceof Error ? err.message : 'Gagal menyinkronkan status pembayaran.'
  } finally {
    isCheckingStatus.value = false
  }
}

async function handleResendEmail(): Promise<void> {
  if (!createdOrder.value || isResendingEmail.value) return
  const target = resendEmailInput.value.trim() || createdOrder.value.buyer.email
  if (!isValidEmail(target)) {
    resendNotice.value = 'Masukkan alamat email yang valid.'
    return
  }
  isResendingEmail.value = true
  resendNotice.value = ''
  try {
    const res = await store.resendOrderETicketEmail(createdOrder.value.orderId, target)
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

function lookupExistingOrder(): void {
  orderLookupError.value = ''
  const q = orderLookupQuery.value.trim()
  if (q.length < 4) {
    orderLookupError.value = 'Masukkan Kode Booking, Order ID, email, atau nomor WA.'
    return
  }
  const matches = store.findOrders(q)
  const found = matches[0]
  if (!found) {
    orderLookupError.value =
      'Pemesanan tidak ditemukan. Pastikan Kode Booking, Order ID, email, atau nomor WA sesuai.'
    return
  }
  activeOrderId.value = found.orderId
  resendEmailInput.value = found.buyer.email
  store.saveActiveOrderId(found.orderId)
  guardAlert.value = ''
  syncFeedback.value = `Menampilkan pesanan ${found.bookingCode} (${found.participants.length} tiket).`
  step.value = 3
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function triggerSimulatedWebhook(status: 'PAID' | 'FAILED' | 'EXPIRED'): void {
  if (!createdOrder.value) return
  const res = store.handlePaymentWebhook(createdOrder.value.orderId, status)
  if (res.blocked && res.message) {
    guardAlert.value = res.message
  }
  if (res.order?.buyer.email) {
    resendEmailInput.value = res.order.buyer.email
  }
}

function retryWithNewMethod(): void {
  if (!createdOrder.value || createdOrder.value.payment.status === 'PAID') return
  activeOrderId.value = null
  guardAlert.value = ''
  syncFeedback.value = ''
  checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
}

async function copyVa(va: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(va)
    copiedVa.value = true
    window.setTimeout(() => {
      copiedVa.value = false
    }, 1800)
  } catch {
    copiedVa.value = false
  }
}

function startNewOrder(): void {
  step.value = 1
  ticketCounts.funrun = 1
  ticketCounts.kiddash = 0
  buyerContact.fullName = ''
  buyerContact.email = ''
  buyerContact.phone = ''
  firstTicketSameAsBuyer.value = true
  participants.value = [createBlankParticipant(0, 'funrun')]
  waiverAccepted.value = false
  activeOrderId.value = null
  showEmailPreview.value = false
  showResendBox.value = false
  resendNotice.value = ''
  guardAlert.value = ''
  syncFeedback.value = ''
  submitError.value = ''
  checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
  clearErrors()
}

const bloodOptions: BloodType[] = ['A', 'B', 'AB', 'O', 'Tidak Tahu']
const genderOptions: Gender[] = ['Laki-laki', 'Perempuan']

const activeOrderInstructions = computed<string[]>(() => {
  if (!createdOrder.value) return []
  const ch = store.pgConfig.value.channels.find(
    (c) => c.id === createdOrder.value?.payment.channelId,
  )
  return ch?.instructions ?? []
})

// Coming Soon Waitlist state
const waitlistForm = reactive({
  name: '',
  email: '',
  phone: '',
  categoryId: store.preselectedCategoryId.value as RaceCategoryId,
})
const waitlistError = ref('')
const waitlistSaved = ref(false)

function submitWaitlist(): void {
  try {
    waitlistError.value = ''
    store.addWaitlistEntry({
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
  }
}
</script>

<template>
  <div class="container reg-page">
    <!-- COMING SOON / CLOSED GATE -->
    <section v-if="!store.isSalesOpen.value" class="coming-soon-gate">
      <div class="gate-hero track-surface">
        <div class="gate-inner">
          <span
            class="badge"
            :class="store.effectiveSalesStatus.value === 'COMING_SOON' ? 'badge-lime' : 'badge-danger'"
          >
            <Clock :size="13" />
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
                ? `Pendaftaran untuk acara ${DEFAULT_EVENT_INFO.eventDateLabel} di ${DEFAULT_EVENT_INFO.venue} belum dibuka. Satu pemesan nantinya dapat membeli beberapa tiket sekaligus untuk keluarga/komunitas dan menerima E-Ticket langsung via email.`
                : `Terima kasih atas antusiasme Anda pada ${DEFAULT_EVENT_INFO.brandName} di ${DEFAULT_EVENT_INFO.venue}.`
            }}
          </p>

          <div
            v-if="store.effectiveSalesStatus.value === 'COMING_SOON'"
            class="gate-countdown-box"
          >
            <div>
              <small>Jadwal Pelaksanaan Acara</small>
              <div class="gate-countdown mono">Minggu, 24 Januari 2027</div>
              <small>{{ DEFAULT_EVENT_INFO.venue }} &middot; Penjualan Tiket Coming Soon</small>
            </div>
            <div class="gate-preview-prices">
              <div v-for="cat in store.categories.value" :key="cat.id" class="gate-price-chip">
                <span>{{ cat.name }} &middot; {{ cat.distanceLabel }}</span>
                <strong class="mono">Coming Soon</strong>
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
          <strong>Alur Pemberitahuan Otomatis Saat Tiket Dibuka:</strong>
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
              <Check :size="13" /> Alert Anda Aktif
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
            <Check :size="13" />
            Alert Pengingat Berhasil Dipasang
          </span>
          <h2>Terima kasih, kontak Anda sudah masuk daftar prioritas.</h2>
          <p class="field-hint">
            Saat panitia membuka penjualan tiket <strong>Fun Run 5K</strong> atau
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
            <button type="submit" class="btn btn-primary btn-lg">
              <Bell :size="17" />
              <span>Simpan Pengingat Pembukaan</span>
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

    <template v-else>
      <!-- AIRLINE-STYLE 3-STEP BOOKING BAR -->
      <div class="stepper card no-print">
        <button
          type="button"
          class="step-item"
          :class="{ active: step === 1, done: step > 1 }"
          :disabled="createdOrder !== null"
          @click="createdOrder === null && (step = 1)"
        >
          <span class="step-circle">
            <Check v-if="step > 1" :size="15" />
            <template v-else>1</template>
          </span>
          <div>
            <strong>Pilih Jumlah Tiket</strong>
            <small class="step-sub">Bisa beli banyak &amp; lintas kategori</small>
          </div>
        </button>

        <button
          type="button"
          class="step-item"
          :class="{ active: step === 2, done: step > 2 }"
          :disabled="step < 2 || createdOrder !== null"
          @click="step >= 2 && createdOrder === null && (step = 2)"
        >
          <span class="step-circle">
            <Check v-if="step > 2" :size="15" />
            <template v-else>2</template>
          </span>
          <div>
            <strong>Data Pemesan &amp; Peserta</strong>
            <small class="step-sub">Nama berbeda tiap tiket</small>
          </div>
        </button>

        <div
          class="step-item"
          :class="{ active: step === 3, done: createdOrder?.payment.status === 'PAID' }"
        >
          <span class="step-circle">
            <Check v-if="createdOrder?.payment.status === 'PAID'" :size="15" />
            <template v-else>3</template>
          </span>
          <div>
            <strong>Pembayaran &amp; E-Ticket</strong>
            <small class="step-sub">Otomatis terkirim ke email</small>
          </div>
        </div>
      </div>

      <!-- STEP 1: MULTI-CATEGORY TICKET COUNTER (SEPERTI TIKET PESAWAT: DEWASA + ANAK) -->
      <section v-if="step === 1" class="step-panel">
        <div class="tier-banner card">
          <div>
            <span class="badge badge-lime">{{ activeTier.tag }} Aktif</span>
            <h2>Pilih Kategori &amp; Jumlah Tiket</h2>
            <p class="field-hint">
              Satu pemesan dapat membeli hingga {{ MAX_TICKETS_PER_ORDER }} tiket sekaligus (termasuk
              gabungan dewasa &amp; anak) dengan nama peserta berbeda-beda dalam satu kali bayar.
            </p>
          </div>

          <div class="tier-window-pill">
            <small>Periode Tarif {{ activeTier.name }}</small>
            <strong class="mono">s/d {{ formatDateTimeID(activeTier.endAt) }}</strong>
          </div>
        </div>

        <div class="grid-2">
          <div
            v-for="cat in store.categories.value"
            :key="cat.id"
            class="cat-select-card card"
            :class="{ selected: ticketCounts[cat.id] > 0 }"
          >
            <div class="cat-select-thumb">
              <img :src="cat.imageUrl" :alt="cat.name" loading="lazy" />
            </div>

            <div class="cat-select-body">
              <div class="cat-select-top">
                <span class="cat-badge">{{ cat.audienceLabel }} &middot; {{ cat.distanceLabel }}</span>
                <span v-if="ticketCounts[cat.id] > 0" class="badge badge-lime">
                  {{ ticketCounts[cat.id] }} Tiket Dipilih
                </span>
              </div>

              <h3>{{ cat.name }}</h3>
              <p class="cat-sub">{{ cat.subtitle }}</p>

              <div class="cat-counter-row">
                <div class="cat-price-col">
                  <strong class="cat-price-num mono">
                    {{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}
                  </strong>
                  <small>
                    / tiket
                    <span
                      v-if="getNormalPrice(store.tiers.value, cat.id) > getCategoryPrice(activeTier, cat.id)"
                      class="strike-inline mono"
                    >
                      {{ formatIDR(getNormalPrice(store.tiers.value, cat.id)) }}
                    </span>
                  </small>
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
                <span>Sisa {{ store.getAvailableQuota(cat.id) }} slot</span>
              </div>
            </div>
          </div>
        </div>

        <div class="summary-bar card-elevated">
          <div>
            <div class="field-hint">
              Ringkasan Pilihan: <strong>{{ bookingCategorySummary }}</strong>
              ({{ totalTickets }} peserta)
            </div>
            <div class="summary-total mono">{{ formatIDR(subtotal) }}</div>
          </div>
          <button
            type="button"
            class="btn btn-primary btn-lg"
            :disabled="totalTickets < 1"
            @click="goToStep2"
          >
            <span>Isi Data Pemesan &amp; {{ totalTickets }} Peserta</span>
            <ArrowRight :size="17" />
          </button>
        </div>

        <form class="card lookup-bar" @submit.prevent="lookupExistingOrder">
          <div class="lookup-copy">
            <strong>Sudah memesan tiket? Cek E-Ticket &amp; Status Pembayaran</strong>
            <span class="field-hint">
              Masukkan Kode Booking (contoh: JTR-XXXXXX), Order ID, email pemesan, atau No. WA.
            </span>
          </div>
          <div class="lookup-controls">
            <input
              v-model="orderLookupQuery"
              type="search"
              class="input"
              placeholder="Kode Booking, email, atau No. WA..."
            />
            <button type="submit" class="btn btn-outline">
              <Search :size="15" />
              <span>Cek E-Ticket</span>
            </button>
          </div>
          <p v-if="orderLookupError" class="field-error lookup-err">{{ orderLookupError }}</p>
        </form>
      </section>

      <!-- STEP 2: DATA PEMESAN (PENERIMA EMAIL E-TICKET) + DAFTAR PENUMPANG/PESERTA NAMA BERBEDA -->
      <section v-else-if="step === 2" class="bio-layout">
        <div class="passenger-stack">
          <!-- CARD A: DATA PEMESAN (SEPERTI PEMESAN TIKET PESAWAT) -->
          <div class="card buyer-contact-card">
            <div class="card-section-head">
              <div class="head-icon-wrap">
                <Mail :size="18" />
              </div>
              <div>
                <span class="badge badge-bank">Kontak Utama Pemesan</span>
                <h2>Data Pemesan &amp; Tujuan Pengiriman E-Ticket</h2>
                <p class="field-hint">
                  Seluruh E-Ticket peserta dalam pemesanan ini beserta bukti pembayaran resmi akan
                  dikirimkan otomatis ke alamat email pemesan di bawah ini.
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
                Pastikan ukuran tiap peserta sesuai sebelum melanjutkan ke pembayaran.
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
                <strong>Fun Run 5K (Dewasa)</strong>
                <table>
                  <thead>
                    <tr>
                      <th>Ukuran</th>
                      <th>Lebar Dada</th>
                      <th>Panjang</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in ADULT_JERSEY_CHART" :key="row.size">
                      <td><strong>{{ row.size }}</strong></td>
                      <td>{{ row.chestCm }}</td>
                      <td>{{ row.lengthCm }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div class="size-chart">
                <strong>Kids Dash 1K (Anak-anak)</strong>
                <table>
                  <thead>
                    <tr>
                      <th>Ukuran</th>
                      <th>Lebar Dada</th>
                      <th>Panjang</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in KIDS_JERSEY_CHART" :key="row.size">
                      <td><strong>{{ row.size }}</strong></td>
                      <td>{{ row.chestCm }}</td>
                      <td>{{ row.lengthCm }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <!-- CARD B: DAFTAR TIAP PEMEGANG TIKET (1 KARTU PER PESERTA SEPERTI DATA PENUMPANG) -->
          <div
            v-for="(p, idx) in participants"
            :key="p.id"
            class="card passenger-card"
          >
            <div class="passenger-card-head">
              <div class="passenger-title-row">
                <span class="passenger-num mono">TIKET #{{ idx + 1 }}</span>
                <div>
                  <h3>
                    {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K (Anak-anak)' : 'Fun Run 5K (Dewasa)' }}
                  </h3>
                  <span class="field-hint">
                    Isi identitas peserta pemegang tiket ke-{{ idx + 1 }} (nama dapat berbeda dari
                    pemesan)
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
                    <span>Nama Lengkap Peserta #{{ idx + 1 }} <span class="field-required">*</span></span>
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
                    @input="p.bibName = p.bibName.toUpperCase()"
                  />
                  <span v-if="fieldErrors[`p${idx}_bibName`]" class="field-error">
                    {{ fieldErrors[`p${idx}_bibName`] }}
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
                  <label class="field-label">
                    <span>Email Peserta</span>
                    <small class="field-hint">Opsional (CC E-Ticket)</small>
                  </label>
                  <input
                    v-model="p.email"
                    type="email"
                    class="input"
                    :class="{ 'has-error': fieldErrors[`p${idx}_email`] }"
                    placeholder="Kosongkan jika cukup ke email pemesan"
                  />
                  <span v-if="fieldErrors[`p${idx}_email`]" class="field-error">
                    {{ fieldErrors[`p${idx}_email`] }}
                  </span>
                </div>
              </div>

              <div class="grid-2">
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
                  <label class="field-label"><span>Golongan Darah</span></label>
                  <select v-model="p.bloodType" class="select">
                    <option v-for="bt in bloodOptions" :key="bt" :value="bt">{{ bt }}</option>
                  </select>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>
                    Ukuran Jersey ({{ p.categoryId === 'kiddash' ? 'Anak' : 'Dewasa' }})
                  </span>
                </label>
                <div class="chip-row">
                  <button
                    v-for="sz in jerseySizesFor(p.categoryId)"
                    :key="sz"
                    type="button"
                    class="choice-chip"
                    :class="{ active: p.jerseySize === sz }"
                    @click="p.jerseySize = sz"
                  >
                    {{ sz }}
                  </button>
                </div>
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
                  <button
                    v-if="buyerContact.fullName && buyerContact.phone"
                    type="button"
                    class="btn-autofill"
                    @click="copyBuyerAsEmergency(p)"
                  >
                    <UserCheck :size="14" />
                    <span>Gunakan Kontak Pemesan</span>
                  </button>
                </div>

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
                      placeholder="Contoh: Deden"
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
                    />
                    <span v-if="fieldErrors[`p${idx}_emergencyPhone`]" class="field-error">
                      {{ fieldErrors[`p${idx}_emergencyPhone`] }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- PERNYATAAN & TOMBOL LANJUT -->
          <div class="card waiver-submit-card">
            <label class="waiver-box">
              <input v-model="waiverAccepted" type="checkbox" />
              <span>
                Saya menyatakan seluruh data pemesan dan
                <strong>{{ participants.length }} peserta</strong> di atas benar, serta seluruh
                peserta dalam kondisi sehat untuk mengikuti acara di {{ DEFAULT_EVENT_INFO.venue }}.
              </span>
            </label>
            <span v-if="fieldErrors.waiver" class="field-error">{{ fieldErrors.waiver }}</span>

            <div class="form-footer">
              <button type="button" class="btn btn-outline" @click="step = 1">
                <ArrowLeft :size="16" />
                <span>Ubah Jumlah Tiket</span>
              </button>
              <button type="button" class="btn btn-primary btn-lg" @click="goToStep3">
                <span>Lanjut ke Pembayaran ({{ participants.length }} Tiket)</span>
                <ArrowRight :size="17" />
              </button>
            </div>
          </div>
        </div>

        <!-- STICKY MANIFEST & BOOKING RECAP SIDEBAR -->
        <aside class="bib-preview-col">
          <div class="sticky-preview">
            <div class="preview-summary card-elevated">
              <div class="preview-caption">
                <div class="manifest-title">
                  <Users :size="16" />
                  <strong>Ringkasan Pemesanan</strong>
                </div>
                <span>E-Ticket dikirim otomatis ke email pemesan setelah lunas</span>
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
                      {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Fun Run 5K' }} &middot;
                      Jersey {{ p.jerseySize }}
                    </small>
                  </div>
                  <span class="mono manifest-price">
                    {{ formatIDR(getCategoryPrice(activeTier, p.categoryId ?? 'funrun')) }}
                  </span>
                </div>
              </div>

              <div class="ps-divider"></div>

              <div class="ps-row">
                <span>Gelombang Tarif</span>
                <span class="badge badge-coral">{{ activeTier.tag }}</span>
              </div>
              <div class="ps-row ps-total">
                <span>Subtotal ({{ participants.length }} tiket)</span>
                <strong class="mono">{{ formatIDR(subtotal) }}</strong>
              </div>
            </div>
          </div>
        </aside>
      </section>

      <!-- STEP 3: PEMBAYARAN BANK MANDIRI & PENERBITAN E-TICKET OTOMATIS KE EMAIL -->
      <section v-else-if="step === 3" class="checkout-section">
        <div v-if="guardAlert" class="guard-alert card no-print">
          <div class="guard-alert-head">
            <ShieldCheck :size="18" />
            <strong>Proteksi Pemesanan &amp; Pembayaran Aktif</strong>
          </div>
          <p>{{ guardAlert }}</p>
        </div>

        <!-- STATE A: PILIH METODE PEMBAYARAN -->
        <div v-if="!createdOrder" class="pg-select-layout">
          <div class="card pg-channels-col">
            <div class="pg-col-head">
              <span class="badge badge-bank">
                Official Banking Partner &middot; {{ store.pgConfig.value.partnerBankName }}
              </span>
              <h2>Pilih Metode Pembayaran</h2>
              <p class="field-hint">
                Satu tagihan terpadu untuk <strong>{{ participants.length }} tiket</strong>. Begitu
                pembayaran terverifikasi, E-Ticket resmi langsung dikirim otomatis ke
                <strong>{{ buyerContact.email }}</strong>.
              </p>
            </div>

            <div class="channel-list">
              <label
                v-for="ch in store.enabledChannels.value"
                :key="ch.id"
                class="channel-option"
                :class="{ selected: selectedChannelId === ch.id }"
              >
                <input
                  v-model="selectedChannelId"
                  type="radio"
                  name="bank-channel"
                  :value="ch.id"
                />
                <span class="channel-icon">
                  <QrCode v-if="ch.type === 'QRIS'" :size="18" />
                  <CreditCard v-else-if="ch.type === 'CARD'" :size="18" />
                  <Building2 v-else :size="18" />
                </span>
                <div class="channel-body">
                  <div class="channel-top">
                    <strong>{{ ch.name }}</strong>
                    <span v-if="ch.bankCode.startsWith('MANDIRI')" class="badge badge-lime">
                      Partner Resmi
                    </span>
                  </div>
                  <small class="field-hint">{{ ch.description }}</small>
                </div>
                <div class="channel-fee mono">
                  {{ ch.adminFee === 0 ? 'Gratis Admin' : `+ ${formatIDR(ch.adminFee)}` }}
                </div>
              </label>
            </div>

            <div v-if="selectedChannel?.type === 'CARD'" class="card-sandbox-box">
              <label class="field-label">4 Digit Akhir Kartu</label>
              <input
                v-model="cardLast4"
                type="text"
                maxlength="4"
                class="input mono"
                placeholder="4242"
              />
            </div>

            <p v-if="submitError" class="field-error">{{ submitError }}</p>

            <div class="form-footer">
              <button
                type="button"
                class="btn btn-outline"
                :disabled="isSubmittingOrder"
                @click="step = 2"
              >
                <ArrowLeft :size="16" />
                <span>Ubah Data Peserta</span>
              </button>
              <button
                type="button"
                class="btn btn-primary btn-lg"
                :disabled="isPayButtonDisabled"
                @click="submitAndCreatePayment"
              >
                <template v-if="isSubmittingOrder">Membuat Kode Booking &amp; VA...</template>
                <template v-else-if="cooldownSeconds > 0">
                  Terkunci Anti Double-Pay ({{ cooldownSeconds }}d)
                </template>
                <template v-else>Bayar {{ participants.length }} Tiket ({{ formatIDR(grandTotal) }})</template>
              </button>
            </div>
          </div>

          <aside class="card order-recap-col">
            <h3>Manifest Pemesanan</h3>
            <div class="recap-list">
              <div class="ps-row">
                <span>Pemesan</span>
                <strong>{{ buyerContact.fullName }}</strong>
              </div>
              <div class="ps-row">
                <span>Email Tujuan E-Ticket</span>
                <strong class="truncate-email">{{ buyerContact.email }}</strong>
              </div>
              <div class="ps-row">
                <span>Gelombang Tarif</span>
                <strong>{{ activeTier.name }}</strong>
              </div>
              <div class="ps-row">
                <span>Subtotal ({{ participants.length }} tiket)</span>
                <strong class="mono">{{ formatIDR(subtotal) }}</strong>
              </div>
              <div class="ps-row">
                <span>Biaya Layanan</span>
                <strong class="mono">{{ formatIDR(adminFee) }}</strong>
              </div>
              <div class="ps-row ps-total">
                <span>Total Tagihan</span>
                <strong class="mono">{{ formatIDR(grandTotal) }}</strong>
              </div>
            </div>

            <div class="recap-runners">
              <small>Daftar Pemegang Tiket ({{ participants.length }} orang):</small>
              <div v-for="(p, i) in participants" :key="p.id" class="recap-runner-item">
                <div>
                  <strong>{{ i + 1 }}. {{ p.fullName }}</strong>
                  <div class="field-hint">
                    {{ p.categoryId === 'kiddash' ? 'Kids Dash 1K' : 'Fun Run 5K' }}
                  </div>
                </div>
                <span class="badge badge-neutral">{{ p.bibName }} &middot; {{ p.jerseySize }}</span>
              </div>
            </div>
          </aside>
        </div>

        <!-- STATE B: PEMBAYARAN LUNAS -> E-TICKET RESMI TERBIT & LANGSUNG TERKIRIM KE EMAIL -->
        <div v-else-if="createdOrder.payment.status === 'PAID'" class="paid-view">
          <!-- KONFIRMASI PENGIRIMAN EMAIL OTOMATIS -->
          <div class="email-dispatched-banner card-elevated no-print">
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
                  <Mail :size="13" />
                  {{
                    createdOrder.eticket?.status === 'SENT'
                      ? 'Email E-Ticket Terkirim ke Inbox'
                      : createdOrder.eticket?.status === 'SENDING'
                        ? 'Sedang Mengirim Email...'
                        : 'E-Ticket Siap Diunduh / Dicetak'
                  }}
                </span>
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
                <strong>{{ createdOrder.eticket?.recipientEmail ?? createdOrder.buyer.email }}</strong>
                <template v-if="createdOrder.eticket?.ccEmails?.length">
                  (CC: {{ createdOrder.eticket.ccEmails.join(', ') }})
                </template>
              </p>

              <div
                v-if="createdOrder.eticket && createdOrder.eticket.status !== 'SENT' && createdOrder.eticket.status !== 'SENDING'"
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
                <Download :size="15" />
                <span>
                  {{
                    createdOrder.participants.length > 1
                      ? `Download Semua E-Ticket (${createdOrder.participants.length} Tiket)`
                      : 'Download E-Ticket (PNG)'
                  }}
                </span>
              </button>
              <button type="button" class="btn btn-dark btn-sm" @click="printETickets">
                <Printer :size="15" />
                <span>Cetak / PDF</span>
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="showEmailPreview = !showEmailPreview"
              >
                <Eye :size="15" />
                <span>{{ showEmailPreview ? 'Tutup Preview Email' : 'Lihat Email Terkirim' }}</span>
              </button>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="showResendBox = !showResendBox"
              >
                <Send :size="15" />
                <span>Kirim Ulang Email</span>
              </button>
              <button type="button" class="btn btn-outline btn-sm" @click="startNewOrder">
                <span>Pesan Tiket Baru</span>
              </button>
            </div>

            <!-- PANEL KIRIM ULANG / FORWARD KE EMAIL LAIN -->
            <form
              v-if="showResendBox"
              class="resend-email-row"
              @submit.prevent="handleResendEmail"
            >
              <input
                v-model="resendEmailInput"
                type="email"
                class="input"
                placeholder="Masukkan alamat email tujuan..."
              />
              <button type="submit" class="btn btn-primary btn-sm" :disabled="isResendingEmail">
                <Send :size="14" />
                <span>{{ isResendingEmail ? 'Mengirim...' : 'Kirim E-Ticket Sekarang' }}</span>
              </button>
              <span v-if="resendNotice" class="field-hint">{{ resendNotice }}</span>
            </form>

            <!-- PREVIEW EMAIL E-TICKET YANG MASUK KE INBOX PEMESAN -->
            <div v-if="showEmailPreview" class="email-inbox-preview">
              <div class="eip-meta">
                <div>
                  <strong>Subjek:</strong> {{ createdOrder.eticket?.subject }}
                </div>
                <div>
                  <strong>Kepada:</strong> {{ createdOrder.eticket?.recipientEmail ?? createdOrder.buyer.email }}
                  <span v-if="createdOrder.eticket?.sentAt" class="mono">
                    &middot; {{ formatDateTimeID(createdOrder.eticket.sentAt) }}
                  </span>
                </div>
              </div>
              <iframe
                class="eip-frame"
                title="Preview Email E-Ticket"
                sandbox=""
                :srcdoc="buildETicketEmailHtml(createdOrder)"
              />
            </div>
          </div>

          <!-- LEMBAR E-TICKET INDIVIDU PER NAMA PESERTA (BOARDING PASS STYLE) -->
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
                    <strong>Pengambilan Race Pack (Jersey &amp; BIB Fisik):</strong>
                    {{ DEFAULT_EVENT_INFO.racePackLocation }}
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

        <!-- STATE C: MENUNGGU PEMBAYARAN / GAGAL / EXPIRED -->
        <div v-else class="pending-grid">
          <div class="card checkout-main">
            <div class="checkout-head">
              <div>
                <span
                  class="badge"
                  :class="
                    createdOrder.payment.status === 'PENDING' ? 'badge-warning' : 'badge-danger'
                  "
                >
                  STATUS: {{ createdOrder.payment.status }}
                </span>
                <h2>{{ createdOrder.payment.channelName }}</h2>
                <p class="field-hint">
                  Kode Booking <strong class="mono">{{ createdOrder.bookingCode }}</strong> &middot;
                  Order <strong class="mono">{{ createdOrder.orderId }}</strong> ({{
                    createdOrder.participants.length
                  }}
                  tiket)
                </p>
              </div>
              <div v-if="createdOrder.payment.status === 'PENDING'" class="expiry-box">
                <small>Batas Pembayaran</small>
                <strong class="mono">{{ formatCountdown(paymentRemainingMs) }}</strong>
              </div>
            </div>

            <div class="amount-banner">
              <div>
                <span>Total Tagihan ({{ createdOrder.participants.length }} Tiket)</span>
                <small class="amount-email-note">
                  E-Ticket akan dikirim otomatis ke {{ createdOrder.buyer.email }}
                </small>
              </div>
              <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>
            </div>

            <div v-if="createdOrder.payment.vaNumber" class="va-box">
              <div>
                <small>
                  Nomor Virtual Account ({{ createdOrder.payment.bankCode }})
                  <template v-if="createdOrder.payment.billerCode">
                    &middot; Kode Biller:
                    <strong class="mono">{{ createdOrder.payment.billerCode }}</strong>
                  </template>
                </small>
                <div class="va-number mono">{{ createdOrder.payment.vaNumber }}</div>
              </div>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                @click="copyVa(createdOrder.payment.vaNumber)"
              >
                <Check v-if="copiedVa" :size="14" />
                <Copy v-else :size="14" />
                <span>{{ copiedVa ? 'Tersalin' : 'Salin No. VA' }}</span>
              </button>
            </div>

            <div v-if="activeOrderInstructions.length > 0" class="emergency-section">
              <strong>Panduan Pembayaran ({{ createdOrder.payment.channelName }}):</strong>
              <ol class="field-hint" style="margin: 0; padding-left: 18px">
                <li v-for="ins in activeOrderInstructions" :key="ins">{{ ins }}</li>
              </ol>
            </div>

            <div v-if="createdOrder.payment.qrisPayload" class="qris-center">
              <QrisCode
                :payload="createdOrder.payment.qrisPayload"
                merchant-name="JTOWN SUPERHERO RUN 2027"
              />
            </div>

            <div v-if="createdOrder.payment.cardMasked" class="va-box">
              <div>
                <small>Pembayaran Kartu</small>
                <div class="va-number mono">{{ createdOrder.payment.cardMasked }}</div>
              </div>
              <span class="badge badge-bank">Terproteksi</span>
            </div>

            <div class="sync-status-bar">
              <button
                type="button"
                class="btn btn-outline btn-sm"
                :disabled="isCheckingStatus"
                @click="checkPaymentStatusNow"
              >
                <RefreshCw :size="14" />
                <span>
                  {{
                    isCheckingStatus
                      ? 'Mengecek ke Sistem Bank...'
                      : 'Cek / Sinkronkan Status Pembayaran'
                  }}
                </span>
              </button>

              <button
                v-if="createdOrder.payment.status !== 'PENDING'"
                type="button"
                class="btn btn-primary btn-sm"
                @click="retryWithNewMethod"
              >
                <span>Buat Ulang Pembayaran / Ganti Metode</span>
              </button>
            </div>

            <p v-if="syncFeedback" class="field-hint">{{ syncFeedback }}</p>
          </div>

          <aside v-if="store.pgConfig.value.mode === 'sandbox'" class="card simulator-card">
            <span class="badge badge-bank">Mode Sandbox Pengujian</span>
            <h3>Simulasi Callback SNAP BI</h3>
            <p class="field-hint">
              Klik tombol di bawah untuk menyimulasikan pembayaran lunas di Bank Mandiri dan melihat
              penerbitan E-Ticket otomatis ke <strong>{{ createdOrder.buyer.email }}</strong>.
            </p>

            <div class="sim-action-stack">
              <button
                type="button"
                class="btn btn-primary btn-lg"
                :disabled="createdOrder.payment.status !== 'PENDING'"
                @click="triggerSimulatedWebhook('PAID')"
              >
                <Check :size="17" />
                <span>Simulasikan Bayar Berhasil</span>
              </button>
              <button
                type="button"
                class="btn btn-outline"
                :disabled="createdOrder.payment.status !== 'PENDING'"
                @click="triggerSimulatedWebhook('FAILED')"
              >
                <X :size="16" />
                <span>Simulasikan Pembayaran Gagal</span>
              </button>
              <button
                type="button"
                class="btn btn-outline"
                :disabled="createdOrder.payment.status !== 'PENDING'"
                @click="triggerSimulatedWebhook('EXPIRED')"
              >
                <Clock :size="16" />
                <span>Simulasikan Tagihan Kedaluwarsa</span>
              </button>
            </div>
          </aside>

          <aside v-else class="card simulator-card">
            <span class="badge badge-bank">Verifikasi Otomatis SNAP BI</span>
            <h3>Pengiriman E-Ticket Otomatis</h3>
            <p class="field-hint">
              Segera setelah pembayaran terverifikasi oleh Bank Mandiri, E-Ticket untuk seluruh
              <strong>{{ createdOrder.participants.length }} peserta</strong> akan otomatis dikirim
              ke <strong>{{ createdOrder.buyer.email }}</strong> dan ditampilkan di layar ini.
            </p>
            <WhatsAppBadge label="Bantuan Pembayaran via WA" />
          </aside>
        </div>
      </section>
    </template>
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
  background: linear-gradient(135deg, #04291d 0%, #073d2b 65%, #094934 100%) !important;
  border: 1px solid rgba(134, 239, 172, 0.2);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  color: #ffffff !important;
  padding: 32px;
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
  color: #ffffff !important;
  font-size: clamp(1.55rem, 2.8vw, 2.15rem);
  letter-spacing: -0.03em;
}

.gate-desc {
  color: rgba(226, 248, 236, 0.88) !important;
  font-size: 0.95rem;
  max-width: 64ch;
}

.gate-countdown-box {
  width: 100%;
  background: rgba(3, 25, 17, 0.5);
  border: 1px solid rgba(167, 243, 208, 0.22);
  border-radius: 12px;
  padding: 18px 20px;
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
  font-size: 1.65rem;
  font-weight: 700;
  letter-spacing: -0.025em;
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
  padding: 11px 16px;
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

.waitlist-card {
  padding: 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.alert-flow-box {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px 18px;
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
  padding: 14px 16px;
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

.reg-page {
  padding: 32px 20px 76px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

/* Airline Stepper */
.stepper {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 14px 18px;
}

.step-item {
  display: flex;
  align-items: center;
  gap: 11px;
  background: transparent;
  border: none;
  padding: 4px;
  color: var(--text-muted);
  font-size: 0.88rem;
  cursor: pointer;
  text-align: left;
}

.step-item:disabled {
  cursor: default;
}

.step-sub {
  display: block;
  font-size: 0.73rem;
  color: var(--text-muted);
  font-weight: 400;
}

.step-circle {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  font-weight: 700;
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
  padding: 20px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.tier-banner h2 {
  margin: 6px 0 4px;
}

.tier-window-pill {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 10px 14px;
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
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.cat-select-card.selected {
  border-color: var(--hero-red);
  box-shadow: var(--shadow-md);
}

.cat-select-thumb {
  aspect-ratio: 16 / 8.5;
  background: var(--bg-dark);
  overflow: hidden;
}

.cat-select-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
}

.cat-select-body {
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
}

.cat-select-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.cat-badge {
  font-weight: 600;
  font-size: 0.78rem;
  color: var(--hero-red);
}

.cat-sub {
  font-size: 0.88rem;
  color: var(--text-secondary);
}

.cat-counter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0 6px;
  margin-top: auto;
}

.cat-price-col {
  display: flex;
  flex-direction: column;
}

.cat-price-num {
  font-size: 1.35rem;
  font-weight: 700;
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
  padding: 5px 8px;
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
  border-radius: 7px;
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

.summary-bar {
  padding: 18px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.summary-total {
  font-size: 1.5rem;
  font-weight: 700;
}

/* Step 2: Booker + Passenger Stack */
.bio-layout {
  display: grid;
  grid-template-columns: 1.42fr 0.78fr;
  gap: 24px;
  align-items: start;
}

.passenger-stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.buyer-contact-card,
.passenger-card,
.waiver-submit-card {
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
  width: 38px;
  height: 38px;
  border-radius: 9px;
  background: var(--bg-dark);
  color: #86efac;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.card-section-head h2 {
  font-size: 1.18rem;
  margin: 5px 0 4px;
}

.size-guide-bar {
  padding: 14px 20px;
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
  padding: 5px 8px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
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
  font-size: 0.74rem;
  font-weight: 700;
  padding: 5px 10px;
  border-radius: 7px;
  white-space: nowrap;
}

.passenger-title-row h3 {
  font-size: 1.06rem;
  margin-bottom: 2px;
}

.same-buyer-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--hero-red);
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  padding: 6px 11px;
  border-radius: 8px;
  cursor: pointer;
}

.form-fields {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.choice-chip {
  padding: 7px 13px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: #ffffff;
  color: var(--text-secondary);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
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

.grid-3-tight {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.emergency-section {
  background: #edf5f0;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 18px 20px;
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

.btn-autofill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--hero-red);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.btn-autofill:hover {
  background: #f5faf7;
  border-color: var(--hero-red);
}

.smtp-hint-alert {
  margin-top: 10px;
  padding: 11px 14px;
  border-radius: 9px;
  background: #fffbeb;
  border: 1px solid #fcd34d;
  color: #92400e;
  font-size: 0.82rem;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.waiver-box {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  background: var(--bg-muted);
  padding: 12px 14px;
  border-radius: 10px;
  font-size: 0.86rem;
  cursor: pointer;
}

.waiver-box input {
  margin-top: 3px;
}

.form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border-color);
}

/* Sticky Manifest Sidebar */
.sticky-preview {
  position: sticky;
  top: 88px;
}

.preview-summary {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.86rem;
}

.manifest-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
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
  font-size: 1.04rem;
}

/* Step 3: Payment & Boarding-Pass E-Ticket */
.guard-alert {
  background: #f0fdf4;
  border: 1px solid #86efac;
  color: #14532d;
  padding: 14px 18px;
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

.pg-select-layout,
.pending-grid {
  display: grid;
  grid-template-columns: 1.35fr 0.85fr;
  gap: 24px;
  align-items: start;
}

.pg-channels-col,
.order-recap-col,
.checkout-main,
.simulator-card {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pg-col-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.pg-col-head h2 {
  margin: 0;
}

.channel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.channel-option {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border: 1.5px solid var(--border-color);
  border-radius: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.channel-option.selected {
  border-color: var(--hero-red);
  background: var(--bg-muted);
}

.channel-icon {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  background: var(--bg-muted);
  color: var(--bg-dark);
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.channel-option.selected .channel-icon {
  background: var(--bg-dark);
  color: #ffffff;
}

.channel-body {
  flex: 1;
}

.channel-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.channel-fee {
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary);
}

.card-sandbox-box {
  background: var(--bg-muted);
  padding: 14px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.recap-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.88rem;
}

.strike-inline {
  color: var(--text-muted);
  text-decoration: line-through;
}

.recap-runners {
  border-top: 1px dashed var(--border-strong);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.recap-runner-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.83rem;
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
  padding: 8px 14px;
  border-radius: 10px;
  text-align: right;
}

.expiry-box small {
  display: block;
  font-size: 0.72rem;
  font-weight: 600;
}

.expiry-box strong {
  font-size: 1.15rem;
}

.amount-banner {
  background: var(--bg-dark);
  color: #ffffff;
  padding: 16px 18px;
  border-radius: 12px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.amount-email-note {
  display: block;
  font-size: 0.75rem;
  color: #a7f3d0;
  margin-top: 2px;
}

.amount-banner strong {
  font-size: 1.35rem;
  color: #dcfce7;
}

.va-box {
  background: var(--bg-muted);
  border: 1.5px dashed var(--border-strong);
  border-radius: 12px;
  padding: 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.va-number {
  font-size: 1.45rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  margin-top: 4px;
}

.qris-center {
  display: flex;
  justify-content: center;
  padding: 6px 0;
}

.sim-action-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Paid E-Ticket & Email Preview */
.paid-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.email-dispatched-banner {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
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
  gap: 3px;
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

.bt-main {
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.bt-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
}

.bt-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.78rem;
  font-weight: 700;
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
  font-size: 1.32rem;
  letter-spacing: -0.02em;
}

.bt-pnr-box {
  text-align: right;
}

.bt-pnr {
  font-size: 1.15rem;
  color: var(--bg-dark);
  background: var(--bg-muted);
  padding: 3px 10px;
  border-radius: 6px;
}

.bt-info-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  background: var(--bg-muted);
  padding: 12px 14px;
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
  padding: 18px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.bt-dl-btn {
  width: 100%;
  justify-content: center;
  background: #ffffff;
}

.lookup-bar {
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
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
  padding-top: 8px;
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
  .pg-select-layout,
  .pending-grid {
    grid-template-columns: 1fr;
  }

  .grid-3-tight,
  .buyer-fields-grid,
  .size-chart-dual {
    grid-template-columns: 1fr;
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
    grid-template-columns: 1fr;
  }

  .bt-stub {
    border-left: none;
    border-top: 2px dashed var(--border-strong);
  }
}

@media (max-width: 640px) {
  .reg-page {
    padding: 20px 14px 86px;
    gap: 16px;
  }

  .gate-hero {
    padding: 20px;
  }

  .gate-countdown-box {
    padding: 14px;
    gap: 12px;
  }

  .gate-countdown {
    font-size: 1.35rem;
  }

  .gate-preview-prices,
  .alert-flow-steps {
    width: 100%;
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .gate-price-chip {
    min-width: 0;
  }

  .waitlist-card,
  .buyer-contact-card,
  .passenger-card,
  .waiver-submit-card {
    padding: 18px;
    gap: 14px;
  }

  .waitlist-form-head,
  .waitlist-actions,
  .waitlist-left-actions,
  .form-footer,
  .lookup-bar,
  .lookup-controls,
  .sync-status-bar {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
  }

  .waitlist-actions .btn,
  .waitlist-left-actions .btn,
  .form-footer .btn,
  .lookup-controls .btn,
  .sync-status-bar .btn {
    width: 100%;
  }

  .stepper {
    grid-template-columns: 1fr;
    gap: 8px;
    padding: 12px;
  }

  .tier-banner,
  .summary-bar {
    padding: 16px;
  }

  .bt-info-grid {
    grid-template-columns: 1fr;
  }
}
</style>
