<script setup lang="ts">
import { computed, nextTick } from 'vue'
import { Bell, Clock, Zap } from 'lucide-vue-next'
import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'
import { formatCountdown } from '@/utils/pricing'

const store = useFunrunStore()

const countdownLabel = computed(() => formatCountdown(store.pricingState.value.msUntilChange))
const activeTier = computed(() => store.pricingState.value.activeTier)
const salesStatus = computed(() => store.effectiveSalesStatus.value)

async function goToRouteSection(): Promise<void> {
  store.setBuyerView('home')
  await nextTick()
  const el = document.getElementById('rute-lari')
  if (el) {
    el.scrollIntoView({ behavior: 'smooth' })
  }
}
</script>

<template>
  <header class="navbar no-print">
    <div class="container navbar-inner">
      <button type="button" class="brand" @click="store.setBuyerView('home')">
        <span class="brand-mark" aria-hidden="true">
          <Zap :size="18" :stroke-width="2.4" />
        </span>
        <span class="brand-text">
          <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
          <small>24 Januari 2027 &middot; JTOWN</small>
        </span>
      </button>

      <nav class="nav-links" aria-label="Navigasi Utama">
        <button
          type="button"
          class="nav-btn"
          :class="{ active: store.buyerView.value === 'home' }"
          @click="store.setBuyerView('home')"
        >
          Beranda
        </button>
        <button type="button" class="nav-btn" @click="goToRouteSection">
          Rute Lari
        </button>
        <button
          type="button"
          class="nav-btn"
          :class="{ active: store.buyerView.value === 'register' }"
          @click="store.setBuyerView('register')"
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
          class="btn btn-sm"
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
}

.brand-mark {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(135deg, #0d6e42, #04291d);
  color: #86efac;
  display: grid;
  place-items: center;
  box-shadow: 0 6px 14px rgba(4, 41, 29, 0.25);
  flex-shrink: 0;
}

.brand-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  line-height: 1.15;
}

.brand-text strong {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.98rem;
  letter-spacing: -0.01em;
  color: var(--text-primary);
}

.brand-text small {
  font-size: 0.72rem;
  color: var(--text-muted);
  font-weight: 500;
}

.nav-links {
  display: flex;
  align-items: center;
  gap: 4px;
  background: #e2ede6;
  padding: 4px;
  border-radius: var(--radius-pill);
}

.nav-btn {
  border: none;
  background: transparent;
  padding: 7px 16px;
  border-radius: var(--radius-pill);
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
  transition: all 0.16s ease;
  white-space: nowrap;
}

.nav-btn:hover {
  color: var(--text-primary);
}

.nav-btn.active {
  background: #ffffff;
  color: var(--bg-dark);
  box-shadow: var(--shadow-sm);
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
  padding: 7px 12px;
  border-radius: var(--radius-pill);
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
    padding-top: 10px;
    padding-bottom: 10px;
  }

  .nav-links {
    order: 3;
    width: 100%;
    overflow-x: auto;
    justify-content: space-between;
  }

  .nav-btn {
    flex: 1;
    text-align: center;
  }
}

@media (max-width: 580px) {
  .tier-pill {
    display: none;
  }
}
</style>
