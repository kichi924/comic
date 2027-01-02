import { describe, expect, it } from 'vitest'
import type { ComicPanel } from '@/types'
import { FILM_STYLES } from './styles'
import { buildComicPages, letteringLines } from './overlay-layout'
import { shareDocument } from './share-file'

const frame = {
  layout: 'half', caption: '电车的最后一站。', dialogue: '等下一班吧。', speaker: '雪子',
  ambience: '海风声', sfx: '叮当', metrics: { width: 1920, height: 1080 },
  subjectBox: null,
  overlayPositions: { dialogue: { x: 45, y: 40 }, caption: { x: 60, y: 50 } },
} as ComicPanel
function layout(panel: Partial<ComicPanel> = {}) {
  return buildComicPages([{ ...frame, ...panel }], FILM_STYLES[0].id)[0].panels[0].layout
}

describe('电影宽银幕', () => {
  it('所有胶片都固定通栏 16:9，切回漫画仍保留原构图和手动位置', () => {
    for (const { id } of FILM_STYLES) {
      const [{ panels }] = buildComicPages([frame, frame], id)
      for (const item of panels) {
        expect(item.panel.layout).toBe('full')
        expect(item.layout.frame.width / item.layout.height).toBeCloseTo(16 / 9)
        expect(item.layout.frame.height).toBe(item.layout.height)
        expect(item.layout.lettering.every(item => item.subtitle && !item.bubble)).toBe(true)
      }
    }
    const comic = buildComicPages([frame, frame], 'manga')[0].panels[0]
    expect(comic.panel.layout).toBe('half')
    expect(comic.panel.overlayPositions?.dialogue).toEqual({ x: 45, y: 40 })
    expect(comic.layout.lettering.some(item => !!item.bubble)).toBe(true)
    expect(comic.layout.screen).toBeUndefined()
  })

  it.each([
    [1, 0, 0, 6, 8], [28, 48, 20, 6, 8], [300, 300, 100, 200, 40],
  ])('旁白 %i 字与对白 %i 字全文进入下黑边，音效进入上黑边', (cap, speech, speaker, amb, sfx) => {
    const text = { caption: '旁'.repeat(cap), dialogue: '白'.repeat(speech), speaker: '雪'.repeat(speaker), ambience: '铃'.repeat(amb), sfx: '叮'.repeat(sfx) }
    const { frame, screen, lettering } = layout(text)
    expect(screen!.y).toBeGreaterThan(0)
    expect(screen!.height).toBeGreaterThan(frame.height / 2)
    expect(lettering).toHaveLength(speech ? 4 : 3)
    for (const item of lettering) {
      expect(item.rect.x).toBeGreaterThanOrEqual(0)
      expect(item.rect.x + item.width).toBeLessThanOrEqual(frame.width)
      expect(item.rect.y + item.height).toBeLessThanOrEqual(frame.height)
      const lines = letteringLines(item)
      const value = lines.map(line => line.text).join('')
      expect(lines.every(line => line.x === item.width / 2 && line.y > 0 && line.y < item.height)).toBe(true)
      if (item.kind === 'caption' || item.kind === 'dialogue') {
        expect(item.rect.y).toBeGreaterThanOrEqual(screen!.y + screen!.height)
        expect(value).toBe(item.kind === 'dialogue' ? text.speaker + '　' + text.dialogue : text.caption)
      } else {
        expect(item.rect.y + item.height).toBeLessThanOrEqual(screen!.y)
        expect(value).toBe('〔' + text[item.kind] + '〕')
      }
    }
  })

  it('横拍优先填满宽银幕，避让脸和道具；竖拍、特写与超宽片保留完整画面', () => {
    const faceBox = { x: 20, y: 0, width: 25, height: 32 }
    const keyObjectBox = { x: 30, y: 78, width: 20, height: 22 }
    expect(layout().screen?.fit).toBe('cover')
    expect(layout({ faceBox }).screen?.position).toBe(0)
    expect(layout({ keyObjectBox }).screen?.position).toBeCloseTo(100)
    expect(layout({ keyObjectBox, faceBox }).screen?.fit).toBe('contain')
    for (const width of [450, 1000, 4200]) {
      expect(layout({ metrics: { ...frame.metrics, width } }).screen?.fit).toBe('contain')
    }
    expect(layout({ sfxDisabled: true }).lettering.some(l => l.kind === 'sfx')).toBe(false)
    expect(layout({ dialogue: '', caption: '', sfx: '', ambience: '' }).lettering).toHaveLength(0)
  })

  it('HTML 按同一坐标导出，转义字幕且不带入私有素材', () => {
    const origin = 'https://example.org'
    const panel = { ...frame, dialogue: '<script>危险</script>', image: 'blob:original' }
    const html = shareDocument(origin + '/?share=' + 'a'.repeat(24), origin, [panel], '电车', FILM_STYLES[0].id)
    expect(html).toContain('class="cinema"')
    expect(html).toContain('aspect-ratio:1000/562.5')
    expect(html).toContain('class="screen"')
    expect(html).toContain('&lt;script&gt;危险&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('blob:original')
    expect(html).toContain('mode=register')
    const { screen, lettering } = layout(panel)
    expect(html).toContain('object-position:50% ' + screen!.position + '%')
    for (const { rect } of lettering) expect(html).toContain('translate(' + rect.x + ' ' + rect.y + ')')
  })
})
