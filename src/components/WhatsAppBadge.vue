<script setup lang="ts">
import { computed } from 'vue'
import XmasPropSvg from '@/components/christmas/XmasPropSvg.vue'
import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'

const props = defineProps<{
  floating?: boolean
  festive?: boolean
  label?: string
  message?: string
}>()

const waDigits = DEFAULT_EVENT_INFO.supportWhatsapp.replace(/\D/g, '')
const waHref = computed(() => {
  const defaultText =
    props.message ??
    `Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya ingin bertanya mengenai jadwal dan pendaftaran acara di ${DEFAULT_EVENT_INFO.venue}.`
  return `https://wa.me/${waDigits}?text=${encodeURIComponent(defaultText)}`
})
</script>

<template>
  <a
    :href="waHref"
    target="_blank"
    rel="noopener noreferrer"
    class="wa-badge"
    :class="{ 'wa-floating': floating, 'wa-festive': festive }"
    aria-label="Chat Admin via WhatsApp"
    title="Chat Admin via WhatsApp"
  >
    <XmasPropSvg v-if="floating && festive" name="santa-hat" class="wa-xmas-hat" />
    <span class="wa-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" :width="floating ? 26 : 17" :height="floating ? 26 : 17" fill="currentColor">
        <path
          d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.46 1.34 4.97L2 22l5.26-1.38a9.87 9.87 0 0 0 4.78 1.22h.01c5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm5.77 14.02c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.13.1-1.82-.12-.42-.13-.96-.31-1.66-.61-2.92-1.26-4.82-4.21-4.96-4.41-.14-.2-1.18-1.57-1.18-3s.75-2.13 1.02-2.42c.27-.29.59-.36.79-.36.2 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.15.07.14.12.31.02.5-.1.2-.14.31-.29.48-.14.17-.3.38-.43.51-.14.14-.29.3-.12.59.17.29.75 1.24 1.61 2.01 1.11.99 2.05 1.3 2.34 1.44.29.14.46.12.63-.07.17-.2.73-.85.92-1.14.2-.29.39-.24.66-.14.27.1 1.7.8 1.99.95.29.14.48.22.55.34.07.12.07.7-.17 1.38z"
        />
      </svg>
    </span>
    <span v-if="!floating" class="wa-text">{{ label || 'Chat Admin WA' }}</span>
  </a>
</template>

<style scoped>
.wa-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 8px 16px;
  border-radius: 9999px;
  background: #0d6e42;
  color: #ffffff;
  border: 1px solid #22c55e;
  font-size: 0.8125rem;
  font-weight: 600;
  line-height: 1.1;
  white-space: nowrap;
  touch-action: manipulation;
  box-shadow: var(--shadow-sm);
  transition: transform 0.16s var(--ease-out), background-color 0.16s var(--ease-out),
    color 0.16s var(--ease-out);
}

.wa-badge:hover {
  background: #095633;
}

.wa-badge:active {
  transform: scale(0.97);
}

.wa-icon {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #22c55e;
  color: #04291d;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.wa-floating {
  position: fixed;
  right: 20px;
  bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  z-index: 45;
  width: 52px;
  height: 52px;
  padding: 0;
  border-radius: 50%;
  justify-content: center;
  background: #22c55e;
  color: #04291d;
  border: 2px solid #ffffff;
  box-shadow: var(--shadow-md);
}

.wa-xmas-hat {
  position: absolute;
  top: -13px;
  right: -3px;
  width: 24px;
  height: auto;
  pointer-events: none;
  z-index: 2;
}

.wa-floating.wa-festive {
  overflow: visible;
  border-color: #e7cb8f;
  box-shadow: 0 8px 22px rgba(4, 41, 29, 0.24), 0 0 0 2px rgba(184, 141, 62, 0.28);
}

.wa-floating:hover {
  background: #16a34a;
  color: #ffffff;
}

.wa-floating .wa-icon {
  width: auto;
  height: auto;
  background: transparent;
  color: inherit;
}

@media (max-width: 640px) {
  .wa-floating {
    right: 16px;
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    width: 48px;
    height: 48px;
  }
}
</style>
