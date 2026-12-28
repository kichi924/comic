import { afterEach, describe, expect, it, vi } from 'vitest'
import { redrawInBackground, redrawTaskId, type RedrawInput } from './redraw'

vi.mock('./error-report', () => ({ recordClientError: vi.fn() }))

const input: RedrawInput = {
  style: 'ghibli', scene: '雨夜车站', action: '旅人收起车票', expression: '', composition: '', shot: '中景',
  characters: '', visualMood: '', bubbleSpace: '右上', panelIndex: 1, panelCount: 1, image: 'data:image/jpeg;base64,AA==',
}

function response(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => vi.restoreAllMocks())

describe('后台原片修饰', () => {
  it('提交后立即返回，再通过独立短请求取得图片', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(202, { status: 'processing', taskId: 'task' }))
      .mockResolvedValueOnce(response(200, { status: 'processing', taskId: 'task' }))
      .mockResolvedValueOnce(response(200, { status: 'complete', image: 'data:image/jpeg;base64,QQ==', balance: 20 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await redrawInBackground('job-1', input, () => undefined)
    expect(result.image).toBe('data:image/jpeg;base64,QQ==')
    const paths = fetchMock.mock.calls.map(call => call[0])
    expect(paths[0]).toBe('/api/jobs/job-1/redraw')
    expect(paths[1]).toMatch(/^\/api\/jobs\/job-1\/redraw\/[a-f0-9-]{36}$/)
    expect(paths[2]).toBe(paths[1])
    expect(fetchMock.mock.calls.every(call => call[0] !== '/api/redraw-panel')).toBe(true)
  })

  it('后台明确失败时保留服务端错误，不反复提交扣费', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(202, { status: 'processing' }))
      .mockResolvedValueOnce(response(200, { status: 'failed', error: '图像服务暂时不可用', refunded: true }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(redrawInBackground('job-1', input, () => undefined)).rejects.toThrow('图像服务暂时不可用')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('同一作品同一格同一画风使用稳定任务号', async () => {
    const first = await redrawTaskId('job-1', { ...input, panelId: 'panel-a' })
    const second = await redrawTaskId('job-1', { ...input, panelId: 'panel-a' })
    const otherPanel = await redrawTaskId('job-1', { ...input, panelId: 'panel-b' })
    expect(first).toMatch(/^[a-f0-9-]{36}$/)
    expect(second).toBe(first)
    expect(otherPanel).not.toBe(first)
  })

  it('提交响应丢失时先查询，确认不存在才用同一任务号重试', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('response lost'))
      .mockResolvedValueOnce(response(404, { error: '重绘任务不存在，请重新提交' }))
      .mockResolvedValueOnce(response(202, { status: 'processing' }))
      .mockResolvedValueOnce(response(200, { status: 'complete', image: 'data:image/jpeg;base64,QQ==' }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await redrawInBackground('job-1', input, () => undefined)
    expect(result.status).toBe('complete')
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(new Headers(posts[0][1]?.headers).get('x-task-id')).toBe(new Headers(posts[1][1]?.headers).get('x-task-id'))
  })

  it('轮询网络短暂中断后继续查询，不重新提交任务', async () => {
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => { callback(); return 0 }) as typeof setTimeout)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(202, { status: 'processing' }))
      .mockRejectedValueOnce(new TypeError('network interrupted'))
      .mockRejectedValueOnce(new TypeError('network interrupted'))
      .mockRejectedValueOnce(new TypeError('network interrupted'))
      .mockRejectedValueOnce(new TypeError('network interrupted'))
      .mockResolvedValueOnce(response(200, { status: 'complete', image: 'data:image/jpeg;base64,QQ==', balance: 20 }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await redrawInBackground('job-1', input, () => undefined)
    expect(result.status).toBe('complete')
    expect(fetchMock).toHaveBeenCalledTimes(6)
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })
})
