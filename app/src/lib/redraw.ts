import { apiFetch } from './api'
import { traceClientEvent } from './client-session'

export type RedrawInput = {
  style: string
  scene: string
  action: string
  expression: string
  composition: string
  shot: string
  characters: string
  visualMood: string
  bubbleSpace: '左上' | '右上'
  panelIndex: number
  panelCount: number
  panelId?: string
  image?: string
  imageKey?: string
  identityReferenceKeys?: string[]
}

const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))

/** 同一作品、同一格、同一画风永远得到同一个任务号，网络重试不会再次扣费。 */
export async function redrawTaskId(jobId: string, input: RedrawInput) {
  const source = new TextEncoder().encode(`${jobId}:${input.panelId || input.panelIndex}:${input.style}`)
  const digest = await crypto.subtle.digest('SHA-256', source)
  const hex = Array.from(new Uint8Array(digest).slice(0, 16), value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function redrawInBackground(
  jobId: string,
  input: RedrawInput,
  onProgress: (label: string) => void,
) {
  if (!jobId) throw new Error('当前作品任务不存在，请先保存作品再重试')
  const taskId = await redrawTaskId(jobId, input)
  traceClientEvent('提交单格画面生成', { panelId: input.panelId || input.panelIndex, panelIndex: input.panelIndex, hasReusableReference: Boolean(input.imageKey) })
  const submit = async () => apiFetch(`/api/jobs/${jobId}/redraw`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-task-id': taskId },
    body: JSON.stringify(input),
  })
  let submitted = false
  try {
    const response = await submit()
    submitted = true
    if (response.status === 'complete' && response.image) { traceClientEvent('单格已有完成结果', { panelId: input.panelId || input.panelIndex }); return response }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('网络连接失败')) throw error
  }
  let networkFailures = 0
  for (let attempt = 0; attempt < 450; attempt += 1) {
    await wait(2000)
    try {
      const result = await apiFetch(`/api/jobs/${jobId}/redraw/${taskId}`)
      networkFailures = 0
      if (result.status === 'complete' && result.image) { traceClientEvent('单格画面生成完成', { panelId: input.panelId || input.panelIndex, pollAttempt: attempt + 1 }); return result }
      if (result.status === 'failed') {
        traceClientEvent('单格画面生成失败', { panelId: input.panelId || input.panelIndex, message: String(result.error || '').slice(0, 240), pollAttempt: attempt + 1 }, 'error')
        const error = new Error(result.error || 'AI 重绘失败，当前作品已保留') as Error & { requestId?: string }
        error.requestId = result.requestId
        throw error
      }
      if (attempt > 0 && attempt % 15 === 0) onProgress('图像仍在后台生成，不需要重新提交；已完成的本格不会重复扣费')
    } catch (error) {
      if (error instanceof Error && !/^(网络连接失败|重绘任务不存在)/.test(error.message)) throw error
      // 只有查询确认任务不存在时才用同一个任务号重试提交；服务端按任务号幂等扣费。
      if (!submitted && error instanceof Error && error.message.startsWith('重绘任务不存在')) {
        try { await submit(); submitted = true; networkFailures = 0; continue }
        catch (submitError) {
          if (!(submitError instanceof Error) || !submitError.message.startsWith('网络连接失败')) throw submitError
        }
      }
      networkFailures += 1
      if (networkFailures >= 5) throw new Error('网络连续中断，请稍后在「我的作品」继续；同一格不会重复扣费')
      onProgress('网络波动，正在核对本格后台任务，不会重新扣费')
    }
  }
  throw new Error('本次后台重绘等待过久，请稍后继续；未成功的任务会退回积分')
}
