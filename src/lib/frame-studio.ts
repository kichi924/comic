export const originalCrop = { ratio: 0, zoom: 1, x: 0.5, y: 0.5, mirror: false, exposure: 0 }
export type FrameCrop = typeof originalCrop

export const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n))

// x and y are the focus point in source coordinates, including when mirrored.
export function cropRect(w: number, h: number, crop: FrameCrop) {
  const aspect = crop.ratio || w / h
  const zoom = clamp(crop.zoom, 1, 3)
  const width = Math.min(w, h * aspect) / zoom
  const height = Math.min(h, w / aspect) / zoom
  const left = clamp(w * crop.x - width / 2, 0, w - width)
  const top = clamp(h * crop.y - height / 2, 0, h - height)
  return { left, top, width, height }
}

export function dragCrop(w: number, h: number, crop: FrameCrop, dx: number, dy: number) {
  const box = cropRect(w, h, crop)
  const u = box.width / w,
    v = box.height / h
  return {
    ...crop,
    x: clamp(box.left / w + u / 2 - dx * u * (crop.mirror ? -1 : 1), u / 2, 1 - u / 2),
    y: clamp(box.top / h + v / 2 - dy * v, v / 2, 1 - v / 2),
  }
}

export function liveWindow(time: number, duration: number, first = 0) {
  const clipStart = clamp(time - 0.65, first, Math.max(first, duration - 1.5))
  return { clipStart, clipEnd: Math.min(duration, clipStart + 1.5) }
}

// Use the same pixels for comparison and export, including Safari without canvas filters.
export function drawCrop(source: HTMLCanvasElement, target: HTMLCanvasElement, crop: FrameCrop) {
  const box = cropRect(source.width, source.height, crop)
  const scale = Math.min(1, 1080 / Math.max(box.width, box.height))
  const width = Math.max(1, Math.round(box.width * scale))
  const height = Math.max(1, Math.round(box.height * scale))
  if (target.width !== width) target.width = width
  if (target.height !== height) target.height = height
  const context = target.getContext('2d', { willReadFrequently: true })!
  context.save()
  if (crop.mirror) {
    context.translate(width, 0)
    context.scale(-1, 1)
  }
  context.drawImage(source, box.left, box.top, box.width, box.height, 0, 0, width, height)
  context.restore()
  if (!crop.exposure) return
  const pixels = context.getImageData(0, 0, width, height)
  const gain = Math.pow(2, crop.exposure / 2.2)
  const data = pixels.data
  for (let i = 0; i < data.length; i += 4) {
    data[i] *= gain
    data[i + 1] *= gain
    data[i + 2] *= gain
  }
  context.putImageData(pixels, 0, 0)
}
