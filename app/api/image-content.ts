import { PNG } from "pngjs";
import jpeg from "jpeg-js";

export type ImageContentMetrics = { width: number; height: number; deviation: number; edgeEnergy: number; colorBins: number; detailCells: number };

export function imageContentMetrics(bytes: Buffer, contentType: string): ImageContentMetrics {
  const decoded = contentType.includes("png")
    ? PNG.sync.read(bytes)
    : jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 128 });
  const { width, height, data } = decoded;
  if (!width || !height || width < 256 || height < 256) throw new Error("生成画面尺寸无效");
  const stride = Math.max(1, Math.floor(Math.sqrt(width * height / 12000)));
  const luminance: number[] = [];
  const bins = new Set<number>();
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const offset = (y * width + x) * 4;
      const value = data[offset] * .2126 + data[offset + 1] * .7152 + data[offset + 2] * .0722;
      luminance.push(value);
      bins.add(Math.floor(value / 8));
    }
  }
  const mean = luminance.reduce((sum, value) => sum + value, 0) / luminance.length;
  const deviation = Math.sqrt(luminance.reduce((sum, value) => sum + (value - mean) ** 2, 0) / luminance.length);
  const rowLength = Math.ceil(width / stride);
  let edgeTotal = 0, edgeCount = 0;
  for (let index = 0; index < luminance.length; index += 1) {
    if ((index + 1) % rowLength !== 0 && index + 1 < luminance.length) {
      edgeTotal += Math.abs(luminance[index] - luminance[index + 1]); edgeCount += 1;
    }
    if (index + rowLength < luminance.length) {
      edgeTotal += Math.abs(luminance[index] - luminance[index + rowLength]); edgeCount += 1;
    }
  }
  const rows = Math.ceil(height / stride);
  let detailCells = 0;
  // 全局明暗差可能只来自暗色渐变；至少两个局部区域都要同时有对比与纹理。
  for (let cellY = 0; cellY < 4; cellY += 1) for (let cellX = 0; cellX < 4; cellX += 1) {
    const x0 = Math.floor(cellX * rowLength / 4), x1 = Math.floor((cellX + 1) * rowLength / 4);
    const y0 = Math.floor(cellY * rows / 4), y1 = Math.floor((cellY + 1) * rows / 4);
    const values: number[] = [];
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) values.push(luminance[y * rowLength + x]);
    const localMean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const localDeviation = Math.sqrt(values.reduce((sum, value) => sum + (value - localMean) ** 2, 0) / Math.max(1, values.length));
    let localEdge = 0, localCount = 0;
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const value = luminance[y * rowLength + x];
      if (x + 1 < x1) { localEdge += Math.abs(value - luminance[y * rowLength + x + 1]); localCount += 1; }
      if (y + 1 < y1) { localEdge += Math.abs(value - luminance[(y + 1) * rowLength + x]); localCount += 1; }
    }
    if (localDeviation >= 6 && localEdge / Math.max(1, localCount) >= 1.1) detailCells += 1;
  }
  return { width, height, deviation, edgeEnergy: edgeTotal / Math.max(1, edgeCount), colorBins: bins.size, detailCells };
}

/** 上游偶尔返回带“生成”字样的近纯色占位图，不能当作成功漫画保存。 */
export function assertGeneratedImageContent(bytes: Buffer, contentType: string) {
  const metrics = imageContentMetrics(bytes, contentType);
  if (metrics.deviation < 5.5 || metrics.edgeEnergy < 1.25 || metrics.colorBins < 4 || metrics.detailCells < 2) {
    throw new Error("图像服务返回了空白或缺少可辨识内容的占位画面，本格未保存，积分将退回");
  }
  return metrics;
}
