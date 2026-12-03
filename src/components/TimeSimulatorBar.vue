<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronUp, Clock } from '@lucide/vue'
import { useFunrunStore } from '@/stores/funrunStore'
import { formatTimeOnlyID } from '@/utils/pricing'

const store = useFunrunStore()
const expanded = ref(false)

const isSimulated = computed(() => store.simulatedNowMs.value !== null)
const clockLabel = computed(() => formatTimeOnlyID(store.effectiveNowMs.value))
const activeTier = computed(() => store.pricingState.value.activeTier)
</script>

<template>
  <div class="simulator-bar no-print">
    <div v-if="expanded" class="sim-panel card-elevated">
      <div class="sim-header">
        <div>
          <strong>Simulasi Jam Harga Dinamis</strong>
          <p class="field-hint">
            Uji perpindahan harga Early Bird I, Early Bird II, Presales, dan Normal sesuai jam.
          </p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" @click="expanded = false">Tutup</button>
      </div>

      <div class="sim-status-row">
        <span>Jam Aktif: <strong class="mono">{{ clockLabel }}</strong></span>
        <span class="badge badge-coral">{{ activeTier.name }}</span>
      </div>

      <div class="sim-buttons">
        <button
          type="button"
          class="btn btn-sm"
          :class="!isSimulated ? 'btn-dark' : 'btn-outline'"
          @click="store.setSimulatedTime(null)"
        >
          Real-Time
        </button>
        <button
          v-for="tier in store.tiers.value"
          :key="tier.id"
          type="button"
          class="btn btn-sm"
          :class="activeTier.id === tier.id && isSimulated ? 'btn-primary' : 'btn-outline'"
          @click="store.jumpToTier(tier.id)"
        >
          {{ tier.tag }}
        </button>
      </div>
    </div>

    <button type="button" class="sim-pill" @click="expanded = !expanded">
      <span class="sim-dot" :class="{ active: isSimulated }"></span>
      <Clock :size="13" />
      <span class="mono">{{ clockLabel }}</span>
      <span>| {{ activeTier.tag }}</span>
      <span class="sim-action">
        Simulasi Jam
        <ChevronDown v-if="expanded" :size="14" />
        <ChevronUp v-else :size="14" />
      </span>
    </button>
  </div>
</template>

<style scoped>
.simulator-bar {
  position: fixed;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  z-index: 45;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.sim-panel {
  width: min(370px, calc(100vw - 36px));
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sim-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.sim-status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.82rem;
  background: var(--bg-muted);
  padding: 8px 10px;
  border-radius: 10px;
}

.sim-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sim-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 8px 14px;
  border-radius: var(--radius-pill);
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: var(--bg-dark);
  color: #ffffff;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow: var(--shadow-md);
}

.sim-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #86efac;
}

.sim-dot.active {
  background: #fde047;
}

.sim-action {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #bbf7d0;
  margin-left: 2px;
}
</style>
