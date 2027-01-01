import { afterEach, describe, expect, it, vi } from 'vitest'
import { redrawInBackground, redrawTaskId, type RedrawInput } from './redraw'
import { canReuseUnderstandingSubmission } from './understanding'
import { confirmedRedrawIds, authorizedRedrawPanelCount, needsUnderstandingBeforeRedrawRecovery, serverCreditBalance } from './redraw-state'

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
    const submitted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(submitted.recipeVersion).toBe('manga-v6')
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

  it('风格、原帧或分镜事实变化时使用新任务号，网络重试仍保持同号', async () => {
    const base = { ...input, panelId: 'panel-a', image: undefined, imageKey: 'source-a' }
    const first = await redrawTaskId('job-1', base)
    expect(await redrawTaskId('job-1', { ...base })).toBe(first)
    expect(await redrawTaskId('job-1', { ...base, style: 'katsura' })).not.toBe(first)
    expect(await redrawTaskId('job-1', { ...base, imageKey: 'source-b' })).not.toBe(first)
    expect(await redrawTaskId('job-1', { ...base, action: '旅人已经走出车站' })).not.toBe(first)
    expect(await redrawTaskId('job-1', { ...base, faceBox: { x: 10, y: 10, width: 20, height: 20 } })).not.toBe(first)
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


describe('卡住任务同号恢复', () => {
  const now = Date.parse('2026-12-26T14:00:00Z')
  const job = { payload: { understandingTaskId: '73f7d5eb-a54b-40d0-b6a2-d24faf1c2b7b', submittedAt: '2026-12-26T13:00:00Z', understandingVisuals: { candidateVisuals: [] } }, error: null }
  it('有视觉检查点的旧任务沿用原任务号，不重新冻结积分', () => {
    expect(canReuseUnderstandingSubmission(job, now)).toBe(true)
  })
  it('没有检查点的过期任务不复用，存在明确错误时也不复用', () => {
    expect(canReuseUnderstandingSubmission({ payload: { ...job.payload, understandingVisuals: undefined }, error: null }, now)).toBe(false)
    expect(canReuseUnderstandingSubmission({ ...job, error: '旧错误' }, now)).toBe(false)
  })
  it('只有分批视觉检查点的过期任务也可同号续作', () => {
    expect(canReuseUnderstandingSubmission({ payload: { ...job.payload, understandingVisuals: undefined, understandingVisualBatches: { 0: { usage: { inputTokens: 10, outputTokens: 2 } } } }, error: null }, now)).toBe(true)
  })
})


describe('v76 快照恢复与权威余额', () => {
  const snapshotJob = {
    status: 'processing', progress: 74,
    payload: { checkpoints: { generatedPanelIds: [] } },
    result: {
      creationMode: 'redraw',
      panels: ['P1', 'P2', 'P3'].map(id => ({ id, image: 'original', styledImage: '', redrawStatus: 'degraded' })),
    },
  }

  it('progress 74 且没有理解结果时不得重绘或finalize，即使旧版误写complete也一样', () => {
    expect(needsUnderstandingBeforeRedrawRecovery(snapshotJob)).toBe(true)
    expect(needsUnderstandingBeforeRedrawRecovery({ ...snapshotJob, status: 'complete', progress: 100 })).toBe(true)
  })

  it('只有明确理解失败基础稿可打开，或有完整服务端理解检查点才可续作', () => {
    expect(needsUnderstandingBeforeRedrawRecovery({
      ...snapshotJob, status: 'complete', result: { ...snapshotJob.result, understandingStatus: 'failed' },
    })).toBe(false)
    expect(needsUnderstandingBeforeRedrawRecovery({
      ...snapshotJob,
      payload: { understanding: { title: '雨夜车票' }, checkpoints: { understandingCompleteAt: '2026-12-28T08:00:00Z' } },
    })).toBe(false)
  })

  it('界面初始余额为0也不影响服务端100000积分授权三格', () => {
    const initialReactWallet = 0
    const server = serverCreditBalance({ balance: 100000 })
    expect(initialReactWallet).toBe(0)
    expect(authorizedRedrawPanelCount(3, server, 80)).toBe(3)
    expect(authorizedRedrawPanelCount(3, 0, 80)).toBe(0)
  })

  it('余额响应异常时直接失败，不把异常当成0积分自动降级', () => {
    expect(() => serverCreditBalance({})).toThrow('未提交任何付费重绘')
    expect(() => serverCreditBalance({ balance: -1 })).toThrow('未提交任何付费重绘')
    expect(() => serverCreditBalance({ balance: 1.5 })).toThrow('未提交任何付费重绘')
  })
})

it.each(['manga-v4','manga-v5','manga-v6'])('已付费 %s 原图与成果一致时不重复扣费，换帧后不复用', version=>{
  const panel={id:'a',image:'a',imageKey:'1',styledImage:'b',styledImageKey:'2',redrawStatus:'complete' as const,redrawStyle:'katsura',redrawRecipeVersion:version}
  const job={result:{creationMode:'redraw',aiStyle:'katsura',panels:[panel]}}
  const reuse=(source:typeof panel)=>confirmedRedrawIds([source],job,new Set(['a']),'katsura','manga-v6')
  expect([...reuse(panel)]).toEqual(['a'])
  expect(reuse({...panel,imageKey:'3'}).size).toBe(0)
})
