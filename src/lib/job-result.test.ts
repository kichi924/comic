import { beforeEach, describe, expect, it, vi } from 'vitest'

const request = vi.fn()
vi.mock('./api', () => ({ apiFetch: (...args: unknown[]) => request(...args) }))
vi.mock('./client-session', () => ({ ensureClientSession: vi.fn(), traceClientEvent: vi.fn() }))

import { persistComicResult, type ComicResult } from './job-result'

const pixel = 'data:image/jpeg;base64,/9j/2Q=='
const result = {
  title: '测试', hint: '', duration: 10, creationMode: 'faithful',
  panels: [
    { id: 'a', image: pixel, styledImage: pixel },
    { id: 'b', image: pixel, styledImage: pixel },
  ],
} as unknown as ComicResult

describe('漫画图片持久化与内存释放', () => {
  beforeEach(() => { request.mockClear(); request.mockImplementation(async (...args) => {
    const [, init] = args
    if (!init) throw new Error(`缺少上传参数：${JSON.stringify(args)}`)
    return { key: `${init.headers['x-asset-kind']}-key`, size: init.body.length }
  }) })

  it('数据库结果不存 Base64，显示结果改为归属校验 URL', async () => {
    const saved = await persistComicResult('job-1', result)
    expect(saved.result.panels.every(panel => panel.image === '' && panel.styledImage === '')).toBe(true)
    expect(saved.panels[0].image).toBe('/api/jobs/job-1/asset/image-key')
    expect(saved.panels[0].styledImage).toBe('/api/jobs/job-1/asset/image-key')
    expect(saved.panels.every(panel => !panel.image.startsWith('data:') && !panel.styledImage.startsWith('data:'))).toBe(true)
  })

  it('所有资产单路上传，避免手机并发缓冲', async () => {
    let active = 0
    let maximum = 0
    request.mockImplementation(async () => {
      active += 1; maximum = Math.max(maximum, active)
      await new Promise(resolve => setTimeout(resolve, 4))
      active -= 1
      return { key: 'same-key', size: 4 }
    })
    await persistComicResult('job-1', result)
    expect(maximum).toBe(1)
    // 相同 Base64 只上传一次，两格共用资产 key。
    expect(request).toHaveBeenCalledTimes(1)
  })
})
it('保存私有作品时保留本机 Live 引用，但不把原片地址和 Live 帧发送给服务端',async()=>{
  request.mockResolvedValueOnce({ key: 'image-key', size: 4 })
  const p={ ...result.panels[0], motionEnabled:true, motionSrc:'blob:local', liveFrames:['private'] }
  const saved=await persistComicResult('job-live',{...result,panels:[p]})
  expect(saved.panels[0].motionSrc).toBe('blob:local')
  expect(JSON.stringify(saved.result)).not.toMatch(/blob:local|private/)
})
