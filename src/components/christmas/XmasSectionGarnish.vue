<script setup lang="ts">
import { useId } from 'vue'
import XmasPropSvg from '@/components/christmas/XmasPropSvg.vue'

defineProps<{
  variant:
    | 'hero-chrome'
    | 'string-lights'
    | 'bauble-corners'
    | 'section-divider'
    | 'footer-chrome'
    | 'footer-props'
  snowSurfaceColor?: string
}>()

const uid = useId()
const id = (suffix: string) => `xg-${uid}-${suffix}`

const bulbs = [
  { x: 64, y: 18, type: 'Warm', cls: 'bulb-twinkle-a' },
  { x: 162, y: 31, type: 'Red', cls: 'bulb-twinkle-b' },
  { x: 266, y: 26, type: 'Green', cls: 'bulb-twinkle-c' },
  { x: 374, y: 16, type: 'Cream', cls: 'bulb-twinkle-a' },
  { x: 484, y: 30, type: 'Warm', cls: 'bulb-twinkle-b' },
  { x: 590, y: 25, type: 'Red', cls: 'bulb-twinkle-c' },
  { x: 698, y: 17, type: 'Green', cls: 'bulb-twinkle-a' },
  { x: 806, y: 31, type: 'Warm', cls: 'bulb-twinkle-b' },
  { x: 912, y: 25, type: 'Cream', cls: 'bulb-twinkle-c' },
  { x: 1018, y: 16, type: 'Red', cls: 'bulb-twinkle-a' },
  { x: 1126, y: 30, type: 'Green', cls: 'bulb-twinkle-b' },
  { x: 1236, y: 26, type: 'Warm', cls: 'bulb-twinkle-c' },
  { x: 1344, y: 17, type: 'Red', cls: 'bulb-twinkle-a' },
  { x: 1450, y: 31, type: 'Cream', cls: 'bulb-twinkle-b' },
  { x: 1546, y: 22, type: 'Green', cls: 'bulb-twinkle-c' },
] as const

const snowflakes = [
  { left: '6%', size: 4, dur: '9.5s', delay: '-2s', op: 0.42 },
  { left: '14%', size: 3, dur: '12s', delay: '-5s', op: 0.34 },
  { left: '23%', size: 5, dur: '10.5s', delay: '-1s', op: 0.4 },
  { left: '34%', size: 3, dur: '13s', delay: '-7s', op: 0.3 },
  { left: '46%', size: 4, dur: '11s', delay: '-3s', op: 0.36 },
  { left: '58%', size: 5, dur: '9.8s', delay: '-6s', op: 0.4 },
  { left: '69%', size: 3, dur: '12.5s', delay: '-4s', op: 0.32 },
  { left: '78%', size: 4, dur: '10.2s', delay: '-8s', op: 0.38 },
  { left: '88%', size: 5, dur: '11.4s', delay: '-2.5s', op: 0.42 },
  { left: '95%', size: 3, dur: '13.2s', delay: '-5.5s', op: 0.34 },
] as const
</script>

<template>
  <!-- 1. FULL HERO CHRISTMAS CHROME (Icicles + Twinkling String Lights + Soft Snow + Bottom Snow Bank Props) -->
  <template v-if="variant === 'hero-chrome'">
    <div class="xmas-top-icicles" aria-hidden="true">
      <svg class="icicle-svg" viewBox="0 0 280 42" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient :id="id('icL')" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff" />
            <stop offset="72%" stop-color="#eef4f2" />
            <stop offset="100%" stop-color="#d2e2dc" stop-opacity="0.9" />
          </linearGradient>
        </defs>
        <path
          d="M0 0 H272 C258 0 250 11 240 11 C231 11 226 4 218 4 C208 4 204 20 194 20 C185 20 181 7 170 7 C159 7 154 27 142 27 C131 27 126 10 114 10 C104 10 100 18 90 18 C80 18 75 6 62 6 C49 6 44 34 32 34 C21 34 17 12 8 12 C3 12 0 8 0 0 Z"
          :fill="`url(#${id('icL')})`"
        />
      </svg>
      <svg class="icicle-svg icicle-svg--right" viewBox="0 0 280 42" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient :id="id('icR')" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff" />
            <stop offset="72%" stop-color="#eef4f2" />
            <stop offset="100%" stop-color="#d2e2dc" stop-opacity="0.9" />
          </linearGradient>
        </defs>
        <path
          d="M280 0 H8 C22 0 30 11 40 11 C49 11 54 4 62 4 C72 4 76 20 86 20 C95 20 99 7 110 7 C121 7 126 27 138 27 C149 27 154 10 166 10 C176 10 180 18 190 18 C200 18 205 6 218 6 C231 6 236 34 248 34 C259 34 263 12 272 12 C277 12 280 8 280 0 Z"
          :fill="`url(#${id('icR')})`"
        />
      </svg>
    </div>

    <div class="xmas-string-lights" aria-hidden="true">
      <svg class="string-lights-svg" viewBox="0 0 1600 64" preserveAspectRatio="xMidYMin slice" fill="none">
        <defs>
          <radialGradient :id="id('bulbWarm')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#fffef0" />
            <stop offset="55%" stop-color="#fde047" />
            <stop offset="100%" stop-color="#d97706" />
          </radialGradient>
          <radialGradient :id="id('bulbRed')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#ffd4d4" />
            <stop offset="55%" stop-color="#ef4444" />
            <stop offset="100%" stop-color="#991b1b" />
          </radialGradient>
          <radialGradient :id="id('bulbGreen')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#d1fae5" />
            <stop offset="55%" stop-color="#34d399" />
            <stop offset="100%" stop-color="#047857" />
          </radialGradient>
          <radialGradient :id="id('bulbCream')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#ffffff" />
            <stop offset="60%" stop-color="#fef3c7" />
            <stop offset="100%" stop-color="#d4af5a" />
          </radialGradient>
        </defs>
        <path
          d="M-20 4 Q160 40 374 14 Q590 38 806 28 Q1018 14 1236 28 Q1440 40 1620 8"
          stroke="#194836"
          stroke-width="2.2"
          fill="none"
        />
        <g v-for="b in bulbs" :key="`h-${b.x}`" :class="b.cls">
          <rect :x="b.x - 3" :y="b.y - 3" width="6" height="5" rx="1.5" fill="#1b3a2d" />
          <ellipse :cx="b.x" :cy="b.y + 8" rx="5.2" ry="7.5" :fill="`url(#${id('bulb' + b.type)})`" />
        </g>
      </svg>
    </div>

    <div class="xmas-snowfall" aria-hidden="true">
      <span
        v-for="(sf, idx) in snowflakes"
        :key="`sf-${idx}`"
        class="xmas-flake"
        :style="{
          left: sf.left,
          width: `${sf.size}px`,
          height: `${sf.size}px`,
          animationDuration: sf.dur,
          animationDelay: sf.delay,
          opacity: sf.op,
        }"
      />
    </div>

    <div class="xmas-hero-snow-bank" aria-hidden="true">
      <div class="snow-bank-props">
        <div class="sb-group">
          <XmasPropSvg name="tree" class="sb-tree-lg" />
          <XmasPropSvg name="gift-red" class="sb-gift" />
          <XmasPropSvg name="tree" class="sb-tree-sm sb-hide-sm" />
        </div>
        <div class="sb-group sb-center sb-hide-sm">
          <XmasPropSvg name="gift-gold" class="sb-gift-sm" />
          <XmasPropSvg name="gingerbread" class="sb-mini-char" />
          <XmasPropSvg name="candy-cane" class="sb-mini-char" />
          <XmasPropSvg name="stocking" class="sb-mini-char" />
        </div>
        <div class="sb-group">
          <XmasPropSvg name="tree" class="sb-tree-sm sb-hide-sm" />
          <XmasPropSvg name="santa-wave" class="sb-santa" />
          <XmasPropSvg name="snowman" class="sb-snowman" />
        </div>
      </div>
      <svg class="snow-drift-svg" viewBox="0 0 1440 46" preserveAspectRatio="none" fill="none">
        <path
          d="M0 24 C120 8 240 28 380 18 C520 8 640 30 780 18 C920 6 1060 26 1210 16 C1310 9 1385 18 1440 14 V46 H0 Z"
          fill="#e6efec"
          fill-opacity="0.76"
        />
        <path
          d="M0 30 C160 14 310 34 490 22 C650 12 810 34 990 22 C1150 11 1300 28 1440 20 V46 H0 Z"
          :fill="snowSurfaceColor || '#f8f7f4'"
        />
      </svg>
    </div>
  </template>

  <!-- 2. STANDALONE STRING LIGHTS STRIP -->
  <div v-else-if="variant === 'string-lights'" class="xmas-string-lights" aria-hidden="true">
    <svg class="string-lights-svg" viewBox="0 0 1600 64" preserveAspectRatio="xMidYMin slice" fill="none">
      <defs>
        <radialGradient :id="id('sBulbWarm')" cx="45%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#fffef0" />
          <stop offset="55%" stop-color="#fde047" />
          <stop offset="100%" stop-color="#d97706" />
        </radialGradient>
        <radialGradient :id="id('sBulbRed')" cx="45%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#ffd4d4" />
          <stop offset="55%" stop-color="#ef4444" />
          <stop offset="100%" stop-color="#991b1b" />
        </radialGradient>
        <radialGradient :id="id('sBulbGreen')" cx="45%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#d1fae5" />
          <stop offset="55%" stop-color="#34d399" />
          <stop offset="100%" stop-color="#047857" />
        </radialGradient>
        <radialGradient :id="id('sBulbCream')" cx="45%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#ffffff" />
          <stop offset="60%" stop-color="#fef3c7" />
          <stop offset="100%" stop-color="#d4af5a" />
        </radialGradient>
      </defs>
      <path
        d="M-20 4 Q160 40 374 14 Q590 38 806 28 Q1018 14 1236 28 Q1440 40 1620 8"
        stroke="rgba(25, 72, 54, 0.45)"
        stroke-width="2"
        fill="none"
      />
      <g v-for="b in bulbs" :key="`s-${b.x}`" :class="b.cls">
        <rect :x="b.x - 3" :y="b.y - 3" width="6" height="5" rx="1.5" fill="#2c443b" />
        <ellipse :cx="b.x" :cy="b.y + 8" rx="4.8" ry="7" :fill="`url(#${id('sBulb' + b.type)})`" />
      </g>
    </svg>
  </div>

  <!-- 3. LEFT & RIGHT CORNER HANGING BAUBLES (for light sections) -->
  <div v-else-if="variant === 'bauble-corners'" class="xmas-bauble-corners" aria-hidden="true">
    <svg
      v-for="side in (['left', 'right'] as const)"
      :key="side"
      class="xmas-bauble-cluster"
      :class="`xmas-bauble-cluster--${side}`"
      viewBox="0 0 132 168"
      fill="none"
    >
      <defs>
        <radialGradient :id="id(`blRed-${side}`)" cx="32%" cy="28%" r="72%">
          <stop offset="0%" stop-color="#ff8585" />
          <stop offset="42%" stop-color="#dc2626" />
          <stop offset="100%" stop-color="#6b0d13" />
        </radialGradient>
        <radialGradient :id="id(`blGold-${side}`)" cx="32%" cy="28%" r="72%">
          <stop offset="0%" stop-color="#fff8cc" />
          <stop offset="45%" stop-color="#f3c44d" />
          <stop offset="100%" stop-color="#7c4b0b" />
        </radialGradient>
        <radialGradient :id="id(`blGreen-${side}`)" cx="32%" cy="28%" r="72%">
          <stop offset="0%" stop-color="#6ee7b7" />
          <stop offset="45%" stop-color="#10b981" />
          <stop offset="100%" stop-color="#04593e" />
        </radialGradient>
      </defs>
      <g :transform="side === 'right' ? 'translate(132, 0) scale(-1, 1)' : undefined">
        <!-- Pine bough -->
        <path d="M0 10 Q48 16 112 4" stroke="#0d5c43" stroke-width="4" stroke-linecap="round" />
        <ellipse cx="22" cy="14" rx="14" ry="5" fill="#15804d" />
        <ellipse cx="52" cy="12" rx="14" ry="5" fill="#0d6e42" />
        <ellipse cx="82" cy="10" rx="12" ry="4.5" fill="#15804d" />
        <!-- Hanging cords -->
        <line x1="26" y1="14" x2="26" y2="88" stroke="#c5a153" stroke-width="1.6" />
        <line x1="58" y1="13" x2="58" y2="58" stroke="#c5a153" stroke-width="1.6" />
        <line x1="88" y1="11" x2="88" y2="40" stroke="#c5a153" stroke-width="1.6" />
        <!-- Caps -->
        <rect x="21" y="85" width="10" height="5" rx="1.5" fill="#e7cb8f" />
        <rect x="53" y="55" width="10" height="5" rx="1.5" fill="#e7cb8f" />
        <rect x="84" y="37" width="8" height="4.5" rx="1.5" fill="#e7cb8f" />
        <!-- Bauble globes -->
        <circle cx="26" cy="108" r="18" :fill="`url(#${id(`blRed-${side}`)})`" />
        <circle cx="58" cy="76" r="15" :fill="`url(#${id(`blGold-${side}`)})`" />
        <circle cx="88" cy="54" r="12" :fill="`url(#${id(`blGreen-${side}`)})`" />
        <ellipse cx="20" cy="101" rx="4" ry="6" transform="rotate(-24 20 101)" fill="#ffffff" fill-opacity="0.32" />
        <ellipse cx="53" cy="70" rx="3.5" ry="5" transform="rotate(-24 53 70)" fill="#ffffff" fill-opacity="0.36" />
      </g>
    </svg>
  </div>

  <!-- 4. JTOWN SIGNATURE PINE + GOLD STAR DIVIDER EMBLEM -->
  <div v-else-if="variant === 'section-divider'" class="xmas-section-divider" aria-hidden="true">
    <span class="xmas-div-line" />
    <svg class="divider-emblem" viewBox="0 0 88 22" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M12 11 H34" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.4" stroke-linecap="round" />
      <path d="M22 6 L17 11 L22 16" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M28 7 L24 11 L28 15" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M76 11 H54" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.4" stroke-linecap="round" />
      <path d="M66 6 L71 11 L66 16" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M60 7 L64 11 L60 15" stroke="#0d5c43" stroke-opacity="0.65" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M44 2 L46.3 8.7 L53 11 L46.3 13.3 L44 20 L41.7 13.3 L35 11 L41.7 8.7 Z" fill="#b88d3e" />
    </svg>
    <span class="xmas-div-line" />
  </div>

  <!-- 5. DARK FOOTER TOP STRING LIGHTS CHROME -->
  <template v-else-if="variant === 'footer-chrome'">
    <div class="xmas-string-lights xmas-string-lights--footer" aria-hidden="true">
      <svg class="string-lights-svg" viewBox="0 0 1600 64" preserveAspectRatio="xMidYMin slice" fill="none">
        <defs>
          <radialGradient :id="id('fBulbWarm')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#fffef0" />
            <stop offset="55%" stop-color="#fde047" />
            <stop offset="100%" stop-color="#d97706" />
          </radialGradient>
          <radialGradient :id="id('fBulbRed')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#ffd4d4" />
            <stop offset="55%" stop-color="#ef4444" />
            <stop offset="100%" stop-color="#991b1b" />
          </radialGradient>
          <radialGradient :id="id('fBulbGreen')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#d1fae5" />
            <stop offset="55%" stop-color="#34d399" />
            <stop offset="100%" stop-color="#047857" />
          </radialGradient>
          <radialGradient :id="id('fBulbCream')" cx="45%" cy="35%" r="65%">
            <stop offset="0%" stop-color="#ffffff" />
            <stop offset="60%" stop-color="#fef3c7" />
            <stop offset="100%" stop-color="#d4af5a" />
          </radialGradient>
        </defs>
        <path
          d="M-20 4 Q160 40 374 14 Q590 38 806 28 Q1018 14 1236 28 Q1440 40 1620 8"
          stroke="#194836"
          stroke-width="2"
          fill="none"
        />
        <g v-for="b in bulbs" :key="`f-${b.x}`" :class="b.cls">
          <rect :x="b.x - 3" :y="b.y - 3" width="6" height="5" rx="1.5" fill="#1b3a2d" />
          <ellipse :cx="b.x" :cy="b.y + 8" rx="4.8" ry="7" :fill="`url(#${id('fBulb' + b.type)})`" />
        </g>
      </svg>
    </div>
  </template>

  <!-- 6. DARK FOOTER IN-FLOW PROPS SHELF (SITS ABOVE COPYRIGHT HAIRLINE) -->
  <div v-else-if="variant === 'footer-props'" class="xmas-footer-props" aria-hidden="true">
    <div class="xmas-footer-left">
      <XmasPropSvg name="tree" class="ft-tree" />
      <XmasPropSvg name="stocking" class="ft-stocking" />
      <XmasPropSvg name="gift-red" class="ft-gift" />
    </div>
    <div class="xmas-footer-right">
      <XmasPropSvg name="gingerbread" class="ft-ginger" />
      <XmasPropSvg name="snowman" class="ft-snow" />
    </div>
  </div>
</template>

<style scoped>
.xmas-top-icicles {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 3;
  display: flex;
  justify-content: space-between;
  pointer-events: none;
  overflow: hidden;
}

.icicle-svg {
  width: clamp(140px, 22vw, 280px);
  height: auto;
  display: block;
}

.xmas-string-lights {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 3;
  pointer-events: none;
  overflow: hidden;
  line-height: 0;
}

.string-lights-svg {
  width: 100%;
  height: clamp(38px, 4vw, 62px);
  display: block;
}

.bulb-twinkle-a {
  animation: xmas-twinkle 2.8s ease-in-out infinite;
}

.bulb-twinkle-b {
  animation: xmas-twinkle 3.4s ease-in-out -1.1s infinite;
}

.bulb-twinkle-c {
  animation: xmas-twinkle 3.1s ease-in-out -2.2s infinite;
}

@keyframes xmas-twinkle {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}

.xmas-snowfall {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  overflow: hidden;
}

.xmas-flake {
  position: absolute;
  top: -12px;
  border-radius: 50%;
  background: radial-gradient(circle, #ffffff 30%, rgba(255, 255, 255, 0) 100%);
  animation: xmas-fall linear infinite;
}

@keyframes xmas-fall {
  0% {
    transform: translate3d(0, -10px, 0);
  }
  50% {
    transform: translate3d(14px, 240px, 0);
  }
  100% {
    transform: translate3d(-10px, 520px, 0);
  }
}

.xmas-hero-snow-bank {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  pointer-events: none;
}

.snow-bank-props {
  position: relative;
  max-width: 1360px;
  margin: 0 auto -12px;
  padding: 0 24px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  transform: translateY(-2px);
}

.sb-group {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.sb-tree-lg {
  width: 72px;
  height: 72px;
}

.sb-tree-sm {
  width: 44px;
  height: 44px;
}

.sb-gift {
  width: 34px;
  height: 34px;
}

.sb-gift-sm,
.sb-mini-char {
  width: 30px;
  height: auto;
}

.sb-santa {
  width: 54px;
  height: auto;
}

.sb-snowman {
  width: 46px;
  height: auto;
}

.snow-drift-svg {
  display: block;
  width: 100%;
  height: 24px;
}

/* Light Section Corner Hanging Baubles */
.xmas-bauble-corners {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  pointer-events: none;
  overflow: hidden;
  height: 112px;
}

.xmas-bauble-cluster {
  position: absolute;
  top: -4px;
  width: clamp(54px, 6vw, 76px);
  height: auto;
  filter: drop-shadow(0 4px 8px rgba(17, 25, 23, 0.14));
}

.xmas-bauble-cluster--left {
  left: 0;
}

.xmas-bauble-cluster--right {
  right: 0;
}

/* Section Divider Emblem */
.xmas-section-divider {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-bottom: 12px;
  pointer-events: none;
}

.xmas-div-line {
  width: 72px;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(184, 141, 62, 0.55), transparent);
}

.divider-emblem {
  width: 82px;
  height: 20px;
  flex-shrink: 0;
}

/* Footer In-Flow Props Shelf (rests cleanly above bottom hairline divider) */
.xmas-footer-props {
  position: relative;
  width: 100%;
  padding: 6px 0 0;
  margin-bottom: -2px;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  pointer-events: none;
  z-index: 2;
}

.xmas-footer-left,
.xmas-footer-right {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.ft-tree {
  width: 56px;
  height: 56px;
}

.ft-stocking,
.ft-gift,
.ft-ginger {
  width: 28px;
  height: auto;
}

.ft-snow {
  width: 42px;
  height: auto;
}

@media (max-width: 1380px) {
  .xmas-footer-props {
    padding-right: 68px;
  }
}

@media (max-width: 820px) {
  .xmas-footer-props {
    padding-top: 10px;
    padding-right: 0;
  }

  .ft-tree {
    width: 44px;
    height: 44px;
  }

  .ft-stocking,
  .ft-gift,
  .ft-ginger {
    width: 24px;
  }

  .ft-snow {
    width: 34px;
  }
}

@media (max-width: 780px) {
  .sb-hide-sm {
    display: none;
  }

  .snow-bank-props {
    padding: 0 12px;
    transform: translateY(8px);
  }

  .sb-tree-lg {
    width: 56px;
    height: 56px;
  }

  .sb-santa {
    width: 44px;
  }

  .sb-snowman {
    width: 38px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bulb-twinkle-a,
  .bulb-twinkle-b,
  .bulb-twinkle-c,
  .xmas-flake {
    animation: none !important;
  }
}
</style>
