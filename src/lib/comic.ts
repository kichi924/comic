import type { SubjectBox } from '@/types'
import { inkPixelsCooperatively } from './print-ink'
export { inkPixels, LOCAL_STYLE_RECIPES } from './print-ink'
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

export async function stylizeFrame(src: string, style: StyleId, lineStrength?: number, onFace?: (box:SubjectBox)=>void) {
  if (!src) throw new Error('缺少原帧，无法进行本地漫画化')
  const image = await loadImage(src)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(720 / image.width, 1440 / image.height)
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const portrait = style === 'manga' ? await import('./manga-face') : null
    const faces = portrait ? (await (await import('./face-landmarks')).detectFaces(canvas)).filter(face =>
      Math.hypot((face[10].x-face[152].x)*canvas.width, (face[10].y-face[152].y)*canvas.height) >= 45) : []
    const original = faces.length ? new ImageData(pixels.data.slice(),canvas.width,canvas.height) : undefined
    await inkPixelsCooperatively(pixels.data, canvas.width, canvas.height, style, lineStrength)
    ctx.putImageData(pixels, 0, 0)
    if (portrait && original) {
      portrait.drawFaces(ctx,faces,original)
      const box=portrait.faceBounds(faces)
      if(box) onFace?.(box)
    }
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
  // A cached JPEG alone cannot restore the protected face coordinates.
  const missing = frames.filter(frame => style==='manga' || !cache.has(`${style}:${frame.id}`))
  const failedIds: string[] = []
  const faceBoxes = new Map<string, SubjectBox>()
  // A missing model is a batch failure. Don't repeatedly download it for every frame.
  let modelUnavailable=false
  await mapWithConcurrency(missing, concurrency, async frame => {
    if(modelUnavailable) { failedIds.push(frame.id); return }
    const key = `${style}:${frame.id}`
    try {
      const image = await stylizeFrame(frame.image, style, undefined, box=>faceBoxes.set(frame.id,box))
      cache.set(key, image)
      performance.mark('shengman-frame-styled')
    } catch {
      if (style === 'manga') modelUnavailable=true
      // 单格失败仍保留原帧，但不缓存失败；全部失败必须明确报错，不能伪装成风格已生效。
      failedIds.push(frame.id)
    }
  })
  if(style==='manga' && failedIds.length) throw new Error('人物漫画化未能完成。请检查浏览器是否支持 WebGL、模型能否加载或原帧是否可读，或换用其他画风。')
  if (missing.length > 0 && failedIds.length === missing.length) {
    throw new Error('本地漫画化未能读取有效原帧，请先恢复作品图片或重新选择原视频；未把原影视帧伪装成新风格')
  }
  return {
    images: new Map(frames.map(frame => [frame.id, cache.get(`${style}:${frame.id}`) || frame.image])),
    failedIds, faceBoxes,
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
