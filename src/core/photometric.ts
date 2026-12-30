import { lampLight, lampLuminance, linearToSrgb } from './color';
import { estimateCorrections, OVEREXPOSED, SHADOW_RATIO } from './exposure';
import type { SolveInput, SolveResult } from './types';

/** Darunter liegen die brauchbaren Lichtrichtungen fast in einer Ebene */
const MIN_CONDITION = 1e-3;
/** Gewicht der Annahme „Fläche zeigt zur Kamera“, wenn zu wenig Licht ankam */
const PRIOR = 0.05;

/**
 * Photometric Stereo: Helligkeit = Grundfarbe * (Normale · Lichtrichtung).
 * Pro Pixel wird diese Gleichung über alle brauchbaren Fotos per
 * Least Squares gelöst.
 */
export function solve(
  input: SolveInput,
  onProgress: (fraction: number) => void = () => {},
): SolveResult {
  const { width, height, photos, mask, ambient } = input;
  if (photos.length < 3) throw new Error('Es braucht mindestens 3 Fotos.');

  const normals = new Float32Array(width * height * 3);
  const albedo = new Float32Array(width * height * 3);
  const count = photos.length;
  const corrections = estimateCorrections(input);
  const brightness = new Float64Array(count);
  const exposed = new Uint8Array(count);
  const use = new Uint8Array(count);
  const scaled = new Float64Array(3);

  /**
   * Löst (Σ L·Lᵀ) · x = Σ L·Helligkeit; false, wenn nicht eindeutig lösbar.
   * `prior` zieht die Lösung leicht zu „Fläche zeigt zur Kamera“, `frontal`
   * ist deren angenommene Helligkeit.
   */
  const leastSquares = (prior = 0, frontal = 0): boolean => {
    let xx = prior, xy = 0, xz = 0, yy = prior, yz = 0, zz = prior;
    let bx = 0, by = 0, bz = prior * frontal;
    for (let i = 0; i < count; i++) {
      if (!use[i]) continue;
      const [x, y, z] = photos[i].light;
      const b = brightness[i];
      xx += x * x; xy += x * y; xz += x * z;
      yy += y * y; yz += y * z; zz += z * z;
      bx += x * b; by += y * b; bz += z * b;
    }
    const c00 = yy * zz - yz * yz;
    const c01 = xz * yz - xy * zz;
    const c02 = xy * yz - xz * yy;
    const det = xx * c00 + xy * c01 + xz * c02;
    const scale = (xx + yy + zz) / 3;
    if (!(det > MIN_CONDITION * scale ** 3)) return false;
    const c11 = xx * zz - xz * xz;
    const c12 = xy * xz - xx * yz;
    const c22 = xx * yy - xy * xy;
    scaled[0] = (c00 * bx + c01 * by + c02 * bz) / det;
    scaled[1] = (c01 * bx + c11 * by + c12 * bz) / det;
    scaled[2] = (c02 * bx + c12 * by + c22 * bz) / det;
    return true;
  };

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const p = row * width + col;
      if (!mask[p]) continue;

      let brightest = 0;
      for (let i = 0; i < count; i++) {
        const { rgba } = photos[i];
        const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2];
        brightness[i] = corrections[i] * lampLuminance(rgba, ambient, p * 4);
        exposed[i] = r < OVEREXPOSED && g < OVEREXPOSED && b < OVEREXPOSED ? 1 : 0;
        brightest = Math.max(brightest, brightness[i]);
      }

      // Schatten und überbelichtete Stellen zählen nicht mit
      for (let i = 0; i < count; i++) {
        use[i] = exposed[i] && brightness[i] > SHADOW_RATIO * brightest ? 1 : 0;
      }
      let solved = leastSquares();
      if (!solved) {
        // Tiefe Falten sehen oft nur ein oder zwei Lampen. Das reicht nicht für
        // eine eindeutige Lösung, also mit der Annahme „zeigt zur Kamera“ ergänzen.
        if (!use.includes(1)) use.fill(1);
        solved = leastSquares(PRIOR, brightest);
      }

      // Sichtbare Flächen können nicht von der Kamera wegzeigen.
      let nx = scaled[0], ny = scaled[1], nz = Math.max(0, scaled[2]);
      const length = Math.hypot(nx, ny, nz);
      if (solved && length > 1e-9) {
        nx /= length; ny /= length; nz /= length;
      } else {
        nx = 0; ny = 0; nz = 1;
      }
      normals[p * 3] = nx;
      normals[p * 3 + 1] = ny;
      normals[p * 3 + 2] = nz;

      let weight = 0, red = 0, green = 0, blue = 0;
      for (let i = 0; i < count; i++) {
        if (!use[i]) continue;
        const { rgba, light } = photos[i];
        const shade = nx * light[0] + ny * light[1] + nz * light[2];
        if (shade <= 0) continue;
        weight += shade * shade;
        red += shade * corrections[i] * lampLight(rgba, ambient, p * 4);
        green += shade * corrections[i] * lampLight(rgba, ambient, p * 4 + 1);
        blue += shade * corrections[i] * lampLight(rgba, ambient, p * 4 + 2);
      }
      if (weight > 0) {
        albedo[p * 3] = red / weight;
        albedo[p * 3 + 1] = green / weight;
        albedo[p * 3 + 2] = blue / weight;
      }
    }
    if (row % 16 === 15 || row === height - 1) onProgress((row + 1) / height);
  }

  return { width, height, normals, albedo };
}

/**
 * Grundfarbe als sRGB-Bild (Deckkraft = Maske). Die wahre Lampenstärke ist
 * unbekannt, deshalb wird die hellste Farbe der Figur auf fast Weiß gesetzt.
 */
export function albedoToImage(result: SolveResult, mask: Uint8Array): Uint8Array {
  const { albedo } = result;
  const histogram = new Uint32Array(1024);
  let total = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const peak = Math.max(albedo[p * 3], albedo[p * 3 + 1], albedo[p * 3 + 2]);
    histogram[Math.min(1023, Math.floor(peak * 256))]++;
    total++;
  }
  // 99 % statt Maximum, damit einzelne Ausreißer nicht alles abdunkeln
  let bin = 0;
  for (let seen = histogram[0]; bin < 1023 && seen < total * 0.99; seen += histogram[bin]) bin++;
  const gain = 0.9 / ((bin + 1) / 256);

  const image = new Uint8Array(mask.length * 4);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    for (let c = 0; c < 3; c++) {
      image[p * 4 + c] = Math.round(linearToSrgb(Math.min(1, albedo[p * 3 + c] * gain)) * 255);
    }
    image[p * 4 + 3] = 255;
  }
  return image;
}
