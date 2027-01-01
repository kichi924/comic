import { describe, expect, it } from 'vitest'
import { speechBubblePath } from './speech-bubble'

const sides = ['top', 'right', 'bottom', 'left'] as const

describe('一体式对白气泡', () => {
  it.each(sides)('%s 方向使用一条闭合曲线轮廓', side => {
    const path = speechBubblePath(side)
    expect(path.match(/M/g)).toHaveLength(1)
    expect(path.match(/Z/g)).toHaveLength(1)
    expect(path).toContain('Q')
    expect(path).not.toContain('L')
    expect(path).not.toMatch(/NaN|Infinity/)
  })

  it('保留人物目标对尖尾位置的影响', () => {
    expect(speechBubblePath('bottom', { x: 160, y: 236 })).toContain('160 236')
    expect(speechBubblePath('left', { x: 6, y: 110 })).toContain('6 110')
  })

  it('上、下方的尖尾都能朝左右任一侧人物倾斜', () => {
    expect(speechBubblePath('bottom', { x: 70, y: 236 })).toContain('70 236')
    expect(speechBubblePath('top', { x: 240, y: 4 })).toContain('240 4')
  })

  it('将过远目标约束在尖尾安全范围，避免轮廓反转', () => {
    expect(speechBubblePath('right', { x: 900, y: -100 })).toContain('318 82')
    expect(speechBubblePath('top', { x: -100, y: 900 })).toContain('58 18')
  })
})
