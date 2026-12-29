import type { ComicPanel } from '@/types'
import { buildComicPages, COMIC_EXPORT_GAP, COMIC_EXPORT_MARGIN, COMIC_EXPORT_WIDTH, LETTER_FONT, letteringLines, type ComicPage, type Lettering } from './overlay-layout'
import { emphasisKind, titleArtFor } from '@contracts/comic-rules'
import { hasDisplayableComicImage } from './comic'
import QRCode from 'qrcode'
import { zipSync } from 'fflate'
import { SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH, speechBubblePath } from './speech-bubble'
import { imageHasVisibleContent } from './image-content'

async function image(src: string) {
  let objectUrl = ''
  let source = src
  if (/^https?:/.test(src)) {
    const response = await fetch(src, { credentials: 'same-origin' })
    if (!response.ok) throw new Error(`图片请求失败（HTTP ${response.status}）`)
    if (!response.headers.get('content-type')?.startsWith('image/')) throw new Error('图片地址返回了非图片内容')
    objectUrl = URL.createObjectURL(await response.blob())
    source = objectUrl
  }
  let im: HTMLImageElement | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('图片读取超时')), 15000)
      im = new Image()
      im.onload = () => { window.clearTimeout(timeout); resolve() }
      im.onerror = () => { window.clearTimeout(timeout); reject(new Error('漫画图片解码失败')) }
      im.src = source
    })
    if (!im?.naturalWidth || !im.naturalHeight) throw new Error('漫画图片内容为空')
    return im
  } finally {
    if (objectUrl) window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

async function exportPanelImage(panel: ComicPanel, index: number) {
  const sources = Array.from(new Set([hasDisplayableComicImage(panel) ? panel.styledImage : '', panel.image].filter(Boolean)))
  let recovered = false
  for (const src of sources) {
    try {
      const loaded = await image(src)
      if (!imageHasVisibleContent(loaded)) throw new Error('漫画图片为空白或占位画面')
      return { image: loaded, recovered }
    } catch { recovered = true }
  }
  throw new Error(`第 ${index + 1} 格画面未能读取，已停止导出；请重新打开作品或恢复该格，不会导出空白漫画`)
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = []
  let line = ''
  for (const char of text) {
    if (ctx.measureText(line + char).width > maxWidth && line) { lines.push(line); line = char }
    else line += char
  }
  if (line) lines.push(line)
  return lines
}

type Box = { x: number, y: number, w: number, h: number }

function drawImpact(ctx: CanvasRenderingContext2D, panel: ComicPanel, box: Box) {
  const kind = emphasisKind(panel)
  if (!kind) return
  const { x, y, w, h } = box
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.strokeStyle = 'rgba(17,17,17,.18)'; ctx.lineWidth = 2
  if (kind === 'speed') {
    for (let line = -h; line < w * .8; line += 26) {
      ctx.beginPath(); ctx.moveTo(x + line, y); ctx.lineTo(x + line + h * .42, y + h); ctx.stroke()
    }
  } else {
    const cx = x + w * .52, cy = y + h * .48, radius = Math.hypot(w, h)
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 42) {
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(angle) * h * .22, cy + Math.sin(angle) * h * .22)
      ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius); ctx.stroke()
    }
  }
  ctx.restore()
}

function drawPanelImage(ctx: CanvasRenderingContext2D, im: HTMLImageElement, box: Box, cover = false) {
  const { x, y, w, h } = box
  const scale = (cover ? Math.max : Math.min)(w / im.naturalWidth, h / im.naturalHeight)
  const dw = im.naturalWidth * scale, dh = im.naturalHeight * scale
  ctx.save()
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  ctx.fillStyle = '#161514'; ctx.fillRect(x, y, w, h)
  ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  ctx.restore()
}

// Browser and canvas share the complete measured line list, positions, speaker
// labels, bubble outline and paper extensions. Never slice a line off a quote.
function drawLettering(ctx: CanvasRenderingContext2D, item: Lettering, box: Box) {
  const { rect, width, height, kind, bubble } = item
  ctx.save()
  ctx.translate(box.x + rect.x, box.y + rect.y)
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#161514'
  if (kind === 'caption') {
    ctx.fillStyle = '#fffdf3'; ctx.fillRect(3, 3, width - 6, height - 6)
    ctx.lineWidth = 5; ctx.strokeRect(3, 3, width - 6, height - 6)
    ctx.fillStyle = '#ffdb31'; ctx.fillRect(6, 6, 12, height - 12)
  }
  if (bubble) {
    ctx.save()
    ctx.scale(width / SPEECH_BUBBLE_WIDTH, height / SPEECH_BUBBLE_HEIGHT)
    const path = new Path2D(speechBubblePath(bubble.side, bubble.tip))
    ctx.fillStyle = '#fff'; ctx.lineWidth = 4
    ctx.fill(path); ctx.stroke(path)
    ctx.restore()
  }
  const sound = kind === 'sfx' || kind === 'ambience'
  if (sound) {
    ctx.translate(width / 2, height / 2)
    ctx.rotate(-7 * Math.PI / 180)
    ctx.translate(-width / 2, -height / 2)
  }
  ctx.textAlign = kind === 'caption' ? 'left' : 'center'
  ctx.textBaseline = 'middle'
  for (const line of letteringLines(item)) {
    const { text, x, y, fontSize, speaker } = line
    ctx.font = `${sound ? 900 : kind === 'caption' || speaker ? 600 : 800} ${fontSize}px ${LETTER_FONT}`
    if (kind === 'sfx') {
      ctx.lineWidth = fontSize * .23; ctx.strokeStyle = '#161514'; ctx.strokeText(text, x, y)
    }
    if (sound) {
      ctx.lineWidth = fontSize * .13; ctx.strokeStyle = '#fff'; ctx.strokeText(text, x, y)
    }
    ctx.fillStyle = kind === 'sfx' ? '#ed4a30' : speaker ? '#635247' : '#161514'
    ctx.fillText(text, x, y)
  }
  ctx.restore()
}

// Only encode a public reader URL. A private draft or an unrelated query string
// must never be embedded in a public JPG, even if it is the current address.
export function exportTarget(origin: string, shareUrl?: string) {
  const fallback = new URL('/login?mode=register', origin).href
  if (!shareUrl) return fallback
  try {
    const url = new URL(shareUrl, origin)
    const token = url.searchParams.get('share')
    if (url.origin === new URL(origin).origin && token && /^[a-zA-Z0-9_-]{1,120}$/.test(token)) {
      return new URL('/?share=' + token, origin).href
    }
  } catch { /* Invalid or stale URL: retain the registration entry. */ }
  return fallback
}

export const COMIC_COVER_HEIGHT = 960
const FOOTER_HEIGHT = 360

function drawFooter(ctx: CanvasRenderingContext2D, y: number, target: string) {
  const { modules } = QRCode.create(target, { errorCorrectionLevel: 'M' })
  ctx.fillStyle = '#ffe344'; ctx.fillRect(0, y, COMIC_EXPORT_WIDTH, FOOTER_HEIGHT)
  ctx.fillStyle = '#161514'; ctx.fillRect(0, y, COMIC_EXPORT_WIDTH, 6)
  ctx.font = `950 82px ${LETTER_FONT}`; ctx.fillText('生漫', 54, y + 125)
  ctx.font = '800 30px monospace'; ctx.fillText('SHENGMAN', 245, y + 118)
  ctx.font = `700 41px ${LETTER_FONT}`
  ctx.fillText(target.includes('?share=') ? '扫码看原作，做你的漫画' : '扫码注册，把视频变成漫画', 54, y + 220)
  ctx.font = '600 32px monospace'; ctx.fillText(new URL(target).host, 54, y + 285, 630)
  // Rasterize each module on integer output pixels, preserving a 4-module quiet zone.
  const scale = ctx.getTransform().a
  ctx.save(); ctx.resetTransform()
  const cell = Math.floor(320 * scale / (modules.size + 8))
  const length = cell * (modules.size + 8)
  const x0 = Math.round((COMIC_EXPORT_WIDTH - 207) * scale - length / 2)
  const y0 = Math.round((y + FOOTER_HEIGHT / 2) * scale - length / 2)
  ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, length, length)
  ctx.fillStyle = '#000'
  for (let row = 0; row < modules.size; row++) for (let col = 0; col < modules.size; col++) {
    if (modules.get(row, col)) ctx.fillRect(x0 + (col + 4) * cell, y0 + (row + 4) * cell, cell, cell)
  }
  ctx.restore()
}

function drawCover(ctx: CanvasRenderingContext2D, title: string, im: HTMLImageElement, styleId?: string) {
  drawPanelImage(ctx, im, { x: 0, y: 0, w: COMIC_EXPORT_WIDTH, h: COMIC_COVER_HEIGHT }, true)
  const shade = ctx.createLinearGradient(0, 0, 0, COMIC_COVER_HEIGHT)
  shade.addColorStop(0, 'rgba(10,10,12,.26)'); shade.addColorStop(.4, 'rgba(10,10,12,.04)'); shade.addColorStop(1, 'rgba(10,10,12,.86)')
  ctx.fillStyle = shade; ctx.fillRect(0, 0, COMIC_EXPORT_WIDTH, COMIC_COVER_HEIGHT)
  const x = 62
  ctx.fillStyle = '#ffe344'; ctx.fillRect(x, 55, 134, 65)
  ctx.fillStyle = '#161514'; ctx.font = `900 44px ${LETTER_FONT}`
  ctx.fillText('生漫', x + 22, 102)
  ctx.font = '700 28px monospace'; ctx.fillStyle = '#fff'; ctx.fillText('SHENGMAN / ORIGINAL', x + 158, 100)
  const art = titleArtFor(styleId)
  let fontSize = 102
  ctx.font = `950 ${fontSize}px ${LETTER_FONT}`
  const titleWidth = COMIC_EXPORT_WIDTH - 2 * x
  while (fontSize > 28 && wrap(ctx, title, titleWidth).length > 3) ctx.font = `950 ${fontSize -= 4}px ${LETTER_FONT}`
  const lines = wrap(ctx, title, titleWidth)
  ctx.save()
  ctx.lineJoin = 'round'; ctx.strokeStyle = art.stroke; ctx.lineWidth = 7
  lines.forEach((line, i) => {
    const y = COMIC_COVER_HEIGHT - 120 - (lines.length - i - 1) * fontSize * 1.1
    ctx.fillStyle = art.shadow; ctx.fillText(line, x + 7, y + 8)
    ctx.strokeText(line, x, y); ctx.fillStyle = art.fill; ctx.fillText(line, x, y)
  })
  ctx.fillStyle = art.accent; ctx.fillRect(x, COMIC_COVER_HEIGHT - 72, 360, 8)
  ctx.restore()
}

function planVolume(pages: ComicPage[]) {
  const placements: (ComicPage['panels'][number] & { box: Box })[] = []
  let y = COMIC_COVER_HEIGHT + 26
  const labels = []
  for (const page of pages) {
    labels.push({ page: page.page, y: y + 43 })
    y += 70
    let halfHeight = 0
    for (const item of page.panels) {
      const { frame, height } = item.layout
      const x = COMIC_EXPORT_MARGIN + (halfHeight ? frame.width + COMIC_EXPORT_GAP : 0)
      placements.push({ ...item, box: { x, y, w: frame.width, h: frame.height } })
      if (item.panel.layout === 'half' && !halfHeight) halfHeight = height
      else {
        y += Math.max(halfHeight, height) + COMIC_EXPORT_GAP
        halfHeight = 0
      }
    }
  }
  return { labels, placements, height: y + 20 + FOOTER_HEIGHT }
}

async function renderVolume(title: string, pages: ComicPage[], target: string, styleId?: string) {
  const { labels, placements, height } = planVolume(pages)
  // Keep both dimensions and decoded area within mobile canvas limits.
  const scale = Math.min(1, 16300 / height, Math.sqrt(15_900_000 / (COMIC_EXPORT_WIDTH * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(COMIC_EXPORT_WIDTH * scale)
  canvas.height = Math.round(height * scale)
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器画布不可用，请释放内存再试')
    ctx.scale(scale, scale)
    ctx.fillStyle = '#fffdf7'; ctx.fillRect(0, 0, COMIC_EXPORT_WIDTH, height)
    let recoveredCount = 0
    // Decode one image at a time. The cover reuses the first image.
    for (const { panel, layout, index, box } of placements) {
      const loaded = await exportPanelImage(panel, index)
      if (loaded.recovered) recoveredCount += 1
      if (index === placements[0].index) drawCover(ctx, title, loaded.image, styleId)
      drawPanelImage(ctx, loaded.image, box)
      loaded.image.src = ''
      drawImpact(ctx, panel, box)
      ctx.strokeStyle = '#161514'; ctx.lineWidth = panel.layout === 'breakout' ? 11 : 6
      ctx.strokeRect(box.x, box.y, box.w, box.h)
      layout.lettering.forEach(item => drawLettering(ctx, item, box))
    }
    ctx.font = 'bold 29px monospace'; ctx.fillStyle = '#161514'
    for (const label of labels) ctx.fillText(`${String(label.page).padStart(2, '0')}  PAGE`, COMIC_EXPORT_MARGIN, label.y)
    drawFooter(ctx, height - FOOTER_HEIGHT, target)
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value?.type === 'image/jpeg' ? resolve(value) : reject(new Error('JPG 编码失败，请减少页数后重试')), 'image/jpeg', .94))
    return { blob, width: canvas.width, height: canvas.height, recoveredCount }
  } finally {
    canvas.width = 1; canvas.height = 1
  }
}

async function downloadComic(title: string, panels: ComicPanel[], byPage: boolean, styleId?: string, shareUrl?: string) {
  const pages = buildComicPages(panels)
  if (!pages.length || pages.length > 15 || pages.some(page => page.panels.length < 2 || page.panels.length > 5)) throw new Error('每页必须为 2–5 格，全片最多 15 页')
  const target = exportTarget(window.location.origin, shareUrl)
  const volumes = byPage || planVolume(pages).height > 16_300 ? pages.map(page => [page]) : [pages]
  const name = (title.trim() || '我的漫画').replace(/[<>:"/\\|?*]/g, '_')
  const files: Record<string, Uint8Array> = {}
  let single: Blob | undefined
  let recoveredCount = 0, width = 0, height = 0
  for (const [index, group] of volumes.entries()) {
    const result = await renderVolume(title || '我的漫画', group, target, styleId)
    if (volumes.length === 1) single = result.blob
    else files[`${String(index + 1).padStart(2, '0')}-${name}.jpg`] = new Uint8Array(await result.blob.arrayBuffer())
    recoveredCount += result.recoveredCount
    width = Math.max(width, result.width)
    height += result.height
  }
  // Browsers block repeated synthetic downloads. Pack all volumes once.
  const blob = single ?? new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}-生漫.${single ? 'jpg' : 'zip'}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return { width, height, panelCount: panels.length, recoveredCount, volumes: volumes.length }
}

export function exportComic(title: string, panels: ComicPanel[], showDialogue = true, styleId?: string, shareUrl?: string) {
  return downloadComic(title, showDialogue ? panels : panels.map(panel => ({ ...panel, dialogue: '' })), false, styleId, shareUrl)
}

export function exportComicVolumes(title: string, panels: ComicPanel[], styleId?: string, shareUrl?: string) {
  return downloadComic(title, panels, true, styleId, shareUrl)
}
