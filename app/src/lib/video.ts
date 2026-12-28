import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny'
import { candidateBudget } from '@contracts/comic-rules'
import { selectStoryboardIndexes } from './storyboard-selection'

export type FrameMetrics = {
  brightness: number
  warmth: number
  saturation: number
  motion: number
}

export type ExtractedFrame = {
  id: string
  time: number
  image: string
  metrics: FrameMetrics
}

export function sampleBudget(duration: number) {
  // 短视频不再固定抽 30 次；一秒一个候选已足够，长视频最多 30 次。
  return Math.min(COMIC_RULES_MAX_SAMPLES, Math.max(candidateBudget(duration), Math.ceil(duration)))
}
const COMIC_RULES_MAX_SAMPLES = 30
export const MAX_VIDEO_BYTES = 300 * 1024 * 1024

export function validateVideoFile(file: File) {
  if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {
    throw new Error('请选择 MP4、WebM、MOV 或 M4V 视频')
  }
  if (file.size > MAX_VIDEO_BYTES) {
    const size = (Math.ceil(file.size / 1024 / 1024 * 100) / 100).toFixed(2)
    throw new Error(`当前视频 ${size}MB，已超过 300MB 上限；请压缩到 300MB 以内，建议使用 720p H.264 MP4`)
  }
}

export function sampleTimestamps(duration: number, count: number) {
  return Array.from({ length: count }, (_, i) => Math.min(
    Math.max(0, duration - 0.05),
    Math.max(0, duration * (i + 0.55) / count),
  ))
}

function measure(canvas: HTMLCanvasElement): FrameMetrics & { signature: number[] } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let brightness = 0, warmth = 0, saturation = 0, n = 0
  const signature: number[] = []
  for (let i = 0; i < data.length; i += 64) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    brightness += (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255
    warmth += (r - b) / 255
    saturation += (Math.max(r, g, b) - Math.min(r, g, b)) / 255
    n++
  }
  for (let i = 0; i < data.length; i += 320) signature.push(data[i], data[i + 1], data[i + 2])
  return { brightness: brightness / n, warmth: warmth / n, saturation: saturation / n, motion: 0, signature }
}

function difference(a: number[], b: number[]) {
  if (!a.length || !b.length) return 0
  let total = 0
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i++) total += Math.abs(a[i] - b[i])
  return total / length / 255
}

export async function analyzeVideo(file: File, onProgress: (value: number, label: string) => void): Promise<{ frames: ExtractedFrame[], duration: number, url: string }> {
  validateVideoFile(file)
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  let url = ''
  try {
    onProgress(8, '正在本机读取视频轨道')
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw new Error('当前浏览器无法解码这个视频，请重新导出为 H.264 MP4 后重试')
    const duration = await track.computeDuration()
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长，请重新导出后再试')
    if (duration > 180.5) throw new Error(`当前视频为 ${Math.ceil(duration)} 秒，请裁剪到 3 分钟以内`)
    url = URL.createObjectURL(file)

    const panelCount = candidateBudget(duration)
    const sampleCount = sampleBudget(duration)
    const width = panelCount > 10 ? 384 : 448
    const height = Math.max(2, Math.round(width * track.displayHeight / track.displayWidth))
    // 直接按递增时间戳解码，不再依赖手机浏览器容易丢失 seeked 事件的 HTMLVideoElement。
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 })
    const decoded = sink.canvasesAtTimestamps(sampleTimestamps(duration, sampleCount))
    const canvas = document.createElement('canvas')
    canvas.width = width; canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const candidates: Array<ExtractedFrame & { signature: number[] }> = []
    const { canvasToJpeg } = await import('./comic')
    for (let i = 0; i < sampleCount; i++) {
      const next = await decoded.next()
      if (next.done || !next.value) throw new Error(`第 ${i + 1} 个候选画面读取失败，请重新导出为 H.264 MP4 后重试`)
      const sourceCanvas = next.value.canvas
      ctx.drawImage(sourceCanvas, 0, 0, width, height)
      // CanvasSink 会轮换复用这块画布，保留它的解码尺寸。
      const measured = measure(canvas)
      const previous = candidates[candidates.length - 1]
      const motion = previous ? difference(measured.signature, previous.signature) : 0
      // 异步 JPEG 编码把压缩移出主线程；每帧完成后再复用同一块画布。
      const image = await canvasToJpeg(canvas, 0.68)
      candidates.push({ id: crypto.randomUUID(), time: next.value.timestamp, image, metrics: { brightness: measured.brightness, warmth: measured.warmth, saturation: measured.saturation, motion }, signature: measured.signature })
      performance.mark('shengman-frame-extracted')
      onProgress(12 + Math.round((i + 1) / sampleCount * 58), `分析画面 ${i + 1} / ${sampleCount}`)
    }
    await decoded.return(undefined)

    // 事实分镜技能：先保留每个时间段，再在局部邻域选择动作变化与可读曝光。
    const unique = selectStoryboardIndexes(candidates, panelCount)
    const frames = unique.map(i => {
      const { signature: _signature, ...frame } = candidates[i]
      return frame
    })
    canvas.width = 1; canvas.height = 1
    onProgress(72, '关键分镜已提取')
    return { frames, duration, url }
  } catch (error) {
    if (url) URL.revokeObjectURL(url)
    throw error
  } finally {
    input.dispose()
  }
}
