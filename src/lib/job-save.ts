import { apiFetch } from './api'
import { clearClientError } from './error-report'
import { ensureClientSession, traceClientEvent } from './client-session'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const networkFailure = (error: unknown) => error instanceof Error && error.message.startsWith('网络连接失败')

function sameValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}

export type JobMutation = {
  status?: string
  progress?: number
  stage?: string
  result?: unknown
  error?: string | null
  checkpoint?: Record<string, unknown>
}
type SavedJob = JobMutation & { payload?: { checkpoints?: Record<string, unknown> } }

/** PATCH 是幂等写入；响应丢失时只接受服务器实际状态，不根据本机进度猜测已保存。 */
export function jobMatchesSave(job: SavedJob | null | undefined, data: JobMutation) {
  if (!job) return false
  if (data.status !== undefined && job.status !== data.status) return false
  if (data.progress !== undefined && job.progress !== data.progress) return false
  if (data.result !== undefined && !job.result) return false
  if (data.error === null && job.error) return false
  if (data.checkpoint) {
    const checkpoints = job.payload?.checkpoints
    if (!checkpoints) return false
    for (const [key, value] of Object.entries(data.checkpoint)) {
      if (!sameValue(checkpoints[key], value)) return false
    }
  }
  return true
}

async function requestWithTimeout(url: string, init: RequestInit | undefined, timeoutMs: number, work: { traceId: string; jobId: string; stage: string; attempt: number }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try { return await apiFetch(url, { ...init, signal: controller.signal }, work) }
  finally { clearTimeout(timer) }
}

export async function finalizeJobWithRecovery(id: string, result: unknown, stage = '漫画已完成', onProgress?: (label: string) => void) {
  const operationId = crypto.randomUUID()
  const traceId = crypto.randomUUID()
  const finalSavedAt = new Date().toISOString()
  ensureClientSession(id)
  traceClientEvent('最终保存操作已创建', { operationId, finalSavedAt })
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-save-operation-id': operationId },
    body: JSON.stringify({ result, stage, finalSavedAt }),
  }
  const deadline = Date.now() + 180_000
  let accepted = false
  let attempt = 0
  let networkChecks = 0
  let lastError: unknown
  while (Date.now() < deadline) {
    if (!accepted || networkChecks >= 3) {
      attempt += 1
      networkChecks = 0
      onProgress?.(attempt > 1 ? '正在用同一保存编号恢复，不会重复生成画面' : '正在提交最终保存，图片已分别保存')
      try {
        const response = await requestWithTimeout(`/api/jobs/${id}/finalize`, init, 20_000, { traceId, jobId: id, stage: '提交最终后台保存', attempt })
        if (response.status === 'complete') {
          clearClientError(traceId)
          return { ...response, confirmedBy: 'server', recovered: attempt > 1 || Boolean(lastError), job: { status: 'complete', progress: 100, payload: { checkpoints: response.checkpoints } } }
        }
        accepted = true
        traceClientEvent('服务器已接收最终保存', { operationId, attempt })
        lastError = undefined
      } catch (error) {
        if (!networkFailure(error)) throw error
        lastError = error
      }
    }
    onProgress?.(accepted ? '服务器已接收最终保存，正在核对写入检查点；可以留在本页阅读' : '正在核对服务器是否已收到保存请求')
    await wait(900)
    try {
      const state = await requestWithTimeout(`/api/jobs/${id}/finalize/${operationId}`, undefined, 10_000, { traceId, jobId: id, stage: '轮询最终保存检查点', attempt })
      accepted = true
      networkChecks = 0
      if (state.status === 'complete' && state.jobStatus === 'complete' && state.checkpoints?.finalSavedAt === finalSavedAt) {
        traceClientEvent('最终检查点核对完成', { operationId, attempt })
        clearClientError(traceId)
        return { ...state, confirmedBy: 'server', recovered: attempt > 1 || Boolean(lastError), job: { status: 'complete', progress: 100, payload: { checkpoints: state.checkpoints } } }
      }
      if (state.status === 'failed') throw new Error(state.error || '服务器最终保存失败')
    } catch (error) {
      if (!networkFailure(error)) {
        if (error instanceof Error && error.message.includes('保存操作不存在') && !accepted) networkChecks = 3
        else throw error
      } else {
        lastError = error
        networkChecks += 1
      }
    }
  }
  const detail = lastError instanceof Error ? lastError.message : '服务器仍未返回最终检查点'
  throw new Error(`长漫仍保留在本页；服务器尚未确认最终保存，不会重复生成画面。请稍后在「我的作品」核对（${detail}）`)
}

export async function patchJobWithRecovery(id: string, data: JobMutation) {
  // 同一次保存及重试共用一个锚点，服务端可以把多次网络尝试归并到同一工作。
  const traceId = crypto.randomUUID()
  const init: RequestInit = {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  }
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await requestWithTimeout(`/api/jobs/${id}`, init, 20_000, { traceId, jobId: id, stage: data.stage || '保存作品', attempt: attempt + 1 })
      clearClientError(traceId)
      return { ...response, recovered: attempt > 0 }
    } catch (error) {
      if (!networkFailure(error)) throw error
      lastError = error
    }
    // iOS 的 Load failed 也可能发生在服务器已经提交之后。先读真实状态，命中即完成。
    for (let check = 0; check < 3; check += 1) {
      await wait(700)
      try {
        const job = await requestWithTimeout(`/api/jobs/${id}`, undefined, 10_000, { traceId, jobId: id, stage: '核对服务器保存状态', attempt: attempt + 1 })
        if (jobMatchesSave(job, data)) {
          clearClientError(traceId)
          return { ok: true, job, recovered: true, confirmedBy: 'server' }
        }
        break
      } catch (error) {
        if (!networkFailure(error)) throw error
        lastError = error
      }
    }
  }
  const detail = lastError instanceof Error ? lastError.message : '连接中断'
  throw new Error(`保存连接暂时中断，服务器尚未确认这次保存；本机作品仍保留，请打开「我的作品」核对后继续，不会重复生成画面（${detail}）`)
}
