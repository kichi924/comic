import type { StyleId } from './styles'
export type { StyleId } from './styles'

type PanelMediaFields = {
  motionEnabled?: boolean
  motionType?: 'effect' | 'video'
  motionSrc?: string
  image?: string
  imageKey?: string
  styledImage?: string
  styledImageKey?: string
  redrawStatus?: 'pending' | 'processing' | 'complete' | 'degraded'
}

export function hasDistinctComicImage(panel: PanelMediaFields) {
  return Boolean(
    (panel.styledImageKey && panel.styledImageKey !== panel.imageKey) ||
    (panel.styledImage && panel.styledImage !== panel.image)
  )
}

export function hasDisplayableComicImage(panel: PanelMediaFields) {
  if (!panel.styledImage || (panel.redrawStatus && panel.redrawStatus !== 'complete')) return false
  return hasDistinctComicImage(panel)
}

export function shouldUseOriginalVideo(panel: PanelMediaFields) {
  const awaitingOriginal = Boolean(panel.redrawStatus && panel.redrawStatus !== 'complete')
  return Boolean(panel.motionEnabled && panel.motionType === 'video' && panel.motionSrc && (awaitingOriginal || !hasDistinctComicImage(panel)))
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); if (/^https?:/.test(src)) image.crossOrigin = 'anonymous'; image.onload = () => resolve(image); image.onerror = reject; image.src = src })
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<string>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) { reject(new Error('画面编码失败，请重试')); return }
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error || new Error('画面读取失败，请重试'))
      reader.readAsDataURL(blob)
    }, 'image/jpeg', quality)
  })
}

export async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>) {
  const results = new Array<R>(items.length)
  let next = 0
  const count = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: count }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index], index)
    }
  }))
  return results
}

export const LOCAL_STYLE_RECIPES: Record<StyleId, { filter: string, levels: number, mix: number, line: number, tone: 'none' | 'dots' | 'hatch' }> = {
  noir: { filter: 'grayscale(1) contrast(1.9) brightness(1.08)', levels: 4, mix: .96, line: 1.3, tone: 'dots' },
  urban: { filter: 'saturate(.38) contrast(1.38) brightness(.97)', levels: 5, mix: .9, line: 1.05, tone: 'none' },
  cityInk: { filter: 'grayscale(1) contrast(1.58) brightness(.98)', levels: 4, mix: .95, line: 1.4, tone: 'hatch' },
  retro: { filter: 'grayscale(.9) sepia(.55) contrast(1.52)', levels: 5, mix: .92, line: 1.18, tone: 'hatch' },
  romance: { filter: 'saturate(.58) brightness(1.13) contrast(1.06)', levels: 6, mix: .84, line: .68, tone: 'none' },
  painted: { filter: 'saturate(1.24) brightness(1.08) contrast(.94) sepia(.08)', levels: 6, mix: .88, line: .58, tone: 'none' },
  watercolor: { filter: 'saturate(.82) brightness(1.1) contrast(.94)', levels: 8, mix: .78, line: .48, tone: 'none' },
  delicate: { filter: 'saturate(.66) brightness(1.15) contrast(.92)', levels: 7, mix: .82, line: .52, tone: 'none' },
  inkColor: { filter: 'saturate(.74) contrast(1.42) sepia(.16)', levels: 5, mix: .93, line: 1.15, tone: 'none' },
  paper: { filter: 'saturate(.46) sepia(.18) brightness(1.1) contrast(1.06)', levels: 6, mix: .86, line: .78, tone: 'none' },
}

type InkPalette = { ink: [number, number, number], paper: [number, number, number], chroma: number }
const PALETTES: Record<StyleId, InkPalette> = {
  noir: { ink: [14, 14, 17], paper: [251, 250, 247], chroma: 0 },
  urban: { ink: [20, 34, 54], paper: [255, 226, 170], chroma: .66 },
  cityInk: { ink: [10, 17, 27], paper: [226, 237, 243], chroma: 0 },
  retro: { ink: [45, 19, 21], paper: [248, 218, 163], chroma: .2 },
  romance: { ink: [91, 51, 84], paper: [255, 240, 243], chroma: .94 },
  painted: { ink: [56, 48, 40], paper: [255, 245, 211], chroma: .90 },
  watercolor: { ink: [36, 69, 76], paper: [251, 253, 231], chroma: 1.02 },
  delicate: { ink: [56, 45, 73], paper: [247, 255, 255], chroma: 1.08 },
  inkColor: { ink: [7, 28, 31], paper: [234, 199, 151], chroma: 1.36 },
  paper: { ink: [69, 53, 41], paper: [255, 241, 200], chroma: 1.04 },
}

/** 亮度分阶保留原色相；边缘从未分阶的明度提取，以免把色带画成轮廓。 */
export function inkPixels(data: Uint8ClampedArray, width: number, height: number, style: StyleId, strength?: number) {
  const { levels, mix, line, tone } = LOCAL_STYLE_RECIPES[style]
  const { ink, paper, chroma } = PALETTES[style]
  const luminance = new Uint8Array(width * height)
  for (let i = 0; i < luminance.length; i++) {
    const p = 4 * i
    luminance[i] = (data[p] * 54 + data[p + 1] * 183 + data[p + 2] * 19) >> 8
  }
  const step = 255 / (levels - 1)
  const stepped = Float32Array.from({ length: 256 }, (_, l) => (l * (1 - mix) + Math.round(l / step) * step * mix) / 255)
  const lineStrength = strength ?? line
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x
    const l = luminance[i]
    let value = stepped[l]
    if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
      const left = luminance[i - 1], right = luminance[i + 1]
      const top = luminance[i - width], bottom = luminance[i + width]
      const gradient = Math.abs(right - left) + Math.abs(bottom - top)
      const ridge = Math.max(0, left + right + top + bottom - 4 * l)
      const edge = Math.min(.95, Math.max(0, gradient + ridge * .45 - 17) / 110 * lineStrength)
      // 轻柔变化区域平滑量化，保留高反差轮廓与瞳孔等微细深色结构。
      const shade = gradient < 24 ? (4 * l + left + right + top + bottom) >> 3 : l
      value = stepped[shade] * (1 - edge)
    }
    if (tone !== 'none' && value > .05 && value < .95) {
      // 亮处留白，中间调才铺网点。斜排线只进入阴面。
      const dx = (x + 3 * Math.floor(y / 6)) % 6 - 2.5
      const dy = y % 6 - 2.5
      if (tone === 'dots' && dx * dx + dy * dy < 7 * (1 - value)) value *= .42
      if (tone === 'hatch' && (x + y) % 6 === 0 && value < .68) value *= .62
    }
    const colorAmount = chroma * Math.min(1, .32 + value * 2)
    for (let c = 0; c < 3; c++) {
      const p = 4 * i + c
      data[p] = ink[c] + (paper[c] - ink[c]) * value + (data[p] - l) * colorAmount
    }
  }
}

export async function stylizeFrame(src: string, style: StyleId, lineStrength?: number) {
  if (!src) throw new Error('缺少原帧，无法进行本地漫画化')
  const image = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(720, Math.max(1, Math.round(1440 * image.width / image.height)))
  canvas.height = Math.max(1, Math.round(canvas.width * image.height / image.width))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const recipe = LOCAL_STYLE_RECIPES[style]
  ctx.filter = recipe.filter
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  ctx.filter = 'none'
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  inkPixels(pixels.data, canvas.width, canvas.height, style, lineStrength)
  ctx.putImageData(pixels, 0, 0)
  try {
    return await canvasToJpeg(canvas, .92)
  } finally {
    canvas.width = 1
    canvas.height = 1
    image.src = ''
  }
}

export async function stylizeFramesDetailed(
  frames: Array<{ id: string, image: string }>,
  style: StyleId,
  cache: Map<string, string>,
  concurrency = 2,
) {
  const missing = frames.filter(frame => !cache.has(`${style}:${frame.id}`))
  const failedIds: string[] = []
  await mapWithConcurrency(missing, concurrency, async frame => {
    const key = `${style}:${frame.id}`
    try {
      const image = await stylizeFrame(frame.image, style)
      cache.set(key, image)
      performance.mark('shengman-frame-styled')
    } catch {
      // 单格失败仍保留原帧，但不缓存失败；全部失败必须明确报错，不能伪装成风格已生效。
      failedIds.push(frame.id)
    }
  })
  if (missing.length > 0 && failedIds.length === missing.length) {
    throw new Error('本地漫画化未能读取有效原帧，请先恢复作品图片或重新选择原视频；未把原影视帧伪装成新风格')
  }
  return {
    images: new Map(frames.map(frame => [frame.id, cache.get(`${style}:${frame.id}`) || frame.image])),
    failedIds,
  }
}

export async function stylizeFrames(
  frames: Array<{ id: string, image: string }>,
  style: StyleId,
  cache: Map<string, string>,
  concurrency = 2,
) {
  return (await stylizeFramesDetailed(frames, style, cache, concurrency)).images
}

export function fallbackNarration(index: number, _time: number, _warmth: number, demo: boolean) {
  const demoLines = [
    ['雨夜。城市末班车即将进站。', '这班车，还会停吗？', '哗——', '远景'],
    ['车窗外的灯，一盏盏向后退去。', '我回来了。', '轰隆', '中景'],
    ['口袋里，那张旧车票还带着折痕。', '有人等你吗？', '沙…', '近景'],
    ['车票背面，是三年前留下的地址。', '去见她。', '咔哒', '特写'],
    ['门廊的灯忽然亮了。', '欢迎回来。', '咚！', '全景'],
    ['雨停以后，故事翻到下一页。', '这一次，不再错过。', '叮——', '大特写'],
  ] as const
  const generic = [
    ['故事从一个看似平常的瞬间开始。', '你注意到了吗？', '咚', '远景'],
    ['光线变化，某种预感悄然靠近。', '继续走。', '沙——', '中景'],
    ['画面突然转向，线索藏在这里。', '就是现在。', '唰！', '近景'],
    ['短暂的停顿，让情绪浮了上来。', '我还记得。', '…', '特写'],
    ['所有细节，都指向同一个答案。', '找到了。', '咔哒', '全景'],
    ['镜头落下，新的篇章刚刚开始。', '未完待续。', '砰！', '大特写'],
  ] as const
  const line = demo
    ? demoLines[index % demoLines.length]
    : ['', '', '', generic[index % generic.length][3]] as const
  return { caption: line[0], dialogue: line[1], sfx: line[2], shot: line[3] }
}
