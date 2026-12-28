import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from './api'
import { finalizeJobWithRecovery, jobMatchesSave, patchJobWithRecovery } from './job-save'

import { clearClientError } from './error-report'

vi.mock('./api', () => ({ apiFetch: vi.fn() }))
vi.mock('./error-report', () => ({ clearClientError: vi.fn() }))
vi.mock('./client-session', () => ({ ensureClientSession: vi.fn(), traceClientEvent: vi.fn() }))
const mocked = vi.mocked(apiFetch)
const data = { status: 'complete', progress: 100, result: { panels: [{ id: 'p1' }] }, checkpoint: { finalSavedAt: '2026-12-08T01:00:00.000Z' } }
const savedJob = { status: 'complete', progress: 100, error: null, result: { panels: [{ id: 'p1' }] }, payload: { checkpoints: { finalSavedAt: '2026-12-08T01:00:00.000Z' } } }

afterEach(() => { vi.restoreAllMocks(); mocked.mockReset() })

describe('iOS 最终保存恢复', () => {
  it('只根据服务器状态与检查点确认保存，不凭进度猜测', () => {
    expect(jobMatchesSave(savedJob, data)).toBe(true)
    expect(jobMatchesSave({ ...savedJob, payload: { checkpoints: {} } }, data)).toBe(false)
    expect(jobMatchesSave({ ...savedJob, result: null }, data)).toBe(false)
    expect(jobMatchesSave({ ...savedJob, status: 'waiting_redraw' }, data)).toBe(false)
  })

  it('PATCH 响应丢失但服务器已保存时，不重发写入', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    mocked.mockRejectedValueOnce(new Error('网络连接失败，请检查网络后重试（Load failed）')).mockResolvedValueOnce(savedJob)
    const result = await patchJobWithRecovery('job-ios', data)
    expect(result.confirmedBy).toBe('server')
    expect(mocked).toHaveBeenCalledTimes(2)
    expect(mocked.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1)
    expect(clearClientError).toHaveBeenCalledWith(mocked.mock.calls[0][2]?.traceId)
  })

  it('服务器没有这次检查点时才用同一内容重试', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    mocked
      .mockRejectedValueOnce(new Error('网络连接失败，请检查网络后重试（Load failed）'))
      .mockResolvedValueOnce({ ...savedJob, payload: { checkpoints: {} } })
      .mockResolvedValueOnce({ ok: true, job: savedJob })
    const result = await patchJobWithRecovery('job-ios', data)
    expect(result.recovered).toBe(true)
    expect(mocked.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(2)
    const traces = mocked.mock.calls.map(([, , work]) => work?.traceId)
    expect(new Set(traces).size).toBe(1)
    expect(mocked.mock.calls.every(([, , work]) => work?.jobId === 'job-ios')).toBe(true)
  })

  it('明确的服务端错误不当作网络波动反复提交', async () => {
    mocked.mockRejectedValueOnce(new Error('请求失败（HTTP 500）'))
    await expect(patchJobWithRecovery('job-ios', data)).rejects.toThrow('HTTP 500')
    expect(mocked).toHaveBeenCalledTimes(1)
  })
})

describe('后台最终保存', () => {
  it('提交后立即返回，收到服务器检查点才确认', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    mocked.mockResolvedValueOnce({ status: 'processing' }).mockImplementationOnce(async () => ({
      status: 'complete', jobStatus: 'complete',
      checkpoints: { finalSavedAt: JSON.parse(String(mocked.mock.calls[0][1]?.body)).finalSavedAt },
    }))
    const result = await finalizeJobWithRecovery('job-ios', savedJob.result)
    expect(result.confirmedBy).toBe('server')
    expect(mocked.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })

  it('提交响应丢失但服务器已接收时只轮询，不重发整包', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    mocked.mockRejectedValueOnce(new Error('网络连接失败，请检查网络后重试（Load failed）')).mockImplementationOnce(async () => ({
      status: 'complete', jobStatus: 'complete',
      checkpoints: { finalSavedAt: JSON.parse(String(mocked.mock.calls[0][1]?.body)).finalSavedAt },
    }))
    const result = await finalizeJobWithRecovery('job-ios', savedJob.result)
    expect(result.recovered).toBe(true)
    expect(mocked.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })

  it('请求未送达才用同一保存编号重新提交', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    mocked
      .mockRejectedValueOnce(new Error('网络连接失败，请检查网络后重试（Load failed）'))
      .mockRejectedValueOnce(new Error('保存操作不存在（请求编号 test）'))
      .mockResolvedValueOnce({ status: 'processing' })
      .mockImplementationOnce(async () => ({
        status: 'complete', jobStatus: 'complete',
        checkpoints: { finalSavedAt: JSON.parse(String(mocked.mock.calls[0][1]?.body)).finalSavedAt },
      }))
    await finalizeJobWithRecovery('job-ios', savedJob.result)
    const posts = mocked.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(posts[0][1]?.headers).toEqual(posts[1][1]?.headers)
  })
})
