(() => {
  'use strict'

  const TOTAL_DURATION = 30.0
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

  // Preload official event artworks
  const assets = {
    hero: new Image(),
    finish: new Image(),
    kiddash: new Image(),
  }
  const assetLoaded = { hero: false, finish: false, kiddash: false }
  const assetPromises = [
    ['hero', '/images/superhero-hero.jpg'],
    ['finish', '/images/superhero-finish.jpg'],
    ['kiddash', '/images/superhero-kiddash.jpg'],
  ].map(([key, src]) => {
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
  const easeInOutQuart = (x) => (x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2)
  const easeOutBack = (x) => {
    const c1 = 1.70158
    const c3 = c1 + 1
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
  }

  // Deterministic 21x21 QR matrix identical to the web app
  function generateQrMatrix(payload) {
    const size = 21
    const m = Array.from({ length: size }, () => Array(size).fill(false))
    const finder = (sr, sc) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const border = r === 0 || r === 6 || c === 0 || c === 6
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4
          m[sr + r][sc + c] = border || center
        }
      }
    }
    finder(0, 0)
    finder(0, size - 7)
    finder(size - 7, 0)
    let h = 2166136261
    for (let i = 0; i < payload.length; i++) {
      h ^= payload.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if ((r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8)) continue
        m[r][c] = (((h >>> ((r * 7 + c) % 24)) ^ (r * 3 + c * 5)) & 1) === 1
      }
    }
    return m
  }
  const DEMO_QR = generateQrMatrix('JTOWN2027|BOOK:JTR-8K4M2P|ETK:ETK-710015-01|BIB:FR-1001')

  // Deterministic ambient floating particles
  const PARTICLES = Array.from({ length: 42 }, (_, i) => {
    const seed = Math.sin(i * 127.1 + 311.7) * 43758.5453
    const frac = (n) => n - Math.floor(n)
    return {
      x: frac(seed),
      y: frac(Math.sin(i * 269.5 + 183.3) * 43758.5453),
      r: 1.5 + frac(Math.sin(i * 419.2) * 12345.6) * 3.5,
      speed: 0.015 + frac(Math.sin(i * 93.7) * 9876.5) * 0.03,
      alpha: 0.14 + frac(Math.sin(i * 51.3) * 5432.1) * 0.28,
    }
  })

  // --- Drawing Helpers ---
  function roundRect(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2)
    ctx.beginPath()
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
    ctx.closePath()
  }

  function drawCoverImage(img, x, y, w, h, zoom = 1, panX = 0, panY = 0) {
    if (!img || !img.naturalWidth) return
    const imgRatio = img.naturalWidth / img.naturalHeight
    const boxRatio = w / h
    let drawW = w
    let drawH = h
    if (imgRatio > boxRatio) {
      drawH = h * zoom
      drawW = drawH * imgRatio
    } else {
      drawW = w * zoom
      drawH = drawW / imgRatio
    }
    const dx = x + (w - drawW) / 2 + panX
    const dy = y + (h - drawH) / 2 + panY
    ctx.drawImage(img, dx, dy, drawW, drawH)
  }

  function drawBackdrop(W, H, t, glowX = 0.5, glowY = 0.35) {
    const bg = ctx.createRadialGradient(
      W * glowX,
      H * glowY,
      20,
      W * 0.5,
      H * 0.5,
      Math.max(W, H) * 0.85,
    )
    bg.addColorStop(0, '#0a4a31')
    bg.addColorStop(0.48, '#04291d')
    bg.addColorStop(1, '#02150e')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // Subtle precision architectural grid
    ctx.save()
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.045)'
    ctx.lineWidth = 1
    const step = W > H ? 96 : 80
    const shiftX = (t * 14) % step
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

    // Kinetic floating emerald bokeh particles
    ctx.save()
    for (const p of PARTICLES) {
      const py = ((p.y - t * p.speed) % 1 + 1) % 1
      const px = ((p.x + Math.sin(t * 0.8 + p.y * 10) * 0.012) % 1 + 1) % 1
      ctx.fillStyle = `rgba(134, 239, 172, ${p.alpha})`
      ctx.beginPath()
      ctx.arc(px * W, py * H, p.r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  function drawSpeedStreaks(W, H, t, intensity = 1) {
    ctx.save()
    ctx.globalAlpha = 0.14 * intensity
    ctx.strokeStyle = '#4ade80'
    for (let i = 0; i < 9; i++) {
      const offset = ((t * 480 + i * 260) % (W + H)) - H * 0.5
      ctx.lineWidth = i % 3 === 0 ? 3 : 1.5
      ctx.beginPath()
      ctx.moveTo(offset, 0)
      ctx.lineTo(offset - H * 0.45, H)
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawPill(x, y, text, opts = {}) {
    const {
      bg = 'rgba(74, 222, 128, 0.16)',
      border = 'rgba(74, 222, 128, 0.5)',
      color = '#86efac',
      fontSize = 22,
      padX = 22,
      padY = 11,
      centered = false,
      font = FONT,
    } = opts
    ctx.save()
    ctx.font = `700 ${fontSize}px ${font}`
    const tw = ctx.measureText(text).width
    const w = tw + padX * 2
    const h = fontSize + padY * 2
    const rx = centered ? x - w / 2 : x
    roundRect(rx, y, w, h, h / 2)
    ctx.fillStyle = bg
    ctx.fill()
    if (border) {
      ctx.strokeStyle = border
      ctx.lineWidth = 1.8
      ctx.stroke()
    }
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(text, rx + padX, y + h / 2 + 1)
    ctx.restore()
    return { w, h }
  }

  function drawClippedLine(text, x, y, fontStr, color, p, align = 'left', offsetPx = 70) {
    const e = easeOutExpo(p)
    ctx.save()
    ctx.font = fontStr
    ctx.textAlign = align
    ctx.textBaseline = 'alphabetic'
    const sizeMatch = fontStr.match(/(\d+(?:\.\d+)?)px/)
    const fs = sizeMatch ? Number(sizeMatch[1]) : 48
    const clipTop = y - fs * 1.05
    const clipH = fs * 1.35
    ctx.beginPath()
    ctx.rect(0, clipTop, canvas.width, clipH)
    ctx.clip()
    ctx.globalAlpha = clamp(p * 2.2, 0, 1)
    ctx.fillStyle = color
    ctx.fillText(text, x, y + (1 - e) * offsetPx)
    ctx.restore()
  }

  // =========================================================================
  // SCENE 1 (0.0s - 5.2s): KINETIC HERO OPENING
  // =========================================================================
  function renderScene1(W, H, t) {
    const isP = H > W
    const lt = clamp(t, 0, 5.5)
    drawBackdrop(W, H, lt, isP ? 0.5 : 0.72, 0.42)

    // Hero artwork panel with Ken Burns zoom
    const imgP = easeOutExpo(prog(lt, 0.25, 1.3))
    const kenBurns = 1.18 - clamp(lt / 5.5, 0, 1) * 0.14
    ctx.save()
    if (!isP) {
      const imgX = W * 0.45 + (1 - imgP) * 90
      const imgW = W * 0.55
      ctx.beginPath()
      ctx.moveTo(imgX + 110, 0)
      ctx.lineTo(W, 0)
      ctx.lineTo(W, H)
      ctx.lineTo(imgX - 30, H)
      ctx.closePath()
      ctx.clip()
      ctx.globalAlpha = imgP * 0.92
      if (assetLoaded.hero) {
        drawCoverImage(assets.hero, imgX - 40, 0, imgW + 80, H, kenBurns, 0, 0)
      }
      const grad = ctx.createLinearGradient(imgX - 30, 0, imgX + 340, 0)
      grad.addColorStop(0, 'rgba(4, 41, 29, 0.95)')
      grad.addColorStop(0.55, 'rgba(4, 41, 29, 0.25)')
      grad.addColorStop(1, 'rgba(4, 41, 29, 0.15)')
      ctx.fillStyle = grad
      ctx.fillRect(imgX - 40, 0, imgW + 80, H)
    } else {
      const imgY = 120 + (1 - imgP) * 60
      const imgH = H * 0.44
      roundRect(64, imgY, W - 128, imgH, 32)
      ctx.clip()
      ctx.globalAlpha = imgP * 0.95
      if (assetLoaded.hero) {
        drawCoverImage(assets.hero, 64, imgY, W - 128, imgH, kenBurns)
      }
      const grad = ctx.createLinearGradient(0, imgY + imgH * 0.5, 0, imgY + imgH)
      grad.addColorStop(0, 'rgba(4, 41, 29, 0.05)')
      grad.addColorStop(1, 'rgba(4, 41, 29, 0.85)')
      ctx.fillStyle = grad
      ctx.fillRect(64, imgY, W - 128, imgH)
    }
    ctx.restore()

    drawSpeedStreaks(W, H, lt, 0.9)

    // Kinetic Typography Block
    const tx = isP ? 76 : 112
    const baseY = isP ? H * 0.64 : 332

    // Top Badge (generous gap above 124px display headline)
    const bP = easeOutExpo(prog(lt, 0.35, 0.7))
    ctx.save()
    ctx.globalAlpha = bP
    drawPill(tx, baseY - (isP ? 164 : 170) + (1 - bP) * 20, 'OFFICIAL FUN RUN EVENT 2027', {
      fontSize: isP ? 22 : 20,
      bg: 'rgba(74, 222, 128, 0.16)',
      border: 'rgba(74, 222, 128, 0.55)',
      color: '#86efac',
    })
    ctx.restore()

    // Display Title Slam
    const titleSize = isP ? 106 : 120
    const lineGap = isP ? 110 : 120
    drawClippedLine('JTOWN', tx, baseY, `900 ${titleSize}px ${FONT}`, '#ffffff', prog(lt, 0.55, 0.75))
    drawClippedLine(
      'SUPERHERO',
      tx,
      baseY + lineGap,
      `900 ${titleSize}px ${FONT}`,
      '#4ade80',
      prog(lt, 0.78, 0.78),
    )
    drawClippedLine(
      'RUN 2027',
      tx,
      baseY + lineGap * 2,
      `900 ${titleSize}px ${FONT}`,
      '#ffffff',
      prog(lt, 1.0, 0.8),
    )

    // Glowing accent bar sweep
    const barP = easeOutExpo(prog(lt, 1.35, 0.75))
    const barY = baseY + lineGap * 2 + (isP ? 34 : 34)
    const barW = (isP ? 460 : 500) * barP
    const barGrad = ctx.createLinearGradient(tx, barY, tx + 500, barY)
    barGrad.addColorStop(0, '#4ade80')
    barGrad.addColorStop(1, '#10b981')
    roundRect(tx, barY, barW, 8, 4)
    ctx.fillStyle = barGrad
    ctx.fill()

    // Tagline (2 crisp lines staying cleanly inside the dark emerald panel)
    const tagP = easeOutCubic(prog(lt, 1.65, 0.8))
    ctx.save()
    ctx.globalAlpha = tagP
    ctx.fillStyle = '#d1fae5'
    ctx.font = `600 ${isP ? 28 : 26}px ${FONT}`
    ctx.fillText('Semangat Pahlawan di Lintasan,', tx, barY + 52 + (1 - tagP) * 18)
    ctx.fillStyle = '#86efac'
    ctx.fillText('Lari Nyaman Tanpa Kostum Khusus!', tx, barY + 88 + (1 - tagP) * 18)
    ctx.restore()

    const metaP = easeOutBack(prog(lt, 2.05, 0.85))
    ctx.save()
    ctx.globalAlpha = clamp(prog(lt, 2.05, 0.45), 0, 1)
    const metaY = barY + 120 + (1 - metaP) * 28
    const metaW = isP ? W - 152 : 660
    const metaH = isP ? 148 : 112
    roundRect(tx, metaY, metaW, metaH, 20)
    ctx.fillStyle = 'rgba(4, 34, 24, 0.88)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.35)'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = '#4ade80'
    ctx.font = `800 ${isP ? 22 : 20}px ${FONT}`
    ctx.fillText('MINGGU, 24 JANUARI 2027  ·  05.30 – 10.30 WIB', tx + 28, metaY + 42)
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 ${isP ? 28 : 26}px ${FONT}`
    ctx.fillText('JTOWN Food & Entertainment Center', tx + 28, metaY + 84)
    if (isP) {
      ctx.fillStyle = '#9ec5b2'
      ctx.font = `600 22px ${FONT}`
      ctx.fillText('Fun Run 5K (Dewasa)  ·  Kids Dash 1K (Anak-anak)', tx + 28, metaY + 122)
    }
    ctx.restore()
  }

  // =========================================================================
  // SCENE 2 (5.2s - 10.6s): DUAL RACE CATEGORIES (FUN RUN 5K & KIDS DASH 1K)
  // =========================================================================
  function renderScene2(W, H, lt) {
    const isP = H > W
    drawBackdrop(W, H, lt + 5.2, 0.5, 0.25)
    drawSpeedStreaks(W, H, lt + 5.2, 0.5)

    const padX = isP ? 64 : 100
    const headP = easeOutExpo(prog(lt, 0.1, 0.7))

    ctx.save()
    ctx.globalAlpha = headP
    drawPill(padX, isP ? 88 : 66, 'DUA KATEGORI LARI RESMI', {
      fontSize: isP ? 20 : 18,
    })
    ctx.restore()

    drawClippedLine(
      'Pilih Kategori Lari Pahlawanmu',
      padX,
      isP ? 205 : 172,
      `800 ${isP ? 56 : 62}px ${FONT}`,
      '#ffffff',
      prog(lt, 0.2, 0.75),
    )

    const cards = [
      {
        title: 'FUN RUN 5K',
        sub: 'Kategori Dewasa & Umum',
        kmTarget: 5.0,
        price: 'Rp 155.000',
        normal: 'Normal Rp 225.000',
        badge: 'EARLY BIRD',
        meta: 'Flag Off 06.00 WIB · Kuota 200 Peserta',
        perks: ['Jersey Resmi Dry-Fit', 'Medali Finisher', 'Nomor BIB & 2 Pos Hidrasi'],
        imgKey: 'finish',
        accent: '#4ade80',
        delay: 0.45,
      },
      {
        title: 'KIDS DASH 1K',
        sub: 'Kategori Anak-anak (Usia 5–12 Thn)',
        kmTarget: 1.0,
        price: 'Rp 105.000',
        normal: 'Normal Rp 150.000',
        badge: 'EARLY BIRD',
        meta: 'Flag Off 07.15 WIB · Kuota 100 Peserta',
        perks: ['Rute Aman 1K', 'Maskot Superhero', 'Jersey Anak & Medali Finisher'],
        imgKey: 'kiddash',
        accent: '#fbbf24',
        delay: 0.85,
      },
    ]

    const cardW = isP ? W - padX * 2 : (W - padX * 2 - 44) / 2
    const cardH = isP ? 685 : 690
    const startY = isP ? 255 : 225

    cards.forEach((c, idx) => {
      const cp = easeOutExpo(prog(lt, c.delay, 0.9))
      const cx = isP ? padX : padX + idx * (cardW + 44)
      const cy = isP ? startY + idx * (cardH + 38) : startY
      const slideY = (1 - cp) * 75

      ctx.save()
      ctx.globalAlpha = clamp(cp * 1.4, 0, 1)
      ctx.translate(0, slideY)

      // Outer Card
      roundRect(cx, cy, cardW, cardH, 28)
      ctx.fillStyle = '#062e20'
      ctx.fill()
      ctx.strokeStyle = idx === 0 ? 'rgba(74, 222, 128, 0.45)' : 'rgba(251, 191, 36, 0.45)'
      ctx.lineWidth = 2.5
      ctx.stroke()

      // Top Photo Area
      const photoH = isP ? 310 : 330
      ctx.save()
      roundRect(cx + 12, cy + 12, cardW - 24, photoH, 20)
      ctx.clip()
      if (assetLoaded[c.imgKey]) {
        const z = 1.14 - clamp((lt - c.delay) / 5, 0, 1) * 0.1
        drawCoverImage(assets[c.imgKey], cx + 12, cy + 12, cardW - 24, photoH, z)
      }
      const pGrad = ctx.createLinearGradient(0, cy + 12, 0, cy + 12 + photoH)
      pGrad.addColorStop(0, 'rgba(4, 30, 21, 0.12)')
      pGrad.addColorStop(1, 'rgba(4, 30, 21, 0.92)')
      ctx.fillStyle = pGrad
      ctx.fillRect(cx + 12, cy + 12, cardW - 24, photoH)
      ctx.restore()

      // Animated KM Odometer on top-right of photo
      const kmP = easeOutCubic(prog(lt, c.delay + 0.35, 1.3))
      const kmVal = (c.kmTarget * kmP).toFixed(1)
      drawPill(cx + cardW - 220, cy + 32, `${kmVal} KM`, {
        bg: 'rgba(2, 23, 16, 0.86)',
        border: c.accent,
        color: c.accent,
        fontSize: 30,
        padX: 22,
        padY: 10,
        font: MONO,
      })

      // Early Bird Badge on top-left
      drawPill(cx + 32, cy + 32, c.badge, {
        bg: c.accent,
        border: null,
        color: '#032016',
        fontSize: 18,
        padX: 18,
        padY: 8,
      })

      // Card Titles overlapping bottom of photo
      ctx.fillStyle = '#ffffff'
      ctx.font = `900 ${isP ? 46 : 48}px ${FONT}`
      ctx.fillText(c.title, cx + 34, cy + photoH - 22)

      ctx.fillStyle = '#d1fae5'
      ctx.font = `600 22px ${FONT}`
      ctx.fillText(c.sub, cx + 34, cy + photoH + 38)

      // Price Row
      const priceY = cy + photoH + 112
      ctx.fillStyle = c.accent
      ctx.font = `900 ${isP ? 52 : 54}px ${FONT}`
      ctx.fillText(c.price, cx + 34, priceY)

      const pw = ctx.measureText(c.price).width
      ctx.fillStyle = '#89b4a0'
      ctx.font = `600 22px ${FONT}`
      ctx.fillText(c.normal, cx + 52 + pw, priceY - 8)
      const nw = ctx.measureText(c.normal).width
      ctx.strokeStyle = '#89b4a0'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(cx + 50 + pw, priceY - 15)
      ctx.lineTo(cx + 54 + pw + nw, priceY - 15)
      ctx.stroke()

      // Quota & Flag Off info
      ctx.fillStyle = '#bbf7d0'
      ctx.font = `600 22px ${FONT}`
      ctx.fillText(c.meta, cx + 34, priceY + 46)

      // Perks Pill Row
      let px = cx + 34
      const py = priceY + 76
      c.perks.forEach((perk, pIdx) => {
        const pp = easeOutBack(prog(lt, c.delay + 0.8 + pIdx * 0.16, 0.55))
        ctx.save()
        ctx.globalAlpha = clamp(pp, 0, 1)
        const dim = drawPill(px, py + (1 - pp) * 14, perk, {
          bg: 'rgba(255, 255, 255, 0.08)',
          border: 'rgba(134, 239, 172, 0.25)',
          color: '#f0fdf4',
          fontSize: isP ? 18 : 17,
          padX: 16,
          padY: 9,
        })
        px += dim.w + 12
        ctx.restore()
      })

      // Animated Quota Fill Bar at bottom
      const barX = cx + 34
      const barY = cy + cardH - 42
      const barW = cardW - 68
      roundRect(barX, barY, barW, 12, 6)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)'
      ctx.fill()
      const fillP = easeOutExpo(prog(lt, c.delay + 0.5, 1.8))
      roundRect(barX, barY, barW * fillP * (idx === 0 ? 0.78 : 0.68), 12, 6)
      ctx.fillStyle = c.accent
      ctx.fill()

      ctx.restore()
    })

    // Bottom pricing wave ticker
    const footP = easeOutCubic(prog(lt, 1.5, 0.7))
    ctx.save()
    ctx.globalAlpha = footP
    const fy = H - (isP ? 110 : 96)
    roundRect(padX, fy, W - padX * 2, 56, 14)
    ctx.fillStyle = 'rgba(4, 34, 24, 0.86)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.3)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.fillStyle = '#86efac'
    ctx.font = `700 ${isP ? 20 : 21}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(
      'HARGA BERJENJANG OTOMATIS:   EARLY BIRD   →   PRESALE 1   →   PRESALE 2   →   REGULER',
      W / 2,
      fy + 28,
    )
    ctx.restore()
  }

  // =========================================================================
  // SCENE 3 (10.6s - 16.0s): ANIMATED ROUTE MAP & RACE PACK
  // =========================================================================
  function renderScene3(W, H, lt) {
    const isP = H > W
    drawBackdrop(W, H, lt + 10.6, 0.35, 0.55)

    const padX = isP ? 64 : 100
    drawPill(padX, isP ? 88 : 66, 'RUTE AMAN & RACE PACK EKSKLUSIF', {
      fontSize: isP ? 20 : 18,
    })
    drawClippedLine(
      'Lintasan Datar & Ramah Pemula',
      padX,
      isP ? 202 : 168,
      `800 ${isP ? 54 : 60}px ${FONT}`,
      '#ffffff',
      prog(lt, 0.15, 0.75),
    )

    // Route Map Container
    const mapX = padX
    const mapY = isP ? 245 : 216
    const mapW = isP ? W - padX * 2 : W * 0.54
    const mapH = isP ? 650 : 760

    const mapP = easeOutExpo(prog(lt, 0.25, 0.9))
    ctx.save()
    ctx.globalAlpha = mapP
    roundRect(mapX, mapY, mapW, mapH, 28)
    ctx.fillStyle = '#05281c'
    ctx.fill()
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.38)'
    ctx.lineWidth = 2
    ctx.stroke()

    // Subtle map grid inside container
    ctx.save()
    roundRect(mapX, mapY, mapW, mapH, 28)
    ctx.clip()
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.07)'
    ctx.lineWidth = 1
    for (let x = mapX; x < mapX + mapW; x += 56) {
      ctx.beginPath()
      ctx.moveTo(x, mapY)
      ctx.lineTo(x, mapY + mapH)
      ctx.stroke()
    }
    for (let y = mapY; y < mapY + mapH; y += 56) {
      ctx.beginPath()
      ctx.moveTo(mapX, y)
      ctx.lineTo(mapX + mapW, y)
      ctx.stroke()
    }
    ctx.restore()

    // Route Header inside map
    ctx.fillStyle = '#86efac'
    ctx.font = `700 20px ${FONT}`
    ctx.fillText('PETA RUTE FUN RUN 5K & KIDS DASH 1K', mapX + 34, mapY + 48)
    ctx.fillStyle = '#9ec5b2'
    ctx.font = `500 18px ${FONT}`
    ctx.fillText('JTOWN Boulevard Timur · 2 Pos Hidrasi · Tim Medis Siaga', mapX + 34, mapY + 78)

    // Define normalized loop waypoints inside map
    const pts = [
      { rx: 0.16, ry: 0.78, km: '0.0 KM', label: 'START · JTOWN' },
      { rx: 0.24, ry: 0.34, km: '1.5 KM', label: 'Boulevard Timur' },
      { rx: 0.56, ry: 0.24, km: '3.0 KM', label: 'Pos Hidrasi 1' },
      { rx: 0.84, ry: 0.45, km: '4.2 KM', label: 'Pos Hidrasi 2' },
      { rx: 0.72, ry: 0.78, km: '5.0 KM', label: 'FINIS · Plaza JTOWN' },
    ].map((pt) => ({
      ...pt,
      x: mapX + pt.rx * mapW,
      y: mapY + 80 + pt.ry * (mapH - 120),
    }))

    // Base faint track
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.16)'
    ctx.lineWidth = 14
    ctx.stroke()

    // Animated glowing route drawing
    const routeProgress = easeInOutQuart(prog(lt, 0.55, 3.2))
    const segLengths = []
    let totalLen = 0
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y)
      segLengths.push(len)
      totalLen += len
    }
    const targetDist = totalLen * routeProgress
    let acc = 0
    let headX = pts[0].x
    let headY = pts[0].y

    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 0; i < segLengths.length; i++) {
      const seg = segLengths[i]
      if (acc + seg <= targetDist) {
        ctx.lineTo(pts[i + 1].x, pts[i + 1].y)
        headX = pts[i + 1].x
        headY = pts[i + 1].y
        acc += seg
      } else if (targetDist > acc) {
        const f = (targetDist - acc) / seg
        headX = lerp(pts[i].x, pts[i + 1].x, f)
        headY = lerp(pts[i].y, pts[i + 1].y, f)
        ctx.lineTo(headX, headY)
        break
      }
    }
    ctx.shadowColor = '#4ade80'
    ctx.shadowBlur = 22
    ctx.strokeStyle = '#4ade80'
    ctx.lineWidth = 10
    ctx.stroke()
    ctx.shadowBlur = 0

    // Moving runner pulse beacon
    const pulse = 1 + Math.sin(lt * 10) * 0.25
    ctx.fillStyle = 'rgba(74, 222, 128, 0.3)'
    ctx.beginPath()
    ctx.arc(headX, headY, 24 * pulse, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(headX, headY, 10, 0, Math.PI * 2)
    ctx.fill()

    // Checkpoint nodes & tags
    pts.forEach((pt, idx) => {
      const threshold = idx / (pts.length - 1)
      const pop = easeOutBack(clamp((routeProgress - threshold * 0.85) / 0.16, 0, 1))
      if (pop <= 0.02) return
      ctx.save()
      ctx.globalAlpha = clamp(pop, 0, 1)
      ctx.fillStyle = idx === 0 || idx === pts.length - 1 ? '#fbbf24' : '#4ade80'
      ctx.beginPath()
      ctx.arc(pt.x, pt.y, 11 * pop, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#04291d'
      ctx.lineWidth = 3
      ctx.stroke()

      // Tag bubble (placed cleanly outside the glowing route segments)
      const tagW = 190
      const tagH = 54
      let bx = pt.x - tagW / 2
      bx = clamp(bx, mapX + 18, mapX + mapW - tagW - 18)
      const by = idx === 1 || idx === 2 || idx === 3 ? pt.y - tagH - 18 : pt.y + 18
      roundRect(bx, by, tagW, tagH, 12)
      ctx.fillStyle = 'rgba(3, 27, 19, 0.94)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.4)'
      ctx.lineWidth = 1.5
      ctx.stroke()
      ctx.fillStyle = idx === 0 || idx === pts.length - 1 ? '#fbbf24' : '#4ade80'
      ctx.font = `800 16px ${MONO}`
      ctx.fillText(pt.km, bx + 14, by + 22)
      ctx.fillStyle = '#ffffff'
      ctx.font = `700 16px ${FONT}`
      ctx.fillText(pt.label, bx + 14, by + 43)
      ctx.restore()
    })
    ctx.restore()
    ctx.restore()

    // Right / Bottom Race Pack Cards
    const rpX = isP ? padX : mapX + mapW + 40
    const rpY = isP ? mapY + mapH + 34 : mapY
    const rpW = isP ? W - padX * 2 : W - rpX - padX
    const rpCards = [
      {
        tag: 'INCLUSI 01',
        title: 'Jersey Resmi Dry-Fit',
        desc: 'Bahan sejuk anti-gerah · Dewasa XS–XXL & Kids S–XL.',
        accent: '#4ade80',
        delay: 0.7,
      },
      {
        tag: 'INCLUSI 02',
        title: 'Medali Finisher & BIB Fisik',
        desc: 'Medali tematik superhero eksklusif & nomor BIB personal.',
        accent: '#fbbf24',
        delay: 1.15,
      },
      {
        tag: 'RACE PACK COLLECTION',
        title: '22–23 Januari 2027',
        desc: '10.00–20.00 WIB · JTOWN Food & Entertainment Center.',
        accent: '#38bdf8',
        delay: 1.6,
      },
    ]

    const cardSpacing = 26
    const singleH = isP ? 265 : (mapH - cardSpacing * 2) / 3
    rpCards.forEach((item, idx) => {
      const p = easeOutExpo(prog(lt, item.delay, 0.85))
      const cy = rpY + idx * (singleH + cardSpacing)
      ctx.save()
      ctx.globalAlpha = clamp(p * 1.4, 0, 1)
      ctx.translate((1 - p) * 65, 0)

      roundRect(rpX, cy, rpW, singleH, 24)
      ctx.fillStyle = 'rgba(7, 46, 32, 0.92)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(134, 239, 172, 0.3)'
      ctx.lineWidth = 2
      ctx.stroke()

      // Left vertical accent stripe
      roundRect(rpX + 18, cy + 24, 8, singleH - 48, 4)
      ctx.fillStyle = item.accent
      ctx.fill()

      ctx.fillStyle = item.accent
      ctx.font = `800 ${isP ? 20 : 17}px ${MONO}`
      ctx.fillText(item.tag, rpX + 46, cy + 56)

      ctx.fillStyle = '#ffffff'
      ctx.font = `800 ${isP ? 38 : 34}px ${FONT}`
      ctx.fillText(item.title, rpX + 46, cy + 106)

      ctx.fillStyle = '#c6e5d5'
      ctx.font = `500 ${isP ? 24 : 21}px ${FONT}`
      ctx.fillText(item.desc, rpX + 46, cy + 154)

      if (idx === 2) {
        drawPill(rpX + 46, cy + singleH - 72, 'Tunjukkan E-Ticket Resmi Saat Pengambilan', {
          bg: 'rgba(56, 189, 248, 0.14)',
          border: 'rgba(56, 189, 248, 0.45)',
          color: '#bae6fd',
          fontSize: 17,
          padX: 16,
          padY: 8,
        })
      }

      ctx.restore()
    })
  }

  // =========================================================================
  // SCENE 4 (16.0s - 21.4s): MULTI-TICKET BOOKING & BANK MANDIRI CHECKOUT
  // =========================================================================
  function renderScene4(W, H, lt) {
    const isP = H > W
    drawBackdrop(W, H, lt + 16.0, 0.65, 0.4)
    drawSpeedStreaks(W, H, lt + 16.0, 0.45)

    const padX = isP ? 64 : 100
    drawPill(padX, isP ? 88 : 58, 'REGISTRASI ONLINE CEPAT & AMAN', {
      fontSize: isP ? 20 : 18,
    })
    drawClippedLine(
      '1 Pesanan, Multi Tiket + Bank Mandiri',
      padX,
      isP ? 198 : 158,
      `800 ${isP ? 50 : 56}px ${FONT}`,
      '#ffffff',
      prog(lt, 0.15, 0.75),
    )

    // Floating Browser Mockup Frame
    const winP = easeOutExpo(prog(lt, 0.25, 0.85))
    const winX = padX
    const winY = isP ? 240 : 196
    const winW = W - padX * 2
    const winH = H - winY - (isP ? 90 : 70)

    ctx.save()
    ctx.globalAlpha = clamp(winP * 1.4, 0, 1)
    ctx.translate(0, (1 - winP) * 60)

    // Browser shadow & surface
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)'
    ctx.shadowBlur = 45
    roundRect(winX, winY, winW, winH, 26)
    ctx.fillStyle = '#f5faf7'
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.45)'
    ctx.lineWidth = 2.5
    ctx.stroke()

    // Browser chrome bar
    ctx.save()
    roundRect(winX, winY, winW, winH, 26)
    ctx.clip()
    ctx.fillStyle = '#04291d'
    ctx.fillRect(winX, winY, winW, 64)

    // Traffic lights
    ;['#f87171', '#fbbf24', '#4ade80'].forEach((col, i) => {
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(winX + 34 + i * 24, winY + 32, 7.5, 0, Math.PI * 2)
      ctx.fill()
    })
    // URL Bar
    const urlW = isP ? 460 : 540
    roundRect(winX + winW / 2 - urlW / 2, winY + 15, urlW, 34, 17)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
    ctx.fill()
    ctx.fillStyle = '#d1fae5'
    ctx.font = `600 17px ${MONO}`
    ctx.textAlign = 'center'
    ctx.fillText('https://jtown-superhero-run.vercel.app/#/daftar', winX + winW / 2, winY + 38)
    ctx.textAlign = 'left'

    // 3-Step Indicator Bar
    const paidTriggered = lt >= 3.45
    const stepBarY = winY + 88
    const stepLabels = ['1. Pilih Multi Tiket', '2. Data Peserta', '3. Bayar Bank Mandiri']
    const activeStepIdx = lt < 1.9 ? 0 : lt < 3.45 ? 1 : 2
    const stepW = (winW - 80 - 32) / 3
    stepLabels.forEach((lbl, sIdx) => {
      const sx = winX + 40 + sIdx * (stepW + 16)
      const isActive = sIdx <= activeStepIdx
      roundRect(sx, stepBarY, stepW, 48, 12)
      ctx.fillStyle = isActive ? '#0d6e42' : '#e2ece7'
      ctx.fill()
      ctx.fillStyle = isActive ? '#ffffff' : '#526b61'
      ctx.font = `700 ${isP ? 17 : 19}px ${FONT}`
      ctx.textAlign = 'center'
      ctx.fillText(lbl, sx + stepW / 2, stepBarY + 30)
    })
    ctx.textAlign = 'left'

    // Main Inner Content Split (Left: Multi-Ticket Order, Right: Bank Mandiri Checkout)
    const innerY = stepBarY + 72
    const colGap = 32
    const leftW = isP ? winW - 80 : (winW - 80 - colGap) * 0.54
    const leftH = isP ? 620 : winH - (innerY - winY) - 36
    const rightX = isP ? winX + 40 : winX + 40 + leftW + colGap
    const rightY = isP ? innerY + leftH + 28 : innerY
    const rightW = isP ? winW - 80 : winW - 80 - leftW - colGap
    const rightH = isP ? winH - (rightY - winY) - 34 : leftH

    // LEFT PANEL: Multi-Ticket Booking Cart
    roundRect(winX + 40, innerY, leftW, leftH, 20)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.strokeStyle = '#d5e5dc'
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.fillStyle = '#07261b'
    ctx.font = `800 24px ${FONT}`
    ctx.fillText('Pemesanan Multi-Tiket (Hingga 10 Peserta)', winX + 68, innerY + 46)

    // Animated ticket counter badges
    const frQty = lt < 0.7 ? 1 : 2
    const kdQty = lt < 1.25 ? 0 : 1
    const rows = [
      { name: 'Fun Run 5K (Dewasa)', price: 'Rp 155.000', qty: frQty },
      { name: 'Kids Dash 1K (Anak-anak)', price: 'Rp 105.000', qty: kdQty },
    ]
    rows.forEach((r, idx) => {
      const ry = innerY + 70 + idx * 82
      roundRect(winX + 68, ry, leftW - 56, 68, 14)
      ctx.fillStyle = '#f2f7f4'
      ctx.fill()
      ctx.strokeStyle = '#d5e5dc'
      ctx.lineWidth = 1.5
      ctx.stroke()

      ctx.fillStyle = '#07261b'
      ctx.font = `700 21px ${FONT}`
      ctx.fillText(r.name, winX + 88, ry + 32)
      ctx.fillStyle = '#0d6e42'
      ctx.font = `700 18px ${FONT}`
      ctx.fillText(r.price, winX + 88, ry + 56)

      // Qty pill
      drawPill(winX + leftW - 110, ry + 14, `${r.qty} Tiket`, {
        bg: r.qty > 0 ? '#04291d' : '#cbd5e1',
        border: null,
        color: r.qty > 0 ? '#86efac' : '#475569',
        fontSize: 19,
        padX: 18,
        padY: 9,
      })
    })

    // Distinct Participant Names List
    ctx.fillStyle = '#526b61'
    ctx.font = `700 17px ${FONT}`
    ctx.fillText('PEMEGANG TIKET DALAM 1 KODE BOOKING:', winX + 68, innerY + 266)

    const pax = [
      { name: '1. Danu Riswanda', meta: 'Fun Run 5K · Jersey L · BIB DANU', delay: 1.45 },
      { name: '2. Amaylia', meta: 'Fun Run 5K · Jersey S · BIB AMAYLIA', delay: 1.75 },
      { name: '3. Bima Pratama', meta: 'Kids Dash 1K · Kids M · BIB BIMA', delay: 2.05 },
    ]
    pax.forEach((pxItem, idx) => {
      const pp = easeOutExpo(prog(lt, pxItem.delay, 0.55))
      const py = innerY + 286 + idx * 72
      ctx.save()
      ctx.globalAlpha = clamp(pp, 0, 1)
      ctx.translate((1 - pp) * 35, 0)
      roundRect(winX + 68, py, leftW - 56, 60, 12)
      ctx.fillStyle = '#eef6f1'
      ctx.fill()
      ctx.fillStyle = '#07261b'
      ctx.font = `700 19px ${FONT}`
      ctx.fillText(pxItem.name, winX + 86, py + 28)
      ctx.fillStyle = '#526b61'
      ctx.font = `600 16px ${FONT}`
      ctx.fillText(pxItem.meta, winX + 86, py + 50)
      ctx.restore()
    })

    // Animated Total Footer
    const totalTarget = frQty * 155000 + kdQty * 105000
    const totY = innerY + leftH - 76
    roundRect(winX + 68, totY, leftW - 56, 56, 14)
    ctx.fillStyle = '#04291d'
    ctx.fill()
    ctx.fillStyle = '#bbf7d0'
    ctx.font = `600 19px ${FONT}`
    ctx.fillText(`Total (${frQty + kdQty} Tiket)`, winX + 90, totY + 35)
    ctx.fillStyle = '#4ade80'
    ctx.font = `900 28px ${MONO}`
    ctx.textAlign = 'right'
    ctx.fillText(`Rp ${totalTarget.toLocaleString('id-ID')}`, winX + leftW - 10, totY + 37)
    ctx.textAlign = 'left'

    // RIGHT PANEL: Bank Mandiri Payment Gateway Card
    roundRect(rightX, rightY, rightW, rightH, 20)
    ctx.fillStyle = '#04291d'
    ctx.fill()
    ctx.strokeStyle = paidTriggered ? '#4ade80' : '#0d6e42'
    ctx.lineWidth = 3
    ctx.stroke()

    drawPill(rightX + 28, rightY + 28, 'OFFICIAL PAYMENT PARTNER', {
      bg: 'rgba(251, 191, 36, 0.16)',
      border: 'rgba(251, 191, 36, 0.55)',
      color: '#fbbf24',
      fontSize: 16,
      padX: 16,
      padY: 7,
    })

    ctx.fillStyle = '#ffffff'
    ctx.font = `900 ${isP ? 38 : 34}px ${FONT}`
    ctx.fillText('Bank Mandiri', rightX + 28, rightY + 112)
    ctx.fillStyle = '#bbf7d0'
    ctx.font = `600 20px ${FONT}`
    ctx.fillText('Virtual Account (Livin’ by Mandiri) & QRIS', rightX + 28, rightY + 146)

    // Virtual Account Number Box
    const vaY = rightY + 174
    roundRect(rightX + 28, vaY, rightW - 56, 114, 16)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.28)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.fillStyle = '#86efac'
    ctx.font = `700 15px ${FONT}`
    ctx.fillText('NOMOR VIRTUAL ACCOUNT MANDIRI (BILLER 89508)', rightX + 48, vaY + 34)
    ctx.fillStyle = '#ffffff'
    ctx.font = `800 ${isP ? 34 : 30}px ${MONO}`
    ctx.fillText('89508 0271 0019 4281', rightX + 48, vaY + 82)

    // Verification Status Box (Flips smoothly at lt = 3.45s!)
    const statusY = vaY + 140
    const statusH = rightH - (statusY - rightY) - 30
    const verifyP = easeOutBack(prog(lt, 3.45, 0.65))

    roundRect(rightX + 28, statusY, rightW - 56, Math.max(120, statusH), 18)
    ctx.fillStyle = paidTriggered ? '#10b981' : 'rgba(255, 255, 255, 0.06)'
    ctx.fill()

    if (!paidTriggered) {
      ctx.fillStyle = '#fbbf24'
      ctx.font = `700 20px ${FONT}`
      ctx.fillText('●  Menunggu Konfirmasi Pembayaran...', rightX + 50, statusY + 52)
      ctx.fillStyle = '#9ec5b2'
      ctx.font = `500 18px ${FONT}`
      ctx.fillText('Anti double-booking & rekonsiliasi otomatis 24/7', rightX + 50, statusY + 90)
      // Pulsing loading bar
      const loadW = (rightW - 100) * clamp(lt / 3.45, 0, 1)
      roundRect(rightX + 50, statusY + 118, rightW - 100, 10, 5)
      ctx.fillStyle = 'rgba(255,255,255,0.12)'
      ctx.fill()
      roundRect(rightX + 50, statusY + 118, loadW, 10, 5)
      ctx.fillStyle = '#4ade80'
      ctx.fill()
    } else {
      ctx.save()
      const cx = rightX + 76
      const cy = statusY + Math.max(120, statusH) / 2
      // Check circle
      ctx.fillStyle = '#04291d'
      ctx.beginPath()
      ctx.arc(cx, cy, 30 * clamp(verifyP, 0.2, 1.1), 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#4ade80'
      ctx.lineWidth = 5
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(cx - 12, cy + 1)
      ctx.lineTo(cx - 3, cy + 11)
      ctx.lineTo(cx + 14, cy - 10)
      ctx.stroke()

      ctx.fillStyle = '#04291d'
      ctx.font = `900 ${isP ? 30 : 28}px ${FONT}`
      ctx.fillText('Pembayaran Terverifikasi!', cx + 48, cy - 6)
      ctx.font = `700 19px ${FONT}`
      ctx.fillText('Menerbitkan 3 E-Ticket & Mengirim Email PDF...', cx + 48, cy + 28)
      ctx.restore()
    }

    ctx.restore()
    ctx.restore()
  }

  // =========================================================================
  // SCENE 5 (21.4s - 26.4s): BOARDING-PASS E-TICKET + QR SCAN + EMAIL PDF
  // =========================================================================
  function renderScene5(W, H, lt) {
    const isP = H > W
    drawBackdrop(W, H, lt + 21.4, 0.5, 0.45)

    const padX = isP ? 56 : 110
    drawPill(W / 2, isP ? 105 : 64, 'E-TICKET RESMI & VOUCHER RACE PACK', {
      centered: true,
      fontSize: isP ? 21 : 19,
    })
    drawClippedLine(
      'Langsung Masuk Email & Siap Diunduh',
      W / 2,
      isP ? 225 : 172,
      `800 ${isP ? 52 : 60}px ${FONT}`,
      '#ffffff',
      prog(lt, 0.12, 0.7),
      'center',
    )

    // Boarding-Pass Hero Card
    const cardP = easeOutBack(prog(lt, 0.3, 0.9))
    const cardW = isP ? W - padX * 2 : 1440
    const cardH = isP ? 880 : 510
    const cardX = (W - cardW) / 2
    const cardY = isP ? 280 : 218

    ctx.save()
    ctx.translate(W / 2, cardY + cardH / 2)
    const sc = lerp(0.86, 1.0, clamp(cardP, 0, 1.04))
    ctx.scale(sc, sc)
    ctx.globalAlpha = clamp(prog(lt, 0.3, 0.4), 0, 1)
    ctx.translate(-W / 2, -(cardY + cardH / 2))

    // Drop Shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
    ctx.shadowBlur = 50
    roundRect(cardX, cardY, cardW, cardH, 26)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.shadowBlur = 0

    ctx.save()
    roundRect(cardX, cardY, cardW, cardH, 26)
    ctx.clip()

    if (!isP) {
      // LANDSCAPE BOARDING PASS
      const stubW = 380
      const mainW = cardW - stubW
      const stubX = cardX + mainW

      ctx.fillStyle = '#04291d'
      ctx.fillRect(cardX, cardY, mainW, 110)
      ctx.fillStyle = '#f3f9f5'
      ctx.fillRect(stubX, cardY, stubW, cardH)

      ctx.fillStyle = '#86efac'
      ctx.font = `700 16px ${FONT}`
      ctx.fillText('E-TICKET RESMI & VOUCHER RACE PACK', cardX + 42, cardY + 42)
      ctx.fillStyle = '#ffffff'
      ctx.font = `800 30px ${FONT}`
      ctx.fillText('JTOWN SUPERHERO RUN 2027', cardX + 42, cardY + 82)
      ctx.fillStyle = '#bbf7d0'
      ctx.font = `700 18px ${MONO}`
      ctx.textAlign = 'right'
      ctx.fillText('TIKET 1 DARI 3', stubX - 36, cardY + 44)
      ctx.fillStyle = '#d1fae5'
      ctx.font = `600 17px ${FONT}`
      ctx.fillText('24 Januari 2027 · JTOWN', stubX - 36, cardY + 78)
      ctx.textAlign = 'left'

      // Holder & PNR
      ctx.fillStyle = '#526b61'
      ctx.font = `700 15px ${FONT}`
      ctx.fillText('NAMA PEMEGANG TIKET', cardX + 42, cardY + 158)
      ctx.fillStyle = '#07261b'
      ctx.font = `800 42px ${FONT}`
      ctx.fillText('Danu Riswanda', cardX + 42, cardY + 206)

      const pnrW = 240
      const pnrX = stubX - pnrW - 36
      roundRect(pnrX, cardY + 138, pnrW, 78, 14)
      ctx.fillStyle = '#eef6f1'
      ctx.fill()
      ctx.strokeStyle = '#c5dfd0'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.textAlign = 'center'
      ctx.fillStyle = '#526b61'
      ctx.font = `700 14px ${FONT}`
      ctx.fillText('KODE BOOKING (PNR)', pnrX + pnrW / 2, cardY + 165)
      ctx.fillStyle = '#04291d'
      ctx.font = `900 28px ${MONO}`
      ctx.fillText('JTR-8K4M2P', pnrX + pnrW / 2, cardY + 201)
      ctx.textAlign = 'left'

      // 4-Column Specs
      const spY = cardY + 252
      const spW = mainW - 78
      roundRect(cardX + 42, spY, spW, 112, 16)
      ctx.fillStyle = '#f5faf7'
      ctx.fill()
      ctx.strokeStyle = '#d5e5dc'
      ctx.lineWidth = 1.8
      ctx.stroke()

      const specs = [
        ['NO. E-TICKET', 'ETK-710015-01'],
        ['KATEGORI LARI', 'Fun Run 5K (Dewasa)'],
        ['UKURAN JERSEY', 'L (Dewasa)'],
        ['ALOKASI BIB', 'FR-1001 (DANU)'],
      ]
      const colW = spW / 4
      specs.forEach(([lbl, val], idx) => {
        const cx = cardX + 42 + idx * colW + 20
        if (idx > 0) {
          ctx.strokeStyle = '#d5e5dc'
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(cardX + 42 + idx * colW, spY + 18)
          ctx.lineTo(cardX + 42 + idx * colW, spY + 94)
          ctx.stroke()
        }
        ctx.fillStyle = '#526b61'
        ctx.font = `700 14px ${FONT}`
        ctx.fillText(lbl, cx, spY + 42)
        ctx.fillStyle = '#07261b'
        ctx.font = `800 20px ${idx === 0 || idx === 3 ? MONO : FONT}`
        ctx.fillText(val, cx, spY + 78)
      })

      ctx.fillStyle = '#375046'
      ctx.font = `700 17px ${FONT}`
      ctx.fillText(
        'Pengambilan Race Pack: JTOWN Food & Entertainment Center · 22–23 Januari 2027 (10.00–20.00 WIB)',
        cardX + 42,
        cardY + 420,
      )
      ctx.fillStyle = '#526b61'
      ctx.font = `600 16px ${FONT}`
      ctx.fillText('Order ID: JTR-2027-1001-K5FG  ·  Tunjukkan QR Code saat pengambilan Jersey & BIB Fisik', cardX + 42, cardY + 455)

      // Perforation line
      ctx.save()
      ctx.setLineDash([10, 8])
      ctx.strokeStyle = '#9ec4ae'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(stubX, cardY + 20)
      ctx.lineTo(stubX, cardY + cardH - 20)
      ctx.stroke()
      ctx.restore()

      // QR Stub
      const qrSize = 250
      const qrX = stubX + (stubW - qrSize) / 2
      const qrY = cardY + 64
      drawQrWithScanner(qrX, qrY, qrSize, lt)

      ctx.textAlign = 'center'
      ctx.fillStyle = '#04291d'
      ctx.font = `900 28px ${MONO}`
      ctx.fillText('FR-1001', stubX + stubW / 2, qrY + qrSize + 44)
      drawPill(stubX + stubW / 2, qrY + qrSize + 62, 'E-TICKET RESMI', {
        centered: true,
        bg: '#dcfce7',
        border: '#86efac',
        color: '#0d6e42',
        fontSize: 17,
        padX: 22,
        padY: 8,
      })
      ctx.fillStyle = '#526b61'
      ctx.font = `600 15px ${FONT}`
      ctx.fillText('Scan saat ambil Race Pack', stubX + stubW / 2, qrY + qrSize + 126)
      ctx.textAlign = 'left'
    } else {
      // PORTRAIT BOARDING PASS (Stacked Stub)
      const splitY = cardY + 485
      ctx.fillStyle = '#04291d'
      ctx.fillRect(cardX, cardY, cardW, 118)
      ctx.fillStyle = '#f3f9f5'
      ctx.fillRect(cardX, splitY, cardW, cardH - 485)

      ctx.fillStyle = '#86efac'
      ctx.font = `700 18px ${FONT}`
      ctx.fillText('E-TICKET RESMI & VOUCHER RACE PACK', cardX + 36, cardY + 44)
      ctx.fillStyle = '#ffffff'
      ctx.font = `800 32px ${FONT}`
      ctx.fillText('JTOWN SUPERHERO RUN 2027', cardX + 36, cardY + 88)

      ctx.fillStyle = '#526b61'
      ctx.font = `700 17px ${FONT}`
      ctx.fillText('NAMA PEMEGANG TIKET', cardX + 36, cardY + 168)
      ctx.fillStyle = '#07261b'
      ctx.font = `800 44px ${FONT}`
      ctx.fillText('Danu Riswanda', cardX + 36, cardY + 218)

      drawPill(cardX + cardW - 260, cardY + 158, 'JTR-8K4M2P', {
        bg: '#eef6f1',
        border: '#c5dfd0',
        color: '#04291d',
        fontSize: 24,
        padX: 22,
        padY: 12,
        font: MONO,
      })

      // 2x2 Spec Grid
      const gridSpecs = [
        ['NO. E-TICKET', 'ETK-710015-01'],
        ['KATEGORI LARI', 'Fun Run 5K (Dewasa)'],
        ['UKURAN JERSEY', 'L (Dewasa)'],
        ['ALOKASI BIB', 'FR-1001 (DANU)'],
      ]
      const gw = (cardW - 72 - 18) / 2
      gridSpecs.forEach(([l, v], idx) => {
        const gx = cardX + 36 + (idx % 2) * (gw + 18)
        const gy = cardY + 255 + Math.floor(idx / 2) * 98
        roundRect(gx, gy, gw, 82, 14)
        ctx.fillStyle = '#f5faf7'
        ctx.fill()
        ctx.strokeStyle = '#d5e5dc'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.fillStyle = '#526b61'
        ctx.font = `700 15px ${FONT}`
        ctx.fillText(l, gx + 18, gy + 30)
        ctx.fillStyle = '#07261b'
        ctx.font = `800 22px ${FONT}`
        ctx.fillText(v, gx + 18, gy + 62)
      })

      // Perforation horizontal
      ctx.save()
      ctx.setLineDash([10, 8])
      ctx.strokeStyle = '#9ec4ae'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(cardX + 24, splitY)
      ctx.lineTo(cardX + cardW - 24, splitY)
      ctx.stroke()
      ctx.restore()

      const qrSize = 240
      drawQrWithScanner(cardX + 54, splitY + 76, qrSize, lt)

      const infoX = cardX + 335
      ctx.fillStyle = '#04291d'
      ctx.font = `900 42px ${MONO}`
      ctx.fillText('FR-1001', infoX, splitY + 148)
      drawPill(infoX, splitY + 174, 'E-TICKET RESMI', {
        bg: '#dcfce7',
        border: '#86efac',
        color: '#0d6e42',
        fontSize: 20,
        padX: 24,
        padY: 10,
      })
      ctx.fillStyle = '#526b61'
      ctx.font = `600 20px ${FONT}`
      ctx.fillText('Scan QR Code saat ambil', infoX, splitY + 258)
      ctx.fillText('Race Pack · 22–23 Jan 2027', infoX, splitY + 288)
    }

    ctx.restore()
    ctx.restore()

    // Floating Feature Callout Chips Below Card
    const chipY = cardY + cardH + (isP ? 54 : 46)
    const chips = [
      {
        title: 'Otomatis Masuk Inbox Email + Lampiran PDF',
        sub: 'Terkirim langsung ke pemesan & CC peserta lain',
        delay: 1.35,
      },
      {
        title: '1-Klik Download E-Ticket (PNG & PDF)',
        sub: 'Resolusi tinggi siap disimpan di galeri ponsel',
        delay: 1.75,
      },
    ]

    const cw = isP ? W - padX * 2 : (cardW - 32) / 2
    chips.forEach((ch, idx) => {
      const p = easeOutExpo(prog(lt, ch.delay, 0.75))
      const cx = isP ? padX : cardX + idx * (cw + 32)
      const cy = isP ? chipY + idx * 144 : chipY
      ctx.save()
      ctx.globalAlpha = clamp(p * 1.4, 0, 1)
      ctx.translate(0, (1 - p) * 35)
      roundRect(cx, cy, cw, isP ? 120 : 112, 20)
      ctx.fillStyle = 'rgba(7, 46, 32, 0.92)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.45)'
      ctx.lineWidth = 2
      ctx.stroke()

      // Check badge
      ctx.fillStyle = '#4ade80'
      ctx.beginPath()
      ctx.arc(cx + 44, cy + (isP ? 60 : 56), 20, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#04291d'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(cx + 35, cy + (isP ? 60 : 56))
      ctx.lineTo(cx + 42, cy + (isP ? 67 : 63))
      ctx.lineTo(cx + 54, cy + (isP ? 52 : 48))
      ctx.stroke()

      ctx.fillStyle = '#ffffff'
      ctx.font = `800 ${isP ? 26 : 24}px ${FONT}`
      ctx.fillText(ch.title, cx + 82, cy + (isP ? 52 : 48))
      ctx.fillStyle = '#bbf7d0'
      ctx.font = `500 ${isP ? 21 : 19}px ${FONT}`
      ctx.fillText(ch.sub, cx + 82, cy + (isP ? 86 : 82))
      ctx.restore()
    })
  }

  function drawQrWithScanner(x, y, size, lt) {
    roundRect(x, y, size, size, 18)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.strokeStyle = '#c5dfd0'
    ctx.lineWidth = 2
    ctx.stroke()

    const pad = 18
    const cell = (size - pad * 2) / 21
    ctx.fillStyle = '#04291d'
    for (let r = 0; r < 21; r++) {
      for (let c = 0; c < 21; c++) {
        if (DEMO_QR[r][c]) {
          ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell))
        }
      }
    }

    // Animated scanning laser beam
    const sweep = (Math.sin(lt * 4.2) + 1) / 2
    const beamY = y + pad + sweep * (size - pad * 2)
    ctx.save()
    roundRect(x + 6, y + 6, size - 12, size - 12, 14)
    ctx.clip()
    const beamGrad = ctx.createLinearGradient(0, beamY - 26, 0, beamY + 26)
    beamGrad.addColorStop(0, 'rgba(74, 222, 128, 0)')
    beamGrad.addColorStop(0.5, 'rgba(74, 222, 128, 0.45)')
    beamGrad.addColorStop(1, 'rgba(74, 222, 128, 0)')
    ctx.fillStyle = beamGrad
    ctx.fillRect(x, beamY - 26, size, 52)
    ctx.fillStyle = '#4ade80'
    ctx.fillRect(x + 12, beamY - 2, size - 24, 4)
    ctx.restore()
  }

  // =========================================================================
  // SCENE 6 (26.4s - 30.0s): GRAND FINALE & CALL TO ACTION
  // =========================================================================
  function renderScene6(W, H, lt) {
    const isP = H > W
    drawBackdrop(W, H, lt + 26.4, 0.5, 0.45)

    // Atmospheric hero image silhouette wash
    if (assetLoaded.hero) {
      ctx.save()
      ctx.globalAlpha = 0.2
      drawCoverImage(assets.hero, 0, 0, W, H, 1.06 + lt * 0.015)
      const rad = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, Math.max(W, H) * 0.65)
      rad.addColorStop(0, 'rgba(4, 41, 29, 0.45)')
      rad.addColorStop(1, 'rgba(2, 21, 14, 0.96)')
      ctx.fillStyle = rad
      ctx.fillRect(0, 0, W, H)
      ctx.restore()
    }

    drawSpeedStreaks(W, H, lt + 26.4, 1.15)

    const cy = H * 0.46
    const p1 = easeOutExpo(prog(lt, 0.1, 0.7))

    ctx.save()
    ctx.globalAlpha = p1
    drawPill(W / 2, cy - (isP ? 290 : 230), 'SIAP JADI PAHLAWAN DI LINTASAN?', {
      centered: true,
      fontSize: isP ? 24 : 22,
      bg: 'rgba(74, 222, 128, 0.16)',
      border: 'rgba(74, 222, 128, 0.6)',
      color: '#86efac',
      padX: 28,
      padY: 12,
    })
    ctx.restore()

    drawClippedLine(
      'JTOWN SUPERHERO',
      W / 2,
      cy - (isP ? 105 : 65),
      `900 ${isP ? 88 : 112}px ${FONT}`,
      '#ffffff',
      prog(lt, 0.25, 0.75),
      'center',
    )
    drawClippedLine(
      'RUN 2027',
      W / 2,
      cy + (isP ? 10 : 58),
      `900 ${isP ? 102 : 124}px ${FONT}`,
      '#4ade80',
      prog(lt, 0.48, 0.75),
      'center',
    )

    // Glowing Breathing CTA Button
    const ctaP = easeOutBack(prog(lt, 0.85, 0.75))
    const breathe = 1 + Math.sin(lt * 5) * 0.022
    const btnW = isP ? 760 : 720
    const btnH = isP ? 106 : 96
    const btnY = cy + (isP ? 115 : 132)

    ctx.save()
    ctx.translate(W / 2, btnY + btnH / 2)
    ctx.scale(clamp(ctaP, 0.01, 1.08) * breathe, clamp(ctaP, 0.01, 1.08) * breathe)
    ctx.globalAlpha = clamp(prog(lt, 0.85, 0.4), 0, 1)
    ctx.shadowColor = 'rgba(74, 222, 128, 0.55)'
    ctx.shadowBlur = 36
    roundRect(-btnW / 2, -btnH / 2, btnW, btnH, btnH / 2)
    ctx.fillStyle = '#4ade80'
    ctx.fill()
    ctx.shadowBlur = 0

    ctx.fillStyle = '#032016'
    ctx.font = `900 ${isP ? 32 : 30}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('DAFTAR SEKARANG  ·  KUOTA 300 PESERTA', 0, 2)
    ctx.restore()

    // Bottom Date & Bank Mandiri Lockup
    const lockP = easeOutCubic(prog(lt, 1.2, 0.7))
    ctx.save()
    ctx.globalAlpha = lockP
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffffff'
    ctx.font = `700 ${isP ? 28 : 26}px ${FONT}`
    ctx.fillText(
      'Minggu, 24 Januari 2027  ·  JTOWN Food & Entertainment Center',
      W / 2,
      btnY + btnH + (isP ? 88 : 74),
    )
    ctx.fillStyle = '#bbf7d0'
    ctx.font = `600 ${isP ? 24 : 21}px ${FONT}`
    ctx.fillText(
      'Fun Run 5K  ·  Kids Dash 1K  ·  Official Payment Partner: Bank Mandiri',
      W / 2,
      btnY + btnH + (isP ? 132 : 112),
    )
    ctx.restore()
  }

  // Smooth Diagonal Emerald-Lime Transition Wipe between scenes
  function drawWipeTransition(W, H, t, cutTime) {
    const dur = 0.42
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

    if (t < 5.2) {
      renderScene1(W, H, t)
    } else if (t < 10.6) {
      renderScene2(W, H, t - 5.2)
    } else if (t < 16.0) {
      renderScene3(W, H, t - 10.6)
    } else if (t < 21.4) {
      renderScene4(W, H, t - 16.0)
    } else if (t < 26.4) {
      renderScene5(W, H, t - 21.4)
    } else {
      renderScene6(W, H, t - 26.4)
    }

    // Diagonal wipe transitions on every scene boundary
    ;[5.2, 10.6, 16.0, 21.4, 26.4].forEach((cut) => drawWipeTransition(W, H, t, cut))

    // Bottom 5px kinetic progress line
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.fillRect(0, H - 5, W, 5)
    const pGrad = ctx.createLinearGradient(0, 0, W, 0)
    pGrad.addColorStop(0, '#10b981')
    pGrad.addColorStop(1, '#4ade80')
    ctx.fillStyle = pGrad
    ctx.fillRect(0, H - 5, W * clamp(t / TOTAL_DURATION, 0, 1), 5)

    // Smooth 0.35s fade-in at 0.0s & gentle hold-out
    if (t < 0.35) {
      ctx.fillStyle = `rgba(2, 21, 14, ${1 - t / 0.35})`
      ctx.fillRect(0, 0, W, H)
    }
  }

  // =========================================================================
  // PROCEDURAL WEB AUDIO API SOUNDTRACK + SFX ENGINE (124 BPM SPORTS PULSE)
  // =========================================================================
  function buildSoundtrack(audioCtx, destNode, startOffsetSec = 0) {
    const master = audioCtx.createGain()
    master.gain.value = 0.42
    master.connect(destNode)

    const now = audioCtx.currentTime
    const beatDur = 60 / 124 // ~0.4838s
    const totalBeats = Math.ceil(TOTAL_DURATION / beatDur)

    // Helper: schedule energetic punchy kick
    const scheduleKick = (at) => {
      if (at < 0) return
      const osc = audioCtx.createOscillator()
      const g = audioCtx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(145, now + at)
      osc.frequency.exponentialRampToValueAtTime(42, now + at + 0.13)
      g.gain.setValueAtTime(0.65, now + at)
      g.gain.exponentialRampToValueAtTime(0.001, now + at + 0.16)
      osc.connect(g)
      g.connect(master)
      osc.start(now + at)
      osc.stop(now + at + 0.17)
    }

    // Helper: schedule crisp electronic hat
    const noiseLen = Math.floor(audioCtx.sampleRate * 0.05)
    const noiseBuf = audioCtx.createBuffer(1, noiseLen, audioCtx.sampleRate)
    const data = noiseBuf.getChannelData(0)
    for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1

    const scheduleHat = (at, vol = 0.09) => {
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

    // Helper: uplifting sports synth chord
    const chords = [
      [293.66, 349.23, 440.0, 587.33], // Dm7
      [233.08, 293.66, 349.23, 466.16], // BbMaj7
      [261.63, 329.63, 392.0, 523.25], // C
      [349.23, 440.0, 523.25, 659.25], // FMaj7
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
      g.gain.linearRampToValueAtTime(0.085, now + safeAt + 0.14)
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

    // Helper: scene transition whoosh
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
      g.gain.value = 0.26
      src.connect(bp)
      bp.connect(g)
      g.connect(master)
      src.start(now + at)
    }

    // Helper: bright chime (Payment Verified & Finale)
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

    ;[5.0, 10.4, 15.8, 21.2, 26.2].forEach((cut) => scheduleWhoosh(cut - startOffsetSec))
    scheduleChime(19.45 - startOffsetSec, 587.33) // Bank Mandiri verified chime
    scheduleChime(26.5 - startOffsetSec, 659.25) // Finale uplifting chime

    return master
  }

  // Live preview audio controller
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

  // --- UI Sync & Main Loop ---
  function updateUiControls() {
    scrubber.value = currentTime.toFixed(2)
    timeCurrentEl.textContent = `${currentTime.toFixed(1).padStart(4, '0')}s`
    btnPlayPause.textContent = isPlaying ? 'Pause' : 'Putar'
    const activeIdx =
      currentTime < 5.2 ? 0 : currentTime < 10.6 ? 1 : currentTime < 16.0 ? 2 : currentTime < 21.4 ? 3 : currentTime < 26.4 ? 4 : 5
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

  // =========================================================================
  // REAL-TIME FULL HD 30-SECOND VIDEO EXPORTER (MP4 / WebM + SYNCHRONIZED AUDIO)
  // =========================================================================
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
      } catch {
        // Video-only fallback if audio context restricted
      }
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
    const filename = `JTOWN-Superhero-Run-2027-MotionGraphic-30s-${ratioSlug}.${ext}`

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

  // --- Wire Controls ---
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

  // Programmatic API for automated visual QA & direct HD video rendering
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

  // Initialize & start 60 FPS loop
  Promise.all(assetPromises).then(() => {
    renderFrame(0)
    updateUiControls()
    rafId = requestAnimationFrame(tick)
  })
})()
