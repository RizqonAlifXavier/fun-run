export interface CompressedProofResult {
  base64: string
  previewUrl: string
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  sizeBytes: number
}

const DIRECT_PASS_MAX_BYTES = 900_000
const MAX_DIMENSION_PX = 1600
const MAX_FINAL_BYTES = 2 * 1024 * 1024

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

/**
 * Compresses large mobile camera receipt photos to crisp <=1600px JPEG while passing
 * compact screenshots (<=900 KB JPG/PNG/WebP) straight through without quality loss.
 */
export async function compressProofImageToBase64(file: File): Promise<CompressedProofResult> {
  const hasImageMime = file.type.startsWith('image/')
  const looksLikeImageExt = /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(file.name)
  if (file.type && !hasImageMime && !looksLikeImageExt) {
    throw new Error('Harap pilih file gambar bukti pembayaran (JPG, PNG, atau WebP).')
  }

  const supportedDirect =
    file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp'

  if (supportedDirect && file.size <= DIRECT_PASS_MAX_BYTES) {
    const dataUrl = await readFileAsDataUrl(file)
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '')
    return {
      base64,
      previewUrl: dataUrl,
      mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      sizeBytes: file.size,
    }
  }

  const rawDataUrl = await readFileAsDataUrl(file)
  const img = await loadImage(rawDataUrl)

  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(img.width || 1, img.height || 1))
  const targetW = Math.max(1, Math.round(img.width * scale))
  const targetH = Math.max(1, Math.round(img.height * scale))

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

  let quality = 0.82
  let jpegDataUrl = canvas.toDataURL('image/jpeg', quality)
  let base64 = jpegDataUrl.replace(/^data:[^;]+;base64,/, '')
  let approxBytes = Math.ceil((base64.length * 3) / 4)

  if (approxBytes > MAX_FINAL_BYTES) {
    quality = 0.65
    jpegDataUrl = canvas.toDataURL('image/jpeg', quality)
    base64 = jpegDataUrl.replace(/^data:[^;]+;base64,/, '')
    approxBytes = Math.ceil((base64.length * 3) / 4)
  }

  if (approxBytes > MAX_FINAL_BYTES) {
    throw new Error('Ukuran gambar terlalu besar setelah dikompres. Coba kirim screenshot bukti bayar.')
  }

  return {
    base64,
    previewUrl: jpegDataUrl,
    mimeType: 'image/jpeg',
    sizeBytes: approxBytes,
  }
}
