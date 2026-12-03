<script setup lang="ts">
import { computed, ref } from 'vue'
import { Clock, Droplets, Flag, MapPin, Navigation, ShieldCheck } from '@lucide/vue'
import { DEFAULT_EVENT_INFO, EVENT_ROUTES } from '@/data/defaultConfig'
import type { RaceCategoryId } from '@/types/funrun'

const selectedRouteId = ref<RaceCategoryId>('funrun')

const activeRoute = computed(
  () => EVENT_ROUTES.find((r) => r.categoryId === selectedRouteId.value) ?? EVENT_ROUTES[0]!,
)
</script>

<template>
  <section id="rute-lari" class="route-section track-surface">
    <div class="container route-container">
      <div class="route-header">
        <div>
          <span class="route-kicker">Peta Lintasan Resmi</span>
          <h2>Rute Lari {{ DEFAULT_EVENT_INFO.venue }}</h2>
          <p class="route-sub">
            Dirancang datar, aman, dan ramah pelari pada {{ DEFAULT_EVENT_INFO.eventDateLabel }}.
            Pilih kategori di bawah untuk melihat jalur dan titik pos resmi.
          </p>
        </div>

        <div class="route-tabs" role="tablist" aria-label="Pilih Rute Kategori">
          <button
            v-for="rt in EVENT_ROUTES"
            :key="rt.categoryId"
            type="button"
            role="tab"
            :aria-selected="selectedRouteId === rt.categoryId"
            class="route-tab"
            :class="{ active: selectedRouteId === rt.categoryId }"
            @click="selectedRouteId = rt.categoryId"
          >
            <span>{{ rt.categoryId === 'funrun' ? 'Umum' : 'Kids Dash' }}</span>
            <small>{{ rt.distanceLabel }}</small>
          </button>
        </div>
      </div>

      <div class="route-grid">
        <!-- STYLIZED VECTOR ROUTE MAP -->
        <div class="route-map-card">
          <div class="route-map-top">
            <span class="map-pill">
              <Navigation :size="14" />
              {{ activeRoute.title }}
            </span>
            <span class="map-venue-label">Start &amp; Finis &middot; JTOWN</span>
          </div>

          <svg
            v-if="selectedRouteId === 'funrun'"
            viewBox="0 0 640 360"
            class="route-svg"
            role="img"
            aria-label="Peta Rute Fun Run 5K di JTOWN Food and Entertainment Center"
          >
            <!-- City blocks backdrop -->
            <rect x="0" y="0" width="640" height="360" rx="18" fill="#053525" />
            <g stroke="rgba(167, 243, 208, 0.1)" stroke-width="1">
              <line x1="0" y1="90" x2="640" y2="90" />
              <line x1="0" y1="180" x2="640" y2="180" />
              <line x1="0" y1="270" x2="640" y2="270" />
              <line x1="160" y1="0" x2="160" y2="360" />
              <line x1="320" y1="0" x2="320" y2="360" />
              <line x1="480" y1="0" x2="480" y2="360" />
            </g>

            <!-- Park / Green Belt -->
            <rect x="370" y="75" width="165" height="120" rx="28" fill="#094a34" />
            <text x="452" y="140" text-anchor="middle" fill="#86efac" font-size="12" font-weight="700">
              TAMAN KOTA HIJAU
            </text>

            <!-- Road underlayer -->
            <path
              d="M 105 265 L 250 265 Q 290 265 290 220 L 290 120 Q 290 65 345 65 L 520 65 Q 565 65 565 110 L 565 215 Q 565 265 515 265 L 150 265"
              fill="none"
              stroke="#0a5b3f"
              stroke-width="24"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <!-- Animated race path -->
            <path
              d="M 105 265 L 250 265 Q 290 265 290 220 L 290 120 Q 290 65 345 65 L 520 65 Q 565 65 565 110 L 565 215 Q 565 265 515 265 L 150 265"
              fill="none"
              stroke="#4ade80"
              stroke-width="5"
              stroke-dasharray="12 8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <!-- Directional chevrons -->
            <polygon points="220,257 234,265 220,273" fill="#ffffff" />
            <polygon points="282,165 290,151 298,165" fill="#ffffff" />
            <polygon points="440,57 454,65 440,73" fill="#ffffff" />
            <polygon points="410,257 396,265 410,273" fill="#ffffff" />

            <!-- JTOWN Start/Finish Hub -->
            <rect x="44" y="226" width="128" height="78" rx="14" fill="#ffffff" />
            <text x="108" y="255" text-anchor="middle" fill="#04291d" font-size="11" font-weight="700">
              START / FINIS
            </text>
            <text x="108" y="274" text-anchor="middle" fill="#0d6e42" font-size="11" font-weight="700">
              JTOWN CENTER · 5K
            </text>

            <!-- Checkpoint KM 1.8 (Water Station 1) -->
            <circle cx="290" cy="115" r="14" fill="#0f766e" stroke="#ffffff" stroke-width="3" />
            <text x="290" y="119" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">
              WS1
            </text>
            <text x="225" y="105" text-anchor="end" fill="#dcfce7" font-size="11" font-weight="700">
              KM 1.8 · Hidrasi 1
            </text>

            <!-- Checkpoint KM 3.2 (Turn + WS2 + Medis) -->
            <circle cx="565" cy="160" r="15" fill="#15803d" stroke="#ffffff" stroke-width="3" />
            <text x="565" y="164" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700">
              WS2
            </text>
            <text x="540" y="205" text-anchor="end" fill="#dcfce7" font-size="11" font-weight="700">
              KM 3.2 · Hidrasi 2 &amp; Medis
            </text>
          </svg>

          <svg
            v-else
            viewBox="0 0 640 360"
            class="route-svg"
            role="img"
            aria-label="Peta Rute Kids Dash 1K di JTOWN Food and Entertainment Center"
          >
            <rect x="0" y="0" width="640" height="360" rx="18" fill="#053525" />
            <g stroke="rgba(167, 243, 208, 0.1)" stroke-width="1">
              <line x1="0" y1="90" x2="640" y2="90" />
              <line x1="0" y1="180" x2="640" y2="180" />
              <line x1="0" y1="270" x2="640" y2="270" />
              <line x1="160" y1="0" x2="160" y2="360" />
              <line x1="320" y1="0" x2="320" y2="360" />
              <line x1="480" y1="0" x2="480" y2="360" />
            </g>

            <!-- Safe JTOWN Inner Zone -->
            <rect
              x="160"
              y="72"
              width="380"
              height="220"
              rx="34"
              fill="#084833"
              stroke="rgba(134, 239, 172, 0.35)"
              stroke-dasharray="6 6"
            />
            <text x="350" y="185" text-anchor="middle" fill="#bbf7d0" font-size="13" font-weight="700">
              ZONA BEBAS KENDARAAN · LOOP 1K JTOWN
            </text>

            <path
              d="M 140 245 L 480 245 Q 520 245 520 205 L 520 135 Q 520 95 480 95 L 220 95 Q 180 95 180 135 L 180 230"
              fill="none"
              stroke="#0d6e42"
              stroke-width="24"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <path
              d="M 140 245 L 480 245 Q 520 245 520 205 L 520 135 Q 520 95 480 95 L 220 95 Q 180 95 180 135 L 180 230"
              fill="none"
              stroke="#4ade80"
              stroke-width="5"
              stroke-dasharray="10 8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />

            <!-- Arrows -->
            <polygon points="335,237 349,245 335,253" fill="#ffffff" />
            <polygon points="345,87 331,95 345,103" fill="#ffffff" />

            <!-- JTOWN Start/Finish Hub -->
            <rect x="64" y="205" width="136" height="78" rx="14" fill="#ffffff" />
            <text x="132" y="234" text-anchor="middle" fill="#04291d" font-size="11" font-weight="700">
              START / FINIS
            </text>
            <text x="132" y="253" text-anchor="middle" fill="#0d6e42" font-size="11" font-weight="700">
              PLAZA JTOWN · 1K
            </text>

            <!-- 300m Marker -->
            <circle cx="520" cy="170" r="14" fill="#0f766e" stroke="#ffffff" stroke-width="3" />
            <text x="520" y="174" text-anchor="middle" fill="#ffffff" font-size="9" font-weight="700">
              0.3K
            </text>
            <text x="498" y="160" text-anchor="end" fill="#dcfce7" font-size="11" font-weight="700">
              KM 0.3 · Marshal &amp; P3K Anak
            </text>

            <!-- 700m Marker -->
            <circle cx="240" cy="95" r="14" fill="#15803d" stroke="#ffffff" stroke-width="3" />
            <text x="240" y="99" text-anchor="middle" fill="#ffffff" font-size="9" font-weight="700">
              0.7K
            </text>
            <text x="266" y="78" text-anchor="start" fill="#dcfce7" font-size="11" font-weight="700">
              KM 0.7 · Hidrasi &amp; Cheer Zone
            </text>
          </svg>

          <div class="route-metrics">
            <div class="rm-item">
              <Flag :size="15" />
              <div>
                <small>Flag Off</small>
                <strong>{{ activeRoute.flagOffTime }}</strong>
              </div>
            </div>
            <div class="rm-item">
              <Clock :size="15" />
              <div>
                <small>Estimasi Lari</small>
                <strong>{{ activeRoute.durationEstimate }}</strong>
              </div>
            </div>
            <div class="rm-item">
              <Droplets :size="15" />
              <div>
                <small>Hidrasi</small>
                <strong>{{ activeRoute.hydrationCount }}</strong>
              </div>
            </div>
            <div class="rm-item">
              <ShieldCheck :size="15" />
              <div>
                <small>Karakter Jalur</small>
                <strong>{{ activeRoute.elevationLabel }}</strong>
              </div>
            </div>
          </div>
        </div>

        <!-- CHECKPOINT TIMELINE -->
        <div class="route-checkpoints card">
          <div class="rc-head">
            <MapPin :size="18" class="rc-icon" />
            <div>
              <h3>Pos Rute &amp; Fasilitas Lintasan</h3>
              <p>{{ activeRoute.summary }}</p>
            </div>
          </div>

          <div class="cp-list">
            <div v-for="cp in activeRoute.checkpoints" :key="cp.order" class="cp-item">
              <span class="cp-badge mono">{{ cp.order }}</span>
              <div class="cp-body">
                <div class="cp-top">
                  <strong>{{ cp.label }}</strong>
                  <span class="mono cp-dist">{{ cp.distance }}</span>
                </div>
                <p>{{ cp.detail }}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.route-section {
  position: relative;
  overflow: hidden;
  padding: 68px 0;
  color: #ffffff;
  scroll-margin-top: 82px;
}

.route-container {
  position: relative;
  z-index: 1;
}

.route-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 20px;
  margin-bottom: 28px;
}

.route-kicker {
  display: inline-block;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0;
  color: #86efac;
  margin-bottom: 6px;
}

.route-header h2 {
  font-size: clamp(1.5rem, 2.6vw, 2.1rem);
  letter-spacing: -0.02em;
}

.route-sub {
  color: rgba(226, 248, 236, 0.84);
  font-size: 0.95rem;
  margin-top: 8px;
  max-width: 58ch;
}

.route-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.route-tab {
  border: none;
  background: transparent;
  color: #d1fae5;
  min-height: 36px;
  padding: 8px 14px;
  border-radius: 7px;
  cursor: pointer;
  touch-action: manipulation;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 0.85rem;
  white-space: nowrap;
  transition: background-color 0.16s var(--ease-out), color 0.16s var(--ease-out);
}

.route-tab small {
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.12);
  font-size: 0.72rem;
  font-weight: 600;
}

.route-tab.active {
  background: #4ade80;
  color: #04291d;
}

.route-tab.active small {
  background: rgba(4, 41, 29, 0.14);
  color: #04291d;
}

.route-grid {
  display: grid;
  grid-template-columns: 1.22fr 0.78fr;
  gap: 24px;
  align-items: stretch;
}

.route-map-card {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(167, 243, 208, 0.16);
  border-radius: var(--radius-lg);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.route-map-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.map-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 0.875rem;
  color: #ffffff;
}

.map-venue-label {
  font-size: 0.78rem;
  font-weight: 500;
  color: #86efac;
}

.route-svg {
  width: 100%;
  height: auto;
  border-radius: 10px;
  border: 1px solid rgba(167, 243, 208, 0.18);
}

.route-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid rgba(167, 243, 208, 0.16);
  padding-top: 12px;
  gap: 12px;
}

.rm-item {
  padding: 4px 6px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #86efac;
}

.rm-item small {
  display: block;
  font-size: 0.72rem;
  color: rgba(167, 243, 208, 0.78);
}

.rm-item strong {
  font-size: 0.84rem;
  font-weight: 600;
  color: #ffffff;
}

.route-checkpoints {
  padding: 24px;
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.rc-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.rc-icon {
  color: var(--hero-red);
  flex-shrink: 0;
  margin-top: 2px;
}

.rc-head h3 {
  font-size: 1.1rem;
  font-weight: 600;
  margin-bottom: 3px;
}

.rc-head p {
  font-size: 0.84rem;
  color: var(--text-secondary);
}

.cp-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.cp-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);
}

.cp-item:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.cp-badge {
  background: var(--bg-muted);
  border: 1px solid var(--border-color);
  color: var(--bg-dark);
  font-size: 0.72rem;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 6px;
  min-width: 58px;
  text-align: center;
  flex-shrink: 0;
}

.cp-body {
  flex: 1;
}

.cp-top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
}

.cp-dist {
  font-size: 0.76rem;
  font-weight: 700;
  color: var(--hero-red);
}

.cp-body p {
  font-size: 0.82rem;
  color: var(--text-secondary);
  margin-top: 3px;
}

@media (max-width: 960px) {
  .route-section {
    scroll-margin-top: 126px;
    padding: 52px 0;
  }

  .route-grid {
    grid-template-columns: 1fr;
  }

  .route-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .route-section {
    padding: 44px 0;
  }

  .route-header {
    gap: 14px;
    margin-bottom: 20px;
  }

  .route-tabs {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .route-tab {
    width: 100%;
    min-height: 44px;
    justify-content: center;
    padding: 8px;
    font-size: 0.84rem;
    gap: 6px;
  }

  .route-map-card {
    padding: 16px;
    gap: 12px;
    border-radius: 14px;
  }

  .route-metrics {
    gap: 8px;
  }

  .rm-item {
    padding: 8px;
    gap: 8px;
  }

  .route-checkpoints {
    padding: 16px;
    gap: 12px;
  }

  .cp-top {
    flex-wrap: wrap;
    gap: 4px;
  }
}
</style>

