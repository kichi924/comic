import type { ComicPanel, SubjectBox } from '@/types'

export type OverlayKind = 'caption' | 'dialogue' | 'ambience' | 'sfx'
export type DialogueTailSide = Exclude<NonNullable<ComicPanel['dialogueTail']>, 'auto'>
export type OverlayPosition = {
  horizontal: 'left' | 'right'
  vertical: 'top' | 'bottom'
  x: number
  y: number
}
type Rect = { x: number, y: number, width: number, height: number }

// 阅读与 PNG 共用同一组画幅和文字位置，禁止导出时另起一套排版。
export const COMIC_EXPORT_WIDTH = 1080
export const COMIC_EXPORT_MARGIN = 40
export const COMIC_EXPORT_CONTENT_WIDTH = COMIC_EXPORT_WIDTH - COMIC_EXPORT_MARGIN * 2
export const COMIC_EXPORT_GAP = 18

export function panelAspectRatio(layout: ComicPanel['layout']) {
  if (layout === 'half') return 491 / 640
  if (layout === 'breakout') return 1000 / 1040
  return 1000 / 800
}

export function panelHeight(layout: ComicPanel['layout'], width: number) {
  return Math.round(width / panelAspectRatio(layout))
}

export const COMIC_TEXT = {
  caption: 32,
  captionLine: 43,
  dialogue: 40,
  dialogueLine: 52,
  ambience: 32,
} as const

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const paddedSubject = (subject: SubjectBox | null): Rect | null => subject ? {
  x: clamp(subject.x - 2, 0, 100), y: clamp(subject.y - 2, 0, 100),
  width: clamp(subject.width + 4, 0, 100), height: clamp(subject.height + 4, 0, 100),
} : null

function candidateRect(x: number, y: number, width: number, height: number): Rect {
  return { x: x - width / 2, y: y - height / 2, width, height }
}

// 拟声字保留漫画张力，但不再用接近整格四分之一屏的固定巨字。
export function sfxFontSize(panel: ComicPanel) {
  const subjectArea = panel.subjectBox ? panel.subjectBox.width * panel.subjectBox.height / 100 : 0
  const base = panel.layout === 'breakout' ? 104 : panel.layout === 'half' ? 58 : 88
  const crowdAdjustment = subjectArea > 38 ? .78 : subjectArea > 24 ? .9 : 1
  const lengthAdjustment = panel.sfx.length > 5 ? .78 : panel.sfx.length > 3 ? .9 : 1
  return Math.round(base * crowdAdjustment * lengthAdjustment)
}

export function sfxMetrics(panel: ComicPanel) {
  const fontSize = sfxFontSize(panel)
  const panelWidth = panel.layout === 'half' ? 491 : 1000
  return {
    fontSize,
    width: clamp(panel.sfx.length * fontSize * 1.08 / panelWidth * 100 + 5, 22, panel.layout === 'half' ? 72 : 76),
    height: clamp(fontSize * 1.55 / (panel.layout === 'half' ? 640 : panel.layout === 'breakout' ? 1040 : 800) * 100, 10, 20),
  }
}

export function dialogueTailSide(panel: ComicPanel, bubble: OverlayPosition): DialogueTailSide {
  if (panel.dialogueTail && panel.dialogueTail !== 'auto') return panel.dialogueTail
  const subject = panel.subjectBox
  if (!subject) return bubble.y < 50 ? 'bottom' : 'top'
  const dx = subject.x + subject.width / 2 - bubble.x
  const dy = subject.y + subject.height / 2 - bubble.y
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'top' : 'bottom'
}

export function dialogueTailTarget(panel: ComicPanel, side: DialogueTailSide) {
  const subject = panel.subjectBox
  if (subject) return { x: clamp(subject.x + subject.width / 2, 3, 97), y: clamp(subject.y + subject.height / 2, 3, 97) }
  return side === 'left' ? { x: 3, y: 55 } : side === 'right' ? { x: 97, y: 55 } : side === 'top' ? { x: 55, y: 3 } : { x: 55, y: 97 }
}

function placeText(
  kind: OverlayKind,
  panel: ComicPanel,
  index: number,
  occupied: Rect[],
): OverlayPosition {
  const half = panel.layout === 'half'
  const text = kind === 'dialogue' ? panel.dialogue : kind === 'caption' ? panel.caption : kind === 'ambience' ? panel.ambience : panel.sfx
  const lines = Math.max(1, Math.ceil(text.length / (kind === 'caption' ? (half ? 10 : 20) : kind === 'dialogue' ? 12 : 8)))
  const size = kind === 'caption'
    ? { width: half ? 88 : 60, height: 10 + lines * 7 }
    : kind === 'dialogue'
      ? { width: half ? 86 : 62, height: 14 + lines * 8 }
      : kind === 'ambience'
        ? { width: clamp(text.length * 6 + 5, 16, 42), height: 10 }
        : sfxMetrics(panel)
  const subject = paddedSubject(panel.subjectBox)
  const left = 3 + size.width / 2
  const right = 97 - size.width / 2
  const top = 4 + size.height / 2
  const bottom = 96 - size.height / 2
  const middle = clamp(50, top, bottom)
  const candidates = half
    ? [[50, top], [50, bottom], [50, middle]]
    : [[left, top], [right, top], [left, bottom], [right, bottom], [left, middle], [right, middle], [50, top], [50, bottom]]
  let best = candidates[0]
  let bestScore = Number.POSITIVE_INFINITY
  for (const [x, y] of candidates) {
    const rect = candidateRect(x, y, size.width, size.height)
    const subjectOverlap = subject ? overlap(rect, subject) / (subject.width * subject.height || 1) : 0
    const textOverlap = occupied.reduce((sum, other) => sum + overlap(rect, other), 0)
    // 主体遮挡代价最高；其次避免文字彼此重叠。无主体时保留轻微的左右节奏。
    const rhythm = subject ? 0 : ((x < 50 ? 0 : 1) === index % 2 ? 0 : 0.002)
    const score = subjectOverlap * 1000 + textOverlap * 4 + y * 0.00002 + rhythm
    if (score < bestScore) { bestScore = score; best = [x, y] }
  }
  const manual = panel.overlayPositions?.[kind]
  const x = clamp(manual?.x ?? best[0], 4, 96)
  const y = clamp(manual?.y ?? best[1], 4, 96)
  return { x, y, horizontal: x < 50 ? 'left' : 'right', vertical: y < 50 ? 'top' : 'bottom' }
}

export function getOverlayLayout(panel: ComicPanel, index: number) {
  const occupied: Rect[] = []
  const result = {} as Record<OverlayKind, OverlayPosition>
  for (const kind of ['caption', 'dialogue', 'ambience', 'sfx'] as const) {
    if (!panel[kind]) continue
    const position = placeText(kind, panel, index, occupied)
    result[kind] = position
    const soundSize = kind === 'sfx' ? sfxMetrics(panel) : null
    const width = soundSize?.width ?? (kind === 'caption' ? (panel.layout === 'half' ? 88 : 60) : kind === 'dialogue' ? (panel.layout === 'half' ? 86 : 62) : 30)
    const height = soundSize?.height ?? (kind === 'ambience' ? 10 : 28)
    occupied.push(candidateRect(position.x, position.y, width, height))
  }
  return result
}

export function overlayStyle(position: OverlayPosition) {
  return {
    left: `${position.x}%`, top: `${position.y}%`, right: 'auto', bottom: 'auto',
    transform: 'translate(-50%, -50%) rotate(var(--overlay-rotate, 0deg))',
  } as const
}
