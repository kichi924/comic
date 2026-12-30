import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny'

export type TranscriptSegment = { start: number, end: number, text: string }
export type AudioAnalysis = {
  status: 'recognized' | 'no_audio' | 'unavailable'
  source?: 'subtitles' | 'asr'
  transcript: string
  segments: TranscriptSegment[]
  error?: string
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
  // 按容器时间戳写入，片头延迟和音轨缺口保留静音，不能拼接后让整条对白提前。
  const pcm = new Float32Array(181 * 16000)
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) return null
    if (!(await track.canDecode())) throw new Error('无法解码这个视频的音轨；已保留纯画面基础稿')
    const sink = new AudioBufferSink(track)
    let total = 0
    for await (const { buffer, timestamp } of sink.buffers()) {
      const mono = new Float32Array(buffer.length)
      for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
        const data = buffer.getChannelData(channel)
        for (let index = 0; index < mono.length; index += 1) mono[index] += data[index] / buffer.numberOfChannels
      }
      const samples = resample(mono, buffer.sampleRate)
      const start = Math.round(timestamp * 16000)
      if (start >= pcm.length) break
      if (start + samples.length <= 0) continue
      const offset = Math.max(0, start)
      const slice = samples.subarray(Math.max(0, -start), pcm.length - start)
      pcm.set(slice, offset)
      total = Math.max(total, offset + slice.length)
    }
    onProgress(48, `音轨已在本机提取，正在准备本地语音识别`)
    return pcm.subarray(0, total)
  } finally {
    input.dispose()
  }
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
  return new Error(`本地语音识别失败：${detail.slice(0, 160)}。可改用导入字幕。`)
}

type WhisperResult = { text: string, chunks?: Array<{ text: string, timestamp: [number, number | null] }> }
type WhisperTranscriber = (samples: Float32Array, options: Record<string, unknown>) => Promise<WhisperResult>
let transcriberPromise: Promise<WhisperTranscriber> | null = null

async function loadTranscriber(onProgress: (value: number, label: string) => void) {
  const { pipeline, env } = await import('@huggingface/transformers')
  // 模型文件按需下载到浏览器缓存，语音解码和识别始终只在本机执行。
  // 随站点自托管时可改成同源 /models/，无需改动识别流程。
  const localAssets = import.meta.env.VITE_LOCAL_AI_ASSETS === 'true'
  env.allowRemoteModels = !localAssets
  env.allowLocalModels = localAssets
  env.localModelPath = '/models/'
  env.remoteHost = import.meta.env.VITE_ASR_MODEL_HOST || new URL('/api/local-ai/models/', location.origin).href
  env.remotePathTemplate = '{model}/resolve/main/'
  env.useBrowserCache = true
  const wasm = env.backends.onnx.wasm!
  // Serve the exact runtime pinned in package-lock. Only the model weights
  // need the configured host, no separate third-party JS runtime is fetched.
  const [loader,binary] = await Promise.all([
    import('onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'),
    import('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'),
  ])
  wasm.wasmPaths = {
    mjs: new URL(loader.default,location.origin).href,
    wasm: new URL(binary.default,location.origin).href,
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

async function transcribeMandarin(pcm:Float32Array, progress:(n:number,msg:string)=>void, signal?:AbortSignal):Promise<AudioAnalysis>{
  if(signal?.aborted)throw new Error('已跳过语音')
  progress(51,'正在准备普通话识别，首次加载约 60 MB，可跳过')
  const worker=new Worker(new URL('./zh-asr.worker.ts', import.meta.url),{type:'module'})
  let cancel:()=>void
  const task=new Promise<TranscriptSegment[]>((resolve,reject)=>{
    cancel=()=>reject(new Error('已跳过语音'))
    signal?.addEventListener('abort',cancel,{once:true})
    worker.onmessage=event=>{
      const {segments,error,progress:ratio}=event.data
      if(error)reject(new Error('普通话识别失败，可改用字幕或手动配文'))
      else if(segments)resolve(segments)
      else progress(52+Math.round(ratio*19),'本机转写 '+Math.round(ratio*100)+'%')
    }
    worker.onerror=()=>reject(new Error('此浏览器无法运行普通话识别，可改用字幕'))
    worker.postMessage(pcm,[pcm.buffer])
  })
  try {
    const segments=await withTimeout(task,240000,'语音识别超时，可导入字幕')
    if(segments.length>180)throw new Error('语句过多，请剪短视频')
    return {status:'recognized',source:'asr',segments,transcript:segments.map(s=>s.text).join(' ')}
  } finally {
    worker.terminate()
    signal?.removeEventListener('abort',cancel!)
  }
}

export async function analyzeAudio(file: File, onProgress: (value: number, label: string) => void, language: 'zh' | 'en', zhLocal=false, signal?:AbortSignal): Promise<AudioAnalysis> {
  onProgress(12, '正在本机检查视频音轨')
  const pcm = await extractPcm(file, onProgress)
  if (!pcm || pcm.length < 1600 || !pcm.some(sample => Math.abs(sample) > .0001)) return { status: 'no_audio', transcript: '', segments: [] }
  try {
    if(zhLocal && language==='zh')return await transcribeMandarin(pcm,onProgress,signal)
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
    })).filter(segment => segment.text && Number.isFinite(segment.start) && segment.start >= 0 && segment.start < audioSeconds)
      .map(segment => ({ ...segment, end: Math.min(audioSeconds, segment.end) }))
      .filter(segment => segment.end > segment.start)
      .sort((a, b) => a.start - b.start)
    if (transcript && !segments.length) throw new Error('未获得有效的语音时间码，可改为导入字幕')
    if (segments.length > 180 || transcript.length > 16000 || segments.some(segment => segment.text.length > 500)) {
      throw new Error('转写过长，请剪短视频或导入精简字幕')
    }
    onProgress(72, transcript ? `本机语音识别完成，已提取 ${transcript.length} 字` : '音轨中未识别到清晰人声，将只参考画面')
    return { status: 'recognized', source: 'asr', transcript, segments }
  } catch (caught) {
    throw speechError(caught)
  }
}

/** 语音是可选证据，不再是整次创作的单点故障。 */
export async function analyzeAudioOrDegrade(file: File, onProgress: (value: number, label: string) => void, language: 'zh' | 'en', zhLocal=false, signal?:AbortSignal): Promise<AudioAnalysis> {
  try {
    return await analyzeAudio(file, onProgress, language,zhLocal,signal)
  } catch (caught) {
    const error = caught instanceof Error ? caught.message : String(caught)
    onProgress(72, '语音不可用，已保留画面基础稿并继续纯画面理解')
    return { status: 'unavailable', transcript: '', segments: [], error: error.slice(0, 240) }
  }
}
