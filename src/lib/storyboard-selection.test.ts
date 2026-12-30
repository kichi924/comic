import { describe, expect, it } from 'vitest'
import { adaptiveCutLevels, selectStoryboardIndexes } from './storyboard-selection'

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


describe('漫画候选画面可读性', () => {
  it('清晰稳定帧优先于剧烈变化的模糊转场', async () => {
    const { candidateReadabilityScore } = await import('./storyboard-selection')
    const clear = { metrics: { brightness: .5, motion: .14, sharpness: 14 } }
    const blurryTransition = { metrics: { brightness: .5, motion: .8, sharpness: 2 } }
    expect(candidateReadabilityScore(clear, 1)).toBeGreaterThan(candidateReadabilityScore(blurryTransition, 1))
  })

  it('同时间段内实际选择清晰动作峰值，而不是最剧烈变化帧', () => {
    const frames = [
      { metrics: { brightness: .5, motion: .08, sharpness: 10 } },
      { metrics: { brightness: .5, motion: .14, sharpness: 16 } },
      { metrics: { brightness: .5, motion: .9, sharpness: 1 } },
      { metrics: { brightness: .5, motion: .1, sharpness: 11 } },
    ]
    const selected = selectStoryboardIndexes(frames, 2)
    expect(selected).toContain(1)
    expect(selected).not.toContain(2)
  })
})

it('识别暗场中相对突变，排除连续摇摄和极低变化',()=>{
  expect(adaptiveCutLevels([0,.013,.084,.012,.01])[2]).toBe(.18)
  expect(adaptiveCutLevels([0,.09,.1,.09,.09])[2]).toBe(.1)
  expect(adaptiveCutLevels([0,0,.02,0,0])[2]).toBe(.02)
})
