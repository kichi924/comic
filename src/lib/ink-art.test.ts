import { describe, expect, it } from 'vitest'
import type { ComicPanel } from '@/types'
import { glyphTransform, soundInk, titleInk, type InkArt } from './ink-art'
import { layoutPanel } from './overlay-layout'
import { shareDocument } from './share-file'

function expectBounded(art: InkArt) {
  for (const g of art.glyphs) {
    expect(glyphTransform(g)).not.toMatch(/NaN|Infinity/)
    expect(g.x).toBeGreaterThan(0)
    expect(g.x).toBeLessThan(art.width)
    expect(g.y - g.size * .5).toBeGreaterThan(0)
    expect(g.y + g.size * .5).toBeLessThan(art.height)
  }
  expect(art.inks.some(ink => ink.dy > 0)).toBe(true)
  expect(art.marks.every(m => !/NaN|Infinity/.test(m.path))).toBe(true)
}

describe('日漫艺术字', () => {
  it('一至二十四字的标题完整保留，分行后仍给封面留出画面', () => {
    for (let n = 1; n <= 24; n++) {
      const text = '夜'.repeat(n)
      const art = titleInk(text, 'manga')
      expect(art.glyphs.map(g => g.text).join('')).toBe(text)
      expect(art.height).toBeLessThanOrEqual(326)
      expectBounded(art)
    }
  })
  it('保留组合字符和 emoji，不按编码单元拆分', () => {
    expect(titleInk('风🌈👩‍🎨e\u0301').glyphs.map(g => g.text)).toEqual(['风', '🌈', '👩‍🎨', 'e\u0301'])
  })
  it('随文字节奏与风格变化，整组特效使用分镜预留的碰撞区域', () => {
    for (const layout of ['full','half','breakout']) {
      for (const sfx of ['砰', '叮！', '沙沙', '咔嚓', '唰——', '！！！！！！！', '噼里啪啦噼里啪啦']) {
        const panel = { layout, sfx } as ComicPanel
        const box = layoutPanel(panel).lettering.find(l => l.kind === 'sfx')!
        const art = soundInk(box, 'manga')
        expect([art.width, art.height]).toEqual([box.rect.width, box.rect.height])
        expect(art.glyphs.map(g => g.text).join('')).toBe(sfx)
        expect(art.inks).not.toEqual(soundInk(box, 'noir').inks)
        expectBounded(art)
      }
    }
  })
  it('HTML 共享相同变换且每格独立引用，标题、拟声词都只写成文本', () => {
    const origin = 'https://example.org'
    const panel = { caption: '', speaker: '', dialogue: '', sfx: '<svg/>' }
    const title = '未寄出的信</title><script>'
    const html = shareDocument(origin + '/?share=' + 'a'.repeat(24), origin, [panel, panel], title, 'manga')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<svg/>')
    expect(html).toContain('href="#sfx-0"')
    expect(html).toContain('href="#sfx-1"')
    expect(html).toContain('href="#headline"')
    for (const g of titleInk(title, 'manga').glyphs) expect(html).toContain(glyphTransform(g))
  })
})
