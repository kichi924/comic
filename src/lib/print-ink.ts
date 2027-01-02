import { isFilmStyle, type InkStyleId, type StyleId } from './styles'
import { gradeFilm } from './film-grade'

type Brush = {
  filter: 'none' // 同一组像素运算覆盖 Safari 和 Chromium，不依赖 ctx.filter 的实现。
  levels: number
  mix: number
  line: number
  tone: 'none' | 'dots' | 'hatch'
  ramp: [number, number, number, number, number]
  chroma: number
  wet: number
  grain: number
}

// 每套明度阶梯都有独立的暗部、半影、中间色、亮部、留白，线色单独取第一档。
export const LOCAL_STYLE_RECIPES: Record<InkStyleId, Brush> = {
  manga: {
    filter: 'none', levels: 5, mix: 1, line: 1.06, tone: 'none',
    ramp: [0x21192e, 0x514265, 0xe4a495, 0xffdac0, 0xfffdf3],
    chroma: 1.06, wet: .96, grain: 1,
  },
  noir: {
    filter: 'none',
    levels: 5,
    mix: 0.98,
    line: 1.35,
    tone: 'dots',
    ramp: [0x101016, 0x34333c, 0x93929a, 0xe0dfe1, 0xfffef9],
    chroma: 0,
    wet: 0.8,
    grain: 3,
  },
  urban: {
    filter: 'none',
    levels: 6,
    mix: 0.87,
    line: 1.04,
    tone: 'none',
    ramp: [0x102138, 0x254560, 0x648698, 0xefba7e, 0xfff4ce],
    chroma: 0.41,
    wet: 0.76,
    grain: 6,
  },
  cityInk: {
    filter: 'none',
    levels: 5,
    mix: 0.96,
    line: 1.56,
    tone: 'hatch',
    ramp: [0x0e1724, 0x374454, 0x99a6ad, 0xdde6e6, 0xf8ffff],
    chroma: 0,
    wet: 0.72,
    grain: 4,
  },
  retro: {
    filter: 'none',
    levels: 6,
    mix: 0.93,
    line: 1.22,
    tone: 'hatch',
    ramp: [0x311e22, 0x683735, 0xb87455, 0xeebd87, 0xffeac1],
    chroma: 0.26,
    wet: 0.77,
    grain: 16,
  },
  romance: {
    filter: 'none',
    levels: 7,
    mix: 0.84,
    line: 0.92,
    tone: 'dots',
    ramp: [0x48284c, 0x9d6691, 0xecacb7, 0xffe7e3, 0xfffdf6],
    chroma: 0.36,
    wet: 0.79,
    grain: 4,
  },
  painted: {
    filter: 'none',
    levels: 6,
    mix: 0.9,
    line: 0.82,
    tone: 'none',
    ramp: [0x242b3d, 0x465764, 0xad9481, 0xf3d3ae, 0xfff7d6],
    chroma: 1.17,
    wet: 0.82,
    grain: 8,
  },
  watercolor: {
    filter: 'none',
    levels: 9,
    mix: 0.79,
    line: 0.62,
    tone: 'none',
    ramp: [0x234562, 0x548d9b, 0xbed6c8, 0xf4e5c8, 0xfffef9],
    chroma: 0.93,
    wet: 0.85,
    grain: 14,
  },
  delicate: {
    filter: 'none',
    levels: 7,
    mix: 0.88,
    line: 0.95,
    tone: 'none',
    ramp: [0x342e51, 0x676291, 0xdda7b0, 0xffdec6, 0xfffcf7],
    chroma: 1.07,
    wet: 0.79,
    grain: 3,
  },
  inkColor: {
    filter: 'none',
    levels: 5,
    mix: 0.94,
    line: 1.21,
    tone: 'none',
    ramp: [0x0c2427, 0x164949, 0x789585, 0xe1b682, 0xffe8b7],
    chroma: 1.42,
    wet: 0.75,
    grain: 9,
  },
  paper: {
    filter: 'none',
    levels: 5,
    mix: 0.94,
    line: 1.1,
    tone: 'none',
    ramp: [0x4c342c, 0x95775b, 0xcdb89c, 0xefe1c0, 0xfff9e4],
    chroma: 0.75,
    wet: 0.84,
    grain: 6,
  },
}

function clamp(v: number) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v
}
function ease(v: number) {
  const s = clamp(v)
  return s * s * (3 - 2 * s)
}

// 参考 OpenCV photo/stylization 的先保边滤色、后提线思路。
// https://github.com/opencv/opencv/blob/4.x/modules/photo/src/npr.cpp
// 评估过 https://github.com/patriciogonzalezvivo/lygia/blob/main/filter/kuwahara.glsl
// 为避免四象限反复采样和块状笔触对窄小人脸的影响，这里用自适应权重的
// 四向递推，RGB 三通道共用一个跨边界衰减系数，平涂区合并，冷暖交界不串色。
function* wash(data: Uint8ClampedArray, w: number, h: number, wet: number) {
  const falloff = new Float32Array(766)
  for (let j = 0; j < falloff.length; j++) falloff[j] = wet / (1 + (j / 55) ** 2)
  function sweep(start: number, end: number, stride: number) {
    for (let p = start; p !== end; p += stride) {
      const q = p - stride
      const r = data[q] - data[p],
        g = data[q + 1] - data[p + 1],
        b = data[q + 2] - data[p + 2]
      const a = falloff[Math.abs(r) + Math.abs(g) + Math.abs(b)]
      data[p] += a * r
      data[p + 1] += a * g
      data[p + 2] += a * b
    }
  }
  const row = 4 * w
  for (let y = 0; y < h; y++) {
    const first = y * row,
      last = first + row - 4
    sweep(first + 4, last + 4, 4)
    sweep(last - 4, first - 4, -4)
    if ((y & 31) === 31) yield
  }
  for (let x = 0; x < row; x += 4) {
    const last = x + row * (h - 1)
    sweep(x + row, last + row, row)
    sweep(last - row, x - row, -row)
    if ((x & 127) === 124) yield
  }
}

// 分位数限制暗片提亮幅度，黑白端留余量，避免暗夜天空或过曝背景被拉出伪细节。
function toneScale(hist: Uint32Array, size: number, brush: Brush) {
  function percentile(fraction: number) {
    let n = size * fraction
    for (let k = 0; k < 256; k++) {
      n -= hist[k]
      if (n <= 0) return k
    }
    return 255
  }
  const black = Math.min(36, percentile(0.015) * 0.63)
  const white = Math.max(172, 96.35 + 0.62 * percentile(0.985))
  const median = clamp((percentile(0.5) - black) / (white - black))
  const gamma = Math.max(0.59, Math.min(1.2, 0.58 + 0.72 * median))
  const count = brush.levels - 1
  const scale = new Float32Array(256)
  for (let i = 0; i < 256; i++) {
    const exposure = clamp((i - black) / (white - black)) ** gamma
    // 平台之间保留窄的平滑过渡，避免在面部与薄雾中产生锯齿状等高线。
    const step = exposure * count
    const level = Math.floor(step)
    const cel = (level + ease((step - level - 0.25) * 2)) / count
    scale[i] = cel * brush.mix + exposure * (1 - brush.mix)
  }
  return scale
}

/** 原位渲染。仅保留一张全尺寸灰度中间图。透明度不参与上色。 */
function* passes(data: Uint8ClampedArray, width: number, height: number, style: StyleId, strength?: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    data.length !== 4 * width * height
  )
    throw new Error('原帧尺寸无效')
  if (isFilmStyle(style)) return yield* gradeFilm(data, width, height, style)
  if (style === 'mangaMono' || style === 'mangaSketch') style = 'noir'
  if (style === 'mangaBlush') style = 'romance'
  const brush = LOCAL_STYLE_RECIPES[style]
  const line = strength ?? brush.line
  const { ramp, chroma, tone, grain } = brush
  const mono = new Uint8Array(width * height)
  for (let i = 0; i < mono.length; i++) {
    const p = i * 4
    mono[i] = (data[p] * 64 + data[p + 1] * 164 + data[p + 2] * 28) >> 8
    if ((i & 131071) === 131071) yield
  }
  yield* wash(data, width, height, brush.wet)
  if (style === 'manga') yield* wash(data, width, height, brush.wet)
  const hist = new Uint32Array(256)
  for (let i = 0; i < mono.length; i++) {
    const p = i * 4
    mono[i] = (mono[i] + (((data[p] * 64 + data[p + 1] * 164 + data[p + 2] * 28) * 3) >> 8)) >> 2
    hist[mono[i]]++
    if ((i & 131071) === 131071) yield
  }
  const scale = toneScale(hist, mono.length, brush)
  const palette = new Float32Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const index = scale[i] * 4
    const a = Math.min(3, index | 0),
      f = index - a
    for (let c = 0; c < 3; c++) {
      const shift = (2 - c) * 8
      palette[3 * i + c] = ((ramp[a] >> shift) & 255) * (1 - f) + ((ramp[a + 1] >> shift) & 255) * f
    }
  }
  const red = (ramp[0] >> 16) * 0.56,
    green = ((ramp[0] >> 8) & 255) * 0.48,
    blue = (ramp[0] & 255) * 0.64
  let seed = 42
  const bold = style === 'cityInk' || style === 'inkColor' || style === 'noir'
  for (let y = 0; y < height; y++) {
    const dy = Math.min(2, y, height - 1 - y) * width
    for (let x = 0; x < width; x++) {
      const i = y * width + x,
        p = i * 4
      const l = mono[i]
      // 原始明度上取两种尺度。邻域差检测宽轮廓，暗脊增强眼睑与发丝，
      // 在亮侧抑制响应，只给轮廓勾一次边。绝不对平涂后的色带勾线。
      const dx = Math.min(2, x, width - 1 - x)
      const left = mono[i - dx],
        right = mono[i + dx],
        top = mono[i - dy],
        bottom = mono[i + dy]
      const grad = Math.abs(left - right) + Math.abs(top - bottom)
      const ridge = (left + right + top + bottom) * 0.25 - l
      const fine =
        x && y && x < width - 1 && y < height - 1
          ? (mono[i - 1] + mono[i + 1] + mono[i - width] + mono[i + width]) * 0.25 - l
          : 0
      const outer = (mono[i - dx - dy] + mono[i + dx - dy] + mono[i - dx + dy] + mono[i + dx + dy]) * 0.25 - l
      const response = (grad * (bold ? 0.52 : 0.36) + ridge * 1.8 + fine * 2.8 + outer * 0.64 - 9) * line
      let edge = ease(response / 53)
      const value = scale[l]
      // 少量轮廓留白让主体从相近色块里分离。
      let lift = clamp((-outer - ridge - 22) / 55) * 18
      if (tone === 'dots' && value > 0.08 && value < 0.93) {
        const u = ((x + 3 * Math.floor(y / 6)) % 6) - 2.5,
          v = (y % 6) - 2.5
        const dots = clamp(1.15 * (8.8 * (1 - value) - u * u - v * v))
        const contrast = (style === 'noir' ? 0.8 : 0.23) * (1 - ease((value - 0.72) * 4))
        edge += (1 - edge) * dots * contrast
        lift += (1 - value) * contrast * 85
      }
      if (tone === 'hatch' && value > 0.05 && value < 0.8) {
        const slash = (x + 2 * y) % 9
        const crossing = style === 'cityInk' && (x - 2 * y) % 9 === 0 && value < 0.42
        const weight = slash === 0 || crossing ? 0.79 : slash === 1 ? 0.34 : 0
        edge += (1 - edge) * weight * (1 - value)
        lift += 12 * (1 - value)
      }
      // 固定种子的纸纹在同一帧重绘时保持稳定。
      seed = (Math.imul(1664525, seed) + 1013904223) | 0
      lift += (grain * seed) / 4294967296
      const r = data[p] - l,
        g = data[p + 1] - l,
        b = data[p + 2] - l
      // 控制饱和颜色的溢出，保留肤色的暖调及夜景霓虹。
      const saturation =
        (chroma * (0.58 + 0.5 * ease(value * 3))) / (1 + (Math.abs(r) + Math.abs(g) + Math.abs(b)) * 0.0028)
      const j = l * 3
      data[p] = red * edge + (1 - edge) * (palette[j] + saturation * r + lift)
      data[p + 1] = green * edge + (1 - edge) * (palette[j + 1] + saturation * g + lift)
      data[p + 2] = blue * edge + (1 - edge) * (palette[j + 2] + saturation * b + lift)
    }
    if ((y & 15) === 15) yield
  }
}

export function inkPixels(...args: Parameters<typeof passes>) {
  const task = passes(...args)
  while (!task.next().done) {
    /* 同步图像处理接口 */
  }
}

// 移动端批量处理时给进度更新、滑动和点击留出时间。与同步接口共用同一遍历，
// 全幅直方图和网点坐标仍然连续，避免因切块计算产生接缝。
export async function inkPixelsCooperatively(...args: Parameters<typeof passes>) {
  const { scheduler } = globalThis as { scheduler?: { yield?: () => Promise<void> } }
  let start = performance.now()
  const task = passes(...args)
  while (!task.next().done) {
    if (performance.now() - start < 10) continue
    if (scheduler?.yield) await scheduler.yield()
    else if (typeof document === 'undefined' || !document.hidden) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    start = performance.now()
  }
}
