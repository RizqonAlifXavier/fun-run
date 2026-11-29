<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowLeft, Download, LogOut } from 'lucide-vue-next'
import TimeSimulatorBar from '@/components/TimeSimulatorBar.vue'
import {
  ADULT_JERSEY_CHART,
  DEFAULT_EVENT_INFO,
  KIDS_JERSEY_CHART,
} from '@/data/defaultConfig'
import { buildSamplePgPayload } from '@/services/paymentGateway'
import { useFunrunStore } from '@/stores/funrunStore'
import type { JerseySize, PricingTier } from '@/types/funrun'
import { formatDateTimeID, formatIDR, getTierStatus, toLocalDateTimeInput } from '@/utils/pricing'

const store = useFunrunStore()
const activeTab = ref<'pricing' | 'participants' | 'pg'>('pricing')
const participantSearch = ref('')
const savedNotice = ref('')
const pinInput = ref('')
const pinError = ref('')

function showNotice(msg: string): void {
  savedNotice.value = msg
  window.setTimeout(() => {
    savedNotice.value = ''
  }, 2400)
}

function submitPin(): void {
  if (store.adminLockoutRemainingSec.value > 0) {
    pinError.value = `Terlalu banyak percobaan gagal. Coba lagi dalam ${store.adminLockoutRemainingSec.value} detik.`
    return
  }
  if (store.loginAdmin(pinInput.value)) {
    pinError.value = ''
    pinInput.value = ''
  } else if (store.adminLockoutRemainingSec.value > 0) {
    pinError.value = `Batas percobaan PIN terlampaui. Akun dikunci selama ${store.adminLockoutRemainingSec.value} detik.`
  } else {
    pinError.value = `PIN salah. Gunakan PIN demo "${DEFAULT_EVENT_INFO.demoAdminPin}".`
  }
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
    highlightColor: '#E11D48',
    prices: { funrun: 165000, kiddash: 115000 },
  }
  store.addTier(tier)
  showNotice('Gelombang jadwal baru ditambahkan.')
}

function saveTierEdit(tier: PricingTier): void {
  store.updateTier(tier)
  showNotice(`Jadwal "${tier.name}" tersimpan.`)
}

const stats = computed(() => {
  let revenuePaid = 0
  let funRunPaid = 0
  let kidDashPaid = 0
  let pendingCount = 0

  for (const order of store.orders.value) {
    if (order.payment.status === 'PAID') {
      revenuePaid += order.totalAmount
      if (order.categoryId === 'funrun') funRunPaid += order.quantity
      if (order.categoryId === 'kiddash') kidDashPaid += order.quantity
    } else if (order.payment.status === 'PENDING') {
      pendingCount += 1
    }
  }

  return {
    revenuePaid,
    funRunPaid,
    kidDashPaid,
    pendingCount,
    blockedAttempts: store.guardLogs.value.length,
  }
})

const allParticipantRows = computed(() => {
  const q = participantSearch.value.trim().toLowerCase()
  const rows: Array<{
    orderId: string
    status: string
    categoryName: string
    tierName: string
    bibNumber: string
    fullName: string
    bibName: string
    jerseySize: JerseySize
    bloodType: string
    emergency: string
    totalAmount: number
  }> = []

  for (const order of store.orders.value) {
    for (const p of order.participants) {
      const bibNumber = p.assignedBibNumber ?? 'BELUM TERBIT'
      const hay = `${order.orderId} ${bibNumber} ${p.fullName} ${p.bibName} ${p.email}`.toLowerCase()
      if (q && !hay.includes(q)) continue
      rows.push({
        orderId: order.orderId,
        status: order.payment.status,
        categoryName: order.categoryName,
        tierName: order.tierName,
        bibNumber,
        fullName: p.fullName,
        bibName: p.bibName,
        jerseySize: p.jerseySize,
        bloodType: p.bloodType,
        emergency: `${p.emergencyName} (${p.emergencyPhone})`,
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
  link.download = `peserta-bib-jtownfunrun-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

function savePgSettings(): void {
  store.updatePgConfig(store.pgConfig.value)
  showNotice('Konfigurasi SNAP BI Bank Mandiri tersimpan.')
}

function confirmPendingManually(orderId: string): void {
  const res = store.handlePaymentWebhook(orderId, 'PAID', 'Dikonfirmasi manual oleh panitia')
  if (res.blocked && res.message) {
    showNotice(res.message)
  } else {
    showNotice(`Order ${orderId} dikonfirmasi LUNAS & BIB terbit.`)
  }
}

const samplePayloadJson = computed(() =>
  buildSamplePgPayload(store.orders.value[0], store.pgConfig.value),
)
</script>

<template>
  <div class="admin-shell">
    <!-- DEDICATED ADMIN TOPBAR -->
    <header class="admin-topbar">
      <div class="container admin-topbar-inner">
        <div class="admin-brand">
          <span class="admin-badge">ADMIN DASHBOARD</span>
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
        </div>

        <div class="admin-topbar-actions">
          <button
            type="button"
            class="btn btn-outline btn-sm"
            @click="store.switchPortal('buyer')"
          >
            <ArrowLeft :size="15" />
            <span>Buka Portal Pembelian</span>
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
        <span class="badge badge-coral">AKSES KHUSUS PANITIA</span>
        <h1>Masuk Dashboard Pengaturan Admin</h1>
        <p class="field-hint">
          Halaman ini terpisah dari portal pembelian peserta. Masukkan PIN Panitia untuk mengatur
          jam harga, memantau peserta BIB, dan melihat log proteksi double-payment.
        </p>

        <div class="field-group">
          <label class="field-label" for="admin-pin">PIN Admin (Demo: {{ DEFAULT_EVENT_INFO.demoAdminPin }})</label>
          <input
            id="admin-pin"
            v-model="pinInput"
            type="password"
            class="input mono"
            placeholder="Masukkan PIN..."
            autofocus
          />
          <span v-if="pinError" class="field-error">{{ pinError }}</span>
        </div>

        <button type="submit" class="btn btn-primary btn-lg">Masuk ke Dashboard Admin</button>
      </form>
    </main>

    <!-- AUTHENTICATED ADMIN WORKSPACE -->
    <main v-else class="container admin-page">
      <div class="admin-head card">
        <div>
          <span class="badge badge-lime">PANEL KONTROL PANITIA</span>
          <h1>Manajemen Jadwal Tiket, BIB &amp; Bank Mandiri SNAP BI</h1>
        </div>
        <div class="admin-head-actions">
          <span v-if="savedNotice" class="badge badge-success">{{ savedNotice }}</span>
          <button type="button" class="btn btn-outline btn-sm" @click="store.resetDemoData()">
            Reset Data Demo
          </button>
        </div>
      </div>

      <!-- SALES MODE CONTROL CARD -->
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
            Saat ini penjualan diatur sebagai <strong>{{ store.salesMode.value.toUpperCase() }}</strong>.
            Ubah ke <em>Buka Penjualan Sekarang</em> atau <em>Otomatis Sesuai Jadwal</em> kapan
            saja siap launching.
          </p>
        </div>
        <div class="sales-control-btns">
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'coming_soon' ? 'btn-bank' : 'btn-outline'"
            @click="store.setSalesMode('coming_soon'); showNotice('Mode penjualan diset ke Coming Soon.')"
          >
            Coming Soon
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'auto' ? 'btn-dark' : 'btn-outline'"
            @click="store.setSalesMode('auto'); showNotice('Mode penjualan diset Otomatis Sesuai Jadwal Jam.')"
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
                  ? `Penjualan DIBUKA & notifikasi dikirim ke ${store.lastBroadcast.value.recipientCount} pendaftar alert!`
                  : 'Penjualan tiket resmi DIBUKA!',
              )
            "
          >
            Buka Penjualan Sekarang
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="store.salesMode.value === 'closed' ? 'btn-primary' : 'btn-outline'"
            @click="store.setSalesMode('closed'); showNotice('Penjualan tiket DITUTUP.')"
          >
            Tutup Penjualan
          </button>
        </div>
      </div>

      <!-- KPI CARDS -->
      <div class="kpi-grid">
        <div class="card kpi-card">
          <small>Total Pendapatan Lunas</small>
          <strong class="mono">{{ formatIDR(stats.revenuePaid) }}</strong>
        </div>
        <div class="card kpi-card">
          <small>Fun Run (Dewasa) Lunas</small>
          <strong class="mono">{{ stats.funRunPaid }} pelari</strong>
        </div>
        <div class="card kpi-card">
          <small>Kids Dash (1K) Lunas</small>
          <strong class="mono">{{ stats.kidDashPaid }} anak</strong>
        </div>
        <div class="card kpi-card">
          <small>Waitlist / Guard Block</small>
          <strong class="mono">
            {{ store.waitlist.value.length }} / {{ stats.blockedAttempts }}
          </strong>
        </div>
      </div>

      <div class="admin-tabs">
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'pricing' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'pricing'"
        >
          Jadwal &amp; Harga per Jam
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'participants' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'participants'"
        >
          Peserta &amp; Nomor BIB ({{ allParticipantRows.length }})
        </button>
        <button
          type="button"
          class="btn btn-sm"
          :class="activeTab === 'pg' ? 'btn-dark' : 'btn-outline'"
          @click="activeTab = 'pg'"
        >
          PG Bank &amp; Anti Double-Pay ({{ store.guardLogs.value.length }})
        </button>
      </div>

      <!-- TAB 1: PRICING SCHEDULE & TIME SIMULATOR -->
      <section v-if="activeTab === 'pricing'" class="tab-content">
        <div class="card sim-control-card">
          <div>
            <strong>Simulasi Jam Sistem (Uji Perpindahan Early Bird / Presale)</strong>
            <p class="field-hint">
              Jam aktif saat ini:
              <strong class="mono">{{ formatDateTimeID(store.effectiveNowMs.value) }}</strong> —
              Tier aktif:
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
              Lompat ke {{ t.tag }}
            </button>
          </div>
        </div>

        <div class="tier-editor-header">
          <h3>Daftar Jendela Jam &amp; Harga Tiket (Fun Run 5K &amp; Kids Dash 1K)</h3>
          <div class="tier-editor-btns">
            <button type="button" class="btn btn-outline btn-sm" @click="store.resetTiersToDefault()">
              Reset Jam Default
            </button>
            <button type="button" class="btn btn-primary btn-sm" @click="addNewTier">
              + Tambah Gelombang Jam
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
                <label class="field-label">Harga Fun Run Dewasa (Rp)</label>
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

      <!-- TAB 2: PARTICIPANTS & BIB REGISTRY -->
      <section v-else-if="activeTab === 'participants'" class="tab-content">
        <div class="card jersey-recap-bar">
          <strong>Rekap Jersey Lunas (Dewasa &amp; Anak):</strong>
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
            placeholder="Filter nama peserta, Order ID, email, atau nomor BIB (FR/KD)..."
          />
          <button type="button" class="btn btn-dark" @click="downloadCsv">
            <Download :size="16" />
            <span>Export Data BIB (.CSV)</span>
          </button>
        </div>

        <div class="card table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>BIB</th>
                <th>Order ID</th>
                <th>Peserta &amp; Nama BIB</th>
                <th>Kategori &amp; Tier</th>
                <th>Jersey / Darah</th>
                <th>Kontak Darurat / Wali</th>
                <th>Status PG</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in allParticipantRows" :key="`${row.orderId}-${i}`">
                <td class="mono"><strong>{{ row.bibNumber }}</strong></td>
                <td class="mono">{{ row.orderId }}</td>
                <td>
                  <strong>{{ row.fullName }}</strong>
                  <div class="field-hint">BIB: {{ row.bibName }}</div>
                </td>
                <td>
                  <div>{{ row.categoryName }}</div>
                  <small class="field-hint">{{ row.tierName }} • {{ formatIDR(row.totalAmount) }}</small>
                </td>
                <td>{{ row.jerseySize }} / Gol. {{ row.bloodType }}</td>
                <td class="field-hint">{{ row.emergency }}</td>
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
                  <span v-else class="field-hint">-</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card waitlist-admin-card">
          <div class="waitlist-admin-head">
            <div>
              <h3>Daftar Pengingat / Alert Pembukaan ({{ store.waitlist.value.length }})</h3>
              <p class="field-hint">
                Otomatis mendapat pemberitahuan saat status penjualan dibuka, atau kirim WA langsung
                per peserta.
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

      <!-- TAB 3: PG BANK & ANTI DOUBLE-PAY AUDIT -->
      <section v-else-if="activeTab === 'pg'" class="tab-content">
        <div class="pg-admin-grid">
          <div class="card pg-form-card">
            <h3>Pengaturan Koneksi SNAP BI — Bank Mandiri</h3>
            <p class="field-hint">
              Gunakan mode <strong>Sandbox</strong> selama pengujian. Saat endpoint Open API Bank
              Mandiri (Kopra / Multipayment) aktif, ubah ke <strong>Production</strong>. Demi
              keamanan, <code>Client Secret</code> &amp; <code>RSA Private Key</code> disimpan di
              environment server backend, bukan di browser.
            </p>

            <div class="grid-2">
              <div class="field-group">
                <label class="field-label">Mode Gateway</label>
                <select v-model="store.pgConfig.value.mode" class="select" @change="savePgSettings">
                  <option value="sandbox">Sandbox (Simulasi SNAP BI Mandiri)</option>
                  <option value="production">Production (Live API HTTPS)</option>
                </select>
              </div>
              <div class="field-group">
                <label class="field-label">Bank Mitra Utama</label>
                <input
                  v-model="store.pgConfig.value.partnerBankName"
                  type="text"
                  class="input"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Kode Biller / Perusahaan Mandiri</label>
                <input
                  v-model="store.pgConfig.value.billerCode"
                  type="text"
                  maxlength="8"
                  class="input mono"
                  placeholder="89508"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">SNAP BI CHANNEL-ID</label>
                <input
                  v-model="store.pgConfig.value.snapChannelId"
                  type="text"
                  maxlength="8"
                  class="input mono"
                  placeholder="95221"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">SNAP API Base URL</label>
                <input
                  v-model="store.pgConfig.value.apiBaseUrl"
                  type="url"
                  class="input mono"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Partner / Merchant ID (X-PARTNER-ID)</label>
                <input
                  v-model="store.pgConfig.value.merchantId"
                  type="text"
                  class="input mono"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Public Client Key (X-CLIENT-KEY)</label>
                <input
                  v-model="store.pgConfig.value.clientKey"
                  type="text"
                  class="input mono"
                  @change="savePgSettings"
                />
              </div>
              <div class="field-group">
                <label class="field-label">Webhook Callback URL</label>
                <input
                  v-model="store.pgConfig.value.webhookUrl"
                  type="url"
                  class="input mono"
                  @change="savePgSettings"
                />
              </div>
            </div>

            <h4>Channel Pembayaran &amp; Biaya Admin</h4>
            <div class="channel-config-list">
              <div
                v-for="ch in store.pgConfig.value.channels"
                :key="ch.id"
                class="channel-config-row"
              >
                <label class="toggle-inline">
                  <input v-model="ch.enabled" type="checkbox" @change="savePgSettings" />
                  <strong>{{ ch.name }}</strong>
                </label>
                <div class="fee-input-wrap">
                  <span class="field-hint">Admin (Rp)</span>
                  <input
                    v-model.number="ch.adminFee"
                    type="number"
                    step="500"
                    class="input mono fee-input"
                    @change="savePgSettings"
                  />
                </div>
              </div>
            </div>
          </div>

          <div class="card pg-doc-card">
            <h3>Spesifikasi Kontrak API SNAP BI Bank Mandiri</h3>
            <p class="field-hint">
              Format payload standar <code>/v1.0/transfer-va/create-va</code> Bank Mandiri dengan
              <code>X-PARTNER-ID</code>, <code>X-EXTERNAL-ID</code>, dan <code>X-SIGNATURE</code>:
            </p>
            <pre class="payload-pre mono">{{ samplePayloadJson }}</pre>
          </div>
        </div>

        <div class="card guard-log-card">
          <h3>Log Proteksi Anti Pembayaran Ganda ({{ store.guardLogs.value.length }})</h3>
          <p class="field-hint">
            Setiap percobaan klik berulang, pengajuan ganda dengan kontak sama, atau settlement ulang
            pada transaksi lunas tercatat di sini.
          </p>
          <div v-if="store.guardLogs.value.length === 0" class="field-hint">
            Belum ada percobaan pembayaran ganda yang diblokir.
          </div>
          <div v-else class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Jenis Proteksi</th>
                  <th>Order / Key</th>
                  <th>Keterangan</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="log in store.guardLogs.value" :key="log.id">
                  <td class="mono">{{ formatDateTimeID(log.timestamp) }}</td>
                  <td><span class="badge badge-warning">{{ log.reason }}</span></td>
                  <td class="mono">
                    <div>{{ log.orderId || '-' }}</div>
                    <small class="field-hint">{{ log.idempotencyKey || '' }}</small>
                  </td>
                  <td>{{ log.message }}</td>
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
  font-weight: 800;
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
  font-weight: 700;
}

.input-tag {
  width: 130px;
  font-weight: 700;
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
  text-transform: uppercase;
  color: var(--text-muted);
  background: #f8fafc;
}

.pg-admin-grid {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 20px;
  align-items: start;
}

.pg-form-card,
.pg-doc-card,
.guard-log-card,
.waitlist-admin-card {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.sales-control-card {
  padding: 18px 22px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  border-left: 5px solid var(--hero-blue);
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

.waitlist-admin-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.channel-config-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.channel-config-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: var(--bg-muted);
  border-radius: 10px;
}

.fee-input-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fee-input {
  width: 110px;
}

.payload-pre {
  background: var(--bg-dark);
  color: #e2e8f0;
  padding: 14px;
  border-radius: 12px;
  font-size: 0.76rem;
  overflow-x: auto;
  margin: 0;
}

@media (max-width: 1020px) {
  .kpi-grid,
  .tier-edit-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .pg-admin-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .kpi-grid,
  .tier-edit-grid {
    grid-template-columns: 1fr;
  }
}
</style>
