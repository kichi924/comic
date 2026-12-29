import { describe, expect, it } from 'vitest'
import { PNG } from 'pngjs'
import { assertGeneratedImageContent, imageContentMetrics } from './image-content'

function makeImage(kind: 'placeholder' | 'scene' | 'gradient') {
  const png = new PNG({ width: 512, height: 384 })
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const offset = (y * png.width + x) * 4
      const noise = kind === 'scene' ? (x * 13 + y * 7) % 110 : 0
      const figure = kind === 'scene' && x > 180 && x < 320 && y > 70 ? 95 : 0
      const gradient = kind === 'gradient' ? x / png.width * 45 + y / png.height * 30 + ((x + y) % 3) * 3 : 0
      png.data[offset] = 25 + noise + figure + gradient
      png.data[offset + 1] = 28 + noise * .6 + figure + gradient
      png.data[offset + 2] = 27 + noise * .3 + figure + gradient
      png.data[offset + 3] = 255
    }
  }
  // 即使占位图上有一小行文字，也不应靠少量文字边缘骗过校验。
  if (kind === 'placeholder') {
    for (let y = 340; y < 346; y += 1) for (let x = 24; x < 75; x += 1) {
      const offset = (y * png.width + x) * 4
      png.data[offset] = png.data[offset + 1] = png.data[offset + 2] = 180
    }
  }
  return PNG.sync.write(png)
}

describe('AI生成画面内容校验', () => {
  it('拒绝近纯色且只有生成字样的占位画面', () => {
    const bytes = makeImage('placeholder')
    const metrics = imageContentMetrics(bytes, 'image/png')
    expect(metrics.colorBins).toBeLessThan(4)
    expect(() => assertGeneratedImageContent(bytes, 'image/png')).toThrow('占位画面')
  })

  it('拒绝有明暗渐变和噪声但没有局部主体细节的暗色画面', () => {
    const bytes = makeImage('gradient')
    const metrics = imageContentMetrics(bytes, 'image/png')
    expect(metrics.deviation).toBeGreaterThan(5.5)
    expect(metrics.edgeEnergy).toBeGreaterThan(1.25)
    expect(metrics.detailCells).toBeLessThan(2)
    expect(() => assertGeneratedImageContent(bytes, 'image/png')).toThrow('占位画面')
  })

  it('接受具有真实明暗层次和主体轮廓的画面', () => {
    expect(() => assertGeneratedImageContent(makeImage('scene'), 'image/png')).not.toThrow()
  })
})
