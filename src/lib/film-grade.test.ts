import { describe, expect, it } from "vitest";
import {
  inkPixels,
  inkPixelsCooperatively,
  LOCAL_STYLE_RECIPES,
} from "./print-ink";
import { FILM_STYLES, isFilmStyle, LEGACY_STYLES, STYLES } from "./styles";

function frame(
  w: number,
  h: number,
  sample: (x: number, y: number) => number[]
) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      data.set([...sample(x, y), (x * 5 + y * 23) % 256], 4 * (y * w + x));
  return data;
}

describe("本机电影胶片", () => {
  it("八款新胶片进入选择器，旧画风仍可打开和重绘", () => {
    const films = STYLES.filter(style => isFilmStyle(style.id));
    expect(films).toEqual(FILM_STYLES);
    expect(new Set(films.map(style => style.id)).size).toBe(8);
    for (const legacy of LEGACY_STYLES) {
      expect(LOCAL_STYLE_RECIPES[legacy.id]).toBeDefined();
      expect(STYLES.find(style => style.id === legacy.id)).toBeUndefined();
    }
    for (const id of [
      null,
      undefined,
      "film",
      "filmBad",
      "manga",
      "mangaMono",
      "ghibli",
      "noir",
    ]) {
      expect(isFilmStyle(id)).toBe(false);
    }
  });

  it("同步预览和分片处理逐像素一致，保留透明度，各片的成色有明显差异", async () => {
    const w = 97,
      h = 58;
    const original = frame(w, h, (x, y) => [x * 2.6, y * 4.4, 255 - x * 2.6]);
    const images: Uint8ClampedArray[] = [];
    for (const { id } of FILM_STYLES) {
      const preview = original.slice(),
        actual = original.slice();
      inkPixels(preview, w, h, id);
      await inkPixelsCooperatively(actual, w, h, id);
      expect(actual.every((v, i) => v === preview[i])).toBe(true);
      expect(actual.every((v, i) => i % 4 !== 3 || v === original[i])).toBe(
        true
      );
      for (const other of [original, ...images]) {
        const distance =
          actual.reduce((sum, v, i) => sum + Math.abs(other[i] - v), 0) /
          (w * h * 3);
        expect(distance).toBeGreaterThan(12);
      }
      images.push(actual);
    }
  });

  it("黑白片的全部像素保持中性灰，保留亮暗层次，单列裁切无越界", () => {
    const strip = frame(1, 30, (_, y) => [y * 7, y * 9, 250 - y * 8]);
    inkPixels(strip, 1, 30, "filmSilver");
    for (let p = 0; p < strip.length; p += 4) {
      expect(strip[p]).toBe(strip[p + 1]);
      expect(strip[p]).toBe(strip[p + 2]);
    }
    expect(strip.at(-4)! - strip[0]).toBeGreaterThan(130);
  });

  it("邻近亮光时暗部出现柔和暖色光晕，远处暗部保持不变", () => {
    const dark = frame(160, 80, () => [32, 32, 32]);
    const light = frame(160, 80, x =>
      x > 79 ? [255, 255, 255] : [32, 32, 32]
    );
    for (const pixels of [dark, light]) inkPixels(pixels, 160, 80, "filmAmber");
    const index = (40 * 160 + 79) * 4;
    expect(light[index] - dark[index]).toBeGreaterThan(12);
    expect(light[index + 2] - dark[index + 2]).toBeLessThan(10);
    expect(light[index - 160]).toBe(dark[index - 160]);
  });
});
