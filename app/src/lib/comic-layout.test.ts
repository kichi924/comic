import { describe, expect, it } from 'vitest'
import { dialogueTailSide, dialogueTailTarget, getOverlayLayout, panelAspectRatio, panelHeight, sfxFontSize } from './overlay-layout'
import type { ComicPanel } from '@/types'
import { sampleBudget, sampleTimestamps } from './video'
import { mapWithConcurrency } from './comic'

describe('阅读与导出共用画幅', () => {
  it('通栏、半栏、跨页格保持固定长宽比', () => {
    expect(panelHeight('full', 1000)).toBe(800)
    expect(panelHeight('half', 491)).toBe(640)
    expect(panelHeight('breakout', 1000)).toBe(1040)
    expect(panelHeight('full', 350) / 350).toBeCloseTo(1 / panelAspectRatio('full'))
    expect(panelHeight('half', 175) / 175).toBeCloseTo(1 / panelAspectRatio('half'))
  })
})

describe('按视频长度控制本地抽帧', () => {
  it('十二秒视频不再固定抽三十帧', () => {
    expect(sampleBudget(12)).toBe(12)
  })
  it('长视频保留最多三十个候选采样', () => {
    expect(sampleBudget(60)).toBe(30)
    expect(sampleBudget(180)).toBe(30)
  })
  it('极短视频仍满足候选画面的最低预算', () => {
    expect(sampleBudget(1)).toBe(10)
  })
  it('解码取帧时间递增且不会越过片尾', () => {
    const times = sampleTimestamps(12, sampleBudget(12))
    expect(times).toHaveLength(12)
    expect(times.every((time, index) => time >= 0 && time < 12 && (!index || time > times[index - 1]))).toBe(true)
  })
})


describe('所有漫画文字统一避让', () => {
  const panel = {
    caption: '雨落下的时候，他想起约定', dialogue: '你还记得吗？', ambience: '沙沙', sfx: '哗啦',
    layout: 'full', subjectBox: { x: 35, y: 30, width: 30, height: 35 },
  } as ComicPanel
  it('旁白、对白、环境声与大字拟声词都使用主体避让位置', () => {
    const layout = getOverlayLayout(panel, 0)
    for (const kind of ['caption', 'dialogue', 'ambience', 'sfx'] as const) {
      const point = layout[kind]
      expect(point.x).toBeGreaterThanOrEqual(4)
      expect(point.x).toBeLessThanOrEqual(96)
      expect(point.x < 35 || point.x > 65 || point.y < 30 || point.y > 65).toBe(true)
    }
  })
  it('用户拖动后的明确位置优先于自动布局', () => {
    const moved = { ...panel, overlayPositions: { sfx: { x: 88, y: 82 } } }
    expect(getOverlayLayout(moved, 0).sfx).toMatchObject({ x: 88, y: 82 })
  })
  it('对白尾巴自动朝向主体，并允许用户明确覆盖方向', () => {
    const bubble = { ...getOverlayLayout(panel, 0).dialogue, x: 10, y: 47.5 }
    expect(dialogueTailSide(panel, bubble)).toBe('right')
    expect(dialogueTailTarget(panel, 'right')).toEqual({ x: 50, y: 47.5 })
    expect(dialogueTailSide({ ...panel, dialogueTail: 'top' }, bubble)).toBe('top')
  })
  it('拟声字在人物占比较大时自动收小，不再使用固定巨字', () => {
    const normal = { ...panel, subjectBox: { x: 5, y: 5, width: 20, height: 20 } }
    const crowded = { ...panel, subjectBox: { x: 5, y: 5, width: 70, height: 70 } }
    expect(sfxFontSize(crowded)).toBeLessThan(sfxFontSize(normal))
    expect(sfxFontSize(panel)).toBeLessThanOrEqual(88)
    expect(sfxFontSize({ ...panel, layout: 'half' })).toBeLessThanOrEqual(58)
  })
})


describe('本地漫画化有界并发', () => {
  it('保持结果顺序，同时限制峰值并发', async () => {
    let active = 0
    let peak = 0
    const values = await mapWithConcurrency([30, 5, 15, 1], 2, async delay => {
      active++
      peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, delay))
      active--
      return delay * 2
    })
    expect(values).toEqual([60, 10, 30, 2])
    expect(peak).toBe(2)
  })
  it('单张图片不创建多余工作器，空列表可直接完成', async () => {
    expect(await mapWithConcurrency([], 2, async value => value)).toEqual([])
    expect(await mapWithConcurrency([3], 2, async value => value + 1)).toEqual([4])
  })
})
