import { describe, expect, it } from 'vitest'
import { probeBudget, sampleBudget, sampleTimestamps, shouldRetryVideoDecode } from './video'

 describe('连续视频采样预算', () => {
  it('短视频不重复凑满三十张，长视频连续探测但只编码预算内画面', () => {
    expect(sampleBudget(10)).toBe(10)
    expect(probeBudget(10)).toBe(10)
    expect(sampleBudget(180)).toBe(30)
    expect(probeBudget(180)).toBe(180)
  })

  it('所有采样时间递增且不越过片尾', () => {
    const times = sampleTimestamps(180, 180)
    expect(times).toHaveLength(180)
    expect(times.every((time, index) => time >= 0 && time < 180 && (!index || time > times[index - 1]))).toBe(true)
  })

  it('iOS 解码器错误最多原地恢复三次，其他内容错误不误重试', () => {
    expect(shouldRetryVideoDecode(new Error('Decoder failure'), 0)).toBe(true)
    expect(shouldRetryVideoDecode(new Error('Decoder failure'), 2)).toBe(true)
    expect(shouldRetryVideoDecode(new Error('Decoder failure'), 3)).toBe(false)
    expect(shouldRetryVideoDecode(new Error('有效画面不足两格'), 0)).toBe(false)
  })
})
