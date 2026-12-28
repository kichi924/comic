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
  if (side === 'top') return { x: clamp(point.x, 58, 172), y: clamp(point.y, 2, 18) }
  return { x: clamp(point.x, 148, 262), y: clamp(point.y, 222, 238) }
}

/**
 * 一体式漫画对白气泡：椭圆弧线与尖尾曲线属于同一条闭合轮廓。
 * React SVG 与 Canvas Path2D 共用此路径，禁止再叠加独立三角形。
 */
export function speechBubblePath(side: DialogueTailSide, point?: SpeechBubblePoint) {
  const tip = safeTip(side, point)
  const base = defaultTips[side]
  const dx = (tip.x - base.x) * .35
  const dy = (tip.y - base.y) * .35
  const p = (x: number, y: number) => `${n(x)} ${n(y)}`
  const control = (x: number, y: number) => p(x + dx, y + dy)

  if (side === 'bottom') return [
    'M160 12',
    'C237 12 300 55 300 108',
    'C300 145 276 176 238 192',
    'C226 197 214 201 201 203',
    `Q${control(207, 219)} ${p(tip.x, tip.y)}`,
    `Q${control(198, 228)} 169 205`,
    'C91 202 20 161 20 108',
    'C20 55 83 12 160 12 Z',
  ].join(' ')

  if (side === 'top') return [
    'M160 220',
    'C83 220 20 177 20 124',
    'C20 87 44 56 82 40',
    'C94 35 106 31 119 29',
    `Q${control(113, 10)} ${p(tip.x, tip.y)}`,
    `Q${control(122, 18)} 169 27`,
    'C229 30 300 71 300 124',
    'C300 177 237 220 160 220 Z',
  ].join(' ')

  if (side === 'left') return [
    'M300 108',
    'C300 161 237 204 160 204',
    'C126 204 95 197 69 183',
    'C55 175 44 164 35 151',
    `Q${control(22, 154)} ${p(tip.x, tip.y)}`,
    `Q${control(24, 137)} 31 121`,
    'C22 104 20 90 23 73',
    'C34 30 90 12 160 12',
    'C237 12 300 55 300 108 Z',
  ].join(' ')

  return [
    'M20 108',
    'C20 161 83 204 160 204',
    'C194 204 225 197 251 183',
    'C265 175 276 164 285 151',
    `Q${control(298, 154)} ${p(tip.x, tip.y)}`,
    `Q${control(296, 137)} 289 121`,
    'C298 104 300 90 297 73',
    'C286 30 230 12 160 12',
    'C83 12 20 55 20 108 Z',
  ].join(' ')
}
