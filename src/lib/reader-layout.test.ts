import { describe, expect, it } from 'vitest'
import type { ComicPanel } from '@/types'
import { exportTarget } from './export'
import { buildComicPages, layoutPanel, letteringLines } from './overlay-layout'
import { speechBubblePath } from './speech-bubble'

const original = {
  caption: '小雨停了，他终于想起昨天傍晚落在公交车上的那把红色雨伞。',
  dialogue: '你还记得吗？你还记得吗？你还记得吗？你还记得吗？'.repeat(2),
  speaker: '蓝衣青年', ambience: '沙沙', sfx: '哗啦啦！',
  subjectBox: { x: 35, y: 30, width: 30, height: 35 },
  faceBox: { x: 4, y: 4, width: 22, height: 24 },
  keyObjectBox: { x: 80, y: 65, width: 15, height: 20 },
} as ComicPanel

function overlaps(a: NonNullable<ComicPanel['faceBox']>, b: NonNullable<ComicPanel['faceBox']>) {
  return a.x + a.width > b.x && a.x < b.x + b.width && a.y + a.height > b.y && a.y < b.y + b.height
}

describe('网页与 JPG 使用相同的画面、文字坐标和换行', () => {
  it.each(['full', 'breakout', 'half'] as const)('%s 各种画幅、对白长度、手动移动都不压住脸、道具和其他文字', layout => {
    for (const width of [540, 960, 1920]) for (const size of [1, 4, 14, 48]) {
      const panel = {
        ...original, layout, metrics: { width, height: 960 },
        dialogue: original.dialogue.slice(0, size),
        overlayPositions: { dialogue: { x: 16, y: 14 }, caption: { x: 86, y: 69 } },
      } as ComicPanel
      const { frame, lettering, height } = layoutPanel(panel)
      expect(frame.width / frame.height).toBeCloseTo(width / 960, 2)
      const occupied = [panel.faceBox!, panel.subjectBox!, panel.keyObjectBox!].map(box => ({
        x: box.x * frame.width / 100, y: box.y * frame.height / 100,
        width: box.width * frame.width / 100, height: box.height * frame.height / 100,
      }))
      expect(lettering).toHaveLength(4)
      for (const item of lettering) {
        expect(occupied.some(box => overlaps(box, item.rect))).toBe(false)
        occupied.push(item.rect)
        expect(item.rect.x).toBeGreaterThanOrEqual(0)
        expect(item.rect.x + item.width).toBeLessThanOrEqual(frame.width)
        expect(item.rect.y + item.height).toBeLessThanOrEqual(height)
        const lines = letteringLines(item)
        expect(lines.filter(line => !line.speaker).map(line => line.text).join('')).toBe(panel[item.kind])
        if (item.kind === 'dialogue') {
          expect(lines.filter(line => line.speaker).map(line => line.text).join('')).toBe(panel.speaker)
          expect(speechBubblePath(item.bubble!.side, item.bubble!.tip)).not.toMatch(/NaN|Infinity/)
        }
      }
    }
  })
  it.each([
    { layout: 'full', width: 1920, height: 1080 },
    { layout: 'half', width: 1080, height: 1920 },
    { layout: 'breakout', width: 1152, height: 864 },
  ] as const)('$layout 宽泛细节框内仍能排入对白、旁白、拟声和环境声，保留主体中心', ({ layout, width, height }) => {
    const panel = {
      ...original, layout, metrics: { width, height },
      caption: '那天，雨还没停。', dialogue: '刚才那一幕呢？', speaker: '小雨', sfx: '咔嚓',
      faceBox: null, keyObjectBox: null, subjectBox: { x: 10, y: 10, width: 80, height: 80 },
    } as ComicPanel
    const plan = layoutPanel(panel)
    const { frame, lettering } = plan
    expect(plan.height).toEqual(frame.height)
    const occupied = [{ x: frame.width * .38, y: frame.height * .34, width: frame.width * .24, height: frame.height * .54 }]
    expect(lettering).toHaveLength(4)
    for (const item of lettering) {
      expect(item.outside).toBe(false)
      expect(item.rect.x + item.width).toBeLessThan(frame.width)
      expect(item.rect.y + item.height).toBeLessThan(frame.height)
      expect(occupied.some(box => overlaps(box, item.rect))).toBe(false)
      occupied.push(item.rect)
      expect(item.lines.filter(run => !run.speaker).every(run => run.fontSize >= 39)).toBe(true)
    }
  })
  it('极窄视频补边后，拖动到人脸会自动避让按显示尺寸折算的脸框', () => {
    const panel = {
      ...original, layout: 'full', metrics: { width: 240, height: 1000 },
      caption: '', dialogue: '好呀', speaker: '', sfx: '', ambience: '',
      faceBox: { x: 0, y: 38, width: 24, height: 24 }, keyObjectBox: null, subjectBox: null,
      overlayPositions: { dialogue: { x: 31, y: 50 } },
    } as ComicPanel
    const { frame, lettering } = layoutPanel(panel)
    const visibleWidth = frame.height * .24
    const face = { x: (frame.width - visibleWidth) / 2, y: frame.height * .38, width: visibleWidth * .24, height: frame.height * .24 }
    expect(lettering[0].outside).toBe(false)
    expect(overlaps(lettering[0].rect, face)).toBe(false)
  })
  it('即使局部细节覆盖整图，手动拖动时仍严格避让两侧脸和关键道具', () => {
    const panel = {
      ...original, layout: 'full', caption: '十年以后', dialogue: '你好！', speaker: '旅人',
      subjectBox: { x: 0, y: 0, width: 100, height: 100 },
      overlayPositions: { dialogue: { x: 8, y: 8 }, caption: { x: 85, y: 76 } },
    } as ComicPanel
    const { frame, lettering } = layoutPanel(panel)
    for (const box of [panel.faceBox!, panel.keyObjectBox!]) {
      const protectedBox = { x: box.x * frame.width / 100, y: box.y * frame.height / 100, width: box.width * frame.width / 100, height: box.height * frame.height / 100 }
      expect(lettering.some(item => overlaps(item.rect, protectedBox))).toBe(false)
    }
  })
  it('人脸占满画面时在同格内延展网点背景，保留照片比例，尖尾朝上', () => {
    const panel = { ...original, faceBox: { x: 0, y: 0, width: 100, height: 100 } }
    const { frame, lettering, height } = layoutPanel(panel)
    expect(lettering.every(item => item.outside && item.rect.y > frame.height && item.rect.y + item.height < height)).toBe(true)
    expect(lettering.find(item => item.kind === 'dialogue')?.bubble?.side).toBe('top')
  })
  it('关闭拟声词不占位，未成对的半格自动扩展，缺省页码不丢失', () => {
    const panel = { ...original, sfxDisabled: true, layout: 'half' } as ComicPanel
    const pages = buildComicPages(Array(6).fill(panel))
    expect(pages.map(p => p.page)).toEqual([1, 2])
    expect(pages[0].panels.map(item => item.panel.layout)).toEqual(['half', 'half', 'full'])
    expect(pages[0].panels[0].layout.lettering.some(item => item.kind === 'sfx')).toBe(false)
  })
})

describe('JPG 扫码目标', () => {
  const origin = 'https://comic.example'
  it('只保留本站公开作品令牌', () => {
    expect(exportTarget(origin, '/?share=a3-bc_12&job=secret')).toBe(origin + '/?share=a3-bc_12')
  })
  it.each([undefined, '/?job=secret', '//evil.example/?share=xx', 'javascript:alert(0)', '/?share=%23%3F'])('地址异常或尚未分享时回到注册页 %s', url => {
    expect(exportTarget(origin, url)).toBe(origin + '/login?mode=register')
  })
})
