<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlertTriangle, Download, ShieldCheck } from '@lucide/vue'
import {
  OFFICIAL_QRIS_IMAGE_URL,
  OFFICIAL_QRIS_MERCHANT,
  OFFICIAL_QRIS_SHA256,
} from '@/data/defaultConfig'
import { formatIDR } from '@/utils/pricing'

const LOCKED_QRIS = Object.freeze({
  imageUrl: '/images/qris-jtown.jpg',
  merchant: 'JTOWN',
  sha256: '87176260366d43bd000afb50b83ab46a78d72d752a277411f9e0cf0c8ed4320b',
})

const props = defineProps<{
  amount: number
  paymentUniqueId?: string
  imageUrl?: string
  expectedSha256?: string
}>()

const emit = defineEmits<{
  (e: 'integrity-change', verified: boolean): void
}>()

const lockedAreaRef = ref<HTMLElement | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const hasVerifiedBytes = ref(false)
const status = ref<'verifying' | 'verified' | 'tampered'>('verifying')
const errorReason = ref('')

let observer: MutationObserver | null = null
let pixelWatchInterval: ReturnType<typeof globalThis.setInterval> | null = null
let verifiedJpegBytes: Uint8Array | null = null
let expectedCanvasPixelSha256 = ''
let expectedCanvasWidth = 0
let expectedCanvasHeight = 0

function bytesToHex(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < view.length; i++) {
    out += view[i]!.toString(16).padStart(2, '0')
  }
  return out
}

async function sha256Hex(data: ArrayBuffer | ArrayBufferView): Promise<string> {
  const bytes =
    data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await window.crypto.subtle.digest('SHA-256', copy.buffer)
  return bytesToHex(digest)
}

function clearCanvas(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
}

function stopTamperGuards(): void {
  observer?.disconnect()
  observer = null
  if (pixelWatchInterval !== null) {
    globalThis.clearInterval(pixelWatchInterval)
    pixelWatchInterval = null
  }
}

function resetVerifiedSecrets(): void {
  verifiedJpegBytes = null
  expectedCanvasPixelSha256 = ''
  expectedCanvasWidth = 0
  expectedCanvasHeight = 0
  hasVerifiedBytes.value = false
}

function markTampered(reason: string): void {
  stopTamperGuards()
  status.value = 'tampered'
  errorReason.value = reason
  clearCanvas()
  resetVerifiedSecrets()
  emit('integrity-change', false)
}

async function checkLiveIntegrity(triggerLockOnFail = true): Promise<boolean> {
  if (status.value !== 'verified' || !verifiedJpegBytes || !expectedCanvasPixelSha256) {
    return false
  }
  const area = lockedAreaRef.value
  const stage = stageRef.value
  const canvas = canvasRef.value
  if (!area || !stage || !canvas) {
    if (triggerLockOnFail) markTampered('Elemen tampilan QRIS resmi tidak ditemukan atau dihapus.')
    return false
  }

  // Reject injected sibling/overlay elements (e.g. swapped <img>, <svg>, <iframe>) inside QRIS card
  if (
    stage.children.length !== 1 ||
    stage.children[0] !== canvas ||
    area.querySelector('img, svg:not(.lucide), iframe, object, embed') !== null
  ) {
    if (triggerLockOnFail) {
      markTampered('Terdeteksi sisipan elemen gambar/overlay tidak sah pada area QRIS resmi JTOWN!')
    }
    return false
  }

  if (canvas.width !== expectedCanvasWidth || canvas.height !== expectedCanvasHeight) {
    if (triggerLockOnFail) markTampered('Dimensi canvas QRIS resmi telah dimodifikasi.')
    return false
  }

  if (typeof window.getComputedStyle === 'function') {
    const cs = window.getComputedStyle(canvas)
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.9) {
      if (triggerLockOnFail) markTampered('Terdeteksi upaya menyembunyikan tampilan QRIS resmi.')
      return false
    }
  }

  try {
    const bytesHash = await sha256Hex(verifiedJpegBytes)
    if (bytesHash !== LOCKED_QRIS.sha256) {
      if (triggerLockOnFail) markTampered('Checksum file QRIS resmi di memori tidak cocok.')
      return false
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    const pixelHash = await sha256Hex(ctx.getImageData(0, 0, canvas.width, canvas.height).data)
    if (pixelHash !== expectedCanvasPixelSha256) {
      if (triggerLockOnFail) {
        markTampered(
          'Piksel QRIS pada layar telah dimodifikasi! Transaksi dikunci demi keamanan pembayaran Anda.',
        )
      }
      return false
    }
    return true
  } catch {
    if (triggerLockOnFail) {
      markTampered('Gagal memverifikasi integritas piksel canvas QRIS resmi.')
    }
    return false
  }
}

async function verifyAndRenderQris(): Promise<void> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    markTampered('Browser tidak mendukung verifikasi kriptografis WebCrypto SHA-256 untuk QRIS.')
    return
  }

  const configuredPath = (props.imageUrl || LOCKED_QRIS.imageUrl).trim()
  const expectedHash = (props.expectedSha256 || LOCKED_QRIS.sha256).trim().toLowerCase()

  // Refuse any external URL, modified constant, or non-canonical path override (anti-QRIS-swap protection)
  if (
    configuredPath !== LOCKED_QRIS.imageUrl ||
    configuredPath !== OFFICIAL_QRIS_IMAGE_URL ||
    expectedHash !== LOCKED_QRIS.sha256 ||
    expectedHash !== OFFICIAL_QRIS_SHA256 ||
    OFFICIAL_QRIS_MERCHANT !== LOCKED_QRIS.merchant
  ) {
    markTampered(
      'Alamat gambar QRIS atau checksum server tidak sesuai dengan QRIS resmi JTOWN.',
    )
    return
  }

  stopTamperGuards()
  resetVerifiedSecrets()
  status.value = 'verifying'
  errorReason.value = ''
  emit('integrity-change', false)

  try {
    const res = await fetch(LOCKED_QRIS.imageUrl, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
    if (!res.ok) {
      throw new Error('Gagal mengunduh gambar QRIS resmi dari server.')
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    if (!contentType.startsWith('image/')) {
      throw new Error('Respons file QRIS bukan berupa gambar resmi yang valid.')
    }

    const buf = await res.arrayBuffer()
    const digestHex = await sha256Hex(buf)

    if (digestHex !== LOCKED_QRIS.sha256) {
      markTampered(
        'Integritas SHA-256 gambar QRIS tidak cocok dengan hash resmi JTOWN. Kemungkinan gambar QRIS diubah atau dibajak!',
      )
      return
    }

    const bytesCopy = new Uint8Array(buf.byteLength)
    bytesCopy.set(new Uint8Array(buf))
    const blob = new Blob([bytesCopy], { type: 'image/jpeg' })
    const tmpObjectUrl = URL.createObjectURL(blob)

    // Draw verified pixels into isolated canvas element and compute exact pixel digest
    try {
      await new Promise<void>((resolve, reject) => {
        const img = new Image()
        img.onload = () => {
          const canvas = canvasRef.value
          if (!canvas) {
            reject(new Error('Canvas QRIS belum tersedia.'))
            return
          }
          canvas.width = img.naturalWidth || 720
          canvas.height = img.naturalHeight || 980
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            reject(new Error('Konteks 2D canvas tidak tersedia.'))
            return
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          resolve()
        }
        img.onerror = () => reject(new Error('Gambar QRIS resmi gagal didekode.'))
        img.src = tmpObjectUrl
      })
    } finally {
      URL.revokeObjectURL(tmpObjectUrl)
    }

    const canvas = canvasRef.value
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) {
      throw new Error('Canvas QRIS tidak dapat diakses.')
    }

    expectedCanvasWidth = canvas.width
    expectedCanvasHeight = canvas.height
    expectedCanvasPixelSha256 = await sha256Hex(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data,
    )
    verifiedJpegBytes = bytesCopy
    hasVerifiedBytes.value = true
    status.value = 'verified'

    await nextTick()
    installDomTamperObserver()
    startPixelWatchdog()
    emit('integrity-change', true)
  } catch (err) {
    markTampered(
      err instanceof Error
        ? err.message
        : 'Gagal memverifikasi integritas QRIS resmi JTOWN.',
    )
  }
}

function installDomTamperObserver(): void {
  if (typeof MutationObserver === 'undefined' || !lockedAreaRef.value) return
  observer?.disconnect()
  observer = new MutationObserver((mutations) => {
    if (status.value !== 'verified') return
    for (const m of mutations) {
      if (m.type === 'characterData') {
        markTampered(
          'Terdeteksi modifikasi teks merchant/nominal QRIS melalui developer tools atau ekstensi!',
        )
        return
      }
      if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
        for (const node of Array.from(m.addedNodes)) {
          if (node instanceof HTMLElement && node.parentNode) {
            node.remove()
          }
        }
        markTampered(
          'Terdeteksi modifikasi DOM/ekstensi browser pada area QRIS! Tampilan dikunci demi keamanan transaksi Anda.',
        )
        return
      }
      if (m.type === 'attributes') {
        markTampered(
          'Terdeteksi upaya mengubah atribut tampilan atau elemen QRIS resmi.',
        )
        return
      }
    }
  })
  observer.observe(lockedAreaRef.value, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['style', 'hidden', 'class', 'src', 'href', 'download', 'width', 'height'],
  })
}

function startPixelWatchdog(): void {
  if (pixelWatchInterval !== null) {
    globalThis.clearInterval(pixelWatchInterval)
  }
  pixelWatchInterval = globalThis.setInterval(() => {
    void checkLiveIntegrity(true)
  }, 1000)
}

async function downloadVerifiedQris(): Promise<void> {
  const intact = await checkLiveIntegrity(true)
  if (!intact || !verifiedJpegBytes) return

  const safeBytes = new Uint8Array(verifiedJpegBytes.byteLength)
  safeBytes.set(verifiedJpegBytes)
  const blob = new Blob([safeBytes], { type: 'image/jpeg' })
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = 'QRIS-Resmi-JTOWN.jpg'
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

defineExpose({
  verifyNow: () => checkLiveIntegrity(true),
})

watch(
  () => [props.imageUrl, props.expectedSha256, props.amount, props.paymentUniqueId],
  () => {
    void verifyAndRenderQris()
  },
)

onMounted(() => {
  void verifyAndRenderQris()
})

onBeforeUnmount(() => {
  stopTamperGuards()
  resetVerifiedSecrets()
})
</script>

<template>
  <div class="qris-static-frame" :class="{ 'is-tampered': status === 'tampered' }">
    <div class="qris-security-pill" :class="{ danger: status === 'tampered' }">
      <AlertTriangle v-if="status === 'tampered'" :size="14" />
      <ShieldCheck v-else :size="14" />
      <span>
        {{
          status === 'verified'
            ? `QRIS Terverifikasi SHA-256 · Merchant: ${LOCKED_QRIS.merchant}`
            : status === 'tampered'
              ? 'PERINGATAN KEAMANAN QRIS'
              : 'Memverifikasi Integritas QRIS Resmi...'
        }}
      </span>
    </div>

    <div v-if="status === 'tampered'" class="qris-tamper-alert" role="alert">
      <AlertTriangle :size="20" />
      <div>
        <strong>Transaksi QRIS Dihentikan Sementara</strong>
        <p>{{ errorReason }}</p>
        <small>
          Mohon muat ulang halaman secara normal tanpa ekstensi pihak ketiga atau modifikasi browser,
          lalu pastikan nama merchant di aplikasi pembayaran tertulis tepat <strong>JTOWN</strong>.
        </small>
      </div>
    </div>

    <div v-show="status !== 'tampered'" ref="lockedAreaRef" class="verified-qris-locked-area">
      <div ref="stageRef" class="verified-qris-stage">
        <canvas
          ref="canvasRef"
          class="qris-static-canvas"
          aria-label="QRIS Statis Resmi JTOWN (Terverifikasi SHA-256)"
        />
      </div>

      <div v-if="status === 'verified'" class="qris-static-meta">
        <strong>Merchant Resmi: {{ LOCKED_QRIS.merchant }} (QRIS Nasional GPN)</strong>
        <span class="field-hint">
          Pastikan nama penerima di layar aplikasi bank / e-Wallet Anda tertulis persis
          <strong>{{ LOCKED_QRIS.merchant }}</strong> dan masukkan nominal pas
          <strong class="mono">{{ formatIDR(amount) }}</strong>
          <template v-if="paymentUniqueId">
            (ID Bayar: <strong class="mono">{{ paymentUniqueId }}</strong>)
          </template>
          .
        </span>
        <code class="qris-digest-code mono">
          SHA-256: {{ LOCKED_QRIS.sha256.slice(0, 16) }}…{{ LOCKED_QRIS.sha256.slice(-8) }}
        </code>
      </div>

      <button
        v-if="status === 'verified' && hasVerifiedBytes"
        type="button"
        class="btn btn-outline btn-sm"
        @click="downloadVerifiedQris"
      >
        <Download :size="14" />
        <span>Simpan Gambar QRIS Resmi ke HP</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.qris-static-frame {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 20px;
  border-radius: 12px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  text-align: center;
}

.qris-static-frame.is-tampered {
  border-color: #ef4444;
  background: #fef2f2;
}

.qris-security-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: #ecfdf5;
  border: 1px solid #86efac;
  color: #14532d;
  font-size: 0.78rem;
  font-weight: 600;
}

.qris-security-pill.danger {
  background: #fee2e2;
  border-color: #fca5a5;
  color: #991b1b;
}

.verified-qris-locked-area {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
}

.verified-qris-stage {
  position: relative;
  width: min(320px, 100%);
  border-radius: 12px;
  border: 1px solid var(--border-color);
  overflow: hidden;
  background: #ffffff;
}

.qris-static-canvas {
  display: block;
  width: 100%;
  height: auto;
}

.qris-tamper-alert {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  text-align: left;
  padding: 16px;
  border-radius: 10px;
  background: #fee2e2;
  border: 1px solid #f87171;
  color: #991b1b;
  font-size: 0.84rem;
  line-height: 1.5;
}

.qris-tamper-alert svg {
  flex-shrink: 0;
  margin-top: 2px;
}

.qris-tamper-alert div {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.qris-static-meta {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  max-width: 44ch;
}

.qris-static-meta strong {
  font-size: 0.92rem;
  color: var(--text-primary);
}

.qris-digest-code {
  margin-top: 4px;
  font-size: 0.72rem;
  color: var(--text-muted);
  background: var(--bg-muted);
  padding: 4px 8px;
  border-radius: 6px;
}
</style>
