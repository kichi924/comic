import type { FilmStyleId } from "./styles";

type Film = {
  // RGB values of the neutral wedge at five successive densities from shadows to print white.
  wedge: [number, number, number, number, number];
  chroma: number;
  // Sensitivity to the red/blue difference signals in the three dye layers.
  dyes: [number, number, number, number, number, number];
  halo: [number, number, number];
  grain: number;
  falloff: number;
};

// Original print looks, shared by thumbnails, single frame edits and the full sequence.
const stocks: Record<FilmStyleId, Film> = {
  filmSummer: {
    wedge: [0x122531, 0x436263, 0x8aafa6, 0xdae6d6, 0xfffcf2],
    chroma: 0.89,
    dyes: [1.08, 0.1, -0.31, -0.12, 0.04, 0.87],
    halo: [29, 33, 32],
    grain: 9,
    falloff: 0.08,
  },
  filmRose: {
    wedge: [0x281c2b, 0x654e61, 0xb6969a, 0xefd7cf, 0xfffaf4],
    chroma: 0.76,
    dyes: [0.99, 0.14, -0.31, -0.13, 0.16, 1.0],
    halo: [47, 37, 41],
    grain: 7,
    falloff: 0.11,
  },
  filmAmber: {
    wedge: [0x200f13, 0x57302b, 0xb57545, 0xf2c280, 0xfff6d9],
    chroma: 0.87,
    dyes: [1.06, 0.12, -0.17, -0.2, 0.08, 0.97],
    halo: [83, 29, 17],
    grain: 13,
    falloff: 0.24,
  },
  filmJade: {
    wedge: [0x031619, 0x17403e, 0x607e65, 0xc5c47b, 0xffe8b9],
    chroma: 1.06,
    dyes: [1.28, 0.09, -0.27, -0.04, -0.12, 0.81],
    halo: [61, 46, 14],
    grain: 16,
    falloff: 0.3,
  },
  filmBlue: {
    wedge: [0x070e24, 0x243457, 0x54739e, 0x9dbfd7, 0xe7f3ff],
    chroma: 0.68,
    dyes: [1.12, -0.08, -0.36, -0.02, 0.14, 0.89],
    halo: [15, 27, 43],
    grain: 10,
    falloff: 0.23,
  },
  filmChrome: {
    wedge: [0x111624, 0x1e4248, 0x868174, 0xe0be9b, 0xfff7db],
    chroma: 1.21,
    dyes: [1.13, -0.09, -0.3, 0.16, -0.25, 0.75],
    halo: [27, 14, 7],
    grain: 14,
    falloff: 0.21,
  },
  filmNight: {
    wedge: [0x100a26, 0x2a2864, 0x945c91, 0xe5a1b3, 0xffebe7],
    chroma: 1.22,
    dyes: [1.15, 0.04, -0.35, 0.17, 0.23, 1.02],
    halo: [54, 21, 42],
    grain: 18,
    falloff: 0.32,
  },
  filmSilver: {
    wedge: [0x080808, 0x353535, 0x878787, 0xd9d9d9, 0xfcfcfc],
    chroma: 0,
    dyes: [0, 0, 0, 0, 0, 0],
    halo: [24, 24, 24],
    grain: 24,
    falloff: 0.26,
  },
};

// Interpolate each layer smoothly through the black toe and highlight shoulder.
function printCurve(wedge: Film["wedge"]) {
  const curve = new Float32Array(256 * 3);
  for (let channel = 0; channel < 3; channel++) {
    const samples = wedge.map(rgb => (rgb >> (16 - 8 * channel)) & 255);
    for (let y = 0; y < 256; y++) {
      const pos = (y * 4) / 255;
      const i = Math.min(3, Math.floor(pos));
      const t = pos - i;
      const left = samples[i],
        right = samples[i + 1];
      const m = (right - samples[Math.max(0, i - 1)]) * 0.5;
      const n = (samples[Math.min(4, i + 2)] - left) * 0.5;
      curve[y * 3 + channel] =
        left +
        (right - left) * t * t * (3 - 2 * t) +
        t * (1 - t) * ((1 - t) * m - t * n);
    }
  }
  return curve;
}

// Only locally bright pixels can bleed into surrounding darker areas. A coarse light map
// with separable blur keeps memory and processing time bounded on mobile browsers.
function* halation(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  step: number
) {
  const cols = Math.ceil(width / step),
    rows = Math.ceil(height / step);
  const light = new Float32Array(rows * cols);
  const temp = new Float32Array(rows * cols);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / step) * cols;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const luma = (data[p] + 2 * data[p + 1] + data[p + 2]) * 0.25;
      const exposure = Math.max(0, (luma - 155) / 100);
      light[row + Math.floor(x / step)] += exposure * exposure;
    }
    if ((y & 31) === 31) yield;
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      light[y * cols + x] /=
        Math.min(step, width - x * step) * Math.min(step, height - y * step);
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < light.length; i++) {
      const x = i % cols;
      temp[i] =
        (light[x ? i - 1 : i] +
          light[i] * 2 +
          light[x < cols - 1 ? i + 1 : i]) *
        0.25;
    }
    for (let i = 0; i < light.length; i++) {
      light[i] =
        (temp[i >= cols ? i - cols : i] +
          temp[i] * 2 +
          temp[i + cols < light.length ? i + cols : i]) *
        0.25;
    }
    yield;
  }
  return { light, cols, rows };
}

export function* gradeFilm(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  style: FilmStyleId
) {
  const { wedge, dyes, chroma, halo, grain, falloff } = stocks[style];
  const curve = printCurve(wedge);
  const step = Math.max(4, Math.round(Math.max(width, height) / 68));
  const { light, cols, rows } = yield* halation(data, width, height, step);
  let seed = 17;
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, (y + 0.5) / step - 0.5);
    const top = Math.floor(v),
      fy = v - top,
      bottom = Math.min(rows - 1, top + 1);
    const dy2 = ((y + 0.5) / height - 0.5) ** 2;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const r = data[p],
        g = data[p + 1],
        b = data[p + 2];
      const l = (r * 64 + g * 164 + b * 28 + 128) >> 8;
      const u = Math.max(0, (x + 0.5) / step - 0.5);
      const left = Math.floor(u),
        fx = u - left,
        right = Math.min(cols - 1, left + 1);
      const upper =
        light[top * cols + left] * (1 - fx) + light[top * cols + right] * fx;
      const lower =
        light[bottom * cols + left] * (1 - fx) +
        light[bottom * cols + right] * fx;
      const bloom = (upper * (1 - fy) + lower * fy) * (1 - l / 255);
      const radius2 = ((x + 0.5) / width - 0.5) ** 2 + dy2;
      const exposure = 1 - falloff * 4 * radius2 * radius2;
      const red = r - l,
        blue = b - l;
      // Avoid oversaturating already vivid reds and skies.
      const sat = chroma / (1 + 0.0017 * (Math.abs(red) + Math.abs(blue)));
      // Ease off the color cast in skin-like midtones, without desaturating bright reds or yellows.
      const warmth = Math.min(
        1,
        (r - g + 1) / 17,
        (r - b - 2) / 17,
        (l - 20) / 40,
        (88 - Math.abs(r - g - 0.8 * (g - b))) / 48,
        (180 - (r - b)) / 90
      );
      const skin = chroma ? Math.max(0, warmth) * 0.57 : 0;
      const neutral =
        (curve[l * 3] + 2 * curve[l * 3 + 1] + curve[l * 3 + 2]) * 0.25;
      // Two uniform samples yield triangular silver-grain noise. Grain fades towards black and white.
      seed = (Math.imul(1664525, seed) + 1013904223) | 0;
      const noise =
        (((seed >>> 16) + (seed & 65535)) / 65535 - 1) *
        grain *
        (1 - 0.62 * ((l - 128) / 128) ** 2);
      for (let c = 0; c < 3; c++) {
        const dye = (dyes[c * 2] * red + dyes[c * 2 + 1] * blue) * sat;
        const base = curve[l * 3 + c] + dye;
        const portrait = neutral + (data[p + c] - l) * 0.95 + 5;
        data[p + c] =
          (base + skin * (portrait - base) + bloom * halo[c]) * exposure +
          noise;
      }
    }
    if ((y & 15) === 15) yield;
  }
}
