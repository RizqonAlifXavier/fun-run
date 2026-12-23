<script setup lang="ts">
import { Bell, Calendar, Mail, MapPin, Phone, Zap } from '@lucide/vue'
import AdminPanelView from '@/components/AdminPanelView.vue'
import LandingView from '@/components/LandingView.vue'
import NavbarHeader from '@/components/NavbarHeader.vue'
import RegistrationFlow from '@/components/RegistrationFlow.vue'
import WhatsAppBadge from '@/components/WhatsAppBadge.vue'
import XmasSectionGarnish from '@/components/christmas/XmasSectionGarnish.vue'
import { DEFAULT_EVENT_INFO } from '@/data/defaultConfig'
import { useFunrunStore } from '@/stores/funrunStore'

const store = useFunrunStore()
const supportWhatsappHref = `https://wa.me/${DEFAULT_EVENT_INFO.supportWhatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(
  `Halo Admin ${DEFAULT_EVENT_INFO.brandName}, saya ingin bertanya mengenai informasi lomba dan pendaftaran.`,
)}`
</script>

<template>
  <!-- DEDICATED ADMIN DASHBOARD PORTAL (#/admin) -->
  <AdminPanelView v-if="store.portalMode.value === 'admin'" />

  <!-- PUBLIC BUYER PORTAL (#/) — AUTOMATICALLY SHOWS JTOWN CHRISTMAS THEME DEC 1–31 WIB -->
  <div v-else class="app-shell" :class="{ 'buyer-christmas-theme': store.isChristmasSeason.value }">
    <!-- LIVE ALERT NOTIFICATION WHEN TICKET SALES OPEN -->
    <div
      v-if="store.isSalesOpen.value && store.myWaitlistEntry.value"
      class="live-alert-strip no-print"
    >
      <div class="container live-alert-inner">
        <div class="live-alert-msg">
          <Bell :size="16" />
          <span>
            Halo <strong>{{ store.myWaitlistEntry.value.name }}</strong>, penjualan tiket
            <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong> sudah DIBUKA.
          </span>
        </div>
        <button
          type="button"
          class="btn btn-lime btn-sm"
          @click="store.startRegistration(store.myWaitlistEntry.value.categoryId)"
        >
          Daftar Sekarang
        </button>
      </div>
    </div>

    <NavbarHeader />

    <main class="app-main">
      <LandingView v-if="store.buyerView.value === 'home'" />
      <RegistrationFlow v-else-if="store.buyerView.value === 'register'" />
    </main>

    <footer class="app-footer no-print">
      <XmasSectionGarnish v-if="store.isChristmasSeason.value" variant="footer-chrome" />
      <div class="container footer-inner">
        <div class="footer-grid">
          <div class="footer-col">
            <div class="footer-title">
              <span class="footer-icon"><Zap :size="16" /></span>
              <strong>{{ DEFAULT_EVENT_INFO.brandName }}</strong>
            </div>
            <p class="footer-sub">
              Umum 5K &amp; Kids Dash 1K bernuansa pahlawan super di
              JTOWN Food &amp; Entertainment Center.
            </p>
          </div>

          <div class="footer-col">
            <span class="footer-heading">Waktu &amp; Lokasi</span>
            <p class="footer-item">
              <MapPin :size="14" />
              <span>{{ DEFAULT_EVENT_INFO.venue }}</span>
            </p>
            <p class="footer-item">
              <Calendar :size="14" />
              <span>{{ DEFAULT_EVENT_INFO.eventDateLabel }} &middot; {{ DEFAULT_EVENT_INFO.eventTimeLabel }}</span>
            </p>
            <p class="footer-item">
              <Calendar :size="14" />
              <span>Race Pack: Sabtu, 23 Jan 2027 (10.00–20.00 WIB)</span>
            </p>
          </div>

          <div class="footer-col">
            <span class="footer-heading">Kontak Panitia</span>
            <a :href="`mailto:${DEFAULT_EVENT_INFO.supportEmail}`" class="footer-item footer-link">
              <Mail :size="14" />
              <span>{{ DEFAULT_EVENT_INFO.supportEmail }}</span>
            </a>
            <a
              :href="supportWhatsappHref"
              target="_blank"
              rel="noopener noreferrer"
              class="footer-item footer-link"
            >
              <Phone :size="14" />
              <span>{{ DEFAULT_EVENT_INFO.supportWhatsapp }} (Chat WA)</span>
            </a>
          </div>
        </div>

        <XmasSectionGarnish v-if="store.isChristmasSeason.value" variant="footer-props" />

        <div class="footer-bottom">
          <span>&copy; 2027 {{ DEFAULT_EVENT_INFO.organizer }}</span>
          <span v-if="store.isChristmasSeason.value" class="footer-xmas-greeting">
            &#10022; Selamat Hari Natal &amp; Menyambut Tahun Baru &#10022;
          </span>
          <span>Jatinegara, Jakarta Timur</span>
        </div>
      </div>
    </footer>

    <WhatsAppBadge floating :festive="store.isChristmasSeason.value" label="Chat Admin WA" />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.live-alert-strip {
  background: #0d6e42;
  color: #ffffff;
  border-bottom: 1px solid rgba(134, 239, 172, 0.35);
  padding: 12px 0;
}

.live-alert-inner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.live-alert-msg {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.88rem;
}

.app-main {
  flex: 1;
}

.app-footer {
  position: relative;
  overflow: hidden;
  background: var(--bg-dark);
  color: #d1fae5;
  padding: 40px 0 24px;
  border-top: 1px solid rgba(167, 243, 208, 0.14);
}

.buyer-christmas-theme .app-footer {
  padding: 58px 0 28px;
  border-top-color: rgba(184, 141, 62, 0.28);
}

.footer-inner {
  position: relative;
  z-index: 2;
}

.footer-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr 0.9fr;
  gap: 24px;
  align-items: start;
  padding-bottom: 24px;
}

.buyer-christmas-theme .footer-grid {
  padding-bottom: 12px;
}

.footer-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.footer-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #ffffff;
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.96rem;
  letter-spacing: -0.01em;
}

.footer-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: rgba(74, 222, 128, 0.16);
  display: grid;
  place-items: center;
  color: #86efac;
  flex-shrink: 0;
}

.footer-sub {
  font-size: 0.84rem;
  color: rgba(209, 250, 229, 0.78);
  max-width: 36ch;
  line-height: 1.58;
}

.footer-heading {
  font-family: var(--font-sans);
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0;
  color: #86efac;
  margin-bottom: 4px;
}

.footer-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.84rem;
  color: #d1fae5;
  line-height: 1.4;
}

.footer-item svg {
  color: #86efac;
  flex-shrink: 0;
}

.footer-link:hover {
  color: #ffffff;
}

.footer-bottom {
  padding-top: 16px;
  border-top: 1px solid rgba(167, 243, 208, 0.14);
  font-size: 0.78rem;
  color: #86efac;
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.footer-xmas-greeting {
  color: #e7cb8f;
  font-weight: 500;
  letter-spacing: 0.01em;
}

@media (max-width: 1380px) {
  .footer-bottom {
    padding-right: 68px;
  }
}

@media (max-width: 820px) {
  .footer-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
  }

  .app-footer,
  .buyer-christmas-theme .app-footer {
    padding: 40px 0 96px;
  }

  .buyer-christmas-theme .app-footer {
    padding-top: 52px;
  }

  .footer-bottom {
    padding-right: 0;
    flex-direction: column;
    text-align: center;
  }
}
</style>
