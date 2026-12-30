import { linearToSrgb } from './color';
import type { Photo, SolveInput, Vec3 } from './types';
import { lightFromClock } from './vec';

/** Künstliche Szene: Kugel mit exakt bekannten Normalen. Für Test und Demo. */
export interface SphereScene extends SolveInput {
  trueNormals: Float32Array;
  trueAlbedo: Float32Array;
}

export interface SphereOptions {
  size: number;
  lights: Vec3[];
  /** Lichtstärke; über 1 entstehen überbelichtete Stellen */
  intensity?: number;
  /** Bildrauschen als Standardabweichung in sRGB-Stufen (0–255) */
  noise?: number;
  /** Grundfarbe (linear) je nach Flächenrichtung */
  albedoAt?: (normal: Vec3) => Vec3;
}

/** Acht Lampenpositionen rundum, abwechselnd flach und steil */
export const DEMO_LIGHTS: Vec3[] = Array.from({ length: 8 }, (_, i) =>
  lightFromClock(i * 1.5, i % 2 === 0 ? 40 : 60),
);

/** Bemalung der Demo-Kugel: vier Farbfelder, getrennt durch helle Streifen */
export function demoAlbedo([x, y, z]: Vec3): Vec3 {
  const longitude = Math.atan2(x, z);
  if (Math.abs(y) < 0.09 || Math.abs(longitude) < 0.09) return [0.72, 0.62, 0.42];
  if (y > 0) return longitude < 0 ? [0.42, 0.05, 0.04] : [0.05, 0.13, 0.42];
  return longitude < 0 ? [0.08, 0.26, 0.1] : [0.45, 0.45, 0.45];
}

/** Zufallszahlen mit festem Startwert, damit Tests immer gleich laufen */
function seededGaussian(seed: number): () => number {
  let state = seed;
  const uniform = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state + 1) / 4294967297;
  };
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

export function renderSphere(options: SphereOptions): SphereScene {
  const { size, lights, intensity = 1, noise = 0, albedoAt = () => [0.5, 0.5, 0.5] } = options;
  const count = size * size;
  const mask = new Uint8Array(count);
  const trueNormals = new Float32Array(count * 3);
  const trueAlbedo = new Float32Array(count * 3);
  const center = size / 2;
  const radius = size * 0.42;

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5 - center) / radius;
      const y = (center - row - 0.5) / radius;
      const r2 = x * x + y * y;
      if (r2 >= 1) continue;
      const p = row * size + col;
      const normal: Vec3 = [x, y, Math.sqrt(1 - r2)];
      mask[p] = 1;
      trueNormals.set(normal, p * 3);
      trueAlbedo.set(albedoAt(normal), p * 3);
    }
  }

  const gaussian = seededGaussian(1);
  const photos = lights.map((light): Photo => {
    const rgba = new Uint8ClampedArray(count * 4);
    for (let p = 0; p < count; p++) {
      rgba[p * 4 + 3] = 255;
      if (!mask[p]) continue;
      const n = p * 3;
      const shade = Math.max(
        0,
        trueNormals[n] * light[0] + trueNormals[n + 1] * light[1] + trueNormals[n + 2] * light[2],
      );
      for (let c = 0; c < 3; c++) {
        const value = linearToSrgb(trueAlbedo[n + c] * shade * intensity) * 255;
        rgba[p * 4 + c] = noise > 0 ? value + gaussian() * noise : value;
      }
    }
    return { rgba, light };
  });

  return { width: size, height: size, photos, mask, trueNormals, trueAlbedo };
}

/** Mittlerer Winkel in Grad zwischen berechneten und echten Normalen */
export function meanAngleError(
  actual: Float32Array,
  expected: Float32Array,
  mask: Uint8Array,
): number {
  let sum = 0;
  let count = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const i = p * 3;
    const dot =
      actual[i] * expected[i] +
      actual[i + 1] * expected[i + 1] +
      actual[i + 2] * expected[i + 2];
    sum += Math.acos(Math.min(1, Math.max(-1, dot)));
    count++;
  }
  return ((sum / count) * 180) / Math.PI;
}
