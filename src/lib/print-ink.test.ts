import { describe, expect, it } from 'vitest'
import { inkPixels, inkPixelsCooperatively, LOCAL_STYLE_RECIPES } from './print-ink'
import type { StyleId } from './styles'

function photo(w: number, h: number, color: (x: number, y: number) => number[]) {
  const data = new Uint8ClampedArray(4 * w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = 4 * (w * y + x)
      data.set(color(x, y), p)
      data[p + 3] = 255 - y
    }
  return data
}

const styles = Object.keys(LOCAL_STYLE_RECIPES) as StyleId[]
describe('本地漫画印刷效果', () => {
  it('同一组原帧产生十一套可区分的像素，切片重绘和同步预览逐像素一致', async () => {
    const w = 59,
      h = 50
    const src = photo(w, h, (x, y) => [x * 4, y * 4, 128 + (x - y) * 2])
    const images = new Set<string>()
    for (const style of styles) {
      const sync = src.slice(),
        asyncPixels = src.slice()
      inkPixels(sync, w, h, style)
      await inkPixelsCooperatively(asyncPixels, w, h, style)
      expect(asyncPixels.every((v, i) => v === sync[i])).toBe(true)
      expect(sync.every((v, i) => i % 4 !== 3 || v === src[i])).toBe(true)
      images.add(sync.join(','))
    }
    expect(images.size).toBe(11)
  })

  it('暗片保留衣物、肤色和背景的不同层次', () => {
    const data = photo(60, 10, x => (x < 20 ? [9, 14, 19] : x < 40 ? [54, 39, 32] : [110, 77, 67]))
    inkPixels(data, 60, 10, 'delicate')
    const shadow = data[4 * 10],
      mid = data[4 * 30],
      face = data[4 * 50]
    expect(mid - shadow).toBeGreaterThan(30)
    expect(face - mid).toBeGreaterThan(30)
    expect(face).toBeGreaterThan(data[4 * 50 + 2])
  })

  it.each([52, 112])('细线在暗侧加深，亮侧不出现重复的黑边（%i）', level => {
    const src = photo(33, 11, x => (x === 16 ? [level, level - 2, level + 4] : [220, 211, 204]))
    const ink = src.slice()
    inkPixels(ink, 33, 11, 'painted')
    inkPixels(src, 33, 11, 'painted', 0)
    const center = 4 * (5 * 33 + 16)
    expect(ink[center]).toBeLessThan(src[center] * 0.7)
    expect(ink[center - 4]).toBeGreaterThan(175)
    expect(ink[center + 4]).toBeGreaterThan(175)
  })

  it('单行和单列裁切不越界，拒绝错误的像素尺寸', () => {
    for (const [w, h] of [
      [1, 1],
      [1, 16],
      [16, 1],
    ]) {
      const data = photo(w, h, () => [120, 120, 120])
      inkPixels(data, w, h, 'noir')
      expect(data[3]).toBe(255)
    }
    expect(() => inkPixels(new Uint8ClampedArray(4), 2, 1, 'retro')).toThrow('尺寸')
  })
})
