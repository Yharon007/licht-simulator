/** Graustufen-Bild in halber, viertel, ... Größe */
interface Layer {
  width: number;
  height: number;
  data: Float32Array;
}

export interface Shift {
  x: number;
  y: number;
}

export interface AlignResult {
  shifts: Shift[];
  /** Schärfe pro Bild; nur im Vergleich untereinander aussagekräftig */
  sharpness: number[];
}

/**
 * Findet kleine Verschiebungen zwischen den Fotos. Verglichen werden Kanten
 * statt Helligkeiten, weil sich das Licht ja von Foto zu Foto ändert. Gesucht
 * wird erst grob in kleinen Bildern, dann immer feiner.
 */
export function findShifts(
  images: Uint8ClampedArray[],
  width: number,
  height: number,
  onProgress: (fraction: number) => void = () => {},
): AlignResult {
  const sharpness: number[] = [];
  const pyramids = images.map((rgba, i) => {
    const layers = [toLogGray(rgba, width, height)];
    sharpness.push(measureSharpness(layers[0]));
    while (Math.max(layers.at(-1)!.width, layers.at(-1)!.height) > 200) {
      layers.push(half(layers.at(-1)!));
    }
    onProgress(((i + 1) / images.length) * 0.5);
    return layers.map(edges);
  });

  const levels = pyramids[0].length;
  const shifts = images.map((): Shift => ({ x: 0, y: 0 }));
  for (let level = levels - 1; level >= 0; level--) {
    if (level < levels - 1) for (const s of shifts) { s.x *= 2; s.y *= 2; }
    const layers = pyramids.map((p) => p[level]);
    const radii = level === levels - 1 ? [4, 2, 1] : [1, 1];
    for (const radius of radii) {
      const total = sumShifted(layers, shifts);
      for (let i = 0; i < layers.length; i++) {
        // Jedes Foto wird mit der Summe aller ANDEREN verglichen
        addShifted(total, layers[i], shifts[i], -1);
        shifts[i] = bestShift(total, layers[i], shifts[i], radius);
        addShifted(total, layers[i], shifts[i], 1);
      }
    }
    onProgress(0.5 + (0.5 * (levels - level)) / levels);
  }
  // Das erste Foto bleibt, wo es ist
  const origin = { ...shifts[0] };
  return { shifts: shifts.map((s) => ({ x: s.x - origin.x, y: s.y - origin.y })), sharpness };
}

/** Verschobene Kopie: Pixel (x, y) kommt aus (x + shift.x, y + shift.y) */
export function applyShift(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  shift: Shift,
): Uint8ClampedArray {
  if (!shift.x && !shift.y) return rgba;
  const source = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  const target = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(height - 1, Math.max(0, y + shift.y));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(width - 1, Math.max(0, x + shift.x));
      target[y * width + x] = source[sy * width + sx];
    }
  }
  return new Uint8ClampedArray(target.buffer);
}

export function checkAlignment(result: AlignResult, width: number, height: number): string[] {
  const warnings: string[] = [];
  const list = (indices: number[]) => indices.map((i) => i + 1).join(', ');
  const limit = Math.max(width, height) * 0.012;
  const moved = result.shifts.flatMap((s, i) => (Math.hypot(s.x, s.y) > limit ? [i] : []));
  if (moved.length) {
    warnings.push(
      `Handy oder Figur hat sich bewegt (Foto ${list(moved)}). Ich habe es ausgeglichen, neue Fotos wären aber genauer.`,
    );
  }
  const sorted = [...result.sharpness].sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length / 2)];
  const blurred = result.sharpness.flatMap((s, i) => (s < typical * 0.8 ? [i] : []));
  if (blurred.length) warnings.push(`Verwackelt oder unscharf: Foto ${list(blurred)}.`);
  return warnings;
}

function toLogGray(rgba: Uint8ClampedArray, width: number, height: number): Layer {
  const table = Float32Array.from({ length: 1024 }, (_, i) => Math.log(i / 4 + 12));
  const data = new Float32Array(width * height);
  for (let p = 0; p < data.length; p++) {
    data[p] = table[rgba[p * 4] + 2 * rgba[p * 4 + 1] + rgba[p * 4 + 2]];
  }
  return { width, height, data };
}

function half({ width, height, data }: Layer): Layer {
  const w = width >> 1;
  const h = height >> 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * width + 2 * x;
      out[y * w + x] = (data[i] + data[i + 1] + data[i + width] + data[i + width + 1]) / 4;
    }
  }
  return { width: w, height: h, data: out };
}

function edges({ width, height, data }: Layer): Layer {
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const strength = Math.hypot(data[i + 1] - data[i - 1], data[i + width] - data[i - width]);
      // Gedeckelt, damit einzelne harte Schattenkanten nicht alles bestimmen
      out[i] = strength / (strength + 0.15);
    }
  }
  return { width, height, data: out };
}

/**
 * Wie steil die Kanten sind: Helligkeitssprung über 2 Pixel im Verhältnis zu
 * 8 Pixeln. Waagerecht und senkrecht getrennt, weil Verwackeln meist nur in
 * eine Richtung verwischt.
 */
function measureSharpness({ width, height, data }: Layer): number {
  const steepness = (stride: number) => {
    let fine = 0;
    let coarse = 0;
    for (let y = 4; y < height - 4; y += 2) {
      for (let x = 4; x < width - 4; x += 2) {
        const i = y * width + x;
        const wide = data[i + 4 * stride] - data[i - 4 * stride];
        if (Math.abs(wide) < 0.15) continue;
        coarse += wide ** 2;
        fine += (data[i + stride] - data[i - stride]) ** 2;
      }
    }
    return coarse > 0 ? Math.sqrt(fine / coarse) : 0;
  };
  return Math.min(steepness(1), steepness(width));
}

function addShifted(total: Layer, layer: Layer, shift: Shift, sign: number): void {
  const { width, height, data } = layer;
  const x0 = Math.max(0, -shift.x);
  const x1 = Math.min(width, width - shift.x);
  for (let y = Math.max(0, -shift.y); y < Math.min(height, height - shift.y); y++) {
    const offset = shift.y * width + shift.x;
    for (let i = y * width + x0; i < y * width + x1; i++) total.data[i] += sign * data[i + offset];
  }
}

function sumShifted(layers: Layer[], shifts: Shift[]): Layer {
  const { width, height } = layers[0];
  const total = { width, height, data: new Float32Array(width * height) };
  layers.forEach((layer, i) => addShifted(total, layer, shifts[i], 1));
  return total;
}

function bestShift(reference: Layer, layer: Layer, start: Shift, radius: number): Shift {
  let best = start;
  // Kleiner Bonus für „nicht bewegen“, damit Rauschen nichts verschiebt
  let bestScore = similarity(reference, layer, start) + 0.0005;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (!dx && !dy) continue;
      const shift = { x: start.x + dx, y: start.y + dy };
      const score = similarity(reference, layer, shift);
      if (score > bestScore) {
        bestScore = score;
        best = shift;
      }
    }
  }
  return best;
}

/** Korrelation der Kanten, 1 = deckungsgleich */
function similarity(reference: Layer, layer: Layer, shift: Shift): number {
  const { width, height } = layer;
  const a = reference.data;
  const b = layer.data;
  // Rand auslassen, damit jede Verschiebung dieselbe Fläche vergleicht
  const margin = Math.ceil(Math.max(width, height) * 0.06);
  const step = width * height > 200_000 ? 2 : 1;
  const offset = shift.y * width + shift.x;
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = margin; y < height - margin; y += step) {
    if (y + shift.y < 0 || y + shift.y >= height) continue;
    for (let x = margin; x < width - margin; x += step) {
      if (x + shift.x < 0 || x + shift.x >= width) continue;
      const i = y * width + x;
      const va = a[i], vb = b[i + offset];
      n++; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
    }
  }
  const variance = (saa - (sa * sa) / n) * (sbb - (sb * sb) / n);
  return variance > 0 ? (sab - (sa * sb) / n) / Math.sqrt(variance) : 0;
}
