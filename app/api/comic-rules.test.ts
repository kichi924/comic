import { describe, expect, it } from 'vitest'
import { balanceHalfPanels, candidateBudget, emphasisKind, pageBudget, panelBudget, recommendMotion } from '../contracts/comic-rules'

describe('生漫分页预算', () => {
  it.each([
    [1, 5], [12, 5], [60, 5], [60.1, 10], [120, 10], [120.1, 15], [180, 15],
  ])('%i 秒最多 %i 页', (duration, pages) => {
    expect(pageBudget(duration)).toBe(pages)
  })

  it('每页最多五格，三分钟最多十五页七十五格', () => {
    expect(panelBudget(60)).toBe(25)
    expect(panelBudget(120)).toBe(50)
    expect(panelBudget(180)).toBe(75)
  })

  it('候选图数量有上限且满足理解输入', () => {
    expect(candidateBudget(12)).toBeGreaterThanOrEqual(5)
    expect(candidateBudget(180)).toBeLessThanOrEqual(30)
  })

  it('按分镜内容推荐不同动态与漫画强调线', () => {
    expect(recommendMotion({ action: '旅人站在雨中', ambience: '沙沙' }, 0).effect).toBe('rain')
    expect(recommendMotion({ action: '车辆冲过街道' }, 1)).toMatchObject({ type: 'video', effect: 'speed' })
    expect(recommendMotion({ action: '窗边的灯亮了' }, 2).effect).toBe('sparkle')
    expect(emphasisKind({ layout: 'breakout', action: '人物回头' })).toBe('focus')
    expect(emphasisKind({ layout: 'full', action: '快速冲刺' })).toBe('speed')
  })

  it('连续两个半栏并排，单个半栏自动通栏', () => {
    const half = { layout: 'half' as const }
    const full = { layout: 'full' as const }
    expect(balanceHalfPanels([half, half, full]).map(panel => panel.layout)).toEqual(['half', 'half', 'full'])
    expect(balanceHalfPanels([full, half]).map(panel => panel.layout)).toEqual(['full', 'full'])
    expect(balanceHalfPanels([half, full, half]).map(panel => panel.layout)).toEqual(['full', 'full', 'full'])
  })
})
