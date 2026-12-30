import { lampLuminance } from './color';
import { symmetricEigen } from './eigen';
import type { SolveInput } from './types';

/** Ab diesem sRGB-Wert gilt ein Farbkanal als überbelichtet */
export const OVEREXPOSED = 250;
/** Dunkler als dieser Anteil vom hellsten Wert des Pixels = Schatten */
export const SHADOW_RATIO = 0.08;

const SAMPLES = 6000;
/** Leichter Zug zu „alle Fotos gleich hell“, falls die Bilder wenig verraten */
const PULL = 1e-4;
const MAX_CORRECTION = 5;

/**
 * Faktor pro Foto, der unterschiedliche Lampenstärke oder Belichtung ausgleicht.
 *
 * Bei richtigen Faktoren f passen alle Helligkeiten eines Pixels zu EINER
 * Normalen. Was nicht passt, ist der Rest R·(f∘I), wobei R alles entfernt, was
 * sich durch eine Normale erklären lässt. Gesucht ist das f mit dem kleinsten
 * Rest über alle Pixel, also der kleinste Eigenvektor der Summenmatrix.
 */
export function estimateCorrections(input: SolveInput): number[] {
  const { photos, mask, ambient } = input;
  const n = photos.length;
  const neutral = photos.map(() => 1);

  let inside = 0;
  for (const value of mask) inside += value;
  const step = Math.max(1, Math.floor(inside / SAMPLES));
  const sum = photos.map(() => new Array<number>(n).fill(0));
  let used = 0;
  let seen = 0;

  for (let p = 0; p < mask.length; p++) {
    if (!mask[p] || seen++ % step) continue;
    const values = photos.map(({ rgba }) => lampLuminance(rgba, ambient, p * 4));
    const limit = SHADOW_RATIO * Math.max(...values);
    const valid: number[] = [];
    for (let i = 0; i < n; i++) {
      const { rgba } = photos[i];
      const peak = Math.max(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]);
      if (peak < OVEREXPOSED && values[i] > limit) valid.push(i);
    }
    if (valid.length < 4) continue;

    const gram = [0, 1, 2].map((r) =>
      [0, 1, 2].map((c) => valid.reduce((s, i) => s + photos[i].light[r] * photos[i].light[c], 0)),
    );
    const inverse = invert3(gram);
    if (!inverse) continue;
    const energy = valid.reduce((s, i) => s + values[i] ** 2, 0);
    for (const i of valid) {
      const li = photos[i].light;
      for (const j of valid) {
        const lj = photos[j].light;
        let explained = 0;
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) explained += li[r] * inverse[r][c] * lj[c];
        }
        sum[i][j] += (((i === j ? 1 : 0) - explained) * values[i] * values[j]) / energy;
      }
    }
    used++;
  }
  if (used < 50) return neutral;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) sum[i][j] = sum[i][j] / used + PULL * ((i === j ? 1 : 0) - 1 / n);
  }
  const { vector } = symmetricEigen(sum)[0];
  const mean = vector.reduce((s, v) => s + v, 0) / n;
  const corrections = vector.map((v) => v / mean);
  const plausible = corrections.every((f) => f > 1 / MAX_CORRECTION && f < MAX_CORRECTION);
  return plausible ? corrections : neutral;
}

function invert3(m: number[][]): number[][] | null {
  const cofactor = (r: number, c: number) => {
    const [r1, r2] = [(r + 1) % 3, (r + 2) % 3];
    const [c1, c2] = [(c + 1) % 3, (c + 2) % 3];
    return m[r1][c1] * m[r2][c2] - m[r1][c2] * m[r2][c1];
  };
  const det = m[0][0] * cofactor(0, 0) + m[0][1] * cofactor(0, 1) + m[0][2] * cofactor(0, 2);
  const scale = (m[0][0] + m[1][1] + m[2][2]) / 3;
  if (!(det > 1e-3 * scale ** 3)) return null;
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => cofactor(c, r) / det));
}
