import { balanceHalfPanels } from '@contracts/comic-rules'
import type { ComicPanel, SubjectBox } from '@/types'
import { SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH } from './speech-bubble'

export type OverlayKind = 'caption' | 'dialogue' | 'ambience' | 'sfx'
export type DialogueTailSide = Exclude<NonNullable<ComicPanel['dialogueTail']>, 'auto'>
type Point = { x: number, y: number }
type Size = { width: number, height: number }
type Rect = Point & Size

// Geometry is in logical pixels, except saved positions and visual evidence boxes (%).
export const COMIC_EXPORT_WIDTH = 1080
export const COMIC_EXPORT_MARGIN = 40
export const COMIC_EXPORT_CONTENT_WIDTH = COMIC_EXPORT_WIDTH - COMIC_EXPORT_MARGIN * 2
export const COMIC_EXPORT_GAP = 18
const HALF_WIDTH = (COMIC_EXPORT_CONTENT_WIDTH - COMIC_EXPORT_GAP) / 2
const INSET = 12
export const LETTER_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'

export function panelAspectRatio(layout: ComicPanel['layout']) {
  if (layout === 'half') return HALF_WIDTH / 640
  if (layout === 'breakout') return 1000 / 1040
  return 1000 / 800
}

export function panelHeight(layout: ComicPanel['layout'], width: number) {
  return Math.round(width / panelAspectRatio(layout))
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// Matching the source ratio keeps the actual face at the coordinates used by the model.
// AI redraws are generated on a 1152 × 864 canvas. Old projects may lack dimensions.
function frameSize(panel: ComicPanel) {
  const width = panel.layout === 'half' ? HALF_WIDTH : COMIC_EXPORT_CONTENT_WIDTH
  const metrics = panel.metrics
  const ratio = panel.redrawStatus === 'complete' && panel.styledImage
    ? 4 / 3
    : metrics?.width && metrics?.height ? metrics.width / metrics.height : 0
  return { width, height: ratio > 0 ? Math.round(width / clamp(ratio, .45, 2.5)) : panelHeight(panel.layout, width) }
}

export function sfxFontSize(panel: ComicPanel) {
  const area = panel.subjectBox ? panel.subjectBox.width * panel.subjectBox.height / 100 : 0
  const base = panel.layout === 'breakout' ? 120 : panel.layout === 'half' ? 64 : 96
  const available = (panel.layout === 'half' ? HALF_WIDTH : COMIC_EXPORT_CONTENT_WIDTH) - 48
  return Math.floor(Math.min(base * (area > 38 ? .78 : area > 24 ? .9 : 1), available / (Math.max(1, Array.from(panel.sfx).length) + .5)))
}

export function dialogueTailSide(panel: ComicPanel, bubble: Point): DialogueTailSide {
  if (panel.dialogueTail && panel.dialogueTail !== 'auto') return panel.dialogueTail
  if (bubble.y > 100) return 'top'
  const speaker = panel.faceBox || panel.subjectBox
  if (!speaker) return bubble.y < 50 ? 'bottom' : 'top'
  const dx = speaker.x + speaker.width / 2 - bubble.x
  const dy = speaker.y + speaker.height / 2 - bubble.y
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'top' : 'bottom'
}

export function dialogueTailTarget(panel: ComicPanel, side: DialogueTailSide) {
  const speaker = panel.faceBox || panel.subjectBox
  if (speaker) {
    // A right-pointing tail approaches the *left* edge of the face.
    if (side === 'left' || side === 'right') return {
      x: clamp(side === 'left' ? speaker.x + speaker.width + 1.5 : speaker.x - 1.5, 0, 100),
      y: clamp(speaker.y + speaker.height * .52, 0, 100),
    }
    return {
      x: clamp(speaker.x + speaker.width / 2, 0, 100),
      y: clamp(side === 'top' ? speaker.y + speaker.height + 1.5 : speaker.y - 1.5, 0, 100),
    }
  }
  return side === 'left' ? { x: 0, y: 55 } : side === 'right' ? { x: 100, y: 55 } : side === 'top' ? { x: 55, y: 0 } : { x: 55, y: 100 }
}

type TextRun = { text: string, fontSize: number, speaker?: boolean }
type LetterBox = Size & { lines: TextRun[] }
export type Lettering = LetterBox & {
  kind: OverlayKind
  rect: Rect
  outside: boolean
  bubble?: ReturnType<typeof dialogueBubbleGeometry>
}
export type PanelLayout = { frame: Size, height: number, lettering: Lettering[] }

// Use the same breaks in browser SVG and canvas export. Never truncate a transcript.
// Keep punctuation off the beginning of a line when there is room to move one character.
function wrap(text: string, length: number) {
  const lines: string[] = []
  for (const part of text.split(/\r?\n/)) {
    const chars = Array.from(part.trim())
    while (chars.length) {
      const breakAt = chars[length] && /[，。！？：、…」』）,.!?]/.test(chars[length]) ? length - 1 : length
      lines.push(chars.splice(0, breakAt).join(''))
    }
  }
  return lines
}

const textWidth = (run: TextRun) => Array.from(run.text).length * run.fontSize
export const lineHeight = (run: TextRun) => Math.ceil(run.fontSize * 1.24)
const textHeight = (lines: TextRun[]) => lines.reduce((sum, run) => sum + lineHeight(run), 0)

function measure(panel: ComicPanel, kind: OverlayKind, frame: Size): LetterBox {
  const half = panel.layout === 'half'
  const text = panel[kind].trim()
  const maxWidth = frame.width - 2 * INSET
  if (kind === 'sfx' || kind === 'ambience') {
    const fontSize = kind === 'sfx' ? sfxFontSize(panel) : 41
    const line = { text, fontSize }
    // Include the slanted lettering, keyline and shadow in its collision box.
    const width = Math.min(maxWidth, Math.ceil(textWidth(line) + fontSize * .5))
    return { width, height: Math.ceil(fontSize * 1.45 + width * .13), lines: [line] }
  }
  if (kind === 'caption') {
    const fontSize = half ? 41 : 44
    const lines = wrap(text, half ? 9 : 15).map(text => ({ text, fontSize }))
    return { width: Math.min(maxWidth, Math.max(...lines.map(textWidth)) + 56), height: textHeight(lines) + 28, lines }
  }
  const fontSize = half ? 44 : 50
  const lines: TextRun[] = [
    ...wrap(panel.speaker || '', half ? 8 : 13).map(text => ({ text, fontSize: 34, speaker: true })),
    ...wrap(text, half ? 6 : 10).map(text => ({ text, fontSize })),
  ]
  return {
    width: Math.min(maxWidth, Math.max(260, Math.ceil(Math.max(...lines.map(textWidth)) / .66) + 24)),
    height: Math.max(165, Math.ceil(textHeight(lines) / .60) + 40),
    lines,
  }
}

export function dialogueBubbleGeometry(panel: ComicPanel, bubble: Point, frame = frameSize(panel), size: Size = measure(panel, 'dialogue', frame)) {
  const width = size.width * 100 / frame.width
  const height = size.height * 100 / frame.height
  const side = dialogueTailSide(panel, bubble)
  const target = dialogueTailTarget(panel, side)
  return {
    side, width, height, target,
    tip: {
      x: (target.x - (bubble.x - width / 2)) / width * SPEECH_BUBBLE_WIDTH,
      y: (target.y - (bubble.y - height / 2)) / height * SPEECH_BUBBLE_HEIGHT,
    },
  }
}

export function letteringLines(item: Lettering) {
  const side = item.bubble?.side
  const x = item.width * (side === 'left' ? .55 : side === 'right' ? .45 : .5)
  let y = item.height * (side === 'bottom' ? .415 : side === 'top' ? .585 : .5) - textHeight(item.lines) / 2
  return item.lines.map(run => {
    const center = { ...run, x: item.kind === 'caption' ? 32 : x, y: y + lineHeight(run) / 2 }
    y += lineHeight(run)
    return center
  })
}

function protectedAreas(panel: ComicPanel, frame: Size): Rect[] {
  const boxes = [panel.faceBox, panel.keyObjectBox, panel.subjectBox]
    .filter((box): box is SubjectBox => Boolean(box && box.width > 0 && box.height > 0))
  // Old drafts with no subject detection keep a clear reading area at the center.
  if (!boxes.length) boxes.push({ x: 15, y: 21, width: 70, height: 58 })
  return boxes.map(box => ({
    x: box.x / 100 * frame.width, y: box.y / 100 * frame.height,
    width: box.width / 100 * frame.width, height: box.height / 100 * frame.height,
  }))
}

function intersects(a: Rect, b: Rect) {
  return a.x < b.x + b.width + INSET && a.x + a.width + INSET > b.x &&
    a.y < b.y + b.height + INSET && a.y + a.height + INSET > b.y
}

// A valid free rectangle can be slid flush to a frame edge or a protected box.
// Test all such edges, plus the pointer position during a manual drag.
function place(frame: Size, size: Size, occupied: Rect[], preferred: Point): Rect | undefined {
  const { width, height } = size
  const right = frame.width - width - INSET
  const bottom = frame.height - height - INSET
  if (right < INSET || bottom < INSET) return
  const tx = clamp(preferred.x / 100 * frame.width - width / 2, INSET, right)
  const ty = clamp(preferred.y / 100 * frame.height - height / 2, INSET, bottom)
  const xs = [tx, INSET, right], ys = [ty, INSET, bottom]
  for (const box of occupied) {
    xs.push(box.x - width - INSET, box.x + box.width + INSET)
    ys.push(box.y - height - INSET, box.y + box.height + INSET)
  }
  let best: Rect | undefined
  let score = Infinity
  for (const x of xs) for (const y of ys) {
    if (x < INSET || y < INSET || x > right || y > bottom) continue
    const distance = (x - tx) ** 2 + (y - ty) ** 2
    if (distance >= score) continue
    const rect = { x, y, width, height }
    if (occupied.some(box => intersects(rect, box))) continue
    score = distance
    best = rect
  }
  return best
}

function center(rect: Rect, frame: Size) {
  return { x: (rect.x + rect.width / 2) / frame.width * 100, y: (rect.y + rect.height / 2) / frame.height * 100 }
}

export function layoutPanel(panel: ComicPanel, index = 0): PanelLayout {
  const frame = frameSize(panel)
  const occupied = protectedAreas(panel, frame)
  const lettering: Lettering[] = []
  let height = frame.height
  const speaker = panel.faceBox || panel.subjectBox
  const speakerOnLeft = speaker ? speaker.x + speaker.width / 2 < 50 : index % 2 !== 0
  const anchors = {
    dialogue: { x: speakerOnLeft ? 100 : 0, y: 0 },
    caption: { x: 0, y: panel.dialogue ? 100 : 0 },
    sfx: { x: 100, y: 72 }, ambience: { x: 0, y: 100 },
  }
  const kinds: OverlayKind[] = ['dialogue', 'caption', 'sfx', 'ambience']
  // Honor manual placement before automatic text, while continuing to protect faces.
  kinds.sort((a, b) => Number(!!panel.overlayPositions?.[b]) - Number(!!panel.overlayPositions?.[a]))
  for (const kind of kinds) {
    if (!panel[kind]?.trim() || (kind === 'sfx' && panel.sfxDisabled)) continue
    const size = measure(panel, kind, frame)
    const preferred = panel.overlayPositions?.[kind] || anchors[kind]
    const fitted = place(frame, size, occupied, preferred)
    // No safe space? Extend the paper below the frame. This works for half panels too.
    const rect = fitted || { x: (frame.width - size.width) / 2, y: height + 18, width: size.width, height: size.height }
    if (fitted) occupied.push(rect)
    else height = rect.y + rect.height + 4
    const bubble = kind === 'dialogue' ? dialogueBubbleGeometry(panel, center(rect, frame), frame, size) : undefined
    lettering.push({ kind, ...size, rect, outside: !fitted, bubble })
  }
  return { frame, height, lettering }
}

export function getOverlayLayout(panel: ComicPanel, index: number) {
  const { frame, lettering } = layoutPanel(panel, index)
  return Object.fromEntries(lettering.map(item => [item.kind, center(item.rect, frame)])) as Record<OverlayKind, Point>
}

export function captionOutside(panel: ComicPanel) {
  return layoutPanel(panel).lettering.some(item => item.kind === 'caption' && item.outside)
}

export function exportCaptionBand(panel: ComicPanel, width: number) {
  const { frame, lettering } = layoutPanel(panel)
  const band = lettering.find(item => item.kind === 'caption' && item.outside)
  return band ? (band.height + 22) * width / frame.width : 0
}

type PositionedPanel = { panel: ComicPanel, index: number, layout: PanelLayout }
export type ComicPage = { page: number, panels: PositionedPanel[] }

export function buildComicPages(panels: ComicPanel[]): ComicPage[] {
  const groups = new Map<number, { panel: ComicPanel, index: number }[]>()
  panels.forEach((panel, index) => {
    const page = panel.page || Math.floor(index / 3) + 1
    if (!groups.has(page)) groups.set(page, [])
    groups.get(page)!.push({ panel, index })
  })
  return Array.from(groups, ([page, items]) => ({
    page,
    panels: balanceHalfPanels(items.map(item => item.panel)).map((panel, i) => ({
      panel, index: items[i].index, layout: layoutPanel(panel, items[i].index),
    })),
  }))
}
