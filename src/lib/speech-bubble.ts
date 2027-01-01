import type { DialogueTailSide } from './overlay-layout'

export const SPEECH_BUBBLE_WIDTH = 320
export const SPEECH_BUBBLE_HEIGHT = 240

export type SpeechBubblePoint = { x: number, y: number }

const defaultTips: Record<DialogueTailSide, SpeechBubblePoint> = {
  left: { x: 6, y: 160 },
  right: { x: 314, y: 160 },
  top: { x: 88, y: 4 },
  bottom: { x: 232, y: 236 },
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const n = (value: number) => Number(value.toFixed(2))

function safeTip(side: DialogueTailSide, point?: SpeechBubblePoint) {
  if (!point) return defaultTips[side]
  if (side === 'left') return { x: clamp(point.x, 2, 18), y: clamp(point.y, 82, 182) }
  if (side === 'right') return { x: clamp(point.x, 302, 318), y: clamp(point.y, 82, 182) }
  if (side === 'top') return { x: clamp(point.x, 58, 262), y: clamp(point.y, 2, 18) }
  return { x: clamp(point.x, 58, 262), y: clamp(point.y, 222, 238) }
}

/**
 * 一体式漫画对白气泡：椭圆弧线与尖尾曲线属于同一条闭合轮廓。
 * React SVG 与 Canvas Path2D 共用此路径，禁止再叠加独立三角形。
 */
export function speechBubblePath(side: DialogueTailSide, point?: SpeechBubblePoint) {
  const tip = safeTip(side, point)
  const pointAt = (x: number, y: number) => `${n(x)} ${n(y)}`
  // A generous oval body leaves room for the speaker's name and multiple lines.
  // Mirror the entire contour, including the tail, around the viewBox center.
  if (side === 'top' || side === 'bottom') {
    const p = (x: number, y: number) => pointAt(x, side === 'top' ? SPEECH_BUBBLE_HEIGHT - y : y)
    const base = clamp(tip.x * .45 + 88, 112, 208)
    return [
      `M${p(160, 6)}`,
      `C${p(269, 6)} ${p(312, 37)} ${p(312, 99)}`,
      `C${p(312, 165)} ${p(273, 188)} ${p(base + 18, 193)}`,
      `Q${p(base + 19, 212)} ${pointAt(tip.x, tip.y)}`,
      `Q${p(base - 9, 217)} ${p(base - 18, 193)}`,
      `C${p(47, 188)} ${p(8, 165)} ${p(8, 99)}`,
      `C${p(8, 37)} ${p(51, 6)} ${p(160, 6)} Z`,
    ].join(' ')
  }
  const p = (x: number, y: number) => pointAt(side === 'left' ? SPEECH_BUBBLE_WIDTH - x : x, y)
  const base = clamp(tip.y * .38 + 74, 94, 146)
  return [
    `M${p(144, 6)}`,
    `C${p(229, 6)} ${p(263, 33)} ${p(272, base - 18)}`,
    `Q${p(284, base - 5)} ${pointAt(tip.x, tip.y)}`,
    `Q${p(292, base + 18)} ${p(272, base + 18)}`,
    `C${p(263, 201)} ${p(229, 234)} ${p(144, 234)}`,
    `C${p(51, 234)} ${p(8, 198)} ${p(8, 120)}`,
    `C${p(8, 42)} ${p(51, 6)} ${p(144, 6)} Z`,
  ].join(' ')
}
