import type { Ball } from './types';

/** Hellster Wert jedes Pixels über alle Fotos: ein Bild fast ohne Schatten */
export function brightestImage(images: Uint8ClampedArray[]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(images[0]);
  for (const image of images) {
    for (let i = 0; i < out.length; i++) if (image[i] > out[i]) out[i] = image[i];
  }
  return out;
}

/**
 * Vorschlag für die Maske: Was sich farblich vom Bildrand abhebt, gehört zur
 * Figur. Der Hintergrund darf dabei gleichmäßig heller oder dunkler werden.
 */
export function suggestMask(
  image: Uint8ClampedArray,
  width: number,
  height: number,
  ball: Ball | null,
): Uint8Array {
  const difference = differenceToBackground(image, width, height);
  if (ball) {
    const reach = ball.r * 1.2;
    for (let y = Math.max(0, Math.floor(ball.y - reach)); y < Math.min(height, ball.y + reach); y++) {
      for (let x = Math.max(0, Math.floor(ball.x - reach)); x < Math.min(width, ball.x + reach); x++) {
        if (Math.hypot(x - ball.x, y - ball.y) < reach) difference[y * width + x] = 0;
      }
    }
  }
  const smooth = blur(difference, width, height);
  const threshold = Math.max(12, otsu(smooth) * 0.35);
  const raw = Uint8Array.from(smooth, (v) => (v > threshold ? 1 : 0));
  return fillHoles(mainParts(raw, width, height), width, height);
}

function differenceToBackground(image: Uint8ClampedArray, width: number, height: number): Float32Array {
  const border = Math.max(2, Math.round(Math.min(width, height) * 0.04));
  const samples: number[] = [];
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (x < border || y < border || x >= width - border || y >= height - border) samples.push(y * width + x);
    }
  }
  const out = new Float32Array(width * height);
  for (let channel = 0; channel < 3; channel++) {
    // Ebene a + b·x + c·y durch den Rand legen; Ausreißer danach weglassen
    let points = samples;
    let plane = [0, 0, 0];
    for (let round = 0; round < 4; round++) {
      plane = fitPlane(points, image, channel, width, height);
      const errors = points.map((p) => Math.abs(image[p * 4 + channel] - planeAt(plane, p, width, height)));
      const limit = Math.max(6, 2.5 * [...errors].sort((a, b) => a - b)[errors.length >> 1]);
      points = points.filter((_, i) => errors[i] <= limit);
    }
    for (let p = 0; p < out.length; p++) {
      out[p] += (image[p * 4 + channel] - planeAt(plane, p, width, height)) ** 2;
    }
  }
  return out.map(Math.sqrt);
}

function planeAt([a, b, c]: number[], p: number, width: number, height: number): number {
  const x = p % width;
  return a + b * (x / width - 0.5) + c * ((p - x) / width / height - 0.5);
}

function fitPlane(points: number[], image: Uint8ClampedArray, channel: number, width: number, height: number): number[] {
  const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (const p of points) {
    const x = p % width;
    const row = [1, x / width - 0.5, (p - x) / width / height - 0.5];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) m[r][c] += row[r] * row[c];
      m[r][3] += row[r] * image[p * 4 + channel];
    }
  }
  for (let r = 0; r < 3; r++) m[r][r] += 1e-6;
  for (let k = 0; k < 3; k++) {
    for (let r = 0; r < 3; r++) {
      if (r === k) continue;
      const factor = m[r][k] / m[k][k];
      for (let c = k; c < 4; c++) m[r][c] -= factor * m[k][c];
    }
  }
  return m.map((row, r) => row[3] / row[r]);
}

function blur(data: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(data.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += data[(y + dy) * width + x + dx];
      out[y * width + x] = sum / 9;
    }
  }
  return out;
}

/** Schwelle, die „Hintergrund“ und „Figur“ am klarsten trennt (Otsu) */
function otsu(data: Float32Array): number {
  const histogram = new Float64Array(256);
  for (const v of data) histogram[Math.min(255, Math.floor(v))]++;
  let sum = 0;
  histogram.forEach((n, i) => (sum += n * i));
  let below = 0, sumBelow = 0, best = 0, threshold = 0;
  for (let t = 0; t < 256; t++) {
    below += histogram[t];
    sumBelow += t * histogram[t];
    const above = data.length - below;
    if (!below || !above) continue;
    const gap = sumBelow / below - (sum - sumBelow) / above;
    if (below * above * gap * gap > best) {
      best = below * above * gap * gap;
      threshold = t + 1;
    }
  }
  return threshold;
}

/** Behält die großen Stücke, wirft Krümel weg; die Bildmitte zählt mehr als der Rand */
function mainParts(raw: Uint8Array, width: number, height: number): Uint8Array {
  const label = new Int32Array(raw.length);
  const stack = new Int32Array(raw.length);
  const scores = [0];
  let next = 0;
  for (let start = 0; start < raw.length; start++) {
    if (!raw[start] || label[start]) continue;
    label[start] = ++next;
    let size = 1, score = 0;
    stack[0] = start;
    while (size) {
      const p = stack[--size];
      const x = p % width;
      const y = (p - x) / width;
      score += Math.max(0.05, 1 - 2 * Math.hypot(x / width - 0.5, y / height - 0.5));
      if (x > 0 && raw[p - 1] && !label[p - 1]) { label[p - 1] = next; stack[size++] = p - 1; }
      if (x < width - 1 && raw[p + 1] && !label[p + 1]) { label[p + 1] = next; stack[size++] = p + 1; }
      if (y > 0 && raw[p - width] && !label[p - width]) { label[p - width] = next; stack[size++] = p - width; }
      if (y < height - 1 && raw[p + width] && !label[p + width]) { label[p + width] = next; stack[size++] = p + width; }
    }
    scores.push(score);
  }
  const limit = scores.reduce((a, b) => Math.max(a, b)) * 0.05;
  return Uint8Array.from(label, (l) => (l && scores[l] >= limit ? 1 : 0));
}

/** Füllt kleine Löcher. Große (z. B. zwischen Arm und Körper) bleiben offen. */
function fillHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const limit = width * height * 0.002;
  const seen = new Uint8Array(mask.length);
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] || seen[start]) continue;
    const region = [start];
    let open = false;
    seen[start] = 1;
    for (let i = 0; i < region.length; i++) {
      const p = region[i];
      const x = p % width;
      const y = (p - x) / width;
      if (!x || !y || x === width - 1 || y === height - 1) open = true;
      for (const q of [x ? p - 1 : p, x < width - 1 ? p + 1 : p, y ? p - width : p, y < height - 1 ? p + width : p]) {
        if (!mask[q] && !seen[q]) { seen[q] = 1; region.push(q); }
      }
    }
    if (!open && region.length < limit) for (const p of region) mask[p] = 1;
  }
  return mask;
}
