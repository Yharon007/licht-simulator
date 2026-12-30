import { srgbToLinear } from './color';

/** Höchstens so viele Farbflächen werden unterschieden */
export const MAX_REGIONS = 8;

interface Source {
  width: number;
  height: number;
  /** sRGB, 4 Bytes pro Pixel, Alpha 0 = Hintergrund */
  albedoImage: Uint8Array | Uint8ClampedArray;
}
type Lab = [number, number, number];

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));

/** Helligkeit zählt weniger als der Farbton, weil in ihr noch etwas Schatten steckt */
function toLab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [LINEAR[r], LINEAR[g], LINEAR[b]];
  const x = Math.cbrt((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.9505 + 1e-4);
  const y = Math.cbrt(0.2126 * lr + 0.7152 * lg + 0.0722 * lb + 1e-4);
  const z = Math.cbrt((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.089 + 1e-4);
  return [58 * y, 500 * (x - y), 200 * (y - z)];
}

const distance = (a: Lab, b: Lab) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Teilt die Figur in Flächen gleicher Farbe, etwa Rüstung, Haut und Stoff.
 * Ergebnis pro Pixel: 0 = Hintergrund, sonst 1 bis 8, größte Fläche zuerst.
 */
export function findRegions({ width, height, albedoImage }: Source): Uint8Array {
  const step = Math.max(1, Math.round(Math.max(width, height) / 400));
  const w = Math.ceil(width / step);
  const h = Math.ceil(height / step);
  const colors: (Lab | null)[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      for (let v = y * step; v < Math.min(height, (y + 1) * step); v++) {
        for (let u = x * step; u < Math.min(width, (x + 1) * step); u++) {
          const i = (v * width + u) * 4;
          if (albedoImage[i + 3] < 128) continue;
          for (let c = 0; c < 3; c++) sum[c] += albedoImage[i + c];
          sum[3]++;
        }
      }
      const byte = (c: number) => Math.round(sum[c] / sum[3]);
      colors.push(sum[3] ? toLab(byte(0), byte(1), byte(2)) : null);
    }
  }

  const samples = colors.filter((color): color is Lab => color !== null).filter((_, i, all) => all.length < 6000 || i % 4 === 0);
  const result = new Uint8Array(width * height);
  if (!samples.length) return result;

  // Startfarben: häufige Farben, die weit auseinander liegen
  const bins = new Map<string, { color: Lab; count: number }>();
  for (const color of samples) {
    const key = color.map((v) => Math.round(v / 6)).join();
    const bin = bins.get(key) ?? { color: [0, 0, 0], count: 0 };
    color.forEach((v, c) => (bin.color[c] += v));
    bin.count++;
    bins.set(key, bin);
  }
  const seeds = [...bins.values()].map(({ color, count }) => ({ color: color.map((v) => v / count) as Lab, count }));
  const centers: Lab[] = [seeds.reduce((a, b) => (b.count > a.count ? b : a)).color];
  while (centers.length < MAX_REGIONS + 2) {
    let best = -1;
    let next: Lab | null = null;
    for (const { color, count } of seeds) {
      const score = Math.min(...centers.map((center) => distance(center, color))) * Math.sqrt(count);
      if (score > best) [best, next] = [score, color];
    }
    if (!next || best <= 0) break;
    centers.push(next);
  }
  const nearest = (color: Lab, list: Lab[]) => {
    let best = 0;
    for (let k = 1; k < list.length; k++) if (distance(color, list[k]) < distance(color, list[best])) best = k;
    return best;
  };
  const settle = (list: Lab[]) => {
    const sums = list.map(() => [0, 0, 0, 0]);
    for (const color of samples) {
      const sum = sums[nearest(color, list)];
      color.forEach((v, c) => (sum[c] += v));
      sum[3]++;
    }
    return list.flatMap((_, k) => (sums[k][3] ? [{ color: sums[k].slice(0, 3).map((v) => v / sums[k][3]) as Lab, count: sums[k][3] }] : []));
  };
  let groups = settle(centers);
  for (let i = 0; i < 8; i++) groups = settle(groups.map((group) => group.color));

  // Fast gleiche und winzige Flächen zusammenlegen
  while (groups.length > 1) {
    let pair = [0, 1];
    let close = Infinity;
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const d = distance(groups[a].color, groups[b].color);
        if (d < close) [close, pair] = [d, [a, b]];
      }
    }
    if (close > 14 ** 2 && groups.length <= MAX_REGIONS) break;
    const [a, b] = pair.map((i) => groups[i]);
    const count = a.count + b.count;
    const color = a.color.map((v, c) => (v * a.count + b.color[c] * b.count) / count) as Lab;
    groups = [...groups.filter((_, i) => !pair.includes(i)), { color, count }];
  }
  groups = groups.filter((group) => group.count > samples.length * 0.008).sort((a, b) => b.count - a.count);
  const palette = groups.map((group) => group.color);

  // Mehrheit im Umkreis: einzelne Ausreißer verschwinden
  const raw = colors.map((color) => (color ? nearest(color, palette) + 1 : 0));
  const smooth = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const own = raw[y * w + x];
      if (!own) continue;
      const votes = new Uint8Array(MAX_REGIONS + 1);
      votes[own] = 1;
      for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) votes[raw[v * w + u]]++;
      }
      votes[0] = 0;
      smooth[y * w + x] = votes.indexOf(Math.max(...votes));
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (albedoImage[i * 4 + 3] === 0) continue;
      const cell = Math.floor(y / step) * w + Math.floor(x / step);
      result[i] = smooth[cell] || neighbor(smooth, w, h, cell);
    }
  }
  return result;
}

/** Randpixel ohne eigene Farbe übernehmen die Fläche nebenan */
function neighbor(map: Uint8Array, w: number, h: number, cell: number): number {
  const [cx, cy] = [cell % w, Math.floor(cell / w)];
  for (let r = 1; r < 4; r++) {
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) if (map[y * w + x]) return map[y * w + x];
    }
  }
  return 1;
}
