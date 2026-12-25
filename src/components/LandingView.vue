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
} from '@lucide/vue'
import RunnerBackdrop from '@/components/RunnerBackdrop.vue'
import WhatsAppBadge from '@/components/WhatsAppBadge.vue'
import XmasPropSvg from '@/components/christmas/XmasPropSvg.vue'
import XmasSectionGarnish from '@/components/christmas/XmasSectionGarnish.vue'
import {
  DEFAULT_EVENT_INFO,
  EVENT_GALLERY,
  FAQ_ITEMS,
  NATAL_NEW_YEAR_PROMO,
} from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import type { PricingTier, RaceCategory } from '@/types/funrun'
import {
  formatCountdown,
  formatDateTimeID,
  formatIDR,
  formatTierEndID,
  formatWaveShortPeriod,
  getCategoryPrice,
  getNormalPrice,
  getPublicWaveQuotaDisplay,
  getTierStatus,
  isAdditionalTierVisible,
  isNatalPromoWindowWib,
  isWaveQuotaExhausted,
  parseLocalDateTime,
  resolveCategoryCountdown,
  resolveEffectiveCategoryOffer,
  resolveTierCountdown,
  shouldHidePublicWaveSlots,
  shouldShowCrossedNormalPrice,
  type EffectiveCategoryOffer,
} from '@/utils/pricing'

const store = useFunrunStore()
const isChristmasSeason = store.isChristmasSeason
const openFaqIdx = ref<number | null>(0)

const activeTier = computed(() => store.pricingState.value.activeTier)
const upcomingTier = computed(() => store.pricingState.value.nextTier ?? activeTier.value)
const countdownText = computed(() => formatCountdown(store.pricingState.value.msUntilChange))
const hasSaleCountdown = computed(() => store.pricingState.value.msUntilChange > 0)
const salesStatus = computed(() => store.effectiveSalesStatus.value)
const isComingSoon = computed(() => salesStatus.value === 'COMING_SOON')
const isClosed = computed(() => salesStatus.value === 'CLOSED')
const displayTier = computed(() => (isComingSoon.value ? upcomingTier.value : activeTier.value))
const mainTiers = computed(() => store.tiers.value.slice(0, 4))
const additionalTier = computed(() => store.tiers.value[4] ?? null)
const showAdditionalWave = computed(() =>
  Boolean(
    additionalTier.value &&
      isAdditionalTierVisible(
        additionalTier.value,
        store.effectiveNowMs.value,
        store.salesMode.value,
      ),
  ),
)
const visibleTiersForCards = computed(() =>
  store.tiers.value.filter((t) =>
    isAdditionalTierVisible(t, store.effectiveNowMs.value, store.salesMode.value),
  ),
)

const isNatalPromoWindow = computed(() =>
  store.salesMode.value !== 'coming_soon' &&
  store.salesMode.value !== 'closed' &&
  isNatalPromoWindowWib(store.natalPromo.value, store.effectiveNowMs.value),
)

const natalPromoStartsAtMs = computed(() =>
  parseLocalDateTime(store.natalPromo.value.startAt || NATAL_NEW_YEAR_PROMO.startAt),
)
const natalPromoEndsAtMs = computed(() =>
  parseLocalDateTime(store.natalPromo.value.endAt || NATAL_NEW_YEAR_PROMO.endAt),
)
const isNatalPromoUpcoming = computed(() => {
  const now = store.effectiveNowMs.value
  const previewStart = parseLocalDateTime('2026-12-24T00:00')
  return (
    store.salesMode.value !== 'closed' &&
    now >= previewStart &&
    now < natalPromoStartsAtMs.value
  )
})
const showNatalPromoSpotlight = computed(
  () => isNatalPromoUpcoming.value || isNatalPromoWindow.value,
)
const natalPromoCountdownMs = computed(() => {
  const now = store.effectiveNowMs.value
  if (isNatalPromoUpcoming.value) return Math.max(0, natalPromoStartsAtMs.value - now)
  if (isNatalPromoWindow.value) return Math.max(0, natalPromoEndsAtMs.value - now)
  return 0
})

const funrunOffer = computed<EffectiveCategoryOffer>(() => {
  const cat = store.categories.value.find((c) => c.id === 'funrun')
  return resolveEffectiveCategoryOffer({
    categoryId: 'funrun',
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
    activeTier: displayTier.value,
    natalPromo: store.natalPromo.value,
    salesMode: store.salesMode.value,
    categorySalesMode: cat?.salesMode,
    categoryStatus: store.getCategorySalesStatus('kiddash'),
    nowMs: store.effectiveNowMs.value,
  })
})

const hasAnyActiveNatalPromo = computed(
  () => funrunOffer.value.isPromoActive || kiddashOffer.value.isPromoActive,
)

function categoryOffer(catId: RaceCategory['id']): EffectiveCategoryOffer {
  return catId === 'kiddash' ? kiddashOffer.value : funrunOffer.value
}

function shouldShowCatCrossedPrice(catId: RaceCategory['id']): boolean {
  const offer = categoryOffer(catId)
  if (catId === 'kiddash') {
    return offer.isPromoActive && offer.unitPrice < offer.fallbackPrice
  }
  return shouldShowCrossedNormalPrice(store.tiers.value, displayTier.value, catId) || offer.isPromoActive
}

function getCatNormalComparePrice(catId: RaceCategory['id']): number {
  const offer = categoryOffer(catId)
  if (catId === 'kiddash') return offer.fallbackPrice
  return getNormalPrice(store.tiers.value, catId)
}

function getPromoPriceForCategory(catId: RaceCategory['id']): number {
  if (catId === 'kiddash') {
    return store.natalPromo.value.kiddashPrice ?? store.natalPromo.value.price ?? NATAL_NEW_YEAR_PROMO.kiddashPrice
  }
  return store.natalPromo.value.funrunPrice ?? NATAL_NEW_YEAR_PROMO.funrunPrice
}
const inWaveGap = computed(
  () =>
    isComingSoon.value &&
    store.salesMode.value !== 'coming_soon' &&
    store.tiers.value.some(
      (t) =>
        getTierStatus(t, store.effectiveNowMs.value, store.pricingState.value.manualOpenTierId) ===
        'ENDED',
    ),
)

const heroMockup = computed(() => EVENT_GALLERY[0]!)
const heroBannerMedia = computed(() => {
  if (hasAnyActiveNatalPromo.value) {
    return {
      isPromoBanner: true,
      imageUrl: '/images/promo-natal-2026.jpg',
      title: 'Promo Desember & Tahun Baru JTOWN Fun Run — 5K Rp 160.000 & 1K Kids Rp 150.000',
    }
  }
  return {
    isPromoBanner: false,
    imageUrl: heroMockup.value.imageUrl,
    title: heroMockup.value.title,
  }
})
const featuredGallery = computed(() => EVENT_GALLERY[0]!)
const secondaryGallery = computed(() => EVENT_GALLERY.slice(1))

function categoryDisplayQuota(cat: RaceCategory) {
  return getPublicWaveQuotaDisplay(
    cat.id === 'funrun' ? activeTier.value : undefined,
    store.getAvailableQuota(cat.id),
    store.getReservedPendingCount(cat.id),
    store.getCategoryQuotaCap(cat.id),
  )
}

function quotaPercent(cat: RaceCategory): number {
  const { cap, available } = categoryDisplayQuota(cat)
  if (cap <= 0) return 0
  const occupied = Math.max(0, cap - available)
  return Math.min(100, Math.round((occupied / cap) * 100))
}

function waveQuotaSummary(tier: PricingTier): string {
  if (shouldHidePublicWaveSlots('funrun', tier)) {
    return isWaveQuotaExhausted(tier) ? 'Kuota Umum 5K: Sold Out' : ''
  }
  const { cap, available } = getPublicWaveQuotaDisplay(tier, tier.waveAvailableCount, tier.waveReservedCount)
  if (cap <= 0) return ''
  if (isWaveQuotaExhausted(tier)) return `Kuota Umum 5K: Sold Out (${cap}/${cap})`
  if (typeof tier.waveAvailableCount === 'number' && !isComingSoon.value) {
    return `Kuota Umum 5K: ${available} / ${cap} slot`
  }
  return `Kuota Umum 5K: ${cap} slot`
}

function effectiveTierScheduleStatus(tier: PricingTier) {
  const status = getTierStatus(
    tier,
    store.effectiveNowMs.value,
    store.pricingState.value.manualOpenTierId,
  )
  const frCat = store.categories.value.find((c) => c.id === 'funrun')
  const frQuotaFull = Boolean(
    frCat &&
      typeof frCat.availableCount === 'number' &&
      frCat.availableCount <= 0 &&
      (frCat.reservedCount ?? 0) <= 0,
  )
  if (
    (status === 'ACTIVE' || status === 'MANUAL_OPEN') &&
    (isWaveQuotaExhausted(tier) || frQuotaFull)
  ) {
    return 'SOLD_OUT' as const
  }
  if (
    (status === 'ACTIVE' || status === 'MANUAL_OPEN') &&
    (store.salesMode.value === 'closed' || frCat?.salesMode === 'manual_closed')
  ) {
    return 'DISABLED' as const
  }
  return status
}

function getWaveRowClosedState(
  catId: RaceCategory['id'],
  tier: PricingTier,
): 'SOLD_OUT' | 'CLOSED' | null {
  const rawStatus = getTierStatus(
    tier,
    store.effectiveNowMs.value,
    store.pricingState.value.manualOpenTierId,
  )
  if (catId === 'funrun') {
    if (
      rawStatus === 'ENDED' ||
      rawStatus === 'DISABLED' ||
      effectiveTierScheduleStatus(tier) === 'SOLD_OUT'
    ) {
      return 'SOLD_OUT'
    }
    return null
  }
  const kdCat = store.categories.value.find((c) => c.id === 'kiddash')
  const kdFull = Boolean(
    kdCat &&
      typeof kdCat.availableCount === 'number' &&
      kdCat.availableCount <= 0 &&
      (kdCat.reservedCount ?? 0) <= 0,
  )
  if ((rawStatus === 'ACTIVE' || rawStatus === 'MANUAL_OPEN') && kdFull) {
    return 'SOLD_OUT'
  }
  if (rawStatus === 'ENDED' || rawStatus === 'DISABLED') {
    return 'CLOSED'
  }
  return null
}

function tierStatusBadge(tier: PricingTier): { label: string; cls: string } {
  const status = effectiveTierScheduleStatus(tier)
  if (store.salesMode.value === 'closed' || status === 'DISABLED') {
    return { label: 'Ditutup', cls: 'badge-danger' }
  }
  if (status === 'SOLD_OUT') return { label: 'Sold Out', cls: 'badge-danger' }
  if (store.salesMode.value === 'coming_soon') {
    if (status === 'ENDED') return { label: 'Berakhir', cls: 'badge-neutral' }
    return { label: 'Coming Soon', cls: 'badge-bank' }
  }
  if (status === 'MANUAL_OPEN' || status === 'ACTIVE') {
    return { label: 'Dibuka', cls: 'badge-lime' }
  }
  if (status === 'ENDED') return { label: 'Berakhir', cls: 'badge-neutral' }
  if (status === 'STANDBY') return { label: 'Menunggu Jadwal', cls: 'badge-neutral' }
  return { label: 'Segera Hadir', cls: 'badge-bank' }
}

function tierCountdown(tier: PricingTier) {
  return resolveTierCountdown(
    tier,
    effectiveTierScheduleStatus(tier),
    store.effectiveNowMs.value,
    store.salesMode.value,
  )
}

function tierPhaseDescription(tier: PricingTier, idx: number): string {
  if (tier.description) return tier.description
  const descriptions = [
    'Penjualan perdana 1 hari (5 Des 2026, pk. 21.00–24.00 WIB) kuota terbatas untuk Umum 5K.',
    'Gelombang Early Bird II (6–13 Des 2026) kuota 50 tiket Umum 5K (50 kuota dialihkan ke Promo Natal & Tahun Baru).',
    'Gelombang Presales (14–26 Des 2026) kuota 100 tiket Umum 5K.',
    'Tarif Normal (27 Des 2026 – 5 Jan 2027) kuota 150 tiket Umum 5K.',
  ]
  return descriptions[idx] ?? descriptions[3]!
}

function categoryPriceCaption(catId: RaceCategory['id'], includeStatus = false): string {
  const status = store.getCategorySalesStatus(catId)
  const offer = categoryOffer(catId)
  const tierLabel = offer.isPromoActive
    ? `Promo Natal · Sisa ${offer.promoRemainingSlots}/${offer.promoTotalSlots}`
    : offer.isPromoExhausted
      ? catId === 'kiddash'
        ? 'Tarif Tetap · Promo Habis'
        : `${displayTier.value.name} · Promo Habis`
      : catId === 'kiddash'
        ? 'Tarif Tetap / Pack'
        : displayTier.value.name
  if (!includeStatus) return tierLabel
  if (status === 'COMING_SOON') return `Coming Soon · ${tierLabel}`
  if (status === 'CLOSED') {
    return catId === 'funrun' && isWaveQuotaExhausted(displayTier.value) && !offer.isPromoActive
      ? `${displayTier.value.name} · Sold Out`
      : 'Penjualan Ditutup'
  }
  return tierLabel
}

function categoryStatusBadgeText(catId: RaceCategory['id']): string {
  const status = store.getCategorySalesStatus(catId)
  const offer = categoryOffer(catId)
  if (status === 'OPEN') return 'Dibuka'
  if (status === 'CLOSED') {
    return catId === 'funrun' && isWaveQuotaExhausted(displayTier.value) && !offer.isPromoActive
      ? 'Sold Out'
      : 'Ditutup'
  }
  return 'Coming Soon'
}

function categoryCountdown(cat: RaceCategory) {
  const offer = categoryOffer(cat.id)
  if (offer.isPromoActive && natalPromoCountdownMs.value > 0) {
    return {
      label: 'Promo Natal berakhir dlm',
      targetMs: natalPromoEndsAtMs.value,
      remainingMs: natalPromoCountdownMs.value,
    }
  }
  return resolveCategoryCountdown(
    cat,
    store.getCategorySalesStatus(cat.id),
    store.pricingState.value,
    store.effectiveNowMs.value,
  )
}

function toggleFaq(idx: number): void {
  openFaqIdx.value = openFaqIdx.value === idx ? null : idx
}
</script>

<template>
  <div class="landing" :class="{ 'is-xmas': isChristmasSeason }">
    <!-- DEEP EMERALD HERO WITH JTOWN CHRISTMAS THEME & SNOW BANK MOCKUPS -->
    <section class="hero track-surface">
      <RunnerBackdrop />
      <XmasSectionGarnish
        v-if="isChristmasSeason"
        variant="hero-chrome"
        snow-surface-color="#f8f7f4"
      />

      <div class="container hero-grid">
        <div class="hero-copy">
          <div class="hero-brand-row">
            <div class="hero-brand-seal">
              <img
                src="/images/jtown-logo.png"
                alt="Logo Resmi JTOWN Superhero Run 5K"
                class="hero-brand-logo"
              />
            </div>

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
              <span v-if="isChristmasSeason" class="eyebrow-season-cheer">
                <XmasPropSvg name="santa-hat" class="eyebrow-santa-hat" />
                <span>Christmas Cheers Edition</span>
              </span>
              <span class="eyebrow-date">
                <Calendar :size="14" />
                {{ DEFAULT_EVENT_INFO.eventDateLabel }}
              </span>
            </div>
          </div>

          <h1>
            Lari Seru Bertema Superhero di {{ DEFAULT_EVENT_INFO.venue }}
          </h1>

          <p class="hero-desc">
            Acara lari keluarga dan komunitas bernuansa pahlawan super untuk kategori
            <strong>Umum 5K</strong> dan <strong>Kids Dash 1K</strong>.
            Peserta berlari nyaman memakai jersey resmi tanpa perlu mengenakan kostum khusus.
          </p>

          <div class="hero-actions">
            <button
              v-if="isComingSoon"
              type="button"
              class="btn btn-lime btn-lg"
              @click="store.startRegistration('funrun')"
            >
              <Bell :size="16" />
              <span>Ingatkan Saya Saat Dibuka</span>
            </button>
            <template v-else-if="!isClosed">
              <button
                type="button"
                class="btn btn-lime btn-lg"
                :disabled="store.getCategorySalesStatus('funrun') !== 'OPEN'"
                @click="store.startRegistration('funrun')"
              >
                <span>
                  {{
                    store.getCategorySalesStatus('funrun') === 'OPEN'
                      ? 'Daftar Umum 5K'
                      : store.getCategorySalesStatus('funrun') === 'COMING_SOON'
                        ? 'Umum 5K · Segera Hadir'
                        : 'Umum 5K Sold Out'
                  }}
                </span>
                <ArrowRight v-if="store.getCategorySalesStatus('funrun') === 'OPEN'" :size="16" />
              </button>
              <button
                type="button"
                class="btn btn-hero-ghost btn-lg"
                :disabled="store.getCategorySalesStatus('kiddash') !== 'OPEN'"
                @click="store.startRegistration('kiddash')"
              >
                <span>
                  {{
                    store.getCategorySalesStatus('kiddash') === 'OPEN'
                      ? 'Daftar Kids Dash 1K'
                      : 'Kids Dash 1K Sold Out'
                  }}
                </span>
                <ArrowRight v-if="store.getCategorySalesStatus('kiddash') === 'OPEN'" :size="16" />
              </button>
            </template>
          </div>

          <dl class="hero-facts">
            <div class="hero-fact">
              <dt>Jadwal Lomba</dt>
              <dd>24 Jan 2027 &middot; 05.30 WIB</dd>
            </div>
            <div class="hero-fact">
              <dt>Kategori Resmi</dt>
              <dd>Umum 5K &amp; Kids Dash 1K</dd>
            </div>
            <div class="hero-fact">
              <dt>Ambil Race Pack</dt>
              <dd>Sabtu, 23 Jan &middot; <span class="nowrap">10.00–20.00 WIB</span></dd>
            </div>
          </dl>
        </div>

        <!-- UNIFIED EDITORIAL SHOWCASE CARD (NO BOX-INSIDE-BOX) -->
        <div class="hero-showcase card-elevated">
          <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="showcase-holly" />
          <div class="showcase-media" :class="{ 'is-promo-banner': heroBannerMedia.isPromoBanner }">
            <img :src="heroBannerMedia.imageUrl" :alt="heroBannerMedia.title" loading="eager" />
            <div v-if="!heroBannerMedia.isPromoBanner" class="showcase-media-caption">
              <span class="showcase-location">
                <MapPin :size="14" />
                {{ DEFAULT_EVENT_INFO.venue }}
              </span>
              <strong>{{ DEFAULT_EVENT_INFO.eventTitle }}</strong>
            </div>
          </div>

          <div class="showcase-status-bar">
            <div class="showcase-status-title">
              <span class="showcase-kicker">
                {{
                  inWaveGap
                    ? 'Jeda Gelombang · Berikutnya'
                    : isComingSoon
                      ? `Pembukaan Tiket · ${upcomingTier.tag}`
                      : isClosed
                        ? 'Status Pendaftaran'
                        : hasAnyActiveNatalPromo
                          ? `Promo Spesial · ${NATAL_NEW_YEAR_PROMO.tag}`
                          : `Gelombang Aktif · ${activeTier.tag}`
                }}
              </span>
              <h2>
                {{
                  isComingSoon
                    ? `${upcomingTier.name} · Coming Soon`
                    : isClosed
                      ? 'Penjualan Ditutup'
                      : hasAnyActiveNatalPromo
                        ? NATAL_NEW_YEAR_PROMO.label
                        : activeTier.name
                }}
              </h2>
              <span v-if="isComingSoon && upcomingTier.startAt" class="showcase-schedule-note">
                Dibuka {{ formatDateTimeID(upcomingTier.startAt) }} &ndash; {{ formatTierEndID(upcomingTier.endAt) }} WIB
              </span>
            </div>

            <div
              v-if="!isClosed && ((hasAnyActiveNatalPromo && natalPromoCountdownMs > 0) || hasSaleCountdown)"
              class="showcase-countdown"
            >
              <Clock :size="14" />
              <span class="mono">
                {{
                  hasAnyActiveNatalPromo && natalPromoCountdownMs > 0
                    ? formatCountdown(natalPromoCountdownMs)
                    : countdownText
                }}
              </span>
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
                    {{ cat.id === 'funrun' ? 'Umum · Usia 13+ thn' : 'Anak · Usia 5–12 thn' }}
                  </span>
                </div>
                <span class="showcase-dist mono">{{ cat.distanceLabel }}</span>
              </div>

              <div class="showcase-cat-bottom">
                <span class="showcase-price-label">
                  {{ categoryPriceCaption(cat.id, true) }}
                </span>
                <div class="showcase-price-group">
                  <s
                    v-if="shouldShowCatCrossedPrice(cat.id)"
                    class="showcase-price-strike mono"
                  >
                    {{ formatIDR(getCatNormalComparePrice(cat.id)) }}
                  </s>
                  <strong class="showcase-price-val mono">
                    {{ formatIDR(categoryOffer(cat.id).unitPrice) }}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- CONNECTED PRICING SCHEDULE MATRIX (BEFORE KATEGORI LOMBA) -->
    <section class="section" :class="{ 'xmas-decorated-section': isChristmasSeason }">
      <template v-if="isChristmasSeason">
        <XmasSectionGarnish variant="bauble-corners" />
        <XmasPropSvg name="gift-red" class="section-side-prop section-side-prop--left" />
        <XmasPropSvg name="candy-cane" class="section-side-prop section-side-prop--right" />
      </template>
      <div class="container" :class="{ 'xmas-section-container': isChristmasSeason }">
        <XmasSectionGarnish v-if="isChristmasSeason" variant="section-divider" />
        <div class="section-head-split">
          <div>
            <span class="section-kicker" :class="{ 'xmas-eyebrow-kicker': isChristmasSeason }">
              Tahapan Pendaftaran
            </span>
            <h2>Skema Gelombang Tiket &amp; Tarif</h2>
          </div>
          <p class="section-sub">
            {{
              inWaveGap
                ? 'Gelombang sebelumnya sudah berakhir. Penjualan gelombang berikutnya akan dibuka otomatis sesuai jadwal di bawah.'
                : isComingSoon
                  ? 'Penjualan tiket masih berstatus Coming Soon dan dibuka otomatis mengikuti jadwal periode gelombang di bawah.'
                  : 'Tarif pendaftaran berpindah secara otomatis mengikuti jadwal masing-masing gelombang.'
            }}
          </p>
        </div>

        <div class="tier-matrix card">
          <div
            v-for="(tier, idx) in mainTiers"
            :key="tier.id"
            class="tier-col"
            :class="{
              'tier-col-active':
                !isComingSoon &&
                !isClosed &&
                tier.id === activeTier.id &&
                !isWaveQuotaExhausted(tier) &&
                !funrunOffer.isPromoActive,
              'tier-col-paused-promo':
                !isComingSoon &&
                !isClosed &&
                tier.id === activeTier.id &&
                !isWaveQuotaExhausted(tier) &&
                funrunOffer.isPromoActive,
            }"
          >
            <div class="tier-col-top">
              <div class="tier-col-head">
                <span class="tier-step-label mono">Gelombang 0{{ idx + 1 }}</span>
                <span
                  v-if="
                    !isComingSoon &&
                    !isClosed &&
                    tier.id === activeTier.id &&
                    !isWaveQuotaExhausted(tier) &&
                    funrunOffer.isPromoActive
                  "
                  class="badge badge-paused"
                >
                  Dijeda Sementara
                </span>
                <span v-else class="badge" :class="tierStatusBadge(tier).cls">
                  {{ tierStatusBadge(tier).label }}
                </span>
              </div>

              <h3 class="tier-col-title">
                <s
                  v-if="
                    !isComingSoon &&
                    !isClosed &&
                    tier.id === activeTier.id &&
                    !isWaveQuotaExhausted(tier) &&
                    funrunOffer.isPromoActive
                  "
                >
                  {{ tier.name }}
                </s>
                <template v-else>{{ tier.name }}</template>
              </h3>
              <p class="tier-col-desc">
                {{
                  !isComingSoon &&
                  !isClosed &&
                  tier.id === activeTier.id &&
                  !isWaveQuotaExhausted(tier) &&
                  funrunOffer.isPromoActive
                    ? `Kuota gelombang ${tier.name} dijeda sementara (utuh) karena dialihkan ke Promo Natal.`
                    : tierPhaseDescription(tier, idx)
                }}
              </p>
            </div>

            <div class="tier-col-footer">
              <div class="tier-col-dates">
                <span>{{ formatDateTimeID(tier.startAt) }}</span>
                <span>s/d {{ formatTierEndID(tier.endAt) }} WIB</span>
                <span class="tier-quota-pill mono">
                  <template
                    v-if="
                      !isComingSoon &&
                      !isClosed &&
                      tier.id === activeTier.id &&
                      !isWaveQuotaExhausted(tier) &&
                      funrunOffer.isPromoActive
                    "
                  >
                    {{ waveQuotaSummary(tier) || 'Kuota Umum 5K: Terbatas' }} (Utuh · Dijeda)
                  </template>
                  <template v-else>
                    {{ waveQuotaSummary(tier) || 'Kuota Umum 5K: Terbatas' }}
                  </template>
                </span>
              </div>

              <div
                v-if="
                  !isComingSoon &&
                  !isClosed &&
                  tier.id === activeTier.id &&
                  !isWaveQuotaExhausted(tier) &&
                  funrunOffer.isPromoActive
                "
                class="tier-countdown-bar is-paused"
              >
                <span class="tier-cd-label">Dialihkan ke Promo Natal</span>
                <span class="tier-cd-static mono">Kuota Utuh</span>
              </div>
              <div v-else class="tier-countdown-bar" :class="`is-${tierCountdown(tier).state}`">
                <span class="tier-cd-label">{{ tierCountdown(tier).label }}</span>
                <strong v-if="tierCountdown(tier).remainingMs > 0" class="tier-cd-timer mono">
                  <Clock :size="14" />
                  <span>{{ formatCountdown(tierCountdown(tier).remainingMs) }}</span>
                </strong>
                <span v-else class="tier-cd-static mono">
                  {{
                    tierCountdown(tier).state === 'sold_out'
                      ? 'Sold Out'
                      : tierCountdown(tier).state === 'active'
                        ? 'Dibuka'
                        : 'Selesai'
                  }}
                </span>
              </div>

              <div class="tier-col-rates">
                <div class="tier-rate-row">
                  <span>Umum 5K</span>
                  <span
                    v-if="
                      !isComingSoon &&
                      !isClosed &&
                      tier.id === activeTier.id &&
                      !isWaveQuotaExhausted(tier) &&
                      funrunOffer.isPromoActive
                    "
                    class="tier-rate-paused-wrap"
                  >
                    <s class="cat-wave-strike mono">{{ formatIDR(tier.prices.funrun) }}</s>
                    <span class="cat-wave-paused-pill">DIJEDA</span>
                  </span>
                  <strong v-else class="mono">{{ formatIDR(tier.prices.funrun) }}</strong>
                </div>
                <div class="tier-rate-row">
                  <span>Kids Dash 1K</span>
                  <span
                    v-if="
                      !isComingSoon &&
                      !isClosed &&
                      tier.id === activeTier.id &&
                      store.getCategorySalesStatus('kiddash') === 'OPEN' &&
                      kiddashOffer.isPromoActive
                    "
                    class="tier-rate-paused-wrap"
                  >
                    <s class="cat-wave-strike mono">{{ formatIDR(tier.prices.kiddash) }}</s>
                    <span class="cat-wave-paused-pill">DIJEDA</span>
                  </span>
                  <strong v-else class="mono">{{ formatIDR(tier.prices.kiddash) }}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- PROMO SPESIAL NATAL & TAHUN BARU (25–27 DES 2026) -->
        <div v-if="showNatalPromoSpotlight" class="promo-scenario-single">
          <div
            class="promo-card natal-promo-card card"
            :class="{ 'tier-col-active': hasAnyActiveNatalPromo }"
          >
            <div class="natal-promo-split">
              <div class="natal-promo-main">
                <div class="promo-card-head">
                  <span class="tier-step-label mono">Promo Spesial Natal &amp; Tahun Baru</span>
                  <span
                    class="badge"
                    :class="
                      isNatalPromoUpcoming
                        ? 'badge-bank'
                        : hasAnyActiveNatalPromo
                          ? 'badge-lime'
                          : 'badge-danger'
                    "
                  >
                    {{
                      isNatalPromoUpcoming
                        ? 'Segera Dibuka'
                        : hasAnyActiveNatalPromo
                          ? 'Dibuka · Harga Promo'
                          : 'Kuota Promo Habis'
                    }}
                  </span>
                </div>
                <h3>
                  Promo Natal &amp; Tahun Baru &middot; Umum 5K
                  <strong class="mono">{{ formatIDR(getPromoPriceForCategory('funrun')) }}</strong>
                  &middot; Kids Dash
                  <strong class="mono">{{ formatIDR(getPromoPriceForCategory('kiddash')) }}</strong>
                </h3>
                <p class="tier-col-desc">
                  Berlaku <strong>25–27 Desember 2026</strong>: tarif spesial
                  <strong>Umum 5K Rp 160.000</strong> (alokasi <strong>50 tiket</strong> dari Early Bird II) dan
                  <strong>Kids Dash 1K Rp 150.000</strong> (alokasi <strong>50 tiket</strong>). Jika kuota 50 slot salah satu kategori habis
                  lebih dulu sebelum 27 Des berakhir, kategori tersebut otomatis kembali ke tarif periode berjalan.
                </p>
                <div class="natal-promo-slots-grid">
                  <div class="natal-slot-pill">
                    <span>Umum 5K (Promo 50 slot)</span>
                    <strong v-if="store.natalPromo.value.funrunRemainingSlots > 0 || isNatalPromoUpcoming" class="mono">
                      Sisa {{ store.natalPromo.value.funrunRemainingSlots }}/{{ store.natalPromo.value.funrunTotalSlots }} &middot; {{ formatIDR(getPromoPriceForCategory('funrun')) }}
                    </strong>
                    <strong v-else class="mono is-fallback-text">
                      Habis (50/50) &rarr; {{ displayTier.name }} ({{ formatIDR(displayTier.prices.funrun) }})
                    </strong>
                  </div>
                  <div class="natal-slot-pill">
                    <span>Kids Dash 1K (Promo 50 slot)</span>
                    <strong v-if="store.natalPromo.value.kiddashRemainingSlots > 0 || isNatalPromoUpcoming" class="mono">
                      Sisa {{ store.natalPromo.value.kiddashRemainingSlots }}/{{ store.natalPromo.value.kiddashTotalSlots }} &middot; {{ formatIDR(getPromoPriceForCategory('kiddash')) }}
                    </strong>
                    <strong v-else class="mono is-fallback-text">
                      Habis (50/50) &rarr; Tarif Tetap ({{ formatIDR(displayTier.prices.kiddash) }})
                    </strong>
                  </div>
                </div>
                <div
                  class="tier-countdown-bar"
                  :class="
                    isNatalPromoUpcoming
                      ? 'is-upcoming'
                      : hasAnyActiveNatalPromo
                        ? 'is-active'
                        : 'is-sold_out'
                  "
                >
                  <span class="tier-cd-label">
                    {{
                      isNatalPromoUpcoming
                        ? 'Promo dibuka dalam'
                        : hasAnyActiveNatalPromo
                          ? 'Promo berakhir dalam'
                          : 'Kuota promo habis · Periode normal aktif'
                    }}
                  </span>
                  <strong v-if="natalPromoCountdownMs > 0 && (isNatalPromoUpcoming || hasAnyActiveNatalPromo)" class="tier-cd-timer mono">
                    <Clock :size="14" />
                    <span>{{ formatCountdown(natalPromoCountdownMs) }}</span>
                  </strong>
                  <span v-else class="tier-cd-static mono">Tarif Periode Aktif</span>
                </div>
                <div class="promo-meta-row">
                  <span>25 Des 2026, 00.00 WIB &ndash; 27 Des 2026, 24.00 WIB</span>
                  <span>Kuota promo independen per kategori (50 + 50 slot)</span>
                </div>
              </div>
              <div class="natal-promo-poster">
                <img
                  src="/images/promo-natal-2026.jpg"
                  alt="Banner Resmi Promo Natal & Tahun Baru JTOWN Run"
                  loading="lazy"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- GELOMBANG TAMBAHAN (TERSEMBUNYI HINGGA PERIODE DIBUKA) -->
        <div v-if="showAdditionalWave && additionalTier" class="promo-scenario-single">
          <div class="promo-card card" :class="{ 'tier-col-active': effectiveTierScheduleStatus(additionalTier) === 'ACTIVE' || effectiveTierScheduleStatus(additionalTier) === 'MANUAL_OPEN' }">
            <div class="promo-card-head">
              <span class="tier-step-label mono">Gelombang Tambahan</span>
              <span class="badge" :class="tierStatusBadge(additionalTier).cls">
                {{ tierStatusBadge(additionalTier).label }}
              </span>
            </div>
            <h3>{{ additionalTier.name }} (Umum 5K &middot; {{ formatIDR(additionalTier.prices.funrun) }})</h3>
            <p class="tier-col-desc">
              Gelombang Tambahan tarif Normal (7–10 Jan 2027) dengan kuota ekstra 50 tiket Umum 5K.
              Otomatis Sold Out apabila kuota 50 slot terpenuhi. Kids Dash 1K tetap tersedia di tarif
              Rp 175.000 selama kuota 150 masih ada.
            </p>
            <div class="tier-countdown-bar" :class="`is-${tierCountdown(additionalTier).state}`">
              <span class="tier-cd-label">{{ tierCountdown(additionalTier).label }}</span>
              <strong v-if="tierCountdown(additionalTier).remainingMs > 0" class="tier-cd-timer mono">
                <Clock :size="14" />
                <span>{{ formatCountdown(tierCountdown(additionalTier).remainingMs) }}</span>
              </strong>
              <span v-else class="tier-cd-static mono">
                {{
                  tierCountdown(additionalTier).state === 'sold_out'
                    ? 'Sold Out'
                    : tierCountdown(additionalTier).state === 'active'
                      ? 'Dibuka'
                      : 'Selesai'
                }}
              </span>
            </div>
            <div class="promo-meta-row">
              <span>{{ formatDateTimeID(additionalTier.startAt) }} &ndash; {{ formatTierEndID(additionalTier.endAt) }} WIB</span>
              <strong class="mono">{{ waveQuotaSummary(additionalTier) }}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- VENUE & REGISTRATION FLOW PANEL (BEFORE KATEGORI LOMBA) -->
    <section class="section section-sage" :class="{ 'xmas-decorated-section': isChristmasSeason }">
      <XmasSectionGarnish v-if="isChristmasSeason" variant="bauble-corners" />
      <div class="container" :class="{ 'xmas-section-container': isChristmasSeason }">
        <div class="venue-panel track-surface">
          <template v-if="isChristmasSeason">
            <XmasSectionGarnish variant="string-lights" />
            <XmasPropSvg name="star-ornament" class="venue-panel-star" />
          </template>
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
                  <p>Tentukan tiket Umum 5K atau Kids Dash 1K sesuai kelompok peserta.</p>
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
                  <p>Ambil jersey resmi, nomor dada (BIB), dan perlengkapan lainnya khusus pada Sabtu, 23 Januari 2027 (10.00–20.00 WIB) dengan E-Ticket &amp; kartu identitas (tutup saat hari-H lomba).</p>
                </div>
              </li>
            </ol>
          </div>

          <div class="venue-info-card card">
            <XmasPropSvg v-if="isChristmasSeason" name="holly-corner" class="card-corner-holly" />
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
                <dt>Waktu &amp; Flag Off</dt>
                <dd>05.30–10.30 WIB (5K: 06.00 &middot; 1K: 07.00)</dd>
              </div>
              <div>
                <dt>Pengambilan Race Pack</dt>
                <dd>HANYA Sabtu, 23 Jan 2027 (10.00–20.00 WIB)</dd>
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

    <!-- 2 TICKET CATEGORIES (EDITORIAL SPLIT HEADER + CLEAN CARDS) -->
    <section class="section" :class="{ 'xmas-decorated-section': isChristmasSeason }">
      <template v-if="isChristmasSeason">
        <XmasPropSvg name="bell" class="section-side-prop section-side-prop--left" />
        <XmasPropSvg name="tree" class="section-side-prop section-side-prop--right section-side-prop--tall" />
      </template>
      <div class="container" :class="{ 'xmas-section-container': isChristmasSeason }">
        <XmasSectionGarnish v-if="isChristmasSeason" variant="section-divider" />
        <div class="section-head-split">
          <div>
            <span class="section-kicker" :class="{ 'xmas-eyebrow-kicker': isChristmasSeason }">
              Kategori Lomba
            </span>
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
              <XmasPropSvg
                v-if="isChristmasSeason"
                :name="cat.id === 'funrun' ? 'star-ornament' : 'snowflake-ornament'"
                class="cat-xmas-ornament"
              />
              <div class="cat-img-overlay">
                <span class="cat-img-pill mono">{{ cat.distanceLabel }}</span>
                <span class="cat-img-time">Flag Off {{ cat.flagOffTime }}</span>
              </div>
            </div>

            <div class="cat-body">
              <div class="cat-header-row">
                <div class="cat-title-group">
                  <span class="cat-audience">
                    {{
                      cat.id === 'kiddash'
                        ? 'Anak · Usia 5–12 Thn (Wali)'
                        : 'Umum · Usia Min. 13 Tahun'
                    }}
                  </span>
                  <h3>{{ cat.name }}</h3>
                </div>

                <div class="cat-price-block">
                  <span class="cat-price-caption">
                    {{ categoryPriceCaption(cat.id, false) }}
                  </span>
                  <strong class="cat-price-main mono">
                    {{ formatIDR(categoryOffer(cat.id).unitPrice) }}
                  </strong>
                  <div
                    v-if="shouldShowCatCrossedPrice(cat.id)"
                    class="cat-normal-strike-row"
                  >
                    <span>{{ cat.id === 'kiddash' ? 'Harga Reguler' : 'Harga Normal' }}</span>
                    <s class="cat-price-strike mono">
                      {{ formatIDR(getCatNormalComparePrice(cat.id)) }}
                    </s>
                  </div>
                  <div v-else-if="categoryOffer(cat.id).isPromoExhausted" class="cat-normal-strike-row is-flat-sub">
                    <span>
                      Kuota promo 50 tiket habis &middot; tarif periode berjalan
                    </span>
                  </div>
                  <div v-else class="cat-normal-strike-row is-flat-sub">
                    <span>
                      {{ cat.id === 'kiddash' ? 'Berlaku semua gelombang' : 'Tarif resmi periode ini' }}
                    </span>
                  </div>
                </div>
              </div>

              <p class="cat-sub">{{ cat.subtitle }}</p>

              <!-- HARGA SETIAP GELOMBANG -->
              <div class="cat-wave-rates">
                <div class="cat-wave-rates-head">
                  <span>Harga Setiap Gelombang</span>
                  <span
                    v-if="shouldShowCatCrossedPrice(cat.id)"
                    class="cat-wave-flat-note"
                  >
                    {{ cat.id === 'kiddash' ? 'Reguler' : 'Normal' }}
                    <s class="mono">{{ formatIDR(getCatNormalComparePrice(cat.id)) }}</s>
                  </span>
                  <span v-else-if="cat.id === 'kiddash'" class="cat-wave-flat-note">
                    Tarif tetap seluruh periode
                  </span>
                </div>

                <div class="cat-wave-rows">
                  <div
                    v-if="isNatalPromoWindow || isNatalPromoUpcoming"
                    class="cat-wave-row"
                    :class="{
                      'is-current-wave': categoryOffer(cat.id).isPromoActive,
                      'is-sold-wave': categoryOffer(cat.id).isPromoExhausted,
                    }"
                  >
                    <div class="cat-wave-left">
                      <strong>Promo Natal</strong>
                      <small>25–27 Des &middot; 50 slot</small>
                    </div>
                    <div class="cat-wave-right">
                      <template v-if="categoryOffer(cat.id).isPromoExhausted">
                        <s class="cat-wave-strike mono">
                          {{ formatIDR(getPromoPriceForCategory(cat.id)) }}
                        </s>
                        <span class="cat-wave-sold-pill">SOLD OUT</span>
                      </template>
                      <template v-else>
                        <s class="cat-wave-strike mono">
                          {{ formatIDR(getCatNormalComparePrice(cat.id)) }}
                        </s>
                        <strong class="cat-wave-val mono">
                          {{ formatIDR(getPromoPriceForCategory(cat.id)) }}
                        </strong>
                      </template>
                    </div>
                  </div>
                  <div
                    v-for="tier in visibleTiersForCards"
                    :key="`${cat.id}-${tier.id}`"
                    class="cat-wave-row"
                    :class="{
                      'is-current-wave':
                        !categoryOffer(cat.id).isPromoActive &&
                        !getWaveRowClosedState(cat.id, tier) &&
                        tier.id === displayTier.id &&
                        store.getCategorySalesStatus(cat.id) !== 'CLOSED',
                      'is-paused-wave':
                        categoryOffer(cat.id).isPromoActive &&
                        !getWaveRowClosedState(cat.id, tier) &&
                        tier.id === activeTier.id &&
                        store.getCategorySalesStatus(cat.id) === 'OPEN',
                      'is-sold-wave': Boolean(getWaveRowClosedState(cat.id, tier)),
                    }"
                  >
                    <div class="cat-wave-left">
                      <strong>
                        <s
                          v-if="
                            categoryOffer(cat.id).isPromoActive &&
                            !getWaveRowClosedState(cat.id, tier) &&
                            tier.id === activeTier.id &&
                            store.getCategorySalesStatus(cat.id) === 'OPEN'
                          "
                        >
                          {{ tier.name }}
                        </s>
                        <template v-else>{{ tier.name }}</template>
                      </strong>
                      <small>{{ formatWaveShortPeriod(tier) }}</small>
                    </div>
                    <div class="cat-wave-right">
                      <template v-if="getWaveRowClosedState(cat.id, tier)">
                        <s class="cat-wave-strike mono">
                          {{ formatIDR(getCategoryPrice(tier, cat.id)) }}
                        </s>
                        <span
                          :class="
                            getWaveRowClosedState(cat.id, tier) === 'CLOSED'
                              ? 'cat-wave-closed-pill'
                              : 'cat-wave-sold-pill'
                          "
                        >
                          {{ getWaveRowClosedState(cat.id, tier) === 'CLOSED' ? 'CLOSED' : 'SOLD OUT' }}
                        </span>
                      </template>
                      <template
                        v-else-if="
                          categoryOffer(cat.id).isPromoActive &&
                          tier.id === activeTier.id &&
                          store.getCategorySalesStatus(cat.id) === 'OPEN'
                        "
                      >
                        <s class="cat-wave-strike mono">
                          {{ formatIDR(getCategoryPrice(tier, cat.id)) }}
                        </s>
                        <span class="cat-wave-paused-pill">DIJEDA</span>
                      </template>
                      <template v-else>
                        <s
                          v-if="
                            shouldShowCrossedNormalPrice(store.tiers.value, displayTier, cat.id) &&
                            getCategoryPrice(tier, cat.id) < getNormalPrice(store.tiers.value, 'funrun')
                          "
                          class="cat-wave-strike mono"
                        >
                          {{ formatIDR(getNormalPrice(store.tiers.value, 'funrun')) }}
                        </s>
                        <span class="cat-wave-price mono">
                          {{ formatIDR(getCategoryPrice(tier, cat.id)) }}
                        </span>
                      </template>
                    </div>
                  </div>
                </div>
              </div>

              <div
                v-if="
                  store.getCategorySalesStatus(cat.id) === 'OPEN' &&
                  !shouldHidePublicWaveSlots(cat.id, activeTier)
                "
                class="quota-wrap"
              >
                <div class="quota-text">
                  <span>
                    Tersedia {{ categoryDisplayQuota(cat).available }} dari
                    {{ categoryDisplayQuota(cat).cap }} slot
                    <template v-if="cat.id === 'funrun'">
                      ({{ funrunOffer.isPromoActive ? 'Promo Natal' : activeTier.name }})
                    </template>
                    <template v-if="categoryDisplayQuota(cat).reserved > 0">
                      &middot; {{ categoryDisplayQuota(cat).reserved }} dikunci bayar
                    </template>
                  </span>
                  <strong class="mono">{{ quotaPercent(cat) }}% terisi</strong>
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

              <div class="cat-bottom-stack">
                <div
                  class="cat-countdown-bar"
                  :class="`is-${store.getCategorySalesStatus(cat.id).toLowerCase()}`"
                >
                  <div class="cat-cd-status">
                    <span class="cat-cd-badge">{{ categoryStatusBadgeText(cat.id) }}</span>
                    <span class="cat-cd-label">{{ categoryCountdown(cat).label }}</span>
                  </div>
                  <strong v-if="categoryCountdown(cat).remainingMs > 0" class="cat-cd-timer mono">
                    <Clock :size="14" />
                    <span>{{ formatCountdown(categoryCountdown(cat).remainingMs) }}</span>
                  </strong>
                  <span v-else class="cat-cd-static mono">
                    {{ store.getCategorySalesStatus(cat.id) === 'OPEN' ? 'Aktif' : 'Selesai' }}
                  </span>
                </div>

                <div class="cat-footer">
                  <button
                    type="button"
                    class="btn btn-lg cat-btn"
                    :class="
                      store.getCategorySalesStatus(cat.id) === 'COMING_SOON'
                        ? 'btn-dark'
                        : 'btn-primary'
                    "
                    :disabled="store.getCategorySalesStatus(cat.id) === 'CLOSED'"
                    @click="store.startRegistration(cat.id)"
                  >
                    <Bell v-if="store.getCategorySalesStatus(cat.id) === 'COMING_SOON'" :size="16" />
                    <span>
                      {{
                        store.getCategorySalesStatus(cat.id) === 'COMING_SOON'
                          ? 'Pasang Pengingat Pembukaan'
                          : store.getCategorySalesStatus(cat.id) === 'CLOSED'
                            ? cat.id === 'funrun' && isWaveQuotaExhausted(activeTier)
                              ? `${activeTier.name} Sold Out`
                              : `Kategori ${cat.name} Ditutup`
                            : `Daftar ${cat.name}`
                      }}
                    </span>
                    <ArrowRight
                      v-if="store.getCategorySalesStatus(cat.id) === 'OPEN'"
                      :size="16"
                    />
                  </button>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>

    <!-- EDITORIAL ASYMMETRIC GALLERY SECTION -->
    <section class="section section-sage" :class="{ 'xmas-decorated-section': isChristmasSeason }">
      <template v-if="isChristmasSeason">
        <XmasSectionGarnish variant="bauble-corners" />
        <XmasPropSvg name="wreath" class="section-side-prop section-side-prop--left" />
        <XmasPropSvg name="gift-gold" class="section-side-prop section-side-prop--right" />
      </template>
      <div class="container" :class="{ 'xmas-section-container': isChristmasSeason }">
        <XmasSectionGarnish v-if="isChristmasSeason" variant="section-divider" />
        <div class="section-head-split">
          <div>
            <span class="section-kicker" :class="{ 'xmas-eyebrow-kicker': isChristmasSeason }">
              Pengalaman Acara
            </span>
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

    <!-- CORPORATE 2-COLUMN SPLIT FAQ -->
    <section class="section" :class="{ 'xmas-decorated-section': isChristmasSeason }">
      <div class="container faq-split-grid">
        <div class="faq-intro">
          <span class="section-kicker" :class="{ 'faq-kicker-row': isChristmasSeason }">
            <span>Informasi &amp; Bantuan</span>
            <XmasPropSvg v-if="isChristmasSeason" name="santa-hat" class="faq-mini-hat" />
          </span>
          <h2>Pertanyaan yang Sering Diajukan</h2>
          <p>
            Ringkasan ketentuan lomba, pengambilan perlengkapan lari, dan mekanisme pemberitahuan
            pembukaan tiket {{ DEFAULT_EVENT_INFO.eventTitle }}.
          </p>
          <div class="faq-wa-cta">
            <WhatsAppBadge label="Chat Admin via WA" />
          </div>
        </div>

        <div class="faq-right-col">
          <div v-if="isChristmasSeason" class="faq-xmas-props" aria-hidden="true">
            <XmasPropSvg name="stocking" class="faq-prop-stocking" />
            <XmasPropSvg name="gingerbread" class="faq-prop-ginger" />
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
      </div>
    </section>
  </div>
</template>

<style scoped>
.hero {
  position: relative;
  overflow: hidden;
  color: #ffffff;
  padding: 56px 0 64px;
}

.landing.is-xmas .hero {
  padding: 42px 0 90px;
}

.hero-grid {
  position: relative;
  z-index: 4;
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 48px;
  align-items: center;
}

.hero-brand-row {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 20px;
}

.hero-brand-seal {
  width: 96px;
  height: 96px;
  border-radius: 50%;
  background: #ffffff;
  border: 2px solid rgba(167, 243, 208, 0.35);
  padding: 4px;
  display: grid;
  place-items: center;
  overflow: hidden;
  flex-shrink: 0;
}

.hero-brand-logo {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.hero-eyebrow {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  font-size: 0.8125rem;
  font-weight: 500;
  color: rgba(226, 248, 236, 0.88);
  margin-bottom: 0;
}

.eyebrow-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  color: #86efac;
}

.eyebrow-season-cheer {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78rem;
  font-weight: 600;
  color: #e7cb8f;
}

.eyebrow-santa-hat {
  width: 22px;
  height: auto;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #4ade80;
}

.eyebrow-date {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #d1fae5;
}

.hero-copy h1 {
  font-size: clamp(2.1rem, 3.8vw, 3rem);
  font-weight: 600;
  line-height: 1.08;
  letter-spacing: -0.025em;
  margin-bottom: 16px;
  color: #ffffff;
}

.hero-desc {
  font-size: 1rem;
  line-height: 1.65;
  color: rgba(226, 248, 236, 0.88);
  max-width: 54ch;
  margin-bottom: 22px;
}

.hero-desc strong {
  color: #ffffff;
  font-weight: 600;
}

.hero-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 24px;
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
  margin-bottom: 4px;
}

.hero-fact dd {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 600;
  color: #ffffff;
  letter-spacing: 0;
}

.nowrap {
  white-space: nowrap;
}

/* Unified Right Showcase Card */
.hero-showcase {
  position: relative;
  overflow: hidden;
  border-radius: var(--radius-xl);
  background: #ffffff;
  color: var(--text-primary);
  border: 1px solid rgba(167, 243, 208, 0.28);
}

.landing.is-xmas .hero-showcase {
  border-color: rgba(231, 203, 143, 0.44);
}

.showcase-holly {
  position: absolute;
  top: 0;
  right: 0;
  width: 66px;
  height: auto;
  z-index: 4;
}

.showcase-media {
  position: relative;
  aspect-ratio: 16 / 9.5;
  background: #031d14;
  overflow: hidden;
}

.showcase-media.is-promo-banner {
  aspect-ratio: 16 / 9;
  background: #04321e;
}

.showcase-media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 22%;
  display: block;
}

.showcase-media.is-promo-banner img {
  object-position: center center;
}

.showcase-media-caption {
  position: absolute;
  inset: auto 0 0 0;
  padding: 28px 20px 16px;
  background: linear-gradient(
    to top,
    rgba(4, 41, 29, 0.94) 0%,
    rgba(4, 41, 29, 0.56) 52%,
    rgba(4, 41, 29, 0) 100%
  );
  color: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.showcase-location {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.75rem;
  font-weight: 500;
  color: #86efac;
}

.showcase-media-caption strong {
  font-size: 0.96rem;
  font-weight: 600;
  letter-spacing: 0;
}

.showcase-status-bar {
  padding: 16px 20px;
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
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--text-muted);
}

.showcase-status-title h2 {
  font-size: 1.06rem;
  font-weight: 600;
  letter-spacing: 0;
}

.showcase-schedule-note {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--text-secondary);
  margin-top: 2px;
}

.showcase-countdown {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--bg-dark);
  color: #86efac;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8125rem;
  font-weight: 600;
}

.showcase-categories {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.showcase-cat-col {
  padding: 16px 20px;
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
  letter-spacing: 0;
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
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding-top: 8px;
  margin-top: auto;
  border-top: 1px solid var(--bg-muted);
}

.showcase-price-label {
  font-size: 0.75rem;
  color: var(--text-muted);
  white-space: nowrap;
}

.showcase-price-group {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-start;
}

.showcase-price-strike {
  font-size: 0.76rem;
  color: var(--text-muted);
  text-decoration: line-through;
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

.xmas-decorated-section {
  overflow: hidden;
}

.xmas-section-container {
  position: relative;
  z-index: 2;
}

.section-side-prop {
  position: absolute;
  top: 108px;
  width: 48px;
  height: auto;
  z-index: 1;
  opacity: 0.92;
}

.section-side-prop--tall {
  width: 68px;
}

.section-side-prop--left {
  left: max(14px, calc(50% - 660px));
}

.section-side-prop--right {
  right: max(14px, calc(50% - 660px));
}

@media (max-width: 1320px) {
  .section-side-prop {
    display: none;
  }
}

.cat-xmas-ornament {
  position: absolute;
  top: 0;
  right: 14px;
  width: 42px;
  height: auto;
  z-index: 3;
}

.card-corner-holly {
  position: absolute;
  top: 0;
  right: 0;
  width: 62px;
  height: auto;
  z-index: 2;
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
  letter-spacing: 0;
  margin-bottom: 6px;
}

.section-head-split h2 {
  font-size: clamp(1.5rem, 2.5vw, 2.05rem);
  letter-spacing: -0.02em;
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
  transition: border-color 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out);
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
}

.cat-img-overlay {
  position: absolute;
  inset: auto 0 0 0;
  padding: 16px 20px;
  background: linear-gradient(to top, rgba(4, 41, 29, 0.85), transparent);
  display: flex;
  align-items: center;
  gap: 10px;
}

.cat-img-pill {
  background: #4ade80;
  color: #04291d;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 4px 8px;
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
  flex-wrap: nowrap;
  gap: 12px 16px;
  padding-bottom: 14px;
  min-height: 76px;
  border-bottom: 1px solid var(--border-color);
}

.cat-title-group {
  min-width: 0;
  flex: 1;
}

.cat-audience {
  display: block;
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.35;
  color: var(--text-muted);
  margin-bottom: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cat-header-row h3 {
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
}

.cat-price-block {
  text-align: right;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.cat-price-caption {
  display: block;
  font-size: 0.72rem;
  line-height: 1.35;
  color: var(--text-muted);
  margin-bottom: 2px;
}

.cat-price-main {
  font-size: 1.35rem;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.15;
}

.cat-normal-strike-row {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  margin-top: 4px;
  min-height: 18px;
  font-size: 0.75rem;
  line-height: 1.35;
  color: var(--text-muted);
}

.cat-normal-strike-row.is-flat-sub {
  font-weight: 500;
}

.cat-price-strike {
  color: var(--text-muted);
  text-decoration: line-through;
  font-weight: 600;
}

.cat-sub {
  color: var(--text-secondary);
  font-size: 0.92rem;
  line-height: 1.6;
  min-height: 3.2em;
}

.cat-wave-rates {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cat-wave-rates-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-secondary);
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--border-strong);
}

.cat-wave-flat-note {
  font-weight: 500;
  color: var(--text-muted);
}

.cat-wave-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cat-wave-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 8px;
  min-height: 32px;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 0.81rem;
}

.cat-wave-row.is-current-wave {
  background: #ffffff;
  border-color: rgba(13, 110, 66, 0.28);
}

.cat-wave-row.is-sold-wave {
  opacity: 0.72;
}

.cat-wave-sold-pill,
.cat-wave-closed-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.3;
  white-space: nowrap;
}

.cat-wave-sold-pill {
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #b91c1c;
}

.cat-wave-closed-pill {
  background: rgba(100, 116, 139, 0.12);
  border: 1px solid rgba(100, 116, 139, 0.3);
  color: #475569;
}

.cat-wave-left {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.cat-wave-left strong {
  font-size: 0.81rem;
  font-weight: 600;
  color: var(--text-primary);
}

.cat-wave-left small {
  font-size: 0.73rem;
  color: var(--text-muted);
}

.cat-wave-right {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  flex-shrink: 0;
}

.cat-wave-strike {
  font-size: 0.73rem;
  color: var(--text-muted);
  text-decoration: line-through;
}

.cat-wave-price {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--bg-dark);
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
  gap: 8px 16px;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.perk-grid li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  line-height: 1.45;
}

.perk-icon {
  color: var(--hero-red);
  flex-shrink: 0;
  margin-top: 2px;
}

.cat-bottom-stack {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 4px;
}

.cat-countdown-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--bg-muted);
}

.cat-countdown-bar.is-coming_soon {
  background: var(--bg-muted);
  border-color: var(--border-strong);
}

.cat-countdown-bar.is-open {
  background: #ecfdf5;
  border-color: #a7f3d0;
}

.cat-countdown-bar.is-closed {
  background: #fef2f2;
  border-color: #fecaca;
}

.cat-cd-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cat-cd-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.72rem;
  font-weight: 600;
  background: var(--bg-dark);
  color: #86efac;
  white-space: nowrap;
}

.cat-countdown-bar.is-closed .cat-cd-badge {
  background: #991b1b;
  color: #ffffff;
}

.cat-cd-label {
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.cat-cd-timer,
.cat-cd-static {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--bg-dark);
  white-space: nowrap;
}

.cat-footer {
  padding-top: 2px;
}

.cat-btn {
  width: 100%;
}

/* Asymmetric Editorial Gallery */
.editorial-gallery {
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 24px;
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
}

.gallery-feature-body {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
}

.gallery-side-stack {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.gallery-horizontal {
  margin: 0;
  overflow: hidden;
  display: grid;
  grid-template-columns: 208px 1fr;
  flex: 1;
}

.gallery-horiz-img {
  background: var(--bg-dark);
  overflow: hidden;
  height: 100%;
  min-height: 168px;
}

.gallery-horiz-body {
  padding: 24px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
}

.gallery-tag {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--hero-red);
}

.gallery-feature-body h3,
.gallery-horiz-body h3 {
  font-size: 1.06rem;
  font-weight: 600;
  letter-spacing: 0;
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
  padding: 24px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.tier-col-top {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tier-col-footer {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tier-col + .tier-col {
  border-left: 1px solid var(--border-color);
}

.tier-col-active {
  background: #f5fbf7;
}

.landing.is-xmas .tier-col-active {
  background: linear-gradient(180deg, rgba(184, 141, 62, 0.08) 0%, #f5fbf7 100%);
  box-shadow: inset 0 3px 0 #9b2226;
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
  font-weight: 600;
  letter-spacing: 0;
}

.tier-col-desc {
  font-size: 0.83rem;
  color: var(--text-secondary);
  line-height: 1.55;
  margin-bottom: 0;
}

.tier-col-dates {
  font-size: 0.76rem;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tier-col-rates {
  padding-top: 12px;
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

.tier-quota-pill {
  margin-top: 4px;
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--bg-dark);
}

.tier-countdown-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  background: var(--bg-muted);
  font-size: 0.75rem;
}

.tier-matrix .tier-countdown-bar {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 4px;
  min-height: 56px;
  padding: 10px 12px;
}

.tier-countdown-bar.is-active {
  background: #ecfdf5;
  border-color: #a7f3d0;
}

.tier-countdown-bar.is-sold_out {
  background: #fef2f2;
  border-color: #fecaca;
}

.tier-countdown-bar.is-ended {
  background: #f8fafc;
  border-color: var(--border-color);
  opacity: 0.85;
}

.tier-cd-label {
  color: var(--text-secondary);
  font-size: 0.72rem;
  line-height: 1.25;
  font-weight: 500;
}

.tier-cd-timer,
.tier-cd-static {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  line-height: 1.25;
  font-weight: 600;
  color: var(--bg-dark);
  white-space: nowrap;
}

.tier-countdown-bar.is-sold_out .tier-cd-static {
  color: #991b1b;
}

.promo-scenario-single {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  margin-top: 16px;
}

.promo-card {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.promo-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.promo-card h3 {
  font-size: 1.02rem;
  font-weight: 600;
  letter-spacing: 0;
}

.promo-meta-row {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.natal-promo-split {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(260px, 0.85fr);
  gap: 20px;
  align-items: center;
}

.natal-promo-main {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.natal-promo-poster {
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid rgba(13, 110, 66, 0.22);
  background: #04321e;
  box-shadow: var(--shadow-sm);
}

.natal-promo-poster img {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
}

.natal-promo-slots-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 6px 0 8px;
}

.natal-slot-pill {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--border-color);
  background: var(--bg-muted);
  font-size: 0.8rem;
}

.natal-slot-pill span {
  color: var(--text-secondary);
}

.natal-slot-pill strong {
  color: #065f46;
  font-size: 0.84rem;
}

.natal-slot-pill strong.is-fallback-text {
  color: #92400e;
}

@media (max-width: 900px) {
  .natal-promo-split {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .natal-promo-slots-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* Venue & Registration Flow Panel */
.venue-panel {
  position: relative;
  border-radius: var(--radius-xl);
  padding: 32px;
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 32px;
  align-items: center;
  color: #ffffff;
  box-shadow: var(--shadow-lg);
}

.landing.is-xmas .venue-panel {
  padding: 48px 32px 32px;
  border: 1px solid rgba(231, 203, 143, 0.34);
}

.venue-panel-star {
  position: absolute;
  top: 6px;
  left: 55.5%;
  width: 38px;
  height: auto;
  z-index: 2;
  opacity: 0.92;
}

@media (max-width: 980px) {
  .venue-panel-star {
    display: none;
  }
}

.venue-steps-col,
.venue-info-card {
  position: relative;
  z-index: 2;
}

.venue-kicker {
  display: inline-block;
  font-size: 0.78rem;
  font-weight: 600;
  color: #86efac;
  margin-bottom: 6px;
}

.landing.is-xmas .venue-kicker {
  color: #e7cb8f;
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
  width: 32px;
  height: 32px;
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
  padding: 24px;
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

.faq-wa-cta {
  margin-top: 16px;
}

.faq-kicker-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--season-crimson, #9b2226);
}

.faq-mini-hat {
  width: 24px;
  height: auto;
}

.faq-right-col {
  position: relative;
}

.faq-xmas-props {
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
  gap: 6px;
  padding-right: 6px;
  margin-bottom: -4px;
  pointer-events: none;
}

.faq-prop-stocking,
.faq-prop-ginger {
  width: 28px;
  height: auto;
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
  min-height: 48px;
  padding: 16px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  text-align: left;
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.96rem;
  letter-spacing: 0;
  color: var(--text-primary);
  cursor: pointer;
  touch-action: manipulation;
}

.faq-chevron {
  color: var(--text-muted);
  transition: transform 0.18s var(--ease-out), color 0.16s var(--ease-out);
  flex-shrink: 0;
}

.faq-row.open .faq-chevron {
  transform: rotate(180deg);
  color: var(--hero-red);
}

.faq-a {
  padding: 0 4px 16px;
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
    grid-template-columns: minmax(0, 1fr);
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
    padding: 32px 0 40px;
  }

  .landing.is-xmas .hero {
    padding: 46px 0 84px;
  }

  .hero-brand-row {
    gap: 12px;
    margin-bottom: 16px;
  }

  .hero-brand-seal {
    width: 72px;
    height: 72px;
    padding: 4px;
  }

  .hero-copy h1 {
    font-size: clamp(1.75rem, 6.4vw, 2.25rem);
    line-height: 1.12;
    margin-bottom: 12px;
  }

  .hero-desc {
    font-size: 0.94rem;
    margin-bottom: 20px;
  }

  .hero-actions {
    flex-direction: column;
    width: 100%;
    margin-bottom: 20px;
  }

  .hero-actions .btn {
    width: 100%;
  }

  .hero-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 16px;
    padding-top: 16px;
  }

  .hero-fact:last-child {
    grid-column: 1 / -1;
  }

  .showcase-status-bar {
    padding: 16px;
  }

  .showcase-countdown {
    width: 100%;
    justify-content: center;
  }

  .showcase-categories {
    grid-template-columns: minmax(0, 1fr);
  }

  .showcase-cat-col {
    padding: 16px;
  }

  .showcase-cat-col + .showcase-cat-col {
    border-left: none;
    border-top: 1px solid var(--border-color);
  }

  .section {
    padding: 48px 0;
  }

  .section-head-split {
    margin-bottom: 20px;
    padding-bottom: 16px;
    gap: 12px;
  }

  .cat-body {
    padding: 16px;
    gap: 12px;
  }

  .cat-header-row {
    flex-wrap: wrap;
    min-height: 0;
    gap: 8px 12px;
  }

  .cat-audience {
    white-space: normal;
  }

  .cat-price-main {
    font-size: 1.2rem;
  }

  .cat-sub {
    min-height: 0;
  }

  .cat-wave-rates {
    padding: 12px;
  }

  .cat-wave-left {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }

  .perk-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .gallery-horizontal {
    grid-template-columns: minmax(0, 1fr);
  }

  .gallery-horiz-img {
    aspect-ratio: 16 / 9;
  }

  .gallery-feature-body,
  .gallery-horiz-body {
    padding: 16px;
  }

  .tier-matrix {
    grid-template-columns: minmax(0, 1fr);
  }

  .tier-countdown-bar,
  .tier-matrix .tier-countdown-bar {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    min-height: 40px;
    padding: 8px 12px;
    gap: 4px 8px;
  }

  .tier-col {
    padding: 16px;
  }

  .tier-col + .tier-col {
    border-left: none;
    border-top: 1px solid var(--border-color);
  }

  .promo-card {
    padding: 16px;
  }

  .venue-panel {
    padding: 20px;
    gap: 20px;
  }

  .venue-info-card {
    padding: 16px;
  }

  .venue-meta-list div {
    flex-wrap: wrap;
    gap: 2px 12px;
  }

  .venue-meta-list dd {
    text-align: left;
  }

  .faq-q {
    padding: 16px 2px;
    font-size: 0.94rem;
  }
}

@media (max-width: 400px) {
  .cat-price-block {
    align-items: flex-start;
    text-align: left;
  }
}

.tier-col-paused-promo {
  background: #fcfbf7;
  border-color: #fde68a;
}

.tier-col-paused-promo .tier-col-title s {
  color: var(--text-muted);
  text-decoration-color: #b45309;
  text-decoration-thickness: 2px;
}

.badge-paused {
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}

.tier-countdown-bar.is-paused {
  background: #fffbeb;
  border-color: #fde68a;
}

.tier-countdown-bar.is-paused .tier-cd-static {
  color: #92400e;
}

.tier-rate-paused-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.cat-wave-row.is-paused-wave {
  background: #fffbeb;
  border: 1px dashed #fcd34d;
}

.cat-wave-row.is-paused-wave .cat-wave-left strong s {
  color: var(--text-muted);
  text-decoration-thickness: 1.75px;
}

.cat-wave-paused-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 0.65rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  background: #fef3c7;
  color: #92400e;
  border: 1px solid #fcd34d;
}
</style>
