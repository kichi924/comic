import { balanceHalfPanels } from '@contracts/comic-rules'
import type { ComicPanel, SubjectBox } from '@/types'
import { SPEECH_BUBBLE_HEIGHT, SPEECH_BUBBLE_WIDTH } from './speech-bubble'
import { isFilmStyle } from './styles'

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
function sourceRatio(panel: ComicPanel) {
  const metrics = panel.metrics
  if (panel.redrawStatus === 'complete' && panel.styledImage) return 4 / 3
  return metrics?.width && metrics?.height ? metrics.width / metrics.height : 0
}

function frameSize(panel: ComicPanel) {
  const width = panel.layout === 'half' ? HALF_WIDTH : COMIC_EXPORT_CONTENT_WIDTH
  const ratio = sourceRatio(panel)
  return { width, height: ratio > 0 ? Math.round(width / clamp(ratio, .45, 2.5)) : panelHeight(panel.layout, width) }
}

// Extremely narrow or panoramic videos use object-fit:contain to cap page
// length. Transform detection boxes to that same centered image rectangle.
function panelCoordinates(panel: ComicPanel, frame: Size) {
  const ratio = sourceRatio(panel)
  if (ratio <= 0 || (ratio >= .45 && ratio <= 2.5)) return panel
  const sx = Math.min(1, ratio * frame.height / frame.width)
  const sy = Math.min(1, frame.width / (ratio * frame.height))
  const fit = (box: SubjectBox | null = null) => box && ({
    x: 50 + (box.x - 50) * sx, y: 50 + (box.y - 50) * sy,
    width: box.width * sx, height: box.height * sy,
  })
  return { ...panel, subjectBox: fit(panel.subjectBox), faceBox: fit(panel.faceBox), keyObjectBox: fit(panel.keyObjectBox) }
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
  subtitle?: { color: string, weight: number }
}
export type CinemaScreen = { y: number, height: number, fit: 'contain' | 'cover', position: number }
export type PanelLayout = { frame: Size, height: number, lettering: Lettering[], screen?: CinemaScreen }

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

// Offer the layout engine several measured shapes. A short, two-line balloon fits
// beside a head where a long single line would push the entire quote off the image.
function letteringShapes(panel: ComicPanel, kind: OverlayKind, frame: Size): LetterBox[] {
  const half = panel.layout === 'half'
  const text = panel[kind].trim()
  const count = Array.from(text).length
  const maxWidth = frame.width - 2 * INSET
  if (kind === 'sfx' || kind === 'ambience') {
    const fontSize = kind === 'sfx' ? sfxFontSize(panel) : 41
    const lines = wrap(text, kind === 'sfx' ? Math.max(count, 2) : half ? 9 : 18).map(text => ({ text, fontSize }))
    const width = Math.min(maxWidth, Math.ceil(Math.max(0, ...lines.map(textWidth)) + fontSize * .5))
    return [{ width, height: Math.ceil(textHeight(lines) + fontSize * .21 + width * .13), lines }]
  }
  const shapes: LetterBox[] = []
  const seen = new Set<string>()
  const caption = kind === 'caption'
  const natural = caption ? half ? 41 : 44 : half ? 46 : 50
  const compact = caption ? 39 : 42
  for (const fontSize of [natural, compact]) {
    // Shared center-safe rectangle for both the horizontal and vertical tail paths.
    const safeWidth = caption ? maxWidth - 56 : (maxWidth - 12) * .65
    const limit = Math.floor(safeWidth / fontSize)
    const preferred = caption ? 15 : count <= 6 ? 6 : count <= 12 ? Math.ceil(count / 2) : 8
    for (const columns of [preferred, limit, 10, 8, 6, 5, 4, 3, 2]) {
      const length = Math.min(limit, columns)
      const lines: TextRun[] = []
      if (!caption && panel.speaker) {
        const speakerWidth = Math.floor(Math.min(safeWidth, Math.max(108, length * fontSize)) / 36)
        lines.push(...wrap(panel.speaker, speakerWidth).map(text => ({ text, fontSize: 36, speaker: true })))
      }
      lines.push(...wrap(text, length).map(text => ({ text, fontSize })))
      const longest = Math.max(0, ...lines.map(textWidth))
      const width = caption ? longest + 56 : Math.max(152, Math.ceil(longest / .65) + 12)
      const height = caption ? textHeight(lines) + 28 : Math.max(136, Math.ceil(textHeight(lines) / .6) + 14)
      const key = width + 'x' + height
      if (!seen.has(key)) { shapes.push({ width, height, lines }); seen.add(key) }
    }
  }
  return shapes
}

export function dialogueBubbleGeometry(panel: ComicPanel, bubble: Point, frame = frameSize(panel), size: Size = letteringShapes(panel, 'dialogue', frame)[0]) {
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
    const center = { ...run, x: item.kind === 'caption' && !item.subtitle ? 32 : x, y: y + lineHeight(run) / 2 }
    y += lineHeight(run)
    return center
  })
}

function protectedAreas(panel: ComicPanel, frame: Size) {
  const project = (box: SubjectBox): Rect => ({
    x: box.x * frame.width / 100, y: box.y * frame.height / 100,
    width: box.width * frame.width / 100, height: box.height * frame.height / 100,
  })
  const critical = [panel.faceBox, panel.keyObjectBox]
    .filter((box): box is SubjectBox => Boolean(box && box.width > 0 && box.height > 0))
    .map(project)
  const subject = panel.subjectBox ?? (critical.length ? null : { x: 15, y: 21, width: 70, height: 58 })
  if (!subject) return [critical]
  const body = project(subject)
  // The local edge-density estimate often includes most of the scenery. Try
  // reflowing first. Only broad boxes may share their periphery with lettering.
  // Never relax the detected face, key prop or the center of the subject.
  if (subject.width * subject.height < 2000) return [[...critical, body]]
  // Bright scenery can dominate the edge estimate even when the dark figures
  // are directly below it. Leave this central column clear on unlabelled shots.
  if (!critical.length) critical.push(project({ x: 38, y: 34, width: 24, height: 54 }))
  const width = Math.min(40, subject.width * .66)
  const height = Math.min(38, subject.height * .58)
  const core = project({
    x: subject.x + (subject.width - width) / 2, y: subject.y + (subject.height - height) / 2,
    width, height,
  })
  return [[...critical, body], [...critical, core]]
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

// Use the entire width of a landscape shot when cropping the sky and ground
// is safe. Keep the source intact for portraits, panoramas and busy close-ups.
function cinemaScreen(panel: ComicPanel, y: number, height: number): CinemaScreen {
  const ratio = sourceRatio(panel)
  const visible = ratio * height / COMIC_EXPORT_CONTENT_WIDTH
  const full: CinemaScreen = { y, height, fit: 'contain', position: 50 }
  if (ratio < 1.5 || visible < .64 || visible >= 1) return full
  const crop = (1 - visible) * 100
  let min = 0, max = crop
  const protectedBoxes = [panel.faceBox, panel.keyObjectBox]
  // The local saliency box often spans the full height of a person or a landscape.
  // Preserve the centre of interest without forcing side mattes on every 16:9 shot.
  if (!protectedBoxes.some(Boolean) && panel.subjectBox) {
    const subject=panel.subjectBox
    const trim=Math.max(0,subject.height-(visible*100-8))
    protectedBoxes.push({...subject,y:subject.y+trim*.3,height:subject.height-trim})
  }
  for (const box of protectedBoxes) {
    if (!box) continue
    min = Math.max(min, Math.min(100, box.y + box.height + 3) - visible * 100)
    max = Math.min(max, Math.max(0, box.y - 3))
  }
  if (min > max) return full
  return { y, height, fit: 'cover', position: clamp(.35 * crop, min, max) * 100 / crop }
}

// A wide poster pairs a left-hand title with a close-up opposite it. Aim the
// crop at the face when possible, even with a subject at the edge of a shot.
export function posterFocus(panel: ComicPanel) {
  const ratio = sourceRatio(panel)
  const face = panel.faceBox || panel.subjectBox
  if (!face || ratio <= 0) return { x: .5, y: .35 }
  const target = .62 * 16 / 9
  const focus = (visible: number, center: number, anchor: number) =>
    visible >= 1 ? .5 : clamp((center / 100 - anchor * visible) / (1 - visible), 0, 1)
  return {
    x: focus(target / ratio, face.x + face.width / 2, .6),
    y: focus(ratio / target, face.y + face.height / 2, .44),
  }
}

// All renderers use the same 16:9 frame. The matte is part of that frame,
// so neither running a Live clip nor editing a subtitle can hide the image.
function cinemaLayout(panel: ComicPanel): PanelLayout {
  const width = COMIC_EXPORT_CONTENT_WIDTH
  const height = width * 9 / 16
  const lettering: Lettering[] = []
  const sound = (['ambience', 'sfx'] as const).filter(kind =>
    panel[kind]?.trim() && !(kind === 'sfx' && panel.sfxDisabled))
  const soundWidth = (width - 80) / Math.max(1, sound.length)
  let top = 54
  for (const [i, kind] of sound.entries()) {
    const text = '〔' + panel[kind].trim().replace(/[\r\n]+/g, ' ') + '〕'
    const fontSize = clamp(Math.floor(soundWidth / Array.from(text).length), 12, 34)
    const lines = wrap(text, Math.floor(soundWidth / fontSize)).map(text => ({ text, fontSize }))
    top = Math.max(top, textHeight(lines) + 10)
    const rect = { x: 40 + soundWidth * i, y: 0, width: soundWidth, height: top }
    lettering.push({ kind, rect, width: soundWidth, height: top, outside: false, lines, subtitle: { color: '#ddd6ca', weight: 500 } })
  }
  for (const item of lettering) item.height = item.rect.height = top

  const caption = panel.caption?.trim()
  const dialogue = panel.dialogue?.trim()
  const speaker = dialogue && panel.speaker?.trim()
  const text = { caption, dialogue: speaker ? speaker + '　' + dialogue : dialogue }
  const kinds = (['caption', 'dialogue'] as const).filter(kind => text[kind])
  let rows: Lettering[] = []
  let bottom = 70
  // Preserve long transcripts in older shares too. Reduce type only when
  // normal subtitle lines would take up over a third of the frame.
  for (const size of [42, 39, 36, 33, 30, 26, 22, 18, 15, 12]) {
    rows = kinds.map(kind => {
      const narration = kind === 'caption'
      const fontSize = narration ? Math.min(size, 37) : size
      const value = text[kind].replace(/[\r\n]+/g, ' ')
      const count = Array.from(value).length
      const limit = Math.floor((width - 64) / fontSize)
      const balanced = Math.min(limit, Math.ceil(count / Math.ceil(count / limit)) + 1)
      const lines = wrap(value, balanced).map(text => ({ text, fontSize }))
      const rect = { x: 32, y: 0, width: width - 64, height: textHeight(lines) }
      const subtitle = narration ? { color: '#f3d8ad', weight: 500 } : { color: '#fff', weight: 600 }
      return { kind, rect, width: rect.width, height: rect.height, lines, outside: false, subtitle }
    })
    bottom = Math.max(70, 16 + rows.reduce((sum, row) => sum + row.height, 0))
    if (bottom <= 190) break
  }
  let y = height - bottom + (bottom - rows.reduce((sum, row) => sum + row.height, 0)) / 2
  for (const row of rows) {
    row.rect.y = y
    y += row.height
    lettering.push(row)
  }
  return { frame: { width, height }, height, lettering, screen: cinemaScreen(panel, top, height - bottom - top) }
}

export function layoutPanel(input: ComicPanel, index = 0): PanelLayout {
  const frame = frameSize(input)
  const panel = panelCoordinates(input, frame)
  const zones = protectedAreas(panel, frame)
  const occupied: Rect[] = []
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
    const shapes = letteringShapes(panel, kind, frame)
    const manual = panel.overlayPositions?.[kind]
    const preferred = manual || anchors[kind]
    let best: { rect: Rect, size: LetterBox, score: number } | undefined
    for (const [tier, zone] of zones.entries()) {
      const obstacles = [...occupied, ...zone]
      for (const [rank, size] of shapes.entries()) {
        const rect = place(frame, size, obstacles, preferred)
        if (!rect) continue
        const point = center(rect, frame)
        const distance = Math.hypot(point.x - preferred.x, point.y - preferred.y)
        const last = size.lines.at(-1)?.text ?? ''
        const orphan = size.lines.length > 1 && size.lines.some((r,i) => i < size.lines.length-1 && !r.speaker)
          && Array.from(last.replace(/[，。！？…,.!?]/g,'')).length <= 1
        const score = distance + rank * (manual ? .15 : 3) + tier * (manual ? 1 : 36) + (orphan && !manual ? 20 : 0)
        if (!best || score < best.score) best = { rect, size, score }
      }
      if (best && best.score <= (manual ? 1 : 36)) break
    }
    // A full-bleed face or very long transcript may leave no safe rectangle.
    // Continue the framed background with screentone, keeping the source at its
    // true aspect ratio and the quote intact. Pack short notes side by side.
    const size = best?.size || shapes.reduce((a, b) => a.height <= b.height ? a : b)
    let rect = best?.rect
    if (!rect) {
      const extension = { width: frame.width, height: height + size.height + INSET * 2 }
      const image = { x: 0, y: 0, ...frame }
      rect = place(extension, size, [image, ...occupied], { x: preferred.x, y: 0 })
        ?? { x: INSET, y: height + INSET, width: size.width, height: size.height }
      height = Math.max(height, rect.y + rect.height + INSET)
    }
    occupied.push(rect)
    const bubble = kind === 'dialogue' ? dialogueBubbleGeometry(panel, center(rect, frame), frame, size) : undefined
    lettering.push({ kind, ...size, rect, outside: !best, bubble })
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
  const { frame, height, lettering } = layoutPanel(panel)
  return lettering.some(item => item.kind === 'caption' && item.outside)
    ? (height - frame.height) * width / frame.width
    : 0
}

type PositionedPanel = { panel: ComicPanel, index: number, layout: PanelLayout }
export type ComicPage = { page: number, panels: PositionedPanel[] }

export function buildComicPages(panels: ComicPanel[], styleId?: string): ComicPage[] {
  const film = isFilmStyle(styleId)
  const groups = new Map<number, { panel: ComicPanel, index: number }[]>()
  panels.forEach((panel, index) => {
    const page = panel.page || Math.floor(index / 3) + 1
    if (!groups.has(page)) groups.set(page, [])
    groups.get(page)!.push({ panel, index })
  })
  return Array.from(groups, ([page, items]) => ({
    page,
    panels: balanceHalfPanels(items.map(item => film ? { ...item.panel, layout: 'full' as const } : item.panel)).map((panel, i) => ({
      panel, index: items[i].index, layout: film ? cinemaLayout(panel) : layoutPanel(panel, items[i].index),
    })),
  }))
}
