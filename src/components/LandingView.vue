<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, Bell, Calendar, Check, ChevronDown, Clock, MapPin, Navigation } from 'lucide-vue-next'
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
    return { label: 'Coming Soon', cls: 'badge-lime' }
  }
  const status = getTierStatus(tier, store.effectiveNowMs.value)
  if (status === 'ACTIVE') return { label: 'Aktif Sekarang', cls: 'badge-lime' }
  if (status === 'UPCOMING') return { label: 'Segera Hadir', cls: 'badge-bank' }
  if (status === 'DISABLED') return { label: 'Nonaktif', cls: 'badge-neutral' }
  return { label: 'Berakhir', cls: 'badge-neutral' }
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
          <div class="hero-meta-row">
            <span v-if="isComingSoon" class="badge badge-lime">Penjualan Tiket Coming Soon</span>
            <span v-else-if="isClosed" class="badge badge-danger">Penjualan Ditutup</span>
            <span v-else class="badge badge-lime">Pendaftaran Dibuka</span>
            <span class="hero-meta-item">
              <Calendar :size="15" />
              {{ DEFAULT_EVENT_INFO.eventDateLabel }}
            </span>
          </div>

          <div class="hero-accent-bars" aria-hidden="true">
            <span></span>
            <span></span>
            <span></span>
          </div>

          <h1>
            Lari Seru Bertema Superhero di <span>{{ DEFAULT_EVENT_INFO.venue }}</span>
          </h1>

          <p class="hero-desc">
            Nuansa acara penuh energi dengan visual pahlawan super untuk kategori
            <strong>Fun Run 5K (Dewasa)</strong> dan <strong>Kid Dash 1.5K (Anak-anak)</strong>.
            Peserta berlari nyaman memakai jersey resmi tanpa perlu mengenakan kostum khusus.
          </p>

          <div class="hero-actions">
            <button
              v-if="isComingSoon"
              type="button"
              class="btn btn-lime btn-lg"
              @click="store.startRegistration('funrun')"
            >
              <Bell :size="18" />
              <span>Ingatkan Saya Saat Dibuka</span>
            </button>
            <template v-else-if="!isClosed">
              <button
                type="button"
                class="btn btn-lime btn-lg"
                @click="store.startRegistration('funrun')"
              >
                <span>Daftar Fun Run (Dewasa)</span>
                <ArrowRight :size="17" />
              </button>
              <button
                type="button"
                class="btn btn-primary btn-lg"
                @click="store.startRegistration('kiddash')"
              >
                <span>Daftar Kid Dash (Anak)</span>
                <ArrowRight :size="17" />
              </button>
            </template>

            <button type="button" class="btn btn-hero-ghost btn-lg" @click="scrollToRoute">
              <Navigation :size="17" />
              <span>Lihat Rute Lari</span>
            </button>
          </div>
        </div>

        <!-- HERO SUPERHERO VISUAL + COMING SOON SCHEDULE CARD -->
        <div class="hero-visual-stack">
          <div class="hero-photo-card">
            <img
              :src="heroMockup.imageUrl"
              :alt="heroMockup.title"
              loading="eager"
            />
            <div class="hero-photo-overlay">
              <div class="hero-photo-location">
                <MapPin :size="14" />
                <span>{{ DEFAULT_EVENT_INFO.venue }}</span>
              </div>
              <strong>{{ DEFAULT_EVENT_INFO.eventTitle }}</strong>
            </div>
          </div>

          <div class="hero-schedule-card card-elevated">
            <div class="hsc-head">
              <div class="hsc-title-group">
                <span class="hsc-kicker">
                  {{
                    isComingSoon
                      ? 'Menuju Hari Acara • 24 Jan 2027'
                      : isClosed
                        ? 'Status Penjualan'
                        : `Periode Aktif • ${activeTier.tag}`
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

              <div v-if="!isClosed" class="hsc-timer">
                <Clock :size="14" />
                <span class="mono">{{ isComingSoon ? eventCountdownText : countdownText }}</span>
              </div>
            </div>

            <div class="hsc-prices">
              <div
                v-for="cat in store.categories.value"
                :key="cat.id"
                class="hsc-price-item"
              >
                <div class="hsc-cat-label">
                  <div>
                    <strong>{{ cat.id === 'funrun' ? 'Fun Run' : 'Kid Dash' }}</strong>
                    <span class="hsc-cat-sub">{{ cat.id === 'funrun' ? 'Dewasa' : 'Anak-anak' }}</span>
                  </div>
                  <span class="hsc-dist-pill mono">{{ cat.distanceLabel }}</span>
                </div>
                <div class="hsc-price-val">
                  <span class="hsc-val-label">{{ isComingSoon ? 'Status Tiket' : 'Tarif Aktif' }}</span>
                  <strong v-if="isComingSoon" class="hsc-coming-soon">Coming Soon</strong>
                  <strong v-else class="mono">
                    {{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 2 TICKET CATEGORIES (ALL COMING SOON UNTIL SALES OPEN) -->
    <section class="section kinetic-grid-bg">
      <div class="container">
        <div class="section-head">
          <span class="section-kicker">Kategori Lomba</span>
          <h2>Fun Run Dewasa &amp; Kid Dash Anak</h2>
          <p class="section-sub">
            Nikmati kemeriahan acara bertema superhero dengan jersey olahraga reguler tanpa perlu
            memakai kostum khusus di {{ DEFAULT_EVENT_INFO.venue }}.
          </p>
        </div>

        <div class="grid-2">
          <article
            v-for="cat in store.categories.value"
            :key="cat.id"
            class="cat-card card-elevated"
          >
            <div class="cat-mockup-img">
              <img
                :src="cat.imageUrl"
                :alt="cat.name"
                loading="lazy"
              />
              <span class="cat-img-pill">{{ cat.distanceLabel }} &middot; Flag Off {{ cat.flagOffTime }}</span>
            </div>

            <div class="cat-body">
              <div class="cat-head-line">
                <span class="cat-audience">{{ cat.audienceLabel }}</span>
                <span class="cat-age">{{ cat.ageRequirement }}</span>
              </div>

              <h3>{{ cat.name }}</h3>
              <p class="cat-sub">{{ cat.subtitle }}</p>

              <div class="cat-price-box">
                <div>
                  <div class="cat-price-label">
                    {{ isComingSoon ? 'Status Penjualan Tiket' : `Tarif ${activeTier.tag}` }}
                  </div>
                  <div v-if="isComingSoon" class="cat-price-soon">
                    Coming Soon &mdash; Segera Diumumkan
                  </div>
                  <div v-else class="cat-price-main mono">
                    {{ formatIDR(getCategoryPrice(activeTier, cat.id)) }}
                  </div>
                </div>
                <span v-if="isComingSoon" class="badge badge-lime">Segera Hadir</span>
              </div>

              <div v-if="!isComingSoon" class="quota-wrap">
                <div class="quota-text">
                  <span>Slot terisi {{ cat.registeredCount }} dari {{ cat.quota }}</span>
                  <strong>{{ quotaPercent(cat) }}%</strong>
                </div>
                <div class="quota-bar">
                  <div
                    class="quota-fill"
                    :style="{ width: `${quotaPercent(cat)}%`, backgroundColor: cat.accentColor }"
                  ></div>
                </div>
              </div>

              <ul class="perk-list">
                <li v-for="perk in cat.perks" :key="perk">
                  <Check :size="15" class="perk-icon" />
                  <span>{{ perk }}</span>
                </li>
              </ul>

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
                      ? 'Coming Soon — Ingatkan Saya'
                      : isClosed
                        ? 'Penjualan Ditutup'
                        : `Daftar ${cat.name}`
                  }}
                </span>
                <ArrowRight v-if="!isComingSoon && !isClosed" :size="16" />
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- INTERACTIVE RUNNING ROUTE SECTION -->
    <RouteMapSection />

    <!-- GALLERY SECTION WITH UNIVERSAL SUPERHERO VISUALS -->
    <section class="section section-sage">
      <div class="container section-inner">
        <div class="section-head">
          <span class="section-kicker">Konsep Visual Acara</span>
          <h2>Tema Superhero Penuh Energi di {{ DEFAULT_EVENT_INFO.venue }}</h2>
          <p class="section-sub">
            Gerbang acara, maskot pahlawan, dan area foto hadir dengan warna-warni superhero klasik,
            sementara seluruh peserta berlari bebas mengenakan pakaian lari yang nyaman.
          </p>
        </div>

        <div class="grid-3">
          <figure v-for="item in EVENT_GALLERY" :key="item.id" class="mockup-card card">
            <div class="mockup-img-wrap">
              <img
                :src="item.imageUrl"
                :alt="item.title"
                loading="lazy"
              />
            </div>
            <figcaption class="mockup-caption">
              <span class="mockup-tag-text">{{ item.tag }}</span>
              <strong>{{ item.title }}</strong>
              <p>{{ item.caption }}</p>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>

    <!-- PRICING WAVE SCHEDULE (COMING SOON) -->
    <section class="section">
      <div class="container">
        <div class="section-head">
          <span class="section-kicker">Rencana Gelombang Tiket</span>
          <h2>Jadwal Early Bird, Presale &amp; Reguler</h2>
          <p class="section-sub">
            {{
              isComingSoon
                ? 'Penjualan tiket belum dibuka. Seluruh gelombang tarif masih berstatus Coming Soon dan akan diumumkan resmi menjelang pembukaan.'
                : 'Tarif tiket otomatis berganti mengikuti jadwal jam yang telah ditentukan.'
            }}
          </p>
        </div>

        <div class="tier-timeline-grid">
          <div
            v-for="tier in store.tiers.value"
            :key="tier.id"
            class="tier-card card"
            :class="{ 'tier-card-active': !isComingSoon && !isClosed && tier.id === activeTier.id }"
          >
            <div class="tier-card-top">
              <strong>{{ tier.name }}</strong>
              <span class="badge" :class="tierStatusBadge(tier).cls">
                {{ tierStatusBadge(tier).label }}
              </span>
            </div>

            <div class="tier-card-window">
              <template v-if="isComingSoon">
                <div>Jadwal &amp; Harga: Segera Diumumkan</div>
                <div>Menuju 24 Januari 2027</div>
              </template>
              <template v-else>
                <div>Mulai: {{ formatDateTimeID(tier.startAt) }}</div>
                <div>Akhir: {{ formatDateTimeID(tier.endAt) }}</div>
              </template>
            </div>

            <div class="tier-card-prices">
              <div class="tcp-row">
                <span>Fun Run (Dewasa)</span>
                <strong v-if="isComingSoon" class="tcp-soon">Coming Soon</strong>
                <strong v-else class="mono">{{ formatIDR(tier.prices.funrun) }}</strong>
              </div>
              <div class="tcp-row">
                <span>Kid Dash (Anak)</span>
                <strong v-if="isComingSoon" class="tcp-soon">Coming Soon</strong>
                <strong v-else class="mono">{{ formatIDR(tier.prices.kiddash) }}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- VENUE & RACE PACK INFO BANNER -->
    <section class="section section-sage">
      <div class="container section-inner">
        <div class="venue-banner track-surface">
          <div class="venue-left">
            <span class="venue-kicker">Alur Pendaftaran Nanti</span>
            <h2>3 Langkah Mudah Saat Penjualan Dibuka</h2>
            <div class="steps-clean">
              <div class="step-clean">
                <span class="step-num">01</span>
                <div>
                  <strong>Pilih Tiket Fun Run / Kid Dash</strong>
                  <p>Tentukan kategori dewasa (5K) atau anak-anak (1.5K).</p>
                </div>
              </div>
              <div class="step-clean">
                <span class="step-num">02</span>
                <div>
                  <strong>Lengkapi Biodata Nomor Dada (BIB)</strong>
                  <p>Isi data diri, ukuran jersey, dan kontak darurat untuk Race Pack.</p>
                </div>
              </div>
              <div class="step-clean">
                <span class="step-num">03</span>
                <div>
                  <strong>Bayar &amp; Ambil Race Pack di JTOWN</strong>
                  <p>Nomor BIB fisik dan jersey diambil pada 22–23 Januari 2027.</p>
                </div>
              </div>
            </div>
          </div>

          <div class="venue-right card">
            <div class="venue-pin-head">
              <MapPin :size="18" />
              <span>Lokasi Acara &amp; Race Pack</span>
            </div>
            <h3>{{ DEFAULT_EVENT_INFO.venue }}</h3>
            <p>{{ DEFAULT_EVENT_INFO.racePackLocation }}</p>
            <button
              type="button"
              class="btn btn-primary"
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

    <!-- FAQ -->
    <section class="section">
      <div class="container faq-container">
        <div class="section-head">
          <span class="section-kicker">Informasi Acara</span>
          <h2>Pertanyaan yang Sering Diajukan</h2>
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

.hero-arc-ornament {
  position: absolute;
  top: -80px;
  right: -60px;
  width: 560px;
  height: 560px;
  pointer-events: none;
}

.hero-grid {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: 1.02fr 0.98fr;
  gap: 44px;
  align-items: center;
}

.hero-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.hero-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.875rem;
  font-weight: 600;
  color: #bbf7d0;
}

.hero-accent-bars {
  display: flex;
  gap: 6px;
  margin-bottom: 14px;
}

.hero-accent-bars span {
  height: 5px;
  border-radius: 3px;
  transform: skewX(-22deg);
}

.hero-accent-bars span:nth-child(1) {
  width: 44px;
  background: #4ade80;
}

.hero-accent-bars span:nth-child(2) {
  width: 18px;
  background: #86efac;
}

.hero-accent-bars span:nth-child(3) {
  width: 9px;
  background: rgba(255, 255, 255, 0.5);
}

.hero-copy h1 {
  font-size: clamp(2.1rem, 4vw, 3rem);
  line-height: 1.12;
  margin-bottom: 16px;
  color: #ffffff;
}

.hero-copy h1 span {
  color: #86efac;
}

.hero-desc {
  font-size: 1.02rem;
  line-height: 1.65;
  color: #d1fae5;
  max-width: 54ch;
  margin-bottom: 28px;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.btn-hero-ghost {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
  border: 1px solid rgba(167, 243, 208, 0.35);
}

.btn-hero-ghost:hover {
  background: rgba(255, 255, 255, 0.18);
}

.hero-visual-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.hero-photo-card {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: 20px;
  overflow: hidden;
  background: #031d14;
  border: 1px solid rgba(167, 243, 208, 0.28);
  box-shadow: var(--shadow-lg);
}

.hero-photo-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
}

.hero-photo-overlay {
  position: absolute;
  inset: auto 0 0 0;
  padding: 20px;
  background: linear-gradient(to top, rgba(4, 41, 29, 0.92), rgba(4, 41, 29, 0));
  color: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.hero-photo-location {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.78rem;
  color: #86efac;
  font-weight: 600;
}

.hero-photo-overlay strong {
  font-family: var(--font-display);
  font-size: 1.02rem;
  font-weight: 600;
}

.hero-schedule-card {
  padding: 20px 22px;
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.hsc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.hsc-title-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.hsc-kicker {
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted);
}

.hsc-head h2 {
  font-size: 1.18rem;
  line-height: 1.25;
}

.hsc-timer {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-dark);
  color: #86efac;
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 0.84rem;
  font-weight: 600;
  flex-shrink: 0;
}

.hsc-prices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.hsc-price-item {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 14px;
  padding: 13px 15px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}

.hsc-cat-label {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.hsc-cat-label strong {
  display: block;
  font-family: var(--font-display);
  font-size: 0.96rem;
  line-height: 1.2;
  color: var(--text-primary);
}

.hsc-cat-sub {
  display: block;
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--text-muted);
  margin-top: 2px;
}

.hsc-dist-pill {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--bg-dark);
  background: #ffffff;
  border: 1px solid var(--border-color);
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
}

.hsc-price-val {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 9px;
  border-top: 1px dashed var(--border-strong);
}

.hsc-val-label {
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted);
}

.hsc-price-val strong {
  font-size: 0.96rem;
  color: var(--bg-dark);
}

.hsc-coming-soon {
  color: var(--hero-red) !important;
  font-family: var(--font-display);
  font-size: 0.82rem !important;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  background: #ffffff;
  border: 1px solid var(--border-color);
  padding: 3px 9px;
  border-radius: 999px;
}

.section {
  position: relative;
  padding: 64px 0;
}

.section-inner {
  position: relative;
  z-index: 1;
}

.section-sage {
  position: relative;
  overflow: hidden;
  background: var(--bg-muted);
  border-top: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
}

.section-head {
  margin-bottom: 28px;
}

.section-kicker {
  display: inline-block;
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--hero-red);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 6px;
}

.section-head h2 {
  font-size: clamp(1.55rem, 2.7vw, 2.1rem);
}

.section-sub {
  color: var(--text-secondary);
  margin-top: 8px;
  max-width: 60ch;
}

.cat-card {
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transition: transform 0.24s var(--ease-out), box-shadow 0.24s var(--ease-out);
}

.cat-card:hover {
  transform: translateY(-3px);
  box-shadow: var(--shadow-lg);
}

.cat-mockup-img {
  position: relative;
  aspect-ratio: 16 / 9;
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
  transform: scale(1.03);
}

.cat-img-pill {
  position: absolute;
  left: 14px;
  bottom: 12px;
  background: rgba(4, 41, 29, 0.9);
  color: #86efac;
  font-size: 0.75rem;
  font-weight: 700;
  padding: 5px 12px;
  border-radius: 999px;
}

.cat-body {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.cat-head-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.cat-audience {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.8rem;
  color: var(--hero-red);
  letter-spacing: 0.04em;
}

.cat-age {
  font-size: 0.78rem;
  color: var(--text-muted);
  font-weight: 500;
}

.cat-body h3 {
  font-size: 1.35rem;
}

.cat-sub {
  color: var(--text-secondary);
  font-size: 0.92rem;
}

.cat-price-box {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  padding: 14px 16px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.cat-price-label {
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted);
}

.cat-price-soon {
  font-family: var(--font-display);
  font-size: 1.12rem;
  font-weight: 700;
  color: var(--bg-dark);
}

.cat-price-main {
  font-size: 1.55rem;
  font-weight: 700;
  color: var(--text-primary);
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
  height: 6px;
  border-radius: 999px;
  background: var(--border-color);
  overflow: hidden;
}

.quota-fill {
  height: 100%;
  border-radius: 999px;
}

.perk-list {
  list-style: none;
  padding: 0;
  margin: 4px 0 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.88rem;
  color: var(--text-secondary);
  flex: 1;
}

.perk-list li {
  display: flex;
  align-items: center;
  gap: 8px;
}

.perk-icon {
  color: var(--hero-red);
  flex-shrink: 0;
}

.cat-btn {
  width: 100%;
  margin-top: auto;
}

.mockup-card {
  margin: 0;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.mockup-img-wrap {
  aspect-ratio: 16 / 9;
  background: var(--bg-dark);
  overflow: hidden;
}

.mockup-img-wrap img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
  transition: transform 0.4s var(--ease-out);
}

.mockup-card:hover .mockup-img-wrap img {
  transform: scale(1.04);
}

.mockup-caption {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}

.mockup-tag-text {
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--hero-red);
  letter-spacing: 0.06em;
}

.mockup-caption strong {
  font-family: var(--font-display);
  font-size: 1.04rem;
}

.mockup-caption p {
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.tier-timeline-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}

.tier-card {
  padding: 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
}

.tier-card-active {
  border: 2px solid var(--hero-red);
  background: #f6fbf7;
}

.tier-card-top {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: nowrap;
}

.tier-card-top strong {
  font-family: var(--font-display);
  font-size: 0.94rem;
  white-space: nowrap;
}

.tier-card-window {
  font-size: 0.8rem;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.tier-card-prices {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px dashed var(--border-strong);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tcp-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.84rem;
}

.tcp-soon {
  color: var(--hero-red);
  font-family: var(--font-display);
  font-size: 0.76rem;
  font-weight: 700;
  text-transform: uppercase;
}

.venue-banner {
  position: relative;
  overflow: hidden;
  color: #ffffff;
  border-radius: var(--radius-xl);
  padding: 36px;
  display: grid;
  grid-template-columns: 1.28fr 0.72fr;
  gap: 28px;
  align-items: center;
  box-shadow: var(--shadow-lg);
}

.venue-left,
.venue-right {
  position: relative;
  z-index: 1;
}

.venue-kicker {
  display: inline-block;
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #86efac;
  margin-bottom: 8px;
}

.venue-left h2 {
  font-size: 1.65rem;
  margin-bottom: 20px;
}

.steps-clean {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.step-clean {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.step-num {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.82rem;
  color: #04291d;
  background: #4ade80;
  padding: 4px 10px;
  border-radius: 999px;
  flex-shrink: 0;
}

.step-clean p {
  font-size: 0.86rem;
  color: #d1fae5;
}

.venue-right {
  padding: 24px;
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.venue-pin-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--hero-red);
}

.venue-right p {
  font-size: 0.86rem;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.faq-container {
  max-width: 820px;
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
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 1.02rem;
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
  font-size: 0.94rem;
}

@media (max-width: 980px) {
  .hero-grid,
  .venue-banner {
    grid-template-columns: 1fr;
  }

  .tier-timeline-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .hsc-prices,
  .tier-timeline-grid {
    grid-template-columns: 1fr;
  }

  .venue-banner {
    padding: 24px;
  }
}
</style>
