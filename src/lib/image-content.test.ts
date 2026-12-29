import { describe, expect, it } from 'vitest'
import { hasVisibleImagePixels, imageHasVisibleContent, visibleImageMetrics } from './image-content'

function pixels(kind: 'placeholder' | 'scene' | 'gradient') {
  const width = 96, height = 72
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const offset = (y * width + x) * 4
    const noise = kind === 'scene' ? (x * 13 + y * 7) % 110 : 0
    const figure = kind === 'scene' && x > 30 && x < 66 && y > 12 ? 85 : 0
    const gradient = kind === 'gradient' ? x / width * 45 + y / height * 30 + ((x + y) % 3) * 3 : 0
    data[offset] = 25 + noise + figure + gradient
    data[offset + 1] = 28 + noise * .6 + figure + gradient
    data[offset + 2] = 27 + noise * .3 + figure + gradient
    data[offset + 3] = 255
  }
  if (kind === 'placeholder') for (let y = 60; y < 64; y += 1) for (let x = 5; x < 20; x += 1) {
    const offset = (y * width + x) * 4
    data[offset] = data[offset + 1] = data[offset + 2] = 180
  }
  return { data, width, height }
}

describe('阅读与导出的可见画面验收', () => {
  it('拒绝旧作品中只有少量文字的近纯色占位图', () => {
    const { data, width, height } = pixels('placeholder')
    expect(visibleImageMetrics(data, width, height).edgeEnergy).toBeLessThan(1.25)
    expect(hasVisibleImagePixels(data, width, height)).toBe(false)
  })

  it('拒绝暗色渐变噪声冒充的有效画面', () => {
    const { data, width, height } = pixels('gradient')
    const metrics = visibleImageMetrics(data, width, height)
    expect(metrics.deviation).toBeGreaterThan(5.5)
    expect(metrics.edgeEnergy).toBeGreaterThan(1.25)
    expect(hasVisibleImagePixels(data, width, height)).toBe(false)
  })

  it('接受有明暗层次和主体轮廓的画面', () => {
    const { data, width, height } = pixels('scene')
    expect(hasVisibleImagePixels(data, width, height)).toBe(true)
  })
})

it('低光画面采样与阅读按同一预览尺度判断可见性，防止高分辨率误判', () => {
  const source = { width: 448, height: 252 } as HTMLCanvasElement
  const preview = {
    width: 0, height: 0,
    getContext: () => ({
      clearRect: () => {},
      drawImage: (image: unknown, _x: number, _y: number, width: number, height: number) => {
        expect(image).toBe(source)
        expect([width, height]).toEqual([96,64])
      },
      getImageData: () => pixels('scene'),
    }),
  } as unknown as HTMLCanvasElement
  expect(imageHasVisibleContent(source,preview)).toBe(true)
  expect([preview.width, preview.height]).toEqual([96,64])
})
