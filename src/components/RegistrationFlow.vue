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
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-vue-next'
import QrisCode from '@/components/QrisCode.vue'
import WhatsAppBadge from '@/components/WhatsAppBadge.vue'
import { ADULT_JERSEY_CHART, DEFAULT_EVENT_INFO, KIDS_JERSEY_CHART } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import type {
  BankChannelId,
  BloodType,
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
  isValidEmail,
  isValidIndonesianPhone,
  sanitizeBibName,
  sanitizeText,
} from '@/utils/security'

const store = useFunrunStore()

const step = ref<1 | 2 | 3>(1)
const selectedCategoryId = ref<RaceCategoryId>(store.preselectedCategoryId.value)
const quantity = ref<number>(1)
const activeParticipantIdx = ref<number>(0)
const showSizeChart = ref(false)
const waiverAccepted = ref(false)

function defaultJerseyFor(catId: RaceCategoryId): JerseySize {
  return catId === 'kiddash' ? 'Kids M' : 'M'
}

function createBlankParticipant(idx: number, catId: RaceCategoryId): ParticipantBio {
  return {
    id: `p-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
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

const participants = ref<ParticipantBio[]>([
  createBlankParticipant(0, selectedCategoryId.value),
])
const fieldErrors = reactive<Record<string, string>>({})
const selectedChannelId = ref<BankChannelId>(
  store.enabledChannels.value[0]?.id ?? 'mandiri_va',
)
const cardLast4 = ref('4242')

const checkoutIdempotencyKey = ref(store.getOrCreateCheckoutIdempotencyKey())
const isSubmittingOrder = ref(false)
const cooldownSeconds = ref(0)
const submitError = ref('')
const guardAlert = ref('')
const createdOrder = ref<RegistrationOrder | null>(null)
const copiedVa = ref(false)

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
  const existingSessionOrder = store.getActiveSessionOrder()
  if (existingSessionOrder && existingSessionOrder.payment.status === 'PENDING') {
    const notExpired =
      new Date(existingSessionOrder.payment.expiresAt).getTime() > Date.now()
    if (notExpired) {
      createdOrder.value = existingSessionOrder
      selectedCategoryId.value = existingSessionOrder.categoryId
      step.value = 3
      guardAlert.value = `Transaksi aktif (${existingSessionOrder.orderId}) dipulihkan otomatis agar tidak terjadi pembayaran ganda.`
    }
  }
})

watch(
  () => store.preselectedCategoryId.value,
  (val) => {
    if (step.value === 1) {
      selectedCategoryId.value = val
    }
  },
)

watch(selectedCategoryId, (newCat) => {
  const validSizes =
    newCat === 'kiddash'
      ? KIDS_JERSEY_CHART.map((j) => j.size as JerseySize)
      : ADULT_JERSEY_CHART.map((j) => j.size as JerseySize)

  for (const p of participants.value) {
    if (!validSizes.includes(p.jerseySize)) {
      p.jerseySize = defaultJerseyFor(newCat)
    }
    if (newCat === 'kiddash' && p.birthDate.startsWith('199')) {
      p.birthDate = '2018-06-15'
    } else if (newCat === 'funrun' && p.birthDate.startsWith('201')) {
      p.birthDate = '1996-01-15'
    }
  }
})

watch(quantity, (newQty) => {
  const safeQty = Math.min(5, Math.max(1, newQty))
  while (participants.value.length < safeQty) {
    participants.value.push(
      createBlankParticipant(participants.value.length, selectedCategoryId.value),
    )
  }
  if (participants.value.length > safeQty) {
    participants.value.splice(safeQty)
  }
  if (activeParticipantIdx.value >= participants.value.length) {
    activeParticipantIdx.value = Math.max(0, participants.value.length - 1)
  }
})

const selectedCategory = computed(
  () =>
    store.categories.value.find((c) => c.id === selectedCategoryId.value) ??
    store.categories.value[0]!,
)

const activeTier = computed(() => store.pricingState.value.activeTier)
const unitPrice = computed(() => getCategoryPrice(activeTier.value, selectedCategoryId.value))
const normalUnitPrice = computed(() =>
  getNormalPrice(store.tiers.value, selectedCategoryId.value),
)
const subtotal = computed(() => unitPrice.value * participants.value.length)

const selectedChannel = computed(
  () =>
    store.enabledChannels.value.find((c) => c.id === selectedChannelId.value) ??
    store.enabledChannels.value[0],
)
const adminFee = computed(() => selectedChannel.value?.adminFee ?? 0)
const grandTotal = computed(() => subtotal.value + adminFee.value)

const currentParticipant = computed<ParticipantBio | undefined>(
  () => participants.value[activeParticipantIdx.value],
)

const availableJerseySizes = computed<JerseySize[]>(() =>
  selectedCategoryId.value === 'kiddash'
    ? KIDS_JERSEY_CHART.map((j) => j.size)
    : ADULT_JERSEY_CHART.map((j) => j.size),
)

const activeSizeChart = computed(() =>
  selectedCategoryId.value === 'kiddash' ? KIDS_JERSEY_CHART : ADULT_JERSEY_CHART,
)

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

function changeQuantity(delta: number): void {
  quantity.value = Math.min(5, Math.max(1, quantity.value + delta))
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

function validateParticipants(): boolean {
  clearErrors()
  let firstInvalidIdx = -1

  participants.value.forEach((p, idx) => {
    const prefix = `p${idx}_`
    p.fullName = sanitizeText(p.fullName, 80)
    p.bibName = sanitizeBibName(p.bibName)
    p.emergencyName = sanitizeText(p.emergencyName, 80)

    if (p.fullName.length < 3) {
      fieldErrors[`${prefix}fullName`] = 'Nama lengkap minimal 3 karakter.'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (!p.bibName) {
      fieldErrors[`${prefix}bibName`] = 'Nama Hero di BIB wajib diisi (maks 14 karakter).'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (!isValidEmail(p.email)) {
      fieldErrors[`${prefix}email`] = 'Format email tidak valid.'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (!isValidIndonesianPhone(p.phone)) {
      fieldErrors[`${prefix}phone`] = 'Nomor WhatsApp tidak valid (contoh: 0812xxxxxxxx).'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (!p.birthDate) {
      fieldErrors[`${prefix}birthDate`] = 'Tanggal lahir wajib diisi.'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (p.emergencyName.length < 2) {
      fieldErrors[`${prefix}emergencyName`] =
        selectedCategoryId.value === 'kiddash'
          ? 'Nama Orang Tua / Wali wajib diisi.'
          : 'Nama kontak darurat wajib diisi.'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
    if (!isValidIndonesianPhone(p.emergencyPhone)) {
      fieldErrors[`${prefix}emergencyPhone`] = 'Nomor HP darurat tidak valid (contoh: 0813xxxxxxxx).'
      if (firstInvalidIdx === -1) firstInvalidIdx = idx
    }
  })

  if (!waiverAccepted.value) {
    fieldErrors.waiver = 'Setujui pernyataan peserta sebelum melanjutkan ke pembayaran.'
  }

  if (firstInvalidIdx !== -1) {
    activeParticipantIdx.value = firstInvalidIdx
  }

  return Object.keys(fieldErrors).length === 0
}

function goToStep3(): void {
  if (validateParticipants()) {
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

  try {
    const result = await store.createOrderAndPayment({
      categoryId: selectedCategoryId.value,
      participants: participants.value,
      waiverAccepted: waiverAccepted.value,
      channel: selectedChannel.value,
      idempotencyKey: checkoutIdempotencyKey.value,
      cardLast4: cardLast4.value,
    })

    createdOrder.value = result.order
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

function triggerSimulatedWebhook(status: 'PAID' | 'FAILED' | 'EXPIRED'): void {
  if (!createdOrder.value) return
  const res = store.handlePaymentWebhook(createdOrder.value.orderId, status)
  if (res.blocked && res.message) {
    guardAlert.value = res.message
  }
  if (res.order) {
    createdOrder.value = res.order
  }
}

function retryWithNewMethod(): void {
  if (!createdOrder.value || createdOrder.value.payment.status === 'PAID') return
  createdOrder.value = null
  guardAlert.value = ''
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
  quantity.value = 1
  participants.value = [createBlankParticipant(0, selectedCategoryId.value)]
  activeParticipantIdx.value = 0
  waiverAccepted.value = false
  createdOrder.value = null
  guardAlert.value = ''
  submitError.value = ''
  checkoutIdempotencyKey.value = store.rotateCheckoutIdempotencyKey()
  clearErrors()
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

const activeOrderInstructions = computed<string[]>(() => {
  if (!createdOrder.value) return []
  const ch = store.pgConfig.value.channels.find(
    (c) => c.id === createdOrder.value?.payment.channelId,
  )
  return ch?.instructions ?? []
})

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
              ? `Pendaftaran untuk acara ${DEFAULT_EVENT_INFO.eventDateLabel} di ${DEFAULT_EVENT_INFO.venue} belum dibuka. Daftarkan kontak Anda untuk menerima pengingat pertama saat tiket mulai dijual.`
              : `Terima kasih atas antusiasme Anda pada ${DEFAULT_EVENT_INFO.brandName} di ${DEFAULT_EVENT_INFO.venue}.`
          }}
        </p>

        <div
          v-if="store.effectiveSalesStatus.value === 'COMING_SOON'"
          class="gate-countdown-box"
        >
          <div>
            <small>Jadwal Pelaksanaan Acara</small>
            <div class="gate-countdown mono">
              Minggu, 24 Januari 2027
            </div>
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
        <!-- FLOW PENJELASAN REMINDER / ALERT -->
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
                  {{ cat.name }}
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
      <!-- BREATHABLE 3-STEP PROGRESS BAR -->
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
          <strong>Pilih Tiket</strong>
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
          <strong>Isi Biodata BIB</strong>
        </button>

        <div
          class="step-item"
          :class="{ active: step === 3, done: createdOrder?.payment.status === 'PAID' }"
        >
          <span class="step-circle">
            <Check v-if="createdOrder?.payment.status === 'PAID'" :size="15" />
            <template v-else>3</template>
          </span>
          <strong>Pembayaran &amp; Konfirmasi</strong>
        </div>
      </div>

      <!-- STEP 1: PILIH TIKET -->
      <section v-if="step === 1" class="step-panel">
        <div class="tier-banner card">
          <div>
            <span class="badge badge-lime">{{ activeTier.tag }} Aktif</span>
            <h2>{{ activeTier.name }}</h2>
            <p class="field-hint">
              Berlaku {{ formatDateTimeID(activeTier.startAt) }} sampai
              {{ formatDateTimeID(activeTier.endAt) }}
            </p>
          </div>

          <div class="qty-stepper-wrap">
            <span class="field-label">Jumlah Tiket</span>
            <div class="qty-stepper">
              <button
                type="button"
                class="qty-btn"
                :disabled="quantity <= 1"
                aria-label="Kurangi jumlah tiket"
                @click="changeQuantity(-1)"
              >
                <Minus :size="16" />
              </button>
              <strong class="mono">{{ quantity }} Peserta</strong>
              <button
                type="button"
                class="qty-btn"
                :disabled="quantity >= 5"
                aria-label="Tambah jumlah tiket"
                @click="changeQuantity(1)"
              >
                <Plus :size="16" />
              </button>
            </div>
          </div>
        </div>

        <div class="grid-2">
          <button
            v-for="cat in store.categories.value"
            :key="cat.id"
            type="button"
            class="cat-select-card card"
            :class="{ selected: selectedCategoryId === cat.id }"
            @click="selectedCategoryId = cat.id"
          >
            <div class="cat-select-thumb">
              <img
                :src="cat.imageUrl"
                :alt="cat.name"
                loading="lazy"
              />
            </div>
            <div class="cat-select-body">
              <div class="cat-select-top">
                <span class="cat-badge">{{ cat.audienceLabel }} | {{ cat.distanceLabel }}</span>
                <span v-if="selectedCategoryId === cat.id" class="badge badge-coral">
                  <Check :size="12" /> Dipilih
                </span>
              </div>
              <h3>{{ cat.name }}</h3>
              <p class="cat-sub">{{ cat.subtitle }}</p>
              <div class="cat-price-row">
                <strong class="mono">{{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}</strong>
                <small>/ peserta</small>
              </div>
              <div class="cat-meta-foot">
                <span>{{ cat.ageRequirement }}</span>
                <span>Sisa {{ cat.quota - cat.registeredCount }} slot</span>
              </div>
            </div>
          </button>
        </div>

        <div class="summary-bar card-elevated">
          <div>
            <div class="field-hint">
              Total Tiket ({{ selectedCategory.name }} &times; {{ quantity }} peserta)
            </div>
            <div class="summary-total mono">{{ formatIDR(subtotal) }}</div>
          </div>
          <button type="button" class="btn btn-primary btn-lg" @click="step = 2">
            <span>Lanjut Isi Biodata BIB</span>
            <ArrowRight :size="17" />
          </button>
        </div>
      </section>

      <!-- STEP 2: ISI BIODATA BIB -->
      <section v-else-if="step === 2" class="bio-layout">
        <div class="bio-form-col card">
          <div class="bio-header">
            <div>
              <span class="badge badge-coral">{{ selectedCategory.name }}</span>
              <h2>Isi Biodata untuk Nomor BIB</h2>
            </div>
            <button
              type="button"
              class="btn btn-outline btn-sm"
              @click="showSizeChart = !showSizeChart"
            >
              {{ showSizeChart ? 'Tutup Size Chart' : 'Lihat Ukuran Jersey' }}
            </button>
          </div>

          <div v-if="showSizeChart" class="size-chart">
            <table>
              <thead>
                <tr>
                  <th>Ukuran</th>
                  <th>Lebar Dada</th>
                  <th>Panjang Baju</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in activeSizeChart" :key="row.size">
                  <td><strong>{{ row.size }}</strong></td>
                  <td>{{ row.chestCm }}</td>
                  <td>{{ row.lengthCm }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="participants.length > 1" class="participant-tabs">
            <button
              v-for="(p, idx) in participants"
              :key="p.id"
              type="button"
              class="btn btn-sm"
              :class="activeParticipantIdx === idx ? 'btn-dark' : 'btn-outline'"
              @click="activeParticipantIdx = idx"
            >
              Peserta #{{ idx + 1 }} {{ p.bibName ? `(${p.bibName})` : '' }}
            </button>
          </div>

          <div v-if="currentParticipant" class="form-fields">
            <div class="grid-2">
              <div class="field-group">
                <label class="field-label">
                  <span>Nama Lengkap Peserta <span class="field-required">*</span></span>
                </label>
                <input
                  v-model="currentParticipant.fullName"
                  type="text"
                  class="input"
                  :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_fullName`] }"
                  :placeholder="
                    selectedCategoryId === 'kiddash'
                      ? 'Contoh: Arka Putra Kusuma'
                      : 'Contoh: Budi Santoso'
                  "
                  @blur="syncBibNameSuggestion(currentParticipant)"
                />
                <span v-if="fieldErrors[`p${activeParticipantIdx}_fullName`]" class="field-error">
                  {{ fieldErrors[`p${activeParticipantIdx}_fullName`] }}
                </span>
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>Nama di BIB <span class="field-required">*</span></span>
                  <small class="field-hint">Maks 14 huruf</small>
                </label>
                <input
                  v-model="currentParticipant.bibName"
                  type="text"
                  maxlength="14"
                  class="input mono"
                  :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_bibName`] }"
                  placeholder="BUDI S."
                  @input="currentParticipant.bibName = currentParticipant.bibName.toUpperCase()"
                />
                <span v-if="fieldErrors[`p${activeParticipantIdx}_bibName`]" class="field-error">
                  {{ fieldErrors[`p${activeParticipantIdx}_bibName`] }}
                </span>
              </div>
            </div>

            <div class="grid-2">
              <div class="field-group">
                <label class="field-label">
                  <span>
                    {{
                      selectedCategoryId === 'kiddash'
                        ? 'Email Orang Tua / Wali'
                        : 'Email Peserta'
                    }}
                    <span class="field-required">*</span>
                  </span>
                </label>
                <input
                  v-model="currentParticipant.email"
                  type="email"
                  class="input"
                  :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_email`] }"
                  placeholder="nama@email.com"
                />
                <span v-if="fieldErrors[`p${activeParticipantIdx}_email`]" class="field-error">
                  {{ fieldErrors[`p${activeParticipantIdx}_email`] }}
                </span>
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>No. WhatsApp <span class="field-required">*</span></span>
                </label>
                <input
                  v-model="currentParticipant.phone"
                  type="tel"
                  class="input"
                  :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_phone`] }"
                  placeholder="0812xxxxxxxx"
                />
                <span v-if="fieldErrors[`p${activeParticipantIdx}_phone`]" class="field-error">
                  {{ fieldErrors[`p${activeParticipantIdx}_phone`] }}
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
                    :class="{ active: currentParticipant.gender === g }"
                    @click="currentParticipant.gender = g"
                  >
                    {{ g }}
                  </button>
                </div>
              </div>

              <div class="field-group">
                <label class="field-label">
                  <span>Tanggal Lahir <span class="field-required">*</span></span>
                </label>
                <input
                  v-model="currentParticipant.birthDate"
                  type="date"
                  class="input"
                  :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_birthDate`] }"
                />
                <span v-if="fieldErrors[`p${activeParticipantIdx}_birthDate`]" class="field-error">
                  {{ fieldErrors[`p${activeParticipantIdx}_birthDate`] }}
                </span>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label"><span>Pilih Ukuran Jersey</span></label>
              <div class="chip-row">
                <button
                  v-for="sz in availableJerseySizes"
                  :key="sz"
                  type="button"
                  class="choice-chip"
                  :class="{ active: currentParticipant.jerseySize === sz }"
                  @click="currentParticipant.jerseySize = sz"
                >
                  {{ sz }}
                </button>
              </div>
            </div>

            <div class="emergency-section">
              <strong>
                {{
                  selectedCategoryId === 'kiddash'
                    ? 'Data Orang Tua / Wali Pendamping & Keselamatan Anak'
                    : 'Kontak Darurat & Keselamatan Pelari (Tercetak di BIB)'
                }}
              </strong>
              <div class="grid-3-tight">
                <div class="field-group">
                  <label class="field-label">
                    <span>
                      {{
                        selectedCategoryId === 'kiddash'
                          ? 'Nama Orang Tua / Wali'
                          : 'Nama Kontak Darurat'
                      }}
                      <span class="field-required">*</span>
                    </span>
                  </label>
                  <input
                    v-model="currentParticipant.emergencyName"
                    type="text"
                    class="input"
                    :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_emergencyName`] }"
                    placeholder="Nama keluarga/wali"
                  />
                  <span
                    v-if="fieldErrors[`p${activeParticipantIdx}_emergencyName`]"
                    class="field-error"
                  >
                    {{ fieldErrors[`p${activeParticipantIdx}_emergencyName`] }}
                  </span>
                </div>

                <div class="field-group">
                  <label class="field-label">
                    <span>No. HP Darurat / Wali <span class="field-required">*</span></span>
                  </label>
                  <input
                    v-model="currentParticipant.emergencyPhone"
                    type="tel"
                    class="input"
                    :class="{ 'has-error': fieldErrors[`p${activeParticipantIdx}_emergencyPhone`] }"
                    placeholder="0813xxxxxxxx"
                  />
                  <span
                    v-if="fieldErrors[`p${activeParticipantIdx}_emergencyPhone`]"
                    class="field-error"
                  >
                    {{ fieldErrors[`p${activeParticipantIdx}_emergencyPhone`] }}
                  </span>
                </div>

                <div class="field-group">
                  <label class="field-label"><span>Golongan Darah</span></label>
                  <select v-model="currentParticipant.bloodType" class="select">
                    <option v-for="bt in bloodOptions" :key="bt" :value="bt">{{ bt }}</option>
                  </select>
                </div>
              </div>
            </div>

            <label class="waiver-box">
              <input v-model="waiverAccepted" type="checkbox" />
              <span>
                Saya menyatakan data peserta benar dan peserta dalam kondisi sehat untuk mengikuti
                <strong>{{ selectedCategory.name }}</strong> di {{ DEFAULT_EVENT_INFO.venue }}.
              </span>
            </label>
            <span v-if="fieldErrors.waiver" class="field-error">{{ fieldErrors.waiver }}</span>
          </div>

          <div class="form-footer">
            <button type="button" class="btn btn-outline" @click="step = 1">
              <ArrowLeft :size="16" />
              <span>Ganti Tiket</span>
            </button>
            <button type="button" class="btn btn-primary btn-lg" @click="goToStep3">
              <span>Lanjut ke Pembayaran</span>
              <ArrowRight :size="17" />
            </button>
          </div>
        </div>

        <!-- STICKY RACE PACK & BIB SUMMARY -->
        <aside class="bib-preview-col">
          <div class="sticky-preview">
            <div class="preview-summary card-elevated">
              <div class="preview-caption">
                <strong>Ringkasan Data Race Pack</strong>
                <span>Jersey &amp; Nomor BIB fisik diambil di {{ DEFAULT_EVENT_INFO.venue }}</span>
              </div>
              <div v-if="currentParticipant" class="rp-detail-list">
                <div class="ps-row">
                  <span>Nama Peserta</span>
                  <strong>{{ currentParticipant.fullName || '-' }}</strong>
                </div>
                <div class="ps-row">
                  <span>Nama di BIB</span>
                  <strong class="mono">{{ currentParticipant.bibName || '-' }}</strong>
                </div>
                <div class="ps-row">
                  <span>Ukuran Jersey</span>
                  <strong>{{ currentParticipant.jerseySize }}</strong>
                </div>
                <div class="ps-row">
                  <span>Golongan Darah</span>
                  <strong>{{ currentParticipant.bloodType }}</strong>
                </div>
              </div>
              <div class="ps-divider"></div>
              <div class="ps-row">
                <span>Kategori</span>
                <strong>{{ selectedCategory.name }}</strong>
              </div>
              <div class="ps-row">
                <span>Tarif Jam</span>
                <span class="badge badge-coral">{{ activeTier.tag }}</span>
              </div>
              <div class="ps-row">
                <span>Subtotal ({{ quantity }} tiket)</span>
                <strong class="mono">{{ formatIDR(subtotal) }}</strong>
              </div>
            </div>
          </div>
        </aside>
      </section>

      <!-- STEP 3: PEMBAYARAN & KONFIRMASI -->
      <section v-else-if="step === 3" class="checkout-section">
        <div v-if="guardAlert" class="guard-alert card no-print">
          <div class="guard-alert-head">
            <ShieldCheck :size="18" />
            <strong>Proteksi Pembayaran Ganda Aktif</strong>
          </div>
          <p>{{ guardAlert }}</p>
        </div>

        <!-- STATE A: PILIH METODE BAYAR -->
        <div v-if="!createdOrder" class="pg-select-layout">
          <div class="card pg-channels-col">
            <div class="pg-col-head">
              <span class="badge badge-bank">
                Official Banking Partner &middot; {{ store.pgConfig.value.partnerBankName }}
              </span>
              <h2>Pilih Metode Pembayaran</h2>
              <p class="field-hint">
                Terintegrasi dengan standar <strong>SNAP BI Bank Mandiri</strong> dan proteksi
                <code>X-Idempotency-Key</code> untuk mencegah penagihan ganda.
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
                <span>Ubah Biodata</span>
              </button>
              <button
                type="button"
                class="btn btn-primary btn-lg"
                :disabled="isPayButtonDisabled"
                @click="submitAndCreatePayment"
              >
                <template v-if="isSubmittingOrder">Memproses Tagihan...</template>
                <template v-else-if="cooldownSeconds > 0">
                  Terkunci Anti Double-Pay ({{ cooldownSeconds }}d)
                </template>
                <template v-else>Bayar Sekarang ({{ formatIDR(grandTotal) }})</template>
              </button>
            </div>
          </div>

          <aside class="card order-recap-col">
            <h3>Ringkasan Tiket</h3>
            <div class="recap-list">
              <div class="ps-row">
                <span>Kategori</span>
                <strong>{{ selectedCategory.name }}</strong>
              </div>
              <div class="ps-row">
                <span>Tarif Jam</span>
                <strong>{{ activeTier.name }}</strong>
              </div>
              <div class="ps-row">
                <span>Harga / Peserta</span>
                <span class="mono">
                  {{ formatIDR(unitPrice) }}
                  <small v-if="normalUnitPrice > unitPrice" class="strike-inline">
                    ({{ formatIDR(normalUnitPrice) }})
                  </small>
                </span>
              </div>
              <div class="ps-row">
                <span>Jumlah</span>
                <strong>{{ quantity }} peserta</strong>
              </div>
              <div class="ps-row">
                <span>Biaya Layanan</span>
                <strong class="mono">{{ formatIDR(adminFee) }}</strong>
              </div>
              <div class="ps-row ps-total">
                <span>Total Bayar</span>
                <strong class="mono">{{ formatIDR(grandTotal) }}</strong>
              </div>
            </div>

            <div class="recap-runners">
              <small>Peserta Terdaftar:</small>
              <div v-for="(p, i) in participants" :key="p.id" class="recap-runner-item">
                <span>{{ i + 1 }}. {{ p.fullName }}</span>
                <span class="badge badge-neutral">{{ p.bibName }} &middot; {{ p.jerseySize }}</span>
              </div>
            </div>
          </aside>
        </div>

        <!-- STATE B: LUNAS -> KONFIRMASI PENGAMBILAN RACE PACK -->
        <div v-else-if="createdOrder.payment.status === 'PAID'" class="paid-view">
          <div class="paid-banner card-elevated">
            <div>
              <span class="badge badge-lime">
                <Check :size="13" /> Pembayaran Lunas
              </span>
              <h2>Pendaftaran Berhasil &amp; Terkonfirmasi</h2>
              <p class="field-hint">
                Order ID <strong class="mono">{{ createdOrder.orderId }}</strong> &middot; Ambil
                Jersey dan Nomor Dada (BIB) fisik di
                <strong>{{ DEFAULT_EVENT_INFO.racePackLocation }}</strong>
              </p>
            </div>
            <div class="paid-actions">
              <button type="button" class="btn btn-primary" @click="startNewOrder">
                Selesai / Daftar Lagi
              </button>
            </div>
          </div>

          <div class="card racepack-confirm-list">
            <h3>Daftar Nomor BIB &amp; Race Pack Peserta</h3>
            <div
              v-for="p in createdOrder.participants"
              :key="p.id"
              class="racepack-confirm-item"
            >
              <div>
                <strong>{{ p.fullName }}</strong>
                <div class="field-hint">
                  BIB: <span class="mono">{{ p.bibName }}</span> &middot; Jersey:
                  <strong>{{ p.jerseySize }}</strong> &middot; Gol. Darah: {{ p.bloodType }}
                </div>
              </div>
              <span class="badge badge-bank mono">
                {{ p.assignedBibNumber || 'TERDAFTAR' }}
              </span>
            </div>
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
                  Order <strong class="mono">{{ createdOrder.orderId }}</strong>
                </p>
              </div>
              <div v-if="createdOrder.payment.status === 'PENDING'" class="expiry-box">
                <small>Batas Pembayaran</small>
                <strong class="mono">{{ formatCountdown(paymentRemainingMs) }}</strong>
              </div>
            </div>

            <div class="amount-banner">
              <span>Total Tagihan (Terkunci 1x Bayar)</span>
              <strong class="mono">{{ formatIDR(createdOrder.totalAmount) }}</strong>
            </div>

            <div v-if="createdOrder.payment.vaNumber" class="va-box">
              <div>
                <small>
                  Nomor Virtual Account ({{ createdOrder.payment.bankCode }})
                  <template v-if="createdOrder.payment.billerCode">
                    &middot; Kode Biller: <strong class="mono">{{ createdOrder.payment.billerCode }}</strong>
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
          </div>

          <aside class="card simulator-card">
            <span class="badge badge-bank">Konfirmasi Pembayaran</span>
            <h3>Simulasi Status Pembayaran</h3>
            <p class="field-hint">
              Gunakan tombol di bawah untuk menguji status pembayaran dan menerbitkan nomor BIB.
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

            <div v-if="createdOrder.payment.status !== 'PENDING'" class="retry-box">
              <p class="field-error">{{ createdOrder.payment.statusNote }}</p>
              <button type="button" class="btn btn-primary btn-sm" @click="retryWithNewMethod">
                Buat Ulang Pembayaran (Metode Baru)
              </button>
            </div>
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
  font-size: 1.7rem;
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
  font-family: var(--font-sans);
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
  border-radius: 14px;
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

@media (max-width: 780px) {
  .alert-flow-steps {
    grid-template-columns: 1fr;
  }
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
  padding: 32px 20px 68px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.stepper {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 12px 16px;
}

.step-item {
  display: flex;
  align-items: center;
  gap: 10px;
  background: transparent;
  border: none;
  padding: 4px;
  color: var(--text-muted);
  font-size: 0.9rem;
  cursor: pointer;
  text-align: left;
}

.step-item:disabled {
  cursor: default;
}

.step-circle {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-weight: 800;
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

.qty-stepper-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.qty-stepper {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  padding: 6px 10px;
  border-radius: 12px;
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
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
  opacity: 0.45;
  cursor: not-allowed;
}

.cat-select-card {
  padding: 0;
  overflow: hidden;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  border: 2px solid var(--border-color);
  transition: all 0.18s var(--ease-out);
}

.cat-select-card.selected {
  border-color: var(--hero-red);
  box-shadow: 0 14px 28px -12px rgba(21, 128, 61, 0.3);
  transform: translateY(-2px);
}

.cat-select-thumb {
  aspect-ratio: 16 / 9;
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
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cat-select-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.cat-badge {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.82rem;
  color: var(--hero-red);
}

.cat-sub {
  font-size: 0.88rem;
  color: var(--text-secondary);
}

.cat-price-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 1.48rem;
}

.cat-price-row small {
  font-size: 0.8rem;
  color: var(--text-muted);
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
  font-size: 1.55rem;
  font-weight: 800;
}

.bio-layout {
  display: grid;
  grid-template-columns: 1.35fr 0.85fr;
  gap: 24px;
  align-items: start;
}

.bio-form-col {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.bio-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.bio-header h2 {
  margin-top: 6px;
}

.size-chart {
  background: var(--bg-muted);
  border-radius: 12px;
  padding: 12px;
  overflow-x: auto;
}

.size-chart table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.84rem;
}

.size-chart th,
.size-chart td {
  padding: 6px 10px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
}

.participant-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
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
  padding: 8px 14px;
  border-radius: 10px;
  border: 1.5px solid var(--border-color);
  background: #ffffff;
  color: var(--text-secondary);
  font-size: 0.86rem;
  font-weight: 700;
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

.grid-3-tight {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.emergency-section {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 14px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.waiver-box {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  background: var(--bg-muted);
  padding: 12px 14px;
  border-radius: 12px;
  font-size: 0.85rem;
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

.sticky-preview {
  position: sticky;
  top: 88px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.preview-caption {
  display: flex;
  flex-direction: column;
  font-size: 0.82rem;
}

.preview-caption span {
  color: var(--text-muted);
}

.preview-summary {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.88rem;
}

.ps-divider {
  border-top: 1px solid var(--border-color);
  margin: 4px 0;
}

.rp-detail-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.racepack-confirm-list {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.racepack-confirm-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 14px;
  background: var(--bg-muted);
  border-radius: 12px;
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
  font-size: 1.08rem;
}

.guard-alert {
  background: #f0fdf4;
  border: 1.5px solid #86efac;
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

.channel-top {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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
  border-radius: 14px;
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
  border-radius: 10px;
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

.channel-fee {
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary);
}

.card-sandbox-box {
  background: var(--bg-muted);
  padding: 14px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.recap-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 0.9rem;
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
  font-size: 0.84rem;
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
  border-radius: 12px;
  text-align: right;
}

.expiry-box small {
  display: block;
  font-size: 0.72rem;
  font-weight: 700;
}

.expiry-box strong {
  font-size: 1.2rem;
}

.amount-banner {
  background: var(--bg-dark);
  color: #ffffff;
  padding: 16px 18px;
  border-radius: 14px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.amount-banner strong {
  font-size: 1.4rem;
  color: #dcfce7;
}

.va-box {
  background: var(--bg-muted);
  border: 1.5px dashed var(--border-strong);
  border-radius: 14px;
  padding: 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.va-number {
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: 0.06em;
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

.retry-box {
  background: var(--status-danger-soft);
  padding: 12px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.paid-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.paid-banner {
  padding: 22px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
}

.paid-banner h2 {
  margin: 6px 0 4px;
}

.paid-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.bib-pass-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 20px;
}

@media (max-width: 920px) {
  .bio-layout,
  .pg-select-layout,
  .pending-grid {
    grid-template-columns: 1fr;
  }

  .grid-3-tight {
    grid-template-columns: 1fr;
  }

  .sticky-preview {
    position: static;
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
    font-size: 1.4rem;
  }

  .gate-preview-prices {
    width: 100%;
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .gate-price-chip {
    min-width: 0;
  }

  .waitlist-card {
    padding: 18px;
    gap: 14px;
  }

  .waitlist-form-head {
    flex-direction: column;
    align-items: stretch;
  }

  .waitlist-actions,
  .waitlist-left-actions {
    flex-direction: column;
    align-items: stretch;
    width: 100%;
  }

  .waitlist-actions .btn,
  .waitlist-left-actions .btn {
    width: 100%;
  }

  .stepper {
    grid-template-columns: 1fr;
    gap: 8px;
    padding: 12px;
  }

  .tier-banner,
  .summary-bar,
  .paid-banner {
    padding: 16px;
  }

  .bio-form-col {
    padding: 18px;
  }

  .form-footer {
    flex-direction: column;
    align-items: stretch;
  }

  .form-footer .btn {
    width: 100%;
  }

  .bib-pass-grid {
    grid-template-columns: 1fr;
  }
}
</style>
