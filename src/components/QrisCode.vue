<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  payload: string
  merchantName?: string
}>()

const gridSize = 21

/**
 * Generates a deterministic 21x21 QR-like visual matrix with finder patterns
 * for Sandbox QRIS preview.
 */
const cells = computed(() => {
  const matrix: boolean[][] = Array.from({ length: gridSize }, () =>
    Array.from({ length: gridSize }, () => false),
  )

  const drawFinder = (startR: number, startC: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4
        const row = matrix[startR + r]
        if (row) {
          row[startC + c] = isBorder || isCenter
        }
      }
    }
  }

  drawFinder(0, 0)
  drawFinder(0, gridSize - 7)
  drawFinder(gridSize - 7, 0)

  let hash = 2166136261
  for (let i = 0; i < props.payload.length; i++) {
    hash ^= props.payload.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const inTopLeft = r < 8 && c < 8
      const inTopRight = r < 8 && c >= gridSize - 8
      const inBottomLeft = r >= gridSize - 8 && c < 8
      if (inTopLeft || inTopRight || inBottomLeft) continue

      const row = matrix[r]
      if (!row) continue
      const bit = ((hash >>> ((r * 7 + c) % 24)) ^ (r * 3 + c * 5)) & 1
      row[c] = bit === 1
    }
  }

  return matrix
})
</script>

<template>
  <div class="qris-box">
    <div class="qris-header">
      <span class="qris-badge">QRIS</span>
      <span class="qris-merchant">{{ merchantName || 'JTOWN SUPERHERO RUN 2027' }}</span>
    </div>
    <svg
      class="qris-svg"
      :viewBox="`0 0 ${gridSize + 2} ${gridSize + 2}`"
      role="img"
      aria-label="Kode QRIS Pembayaran"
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
            fill="#064E3B"
          />
        </template>
      </template>
    </svg>
    <p class="qris-nmid mono">NMID: ID10202788019001 • A01</p>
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
  font-weight: 800;
  font-size: 0.72rem;
  padding: 3px 8px;
  border-radius: 6px;
  letter-spacing: 0.06em;
}

.qris-merchant {
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--text-primary);
}

.qris-svg {
  width: 190px;
  height: 190px;
  border: 1px solid var(--border-color);
  border-radius: 10px;
}

.qris-nmid {
  font-size: 0.7rem;
  color: var(--text-muted);
}
</style>
