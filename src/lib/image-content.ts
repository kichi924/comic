export type VisibleImageMetrics = { deviation: number, edgeEnergy: number, colorBins: number }

/** 与服务端生成图验收同口径，兼容拦截旧作品里已经保存的近纯色占位图。 */
export function visiblePixelMetrics(pixels: ArrayLike<number>): VisibleImageMetrics {
  const luminance: number[] = []
  const bins = new Set<number>()
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const value = pixels[offset] * .2126 + pixels[offset + 1] * .7152 + pixels[offset + 2] * .0722
    luminance.push(value)
    bins.add(Math.floor(value / 8))
  }
  const mean = luminance.reduce((sum, value) => sum + value, 0) / Math.max(1, luminance.length)
  const deviation = Math.sqrt(luminance.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, luminance.length))
  return { deviation, edgeEnergy: 0, colorBins: bins.size }
}

export function visibleImageMetrics(pixels: ArrayLike<number>, width: number, height: number): VisibleImageMetrics {
  const base = visiblePixelMetrics(pixels)
  let edgeTotal = 0
  let edgeCount = 0
  const luminance = (x: number, y: number) => {
    const offset = (y * width + x) * 4
    return pixels[offset] * .2126 + pixels[offset + 1] * .7152 + pixels[offset + 2] * .0722
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = luminance(x, y)
      if (x + 1 < width) { edgeTotal += Math.abs(value - luminance(x + 1, y)); edgeCount += 1 }
      if (y + 1 < height) { edgeTotal += Math.abs(value - luminance(x, y + 1)); edgeCount += 1 }
    }
  }
  return { ...base, edgeEnergy: edgeTotal / Math.max(1, edgeCount) }
}

function visibleDetailCells(pixels: ArrayLike<number>, width: number, height: number) {
  const luminance = (x: number, y: number) => {
    const offset = (y * width + x) * 4
    return pixels[offset] * .2126 + pixels[offset + 1] * .7152 + pixels[offset + 2] * .0722
  }
  let detailed = 0
  for (let cellY = 0; cellY < 4; cellY += 1) for (let cellX = 0; cellX < 4; cellX += 1) {
    const x0 = Math.floor(cellX * width / 4), x1 = Math.floor((cellX + 1) * width / 4)
    const y0 = Math.floor(cellY * height / 4), y1 = Math.floor((cellY + 1) * height / 4)
    const values: number[] = []
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) values.push(luminance(x, y))
    const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
    const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length))
    let edge = 0, count = 0
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      if (x + 1 < x1) { edge += Math.abs(luminance(x, y) - luminance(x + 1, y)); count += 1 }
      if (y + 1 < y1) { edge += Math.abs(luminance(x, y) - luminance(x, y + 1)); count += 1 }
    }
    if (deviation >= 6 && edge / Math.max(1, count) >= 1.1) detailed += 1
  }
  return detailed
}

export function hasVisibleImagePixels(pixels: ArrayLike<number>, width: number, height: number) {
  const metrics = visibleImageMetrics(pixels, width, height)
  return metrics.deviation >= 5.5 && metrics.edgeEnergy >= 1.25 && metrics.colorBins >= 4 && visibleDetailCells(pixels, width, height) >= 2
}

// 可见性判定始终使用统一的预览尺寸。大图边缘会被更多同色像素稀释，直接套用
// 缩略图的阈值会误删低光或大面积留白的镜头。允许视频采样复用同一块画布。
export function imageHasVisibleContent(image: HTMLImageElement | HTMLCanvasElement, canvas = document.createElement('canvas')) {
  const width = 96
  const ratio = 'naturalWidth' in image ? image.naturalHeight / image.naturalWidth : image.height / image.width
  const height = Math.max(64, Math.round(width * ratio))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return false
  context.clearRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  const { data } = context.getImageData(0, 0, width, height)
  return hasVisibleImagePixels(data, width, height)
}
