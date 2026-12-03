export interface CompressedProofResult {
  base64: string
  previewUrl: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  sizeBytes: number
}

const DIRECT_PASS_MAX_BYTES = 60_000 // Hanya file yang sudah <= 60 KB dikirim apa adanya; di atas 60 KB dikompres ke WebP/JPEG hemat kuota Supabase Free
const TARGET_COMPACT_BYTES = 140_000 // Target ideal <= 140 KB agar teks struk tetap tajam & hemat storage 1 GB Free
const MAX_FINAL_BYTES = 450_000 // Batas keras 450 KB dari browser (< 512 KB batas server & bucket)

async function detectImageMimeFromMagicBytes(
  file: Blob,
): Promise<'image/jpeg' | 'image/png' | 'image/webp' | null> {
  try {
    const headerBuf = await file.slice(0, 12).arrayBuffer()
    const bytes = new Uint8Array(headerBuf)
    if (bytes.length < 12) return null
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png'
    }
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp'
    }
    return null
  } catch {
    return null
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Gagal membaca file gambar dari perangkat.'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('File yang dipilih bukan gambar yang dapat dibaca.'))
    img.src = src
  })
}

function hasVisualPixelVariance(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    const sampleW = Math.min(16, Math.max(1, width))
    const sampleH = Math.min(16, Math.max(1, height))
    const probe = document.createElement('canvas')
    probe.width = sampleW
    probe.height = sampleH
    const probeCtx = probe.getContext('2d')
    if (!probeCtx) return true
    probeCtx.drawImage(ctx.canvas, 0, 0, sampleW, sampleH)
    const { data } = probeCtx.getImageData(0, 0, sampleW, sampleH)
    if (data.length < 4) return false
    const r0 = data[0] ?? 0
    const g0 = data[1] ?? 0
    const b0 = data[2] ?? 0
    for (let i = 4; i < data.length; i += 4) {
      if (
        Math.abs((data[i] ?? 0) - r0) > 4 ||
        Math.abs((data[i + 1] ?? 0) - g0) > 4 ||
        Math.abs((data[i + 2] ?? 0) - b0) > 4
      ) {
        return true
      }
    }
    return false
  } catch {
    return true
  }
}

function encodeSmallestCompactFormat(
  canvas: HTMLCanvasElement,
  quality: number,
): { mimeType: 'image/webp' | 'image/jpeg'; dataUrl: string; base64: string; bytes: number } | null {
  const candidates: Array<{
    mimeType: 'image/webp' | 'image/jpeg'
    dataUrl: string
    base64: string
    bytes: number
  }> = []

  const webpUrl = canvas.toDataURL('image/webp', quality)
  if (webpUrl.startsWith('data:image/webp;base64,')) {
    const b64 = webpUrl.replace(/^data:[^;]+;base64,/, '')
    candidates.push({
      mimeType: 'image/webp',
      dataUrl: webpUrl,
      base64: b64,
      bytes: Math.ceil((b64.length * 3) / 4),
    })
  }

  const jpegUrl = canvas.toDataURL('image/jpeg', quality)
  if (jpegUrl.startsWith('data:image/jpeg;base64,')) {
    const b64 = jpegUrl.replace(/^data:[^;]+;base64,/, '')
    candidates.push({
      mimeType: 'image/jpeg',
      dataUrl: jpegUrl,
      base64: b64,
      bytes: Math.ceil((b64.length * 3) / 4),
    })
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.bytes - b.bytes)
  return candidates[0]!
}

/**
 * Compresses mobile camera receipts and phone screenshots into crisp compact WebP/JPEG
 * (~45–140 KB) to preserve legibility while keeping Supabase Free 1 GB Storage lean.
 */
export async function compressProofImageToBase64(file: File): Promise<CompressedProofResult> {
  const magicMime = await detectImageMimeFromMagicBytes(file)
  const hasImageMime = file.type.startsWith('image/')
  const looksLikeImageExt = /\.(jpe?g|jfif|png|webp|heic|heif|bmp|avif)$/i.test(file.name)
  if (!magicMime && file.type && !hasImageMime && !looksLikeImageExt) {
    throw new Error('Harap pilih file gambar bukti pembayaran (JPG, PNG, atau WebP).')
  }

  const effectiveDirectMime: 'image/jpeg' | 'image/png' | 'image/webp' | null =
    magicMime ??
    (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp'
      ? file.type
      : null)

  if (effectiveDirectMime && file.size > 0 && file.size <= DIRECT_PASS_MAX_BYTES) {
    const dataUrl = await readFileAsDataUrl(file)
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '')
    if (!base64 || base64.length < 32) {
      throw new Error('File gambar bukti pembayaran kosong atau rusak.')
    }
    return {
      base64,
      previewUrl: dataUrl,
      mimeType: effectiveDirectMime,
      sizeBytes: file.size,
    }
  }

  const rawDataUrl = await readFileAsDataUrl(file)
  const img = await loadImage(rawDataUrl)
  if (typeof img.decode === 'function') {
    await img.decode().catch(() => undefined)
  }

  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error(
      'Format gambar tidak dapat dirender browser. Ambil ulang screenshot dalam format JPG/PNG.',
    )
  }

  const compressionSteps = [
    { maxDim: 1280, quality: 0.76 },
    { maxDim: 1280, quality: 0.58 },
    { maxDim: 1000, quality: 0.50 },
    { maxDim: 860, quality: 0.42 },
  ]

  let best: {
    mimeType: 'image/webp' | 'image/jpeg'
    dataUrl: string
    base64: string
    bytes: number
  } | null = null
  let checkedVariance = false

  for (const step of compressionSteps) {
    const scale = Math.min(1, step.maxDim / Math.max(img.naturalWidth, img.naturalHeight))
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale))
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar otomatis.')
    }
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, targetW, targetH)
    ctx.drawImage(img, 0, 0, targetW, targetH)

    if (!checkedVariance) {
      checkedVariance = true
      if (!hasVisualPixelVariance(ctx, targetW, targetH)) {
        throw new Error(
          'Gambar tampak kosong atau gagal dimuat di perangkat Anda. Gunakan screenshot bukti bayar JPG/PNG yang jelas.',
        )
      }
    }

    const encoded = encodeSmallestCompactFormat(canvas, step.quality)
    if (!encoded) continue

    if (!best || encoded.bytes < best.bytes) {
      best = encoded
    }
    if (encoded.bytes <= TARGET_COMPACT_BYTES) {
      break
    }
  }

  if (!best) {
    throw new Error('Gagal mengompres foto bukti bayar. Coba gunakan screenshot JPG/PNG.')
  }

  if (best.bytes > MAX_FINAL_BYTES) {
    throw new Error(
      'Ukuran gambar masih terlalu besar setelah dikompres. Coba kirim screenshot bukti bayar langsung dari aplikasi bank/e-Wallet.',
    )
  }

  return {
    base64: best.base64,
    previewUrl: best.dataUrl,
    mimeType: best.mimeType,
    sizeBytes: best.bytes,
  }
}
