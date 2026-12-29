import { signupCredits } from '../contracts/membership'
import { describe, expect, it } from 'vitest'
import { BILLING, CREDIT_PACKAGES, balanceHalfPanels, candidateBudget, creditsForTextUsage, emphasisKind, pageBudget, panelBudget, recommendMotion, recommendedSfx, titleArtFor, tokensPerCredit } from '../contracts/comic-rules'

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
    expect(Array.from({ length: 6 }, (_, index) => recommendMotion({}, index).enabled).filter(Boolean)).toHaveLength(4)
    expect(emphasisKind({ layout: 'breakout', action: '人物回头' })).toBe('focus')
    expect(emphasisKind({ layout: 'full', action: '快速冲刺' })).toBe('speed')
  })

  it('只在动作与强调格补夸张拟声字，并尊重模型已有拟声', () => {
    expect(recommendedSfx({ action: '汽车驶过街道' })).toBe('唰——！')
    expect(recommendedSfx({ action: '门被重重关上' })).toBe('咚！')
    expect(recommendedSfx({ action: '人物碰撞后落地' })).toBe('咚！')
    expect(recommendedSfx({ layout: 'breakout', action: '大雨穿过街道' })).toBe('哗——')
    expect(recommendedSfx({ layout: 'breakout', action: '人物回头' })).toBe('砰！')
    expect(recommendedSfx({ action: '汽车驶过', sfx: '轰隆' })).toBe('轰隆')
    expect(recommendedSfx({ action: '人物坐着' })).toBe('')
  })

  it('积分按人民币与输入输出 Token 分别精确折算', () => {
    expect(BILLING.creditsPerYuan).toBe(1000)
    expect(tokensPerCredit('input')).toBeCloseTo(76.9230769, 6)
    expect(tokensPerCredit('output')).toBeCloseTo(14.7058824, 6)
    expect(creditsForTextUsage(1_000_000, 0)).toBe(13_000)
    expect(creditsForTextUsage(0, 1_000_000)).toBe(68_000)
    expect(creditsForTextUsage(1000, 1000)).toBe(81)
    expect(6 * BILLING.redrawCreditsPerPanel).toBe(480)
    expect(CREDIT_PACKAGES.every(item => item.credits === item.yuan * BILLING.creditsPerYuan)).toBe(true)
  })

  it('所有风格封面和导出共享合法的艺术字色板', () => {
    for (const style of ['ghibli', 'hojo', 'toriyama', 'katsura', 'american', 'vermilion', 'noir', 'watercolor']) {
      const art = titleArtFor(style)
      expect(art.fill).toMatch(/^#[0-9A-F]{6}$/)
      expect(art.stroke).toMatch(/^#[0-9A-F]{6}$/)
      expect(art.shadow).toMatch(/^#[0-9A-F]{6}$/)
      expect(art.accent).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('连续两个半栏并排，单个半栏自动通栏', () => {
    const half = { layout: 'half' as const }
    const full = { layout: 'full' as const }
    expect(balanceHalfPanels([half, half, full]).map(panel => panel.layout)).toEqual(['half', 'half', 'full'])
    expect(balanceHalfPanels([full, half]).map(panel => panel.layout)).toEqual(['full', 'full'])
    expect(balanceHalfPanels([half, full, half]).map(panel => panel.layout)).toEqual(['full', 'full', 'full'])
  })
})


describe('新用户体验积分', () => {
  it('仅按部署配置赠送积分，默认零积分并拒绝非法金额', () => {
    expect(signupCredits(undefined)).toBe(0)
    expect(signupCredits('2000')).toBe(2000)
    for (const invalid of ['-1', '1.5', '100001', 'xyz']) expect(() => signupCredits(invalid)).toThrow()
  })
})
