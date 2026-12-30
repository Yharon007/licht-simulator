import { linearToSrgb } from '../src/core/color';
import type { Ball, Vec3 } from '../src/core/types';

export interface TableOptions {
  width: number;
  height: number;
  light: Vec3 | null;
  gain?: number;
  shift?: { x: number; y: number };
  ambient?: number;
}

export const TABLE_BALL = (width: number, height: number): Ball => ({ x: width * 0.16, y: height * 0.8, r: width * 0.08 });

const spheres = (w: number, h: number) => [
  { x: w * 0.55, y: h * 0.62, r: w * 0.24, color: [0.35, 0.07, 0.05] },
  { x: w * 0.55, y: h * 0.33, r: w * 0.13, color: [0.5, 0.42, 0.3] },
  { x: w * 0.75, y: h * 0.5, r: w * 0.09, color: [0.06, 0.12, 0.4] },
];

/** Künstliches „echtes“ Foto: Figur aus Kugeln, schwarze Glanzkugel, gemaserter Hintergrund */
export function renderTable({ width, height, light, gain = 1, shift = { x: 0, y: 0 }, ambient = 0 }: TableOptions) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const normals = new Float32Array(width * height * 3);
  const mask = new Uint8Array(width * height);
  const ball = TABLE_BALL(width, height);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const x = col - shift.x;
      const y = row - shift.y;
      let n: Vec3 = [0, 0, 1];
      const grain = 0.012 * Math.sin(x * 0.21 + 3 * Math.sin(y * 0.05)) * Math.sin(y * 0.17);
      let color = [0.16 + grain, 0.17 + grain, 0.18 + grain];
      let gloss = 0;
      let depth = -1;
      for (const s of spheres(width, height)) {
        const u = (x - s.x) / s.r;
        const v = (s.y - y) / s.r;
        const z = 1 - u * u - v * v;
        if (z <= 0 || Math.sqrt(z) * s.r <= depth) continue;
        depth = Math.sqrt(z) * s.r;
        n = [u, v, Math.sqrt(z)];
        const stripe = Math.sin(u * 9) * Math.sin(v * 9) > 0.55 ? 1.5 : 1;
        color = s.color.map((c) => c * stripe);
        mask[row * width + col] = 1;
      }
      const u = (x - ball.x) / ball.r;
      const v = (ball.y - y) / ball.r;
      if (u * u + v * v < 1) {
        n = [u, v, Math.sqrt(1 - u * u - v * v)];
        color = [0.01, 0.01, 0.01];
        if (light) {
          const dot = n[0] * light[0] + n[1] * light[1] + n[2] * light[2];
          gloss = Math.max(0, 2 * dot * n[2] - light[2]) ** 300 * 3;
        }
      }
      const shade = light ? Math.max(0, n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) : 0;
      const p = row * width + col;
      normals.set(n, p * 3);
      for (let c = 0; c < 3; c++) rgba[p * 4 + c] = linearToSrgb((color[c] * (shade + ambient) + gloss) * gain) * 255;
      rgba[p * 4 + 3] = 255;
    }
  }
  return { rgba, normals, mask, ball };
}
