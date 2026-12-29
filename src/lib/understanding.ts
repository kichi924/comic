import { apiFetch } from './api'
import type { ExtractedFrame } from './video'
import type { AudioAnalysis } from './audio'
import { traceClientEvent } from './client-session'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function canReuseUnderstandingSubmission(job: {
  error?: unknown
  payload?: {
    submittedAt?: string
    understandingTaskId?: string
    understandingVisuals?: unknown
    understandingVisualBatches?: Record<string, unknown>
    understandingAnalysis?: unknown
    understandingStoryboardDraft?: unknown
  }
}, now = Date.now()) {
  const submittedTime = Date.parse(job.payload?.submittedAt || '')
  const hasResumeCheckpoint = Boolean(job.payload?.understandingVisuals || Object.keys(job.payload?.understandingVisualBatches || {}).length || job.payload?.understandingAnalysis || job.payload?.understandingStoryboardDraft)
  const recentlySubmitted = !Number.isFinite(submittedTime) || now - submittedTime < 5 * 60 * 1000
  return Boolean(job.payload?.understandingTaskId && job.payload?.submittedAt && !job.error && (recentlySubmitted || hasResumeCheckpoint))
}

export async function understandInBackground(
  jobId: string,
  duration: number,
  hint: string,
  frames: ExtractedFrame[],
  audio: AudioAnalysis,
  onProgress: (progress: number, label: string) => void,
  onSubmitted?: () => void,
) {
  let taskId = ''
  let submitted = false
  const job = await apiFetch(`/api/jobs/${jobId}`)
  if (job.payload?.understanding) {
    const existing = await apiFetch(`/api/jobs/${jobId}/understanding`)
    if (existing.status === 'complete') return existing.understanding
  }
  // 主流程会把状态重新置为 processing，因此还必须读取原错误；已有有效检查点的旧任务允许同号续作，避免重新冻结积分。
  const submittedTime = Date.parse(job.payload?.submittedAt || '')
  const canReuse = canReuseUnderstandingSubmission(job)
  taskId = job.payload?.understandingTaskId || crypto.randomUUID()
  traceClientEvent('理解检查点核对', {
    canReuse, hasVisualsCheckpoint: Boolean(job.payload?.understandingVisuals), visualBatchCheckpoints: Object.keys(job.payload?.understandingVisualBatches || {}).length, hasAnalysisCheckpoint: Boolean(job.payload?.understandingAnalysis), hasStoryboardDraft: Boolean(job.payload?.understandingStoryboardDraft),
    creationMode: job.payload?.creationMode || 'unknown', selectedAiStyle: job.payload?.aiStyle || 'unknown',
    submittedAgeSeconds: Number.isFinite(submittedTime) ? Math.round((Date.now() - submittedTime) / 1000) : -1,
  })
  // 任务编号和提交时间由服务端在获得租约后写入。不要把浏览器读取的旧 payload 回写。
  if (job.payload?.submittedAt) {
    const current = await apiFetch(`/api/jobs/${jobId}/understanding`)
    if (current.status === 'complete') return current.understanding
    submitted = current.status === 'processing' && !current.stale
  }
  const submit = async () => {
    traceClientEvent('开始提交画面理解', { candidateCount: frames.length, transcriptSegments: audio.segments.length, reusedTask: canReuse })
    await apiFetch(`/api/jobs/${jobId}/understand`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-task-id': taskId },
      body: JSON.stringify({
        duration,
        hint,
        panels: frames.map(frame => ({ time: frame.time, image: frame.image })),
        transcript: audio.transcript,
        transcriptSegments: audio.segments,
        audioStatus: audio.status,
        transcriptSource: audio.source || 'asr',
      }),
    })
    submitted = true
    traceClientEvent('画面理解提交已确认', { reusedTask: canReuse })
  }
  try {
    if (!submitted) await submit()
  } catch (error) {
    // POST 的响应可能只是在回程丢失。先查询同一个任务，不盲目重复上传候选图。
    if (!(error instanceof Error) || !error.message.startsWith('网络连接失败')) throw error
  }
  onSubmitted?.()
  onProgress(74, submitted ? '画面已提交，AI 正在核对画面、时间线与字幕' : '提交响应中断，正在核对服务器是否已收到任务')
  let networkFailures = 0
  for (let attempt = 0; attempt < 450; attempt += 1) {
    await wait(2000)
    try {
      const data = await apiFetch(`/api/jobs/${jobId}/understanding`)
      networkFailures = 0
      if (data.status === 'complete') { traceClientEvent('服务端理解结果已返回', { pollAttempt: attempt + 1 }); return data.understanding }
      if (data.status === 'failed') {
        traceClientEvent('服务端理解明确失败', { message: String(data.error || '画面理解失败').slice(0, 240), pollAttempt: attempt + 1 }, 'error')
        const terminal = new Error(data.error || '画面理解失败，请重试')
        terminal.name = 'UnderstandingFailedError'
        throw terminal
      }
      if (data.status === 'idle' && !submitted) { await submit(); onSubmitted?.() }
      if (attempt % 5 === 0) traceClientEvent('服务端理解进度心跳', { pollAttempt: attempt + 1, serverStatus: String(data.status || 'unknown'), progress: data.progress || 74, serverStage: String(data.stage || '').slice(0, 120), pageHidden: document.hidden })
      onProgress(Math.max(74, data.progress || 74), data.stage || 'AI 正在后台理解人物、动作与画面字幕')
    } catch (error) {
      if (error instanceof Error && (error.name === 'UnderstandingFailedError' || /任务不存在|积分/.test(error.message))) throw error
      networkFailures += 1
      traceClientEvent('理解查询异常', { pollAttempt: attempt + 1, networkFailures, pageHidden: document.hidden, message: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240) }, 'warn')
      if (networkFailures >= 5) throw new Error('进度连接暂时中断，请稍后在「我的作品」中恢复任务')
      onProgress(74, '网络波动，正在重新连接并核对进度')
    }
  }
  throw new Error('本次后台理解耗时较长，请稍后在「我的作品」中查看结果')
}
