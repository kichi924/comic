import type { ComicPanel } from '@/types'
import { COMIC_EXPORT_CONTENT_WIDTH, COMIC_EXPORT_GAP, COMIC_EXPORT_MARGIN, COMIC_EXPORT_WIDTH, COMIC_TEXT, dialogueTailSide, dialogueTailTarget, getOverlayLayout, panelHeight, sfxFontSize } from './overlay-layout'
import { balanceHalfPanels, emphasisKind } from '@contracts/comic-rules'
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
  const sources = Array.from(new Set([panel.styledImage, panel.image].filter(Boolean)))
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
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.strokeStyle = 'rgba(17,17,17,.52)'; ctx.lineWidth = 2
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

// 与 CSS object-fit: cover 完全一致；跨页格再按同一个 50% 42% 原点缩放 1.2。
function drawPanelImage(ctx: CanvasRenderingContext2D, im: HTMLImageElement, panel: ComicPanel, box: Box) {
  const { x, y, w, h } = box
  const cover = Math.max(w / im.width, h / im.height)
  const drawWidth = im.width * cover
  const drawHeight = im.height * cover
  const offsetX = (w - drawWidth) / 2
  const offsetY = (h - drawHeight) / 2
  const zoom = panel.layout === 'breakout' ? 1.2 : 1
  const originX = w * .5
  const originY = h * (panel.layout === 'breakout' ? .42 : .5)
  ctx.save()
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  ctx.translate(x + originX, y + originY)
  ctx.scale(zoom, zoom)
  ctx.translate(-originX, -originY)
  ctx.drawImage(im, offsetX, offsetY, drawWidth, drawHeight)
  ctx.restore()
}

function panelText(ctx: CanvasRenderingContext2D, panel: ComicPanel, box: Box, index: number) {
  const { x, y, w, h } = box
  const wide = panel.layout !== 'half'
  const layout = getOverlayLayout(panel, index)
  const point = (kind: 'caption' | 'dialogue' | 'ambience' | 'sfx') => ({
    x: x + w * layout[kind].x / 100,
    y: y + h * layout[kind].y / 100,
  })
  ctx.fillStyle = '#f7f7f3'; ctx.strokeStyle = '#111'; ctx.lineWidth = 3
  if (panel.caption) {
    const capW = Math.min(w * (wide ? .62 : .9), 620)
    ctx.font = `600 ${COMIC_TEXT.caption}px "PingFang SC", "Microsoft YaHei", sans-serif`
    const lines = wrap(ctx, panel.caption, capW - 32).slice(0, 3)
    const capH = 24 + lines.length * COMIC_TEXT.captionLine
    const center = point('caption')
    const cx = Math.max(x + 4, Math.min(x + w - capW - 4, center.x - capW / 2))
    const cy = Math.max(y + 4, Math.min(y + h - capH - 4, center.y - capH / 2))
    ctx.fillRect(cx, cy, capW, capH); ctx.strokeRect(cx, cy, capW, capH); ctx.fillStyle = '#111'
    lines.forEach((line, i) => ctx.fillText(line, cx + 16, cy + 18 + COMIC_TEXT.caption * .82 + i * COMIC_TEXT.captionLine))
  }
  if (panel.dialogue) {
    const bw = Math.min(w * .64, 640)
    ctx.font = `700 ${COMIC_TEXT.dialogue}px "PingFang SC", "Microsoft YaHei", sans-serif`
    const lines = wrap(ctx, panel.dialogue, bw - 104).slice(0, 3)
    const bh = Math.max(150, lines.length * COMIC_TEXT.dialogueLine + 62)
    const center = point('dialogue')
    const bx = Math.max(x + 4, Math.min(x + w - bw - 4, center.x - bw / 2))
    const by = Math.max(y + 4, Math.min(y + h - bh - 4, center.y - bh / 2))
    const side = dialogueTailSide(panel, layout.dialogue)
    const target = dialogueTailTarget(panel, side)
    const tip = { x: x + w * target.x / 100, y: y + h * target.y / 100 }
    const localTip = {
      x: (tip.x - bx) / bw * SPEECH_BUBBLE_WIDTH,
      y: (tip.y - by) / bh * SPEECH_BUBBLE_HEIGHT,
    }
    const bubble = new Path2D()
    bubble.addPath(
      new Path2D(speechBubblePath(side, localTip)),
      new DOMMatrix().translate(bx, by).scale(bw / SPEECH_BUBBLE_WIDTH, bh / SPEECH_BUBBLE_HEIGHT),
    )
    ctx.fillStyle = '#f7f7f3'; ctx.strokeStyle = '#111'; ctx.lineWidth = 5
    ctx.fill(bubble); ctx.stroke(bubble)
    ctx.fillStyle = '#111'; ctx.textAlign = 'center'
    lines.forEach((line, i) => ctx.fillText(line, bx + bw / 2, by + bh / 2 + (i - (lines.length - 1) / 2) * COMIC_TEXT.dialogueLine + 13))
    ctx.textAlign = 'left'
  }
  if (panel.ambience) {
    const center = point('ambience')
    ctx.font = `900 ${COMIC_TEXT.ambience}px "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.lineWidth = 4; ctx.strokeStyle = '#f7f7f3'; ctx.fillStyle = '#111'; ctx.textAlign = 'center'
    ctx.strokeText(panel.ambience, center.x, center.y)
    ctx.fillText(panel.ambience, center.x, center.y)
    ctx.textAlign = 'left'
  }
  if (panel.sfx) {
    const center = point('sfx')
    ctx.save(); ctx.translate(center.x, center.y); ctx.rotate(-.13)
    const fontSize = sfxFontSize(panel)
    ctx.font = `900 ${fontSize}px "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111'; ctx.lineWidth = Math.max(9, fontSize * .22); ctx.strokeText(panel.sfx, 0, 0)
    ctx.strokeStyle = '#f7f7f3'; ctx.lineWidth = Math.max(5, fontSize * .12); ctx.strokeText(panel.sfx, 0, 0)
    ctx.shadowColor = '#111'; ctx.shadowOffsetX = fontSize * .055; ctx.shadowOffsetY = fontSize * .065
    ctx.fillStyle = '#e84c3d'; ctx.fillText(panel.sfx, 0, 0); ctx.restore()
  }
}

export const COMIC_COVER_HEIGHT = 960

export async function exportComic(title: string, panels: ComicPanel[], _showDialogue = true) {
  if (panels.length < 2 || panels.length > 75) throw new Error('长图导出支持每页 2–5 格、全片最多 75 格')
  const pages = panels.reduce<ComicPanel[][]>((groups, panel, index) => {
    const page = panel.page || Math.floor(index / 3) + 1
    const group = groups.find(item => (item[0].page || 1) === page)
    if (group) group.push(panel); else groups.push([panel])
    return groups
  }, [])
  if (pages.length > 15 || pages.some(page => page.length < 2 || page.length > 5)) throw new Error('每页必须为 2–5 格，全片最多 15 页')
  const margin = COMIC_EXPORT_MARGIN, gap = COMIC_EXPORT_GAP
  const placements: Array<{ box: Box, panel: ComicPanel }> = []
  let y = COMIC_COVER_HEIGHT + 48
  for (const sourcePage of pages) {
    const page = balanceHalfPanels(sourcePage)
    y += 36
    let row: ComicPanel[] = []
    const flush = () => {
      if (!row.length) return
      const w = row.length === 1 ? COMIC_EXPORT_CONTENT_WIDTH : (COMIC_EXPORT_CONTENT_WIDTH - gap) / 2
      const h = panelHeight(row[0].layout, w)
      row.forEach((panel, index) => {
        placements.push({ box: { x: margin + index * (w + gap), y, w, h }, panel })
      })
      y += h + gap; row = []
    }
    for (const panel of page) {
      if (panel.layout === 'half') {
        row.push(panel)
        if (row.length === 2) flush()
      } else { flush(); row = [panel]; flush() }
    }
    flush()
  }
  const logicalHeight = y + 82
  // 同时限制单边长度和总像素；长漫画不能把整张 RGBA 画布推到手机内存上限。
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const pixelBudget = ios ? 16_000_000 : 40_000_000
  const maxCanvasHeight = ios ? 16_384 : 32_000
  const scale = Math.min(1, panels.length > 25 ? 2 / 3 : 1, maxCanvasHeight / logicalHeight, Math.sqrt(pixelBudget / (COMIC_EXPORT_WIDTH * logicalHeight)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(COMIC_EXPORT_WIDTH * scale)
  canvas.height = Math.round(logicalHeight * scale)
  const ctx = canvas.getContext('2d')!; ctx.scale(scale, scale)
  ctx.fillStyle = '#f7f7f3'; ctx.fillRect(0, 0, COMIC_EXPORT_WIDTH, logicalHeight)
  // 封面与阅读页使用同一张首格画面和同一标题，不是导出时额外添加的装饰页眉。
  const cover = await exportPanelImage(panels[0], 0)
  drawPanelImage(ctx, cover.image, { ...panels[0], layout: 'full' }, { x: 0, y: 0, w: COMIC_EXPORT_WIDTH, h: COMIC_COVER_HEIGHT })
  cover.image.src = ''
  const shade = ctx.createLinearGradient(0, COMIC_COVER_HEIGHT * .28, 0, COMIC_COVER_HEIGHT)
  shade.addColorStop(0, 'rgba(10,10,12,0)'); shade.addColorStop(1, 'rgba(10,10,12,.9)')
  ctx.fillStyle = shade; ctx.fillRect(0, 0, COMIC_EXPORT_WIDTH, COMIC_COVER_HEIGHT)
  const coverX = margin + 26
  ctx.fillStyle = '#b52f58'; ctx.fillRect(coverX, 52, 142, 48)
  ctx.fillStyle = '#fff'; ctx.font = '700 23px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillText('标题封面', coverX + 18, 84)
  ctx.font = '600 21px monospace'; ctx.fillText('COVER · 00', coverX + 164, 84)
  ctx.font = '950 102px "PingFang SC", "Microsoft YaHei", sans-serif'
  const coverLines = wrap(ctx, title || '我的漫画', COMIC_EXPORT_CONTENT_WIDTH - 52).slice(0, 3)
  const firstTitleBaseline = COMIC_COVER_HEIGHT - 205 - (coverLines.length - 1) * 112
  ctx.fillStyle = '#fff'; ctx.font = '600 25px monospace'
  ctx.fillText('SHENGMAN · ORIGINAL COMIC', coverX, firstTitleBaseline - 122)
  ctx.font = '950 102px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.lineJoin = 'round'; ctx.strokeStyle = '#191418'; ctx.lineWidth = 7
  coverLines.forEach((line, index) => {
    const lineY = firstTitleBaseline + index * 112
    ctx.strokeText(line, coverX, lineY); ctx.fillStyle = '#fff8f3'; ctx.fillText(line, coverX, lineY)
  })
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(margin + 26, COMIC_COVER_HEIGHT - 72); ctx.lineTo(COMIC_EXPORT_WIDTH - margin - 26, COMIC_COVER_HEIGHT - 72); ctx.stroke()
  ctx.fillStyle = '#fff'; ctx.font = '24px sans-serif'; ctx.fillText('生活入镜，故事成漫', margin + 26, COMIC_COVER_HEIGHT - 34)
  ctx.strokeStyle = '#111'; ctx.lineWidth = 8; ctx.strokeRect(0, 0, COMIC_EXPORT_WIDTH, COMIC_COVER_HEIGHT)
  let recoveredCount = 0
  for (const [panelIndex, { box, panel }] of placements.entries()) {
    // 每格绘制后立即释放解码图；绝不 Promise.all 同时解码几十张原图和重绘图。
    const loaded = await exportPanelImage(panel, panelIndex)
    if (loaded.recovered) recoveredCount += 1
    drawPanelImage(ctx, loaded.image, panel, box)
    loaded.image.src = ''
    ctx.strokeStyle = '#111'; ctx.lineWidth = panel.layout === 'breakout' ? 11 : 7; ctx.strokeRect(box.x, box.y, box.w, box.h)
    drawImpact(ctx, panel, box)
    panelText(ctx, panel, box, panelIndex)
  }
  ctx.fillStyle = '#111'; ctx.font = 'bold 26px sans-serif'; ctx.fillText(`完 · ${pages.length} PAGES · ${panels.length} PANELS · 生漫`, margin, logicalHeight - 48)
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('导出失败，请减少页数后重试')), 'image/png'))
  const outputWidth = canvas.width, outputHeight = canvas.height
  canvas.width = 1; canvas.height = 1
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${title || '我的漫画'}-日式长漫.png`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { width: outputWidth, height: outputHeight, panelCount: panels.length, recoveredCount }
}
