<script setup lang="ts">
import { computed } from 'vue'
import { generateQrMatrix } from '@/utils/eticketDownload'

const props = defineProps<{
  payload: string
  merchantName?: string
  variant?: 'qris' | 'eticket'
  caption?: string
}>()

const gridSize = 21
const cells = computed(() => generateQrMatrix(props.payload))
</script>

<template>
  <div class="qris-box" :class="{ 'qris-eticket': variant === 'eticket' }">
    <div v-if="variant !== 'eticket'" class="qris-header">
      <span class="qris-badge">QRIS</span>
      <span class="qris-merchant">{{ merchantName || 'JTOWN SUPERHERO RUN 2027' }}</span>
    </div>
    <svg
      class="qris-svg"
      :viewBox="`0 0 ${gridSize + 2} ${gridSize + 2}`"
      role="img"
      :aria-label="variant === 'eticket' ? 'Kode QR Verifikasi E-Ticket' : 'Kode QRIS Pembayaran'"
    >
      <rect x="0" y="0" :width="gridSize + 2" :height="gridSize + 2" fill="#ffffff" />
      <template v-for="(row, rIdx) in cells" :key="rIdx">
        <template v-for="(filled, cIdx) in row" :key="`${rIdx}-${cIdx}`">
          <rect
            v-if="filled"
            :x="cIdx + 1"
            :y="rIdx + 1"
            width="1"
            height="1"
            fill="#04291d"
          />
        </template>
      </template>
    </svg>
    <p class="qris-nmid mono">
      {{ caption || (variant === 'eticket' ? 'SCAN SAAT AMBIL RACE PACK' : 'NMID: ID10202788019001 • A01') }}
    </p>
  </div>
</template>

<style scoped>
.qris-box {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 16px;
  border-radius: 16px;
  background: #ffffff;
  border: 1.5px solid var(--border-strong);
  box-shadow: var(--shadow-sm);
}

.qris-header {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.qris-badge {
  background: #dc2626;
  color: #ffffff;
  font-weight: 700;
  font-size: 0.72rem;
  padding: 4px 8px;
  border-radius: 6px;
  letter-spacing: 0.04em;
}

.qris-merchant {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-primary);
}

.qris-svg {
  width: min(192px, 100%);
  height: auto;
  aspect-ratio: 1;
  border: 1px solid var(--border-color);
  border-radius: 10px;
}

.qris-nmid {
  font-size: 0.7rem;
  color: var(--text-muted);
}
.qris-box.qris-eticket {
  padding: 10px;
  border-radius: 10px;
  gap: 6px;
}

.qris-box.qris-eticket .qris-svg {
  width: 112px;
  height: 112px;
}
</style>
