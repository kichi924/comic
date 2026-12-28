import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny'

export type TranscriptSegment = { start: number, end: number, text: string }
export type AudioAnalysis = {
  status: 'recognized' | 'no_audio'
  transcript: string
  segments: TranscriptSegment[]
}

function resample(samples: Float32Array, fromRate: number, toRate = 16000) {
  if (fromRate === toRate) return samples
  const length = Math.ceil(samples.length * toRate / fromRate)
  const output = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    const position = i * fromRate / toRate
    const left = Math.floor(position)
    const right = Math.min(samples.length - 1, left + 1)
    const mix = position - left
    output[i] = samples[left] * (1 - mix) + samples[right] * mix
  }
  return output
}

async function extractPcm(file: File, onProgress: (value: number, label: string) => void) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  const track = await input.getPrimaryAudioTrack()
  if (!track) return null
  if (!(await track.canDecode())) throw new Error('无法解码这个视频的音轨；请改用 AAC 音频的 H.264 MP4')
  const sink = new AudioBufferSink(track)
  const chunks: Float32Array[] = []
  let total = 0
  for await (const { buffer } of sink.buffers()) {
    const mono = new Float32Array(buffer.length)
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel)
      for (let i = 0; i < mono.length; i += 1) mono[i] += data[i] / buffer.numberOfChannels
    }
    const pcm = resample(mono, buffer.sampleRate)
    chunks.push(pcm)
    total += pcm.length
  }
  const pcm = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length }
  onProgress(48, `音轨已在本机提取，正在准备本地语音识别`)
  return pcm
}

async function withTimeout<T>(task: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds)
  })
  try {
    return await Promise.race([task, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function speechError(caught: unknown) {
  const detail = caught instanceof Error ? caught.message : String(caught)
  if (/超时/.test(detail)) return new Error(detail)
  if (/fetch|network|load|404|failed|内存|memory|wasm/i.test(detail)) {
    return new Error('本地语音模型加载或运行失败。请保持网络畅通并关闭其他大页面后重试；原视频和音轨不会上传。')
  }
  return new Error(`本地语音识别失败：${detail.slice(0, 160)}。请点击重试，不会退回纯图像理解。`)
}

type WhisperResult = { text: string, chunks?: Array<{ text: string, timestamp: [number, number | null] }> }
type WhisperTranscriber = (samples: Float32Array, options: Record<string, unknown>) => Promise<WhisperResult>
let transcriberPromise: Promise<WhisperTranscriber> | null = null

async function loadTranscriber(onProgress: (value: number, label: string) => void) {
  const { pipeline, env } = await import('@huggingface/transformers')
  // 模型文件按需下载到浏览器缓存，语音解码和识别始终只在本机执行。
  // 随站点自托管时可改成同源 /models/ 与 /ort/，无需改动识别流程。
  const localAssets = import.meta.env.VITE_LOCAL_AI_ASSETS === 'true'
  env.allowRemoteModels = !localAssets
  env.allowLocalModels = localAssets
  env.localModelPath = '/models/'
  env.remoteHost = import.meta.env.VITE_ASR_MODEL_HOST || new URL('/api/local-ai/models/', location.origin).href
  env.remotePathTemplate = '{model}/resolve/main/'
  env.useBrowserCache = true
  const wasm = env.backends.onnx.wasm!
  const runtimeRoot = localAssets
    ? '/ort/'
    : 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/'
  wasm.wasmPaths = {
    mjs: `${runtimeRoot}ort-wasm-simd-threaded.asyncify.mjs`,
    wasm: `${runtimeRoot}ort-wasm-simd-threaded.asyncify.wasm`,
  }
  wasm.numThreads = 1
  return await withTimeout(pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', {
    device: 'wasm',
    dtype: 'q8',
    local_files_only: localAssets,
    progress_callback: (event: { status?: string, progress?: number }) => {
      if (event.status === 'progress' && typeof event.progress === 'number') {
        onProgress(50 + Math.round(event.progress * 0.12), `正在加载本地语音识别模型 ${Math.round(event.progress)}%`)
      }
    },
  }), 180_000, '本地语音模型加载超时。请检查网络后点击重试；也可以换一台内存更充裕的设备。') as unknown as WhisperTranscriber
}

function getTranscriber(onProgress: (value: number, label: string) => void) {
  if (!transcriberPromise) {
    transcriberPromise = loadTranscriber(onProgress)
    void transcriberPromise.catch(() => { transcriberPromise = null })
  }
  return transcriberPromise
}

export async function analyzeAudio(file: File, onProgress: (value: number, label: string) => void, language: 'zh' | 'en'): Promise<AudioAnalysis> {
  onProgress(12, '正在本机检查视频音轨')
  const pcm = await extractPcm(file, onProgress)
  if (!pcm || pcm.length < 1600) return { status: 'no_audio', transcript: '', segments: [] }
  try {
    onProgress(50, '首次使用需下载语音模型到本机缓存；识别在浏览器本地运行，视频与音轨不会上传')
    const transcriber = await getTranscriber(onProgress)
    const audioSeconds = pcm.length / 16000
    const chunkSeconds = Math.min(30, Math.max(8, Math.ceil(audioSeconds) + 1))
    onProgress(64, `正在本机识别旁白解说与人物对白（${Math.ceil(audioSeconds)} 秒），请勿关闭页面`)
    const result = await withTimeout(transcriber(pcm, {
      chunk_length_s: chunkSeconds,
      stride_length_s: audioSeconds > chunkSeconds ? 3 : 0,
      return_timestamps: true,
      language,
      task: 'transcribe',
    }), 300_000, '本地语音识别超时。请关闭其他大页面后重试，或先剪短视频。')
    const transcript = result.text?.trim() || ''
    const segments = (result.chunks || []).map(chunk => ({
      start: chunk.timestamp[0], end: chunk.timestamp[1] ?? chunk.timestamp[0] + 2, text: chunk.text.trim(),
    })).filter(segment => segment.text)
    onProgress(72, transcript ? `本机语音识别完成，已提取 ${transcript.length} 字` : '音轨中未识别到清晰人声，将结合环境声与画面理解')
    return { status: 'recognized', transcript, segments }
  } catch (caught) {
    throw speechError(caught)
  }
}
