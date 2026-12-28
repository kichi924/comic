import type { StyleId } from './styles'
export type { StyleId } from './styles'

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

function inkEdges(source: ImageData, strength: number) {
  const { width: w, height: h, data } = source
  const output = new Uint8ClampedArray(data)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = (y * w + x) * 4
    const right = i + 4, down = i + w * 4
    const delta = Math.abs(data[i] - data[right]) + Math.abs(data[i + 1] - data[right + 1]) + Math.abs(data[i + 2] - data[right + 2]) + Math.abs(data[i] - data[down])
    if (delta > 58) {
      const amount = Math.min(.9, delta / 190 * strength)
      for (let c = 0; c < 3; c++) output[i + c] *= 1 - amount
    }
  }
  return new ImageData(output, w, h)
}

export async function stylizeFrame(src: string, style: StyleId, lineStrength = .8, colorStrength = .6) {
  const image = await loadImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = 720
  canvas.height = Math.round(720 * image.height / image.width)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const filters: Record<StyleId, string> = {
    watercolor: `saturate(${.8 + colorStrength * .3}) brightness(1.06) contrast(.96)`,
    urban: `saturate(${.25 + colorStrength * .25}) contrast(1.25) brightness(.96)`,
    romance: 'grayscale(.85) brightness(1.12) contrast(1.04)',
    noir: 'grayscale(1) contrast(1.65) brightness(1.1)',
    retro: 'grayscale(1) sepia(.35) contrast(1.45)',
    paper: `saturate(${.35 + colorStrength * .3}) sepia(.12) brightness(1.08)`,
    painted: 'saturate(1.18) brightness(1.09) contrast(.88) sepia(.08)',
    cityInk: 'grayscale(1) contrast(1.38) brightness(.98)',
    delicate: 'saturate(.72) brightness(1.13) contrast(.91)',
    inkColor: 'saturate(.68) contrast(1.28) sepia(.12)',
  }
  ctx.filter = filters[style]
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  ctx.filter = 'none'
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  ctx.putImageData(inkEdges(pixels, lineStrength * 1.35), 0, 0)
  pixels.data.fill(0)
  if (['noir', 'retro', 'cityInk'].includes(style)) {
    ctx.fillStyle = 'rgba(10,10,10,.12)'
    for (let y = 3; y < canvas.height; y += 6) for (let x = 3; x < canvas.width; x += 6) { ctx.beginPath(); ctx.arc(x, y, .75, 0, Math.PI * 2); ctx.fill() }
  }
  try {
    return await canvasToJpeg(canvas, .92)
  } finally {
    canvas.width = 1
    canvas.height = 1
    image.src = ''
  }
}

export async function stylizeFrames(
  frames: Array<{ id: string, image: string }>,
  style: StyleId,
  cache: Map<string, string>,
  concurrency = 2,
) {
  const missing = frames.filter(frame => !cache.has(`${style}:${frame.id}`))
  await mapWithConcurrency(missing, concurrency, async frame => {
    const key = `${style}:${frame.id}`
    const image = await stylizeFrame(frame.image, style)
    cache.set(key, image)
    performance.mark('shengman-frame-styled')
  })
  return new Map(frames.map(frame => [frame.id, cache.get(`${style}:${frame.id}`)!]))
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
