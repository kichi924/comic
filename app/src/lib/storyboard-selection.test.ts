import { describe, expect, it } from 'vitest'
import { selectStoryboardIndexes } from './storyboard-selection'

describe('戏剧候选帧筛选', () => {
  it('全局高运动帧不会挤掉其他故事时间段', () => {
    const frames = Array.from({ length: 20 }, (_, index) => ({ metrics: { brightness: 0.5, motion: index < 5 ? 0.9 : 0.02 } }))
    const selected = selectStoryboardIndexes(frames, 10)
    expect(selected).toHaveLength(10)
    expect(new Set(selected).size).toBe(10)
    expect(selected.filter(index => index >= 10).length).toBeGreaterThanOrEqual(4)
    expect(selected).toEqual([...selected].sort((a, b) => a - b))
  })

  it('排除不可读过曝帧并处理空输入', () => {
    const frames = Array.from({ length: 6 }, () => ({ metrics: { brightness: 0.5, motion: 0.1 } }))
    frames[2].metrics.brightness = 1
    const selected = selectStoryboardIndexes(frames, 3)
    expect(selected).not.toContain(2)
    expect(selectStoryboardIndexes([], 5)).toEqual([])
  })
})
