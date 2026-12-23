<script setup lang="ts">
import { computed, useId } from 'vue'

export type XmasPropName =
  | 'santa-peek'
  | 'santa-hat'
  | 'santa-wave'
  | 'tree'
  | 'snowman'
  | 'gift-red'
  | 'gift-gold'
  | 'gingerbread'
  | 'candy-cane'
  | 'stocking'
  | 'wreath'
  | 'bell'
  | 'star-ornament'
  | 'snowflake-ornament'
  | 'holly-corner'

defineProps<{
  name: XmasPropName
}>()

const uid = useId()
const id = (suffix: string) => `xp-${uid}-${suffix}`

const viewBoxMap: Record<XmasPropName, string> = {
  'santa-peek': '0 0 88 58',
  'santa-hat': '0 0 44 36',
  'santa-wave': '0 0 132 152',
  tree: '0 0 220 220',
  snowman: '0 0 112 132',
  'gift-red': '0 0 84 84',
  'gift-gold': '0 0 84 84',
  gingerbread: '0 0 92 112',
  'candy-cane': '0 0 76 92',
  stocking: '0 0 92 116',
  wreath: '0 0 100 100',
  bell: '0 0 96 96',
  'star-ornament': '0 0 84 116',
  'snowflake-ornament': '0 0 88 120',
  'holly-corner': '0 0 96 80',
}

const currentViewBox = computed(() => viewBoxMap)
</script>

<template>
  <!-- 1. PEEKING SANTA (Navbar CTA / Card Header) -->
  <svg
    v-if="name === 'santa-peek'"
    class="xmas-prop xmas-peeking-santa"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('sHatRed')" cx="35%" cy="25%" r="75%">
        <stop offset="0%" stop-color="#f24949" />
        <stop offset="60%" stop-color="#c91f26" />
        <stop offset="100%" stop-color="#8c1118" />
      </radialGradient>
      <radialGradient :id="id('sSkin')" cx="42%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#ffe0c9" />
        <stop offset="70%" stop-color="#f5bfa0" />
        <stop offset="100%" stop-color="#df9b7a" />
      </radialGradient>
      <radialGradient :id="id('sFur')" cx="40%" cy="30%" r="75%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="75%" stop-color="#edf2f0" />
        <stop offset="100%" stop-color="#cfdcd8" />
      </radialGradient>
    </defs>
    <path d="M22 24 C24 8 38 3 52 7 C61 9 67 16 70 24 L22 24 Z" :fill="`url(#${id('sHatRed')})`" />
    <path d="M52 7 C63 10 68 18 71 25 C65 21 59 19 55 21 Z" fill="#a8181f" />
    <circle cx="72" cy="24" r="5.5" :fill="`url(#${id('sFur')})`" />
    <ellipse cx="44" cy="36" rx="18" ry="15" :fill="`url(#${id('sSkin')})`" />
    <ellipse cx="32" cy="37" rx="3.2" ry="2" fill="#f29494" fill-opacity="0.55" />
    <ellipse cx="56" cy="37" rx="3.2" ry="2" fill="#f29494" fill-opacity="0.55" />
    <circle cx="38" cy="33" r="2.2" fill="#1e2925" />
    <circle cx="50" cy="33" r="2.2" fill="#1e2925" />
    <circle cx="38.8" cy="32.2" r="0.8" fill="#ffffff" />
    <circle cx="50.8" cy="32.2" r="0.8" fill="#ffffff" />
    <circle cx="44" cy="37.5" r="3" fill="#e06666" />
    <path d="M26 39 C26 52 35 56 44 56 C53 56 62 52 62 39 C58 43 52 43 44 41 C36 43 30 43 26 39 Z" :fill="`url(#${id('sFur')})`" />
    <path d="M31 40 C35 44 41 43 44 40 C47 43 53 44 57 40" stroke="#d5e1dd" stroke-width="1.5" stroke-linecap="round" />
    <rect x="21" y="21" width="44" height="9" rx="4.5" :fill="`url(#${id('sFur')})`" />
    <ellipse cx="22" cy="50" rx="6" ry="4.5" :fill="`url(#${id('sSkin')})`" />
    <ellipse cx="66" cy="50" rx="6" ry="4.5" :fill="`url(#${id('sSkin')})`" />
  </svg>

  <!-- 2. MINI SANTA HAT (Section Eyebrow & Badges) -->
  <svg
    v-else-if="name === 'santa-hat'"
    class="xmas-prop xmas-santa-hat"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('miniHatRed')" cx="35%" cy="25%" r="75%">
        <stop offset="0%" stop-color="#f24949" />
        <stop offset="65%" stop-color="#c41c24" />
        <stop offset="100%" stop-color="#871016" />
      </radialGradient>
      <radialGradient :id="id('miniHatFur')" cx="40%" cy="25%" r="75%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="100%" stop-color="#d5e2dd" />
      </radialGradient>
    </defs>
    <path
      d="M7 24 C8 10 20 4 31 8 C37 10 39 15 39 20 C34 18 30 16 28 19 L27 24 Z"
      :fill="`url(#${id('miniHatRed')})`"
    />
    <circle cx="38" cy="21" r="4.5" :fill="`url(#${id('miniHatFur')})`" />
    <rect x="4" y="21" width="26" height="8" rx="4" transform="rotate(-10 4 21)" :fill="`url(#${id('miniHatFur')})`" />
  </svg>

  <!-- 3. WAVING SANTA 3D (Hero Snow Bank / Banners) -->
  <svg
    v-else-if="name === 'santa-wave'"
    class="xmas-prop xmas-santa-wave-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('swRed')" cx="35%" cy="28%" r="75%">
        <stop offset="0%" stop-color="#f24949" />
        <stop offset="60%" stop-color="#c91f26" />
        <stop offset="100%" stop-color="#871016" />
      </radialGradient>
      <radialGradient :id="id('swSkin')" cx="42%" cy="35%" r="68%">
        <stop offset="0%" stop-color="#ffe2cc" />
        <stop offset="72%" stop-color="#f4bca0" />
        <stop offset="100%" stop-color="#dd9978" />
      </radialGradient>
      <radialGradient :id="id('swWhite')" cx="38%" cy="28%" r="75%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="74%" stop-color="#eef3f1" />
        <stop offset="100%" stop-color="#cad8d3" />
      </radialGradient>
      <linearGradient :id="id('swGold')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fef08a" />
        <stop offset="60%" stop-color="#eab308" />
        <stop offset="100%" stop-color="#a16207" />
      </linearGradient>
    </defs>
    <ellipse cx="66" cy="142" rx="36" ry="7" fill="#0d3524" fill-opacity="0.22" />
    <rect x="44" y="122" width="16" height="19" rx="7" fill="#18221e" />
    <rect x="72" y="122" width="16" height="19" rx="7" fill="#18221e" />
    <ellipse cx="50" cy="139" rx="11" ry="5" fill="#0f1714" />
    <ellipse cx="82" cy="139" rx="11" ry="5" fill="#0f1714" />
    <!-- Waving arm -->
    <path d="M35 84 C20 75 15 62 19 48" stroke="#c91f26" stroke-width="15" stroke-linecap="round" />
    <circle cx="19" cy="45" r="7.5" :fill="`url(#${id('swWhite')})`" />
    <!-- Right arm -->
    <path d="M97 86 C108 94 113 106 108 116" stroke="#b31b22" stroke-width="15" stroke-linecap="round" />
    <circle cx="107" cy="116" r="7.5" :fill="`url(#${id('swWhite')})`" />
    <!-- Coat torso -->
    <rect x="33" y="72" width="66" height="54" rx="28" :fill="`url(#${id('swRed')})`" />
    <!-- Vertical coat trim & belt -->
    <rect x="61" y="74" width="10" height="48" rx="4" :fill="`url(#${id('swWhite')})`" />
    <rect x="33" y="99" width="66" height="10" rx="2" fill="#1c2622" />
    <rect x="57" y="96" width="18" height="16" rx="4" :fill="`url(#${id('swGold')})`" />
    <rect x="61" y="100" width="10" height="8" rx="2" fill="#1c2622" />
    <rect x="31" y="119" width="70" height="10" rx="5" :fill="`url(#${id('swWhite')})`" />
    <!-- Head & Beard -->
    <circle cx="66" cy="48" r="21" :fill="`url(#${id('swSkin')})`" />
    <circle cx="58" cy="45" r="2.4" fill="#1e2925" />
    <circle cx="74" cy="45" r="2.4" fill="#1e2925" />
    <circle cx="58.9" cy="44" r="0.8" fill="#ffffff" />
    <circle cx="74.9" cy="44" r="0.8" fill="#ffffff" />
    <ellipse cx="52" cy="50" rx="3.8" ry="2.2" fill="#f39c9c" fill-opacity="0.6" />
    <ellipse cx="80" cy="50" rx="3.8" ry="2.2" fill="#f39c9c" fill-opacity="0.6" />
    <path d="M43 51 C43 72 54 78 66 78 C78 78 89 72 89 51 C82 56 74 56 66 53 C58 56 50 56 43 51 Z" :fill="`url(#${id('swWhite')})`" />
    <circle cx="66" cy="50" r="3.6" fill="#e06666" />
    <!-- Santa Hat -->
    <path d="M43 37 C46 16 62 11 78 16 C88 20 94 27 97 36 L43 37 Z" :fill="`url(#${id('swRed')})`" />
    <circle cx="98" cy="36" r="6" :fill="`url(#${id('swWhite')})`" />
    <rect x="41" y="32" width="50" height="10" rx="5" :fill="`url(#${id('swWhite')})`" />
  </svg>

  <!-- 4. CHRISTMAS TREE 3D (Hero Bank / Gallery / Footer) -->
  <svg
    v-else-if="name === 'tree'"
    class="xmas-prop xmas-tree-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('treeGlow')" cx="50%" cy="48%" r="48%">
        <stop offset="0%" stop-color="#d8f08a" stop-opacity="0.24" />
        <stop offset="55%" stop-color="#22a569" stop-opacity="0.08" />
        <stop offset="100%" stop-color="#0a5837" stop-opacity="0" />
      </radialGradient>
      <linearGradient :id="id('tierGreen')" x1="0.2" y1="0" x2="0.85" y2="1">
        <stop offset="0%" stop-color="#48b878" />
        <stop offset="52%" stop-color="#198350" />
        <stop offset="100%" stop-color="#0d5232" />
      </linearGradient>
      <linearGradient :id="id('tierCream')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fff4cc" />
        <stop offset="55%" stop-color="#f2d28b" />
        <stop offset="100%" stop-color="#cfa04d" />
      </linearGradient>
      <radialGradient :id="id('baubleRed')" cx="32%" cy="28%" r="70%">
        <stop offset="0%" stop-color="#ff8a8a" />
        <stop offset="48%" stop-color="#dc2626" />
        <stop offset="100%" stop-color="#7f1d1d" />
      </radialGradient>
      <radialGradient :id="id('baubleGold')" cx="32%" cy="28%" r="70%">
        <stop offset="0%" stop-color="#fff7c2" />
        <stop offset="50%" stop-color="#eab308" />
        <stop offset="100%" stop-color="#854d0e" />
      </radialGradient>
    </defs>
    <circle cx="110" cy="112" r="96" :fill="`url(#${id('treeGlow')})`" />
    <ellipse cx="110" cy="196" rx="64" ry="11" fill="#04291d" fill-opacity="0.25" />
    <!-- Trunk & gifts -->
    <rect x="98" y="166" width="24" height="28" rx="4" fill="#7c4f2b" />
    <rect x="46" y="170" width="26" height="22" rx="4" fill="#c91f26" />
    <rect x="57" y="170" width="5" height="22" fill="#f3c44d" />
    <rect x="46" y="178" width="26" height="4" fill="#f3c44d" />
    <rect x="148" y="172" width="24" height="20" rx="4" fill="#eab308" />
    <rect x="157" y="172" width="5" height="20" fill="#c91f26" />
    <!-- Lower tier -->
    <path d="M110 92 L176 172 C152 178 130 180 110 180 C90 180 68 178 44 172 Z" :fill="`url(#${id('tierGreen')})`" />
    <!-- Mid tier -->
    <path d="M110 62 L160 128 C142 134 126 135 110 135 C94 135 78 134 60 128 Z" :fill="`url(#${id('tierGreen')})`" />
    <!-- Top tier -->
    <path d="M110 34 L144 88 C132 92 121 93 110 93 C99 93 88 92 76 88 Z" :fill="`url(#${id('tierGreen')})`" />
    <!-- Gold garlands -->
    <path d="M84 84 Q110 96 136 82" :stroke="`url(#${id('tierCream')})`" stroke-width="3.5" stroke-linecap="round" fill="none" />
    <path d="M68 122 Q110 138 152 120" :stroke="`url(#${id('tierCream')})`" stroke-width="4" stroke-linecap="round" fill="none" />
    <path d="M52 162 Q110 180 168 160" :stroke="`url(#${id('tierCream')})`" stroke-width="4.5" stroke-linecap="round" fill="none" />
    <!-- Star topper -->
    <path d="M110 14 L115 24 L126 25.5 L118 33 L120 44 L110 38.5 L100 44 L102 33 L94 25.5 L105 24 Z" :fill="`url(#${id('tierCream')})`" />
    <!-- Baubles -->
    <circle cx="98" cy="72" r="5.5" :fill="`url(#${id('baubleRed')})`" />
    <circle cx="123" cy="76" r="5" :fill="`url(#${id('baubleGold')})`" />
    <circle cx="88" cy="112" r="6" :fill="`url(#${id('baubleGold')})`" />
    <circle cx="114" cy="108" r="6" :fill="`url(#${id('baubleRed')})`" />
    <circle cx="137" cy="114" r="5.5" :fill="`url(#${id('baubleGold')})`" />
    <circle cx="76" cy="150" r="6.5" :fill="`url(#${id('baubleRed')})`" />
    <circle cx="105" cy="146" r="6.5" :fill="`url(#${id('baubleGold')})`" />
    <circle cx="132" cy="152" r="6.5" :fill="`url(#${id('baubleRed')})`" />
    <circle cx="152" cy="148" r="5.5" :fill="`url(#${id('baubleGold')})`" />
  </svg>

  <!-- 5. SNOWMAN 3D -->
  <svg
    v-else-if="name === 'snowman'"
    class="xmas-prop xmas-snowman-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('snowBall')" cx="35%" cy="30%" r="72%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="70%" stop-color="#edf4f2" />
        <stop offset="100%" stop-color="#c3d6d0" />
      </radialGradient>
      <radialGradient :id="id('beanieRed')" cx="35%" cy="25%" r="75%">
        <stop offset="0%" stop-color="#f24949" />
        <stop offset="65%" stop-color="#c41c24" />
        <stop offset="100%" stop-color="#871016" />
      </radialGradient>
      <linearGradient :id="id('scarfGold')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#facc15" />
        <stop offset="100%" stop-color="#d97706" />
      </linearGradient>
    </defs>
    <ellipse cx="56" cy="122" rx="30" ry="6" fill="#0d3524" fill-opacity="0.22" />
    <path d="M27 84 L12 72 M17 76 L15 68" stroke="#7c4f2b" stroke-width="3.2" stroke-linecap="round" />
    <path d="M85 84 L100 72 M95 76 L97 68" stroke="#7c4f2b" stroke-width="3.2" stroke-linecap="round" />
    <circle cx="56" cy="96" r="28" :fill="`url(#${id('snowBall')})`" />
    <circle cx="56" cy="90" r="2.8" fill="#1e2925" />
    <circle cx="56" cy="100" r="2.8" fill="#1e2925" />
    <circle cx="56" cy="110" r="2.8" fill="#1e2925" />
    <circle cx="56" cy="54" r="20" :fill="`url(#${id('snowBall')})`" />
    <!-- Scarf -->
    <rect x="37" y="68" width="38" height="9" rx="4.5" :fill="`url(#${id('scarfGold')})`" />
    <rect x="61" y="74" width="9" height="17" rx="4" transform="rotate(8 61 74)" :fill="`url(#${id('scarfGold')})`" />
    <!-- Eyes & Carrot nose -->
    <circle cx="49" cy="51" r="2.3" fill="#1e2925" />
    <circle cx="63" cy="51" r="2.3" fill="#1e2925" />
    <ellipse cx="45" cy="56" rx="3" ry="1.8" fill="#f29494" fill-opacity="0.55" />
    <ellipse cx="67" cy="56" rx="3" ry="1.8" fill="#f29494" fill-opacity="0.55" />
    <path d="M56 54 L68 57 L56 60 Z" fill="#f97316" />
    <path d="M49 62 Q56 67 63 62" stroke="#1e2925" stroke-width="2" stroke-linecap="round" fill="none" />
    <!-- Beanie -->
    <path d="M38 41 C40 24 72 24 74 41 Z" :fill="`url(#${id('beanieRed')})`" />
    <circle cx="56" cy="23" r="5" fill="#ffffff" />
    <rect x="36" y="38" width="40" height="7.5" rx="3.7" fill="#ffffff" />
  </svg>

  <!-- 6. RED GIFT BOX 3D -->
  <svg
    v-else-if="name === 'gift-red'"
    class="xmas-prop xmas-floating-gift xmas-floating-gift--left"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('gLeftBox')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f04848" />
        <stop offset="65%" stop-color="#c41c24" />
        <stop offset="100%" stop-color="#871016" />
      </linearGradient>
      <linearGradient :id="id('gLeftRib')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fef08a" />
        <stop offset="55%" stop-color="#eab308" />
        <stop offset="100%" stop-color="#a16207" />
      </linearGradient>
    </defs>
    <g transform="rotate(-11 42 42)">
      <rect x="14" y="28" width="56" height="44" rx="8" :fill="`url(#${id('gLeftBox')})`" />
      <rect x="10" y="20" width="64" height="15" rx="6" fill="#f86060" />
      <rect x="14" y="34" width="56" height="3.5" fill="#700d13" fill-opacity="0.28" />
      <rect x="36" y="20" width="12" height="52" :fill="`url(#${id('gLeftRib')})`" />
      <ellipse cx="32" cy="14" rx="11" ry="6" transform="rotate(-22 32 14)" :fill="`url(#${id('gLeftRib')})`" />
      <ellipse cx="52" cy="14" rx="11" ry="6" transform="rotate(22 52 14)" :fill="`url(#${id('gLeftRib')})`" />
      <circle cx="42" cy="17" r="5" fill="#fde047" />
    </g>
  </svg>

  <!-- 7. GOLD GIFT BOX 3D -->
  <svg
    v-else-if="name === 'gift-gold'"
    class="xmas-prop xmas-floating-gift xmas-floating-gift--right"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('gRightBox')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fde68a" />
        <stop offset="55%" stop-color="#e3a83b" />
        <stop offset="100%" stop-color="#9e6215" />
      </linearGradient>
      <linearGradient :id="id('gRightRib')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f87171" />
        <stop offset="60%" stop-color="#dc2626" />
        <stop offset="100%" stop-color="#991b1b" />
      </linearGradient>
    </defs>
    <g transform="rotate(12 42 42)">
      <rect x="14" y="28" width="56" height="44" rx="8" :fill="`url(#${id('gRightBox')})`" />
      <rect x="10" y="20" width="64" height="15" rx="6" fill="#fef08a" />
      <rect x="14" y="34" width="56" height="3.5" fill="#78350f" fill-opacity="0.22" />
      <rect x="36" y="20" width="12" height="52" :fill="`url(#${id('gRightRib')})`" />
      <ellipse cx="32" cy="14" rx="11" ry="6" transform="rotate(-22 32 14)" :fill="`url(#${id('gRightRib')})`" />
      <ellipse cx="52" cy="14" rx="11" ry="6" transform="rotate(22 52 14)" :fill="`url(#${id('gRightRib')})`" />
      <circle cx="42" cy="17" r="5" fill="#ef4444" />
    </g>
  </svg>

  <!-- 8. GINGERBREAD 3D -->
  <svg
    v-else-if="name === 'gingerbread'"
    class="xmas-prop xmas-gingerbread-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('gbCookie')" cx="38%" cy="30%" r="72%">
        <stop offset="0%" stop-color="#e3a05b" />
        <stop offset="58%" stop-color="#b86b2d" />
        <stop offset="100%" stop-color="#7c3f14" />
      </radialGradient>
      <radialGradient :id="id('gbRed')" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#ff6b6b" />
        <stop offset="100%" stop-color="#b91c1c" />
      </radialGradient>
      <radialGradient :id="id('gbGreen')" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#6ee7b7" />
        <stop offset="100%" stop-color="#047857" />
      </radialGradient>
    </defs>
    <path d="M38 18 C38 6 54 6 54 18" stroke="#dc2626" stroke-width="2.6" stroke-linecap="round" fill="none" />
    <circle cx="46" cy="18" r="2.6" fill="#eab308" />
    <rect x="11" y="51" width="70" height="16" rx="8" :fill="`url(#${id('gbCookie')})`" />
    <rect x="27" y="48" width="38" height="40" rx="14" :fill="`url(#${id('gbCookie')})`" />
    <rect x="27" y="76" width="16" height="28" rx="8" :fill="`url(#${id('gbCookie')})`" />
    <rect x="49" y="76" width="16" height="28" rx="8" :fill="`url(#${id('gbCookie')})`" />
    <circle cx="46" cy="34" r="18" :fill="`url(#${id('gbCookie')})`" />
    <circle cx="40" cy="31" r="2.3" fill="#ffffff" />
    <circle cx="52" cy="31" r="2.3" fill="#ffffff" />
    <circle cx="40" cy="31" r="1.1" fill="#1e2925" />
    <circle cx="52" cy="31" r="1.1" fill="#1e2925" />
    <path d="M39 39 Q46 44 53 39" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" fill="none" />
    <!-- Frosting cuffs -->
    <path d="M16 55 Q19 59 16 63" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" fill="none" />
    <path d="M76 55 Q73 59 76 63" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" fill="none" />
    <!-- Gumdrop buttons -->
    <circle cx="46" cy="59" r="3.6" :fill="`url(#${id('gbRed')})`" />
    <circle cx="46" cy="69" r="3.6" :fill="`url(#${id('gbGreen')})`" />
  </svg>

  <!-- 9. CANDY CANE 3D -->
  <svg
    v-else-if="name === 'candy-cane'"
    class="xmas-prop xmas-candy-cane-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('caneWhite')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="100%" stop-color="#dce7e2" />
      </linearGradient>
    </defs>
    <g transform="rotate(14 38 46)">
      <path d="M26 30 C26 14 52 14 52 30 V78" :stroke="`url(#${id('caneWhite')})`" stroke-width="14" stroke-linecap="round" fill="none" />
      <path d="M26 30 C26 14 52 14 52 30 V78" stroke="#d42228" stroke-width="14" stroke-dasharray="9 11" stroke-linecap="butt" fill="none" />
      <path d="M23 28 C23 16 49 16 49 28 V76" stroke="#ffffff" stroke-opacity="0.4" stroke-width="3" stroke-linecap="round" fill="none" />
      <ellipse cx="43" cy="48" rx="9" ry="5" transform="rotate(-18 43 48)" fill="#15804d" />
      <ellipse cx="60" cy="48" rx="9" ry="5" transform="rotate(18 60 48)" fill="#15804d" />
      <circle cx="51.5" cy="48" r="4" fill="#eab308" />
    </g>
  </svg>

  <!-- 10. STOCKING 3D -->
  <svg
    v-else-if="name === 'stocking'"
    class="xmas-prop xmas-stocking-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('skRed')" x1="0.1" y1="0" x2="0.9" y2="1">
        <stop offset="0%" stop-color="#f24949" />
        <stop offset="55%" stop-color="#c91f26" />
        <stop offset="100%" stop-color="#7f1016" />
      </linearGradient>
      <radialGradient :id="id('skFur')" cx="40%" cy="30%" r="75%">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="72%" stop-color="#eef3f1" />
        <stop offset="100%" stop-color="#c8d6d1" />
      </radialGradient>
      <linearGradient :id="id('skGold')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fef08a" />
        <stop offset="60%" stop-color="#eab308" />
        <stop offset="100%" stop-color="#a16207" />
      </linearGradient>
    </defs>
    <path d="M56 18 C64 6 76 12 66 24" stroke="#eab308" stroke-width="3.2" stroke-linecap="round" fill="none" />
    <g transform="rotate(-7 46 62)">
      <path d="M30 34 H64 V74 C64 84 58 92 48 97 L31 104 C20 109 11 102 12 91 C13 82 21 77 30 74 Z" :fill="`url(#${id('skRed')})`" />
      <path d="M12 91 C13 82 20 79 25 81 C28 87 28 96 24 103 C17 104 12 98 12 91 Z" :fill="`url(#${id('skGold')})`" opacity="0.9" />
      <rect x="26" y="24" width="42" height="16" rx="7" :fill="`url(#${id('skFur')})`" />
      <circle cx="48" cy="54" r="3.5" :fill="`url(#${id('skGold')})`" />
    </g>
  </svg>

  <!-- 11. CHRISTMAS WREATH 3D -->
  <svg
    v-else-if="name === 'wreath'"
    class="xmas-prop xmas-wreath-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <radialGradient :id="id('wrGreen')" cx="38%" cy="30%" r="72%">
        <stop offset="0%" stop-color="#34d399" />
        <stop offset="55%" stop-color="#0d7a4e" />
        <stop offset="100%" stop-color="#064e3b" />
      </radialGradient>
      <linearGradient :id="id('wrBow')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f87171" />
        <stop offset="60%" stop-color="#c91f26" />
        <stop offset="100%" stop-color="#7f1d1d" />
      </linearGradient>
    </defs>
    <circle cx="50" cy="52" r="30" :stroke="`url(#${id('wrGreen')})`" stroke-width="18" />
    <circle cx="50" cy="52" r="30" stroke="#f3c44d" stroke-width="2" stroke-dasharray="6 10" stroke-linecap="round" />
    <!-- Berries & Ornaments -->
    <circle cx="24" cy="45" r="4" fill="#ef4444" />
    <circle cx="76" cy="45" r="4" fill="#ef4444" />
    <circle cx="32" cy="74" r="4" fill="#facc15" />
    <circle cx="68" cy="74" r="4" fill="#facc15" />
    <circle cx="50" cy="82" r="4" fill="#ef4444" />
    <!-- Top Red Bow -->
    <ellipse cx="39" cy="22" rx="11" ry="6" transform="rotate(-20 39 22)" :fill="`url(#${id('wrBow')})`" />
    <ellipse cx="61" cy="22" rx="11" ry="6" transform="rotate(20 61 22)" :fill="`url(#${id('wrBow')})`" />
    <path d="M44 24 L37 38 L44 36 Z" fill="#991b1b" />
    <path d="M56 24 L63 38 L56 36 Z" fill="#991b1b" />
    <circle cx="50" cy="23" r="5" fill="#dc2626" />
  </svg>

  <!-- 12. GOLDEN CHRISTMAS BELLS 3D -->
  <svg
    v-else-if="name === 'bell'"
    class="xmas-prop xmas-bell-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('bellGold')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fff8cc" />
        <stop offset="45%" stop-color="#f3c44d" />
        <stop offset="100%" stop-color="#a16207" />
      </linearGradient>
    </defs>
    <g transform="rotate(-16 36 52)">
      <path d="M22 66 C24 44 26 32 36 32 C46 32 48 44 50 66 H22 Z" :fill="`url(#${id('bellGold')})`" />
      <rect x="19" y="64" width="34" height="6" rx="3" fill="#eab308" />
      <circle cx="36" cy="73" r="4" fill="#92400e" />
    </g>
    <g transform="rotate(16 60 52)">
      <path d="M46 66 C48 44 50 32 60 32 C70 32 72 44 74 66 H46 Z" :fill="`url(#${id('bellGold')})`" />
      <rect x="43" y="64" width="34" height="6" rx="3" fill="#eab308" />
      <circle cx="60" cy="73" r="4" fill="#92400e" />
    </g>
    <!-- Holly + Ribbon -->
    <ellipse cx="36" cy="27" rx="9" ry="4.5" transform="rotate(-24 36 27)" fill="#15804d" />
    <ellipse cx="60" cy="27" rx="9" ry="4.5" transform="rotate(24 60 27)" fill="#15804d" />
    <circle cx="48" cy="27" r="5" fill="#dc2626" />
    <circle cx="44" cy="32" r="3" fill="#ef4444" />
    <circle cx="52" cy="32" r="3" fill="#ef4444" />
  </svg>

  <!-- 13. HANGING 3D STAR ORNAMENT -->
  <svg
    v-else-if="name === 'star-ornament'"
    class="xmas-prop xmas-star-ornament-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('stLight')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fffbe6" />
        <stop offset="55%" stop-color="#fde047" />
        <stop offset="100%" stop-color="#eab308" />
      </linearGradient>
      <linearGradient :id="id('stDark')" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#d97706" />
        <stop offset="100%" stop-color="#92400e" />
      </linearGradient>
      <radialGradient :id="id('stGlow')" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#fde047" stop-opacity="0.45" />
        <stop offset="100%" stop-color="#fde047" stop-opacity="0" />
      </radialGradient>
    </defs>
    <line x1="42" y1="0" x2="42" y2="28" stroke="#d4af5a" stroke-width="1.8" />
    <circle cx="42" cy="30" r="3.6" stroke="#eab308" stroke-width="1.8" fill="none" />
    <circle cx="42" cy="72" r="36" :fill="`url(#${id('stGlow')})`" />
    <path d="M42 36 L49.5 55 L70 56.5 L54 69 L59.5 89 L42 77.5 L24.5 89 L30 69 L14 56.5 L34.5 55 Z" :fill="`url(#${id('stLight')})`" />
    <path d="M42 36 L42 64 L54 69 L70 56.5 L49.5 55 Z" :fill="`url(#${id('stDark')})`" fill-opacity="0.32" />
  </svg>

  <!-- 14. HANGING 3D SNOWFLAKE ORNAMENT -->
  <svg
    v-else-if="name === 'snowflake-ornament'"
    class="xmas-prop xmas-snowflake-ornament-3d"
    :viewBox="currentViewBox[name]"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="id('sfIce')" gradientUnits="userSpaceOnUse" x1="-32" y1="-32" x2="32" y2="32">
        <stop offset="0%" stop-color="#ffffff" />
        <stop offset="48%" stop-color="#7dd3fc" />
        <stop offset="100%" stop-color="#0284c7" />
      </linearGradient>
      <radialGradient :id="id('sfGlow')" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#7dd3fc" stop-opacity="0.38" />
        <stop offset="100%" stop-color="#7dd3fc" stop-opacity="0" />
      </radialGradient>
    </defs>
    <line x1="44" y1="0" x2="44" y2="32" stroke="#d4af5a" stroke-width="1.6" />
    <circle cx="44" cy="35" r="3.4" stroke="#eab308" stroke-width="1.7" fill="none" />
    <circle cx="44" cy="74" r="36" :fill="`url(#${id('sfGlow')})`" />
    <g transform="translate(44 74)" :stroke="`url(#${id('sfIce')})`" stroke-width="3.6" stroke-linecap="round">
      <line x1="0" y1="-28" x2="0" y2="28" />
      <line x1="-24" y1="-14" x2="24" y2="14" />
      <line x1="-24" y1="14" x2="24" y2="-14" />
      <path d="M-6 -20 L0 -14 L6 -20" fill="none" />
      <path d="M-6 20 L0 14 L6 20" fill="none" />
      <circle cx="0" cy="0" r="4" fill="#ffffff" stroke="none" />
    </g>
  </svg>

  <!-- 15. HOLLY & PINE CORNER -->
  <svg
    v-else
    class="xmas-prop xmas-pine-corner"
    :viewBox="currentViewBox['holly-corner']"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path d="M92 6 C72 10 54 16 32 10" stroke="#0d7a4e" stroke-width="3.2" stroke-linecap="round" />
    <path d="M88 8 C84 28 76 46 84 68" stroke="#065f46" stroke-width="3.2" stroke-linecap="round" />
    <ellipse cx="48" cy="14" rx="14" ry="5" transform="rotate(-14 48 14)" fill="#15804d" />
    <ellipse cx="66" cy="24" rx="14" ry="5" transform="rotate(26 66 24)" fill="#0d6e42" />
    <ellipse cx="82" cy="40" rx="13" ry="5" transform="rotate(64 82 40)" fill="#15804d" />
    <ellipse cx="26" cy="11" rx="11" ry="4" transform="rotate(8 26 11)" fill="#15804d" />
    <!-- Red berries & gold sparkles -->
    <circle cx="72" cy="14" r="4.8" fill="#dc2626" />
    <circle cx="64" cy="18" r="4.2" fill="#ef4444" />
    <circle cx="74" cy="23" r="4.2" fill="#b91c1c" />
    <circle cx="54" cy="11" r="2.2" fill="#facc15" />
    <circle cx="84" cy="30" r="2.2" fill="#facc15" />
  </svg>
</template>

<style scoped>
.xmas-prop {
  display: block;
  pointer-events: none;
  user-select: none;
  flex-shrink: 0;
}

.xmas-peeking-santa {
  filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.25));
}

.xmas-santa-hat {
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.22));
}

.xmas-santa-wave-3d {
  filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.25));
}

.xmas-tree-3d {
  filter: drop-shadow(0 10px 18px rgba(0, 0, 0, 0.26));
}

.xmas-snowman-3d {
  filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.22));
}

.xmas-floating-gift {
  filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.22));
}

.xmas-wreath-3d,
.xmas-bell-3d,
.xmas-candy-cane-3d,
.xmas-stocking-3d,
.xmas-gingerbread-3d {
  filter: drop-shadow(0 5px 10px rgba(17, 25, 23, 0.16));
}

.xmas-pine-corner {
  filter: drop-shadow(0 3px 6px rgba(4, 41, 29, 0.15));
}
</style>
