<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowRight,
  Bell,
  Calendar,
  Check,
  ChevronDown,
  Clock,
  MapPin,
  Navigation,
} from 'lucide-vue-next'
import RouteMapSection from '@/components/RouteMapSection.vue'
import RunnerBackdrop from '@/components/RunnerBackdrop.vue'
import { DEFAULT_EVENT_INFO, EVENT_GALLERY, FAQ_ITEMS } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import type { PricingTier, RaceCategory } from '@/types/funrun'
import {
  formatCountdown,
  formatDateTimeID,
  formatIDR,
  getCategoryPrice,
  getTierStatus,
} from '@/utils/pricing'

const store = useFunrunStore()
const openFaqIdx = ref<number | null>(0)

const activeTier = computed(() => store.pricingState.value.activeTier)
const countdownText = computed(() => formatCountdown(store.pricingState.value.msUntilChange))
const salesStatus = computed(() => store.effectiveSalesStatus.value)
const isComingSoon = computed(() => salesStatus.value === 'COMING_SOON')
const isClosed = computed(() => salesStatus.value === 'CLOSED')

const heroMockup = computed(() => EVENT_GALLERY[0]!)
const featuredGallery = computed(() => EVENT_GALLERY[0]!)
const secondaryGallery = computed(() => EVENT_GALLERY.slice(1))

const eventCountdownText = computed(() => {
  const eventTargetMs = new Date('2027-01-24T05:30:00+07:00').getTime()
  return formatCountdown(Math.max(0, eventTargetMs - store.effectiveNowMs.value))
})

function quotaPercent(cat: RaceCategory): number {
  if (cat.quota <= 0) return 0
  return Math.min(100, Math.round((cat.registeredCount / cat.quota) * 100))
}

function tierStatusBadge(tier: PricingTier): { label: string; cls: string } {
  if (isComingSoon.value) {
    return { label: 'Coming Soon', cls: 'badge-bank' }
  }
  const status = getTierStatus(tier, store.effectiveNowMs.value)
  if (status === 'ACTIVE') return { label: 'Aktif Sekarang', cls: 'badge-lime' }
  if (status === 'UPCOMING') return { label: 'Segera Hadir', cls: 'badge-bank' }
  if (status === 'DISABLED') return { label: 'Nonaktif', cls: 'badge-neutral' }
  return { label: 'Berakhir', cls: 'badge-neutral' }
}

function tierPhaseDescription(idx: number): string {
  const descriptions = [
    'Kuota awal terbatas dengan penawaran harga pembuka bagi pendaftar pertama.',
    'Gelombang pendaftaran tahap pertama setelah kuota Early Bird terpenuhi.',
    'Gelombang pendaftaran lanjutan sebelum memasuki periode tarif standar.',
    'Tarif pendaftaran normal yang berlaku hingga kuota peserta terpenuhi.',
  ]
  return descriptions[idx] ?? descriptions[3]!
}

function toggleFaq(idx: number): void {
  openFaqIdx.value = openFaqIdx.value === idx ? null : idx
}

function scrollToRoute(): void {
  const el = document.getElementById('rute-lari')
  if (el) el.scrollIntoView({ behavior: 'smooth' })
}
</script>

<template>
  <div class="landing">
    <!-- DEEP EMERALD HERO WITH RUNNING SILHOUETTES (BERANDA AWAL SAJA) -->
    <section class="hero track-surface">
      <RunnerBackdrop />

      <div class="container hero-grid">
        <div class="hero-copy">
          <div class="hero-eyebrow">
            <span class="eyebrow-status">
              <span class="status-dot" aria-hidden="true"></span>
              {{
                isComingSoon
                  ? 'Penjualan Tiket Coming Soon'
                  : isClosed
                    ? 'Penjualan Ditutup'
                    : 'Pendaftaran Resmi Dibuka'
              }}
            </span>
            <span class="eyebrow-divider" aria-hidden="true">&middot;</span>
            <span class="eyebrow-date">
              <Calendar :size="14" />
              {{ DEFAULT_EVENT_INFO.eventDateLabel }}
            </span>
          </div>

          <h1>
            Lari Seru Bertema Superhero di <span>{{ DEFAULT_EVENT_INFO.venue }}</span>
          </h1>

          <p class="hero-desc">
            Acara lari keluarga dan komunitas bernuansa pahlawan super untuk kategori
            <strong>Fun Run 5K (Dewasa)</strong> dan <strong>Kids Dash 1K (Anak-anak)</strong>.
            Peserta berlari nyaman memakai jersey resmi tanpa perlu mengenakan kostum khusus.
          </p>

          <div class="hero-actions">
            <button
              v-if="isComingSoon"
              type="button"
              class="btn btn-lime btn-lg"
              @click="store.startRegistration('funrun')"
            >
              <Bell :size="17" />
              <span>Ingatkan Saya Saat Dibuka</span>
            </button>
            <template v-else-if="!isClosed">
              <button
                type="button"
                class="btn btn-lime btn-lg"
                @click="store.startRegistration('funrun')"
              >
                <span>Daftar Fun Run 5K</span>
                <ArrowRight :size="16" />
              </button>
              <button
                type="button"
                class="btn btn-primary btn-lg"
                @click="store.startRegistration('kiddash')"
              >
                <span>Daftar Kids Dash 1K</span>
                <ArrowRight :size="16" />
              </button>
            </template>

            <button type="button" class="btn btn-hero-ghost btn-lg" @click="scrollToRoute">
              <Navigation :size="16" />
              <span>Lihat Peta Rute</span>
            </button>
          </div>

          <dl class="hero-facts">
            <div class="hero-fact">
              <dt>Jadwal Lomba</dt>
              <dd>24 Jan 2027 &middot; 05.30 WIB</dd>
            </div>
            <div class="hero-fact">
              <dt>Kategori Resmi</dt>
              <dd>Fun Run 5K &amp; Kids Dash 1K</dd>
            </div>
            <div class="hero-fact">
              <dt>Perlengkapan</dt>
              <dd>Jersey Resmi &amp; BIB Fisik</dd>
            </div>
          </dl>
        </div>

        <!-- UNIFIED EDITORIAL SHOWCASE CARD (NO BOX-INSIDE-BOX) -->
        <div class="hero-showcase card-elevated">
          <div class="showcase-media">
            <img :src="heroMockup.imageUrl" :alt="heroMockup.title" loading="eager" />
            <div class="showcase-media-caption">
              <span class="showcase-location">
                <MapPin :size="13" />
                {{ DEFAULT_EVENT_INFO.venue }}
              </span>
              <strong>{{ DEFAULT_EVENT_INFO.eventTitle }}</strong>
            </div>
          </div>

          <div class="showcase-status-bar">
            <div class="showcase-status-title">
              <span class="showcase-kicker">
                {{
                  isComingSoon
                    ? 'Menuju Hari Acara · 24 Jan 2027'
                    : isClosed
                      ? 'Status Pendaftaran'
                      : `Gelombang Aktif · ${activeTier.tag}`
                }}
              </span>
              <h2>
                {{
                  isComingSoon
                    ? 'Penjualan Tiket Coming Soon'
                    : isClosed
                      ? 'Penjualan Ditutup'
                      : activeTier.name
                }}
              </h2>
            </div>

            <div v-if="!isClosed" class="showcase-countdown">
              <Clock :size="14" />
              <span class="mono">{{ isComingSoon ? eventCountdownText : countdownText }}</span>
            </div>
          </div>

          <div class="showcase-categories">
            <div
              v-for="cat in store.categories.value"
              :key="cat.id"
              class="showcase-cat-col"
            >
              <div class="showcase-cat-top">
                <div>
                  <strong>{{ cat.name }}</strong>
                  <span class="showcase-cat-age">
                    {{ cat.id === 'funrun' ? 'Usia 13+ tahun' : 'Usia 5–12 tahun' }}
                  </span>
                </div>
                <span class="showcase-dist mono">{{ cat.distanceLabel }}</span>
              </div>

              <div class="showcase-cat-bottom">
                <span class="showcase-price-label">
                  {{ isComingSoon ? 'Status Tiket' : 'Tarif Aktif' }}
                </span>
                <span v-if="isComingSoon" class="showcase-soon-tag">Coming Soon</span>
                <strong v-else class="showcase-price-val mono">
                  {{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 2 TICKET CATEGORIES (EDITORIAL SPLIT HEADER + CLEAN CARDS) -->
    <section class="section">
      <div class="container">
        <div class="section-head-split">
          <div>
            <span class="section-kicker">Kategori Lomba</span>
            <h2>Dua Kategori Lari untuk Dewasa &amp; Anak</h2>
          </div>
          <p class="section-sub">
            Dirancang agar pelari dewasa maupun anak-anak dapat menikmati suasana pahlawan super
            dengan pakaian olahraga reguler yang ringan dan nyaman di {{ DEFAULT_EVENT_INFO.venue }}.
          </p>
        </div>

        <div class="grid-2">
          <article
            v-for="cat in store.categories.value"
            :key="cat.id"
            class="cat-card card"
          >
            <div class="cat-mockup-img">
              <img :src="cat.imageUrl" :alt="cat.name" loading="lazy" />
              <div class="cat-img-overlay">
                <span class="cat-img-pill mono">{{ cat.distanceLabel }}</span>
                <span class="cat-img-time">Flag Off {{ cat.flagOffTime }}</span>
              </div>
            </div>

            <div class="cat-body">
              <div class="cat-header-row">
                <div>
                  <span class="cat-audience">{{ cat.audienceLabel }} &middot; {{ cat.ageRequirement }}</span>
                  <h3>{{ cat.name }}</h3>
                </div>

                <div class="cat-price-block">
                  <span class="cat-price-caption">
                    {{ isComingSoon ? 'Status Tiket' : activeTier.tag }}
                  </span>
                  <strong v-if="isComingSoon" class="cat-soon-text">Coming Soon</strong>
                  <strong v-else class="cat-price-main mono">
                    {{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}
                  </strong>
                </div>
              </div>

              <p class="cat-sub">{{ cat.subtitle }}</p>

              <div v-if="!isComingSoon" class="quota-wrap">
                <div class="quota-text">
                  <span>Slot terisi {{ cat.registeredCount }} dari {{ cat.quota }}</span>
                  <strong class="mono">{{ quotaPercent(cat) }}%</strong>
                </div>
                <div class="quota-bar">
                  <div
                    class="quota-fill"
                    :style="{ width: `${quotaPercent(cat)}%`, backgroundColor: cat.accentColor }"
                  ></div>
                </div>
              </div>

              <div class="perk-section">
                <span class="perk-heading">Fasilitas Peserta</span>
                <ul class="perk-grid">
                  <li v-for="perk in cat.perks" :key="perk">
                    <Check :size="14" class="perk-icon" />
                    <span>{{ perk }}</span>
                  </li>
                </ul>
              </div>

              <div class="cat-footer">
                <button
                  type="button"
                  class="btn btn-lg cat-btn"
                  :class="isComingSoon ? 'btn-dark' : 'btn-primary'"
                  :disabled="isClosed"
                  @click="store.startRegistration(cat.id)"
                >
                  <Bell v-if="isComingSoon" :size="16" />
                  <span>
                    {{
                      isComingSoon
                        ? 'Pasang Pengingat Pembukaan'
                        : isClosed
                          ? 'Penjualan Ditutup'
                          : `Daftar ${cat.name}`
                    }}
                  </span>
                  <ArrowRight v-if="!isComingSoon && !isClosed" :size="16" />
                </button>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- INTERACTIVE RUNNING ROUTE SECTION -->
    <RouteMapSection />

    <!-- EDITORIAL ASYMMETRIC GALLERY SECTION -->
    <section class="section section-sage">
      <div class="container">
        <div class="section-head-split">
          <div>
            <span class="section-kicker">Pengalaman Acara</span>
            <h2>Atmosfer Superhero Tanpa Ribet Kostum</h2>
          </div>
          <p class="section-sub">
            Instalasi gerbang start, maskot pahlawan, dan zona foto keluarga hadir dengan warna-warni
            superhero ikonik, sementara peserta tetap berlari leluasa menggunakan jersey resmi acara.
          </p>
        </div>

        <div class="editorial-gallery">
          <!-- Primary Feature Visual -->
          <figure class="gallery-feature card">
            <div class="gallery-feature-img">
              <img
                :src="featuredGallery.imageUrl"
                :alt="featuredGallery.title"
                loading="lazy"
              />
            </div>
            <figcaption class="gallery-feature-body">
              <span class="gallery-tag">{{ featuredGallery.tag }}</span>
              <h3>{{ featuredGallery.title }}</h3>
              <p>{{ featuredGallery.caption }}</p>
            </figcaption>
          </figure>

          <!-- Secondary Horizontal Editorial Cards -->
          <div class="gallery-side-stack">
            <figure
              v-for="item in secondaryGallery"
              :key="item.id"
              class="gallery-horizontal card"
            >
              <div class="gallery-horiz-img">
                <img :src="item.imageUrl" :alt="item.title" loading="lazy" />
              </div>
              <figcaption class="gallery-horiz-body">
                <span class="gallery-tag">{{ item.tag }}</span>
                <h3>{{ item.title }}</h3>
                <p>{{ item.caption }}</p>
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>

    <!-- CONNECTED PRICING SCHEDULE MATRIX (NO REPETITIVE CLONE BOXES) -->
    <section class="section">
      <div class="container">
        <div class="section-head-split">
          <div>
            <span class="section-kicker">Tahapan Pendaftaran</span>
            <h2>Skema Gelombang Tiket &amp; Tarif</h2>
          </div>
          <p class="section-sub">
            {{
              isComingSoon
                ? 'Seluruh tahapan penjualan saat ini masih berstatus Coming Soon. Jadwal pembukaan resmi akan diberitahukan lebih dulu kepada peserta di daftar tunggu.'
                : 'Tarif pendaftaran berpindah secara otomatis mengikuti jadwal masing-masing gelombang.'
            }}
          </p>
        </div>

        <div class="tier-matrix card">
          <div
            v-for="(tier, idx) in store.tiers.value"
            :key="tier.id"
            class="tier-col"
            :class="{ 'tier-col-active': !isComingSoon && !isClosed && tier.id === activeTier.id }"
          >
            <div class="tier-col-head">
              <span class="tier-step-label mono">Gelombang 0{{ idx + 1 }}</span>
              <span class="badge" :class="tierStatusBadge(tier).cls">
                {{ tierStatusBadge(tier).label }}
              </span>
            </div>

            <h3 class="tier-col-title">{{ tier.name }}</h3>
            <p class="tier-col-desc">{{ tierPhaseDescription(idx) }}</p>

            <div v-if="!isComingSoon" class="tier-col-dates">
              <span>{{ formatDateTimeID(tier.startAt) }}</span>
              <span>s/d {{ formatDateTimeID(tier.endAt) }}</span>
            </div>

            <div class="tier-col-rates">
              <div class="tier-rate-row">
                <span>Fun Run 5K</span>
                <strong v-if="isComingSoon" class="tier-rate-soon">Coming Soon</strong>
                <strong v-else class="mono">{{ formatIDR(tier.prices.funrun) }}</strong>
              </div>
              <div class="tier-rate-row">
                <span>Kids Dash 1K</span>
                <strong v-if="isComingSoon" class="tier-rate-soon">Coming Soon</strong>
                <strong v-else class="mono">{{ formatIDR(tier.prices.kiddash) }}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- VENUE & REGISTRATION FLOW PANEL -->
    <section class="section section-sage">
      <div class="container">
        <div class="venue-panel track-surface">
          <div class="venue-steps-col">
            <span class="venue-kicker">Panduan Peserta</span>
            <h2>Alur Pendaftaran hingga Hari Lomba</h2>
            <p class="venue-lead">
              Proses registrasi dirancang ringkas tanpa perlu cetak E-BIB sendiri. Seluruh perlengkapan
              diambil langsung di lokasi acara.
            </p>

            <ol class="connected-steps">
              <li>
                <span class="c-step-num mono">01</span>
                <div class="c-step-body">
                  <strong>Pilih Kategori Lari</strong>
                  <p>Tentukan tiket Fun Run 5K (Dewasa) atau Kids Dash 1K (Anak-anak).</p>
                </div>
              </li>
              <li>
                <span class="c-step-num mono">02</span>
                <div class="c-step-body">
                  <strong>Isi Biodata &amp; Ukuran Jersey</strong>
                  <p>Lengkapi identitas peserta serta kontak darurat untuk pencetakan BIB fisik.</p>
                </div>
              </li>
              <li>
                <span class="c-step-num mono">03</span>
                <div class="c-step-body">
                  <strong>Pengambilan Race Pack di JTOWN</strong>
                  <p>Ambil jersey resmi dan nomor dada (BIB) pada 22–23 Januari 2027.</p>
                </div>
              </li>
            </ol>
          </div>

          <div class="venue-info-card card">
            <span class="venue-badge">
              <MapPin :size="14" />
              Pusat Kegiatan &amp; Race Pack
            </span>
            <h3>{{ DEFAULT_EVENT_INFO.venue }}</h3>
            <p class="venue-address-desc">{{ DEFAULT_EVENT_INFO.racePackLocation }}</p>

            <dl class="venue-meta-list">
              <div>
                <dt>Hari Pelaksanaan</dt>
                <dd>{{ DEFAULT_EVENT_INFO.eventDateLabel }}</dd>
              </div>
              <div>
                <dt>Waktu Acara</dt>
                <dd>{{ DEFAULT_EVENT_INFO.eventTimeLabel }}</dd>
              </div>
              <div>
                <dt>Pengambilan Race Pack</dt>
                <dd>22–23 Januari 2027</dd>
              </div>
            </dl>

            <button
              type="button"
              class="btn btn-primary btn-lg venue-cta"
              @click="store.startRegistration('funrun')"
            >
              <Bell v-if="isComingSoon" :size="16" />
              <span>{{ isComingSoon ? 'Daftar Pengingat Pembukaan' : 'Mulai Pendaftaran' }}</span>
              <ArrowRight v-if="!isComingSoon" :size="16" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- CORPORATE 2-COLUMN SPLIT FAQ -->
    <section class="section">
      <div class="container faq-split-grid">
        <div class="faq-intro">
          <span class="section-kicker">Informasi &amp; Bantuan</span>
          <h2>Pertanyaan yang Sering Diajukan</h2>
          <p>
            Ringkasan ketentuan lomba, pengambilan perlengkapan lari, dan mekanisme pemberitahuan
            pembukaan tiket {{ DEFAULT_EVENT_INFO.eventTitle }}.
          </p>
        </div>

        <div class="faq-list">
          <div
            v-for="(item, idx) in FAQ_ITEMS"
            :key="item.q"
            class="faq-row"
            :class="{ open: openFaqIdx === idx }"
          >
            <button type="button" class="faq-q" @click="toggleFaq(idx)">
              <span>{{ item.q }}</span>
              <ChevronDown :size="18" class="faq-chevron" />
            </button>
            <p v-if="openFaqIdx === idx" class="faq-a">{{ item.a }}</p>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.hero {
  position: relative;
  overflow: hidden;
  color: #ffffff;
  padding: 56px 0 68px;
}

.hero-grid {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 48px;
  align-items: center;
}

.hero-eyebrow {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(167, 243, 208, 0.22);
  font-size: 0.8125rem;
  font-weight: 500;
  color: #e2f8ec;
  margin-bottom: 20px;
}

.eyebrow-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
  color: #86efac;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #4ade80;
  box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.22);
}

.eyebrow-divider {
  color: rgba(255, 255, 255, 0.35);
}

.eyebrow-date {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #d1fae5;
}

.hero-copy h1 {
  font-size: clamp(2.15rem, 3.8vw, 3.1rem);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.032em;
  margin-bottom: 18px;
  color: #ffffff;
}

.hero-copy h1 span {
  color: #86efac;
}

.hero-desc {
  font-size: 1rem;
  line-height: 1.68;
  color: rgba(226, 248, 236, 0.88);
  max-width: 54ch;
  margin-bottom: 28px;
}

.hero-desc strong {
  color: #ffffff;
  font-weight: 600;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 32px;
}

.btn-hero-ghost {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  border: 1px solid rgba(167, 243, 208, 0.28);
}

.btn-hero-ghost:hover {
  background: rgba(255, 255, 255, 0.15);
}

.hero-facts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin: 0;
  padding-top: 22px;
  border-top: 1px solid rgba(167, 243, 208, 0.18);
}

.hero-fact dt {
  font-size: 0.75rem;
  font-weight: 500;
  color: rgba(167, 243, 208, 0.75);
  margin-bottom: 3px;
}

.hero-fact dd {
  margin: 0;
  font-size: 0.86rem;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: -0.01em;
}

/* Unified Right Showcase Card */
.hero-showcase {
  overflow: hidden;
  border-radius: var(--radius-xl);
  background: #ffffff;
  color: var(--text-primary);
  border: 1px solid rgba(167, 243, 208, 0.28);
}

.showcase-media {
  position: relative;
  aspect-ratio: 16 / 9.5;
  background: #031d14;
  overflow: hidden;
}

.showcase-media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
}

.showcase-media-caption {
  position: absolute;
  inset: auto 0 0 0;
  padding: 20px 22px 16px;
  background: linear-gradient(to top, rgba(4, 41, 29, 0.92) 0%, rgba(4, 41, 29, 0) 100%);
  color: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.showcase-location {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.75rem;
  font-weight: 500;
  color: #86efac;
}

.showcase-media-caption strong {
  font-size: 0.98rem;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.showcase-status-bar {
  padding: 18px 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border-color);
}

.showcase-status-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.showcase-kicker {
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--text-muted);
}

.showcase-status-title h2 {
  font-size: 1.06rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.showcase-countdown {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-dark);
  color: #86efac;
  padding: 7px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8125rem;
  font-weight: 600;
}

.showcase-categories {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.showcase-cat-col {
  padding: 16px 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.showcase-cat-col + .showcase-cat-col {
  border-left: 1px solid var(--border-color);
}

.showcase-cat-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.showcase-cat-top strong {
  display: block;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: -0.015em;
}

.showcase-cat-age {
  display: block;
  font-size: 0.75rem;
  color: var(--text-muted);
  margin-top: 1px;
}

.showcase-dist {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--bg-muted);
  padding: 2px 8px;
  border-radius: 6px;
  white-space: nowrap;
}

.showcase-cat-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--bg-muted);
}

.showcase-price-label {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.showcase-soon-tag {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--hero-red);
}

.showcase-price-val {
  font-size: 0.9rem;
  color: var(--bg-dark);
}

/* Editorial Section Layout */
.section {
  position: relative;
  padding: 72px 0;
}

.section-sage {
  background: var(--bg-muted);
  border-top: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
}

.section-head-split {
  display: grid;
  grid-template-columns: 1fr 0.95fr;
  gap: 32px;
  align-items: end;
  padding-bottom: 24px;
  margin-bottom: 32px;
  border-bottom: 1px solid var(--border-color);
}

.section-kicker {
  display: inline-block;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--hero-red);
  letter-spacing: -0.005em;
  margin-bottom: 6px;
  text-transform: capitalize;
}

.section-head-split h2 {
  font-size: clamp(1.55rem, 2.5vw, 2.05rem);
  letter-spacing: -0.03em;
}

.section-sub {
  color: var(--text-secondary);
  font-size: 0.95rem;
  line-height: 1.65;
}

/* Category Cards */
.cat-card {
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.cat-card:hover {
  border-color: var(--border-strong);
  box-shadow: var(--shadow-md);
}

.cat-mockup-img {
  position: relative;
  aspect-ratio: 16 / 9.2;
  background: var(--bg-dark);
  overflow: hidden;
}

.cat-mockup-img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
  transition: transform 0.45s var(--ease-out);
}

.cat-card:hover .cat-mockup-img img {
  transform: scale(1.025);
}

.cat-img-overlay {
  position: absolute;
  inset: auto 0 0 0;
  padding: 14px 20px;
  background: linear-gradient(to top, rgba(4, 41, 29, 0.85), transparent);
  display: flex;
  align-items: center;
  gap: 10px;
}

.cat-img-pill {
  background: #4ade80;
  color: #04291d;
  font-size: 0.75rem;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 6px;
}

.cat-img-time {
  color: #ffffff;
  font-size: 0.78rem;
  font-weight: 500;
}

.cat-body {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}

.cat-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.cat-audience {
  display: block;
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.cat-header-row h3 {
  font-size: 1.3rem;
  letter-spacing: -0.025em;
}

.cat-price-block {
  text-align: right;
  flex-shrink: 0;
}

.cat-price-caption {
  display: block;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 2px;
}

.cat-soon-text {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--hero-red);
}

.cat-price-main {
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--text-primary);
}

.cat-sub {
  color: var(--text-secondary);
  font-size: 0.92rem;
  line-height: 1.6;
}

.quota-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.quota-text {
  display: flex;
  justify-content: space-between;
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.quota-bar {
  height: 5px;
  border-radius: 999px;
  background: var(--border-color);
  overflow: hidden;
}

.quota-fill {
  height: 100%;
  border-radius: 999px;
}

.perk-section {
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.perk-heading {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
}

.perk-grid {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 14px;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.perk-grid li {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  line-height: 1.4;
}

.perk-icon {
  color: var(--hero-red);
  flex-shrink: 0;
  margin-top: 2px;
}

.cat-footer {
  margin-top: auto;
  padding-top: 8px;
}

.cat-btn {
  width: 100%;
}

/* Asymmetric Editorial Gallery */
.editorial-gallery {
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 22px;
  align-items: stretch;
}

.gallery-feature {
  margin: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.gallery-feature-img {
  aspect-ratio: 16 / 10;
  background: var(--bg-dark);
  overflow: hidden;
}

.gallery-feature-img img,
.gallery-horiz-img img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
  transition: transform 0.4s var(--ease-out);
}

.gallery-feature:hover .gallery-feature-img img,
.gallery-horizontal:hover .gallery-horiz-img img {
  transform: scale(1.03);
}

.gallery-feature-body {
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}

.gallery-side-stack {
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.gallery-horizontal {
  margin: 0;
  overflow: hidden;
  display: grid;
  grid-template-columns: 210px 1fr;
  flex: 1;
}

.gallery-horiz-img {
  background: var(--bg-dark);
  overflow: hidden;
  height: 100%;
  min-height: 168px;
}

.gallery-horiz-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 6px;
}

.gallery-tag {
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--hero-red);
}

.gallery-feature-body h3,
.gallery-horiz-body h3 {
  font-size: 1.08rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.gallery-feature-body p,
.gallery-horiz-body p {
  font-size: 0.875rem;
  color: var(--text-secondary);
  line-height: 1.55;
}

/* Connected Pricing Schedule Matrix */
.tier-matrix {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  overflow: hidden;
}

.tier-col {
  padding: 24px 22px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tier-col + .tier-col {
  border-left: 1px solid var(--border-color);
}

.tier-col-active {
  background: #f5fbf7;
}

.tier-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.tier-step-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
}

.tier-col-title {
  font-size: 1.12rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.tier-col-desc {
  font-size: 0.83rem;
  color: var(--text-secondary);
  line-height: 1.55;
  margin-bottom: 6px;
}

.tier-col-dates {
  font-size: 0.76rem;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tier-col-rates {
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tier-rate-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.84rem;
}

.tier-rate-row span {
  color: var(--text-secondary);
}

.tier-rate-soon {
  color: var(--hero-red);
  font-size: 0.8rem;
  font-weight: 600;
}

/* Venue & Registration Flow Panel */
.venue-panel {
  border-radius: var(--radius-xl);
  padding: 40px;
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 36px;
  align-items: center;
  color: #ffffff;
  box-shadow: var(--shadow-lg);
}

.venue-kicker {
  display: inline-block;
  font-size: 0.78rem;
  font-weight: 600;
  color: #86efac;
  margin-bottom: 6px;
}

.venue-steps-col h2 {
  font-size: clamp(1.5rem, 2.3vw, 1.85rem);
  margin-bottom: 10px;
}

.venue-lead {
  color: rgba(226, 248, 236, 0.82);
  font-size: 0.92rem;
  max-width: 52ch;
  margin-bottom: 24px;
}

.connected-steps {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.connected-steps li {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.connected-steps li:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 15px;
  top: 34px;
  bottom: -16px;
  width: 1px;
  background: rgba(134, 239, 172, 0.25);
}

.c-step-num {
  width: 31px;
  height: 31px;
  border-radius: 8px;
  background: rgba(74, 222, 128, 0.16);
  border: 1px solid rgba(134, 239, 172, 0.35);
  color: #86efac;
  font-size: 0.78rem;
  font-weight: 600;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.c-step-body strong {
  display: block;
  font-size: 0.94rem;
  font-weight: 600;
  color: #ffffff;
  margin-bottom: 2px;
}

.c-step-body p {
  font-size: 0.85rem;
  color: rgba(226, 248, 236, 0.8);
}

.venue-info-card {
  padding: 26px;
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.venue-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--hero-red);
}

.venue-info-card h3 {
  font-size: 1.2rem;
}

.venue-address-desc {
  font-size: 0.86rem;
  color: var(--text-secondary);
  line-height: 1.55;
}

.venue-meta-list {
  margin: 4px 0 6px;
  padding: 12px 0;
  border-top: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.venue-meta-list div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 0.82rem;
}

.venue-meta-list dt {
  color: var(--text-muted);
}

.venue-meta-list dd {
  margin: 0;
  font-weight: 600;
  color: var(--text-primary);
  text-align: right;
}

.venue-cta {
  width: 100%;
}

/* 2-Column Split Corporate FAQ */
.faq-split-grid {
  display: grid;
  grid-template-columns: 0.38fr 0.62fr;
  gap: 48px;
  align-items: start;
}

.faq-intro h2 {
  font-size: clamp(1.5rem, 2.3vw, 1.9rem);
  margin-bottom: 12px;
}

.faq-intro p {
  font-size: 0.92rem;
  color: var(--text-secondary);
  line-height: 1.65;
}

.faq-list {
  border-top: 1px solid var(--border-color);
}

.faq-row {
  border-bottom: 1px solid var(--border-color);
}

.faq-q {
  width: 100%;
  background: transparent;
  border: none;
  padding: 18px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  text-align: left;
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.98rem;
  letter-spacing: -0.015em;
  color: var(--text-primary);
  cursor: pointer;
}

.faq-chevron {
  color: var(--text-muted);
  transition: transform 0.2s ease;
  flex-shrink: 0;
}

.faq-row.open .faq-chevron {
  transform: rotate(180deg);
  color: var(--hero-red);
}

.faq-a {
  padding: 0 4px 18px;
  color: var(--text-secondary);
  font-size: 0.92rem;
  line-height: 1.65;
}

@media (max-width: 980px) {
  .hero-grid,
  .section-head-split,
  .editorial-gallery,
  .venue-panel,
  .faq-split-grid {
    grid-template-columns: 1fr;
    gap: 28px;
  }

  .tier-matrix {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .tier-col:nth-child(3) {
    border-left: none;
  }

  .tier-col:nth-child(3),
  .tier-col:nth-child(4) {
    border-top: 1px solid var(--border-color);
  }
}

@media (max-width: 640px) {
  .hero {
    padding: 34px 0 44px;
  }

  .hero-copy h1 {
    font-size: 1.85rem;
    margin-bottom: 12px;
  }

  .hero-desc {
    font-size: 0.94rem;
    margin-bottom: 20px;
  }

  .hero-actions {
    flex-direction: column;
    width: 100%;
    margin-bottom: 24px;
  }

  .hero-actions .btn {
    width: 100%;
  }

  .hero-facts {
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .showcase-status-bar {
    padding: 15px 16px;
  }

  .showcase-countdown {
    width: 100%;
    justify-content: center;
  }

  .showcase-categories {
    grid-template-columns: 1fr;
  }

  .showcase-cat-col {
    padding: 14px 16px;
  }

  .showcase-cat-col + .showcase-cat-col {
    border-left: none;
    border-top: 1px solid var(--border-color);
  }

  .section {
    padding: 48px 0;
  }

  .section-head-split {
    margin-bottom: 22px;
    padding-bottom: 18px;
    gap: 10px;
  }

  .cat-body {
    padding: 18px;
  }

  .perk-grid {
    grid-template-columns: 1fr;
  }

  .gallery-horizontal {
    grid-template-columns: 1fr;
  }

  .gallery-horiz-img {
    aspect-ratio: 16 / 9;
  }

  .tier-matrix {
    grid-template-columns: 1fr;
  }

  .tier-col + .tier-col {
    border-left: none;
    border-top: 1px solid var(--border-color);
  }

  .venue-panel {
    padding: 22px;
    gap: 22px;
  }

  .venue-info-card {
    padding: 20px;
  }

  .faq-q {
    padding: 15px 2px;
    font-size: 0.94rem;
  }
}
</style>
