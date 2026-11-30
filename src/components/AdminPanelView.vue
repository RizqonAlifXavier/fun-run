<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowLeft, Download, LogOut, Mail } from 'lucide-vue-next'
import TimeSimulatorBar from '@/components/TimeSimulatorBar.vue'
import {
  ADULT_JERSEY_CHART,
  DEFAULT_EVENT_INFO,
  KIDS_JERSEY_CHART,
} from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import type { JerseySize, PricingTier, RaceCategory } from '@/types/funrun'
import { formatDateTimeID, formatIDR, getTierStatus, toLocalDateTimeInput } from '@/utils/pricing'

const store = useFunrunStore()
const activeTab = ref<'tickets' | 'participants'>('tickets')
const participantSearch = ref('')
const savedNotice = ref('')
const pinInput = ref('')
const pinError = ref('')
const isSubmittingPin = ref(false)

onMounted(() => {
  void store.checkAdminSession()
})

function showNotice(msg: string): void {
  savedNotice.value = msg
  window.setTimeout(() => {
    savedNotice.value = ''
  }, 2400)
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

function saveQuotaEdit(cat: RaceCategory): void {
  store.updateCategoryQuota(cat.id, cat.quota)
  showNotice(`Kuota tiket "${cat.name}" disimpan (${cat.quota} slot).`)
}

function addNewTier(): void {
  const now = new Date()
  const start = new Date(now.getTime() + 60 * 60 * 1000)
  const end = new Date(now.getTime() + 5 * 60 * 60 * 1000)
  const tier: PricingTier = {
    id: `tier-${Date.now()}`,
    name: 'Flash Sale Hero',
    tag: 'FLASH',
    description: 'Gelombang jam tambahan dari panitia',
    startAt: toLocalDateTimeInput(start),
    endAt: toLocalDateTimeInput(end),
    enabled: true,
    highlightColor: '#0D6E42',
    prices: { funrun: 165000, kiddash: 115000 },
  }
  store.addTier(tier)
  showNotice('Gelombang harga baru ditambahkan.')
}

function saveTierEdit(tier: PricingTier): void {
  store.updateTier(tier)
  showNotice(`Harga & jadwal "${tier.name}" tersimpan.`)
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

  const funRunQuota = store.categories.value.find((c) => c.id === 'funrun')?.quota ?? 0
  const kidDashQuota = store.categories.value.find((c) => c.id === 'kiddash')?.quota ?? 0

  return {
    revenuePaid,
    funRunPaid,
    funRunQuota,
    kidDashPaid,
    kidDashQuota,
  }
})

const allParticipantRows = computed(() => {
  const q = participantSearch.value.trim().toLowerCase()
  const rows: Array<{
    orderId: string
    bookingCode: string
    ticketNumber: string
    eticketSent: boolean
    buyerEmail: string
    status: string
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
    XS: 0,
    S: 0,
    M: 0,
    L: 0,
    XL: 0,
    XXL: 0,
    'Kids S': 0,
    'Kids M': 0,
    'Kids L': 0,
    'Kids XL': 0,
  }
  for (const order of store.orders.value) {
    if (order.payment.status !== 'PAID') continue
    for (const p of order.participants) {
      counts[p.jerseySize] += 1
    }
  }
  return counts
})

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

function confirmPendingManually(orderId: string): void {
  const res = store.handlePaymentWebhook(orderId, 'PAID', 'Dikonfirmasi manual oleh panitia')
  if (res.blocked && res.message) {
    showNotice(res.message)
  } else {
    showNotice(`Order ${orderId} dikonfirmasi LUNAS & E-Ticket diterbitkan.`)
  }
}

async function resendETicketFromAdmin(orderId: string): Promise<void> {
  const res = await store.resendOrderETicketEmail(orderId)
  showNotice(res.message)
}
</script>

<template>
  <div class="admin-shell">
    <!-- DEDICATED ADMIN TOPBAR -->
    <header class="admin-topbar">
      <div class="container admin-topbar-inner">
        <div class="admin-brand">
          <span class="admin-badge">ADMIN TIKET</span>
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
        </div>

        <div class="admin-topbar-actions">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="store.switchPortal('buyer')"
          >
            <ArrowLeft :size="15" />
            <span>Lihat Halaman Publik</span>
          </button>
          <button
            v-if="store.isAdminAuthenticated.value"
            type="button"
            class="btn btn-dark btn-sm"
            @click="store.logoutAdmin()"
          >
            <LogOut :size="15" />
            <span>Keluar Admin</span>
          </button>
        </div>
      </div>
    </header>

    <!-- PIN LOGIN GATE -->
    <main v-if="!store.isAdminAuthenticated.value" class="container admin-gate-wrap">
      <form class="card-elevated admin-gate-card" @submit.prevent="submitPin">
        <span class="badge badge-coral">AKSES PANITIA</span>
        <h1>Masuk Panel Pengaturan Tiket</h1>
        <p class="field-hint">
          Masukkan PIN Panitia untuk mengatur status penjualan, kuota tiket, jadwal gelombang harga,
          serta rekap pembeli tiket.
        </p>

        <div class="field-group">
          <label class="field-label" for="admin-pin">PIN / Kata Sandi Admin</label>
          <input
            id="admin-pin"
            v-model="pinInput"
            type="password"
            autocomplete="current-password"
            class="input mono"
            placeholder="Masukkan PIN Admin dari .env / Vercel..."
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

    <!-- AUTHENTICATED ADMIN WORKSPACE (TICKETS & PRICING ONLY) -->
    <main v-else class="container admin-page">
      <div class="admin-head card">
        <div>
          <span class="badge badge-lime">MANAJEMEN TIKET PANITIA</span>
          <h1>Pengaturan Tiket &amp; Harga Tiket</h1>
        </div>
        <div class="admin-head-actions">
          <span v-if="savedNotice" class="badge badge-success">{{ savedNotice }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="store.resetDemoData()">
            Reset Data Demo
          </button>
        </div>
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
            Mode aktif: <strong>{{ store.salesMode.value.toUpperCase() }}</strong>. Pilih status
            penjualan tiket yang tampil ke peserta.
          </p>
        </div>
        <div class="sales-control-btns">
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'coming_soon' ? 'btn-bank' : 'btn-outline'"
            @click="
              store.setSalesMode('coming_soon');
              showNotice('Mode penjualan diset ke Coming Soon.')
            "
          >
            Coming Soon
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'auto' ? 'btn-dark' : 'btn-outline'"
            @click="
              store.setSalesMode('auto');
              showNotice('Mode penjualan mengikuti jadwal gelombang otomatis.')
            "
          >
            Otomatis Sesuai Jadwal
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'open' ? 'btn-lime' : 'btn-outline'"
            @click="
              store.setSalesMode('open');
              showNotice(
                store.lastBroadcast.value
                  ? `Penjualan DIBUKA & notifikasi tercatat ke ${store.lastBroadcast.value.recipientCount} pendaftar waitlist.`
                  : 'Penjualan tiket resmi DIBUKA.',
              )
            "
          >
            Buka Penjualan Sekarang
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'closed' ? 'btn-primary' : 'btn-outline'"
            @click="
              store.setSalesMode('closed');
              showNotice('Penjualan tiket DITUTUP.')
            "
          >
            Tutup Penjualan
          </button>
        </div>
      </div>

      <!-- KPI RINGKASAN TIKET -->
      <div class="kpi-grid">
        <div class="card kpi-card">
          <small>Total Pendapatan Tiket Lunas</small>
          <strong class="mono">{{ formatIDR(stats.revenuePaid) }}</strong>
        </div>
        <div class="card kpi-card">
          <small>Tiket Fun Run 5K Terjual</small>
          <strong class="mono">{{ stats.funRunPaid }} / {{ stats.funRunQuota }}</strong>
        </div>
        <div class="card kpi-card">
          <small>Tiket Kids Dash 1K Terjual</small>
          <strong class="mono">{{ stats.kidDashPaid }} / {{ stats.kidDashQuota }}</strong>
        </div>
        <div class="card kpi-card">
          <small>Pendaftar Waitlist Alert</small>
          <strong class="mono">{{ store.waitlist.value.length }} orang</strong>
        </div>
      </div>

      <!-- 2 FOCUSED TABS ONLY: TICKETS/PRICING & BUYERS/PARTICIPANTS -->
      <div class="admin-tabs">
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
          :class="activeTab === 'participants' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'participants'"
        >
          Data Pembeli Tiket &amp; Waitlist ({{ allParticipantRows.length }})
        </button>
      </div>

      <!-- TAB 1: KUOTA TIKET & JADWAL HARGA TIKET -->
      <section v-if="activeTab === 'tickets'" class="tab-content">
        <!-- PENGATURAN KUOTA TIKET PER KATEGORI -->
        <div class="card quota-config-card">
          <div>
            <h3>Kuota Tiket per Kategori</h3>
            <p class="field-hint">
              Atur batas maksimum jumlah tiket yang dijual untuk masing-masing kategori lari.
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
                    Terjual lunas: {{ cat.registeredCount }} &middot; Sisa tersedia:
                    {{ store.getAvailableQuota(cat.id) }} slot
                  </span>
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
            <strong>Cek Simulasi Perpindahan Jam Harga (Early Bird / Presale / Reguler)</strong>
            <p class="field-hint">
              Jam efektif saat ini:
              <strong class="mono">{{ formatDateTimeID(store.effectiveNowMs.value) }}</strong> —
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
          <h3>Jadwal Gelombang &amp; Harga Tiket (Fun Run 5K &amp; Kids Dash 1K)</h3>
          <div class="tier-editor-btns">
            <button type="button" class="btn btn-outline btn-sm" @click="store.resetTiersToDefault()">
              Reset Harga Default
            </button>
            <button type="button" class="btn btn-primary btn-sm" @click="addNewTier">
              + Tambah Gelombang Harga
            </button>
          </div>
        </div>

        <div class="tier-cards-stack">
          <div v-for="tier in store.tiers.value" :key="tier.id" class="card tier-edit-card">
            <div class="tier-edit-top">
              <div class="tier-title-group">
                <span
                  class="badge"
                  :class="
                    getTierStatus(tier, store.effectiveNowMs.value) === 'ACTIVE'
                      ? 'badge-lime'
                      : 'badge-neutral'
                  "
                >
                  {{ getTierStatus(tier, store.effectiveNowMs.value) }}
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

              <div class="tier-controls">
                <label class="toggle-inline">
                  <input v-model="tier.enabled" type="checkbox" @change="saveTierEdit(tier)" />
                  <span>Aktif</span>
                </label>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  :disabled="store.tiers.value.length <= 1"
                  @click="store.deleteTier(tier.id)"
                >
                  Hapus
                </button>
              </div>
            </div>

            <div class="tier-edit-grid">
              <div class="field-group">
                <label class="field-label">Mulai Berlaku (Tanggal &amp; Jam)</label>
                <input
                  v-model="tier.startAt"
                  type="datetime-local"
                  class="input"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Berakhir (Tanggal &amp; Jam)</label>
                <input
                  v-model="tier.endAt"
                  type="datetime-local"
                  class="input"
                  @change="saveTierEdit(tier)"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Harga Fun Run 5K (Rp)</label>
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
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: DATA PEMBELI TIKET, BIB & WAITLIST -->
      <section v-else class="tab-content">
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
            placeholder="Cari Kode Booking, nama peserta, email, atau nomor BIB (FR/KD)..."
          />
          <button type="button" class="btn btn-dark" @click="downloadCsv">
            <Download :size="16" />
            <span>Export Data Tiket (.CSV)</span>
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
                  <small class="field-hint">{{ row.tierName }} • {{ formatIDR(row.totalAmount) }}</small>
                </td>
                <td>{{ row.jerseySize }} / Gol. {{ row.bloodType }}</td>
                <td>
                  <div>{{ row.buyerEmail }}</div>
                  <span v-if="row.eticketSent" class="badge badge-success">E-Ticket Terkirim</span>
                </td>
                <td>
                  <span
                    class="badge"
                    :class="
                      row.status === 'PAID'
                        ? 'badge-success'
                        : row.status === 'PENDING'
                          ? 'badge-warning'
                          : 'badge-danger'
                    "
                  >
                    {{ row.status }}
                  </span>
                </td>
                <td>
                  <button
                    v-if="row.status === 'PENDING'"
                    type="button"
                    class="btn btn-lime btn-sm"
                    @click="confirmPendingManually(row.orderId)"
                  >
                    Konfirmasi Lunas
                  </button>
                  <button
                    v-else-if="row.status === 'PAID'"
                    type="button"
                    class="btn btn-outline btn-sm"
                    @click="resendETicketFromAdmin(row.orderId)"
                  >
                    <Mail :size="13" />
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
            <button
              v-if="store.waitlist.value.some((w) => !w.notifiedAt)"
              type="button"
              class="btn btn-primary btn-sm"
              @click="
                () => {
                  const cnt = store.notifyWaitlistNow()
                  showNotice(`Notifikasi alert ditandai terkirim ke ${cnt} pendaftar.`)
                }
              "
            >
              Tandai Terkirim ke Semua ({{ store.waitlist.value.filter((w) => !w.notifiedAt).length }})
            </button>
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
                  <th>Status Notifikasi</th>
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
                      {{ w.categoryId === 'kiddash' ? 'Kids Dash 1K (Anak)' : 'Fun Run 5K (Dewasa)' }}
                    </span>
                  </td>
                  <td>
                    <span class="badge" :class="w.notifiedAt ? 'badge-success' : 'badge-warning'">
                      {{ w.notifiedAt ? 'Terkirim' : 'Menunggu Pembukaan' }}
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
    </main>

    <TimeSimulatorBar v-if="store.isAdminAuthenticated.value" />
  </div>
</template>

<style scoped>
.admin-shell {
  min-height: 100vh;
  background: #f1f5f9;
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
  min-height: 66px;
  gap: 12px;
}

.admin-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.admin-badge {
  background: var(--hero-gold);
  color: var(--hero-gold-ink);
  font-size: 0.72rem;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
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
  gap: 20px;
}

.admin-head {
  padding: 20px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.admin-head h1 {
  font-size: 1.45rem;
  margin-top: 6px;
}

.admin-head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sales-control-card {
  padding: 18px 22px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  border-left: 4px solid var(--hero-red);
}

.sales-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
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
  gap: 14px;
}

.kpi-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kpi-card small {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-muted);
}

.kpi-card strong {
  font-size: 1.35rem;
}

.admin-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.quota-config-card {
  padding: 20px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.quota-item-box {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.quota-item-head strong {
  display: block;
  margin-bottom: 2px;
}

.sim-control-card {
  padding: 18px 20px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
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
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  padding: 14px 18px;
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
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  min-width: 800px;
  font-size: 0.86rem;
}

.data-table th,
.data-table td {
  padding: 12px 14px;
  text-align: left;
  border-bottom: 1px solid var(--border-color);
  vertical-align: top;
}

.data-table th {
  font-size: 0.75rem;
  color: var(--text-muted);
  background: #f8fafc;
}

.waitlist-admin-card {
  padding: 22px;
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
}

@media (max-width: 600px) {
  .kpi-grid,
  .tier-edit-grid {
    grid-template-columns: 1fr;
  }
}
</style>
