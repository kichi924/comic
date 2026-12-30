import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputVideoTrack } from 'mediabunny'
import type { SubjectBox } from '@/types'
import { candidateBudget } from '@contracts/comic-rules'
import { adaptiveCutLevels, selectStoryboardIndexes } from './storyboard-selection'
import { imageHasVisibleContent, visibleImageMetrics } from './image-content'

export type FrameMetrics = {
  brightness: number
  warmth: number
  saturation: number
  motion: number
  width?: number
  height?: number
  sharpness?: number
  sceneChange?: number
  detailBox?: SubjectBox
}

export type ExtractedFrame = {
  id: string
  time: number
  image: string
  metrics: FrameMetrics
}

export function sampleBudget(duration: number) {
  return Math.min(COMIC_RULES_MAX_SAMPLES, Math.max(candidateBudget(duration), Math.ceil(duration)))
}
export function probeBudget(duration: number) {
  // 第一遍只保留低清特征，最多每秒一次；第二遍仅编码入选画面，避免手机上 Base64 堆积。
  return Math.min(180, Math.max(sampleBudget(duration), Math.ceil(duration)))
}
// 保留原来的时间覆盖预算，并在每个短镜头间增加低分辨率探针。
export function denseProbeBudget(duration: number) {
  return Math.min(360, Math.max(probeBudget(duration), Math.ceil(duration * (duration < 40 ? 4 : 2))))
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
  return Array.from({ length: count }, (_, index) => Math.min(
    Math.max(0, duration - 0.05),
    Math.max(0, duration * (index + 0.55) / count),
  ))
}

// 局部边缘密度只估计画面细节的集中区域，供本地稿避让，不推断脸部或身份。
export function estimateDetailBox(data: Uint8ClampedArray, width: number, height: number): SubjectBox | undefined {
  let total = 0, horizontal = 0, vertical = 0, x2 = 0, y2 = 0
  for (let y = 1; y < height - 1; y += 3) for (let x = 1; x < width - 1; x += 3) {
    const index = 4 * (width * y + x) + 1
    const gradient = Math.abs(data[index + 4] - data[index - 4]) + Math.abs(data[index + width * 4] - data[index - width * 4])
    const weight = Math.min(160, Math.max(0, gradient - 12))
    total += weight
    horizontal += weight * x
    vertical += weight * y
    x2 += weight * x * x
    y2 += weight * y * y
  }
  if (!total) return undefined
  function span(size: number, center: number, moment: number) {
    const radius = Math.max(size * .18, Math.min(size * .4, Math.sqrt(Math.max(0, moment - center * center)) * 1.65))
    const start = Math.max(0, Math.floor((center - radius) / size * 100))
    const end = Math.min(100, Math.ceil((center + radius) / size * 100))
    return [start, end - start]
  }
  const [x, w] = span(width, horizontal / total, x2 / total)
  const [y, h] = span(height, vertical / total, y2 / total)
  return { x, y, width: w, height: h }
}

export function measure(canvas: HTMLCanvasElement, preview: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  let brightness = 0, warmth = 0, saturation = 0, count = 0
  const signature: number[] = []
  for (let offset = 0; offset < data.length; offset += 64) {
    const red = data[offset], green = data[offset + 1], blue = data[offset + 2]
    brightness += (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255
    warmth += (red - blue) / 255
    saturation += (Math.max(red, green, blue) - Math.min(red, green, blue)) / 255
    count += 1
  }
  // 固定空间网格，跨分辨率可比；避免采样步长与画面宽度整除造成的偏差。
  for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) {
    const offset = 4 * (Math.floor((y + .5) * canvas.height / 12) * canvas.width + Math.floor((x + .5) * canvas.width / 16))
    signature.push(data[offset], data[offset + 1], data[offset + 2])
  }
  const visible = visibleImageMetrics(data, canvas.width, canvas.height)
  return {
    brightness: brightness / count,
    warmth: warmth / count,
    saturation: saturation / count,
    motion: 0,
    width: canvas.width,
    height: canvas.height,
    sharpness: visible.edgeEnergy,
    detailBox: estimateDetailBox(data, canvas.width, canvas.height),
    signature,
    usable: imageHasVisibleContent(canvas, preview),
  }
}

function difference(left: number[], right: number[]) {
  if (!left.length || !right.length) return 0
  let total = 0
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index += 1) total += Math.abs(left[index] - right[index])
  return total / length / 255
}

type Probe = { time: number, metrics: FrameMetrics, signature: number[], usable: boolean }

export function shouldRetryVideoDecode(error: unknown, recoveryCount: number) {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return recoveryCount < 3 && /Decoder failure|VideoDecoder|InvalidStateError|OperationError|AbortError/i.test(message)
}

function waitForVisiblePage() {
  if (typeof document === 'undefined' || !document.hidden) return Promise.resolve()
  return new Promise<void>(resolve => {
    const restore = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', restore)
      resolve()
    }
    document.addEventListener('visibilitychange', restore)
  })
}

async function decodePass(
  track: InputVideoTrack,
  timestamps: number[],
  width: number,
  height: number,
  onFrame: (canvas: HTMLCanvasElement, time: number, index: number) => Promise<void>,
  onRecovery: (count: number, index: number) => void,
) {
  let index = 0
  let recoveryCount = 0
  while (index < timestamps.length) {
    await waitForVisiblePage()
    const sink = new CanvasSink(track, {
      width, height, fit: 'fill', poolSize: 2,
      ...(recoveryCount ? { decoderOptions: { hardwareAcceleration: 'prefer-software' } } : {}),
    })
    const decoded = sink.canvasesAtTimestamps(timestamps.slice(index))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    try {
      while (index < timestamps.length) {
        const next = await decoded.next()
        if (next.done || !next.value) throw new Error(`第 ${index + 1} 个候选画面读取失败，请重新导出为 H.264 MP4 后重试`)
        context.drawImage(next.value.canvas, 0, 0, width, height)
        // 不重置 next.value.canvas：它属于 CanvasSink 的轮换池，重置会让后续解码只剩 1×1。
        await onFrame(canvas, next.value.timestamp, index)
        index += 1
      }
    } catch (error) {
      if (!shouldRetryVideoDecode(error, recoveryCount)) throw error
      recoveryCount += 1
      onRecovery(recoveryCount, index)
      // iOS 后台切换会使旧硬件解码器永久失效；回前台后新建软件解码器并续当前帧。
      await waitForVisiblePage()
    } finally {
      await decoded.return(undefined).catch(() => undefined)
      canvas.width = 1
      canvas.height = 1
    }
  }
  return recoveryCount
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
    if (!track.displayWidth || !track.displayHeight) throw new Error('视频画面尺寸无效，请重新导出后再试')
    url = URL.createObjectURL(file)

    const outputCount = sampleBudget(duration)
    const probeCount = denseProbeBudget(duration)
    const ratio = track.displayHeight / track.displayWidth
    if (!Number.isFinite(ratio) || ratio > 5 || ratio < .2) throw new Error('画面过长或过宽，请裁切成常规横屏或竖屏')
    const preview = document.createElement('canvas')
    const probes: Probe[] = []
    await decodePass(track, sampleTimestamps(duration, probeCount), 192, Math.max(2, Math.round(192 * ratio)), async (canvas, time, index) => {
      const measured = measure(canvas, preview)
      const previous = probes[probes.length - 1]
      const motion = previous ? difference(measured.signature, previous.signature) : 0
      if (time !== previous?.time) {
        const { signature, usable, ...metrics } = measured
        probes.push({ time, signature, usable, metrics: { ...metrics, motion, sceneChange: motion } })
      }
      onProgress(10 + Math.round((index + 1) / probeCount * 30), `连续探测画面 ${index + 1} / ${probeCount}`)
    }, (count, index) => onProgress(10 + Math.round(index / probeCount * 30), `解码器第 ${count} 次恢复，从探测画面 ${index + 1} 继续；已保留前面结果`))

    const readable = probes.filter(probe => probe.usable)
    // 单帧闪白或插黑后回到相同画面，不视为新场景。
    for (let i = 1; i + 1 < readable.length; i++) {
      const current = readable[i]
      const next = readable[i + 1]
      if (current.metrics.motion >= .18 && next.metrics.motion >= .18 && difference(readable[i - 1].signature, next.signature) < .04) {
        current.usable = false
        next.metrics.sceneChange = 0
      }
    }
    const stable = readable.filter(probe => probe.usable)
    const levels=adaptiveCutLevels(stable.map(f=>f.metrics.sceneChange??0))
    stable.forEach((probe,i)=>{probe.metrics.sceneChange=levels[i]})
    const selected = selectStoryboardIndexes(stable, outputCount).map(index => stable[index])
    if (selected.length < 2) throw new Error('清晰画面不足两格，请换用非纯色视频')
    // Protect line detail on faces and cap portrait memory on mobile.
    const width = Math.max(2, Math.min(track.displayWidth,720,Math.round(1120/ratio)))
    const height = Math.max(2, Math.round(width * ratio))
    const { canvasToJpeg } = await import('./comic')
    const frames: ExtractedFrame[] = []
    let previousSignature: number[] = []
    await decodePass(track, selected.map(probe => probe.time), width, height, async (canvas, _requestedTime, index) => {
      const measured = measure(canvas, preview)
      if (!measured.usable) {
        onProgress(42 + Math.round((index + 1) / selected.length * 27), `已跳过无有效内容的候选画面 ${index + 1}`)
        return
      }
      const actualTime = selected[index].time
      const motion = difference(measured.signature, previousSignature)
      previousSignature = measured.signature
      const image = await canvasToJpeg(canvas, 0.9)
      let id = `F${Math.round(actualTime * 1000)}`
      if (frames.some(frame => frame.id === id)) id += `-${index + 1}`
      frames.push({
        id, time: actualTime, image,
        metrics: {
          brightness: measured.brightness, warmth: measured.warmth, saturation: measured.saturation,
          motion, sceneChange: selected[index].metrics.sceneChange, detailBox: measured.detailBox,
          width: measured.width, height: measured.height, sharpness: measured.sharpness,
        },
      })
      performance.mark('shengman-frame-extracted')
      onProgress(42 + Math.round((index + 1) / selected.length * 27), `提取有效分镜 ${index + 1} / ${selected.length}`)
    }, (count, index) => onProgress(42 + Math.round(index / selected.length * 27), `解码器第 ${count} 次恢复，从分镜 ${index + 1} 继续；已保留 ${frames.length} 张有效画面`))
    if (frames.length < 2) throw new Error('有效画面不足两格，请换用主体清楚、不是黑场或纯色的视频片段')
    onProgress(72, `关键分镜已提取：${frames.length} 格，已排除空白画面`)
    return { frames, duration, url }
  } catch (error) {
    if (url) URL.revokeObjectURL(url)
    if (error instanceof Error && /Decoder failure|VideoDecoder|InvalidStateError|OperationError|AbortError/i.test(`${error.name} ${error.message}`)) {
      throw new Error('视频解码器在前后台切换后仍未恢复；音频和任务检查点已保留，请保持页面前台并从最近阶段重试')
    }
    throw error
  } finally {
    input.dispose()
  }
}
