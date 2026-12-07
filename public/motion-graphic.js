(() => {
  'use strict'

  const TOTAL_DURATION = 30.0
  const SCENE_CUTS = [4.5, 9.5, 15.0, 20.8, 25.2]
  const FONT = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif'
  const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

  const canvas = document.getElementById('mgCanvas')
  const ctx = canvas.getContext('2d')
  const canvasFrame = document.getElementById('canvasFrame')
  const scrubber = document.getElementById('scrubber')
  const timeCurrentEl = document.getElementById('timeCurrent')
  const btnPlayPause = document.getElementById('btnPlayPause')
  const btnReplay = document.getElementById('btnReplay')
  const btnMute = document.getElementById('btnMute')
  const btnRatio169 = document.getElementById('btnRatio169')
  const btnRatio916 = document.getElementById('btnRatio916')
  const btnExport = document.getElementById('btnExport')
  const exportOverlay = document.getElementById('exportOverlay')
  const exportTitle = document.getElementById('exportTitle')
  const exportSub = document.getElementById('exportSub')
  const exportBarFill = document.getElementById('exportBarFill')
  const exportPct = document.getElementById('exportPct')
  const markerButtons = Array.from(document.querySelectorAll('.marker'))

  // State
  let aspectMode = '9:16'
  let isPlaying = true
  let isExporting = false
  let audioMuted = false
  let currentTime = 0
  let lastFrameTs = null
  let rafId = null

  // Preload official logo + genuine high-DPI screenshots of the live JTOWN web UI
  const SCREEN_KEYS = ['s1', 's2', 's3a', 's3b', 's4a', 's4b', 's5', 's6a', 's6b']
  const assets = { logo: new Image() }
  const assetLoaded = { logo: false }

  const imageList = [['logo', '/images/jtown-logo.png']]
  for (const key of SCREEN_KEYS) {
    const dk = `desk_${key}`
    const mk = `mob_${key}`
    assets[dk] = new Image()
    assets[mk] = new Image()
    assetLoaded[dk] = false
    assetLoaded[mk] = false
    imageList.push([dk, `/images/web-guide/desk-${key}.png`])
    imageList.push([mk, `/images/web-guide/mob-${key}.png`])
  }

  const assetPromises = imageList.map(([key, src]) => {
    return new Promise((resolve) => {
      assets[key].onload = () => {
        assetLoaded[key] = true
        resolve(true)
      }
      assets[key].onerror = () => resolve(false)
      assets[key].src = src
    })
  })

  // --- Easing & Math Utilities ---
  const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v))
  const lerp = (a, b, t) => a + (b - a) * t
  const prog = (t, start, dur) => clamp((t - start) / Math.max(0.0001, dur), 0, 1)
  const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x))
  const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3)
  const easeInOutSine = (x) => -(Math.cos(Math.PI * clamp(x, 0, 1)) - 1) / 2
  const easeInOutQuart = (x) => (x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2)

  // Ambient floating bokeh seeds
  const PARTICLES = Array.from({ length: 32 }, (_, i) => {
    const seed = Math.sin(i * 127.1 + 311.7) * 43758.5453
    const frac = (n) => n - Math.floor(n)
    return {
      x: frac(seed),
      y: frac(Math.sin(i * 269.5 + 183.3) * 43758.5453),
      r: 1.5 + frac(Math.sin(i * 419.2) * 12345.6) * 2.8,
      speed: 0.01 + frac(Math.sin(i * 93.7) * 9876.5) * 0.022,
      alpha: 0.08 + frac(Math.sin(i * 51.3) * 5432.1) * 0.18,
    }
  })

  // --- Drawing Helpers ---
  function roundRect(x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2))
    ctx.beginPath()
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
    ctx.closePath()
  }

  function fillCard(x, y, w, h, r, bg = '#ffffff', border = null, lineWidth = 2) {
    ctx.save()
    roundRect(x, y, w, h, r)
    ctx.fillStyle = bg
    ctx.fill()
    if (border) {
      ctx.strokeStyle = border
      ctx.lineWidth = lineWidth
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawCroppedLogo(img, x, y, w, h, pad = 4) {
    if (!img || !img.naturalWidth) return
    const iw = img.naturalWidth
    const ih = img.naturalHeight
    const sx = iw * 0.28
    const sy = ih * 0.21
    const sw = iw * 0.44
    const sh = ih * 0.58
    const bw = Math.max(1, w - pad * 2)
    const bh = Math.max(1, h - pad * 2)
    const scale = Math.min(bw / sw, bh / sh)
    const dw = sw * scale
    const dh = sh * scale
    ctx.drawImage(img, sx, sy, sw, sh, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  }

  function drawFitText(text, x, y, maxW, weight, size, color, align = 'left', fontFamily = FONT, baseline = 'alphabetic') {
    ctx.save()
    let fs = size
    ctx.font = `${weight} ${fs}px ${fontFamily}`
    while (fs > 11 && ctx.measureText(text).width > maxW) {
      fs -= 1
      ctx.font = `${weight} ${fs}px ${fontFamily}`
    }
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = baseline
    ctx.fillText(text, x, y, maxW)
    ctx.restore()
    return fs
  }

  function drawWrappedText(text, x, y, maxW, lineH, weight, size, color, maxLines = 3, align = 'left', fontFamily = FONT) {
    ctx.save()
    ctx.font = `${weight} ${size}px ${fontFamily}`
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'alphabetic'
    const words = String(text).split(/\s+/)
    const lines = []
    let line = ''
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (ctx.measureText(candidate).width <= maxW || !line) {
        line = candidate
      } else {
        lines.push(line)
        line = word
        if (lines.length >= maxLines) break
      }
    }
    if (line && lines.length < maxLines) lines.push(line)
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, x, y + idx * lineH, maxW)
    })
    ctx.restore()
    return lines.length
  }

  function drawBackdrop(W, H, t, glowX = 0.55, glowY = 0.35) {
    const bg = ctx.createRadialGradient(
      W * glowX,
      H * glowY,
      24,
      W * 0.5,
      H * 0.5,
      Math.max(W, H) * 0.9,
    )
    bg.addColorStop(0, '#0a4a31')
    bg.addColorStop(0.5, '#04291d')
    bg.addColorStop(1, '#02150e')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    ctx.save()
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.045)'
    ctx.lineWidth = 1
    const step = W > H ? 96 : 80
    const shiftX = (t * 10) % step
    for (let gx = -step + shiftX; gx < W + step; gx += step) {
      ctx.beginPath()
      ctx.moveTo(gx, 0)
      ctx.lineTo(gx, H)
      ctx.stroke()
    }
    for (let gy = 0; gy < H; gy += step) {
      ctx.beginPath()
      ctx.moveTo(0, gy)
      ctx.lineTo(W, gy)
      ctx.stroke()
    }
    ctx.restore()

    ctx.save()
    for (const p of PARTICLES) {
      const py = ((p.y - t * p.speed) % 1 + 1) % 1
      const px = ((p.x + Math.sin(t * 0.8 + p.y * 10) * 0.01) % 1 + 1) % 1
      ctx.fillStyle = `rgba(134, 239, 172, ${p.alpha})`
      ctx.beginPath()
      ctx.arc(px * W, py * H, p.r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  function drawPill(x, y, text, opts = {}) {
    const {
      bg = 'rgba(74, 222, 128, 0.16)',
      border = 'rgba(74, 222, 128, 0.45)',
      color = '#86efac',
      fontSize = 18,
      padX = 16,
      padY = 8,
      centered = false,
      font = FONT,
      weight = 700,
    } = opts
    ctx.save()
    ctx.font = `${weight} ${fontSize}px ${font}`
    const tw = ctx.measureText(text).width
    const w = tw + padX * 2
    const h = fontSize + padY * 2
    const rx = centered ? x - w / 2 : x
    roundRect(rx, y, w, h, h / 2)
    ctx.fillStyle = bg
    ctx.fill()
    if (border) {
      ctx.strokeStyle = border
      ctx.lineWidth = 1.6
      ctx.stroke()
    }
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(text, rx + padX, y + h / 2 + 1)
    ctx.restore()
    return { w, h }
  }

  function drawCheckCircle(cx, cy, r, state = 'done') {
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    if (state === 'done') {
      ctx.fillStyle = '#10b981'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = Math.max(2, r * 0.2)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.4, cy + r * 0.02)
      ctx.lineTo(cx - r * 0.1, cy + r * 0.34)
      ctx.lineTo(cx + r * 0.42, cy - r * 0.28)
      ctx.stroke()
    } else if (state === 'active') {
      ctx.fillStyle = '#4ade80'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.38, 0, Math.PI * 2)
      ctx.fillStyle = '#032217'
      ctx.fill()
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)'
      ctx.lineWidth = 1.8
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawGuidePointer(x, y, tapP, isMobile) {
    const scale = tapP > 0 && tapP < 1 ? 1 - Math.sin(tapP * Math.PI) * 0.15 : 1
    ctx.save()
    if (tapP > 0 && tapP < 1) {
      const ringR = lerp(14, 56, easeOutCubic(tapP))
      ctx.beginPath()
      ctx.arc(x, y, ringR, 0, Math.PI * 2)
      ctx.strokeStyle = `rgba(16, 185, 129, ${1 - tapP})`
      ctx.lineWidth = 4
      ctx.stroke()
    }
    if (isMobile) {
      // Touch finger tap ring indicator
      ctx.beginPath()
      ctx.arc(x, y, 22 * scale, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)'
      ctx.fill()
      ctx.strokeStyle = '#059669'
      ctx.lineWidth = 3
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(x, y, 8 * scale, 0, Math.PI * 2)
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.strokeStyle = '#04291d'
      ctx.lineWidth = 2
      ctx.stroke()
    } else {
      // Desktop crisp mouse cursor
      ctx.translate(x, y)
      ctx.scale(scale * 1.12, scale * 1.12)
      ctx.shadowColor = 'rgba(0,0,0,0.35)'
      ctx.shadowBlur = 8
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(0, 28)
      ctx.lineTo(7, 21)
      ctx.lineTo(14, 33)
      ctx.lineTo(19, 30)
      ctx.lineTo(12, 18)
      ctx.lineTo(22, 18)
      ctx.closePath()
      ctx.fillStyle = '#ffffff'
      ctx.fill()
      ctx.strokeStyle = '#04291d'
      ctx.lineWidth = 2.4
      ctx.stroke()
    }
    ctx.restore()
  }

  // Persistent Top HUD + 6-Step Tracker
  function drawTopHud(W, H, stepIdx, stepTag) {
    const isP = H > W
    const padX = isP ? 48 : 64
    const topY = isP ? 36 : 28
    const innerW = W - padX * 2
    const badgeH = isP ? 56 : 52
    const logoW = isP ? 108 : 104

    fillCard(padX, topY, logoW, badgeH, 12, '#ffffff', 'rgba(134, 239, 172, 0.45)', 1.8)
    if (assetLoaded.logo) {
      drawCroppedLogo(assets.logo, padX, topY, logoW, badgeH, 4)
    }

    const titleX = padX + logoW + 16
    const titleMaxW = isP ? innerW - logoW - 16 : 640
    drawFitText('PANDUAN WEBSITE RESMI · JTOWN RUN 2027', titleX, topY + 17, titleMaxW, 700, isP ? 17 : 15, '#86efac', 'left', FONT, 'middle')
    drawFitText(stepTag, titleX, topY + 41, titleMaxW, 800, isP ? 22 : 21, '#ffffff', 'left', FONT, 'middle')

    const steps = ['01 Buka', '02 Tiket', '03 Biodata', '04 QRIS', '05 Status', '06 E-Ticket']
    if (isP) {
      const barY = topY + badgeH + 14
      const segGap = 8
      const segW = (innerW - segGap * 5) / 6
      steps.forEach((lbl, i) => {
        const sx = padX + i * (segW + segGap)
        const isDone = i < stepIdx
        const isCur = i === stepIdx
        const bg = isCur ? '#4ade80' : isDone ? '#10b981' : 'rgba(255,255,255,0.08)'
        const border = isCur ? '#86efac' : isDone ? '#34d399' : 'rgba(255,255,255,0.14)'
        const fg = isCur || isDone ? '#032217' : '#9ec5b2'
        fillCard(sx, barY, segW, 30, 8, bg, border, 1.5)
        drawFitText(lbl, sx + segW / 2, barY + 16, segW - 8, 700, 14, fg, 'center', FONT, 'middle')
      })
      return { padX, innerW, stageTop: barY + 48 }
    } else {
      const segGap = 8
      const pillTotalW = 720
      const segW = (pillTotalW - segGap * 5) / 6
      const startX = W - padX - pillTotalW
      const sy = topY + 9
      steps.forEach((lbl, i) => {
        const sx = startX + i * (segW + segGap)
        const isDone = i < stepIdx
        const isCur = i === stepIdx
        const bg = isCur ? '#4ade80' : isDone ? '#10b981' : 'rgba(255,255,255,0.08)'
        const border = isCur ? '#86efac' : isDone ? '#34d399' : 'rgba(255,255,255,0.14)'
        const fg = isCur || isDone ? '#032217' : '#9ec5b2'
        fillCard(sx, sy, segW, 34, 8, bg, border, 1.5)
        drawFitText(lbl, sx + segW / 2, sy + 18, segW - 10, 700, 14, fg, 'center', FONT, 'middle')
      })
      return { padX, innerW, stageTop: topY + badgeH + 28 }
    }
  }

  // Draws genuine captured web screenshot inside a clean clipped viewport with smooth scrolling
  function drawScrolledWebLayer(imgA, imgB, crossfade, scrollA, scrollB, vx, vy, vw, vh) {
    ctx.save()
    ctx.fillStyle = '#f3faf6'
    ctx.fillRect(vx, vy, vw, vh)

    const drawOne = (img, scrollFrac, alpha) => {
      if (!img || !img.naturalWidth || alpha <= 0.01) return
      const iw = img.naturalWidth
      const ih = img.naturalHeight
      const drawW = vw
      const drawH = ih * (vw / iw)
      const maxScroll = Math.max(0, drawH - vh)
      const syOffset = maxScroll * clamp(scrollFrac, 0, 1)

      ctx.save()
      ctx.globalAlpha = alpha
      ctx.drawImage(img, 0, 0, iw, ih, vx, vy - syOffset, drawW, drawH)

      // Subtle authentic browser scrollbar when overflowing vertically
      if (maxScroll > 14) {
        const trackH = vh - 16
        const thumbH = Math.max(44, (vh / drawH) * trackH)
        const thumbY = vy + 8 + (trackH - thumbH) * clamp(scrollFrac, 0, 1)
        roundRect(vx + vw - 9, thumbY, 5, thumbH, 3)
        ctx.fillStyle = 'rgba(4, 41, 29, 0.25)'
        ctx.fill()
      }
      ctx.restore()
    }

    if (!imgB || crossfade <= 0) {
      drawOne(imgA, scrollA, 1)
    } else if (crossfade >= 1) {
      drawOne(imgB, scrollB, 1)
    } else {
      drawOne(imgA, scrollA, 1 - crossfade)
      drawOne(imgB, scrollB, crossfade)
    }
    ctx.restore()
  }

  // Renders the genuine Desktop Chrome Browser Showcase (Right Pane on 16:9)
  function renderDesktopBrowser(x, y, w, h, urlPath, imgA, imgB, crossfade, scrollA, scrollB, pointer) {
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
    ctx.shadowBlur = 36
    ctx.shadowOffsetY = 14
    fillCard(x, y, w, h, 18, '#0b2d21', 'rgba(134, 239, 172, 0.35)', 2)
    ctx.restore()

    // Browser Top Chrome Bar
    const barH = 52
    ctx.save()
    roundRect(x, y, w, h, 18)
    ctx.clip()

    ctx.fillStyle = '#062118'
    ctx.fillRect(x, y, w, barH)
    ctx.fillStyle = 'rgba(134, 239, 172, 0.16)'
    ctx.fillRect(x, y + barH - 1, w, 1)

    // Window traffic lights
    ;['#f87171', '#fbbf24', '#4ade80'].forEach((c, i) => {
      ctx.beginPath()
      ctx.arc(x + 26 + i * 20, y + 26, 6, 0, Math.PI * 2)
      ctx.fillStyle = c
      ctx.fill()
    })

    // Address URL Pill
    const addrW = 540
    const addrX = x + (w - addrW) / 2
    fillCard(addrX, y + 10, addrW, 32, 999, '#031710', 'rgba(134, 239, 172, 0.28)', 1)
    drawFitText(`🔒  jtownrun.id${urlPath}`, addrX + addrW / 2, y + 27, addrW - 28, 600, 14, '#bbf7d0', 'center', MONO, 'middle')

    // Clipped Webpage Viewport
    const vx = x
    const vy = y + barH
    const vw = w
    const vh = h - barH
    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, vw, vh)
    ctx.clip()
    drawScrolledWebLayer(imgA, imgB, crossfade, scrollA, scrollB, vx, vy, vw, vh)

    if (pointer) {
      drawGuidePointer(vx + vw * pointer.u, vy + vh * pointer.v, pointer.tap || 0, false)
    }
    ctx.restore()
    ctx.restore()
  }

  // Renders the genuine Smartphone Mobile Web Showcase (Center Stage on 9:16)
  function renderSmartphoneBrowser(x, y, w, h, urlPath, imgA, imgB, crossfade, scrollA, scrollB, pointer) {
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
    ctx.shadowBlur = 40
    ctx.shadowOffsetY = 16
    fillCard(x, y, w, h, 44, '#031710', 'rgba(134, 239, 172, 0.45)', 3)
    ctx.restore()

    const pad = 12
    const sx = x + pad
    const sy = y + pad
    const sw = w - pad * 2
    const sh = h - pad * 2
    const barH = 54

    ctx.save()
    roundRect(sx, sy, sw, sh, 34)
    ctx.clip()

    // Mobile Chrome Top URL Bar
    ctx.fillStyle = '#062118'
    ctx.fillRect(sx, sy, sw, barH)
    fillCard(sx + 84, sy + 11, sw - 168, 32, 999, '#02120c', 'rgba(134, 239, 172, 0.25)', 1)
    drawFitText(`🔒 jtownrun.id${urlPath}`, sx + sw / 2, sy + 28, sw - 188, 600, 14, '#bbf7d0', 'center', MONO, 'middle')

    // Mobile Scrollable Webpage Viewport
    const vx = sx
    const vy = sy + barH
    const vw = sw
    const vh = sh - barH
    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, vw, vh)
    ctx.clip()
    drawScrolledWebLayer(imgA, imgB, crossfade, scrollA, scrollB, vx, vy, vw, vh)

    if (pointer) {
      drawGuidePointer(vx + vw * pointer.u, vy + vh * pointer.v, pointer.tap || 0, true)
    }
    ctx.restore()
    ctx.restore()
  }

  // Scene Definitions mapped 1:1 to real web screens & buyer instructions
  const SCENES = [
    {
      stepTag: 'LANGKAH 1 · BUKA BERANDA WEB & PILIH DAFTAR',
      badge: '01 · BERANDA WEBSITE',
      headline: 'Buka Portal Resmi & Klik Daftar',
      sub: 'Cek tanggal lomba, harga gelombang aktif, lalu tekan tombol Daftar di beranda.',
      urlPath: '/',
      screenA: 's1',
      screenB: null,
      scrollA: (lt) => easeInOutSine(prog(lt, 0.6, 2.2)) * 0.45,
      scrollB: () => 0,
      crossfade: () => 0,
      activeStepFn: (lt) => (lt < 1.5 ? 0 : lt < 2.9 ? 1 : 2),
      checklist: [
        'Cek Jadwal: Minggu, 24 Jan 2027 (05.30 WIB)',
        'Pantau status gelombang aktif & kuota tersedia',
        'Klik tombol "Daftar Umum 5K" atau "Daftar Kids Dash 1K"',
      ],
      takeaway: 'Cukup klik tombol Daftar di Beranda untuk langsung masuk formulir.',
      pointerFn: (lt, isP) => {
        const mp = easeOutCubic(prog(lt, 2.0, 0.75))
        const tap = prog(lt, 2.9, 0.65)
        return isP
          ? { u: lerp(0.7, 0.5, mp), v: lerp(0.58, 0.40, mp), tap }
          : { u: lerp(0.45, 0.23, mp), v: lerp(0.7, 0.56, mp), tap }
      },
    },
    {
      stepTag: 'LANGKAH 2 · PILIH KATEGORI & JUMLAH TIKET',
      badge: '02 · KERANJANG TIKET',
      headline: 'Pilih Kategori & Jumlah Tiket',
      sub: 'Gabungkan Umum 5K & Kids Dash 1K hingga maksimal 4 tiket dalam 1 Kode Booking.',
      urlPath: '/daftar',
      screenA: 's2',
      screenB: null,
      scrollA: (lt) => easeInOutSine(prog(lt, 0.35, 2.25)) * 0.98,
      scrollB: () => 0,
      crossfade: () => 0,
      activeStepFn: (lt) => (lt < 1.6 ? 0 : lt < 3.0 ? 1 : 2),
      checklist: [
        'Umum 5K (13+ thn) ikut tarif gelombang WIB otomatis',
        'Kids Dash 1K (5–12 thn) tarif flat Rp 175.000',
        'Tekan + / − (Maks. 4 tiket dalam 1 pesanan)',
      ],
      takeaway: 'Bisa gabung tiket dewasa & anak (Maks. 4 tiket/booking) tanpa biaya admin.',
      pointerFn: (lt, isP) => {
        const mp = easeOutCubic(prog(lt, 2.1, 0.85))
        const tap = prog(lt, 3.05, 0.65)
        return isP
          ? { u: lerp(0.52, 0.86, mp), v: lerp(0.72, 0.66, mp), tap }
          : { u: lerp(0.65, 0.90, mp), v: lerp(0.65, 0.91, mp), tap }
      },
    },
    {
      stepTag: 'LANGKAH 3 · BIODATA, UKURAN JERSEY & KUNCI KUOTA',
      badge: '03 · BIODATA & RESERVASI',
      headline: 'Isi Biodata & Kunci Kuota 10 Menit',
      sub: 'Lengkapi kontak PIC, cek panduan ukuran jersey, isi data peserta, lalu kunci kuota.',
      urlPath: '/daftar#biodata',
      screenA: 's3a',
      screenB: 's3b',
      scrollA: (lt) => easeInOutSine(prog(lt, 0.35, 2.1)) * 0.92,
      scrollB: (lt) => lerp(0.4, 1.0, easeInOutSine(prog(lt, 3.0, 1.25))),
      crossfade: (lt) => prog(lt, 2.75, 0.4),
      activeStepFn: (lt) => (lt < 1.6 ? 0 : lt < 3.0 ? 1 : 2),
      checklist: [
        'Isi Nama, Email penerima E-Ticket & WhatsApp Pemesan',
        'Buka "Panduan Ukuran (cm)" & isi Nama BIB (maks 14 huruf)',
        'Centang S&K lalu klik "Lanjut ke Pembayaran" (Kunci 10 Menit)',
      ],
      takeaway: 'Klik Lanjut ke Pembayaran langsung mengunci kuota 10 menit atas nama Anda.',
      pointerFn: (lt, isP) => {
        if (lt < 3.2) return null
        const mp = easeOutCubic(prog(lt, 3.35, 0.85))
        const tap = prog(lt, 4.3, 0.7)
        return isP
          ? { u: lerp(0.35, 0.55, mp), v: lerp(0.7, 0.91, mp), tap }
          : { u: lerp(0.3, 0.49, mp), v: lerp(0.66, 0.91, mp), tap }
      },
    },
    {
      stepTag: 'LANGKAH 4 · BAYAR QRIS STATIS & UPLOAD BUKTI (1X)',
      badge: '04 · QRIS & BUKTI TRANSFER',
      headline: 'Scan QRIS Resmi & Unggah Bukti 1x',
      sub: 'Scan QRIS Statis JTOWN terverifikasi SHA-256 sesuai nominal pas, lalu upload bukti.',
      urlPath: '/pembayaran/qris',
      screenA: 's4a',
      screenB: 's4b',
      scrollA: (lt) => easeInOutSine(prog(lt, 0.3, 2.2)) * 0.88,
      scrollB: (lt) => lerp(0.45, 1.0, easeInOutSine(prog(lt, 2.95, 1.15))),
      crossfade: (lt) => prog(lt, 2.8, 0.4),
      activeStepFn: (lt) => (lt < 2.2 ? 0 : lt < 3.8 ? 1 : 2),
      checklist: [
        'Transfer pas sesuai nominal + ID Bayar (Admin Rp 0)',
        'QRIS JTOWN terkunci SHA-256 — aman & tidak bisa diubah',
        'Upload 1x screenshot bukti, isi pengirim, klik Kirim Bukti',
      ],
      takeaway: 'Upload bukti hanya 1x. Pastikan nominal & nama merchant JTOWN terlihat jelas.',
      pointerFn: (lt, isP) => {
        if (lt < 3.35) return null
        const mp = easeOutCubic(prog(lt, 3.5, 0.75))
        const tap = prog(lt, 4.35, 0.75)
        return isP
          ? { u: lerp(0.48, 0.54, mp), v: lerp(0.55, 0.73, mp), tap }
          : { u: lerp(0.76, 0.84, mp), v: lerp(0.68, 0.84, mp), tap }
      },
    },
    {
      stepTag: 'LANGKAH 5 · TIMER STOP, VERIFIKASI 1×24 JAM & CEK',
      badge: '05 · VERIFIKASI AMAN',
      headline: 'Kuota Aman Menunggu Verifikasi',
      sub: 'Begitu bukti dikirim, timer 10 menit berhenti otomatis. Pantau status di Cek Pesanan.',
      urlPath: '/status-pesanan',
      screenA: 's5',
      screenB: null,
      scrollA: (lt) => easeInOutSine(prog(lt, 0.5, 3.2)) * 0.9,
      scrollB: () => 0,
      crossfade: () => 0,
      activeStepFn: (lt) => (lt < 1.4 ? 0 : lt < 2.8 ? 1 : 2),
      checklist: [
        'Timer 10 menit berhenti — kuota tiket aman tidak hangus',
        'Verifikasi mutasi oleh panitia estimasi maks. 1×24 jam',
        'Cek status kapan saja via Kode Booking, Email, atau WA',
      ],
      takeaway: 'Meski antrean ramai melewati 24 jam, kuota Anda tetap aman terkunci.',
      pointerFn: (lt, isP) => {
        const mp = easeOutCubic(prog(lt, 2.1, 0.8))
        const tap = prog(lt, 3.0, 0.65)
        return isP
          ? { u: lerp(0.55, 0.5, mp), v: lerp(0.58, 0.79, mp), tap }
          : { u: lerp(0.38, 0.26, mp), v: lerp(0.55, 0.74, mp), tap }
      },
    },
    {
      stepTag: 'LANGKAH 6 · E-TICKET PDF EMAIL & AMBIL RACE PACK',
      badge: '06 · PAID & RACE PACK',
      headline: 'E-Ticket Terbit · Siap Lomba!',
      sub: 'Nomor BIB & E-Ticket PDF masuk ke email. Bawa ke JTOWN saat pengambilan Race Pack.',
      urlPath: '/e-ticket',
      screenA: 's6a',
      screenB: 's6b',
      scrollA: (lt) => easeInOutSine(prog(lt, 0.3, 1.8)) * 0.55,
      scrollB: (lt) => easeInOutSine(prog(lt, 2.35, 2.1)) * 0.92,
      crossfade: (lt) => prog(lt, 2.05, 0.45),
      activeStepFn: (lt) => (lt < 1.5 ? 0 : lt < 2.9 ? 1 : 2),
      checklist: [
        'Email E-Ticket + lampiran PDF terkirim ke Inbox Pemesan',
        'Download E-Ticket (PNG/PDF) berisi QR & Nomor BIB resmi',
        'Ambil Race Pack KHUSUS Sabtu, 23 Jan 2027 (10.00–20.00 WIB)',
      ],
      takeaway: 'Wajib bawa E-Ticket + KTP asli pada Sabtu 23 Jan 2027 (Tutup saat Hari-H Minggu).',
      pointerFn: (lt, isP) => {
        if (lt >= 2.2) return null
        const mp = easeOutCubic(prog(lt, 0.55, 0.75))
        const tap = prog(lt, 1.4, 0.6)
        return isP
          ? { u: lerp(0.45, 0.48, mp), v: lerp(0.38, 0.24, mp), tap }
          : { u: lerp(0.32, 0.16, mp), v: lerp(0.35, 0.21, mp), tap }
      },
    },
  ]

  function renderWebScene(W, H, stepIdx, lt) {
    const isP = H > W
    const sc = SCENES[stepIdx]
    drawBackdrop(W, H, stepIdx * 5 + lt, isP ? 0.5 : 0.68, isP ? 0.45 : 0.42)

    const { padX, innerW, stageTop } = drawTopHud(W, H, stepIdx, sc.stepTag)
    const pEnter = easeOutExpo(prog(lt, 0.04, 0.5))

    const imgA = assets[`${isP ? 'mob' : 'desk'}_${sc.screenA}`]
    const imgB = sc.screenB ? assets[`${isP ? 'mob' : 'desk'}_${sc.screenB}`] : null
    const cf = sc.crossfade(lt)
    const sA = sc.scrollA(lt)
    const sB = sc.scrollB(lt)
    const pointer = sc.pointerFn(lt, isP)
    const activeItem = sc.activeStepFn(lt)

    if (!isP) {
      // 16:9 DESKTOP LAYOUT: Left Instruction Rail + Right Live Desktop Chrome Window
      const railW = 472
      const browserX = padX + railW + 34
      const browserW = innerW - railW - 34
      const stageH = H - stageTop - 42

      // Left Instruction Panel
      ctx.save()
      ctx.globalAlpha = clamp(pEnter * 1.8, 0, 1)
      const slideX = (1 - pEnter) * -24
      drawPill(padX + slideX, stageTop + 6, sc.badge, {
        bg: 'rgba(74, 222, 128, 0.16)',
        border: '#4ade80',
        color: '#4ade80',
        fontSize: 15,
        padX: 14,
        padY: 6,
      })

      drawWrappedText(sc.headline, padX + slideX, stageTop + 86, railW, 44, 800, 36, '#ffffff', 2)
      drawWrappedText(sc.sub, padX + slideX, stageTop + 168, railW, 28, 500, 19, '#bbf7d0', 3)

      // 3-step live action checklist synced to current scene
      sc.checklist.forEach((item, idx) => {
        const cy = stageTop + 266 + idx * 144
        const state = idx < activeItem ? 'done' : idx === activeItem ? 'active' : 'todo'
        const cardBg = state === 'active' ? 'rgba(74, 222, 128, 0.14)' : 'rgba(5, 38, 27, 0.82)'
        const cardBorder = state === 'active' ? '#4ade80' : state === 'done' ? 'rgba(52, 211, 153, 0.45)' : 'rgba(255,255,255,0.14)'
        fillCard(padX + slideX, cy, railW, 122, 14, cardBg, cardBorder, state === 'active' ? 2 : 1.4)
        drawCheckCircle(padX + slideX + 34, cy + 61, 16, state)
        drawWrappedText(item, padX + slideX + 66, cy + 50, railW - 86, 27, state === 'active' ? 700 : 600, 19, '#ffffff', 3)
      })

      // Bottom takeaway banner on rail
      const takeY = stageTop + stageH - 122
      fillCard(padX + slideX, takeY, railW, 118, 14, '#05261b', 'rgba(74, 222, 128, 0.4)', 1.5)
      drawFitText('CATATAN PENTING PEMBELI', padX + slideX + 20, takeY + 28, railW - 40, 700, 13, '#4ade80', 'left', MONO)
      drawWrappedText(sc.takeaway, padX + slideX + 20, takeY + 58, railW - 40, 25, 600, 17, '#ecfdf5', 3)
      ctx.restore()

      // Right Genuine Web Chrome Window
      const bSlide = (1 - pEnter) * 28
      renderDesktopBrowser(
        browserX,
        stageTop + 4 + bSlide,
        browserW,
        stageH - 6,
        sc.urlPath,
        imgA,
        imgB,
        cf,
        sA,
        sB,
        pointer,
      )
    } else {
      // 9:16 REELS LAYOUT: Headline + Center Realistic Smartphone Screen + Bottom Takeaway Bar
      ctx.save()
      ctx.globalAlpha = clamp(pEnter * 1.8, 0, 1)
      drawFitText(sc.headline, padX, stageTop + 34, innerW, 800, 36, '#ffffff', 'left', FONT)
      drawWrappedText(sc.sub, padX, stageTop + 72, innerW, 28, 500, 20, '#bbf7d0', 2)
      ctx.restore()

      const phoneW = 684
      const phoneX = (W - phoneW) / 2
      const phoneY = stageTop + 126
      const bottomY = H - 144
      const phoneH = bottomY - phoneY - 22

      renderSmartphoneBrowser(phoneX, phoneY, phoneW, phoneH, sc.urlPath, imgA, imgB, cf, sA, sB, pointer)

      // Bottom Instruction Takeaway Pill
      fillCard(padX, bottomY, innerW, 108, 16, '#05261b', '#4ade80', 2)
      drawCheckCircle(padX + 42, bottomY + 54, 18, 'active')
      drawWrappedText(sc.takeaway, padX + 78, bottomY + 46, innerW - 102, 30, 700, 22, '#ffffff', 2)
    }
  }

  // Smooth Diagonal Emerald Transition Wipe between scenes
  function drawWipeTransition(W, H, t, cutTime) {
    const dur = 0.36
    const rel = (t - (cutTime - dur / 2)) / dur
    if (rel <= 0 || rel >= 1) return
    const p = easeInOutQuart(rel)
    const bandW = W * 0.42
    const x = lerp(-bandW - 200, W + 200, p)

    ctx.save()
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x + bandW, 0)
    ctx.lineTo(x + bandW - H * 0.28, H)
    ctx.lineTo(x - H * 0.28, H)
    ctx.closePath()
    const g = ctx.createLinearGradient(x, 0, x + bandW, 0)
    g.addColorStop(0, '#04291d')
    g.addColorStop(0.5, '#0d6e42')
    g.addColorStop(1, '#4ade80')
    ctx.fillStyle = g
    ctx.fill()
    ctx.restore()
  }

  // Master Frame Renderer for ANY timestamp `t` in [0, 30.0]
  function renderFrame(t) {
    const W = canvas.width
    const H = canvas.height
    ctx.clearRect(0, 0, W, H)

    let stepIdx = 5
    let lt = t - SCENE_CUTS[4]
    if (t < SCENE_CUTS[0]) {
      stepIdx = 0
      lt = t
    } else if (t < SCENE_CUTS[1]) {
      stepIdx = 1
      lt = t - SCENE_CUTS[0]
    } else if (t < SCENE_CUTS[2]) {
      stepIdx = 2
      lt = t - SCENE_CUTS[1]
    } else if (t < SCENE_CUTS[3]) {
      stepIdx = 3
      lt = t - SCENE_CUTS[2]
    } else if (t < SCENE_CUTS[4]) {
      stepIdx = 4
      lt = t - SCENE_CUTS[3]
    }

    renderWebScene(W, H, stepIdx, Math.max(0, lt))

    SCENE_CUTS.forEach((cut) => drawWipeTransition(W, H, t, cut))

    // Bottom 5px kinetic progress bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.fillRect(0, H - 5, W, 5)
    ctx.fillStyle = '#4ade80'
    ctx.fillRect(0, H - 5, W * clamp(t / TOTAL_DURATION, 0, 1), 5)

    if (t < 0.28) {
      ctx.fillStyle = `rgba(2, 21, 14, ${1 - t / 0.28})`
      ctx.fillRect(0, 0, W, H)
    }
  }

  // =========================================================================
  // PROCEDURAL WEB AUDIO API SOUNDTRACK + SFX ENGINE (124 BPM SPORTS PULSE)
  // =========================================================================
  function buildSoundtrack(audioCtx, destNode, startOffsetSec = 0) {
    const master = audioCtx.createGain()
    master.gain.value = 0.4
    master.connect(destNode)

    const now = audioCtx.currentTime
    const beatDur = 60 / 124
    const totalBeats = Math.ceil(TOTAL_DURATION / beatDur)

    const scheduleKick = (at) => {
      if (at < 0) return
      const osc = audioCtx.createOscillator()
      const g = audioCtx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(145, now + at)
      osc.frequency.exponentialRampToValueAtTime(42, now + at + 0.13)
      g.gain.setValueAtTime(0.6, now + at)
      g.gain.exponentialRampToValueAtTime(0.001, now + at + 0.16)
      osc.connect(g)
      g.connect(master)
      osc.start(now + at)
      osc.stop(now + at + 0.17)
    }

    const noiseLen = Math.floor(audioCtx.sampleRate * 0.05)
    const noiseBuf = audioCtx.createBuffer(1, noiseLen, audioCtx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1

    const scheduleHat = (at, vol = 0.08) => {
      if (at < 0) return
      const src = audioCtx.createBufferSource()
      src.buffer = noiseBuf
      const hp = audioCtx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 7200
      const g = audioCtx.createGain()
      g.gain.setValueAtTime(vol, now + at)
      g.gain.exponentialRampToValueAtTime(0.001, now + at + 0.045)
      src.connect(hp)
      hp.connect(g)
      g.connect(master)
      src.start(now + at)
    }

    const chords = [
      [293.66, 349.23, 440.0, 587.33],
      [233.08, 293.66, 349.23, 466.16],
      [261.63, 329.63, 392.0, 523.25],
      [349.23, 440.0, 523.25, 659.25],
    ]
    const scheduleChord = (at, freqs, dur) => {
      if (at + dur < 0) return
      const safeAt = Math.max(0, at)
      const lp = audioCtx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(1400, now + safeAt)
      lp.frequency.exponentialRampToValueAtTime(2400, now + safeAt + dur * 0.5)
      const g = audioCtx.createGain()
      g.gain.setValueAtTime(0.001, now + safeAt)
      g.gain.linearRampToValueAtTime(0.08, now + safeAt + 0.14)
      g.gain.exponentialRampToValueAtTime(0.001, now + Math.max(safeAt + 0.2, at + dur))
      lp.connect(g)
      g.connect(master)
      freqs.forEach((f) => {
        const osc = audioCtx.createOscillator()
        osc.type = 'triangle'
        osc.frequency.value = f
        osc.connect(lp)
        osc.start(now + safeAt)
        osc.stop(now + Math.max(safeAt + 0.22, at + dur + 0.05))
      })
    }

    const scheduleWhoosh = (at) => {
      if (at < 0) return
      const wLen = Math.floor(audioCtx.sampleRate * 0.35)
      const wBuf = audioCtx.createBuffer(1, wLen, audioCtx.sampleRate)
      const d = wBuf.getChannelData(0)
      for (let i = 0; i < wLen; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((i / wLen) * Math.PI)
      const src = audioCtx.createBufferSource()
      src.buffer = wBuf
      const bp = audioCtx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(320, now + at)
      bp.frequency.exponentialRampToValueAtTime(2600, now + at + 0.32)
      const g = audioCtx.createGain()
      g.gain.value = 0.24
      src.connect(bp)
      bp.connect(g)
      g.connect(master)
      src.start(now + at)
    }

    const scheduleChime = (at, baseFreq = 587.33) => {
      if (at < 0) return
      ;[baseFreq, baseFreq * 1.25, baseFreq * 1.5].forEach((f, idx) => {
        const osc = audioCtx.createOscillator()
        const g = audioCtx.createGain()
        osc.type = 'sine'
        osc.frequency.value = f
        g.gain.setValueAtTime(0.001, now + at + idx * 0.06)
        g.gain.linearRampToValueAtTime(0.14, now + at + idx * 0.06 + 0.02)
        g.gain.exponentialRampToValueAtTime(0.001, now + at + idx * 0.06 + 0.65)
        osc.connect(g)
        g.connect(master)
        osc.start(now + at + idx * 0.06)
        osc.stop(now + at + idx * 0.06 + 0.7)
      })
    }

    for (let b = 0; b < totalBeats; b++) {
      const tBeat = b * beatDur - startOffsetSec
      if (b * beatDur > TOTAL_DURATION - 0.8) break
      scheduleKick(tBeat)
      scheduleHat(tBeat + beatDur * 0.5, 0.08)
      if (b % 4 === 0) {
        const chord = chords[Math.floor(b / 4) % chords.length]
        scheduleChord(tBeat, chord, beatDur * 3.9)
      }
    }

    SCENE_CUTS.forEach((cut) => scheduleWhoosh(cut - 0.2 - startOffsetSec))
    scheduleChime(19.7 - startOffsetSec, 587.33) // Proof uploaded & kuota timer stopped
    scheduleChime(25.55 - startOffsetSec, 659.25) // PAID / BIB & E-Ticket PDF issued

    return master
  }

  let liveAudioCtx = null
  function stopLiveAudio() {
    if (liveAudioCtx) {
      try {
        liveAudioCtx.close()
      } catch {}
      liveAudioCtx = null
    }
  }
  function startLiveAudio(fromSec) {
    stopLiveAudio()
    if (audioMuted || isExporting) return
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    try {
      liveAudioCtx = new AC()
      if (liveAudioCtx.state === 'suspended') {
        liveAudioCtx.resume().catch(() => {})
      }
      buildSoundtrack(liveAudioCtx, liveAudioCtx.destination, fromSec)
    } catch {}
  }

  function updateUiControls() {
    scrubber.value = currentTime.toFixed(2)
    timeCurrentEl.textContent = `${currentTime.toFixed(1).padStart(4, '0')}s`
    btnPlayPause.textContent = isPlaying ? 'Pause' : 'Putar'
    let activeIdx = 5
    for (let i = 0; i < SCENE_CUTS.length; i++) {
      if (currentTime < SCENE_CUTS[i]) {
        activeIdx = i
        break
      }
    }
    markerButtons.forEach((btn, i) => btn.classList.toggle('active', i === activeIdx))
  }

  function setAspectRatio(mode) {
    aspectMode = mode === '9:16' ? '9:16' : '16:9'
    if (aspectMode === '9:16') {
      canvas.width = 1080
      canvas.height = 1920
      canvasFrame.classList.remove('ratio-16-9')
      canvasFrame.classList.add('ratio-9-16')
    } else {
      canvas.width = 1920
      canvas.height = 1080
      canvasFrame.classList.remove('ratio-9-16')
      canvasFrame.classList.add('ratio-16-9')
    }
    btnRatio169.classList.toggle('active', aspectMode === '16:9')
    btnRatio916.classList.toggle('active', aspectMode === '9:16')
    renderFrame(currentTime)
  }

  function tick(ts) {
    if (lastFrameTs === null) lastFrameTs = ts
    const dt = Math.min(0.1, (ts - lastFrameTs) / 1000)
    lastFrameTs = ts

    if (isPlaying && !isExporting) {
      currentTime += dt
      if (currentTime >= TOTAL_DURATION) {
        currentTime = 0
        if (liveAudioCtx) startLiveAudio(0)
      }
      renderFrame(currentTime)
      updateUiControls()
    }
    rafId = requestAnimationFrame(tick)
  }

  function pickSupportedMimeType() {
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ]
    for (const mime of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
        return mime
      }
    }
    return ''
  }

  async function exportThirtySecondVideo({ autoDownload = true } = {}) {
    if (isExporting) return null
    const mimeType = pickSupportedMimeType()
    if (!mimeType) {
      alert('Browser Anda tidak mendukung MediaRecorder export. Gunakan Google Chrome atau Edge terbaru.')
      return null
    }

    isExporting = true
    isPlaying = false
    stopLiveAudio()
    btnExport.disabled = true
    exportOverlay.classList.remove('hidden')
    exportTitle.textContent = `Merender Video ${aspectMode} (30.0 Detik)...`
    exportSub.textContent = `Format: ${mimeType.includes('mp4') ? 'MP4 (H.264 + AAC)' : 'WebM (VP9 + Opus)'} · Mohon tunggu 30 detik.`
    exportBarFill.style.width = '0%'
    exportPct.textContent = '0% · 00.0s / 30.0s'

    const videoStream = canvas.captureStream(30)
    let exportAudioCtx = null
    const tracks = [...videoStream.getVideoTracks()]

    if (!audioMuted) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext
        exportAudioCtx = new AC()
        if (exportAudioCtx.state === 'suspended') await exportAudioCtx.resume()
        const dest = exportAudioCtx.createMediaStreamDestination()
        buildSoundtrack(exportAudioCtx, dest, 0)
        tracks.push(...dest.stream.getAudioTracks())
      } catch {}
    }

    const combinedStream = new MediaStream(tracks)
    const chunks = []
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 8_000_000,
      audioBitsPerSecond: 128_000,
    })

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data)
    }

    const stoppedPromise = new Promise((resolve) => {
      recorder.onstop = () => resolve()
    })

    renderFrame(0)
    recorder.start(250)

    const t0 = performance.now()
    await new Promise((resolve) => {
      const stepExport = (now) => {
        const elapsed = (now - t0) / 1000
        const clamped = Math.min(TOTAL_DURATION, elapsed)
        currentTime = clamped
        renderFrame(clamped)
        const pct = Math.min(100, Math.round((clamped / TOTAL_DURATION) * 100))
        exportBarFill.style.width = `${pct}%`
        exportPct.textContent = `${pct}% · ${clamped.toFixed(1).padStart(4, '0')}s / 30.0s`
        updateUiControls()

        if (elapsed < TOTAL_DURATION) {
          requestAnimationFrame(stepExport)
        } else {
          resolve()
        }
      }
      requestAnimationFrame(stepExport)
    })

    recorder.stop()
    await stoppedPromise
    if (exportAudioCtx) {
      try {
        await exportAudioCtx.close()
      } catch {}
    }

    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm'
    const blob = new Blob(chunks, { type: mimeType })
    const ratioSlug = aspectMode === '9:16' ? '9x16-Reels' : '16x9-FullHD'
    const filename = `JTOWN-Superhero-Run-2027-Panduan-Web-30s-${ratioSlug}.${ext}`

    if (autoDownload) {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    }

    exportOverlay.classList.add('hidden')
    btnExport.disabled = false
    isExporting = false
    isPlaying = true
    currentTime = 0
    lastFrameTs = null
    return { blob, filename, mimeType, ext }
  }

  btnPlayPause.addEventListener('click', () => {
    if (isExporting) return
    isPlaying = !isPlaying
    lastFrameTs = null
    if (isPlaying) {
      startLiveAudio(currentTime)
    } else {
      stopLiveAudio()
    }
    updateUiControls()
  })

  btnReplay.addEventListener('click', () => {
    if (isExporting) return
    currentTime = 0
    isPlaying = true
    lastFrameTs = null
    renderFrame(0)
    startLiveAudio(0)
    updateUiControls()
  })

  btnMute.addEventListener('click', () => {
    audioMuted = !audioMuted
    btnMute.textContent = audioMuted ? 'Audio: Nonaktif' : 'Audio: Aktif'
    if (audioMuted) {
      stopLiveAudio()
    } else if (isPlaying && !isExporting) {
      startLiveAudio(currentTime)
    }
  })

  btnRatio169.addEventListener('click', () => !isExporting && setAspectRatio('16:9'))
  btnRatio916.addEventListener('click', () => !isExporting && setAspectRatio('9:16'))
  btnExport.addEventListener('click', () => exportThirtySecondVideo({ autoDownload: true }))

  scrubber.addEventListener('input', () => {
    if (isExporting) return
    currentTime = clamp(Number(scrubber.value) || 0, 0, TOTAL_DURATION)
    renderFrame(currentTime)
    updateUiControls()
    if (isPlaying && !audioMuted) startLiveAudio(currentTime)
  })

  markerButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isExporting) return
      currentTime = clamp(Number(btn.dataset.time) || 0, 0, TOTAL_DURATION)
      renderFrame(currentTime)
      updateUiControls()
      if (isPlaying && !audioMuted) startLiveAudio(currentTime)
    })
  })

  window.__JTOWN_MG__ = {
    ready: Promise.all(assetPromises),
    seekTo(sec) {
      isPlaying = false
      stopLiveAudio()
      currentTime = clamp(Number(sec) || 0, 0, TOTAL_DURATION)
      renderFrame(currentTime)
      updateUiControls()
    },
    setAspect: setAspectRatio,
    getCanvasDataUrl() {
      return canvas.toDataURL('image/png')
    },
    async exportBase64() {
      const res = await exportThirtySecondVideo({ autoDownload: false })
      if (!res) return null
      const buf = await res.blob.arrayBuffer()
      const bytes = new Uint8Array(buf)
      let bin = ''
      const chunk = 0x8000
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
      }
      return { filename: res.filename, mimeType: res.mimeType, ext: res.ext, base64: btoa(bin) }
    },
  }

  Promise.all(assetPromises).then(() => {
    renderFrame(0)
    updateUiControls()
    rafId = requestAnimationFrame(tick)
  })
})()
