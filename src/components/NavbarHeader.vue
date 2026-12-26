<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties,
} from 'vue'
import { Bell, Clock } from '@lucide/vue'
import XmasPropSvg from '@/components/christmas/XmasPropSvg.vue'
import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import { formatCountdown } from '@/utils/pricing'

type NavTabKey = 'home' | 'register'

const store = useFunrunStore()
const isChristmasSeason = store.isChristmasSeason

const activeTier = computed(() => store.pricingState.value.activeTier)
const upcomingTier = computed(() => store.pricingState.value.nextTier ?? activeTier.value)
const salesStatus = computed(() => store.effectiveSalesStatus.value)
const showPromoOnHeader = computed(
  () =>
    salesStatus.value === 'OPEN' &&
    (store.isNatalPromoFunrunLive.value ||
      (store.getCategorySalesStatus('funrun') !== 'OPEN' && store.isNatalPromoLive.value)),
)
const countdownLabel = computed(() =>
  formatCountdown(
    showPromoOnHeader.value
      ? store.msUntilNatalPromoEnd.value
      : store.pricingState.value.msUntilChange,
  ),
)
const hasSaleCountdown = computed(() =>
  showPromoOnHeader.value
    ? store.msUntilNatalPromoEnd.value > 0
    : store.pricingState.value.msUntilChange > 0,
)

const headerEl = ref<HTMLElement | null>(null)
const navEl = ref<HTMLElement | null>(null)

const tabRefs = ref<Record<NavTabKey, HTMLButtonElement | null>>({
  home: null,
  register: null,
})

const indicatorMetrics = ref({
  left: 0,
  width: 0,
  ready: false,
})

let resizeObserver: ResizeObserver | null = null

const activeTab = computed<NavTabKey>(() =>
  store.buyerView.value === 'register' ? 'register' : 'home',
)

const indicatorStyle = computed<CSSProperties>(() => ({
  width: `${indicatorMetrics.value.width}px`,
  transform: `translate3d(${indicatorMetrics.value.left}px, 0, 0)`,
  opacity: indicatorMetrics.value.ready ? 1 : 0,
}))

function setTabRef(key: NavTabKey, el: Element | ComponentPublicInstance | null): void {
  tabRefs.value[key] = el instanceof HTMLButtonElement ? el : null
}

function updateIndicator(): void {
  const container = navEl.value
  const activeBtn = tabRefs.value[activeTab.value]
  if (!container || !activeBtn) return

  const left = activeBtn.offsetLeft
  const width = activeBtn.offsetWidth
  if (width <= 0) return

  indicatorMetrics.value = {
    left,
    width,
    ready: true,
  }
}

function goHome(): void {
  store.setBuyerView('home')
  window.scrollTo({ top: 0, behavior: 'smooth' })
  void nextTick().then(updateIndicator)
}

function goRegister(): void {
  store.openRegistrationTab()
  void nextTick().then(updateIndicator)
}

watch(
  () => store.buyerView.value,
  async () => {
    await nextTick()
    updateIndicator()
  },
)

watch([activeTab, salesStatus], async () => {
  await nextTick()
  updateIndicator()
})

onMounted(async () => {
  await nextTick()
  updateIndicator()

  window.addEventListener('resize', updateIndicator)

  if (typeof ResizeObserver !== 'undefined' && navEl.value) {
    resizeObserver = new ResizeObserver(() => {
      updateIndicator()
    })
    resizeObserver.observe(navEl.value)
  }

  if (document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      updateIndicator()
    })
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', updateIndicator)
  resizeObserver?.disconnect()
})
</script>

<template>
  <header ref="headerEl" class="navbar no-print" :class="{ 'is-xmas': isChristmasSeason }">
    <div class="container navbar-inner">
      <button type="button" class="brand" @click="goHome">
        <span class="brand-mark">
          <img
            src="/favicon.png"
            alt="Logo JTOWN Superhero Run 5K"
            class="brand-logo-img"
          />
        </span>
        <span class="brand-text">
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
          <small>24 Januari 2027, JTOWN</small>
        </span>
      </button>

      <nav ref="navEl" class="nav-links" aria-label="Navigasi Utama">
        <span class="nav-indicator" :style="indicatorStyle" aria-hidden="true" />
        <button
          :ref="(el) => setTabRef('home', el)"
          type="button"
          class="nav-btn"
          :class="{ active: activeTab === 'home', 'is-fallback-bg': !indicatorMetrics.ready }"
          :aria-current="activeTab === 'home' ? 'page' : undefined"
          @click="goHome"
        >
          Beranda
        </button>
        <button
          :ref="(el) => setTabRef('register', el)"
          type="button"
          class="nav-btn"
          :class="{ active: activeTab === 'register', 'is-fallback-bg': !indicatorMetrics.ready }"
          :aria-current="activeTab === 'register' ? 'page' : undefined"
          @click="goRegister"
        >
          {{ salesStatus === 'OPEN' ? 'Daftar Tiket' : 'Waitlist & Cek' }}
        </button>
      </nav>

      <div class="nav-status">
        <div class="tier-pill">
          <Clock :size="14" />
          <span class="tier-pill-name">
            {{
              salesStatus === 'COMING_SOON'
                ? `Segera dibuka: ${upcomingTier.name}`
                : salesStatus === 'CLOSED'
                  ? 'Ditutup'
                  : showPromoOnHeader
                    ? 'Promo Natal'
                    : activeTier.name
            }}
          </span>
          <span v-if="salesStatus !== 'CLOSED' && hasSaleCountdown" class="tier-pill-time mono">
            {{ countdownLabel }}
          </span>
        </div>

        <button
          type="button"
          class="btn btn-sm nav-cta"
          :class="salesStatus === 'OPEN' ? 'btn-primary' : 'btn-lime'"
          @click="store.startRegistration('funrun')"
        >
          <XmasPropSvg v-if="isChristmasSeason" name="santa-peek" class="nav-cta-santa" />
          <Bell v-if="salesStatus === 'COMING_SOON'" :size="14" />
          <span>
            {{
              salesStatus === 'COMING_SOON'
                ? 'Ingatkan Saya'
                : salesStatus === 'CLOSED'
                  ? 'Info Acara'
                  : 'Daftar Sekarang'
            }}
          </span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.navbar {
  position: sticky;
  top: 0;
  z-index: 40;
  background: #ffffff;
  border-bottom: 1px solid #d9e3dd;
}

.navbar.is-xmas {
  background: #ffffff;
  border-bottom-color: #dfd6c5;
}

.navbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 64px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  text-align: left;
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
}

.brand-mark {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: transparent;
  display: grid;
  place-items: center;
  overflow: hidden;
  flex-shrink: 0;
}

.brand-logo-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.brand-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  line-height: 1.2;
  min-width: 0;
  overflow: hidden;
}

.brand-text strong {
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.9375rem;
  letter-spacing: -0.01em;
  color: var(--text-primary);
}

.brand-text small {
  font-size: 0.72rem;
  color: var(--text-muted);
  font-weight: 500;
}

.nav-links {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #edf2ef;
  border: 1px solid #d5e0d9;
  padding: 4px;
  border-radius: 10px;
}

.navbar.is-xmas .nav-links {
  background: #f0ede6;
  border-color: #dcd4c3;
}

.nav-indicator {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: 7px;
  background: #0d6e42;
  pointer-events: none;
  z-index: 0;
  transition:
    transform 0.22s var(--ease-out),
    width 0.22s var(--ease-out),
    opacity 0.16s var(--ease-out);
}

.navbar.is-xmas .nav-indicator {
  background: #9b2226;
  border: none;
}

.nav-btn {
  position: relative;
  z-index: 1;
  border: none;
  background: transparent;
  min-height: 36px;
  padding: 8px 16px;
  border-radius: 7px;
  font-size: 0.875rem;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--text-secondary);
  cursor: pointer;
  touch-action: manipulation;
  transition: color 0.16s var(--ease-out);
  white-space: nowrap;
}

.nav-btn:hover {
  color: var(--text-primary);
}

.nav-btn.active,
.nav-btn.active:hover {
  color: #ffffff;
  font-weight: 600;
}

.nav-btn.active.is-fallback-bg {
  background: #0d6e42;
}

.navbar.is-xmas .nav-btn.active,
.navbar.is-xmas .nav-btn.active:hover {
  color: #ffffff;
}

.navbar.is-xmas .nav-btn.active.is-fallback-bg {
  background: #9b2226;
}

.nav-status {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.nav-cta {
  position: relative;
  overflow: visible;
}

.nav-cta-santa {
  position: absolute;
  top: -12px;
  right: 6px;
  width: 28px;
  height: auto;
  pointer-events: none;
}

.tier-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--bg-dark);
  color: #ffffff;
  font-size: 0.75rem;
  font-weight: 600;
}

.navbar.is-xmas .tier-pill {
  border: 1px solid rgba(231, 203, 143, 0.28);
}

.tier-pill-name {
  color: #a7f3d0;
  font-weight: 500;
}

.tier-pill-time {
  color: #ffffff;
  font-weight: 600;
  padding-left: 8px;
  border-left: 1px solid rgba(255, 255, 255, 0.2);
}

@media (max-width: 980px) {
  .navbar-inner {
    flex-wrap: wrap;
    gap: 12px;
    padding-top: 12px;
    padding-bottom: 12px;
    min-height: auto;
  }

  .brand {
    flex: 1 1 auto;
  }

  .nav-links {
    order: 3;
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .nav-btn {
    width: 100%;
    text-align: center;
    padding: 8px 10px;
  }
}

@media (max-width: 640px) {
  .tier-pill {
    display: none;
  }

  .brand {
    gap: 8px;
  }

  .brand-mark {
    width: 36px;
    height: 36px;
  }

  .brand-text strong {
    font-size: 0.85rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brand-text small {
    font-size: 0.6875rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nav-cta {
    min-height: 40px;
    padding: 8px 12px;
    font-size: 0.8rem;
  }

  .nav-btn {
    min-height: 40px;
    font-size: 0.8125rem;
    padding: 8px 8px;
  }
}

@media (max-width: 400px) {
  .brand-text strong {
    font-size: 0.78rem;
  }

  .nav-cta {
    padding: 8px 10px;
    font-size: 0.75rem;
    gap: 4px;
  }

  .nav-btn {
    font-size: 0.75rem;
    padding: 8px 4px;
  }
}
</style>
