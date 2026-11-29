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
import { Bell, Clock, Zap } from 'lucide-vue-next'
import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import { formatCountdown } from '@/utils/pricing'

type NavTabKey = 'home' | 'route' | 'register'

const store = useFunrunStore()

const countdownLabel = computed(() => formatCountdown(store.pricingState.value.msUntilChange))
const activeTier = computed(() => store.pricingState.value.activeTier)
const salesStatus = computed(() => store.effectiveSalesStatus.value)

const headerEl = ref<HTMLElement | null>(null)
const navEl = ref<HTMLElement | null>(null)
const activeSection = ref<'home' | 'route'>('home')

const tabRefs = ref<Record<NavTabKey, HTMLButtonElement | null>>({
  home: null,
  route: null,
  register: null,
})

const indicatorMetrics = ref({
  left: 0,
  width: 0,
  ready: false,
})

let scrollSpyLockUntil = 0
let navigatingToRoute = false
let resizeObserver: ResizeObserver | null = null

const activeTab = computed<NavTabKey>(() =>
  store.buyerView.value === 'register' ? 'register' : activeSection.value,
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

function lockScrollSpy(durationMs: number): void {
  scrollSpyLockUntil = performance.now() + durationMs
}

function goHome(): void {
  activeSection.value = 'home'
  lockScrollSpy(700)
  store.setBuyerView('home')
  window.scrollTo({ top: 0, behavior: 'smooth' })
  void nextTick().then(updateIndicator)
}

async function goToRouteSection(): Promise<void> {
  navigatingToRoute = true
  activeSection.value = 'route'
  lockScrollSpy(900)

  if (store.buyerView.value !== 'home') {
    store.setBuyerView('home')
  }

  await nextTick()
  updateIndicator()

  const el = document.getElementById('rute-lari')
  if (el) {
    const headerHeight = headerEl.value?.getBoundingClientRect().height ?? 80
    const targetTop = Math.max(
      0,
      el.getBoundingClientRect().top + window.scrollY - headerHeight - 8,
    )
    window.scrollTo({ top: targetTop, behavior: 'smooth' })
  }

  window.setTimeout(() => {
    navigatingToRoute = false
  }, 50)
}

function goRegister(): void {
  store.setBuyerView('register')
  void nextTick().then(updateIndicator)
}

function handleScroll(): void {
  if (store.buyerView.value !== 'home') return
  if (performance.now() < scrollSpyLockUntil) return

  const routeEl = document.getElementById('rute-lari')
  if (!routeEl) return

  const rect = routeEl.getBoundingClientRect()
  const headerHeight = headerEl.value?.getBoundingClientRect().height ?? 80
  const triggerLine = headerHeight + 120

  const inRouteSection = rect.top <= triggerLine && rect.bottom > headerHeight + 40
  const nextSection: 'home' | 'route' = inRouteSection ? 'route' : 'home'

  if (activeSection.value !== nextSection) {
    activeSection.value = nextSection
  }
}

watch(
  () => store.buyerView.value,
  async (view) => {
    if (view === 'home' && !navigatingToRoute && window.scrollY < 160) {
      activeSection.value = 'home'
    }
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

  window.addEventListener('scroll', handleScroll, { passive: true })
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
  window.removeEventListener('scroll', handleScroll)
  window.removeEventListener('resize', updateIndicator)
  resizeObserver?.disconnect()
})
</script>

<template>
  <header ref="headerEl" class="navbar no-print">
    <div class="container navbar-inner">
      <button type="button" class="brand" @click="goHome">
        <span class="brand-mark" aria-hidden="true">
          <Zap :size="18" :stroke-width="2.4" />
        </span>
        <span class="brand-text">
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
          <small>24 Januari 2027 &middot; JTOWN</small>
        </span>
      </button>

      <nav ref="navEl" class="nav-links" aria-label="Navigasi Utama">
        <span class="nav-indicator" :style="indicatorStyle" aria-hidden="true" />
        <button
          :ref="(el) => setTabRef('home', el)"
          type="button"
          class="nav-btn"
          :class="{ active: activeTab === 'home' }"
          :aria-current="activeTab === 'home' ? 'page' : undefined"
          @click="goHome"
        >
          Beranda
        </button>
        <button
          :ref="(el) => setTabRef('route', el)"
          type="button"
          class="nav-btn"
          :class="{ active: activeTab === 'route' }"
          :aria-current="activeTab === 'route' ? 'location' : undefined"
          @click="goToRouteSection"
        >
          Rute Lari
        </button>
        <button
          :ref="(el) => setTabRef('register', el)"
          type="button"
          class="nav-btn"
          :class="{ active: activeTab === 'register' }"
          :aria-current="activeTab === 'register' ? 'page' : undefined"
          @click="goRegister"
        >
          {{ salesStatus === 'OPEN' ? 'Daftar Tiket' : 'Waitlist' }}
        </button>
      </nav>

      <div class="nav-status">
        <div class="tier-pill">
          <Clock :size="13" />
          <span class="tier-pill-name">
            {{
              salesStatus === 'COMING_SOON'
                ? 'Coming Soon'
                : salesStatus === 'CLOSED'
                  ? 'Ditutup'
                  : activeTier.tag
            }}
          </span>
          <span v-if="salesStatus === 'OPEN'" class="tier-pill-time mono">
            {{ countdownLabel }}
          </span>
        </div>

        <button
          type="button"
          class="btn btn-sm nav-cta"
          :class="salesStatus === 'OPEN' ? 'btn-primary' : 'btn-lime'"
          @click="store.startRegistration('funrun')"
        >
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
  background: rgba(242, 247, 244, 0.94);
  backdrop-filter: blur(16px);
  border-bottom: 1px solid var(--border-color);
}

.navbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 74px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  text-align: left;
  flex-shrink: 0;
  min-width: 0;
}

.brand-mark {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  background: var(--bg-dark);
  color: #4ade80;
  display: grid;
  place-items: center;
  box-shadow: 0 2px 6px rgba(4, 41, 29, 0.16);
  flex-shrink: 0;
}

.brand-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  line-height: 1.18;
  min-width: 0;
}

.brand-text strong {
  font-family: var(--font-sans);
  font-weight: 700;
  font-size: 0.9375rem;
  letter-spacing: -0.022em;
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
  gap: 2px;
  background: rgba(13, 66, 44, 0.07);
  border: 1px solid rgba(13, 66, 44, 0.08);
  padding: 3px;
  border-radius: 10px;
}

.nav-indicator {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 0;
  border-radius: 7px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(4, 41, 29, 0.08), 0 1px 2px rgba(4, 41, 29, 0.04);
  pointer-events: none;
  z-index: 0;
  transition:
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    width 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.16s ease;
}

.nav-btn {
  position: relative;
  z-index: 1;
  border: none;
  background: transparent;
  padding: 7px 15px;
  border-radius: 7px;
  font-size: 0.84rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--text-secondary);
  cursor: pointer;
  transition: color 0.18s ease;
  white-space: nowrap;
}

.nav-btn:hover {
  color: var(--text-primary);
}

.nav-btn.active {
  color: var(--bg-dark);
}

.nav-status {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.tier-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 8px;
  background: var(--bg-dark);
  color: #ffffff;
  font-size: 0.75rem;
  font-weight: 600;
}

.tier-pill-name {
  color: #86efac;
}

.tier-pill-time {
  color: #ffffff;
}

@media (max-width: 980px) {
  .navbar-inner {
    flex-wrap: wrap;
    gap: 10px 12px;
    padding-top: 10px;
    padding-bottom: 10px;
    min-height: auto;
  }

  .brand {
    flex: 1 1 auto;
  }

  .nav-links {
    order: 3;
    width: 100%;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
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
    gap: 9px;
  }

  .brand-mark {
    width: 34px;
    height: 34px;
    border-radius: 10px;
  }

  .brand-text strong {
    font-size: 0.85rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .brand-text small {
    font-size: 0.67rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .nav-cta {
    padding: 7px 12px;
    font-size: 0.78rem;
  }

  .nav-btn {
    font-size: 0.8rem;
    padding: 8px 6px;
  }
}

@media (max-width: 400px) {
  .brand-text strong {
    font-size: 0.78rem;
  }

  .nav-cta {
    padding: 6px 10px;
    font-size: 0.73rem;
    gap: 5px;
  }

  .nav-btn {
    font-size: 0.75rem;
    padding: 7px 4px;
  }
}
</style>
