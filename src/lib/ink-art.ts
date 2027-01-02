import { titleArtFor, type TitleArtDirection } from '@contracts/comic-rules'
import { isFilmStyle } from './styles'
import { LETTER_FONT, type Lettering } from './overlay-layout'

// Art is measured once in logical panel pixels. Web, HTML and print replay
// these paths, transforms and ink passes without measuring a platform font.
export const ART_FONT = `"Ma Shan Zheng", ${LETTER_FONT}`
type Glyph = { text: string, x: number, y: number, size: number, angle: number, skew: number }
type Ink = { color: string, width: number, dx: number, dy: number }
type Mark = { path: string, color: string }
export type InkArt = {
  width: number, height: number, glyphs: Glyph[], inks: Ink[], marks: Mark[], outline: number,
}
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null
const words = segmenter && new Intl.Segmenter('zh', { granularity: 'word' })
const letters = (text: string) => segmenter ? Array.from(segmenter.segment(text), g => g.segment) : Array.from(text)
function advance(glyph: string) {
  if (/^[!！?？.,，。\s]$/u.test(glyph)) return .52
  if (glyph.length === 1 && glyph.charCodeAt(0) < 128 && !/[MW]/.test(glyph)) return .72
  return 1
}
const length = (row: string[]) => row.reduce((n, c) => n + advance(c), 0)
const round = (n: number) => Math.round(n * 100) / 100

function sparkle(x: number, y: number, r: number, color: string): Mark {
  // Four tapered strokes meet in a small diamond.
  return { color, path: `M${x} ${y-r}l${r*.21} ${r*.75} ${r*.6} ${r*.25} -${r*.6} ${r*.25} -${r*.21} ${r*.75} -${r*.21} -${r*.75} -${r*.6} -${r*.25} ${r*.6} -${r*.25}Z` }
}

// A tapered brush line and the two thinner filaments splitting off its tip.
// Each mark stays in the same logical drawing rectangle as the characters.
function flourish(x: number, y: number, span: number, unit: number, color: string): Mark {
  const at = (u: number, v: number) => `${round(x + span*u)} ${round(y + unit*v)}`
  return { color, path: [
    `M${at(0, .08)} Q${at(.19, -.095)} ${at(.85, -.08)}`,
    `Q${at(.60, -.055)} ${at(.49, -.014)} L${at(.65, -.029)}`,
    `Q${at(.24, -.015)} ${at(.04, .14)} L${at(.054, .104)}Z`,
    `M${at(.07, .18)} Q${at(.24, .035)} ${at(.48, .025)} Q${at(.23, .078)} ${at(.07, .18)}Z`,
    `M${at(.75, -.026)} Q${at(.86, -.092)} ${at(1, -.077)} L${at(.92, -.05)}Z`,
  ].join(' ') }
}

function inkPasses(p: TitleArtDirection, unit: number, film = false): Ink[] {
  // Leave the brush terminals sharp. Inking the whole word per pass keeps
  // the outside contour continuous, including where characters overlap.
  if (film) return [
    { color: '#0b1529a6', width: unit * .056, dx: unit * .014, dy: unit * .025 },
    { color: '#182132a6', width: unit * .019, dx: 0, dy: 0 },
    { color: '#fffae9', width: unit * .004, dx: 0, dy: 0 },
  ]
  return [
    { color: '#fff', width: unit * .155, dx: unit * .02, dy: unit * .037 },
    { color: p.stroke, width: unit * .12, dx: unit * .028, dy: unit * .055 },
    { color: p.shadow, width: unit * .088, dx: unit * .012, dy: unit * .046 },
    { color: p.stroke, width: unit * .062, dx: 0, dy: 0 },
    { color: p.fill, width: unit * .004, dx: 0, dy: 0 },
  ]
}

function balancedRows(chars: string[]) {
  // The editor accepts up to 24 characters. Balance short last lines, and
  // keep closing punctuation on the same row as the word it follows.
  const count = Math.min(3, Math.max(1, Math.ceil(length(chars) / 8.2)))
  const rows: string[][] = []
  for (let n = count; n > 1; n--) {
    const goal = length(chars) / n
    const breaks = new Set(Array.from(words?.segment(chars.join('')) ?? [], token => token.index))
    let at = 1
    let score = Infinity
    let used = 0, offset = 0
    for (let i = 1; i <= chars.length - n + 1; i++) {
      used += advance(chars[i - 1])
      offset += chars[i - 1].length
      const penalty = Math.abs(used - goal) + (breaks.has(offset) ? 0 : 1.2)
        + (/^[，。！、？：…」』）,.!?]$/u.test(chars[i]) ? 3 : 0)
        + (/^[「『（(]$/u.test(chars[i - 1]) ? 3 : 0)
      if (penalty < score) {
        at = i
        score = penalty
      }
    }
    rows.push(chars.splice(0, at))
  }
  rows.push(chars)
  return rows
}

export function titleInk(text: string, styleId?: string): InkArt {
  const film = isFilmStyle(styleId)
  const palette = styleId === 'manga'
    ? { fill: '#fff9ef', stroke: '#24203a', shadow: '#ff6989', accent: '#ffd271' }
    : styleId === 'mangaMono' || styleId === 'mangaSketch'
      ? { fill: '#fff', stroke: '#111', shadow: '#777', accent: '#eee' }
      : titleArtFor(styleId)
  const rows = balancedRows(letters(text.trim() || (film ? '我的电影' : '我的漫画')))
  const width = 960
  const unit = Math.min(179, 840 / Math.max(...rows.map(length)), 325 / (rows.length * 1.18 + .64))
  const height = Math.ceil(unit * (rows.length * 1.18 + .64))
  const glyphs: Glyph[] = []
  const marks: Mark[] = []
  // The opening and closing strokes anchor a loose upward arc. Small
  // linking words dip under it like a handwritten note between the beats.
  for (const [r, row] of rows.entries()) {
    const span = length(row) * unit
    const start = (width - span) / 2 + (r - (rows.length - 1) / 2) * 24
    let cursor = start
    for (const [i, text] of row.entries()) {
      const step = advance(text) * unit
      const x = cursor + step / 2
      const link = /^[的了和与在、，。]$/u.test(text)
      const lead = i === 0
      const tail = i === row.length - 1
      const beat = i % 4
      const size = unit * (lead ? 1.20 : tail ? 1.10 : link ? .86 : [1.04, .96, 1.07, .99][beat])
      const rise = ((x - start) / span - .5) * (film ? .14 : .24)
      const dip = link ? .08 : [0, .045, -.04, .026][beat]
      const y = unit * (.81 + 1.18 * r + dip - rise)
      const angle = lead ? -9 : tail ? 4 : [-5, 5, -4, 2][beat]
      glyphs.push({ text, x, y, size, angle: film ? angle * .6 : angle, skew: film ? -4 : [-7, -3, -11, -5][beat] })
      cursor += step
    }
  }
  const first = glyphs[0], last = glyphs[glyphs.length - 1]
  if (!film) marks.push(
    sparkle(Math.max(unit * .18, first.x - unit * .54), first.y - unit * .57, unit * .16, palette.fill),
    sparkle(Math.min(width - unit * .23, last.x + unit * .70), Math.max(unit * .24, last.y - unit * .47), unit * .20, palette.accent),
    sparkle(Math.min(width - unit * .13, last.x + unit * .88), last.y - unit * .19, unit * .09, palette.fill),
  )
  const span = Math.max(2, length(rows[rows.length-1])) * unit
  marks.push(flourish(width / 2 - span * .33, height - unit * .23, span * .74, unit, film ? '#eec788' : palette.shadow))
  return { width, height, glyphs, marks, inks: inkPasses(palette, unit, film), outline: unit * (film ? .005 : .016) }
}

export function soundInk({ width, height, lines }: Lettering, styleId?: string): InkArt {
  const quiet = /[沙雨滴风叮…簌淅哗喵铃～]/u.test(lines[0].text)
  const mono = ['mangaMono', 'mangaSketch', 'hojo', 'noir', 'urban', 'cityInk', 'romance'].includes(styleId ?? '')
  const palette = {
    fill: mono ? '#111' : quiet ? '#fff9ec' : '#ffe24a',
    stroke: mono ? '#fff' : quiet ? '#25324c' : '#180f1b',
    shadow: mono ? '#777' : quiet ? '#69bfea' : '#fc4942',
    accent: mono ? '#fff' : quiet ? '#9ee9ff' : '#ff6249',
  }
  const glyphs: Glyph[] = []
  const marks: Mark[] = []
  const lineH = height / lines.length
  const widest = Math.max(...lines.map(line => length(letters(line.text))))
  // Include the rising baseline and extrusion in the original collision box,
  // even when an effect consists entirely of narrow punctuation.
  const unit = Math.min(width / (widest + .58), lineH / (1.54 + widest * .12))
  for (const [r, line] of lines.entries()) {
    const row = letters(line.text)
    let cursor = (width - length(row) * unit) / 2
    for (const [i, text] of row.entries()) {
      const step = unit * advance(text)
      const x = cursor + step / 2
      // The leading strike is heaviest. Let echoes fall away in smaller
      // beats, with a stronger forward lean for sharp impacts.
      const beat = i % 3
      const slope = quiet ? .065 : .12
      const y = (r + .48) * lineH - (x - width / 2) * slope + [0, -.065, .053][beat] * unit
      const size = unit * (/\p{Extended_Pictographic}/u.test(text) ? .91 : i === 0 ? 1.13 : [1, .90, 1.04][beat])
      const angle = (quiet ? [-8, 9, -4] : [-13, 6, -8])[beat]
      glyphs.push({ text, x, y, size, angle, skew: quiet ? -4 : [-12, -17, -5][beat] })
      cursor += step
    }
  }
  if (quiet) {
    marks.push(sparkle(width - .21 * unit, .27 * unit, .16 * unit, palette.accent),
      sparkle(.23 * unit, height - .36 * unit, .18 * unit, palette.fill))
  } else {
    // Two sharp flecks on the attack and a dry, split sweep on the tail.
    const x = .34 * unit, y = .44 * unit
    marks.push({ color: palette.accent, path: `M${x} ${y}l${-.26*unit} ${-.36*unit} ${.15*unit} ${.04*unit}Z M${x} ${y}l${-.29*unit} ${-.02*unit} ${.01*unit} ${-.12*unit}Z` })
    const span = Math.min(1.15 * unit, width - .1 * unit)
    marks.push(flourish(width - span - .05 * unit, height - .26 * unit, span, unit, palette.fill))
  }
  return { width, height, glyphs, marks, inks: inkPasses(palette, unit), outline: unit * .024 }
}

export function glyphTransform(g: Glyph) {
  return `translate(${round(g.x)} ${round(g.y)}) rotate(${g.angle}) skewX(${g.skew})`
}

export function paintInk(ctx: CanvasRenderingContext2D, art: InkArt) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const ink of art.inks) {
    ctx.strokeStyle = ctx.fillStyle = ink.color
    ctx.lineWidth = ink.width
    for (const g of art.glyphs) {
      ctx.save()
      ctx.translate(g.x + ink.dx, g.y + ink.dy)
      ctx.rotate(g.angle * Math.PI / 180)
      ctx.transform(1, 0, Math.tan(g.skew * Math.PI / 180), 1, 0, 0)
      ctx.font = `400 ${g.size}px ${ART_FONT}`
      ctx.strokeText(g.text, 0, 0)
      ctx.fillText(g.text, 0, 0)
      ctx.restore()
    }
  }
  ctx.strokeStyle = '#161514'
  ctx.lineWidth = art.outline
  for (const mark of art.marks) {
    const path = new Path2D(mark.path)
    ctx.fillStyle = mark.color
    ctx.fill(path)
    ctx.stroke(path)
  }
  ctx.restore()
}
