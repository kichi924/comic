import { describe, expect, it } from 'vitest'
import { cropRect, dragCrop, liveWindow, originalCrop } from './frame-studio'

describe('分镜重新取景', () => {
  it('不同方向的画面都只在原片内裁切', () => {
    for (const ratio of [0, 1, 0.75, 4 / 3])
      for (const [w, h] of [
        [540, 960],
        [1280, 720],
      ]) {
        const { left, top, width, height } = cropRect(w, h, { ...originalCrop, ratio, x: -1, y: 3, zoom: 1.55 })
        expect(left).toBe(0)
        expect(top + height).toBeCloseTo(h)
        expect(width / height).toBeCloseTo(ratio || w / h)
        expect(width).toBeLessThanOrEqual(w)
        expect(height).toBeLessThanOrEqual(h)
      }
  })
  it('水平镜像后拖动保持跟手，触及边缘即可反向移动', () => {
    const crop = { ...originalCrop, zoom: 2, mirror: true }
    const edge = dragCrop(800, 600, crop, 10, -15)
    expect(edge).toMatchObject({ x: 0.75, y: 0.75 })
    expect(dragCrop(800, 600, edge, -0.1, 0.1)).toMatchObject({ x: 0.7, y: 0.7 })
  })
  it('首尾与超短视频的 Live 都包含新截图时刻', () => {
    for (const d of [0.3, 1.5, 52])
      for (const t of [0.01, d / 2, d - 0.01]) {
        const { clipStart, clipEnd } = liveWindow(t, d)
        expect(clipStart).toBeGreaterThanOrEqual(0)
        expect(clipStart).toBeLessThanOrEqual(t)
        expect(clipEnd).toBeLessThanOrEqual(d)
        expect(clipEnd).toBeGreaterThanOrEqual(t)
        expect(clipEnd - clipStart).toBeCloseTo(Math.min(1.5, d))
      }
  })
})
