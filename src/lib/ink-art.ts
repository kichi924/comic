import { titleArtFor, type TitleArtDirection } from '@contracts/comic-rules'
import { LETTER_FONT, type Lettering } from './overlay-layout'

// Art is measured once in logical panel pixels. Web, HTML and print replay
// these paths, transforms and ink passes without measuring a platform font.
export const ART_FONT = `"ZCOOL KuaiLe", ${LETTER_FONT}`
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

function inkPasses(p: TitleArtDirection, unit: number): Ink[] {
  // A white cut line separates the impression from dark backgrounds. Inking
  // the whole word per pass keeps adjacent strokes joined at tight spacing.
  return [
    { color: '#fffdf6', width: unit * .225, dx: unit * .026, dy: unit * .041 },
    { color: p.stroke, width: unit * .16, dx: unit * .042, dy: unit * .064 },
    { color: p.shadow, width: unit * .125, dx: unit * .02, dy: unit * .047 },
    { color: p.stroke, width: unit * .092, dx: 0, dy: 0 },
    { color: p.fill, width: unit * .007, dx: 0, dy: 0 },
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
  const palette = titleArtFor(styleId === 'manga' ? 'romance' : styleId)
  const rows = balancedRows(letters(text.trim() || '我的漫画'))
  const width = 960
  const unit = Math.min(182, 840 / Math.max(...rows.map(length)), 325 / (rows.length * 1.16 + .63))
  const height = Math.ceil(unit * (rows.length * 1.16 + .63))
  const glyphs: Glyph[] = []
  const marks: Mark[] = []
  for (const [r, row] of rows.entries()) {
    const span = length(row) * unit
    const start = (width - span) / 2 + (rows.length > 1 ? (r - (rows.length-1)/2) * 26 : 0)
    let cursor = start
    for (const [i, text] of row.entries()) {
      const step = advance(text) * unit
      const x = cursor + step / 2
      const size = unit * (i === 0 ? 1.19 : i === row.length - 1 ? 1.06 : i % 2 ? .94 : 1)
      const y = unit * (.87 + r * 1.16 + (i % 2 ? .04 : -.025) - .16 * ((x - start) / span - .5))
      glyphs.push({ text, x, y, size, angle: i === 0 ? -8 : i % 2 ? 3 : -4, skew: -7 })
      cursor += step
    }
  }
  const first = glyphs[0], last = glyphs[glyphs.length - 1]
  marks.push(
    sparkle(Math.max(unit * .23, first.x - unit * .6), first.y - unit * .57, unit * .21, palette.fill),
    sparkle(Math.min(width - unit * .28, last.x + unit * .56), last.y - unit * .46, unit * .25, palette.shadow),
    sparkle(Math.min(width - unit * .13, last.x + unit * .78), last.y - unit * .2, unit * .105, palette.fill),
  )
  return { width, height, glyphs, marks, inks: inkPasses(palette, unit), outline: unit * .03 }
}

export function soundInk({ width, height, lines }: Lettering, styleId?: string): InkArt {
  const quiet = /沙|雨|滴|风|叮|…|簌|淅|哗/.test(lines[0].text)
  const mono = ['hojo', 'noir', 'urban', 'cityInk', 'romance'].includes(styleId ?? '')
  const palette = {
    fill: mono ? '#fff' : quiet ? '#fff9ec' : '#ffe24a',
    stroke: quiet && !mono ? '#25324c' : '#180f1b',
    shadow: mono ? '#777' : quiet ? '#69bfea' : '#fc4942',
    accent: mono ? '#fff' : quiet ? '#9ee9ff' : '#ff6249',
  }
  const glyphs: Glyph[] = []
  const marks: Mark[] = []
  const lineH = height / lines.length
  const widest = Math.max(...lines.map(line => length(letters(line.text))))
  // Include the rising baseline and extrusion in the original collision box,
  // even when an effect consists entirely of narrow punctuation.
  const unit = Math.min(width / (widest + .46), lineH / (1.46 + widest * .115))
  for (const [r, line] of lines.entries()) {
    const row = letters(line.text)
    let cursor = (width - length(row) * unit) / 2
    for (const [i, text] of row.entries()) {
      const step = unit * advance(text)
      const x = cursor + step / 2
      const y = (r + .47) * lineH - (x - width / 2) * .115 + (i % 2 ? -.05 : .045) * unit
      const size = unit * (i === 0 ? 1.09 : i % 2 ? .83 : .96)
      glyphs.push({ text, x, y, size, angle: i % 2 ? 5 : -11, skew: quiet ? -5 : -14 })
      cursor += step
    }
  }
  if (quiet) {
    marks.push(sparkle(width - .21 * unit, .27 * unit, .16 * unit, palette.accent),
      sparkle(.23 * unit, height - .36 * unit, .18 * unit, palette.fill))
  } else {
    const x = width - .64 * unit
    const y = height - .18 * unit
    marks.push({ color: palette.accent, path: `M${x} ${y}l${.51*unit} -${.46*unit} -${.14*unit} ${.33*unit}Z M${x} ${y}l${.56*unit} -${.08*unit} -${.1*unit} ${.16*unit}Z` })
  }
  return { width, height, glyphs, marks, inks: inkPasses(palette, unit), outline: unit * .04 }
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
