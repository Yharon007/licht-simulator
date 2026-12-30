import { lampLuminance } from './color';
import { symmetricEigen } from './eigen';
import type { Ball, Vec3 } from './types';

export interface Point {
  x: number;
  y: number;
}

/** Sucht den Glanzpunkt der Lampe auf der Kugel: der hellste zusammenhängende Fleck */
export function findHighlight(
  rgba: Uint8ClampedArray,
  ambient: Uint8ClampedArray | null,
  width: number,
  height: number,
  ball: Ball,
): Point | null {
  const reach = ball.r * 0.97;
  const x0 = Math.max(1, Math.floor(ball.x - reach));
  const x1 = Math.min(width - 2, Math.ceil(ball.x + reach));
  const y0 = Math.max(1, Math.floor(ball.y - reach));
  const y1 = Math.min(height - 2, Math.ceil(ball.y + reach));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w < 3 || h < 3) return null;

  // Über 3x3 Pixel gemittelt, damit einzelne Rauschpixel nicht gewinnen
  const light = new Float32Array(w * h);
  let peak = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - ball.x, y - ball.y) > reach) continue;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += lampLuminance(rgba, ambient, ((y + dy) * width + x + dx) * 4);
        }
      }
      light[(y - y0) * w + x - x0] = sum / 9;
      peak = Math.max(peak, sum / 9);
    }
  }
  if (peak < 0.02) return null;

  // Von allen hellen Flecken den mit dem meisten Licht nehmen
  const seen = new Uint8Array(w * h);
  let best = { weight: 0, x: 0, y: 0 };
  for (let start = 0; start < light.length; start++) {
    if (seen[start] || light[start] < peak * 0.6) continue;
    const blob = { weight: 0, x: 0, y: 0 };
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      blob.weight += light[i];
      blob.x += light[i] * x;
      blob.y += light[i] * y;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[j] || light[j] < peak * 0.6) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    if (blob.weight > best.weight) best = blob;
  }
  return { x: x0 + best.x / best.weight, y: y0 + best.y / best.weight };
}

/**
 * Die Kugel spiegelt die Lampe zur Kamera. Am Glanzpunkt liegt die Normale
 * genau zwischen Kamera- und Lampenrichtung.
 */
export function lightFromHighlight(ball: Ball, highlight: Point): Vec3 {
  let x = (highlight.x - ball.x) / ball.r;
  let y = (ball.y - highlight.y) / ball.r;
  const distance = Math.hypot(x, y);
  // Weiter außen käme das Licht von hinter der Figur; auf „ganz flach“ begrenzen
  const limit = Math.SQRT1_2 * 0.99;
  if (distance > limit) {
    x *= limit / distance;
    y *= limit / distance;
  }
  const z = Math.sqrt(1 - x * x - y * y);
  return [2 * z * x, 2 * z * y, 2 * z * z - 1];
}

/** Umkehrung von lightFromClock, für die Anzeige */
export function clockFromLight([x, y, z]: Vec3): { hour: number; elevation: number } {
  const hour = ((Math.atan2(x, y) / (2 * Math.PI)) * 12 + 12) % 12;
  return { hour, elevation: (Math.asin(Math.min(1, Math.max(-1, z))) * 180) / Math.PI };
}

/** Warnt, wenn die Lampenpositionen für eine gute Berechnung zu ähnlich sind */
export function checkLights(lights: Vec3[]): string[] {
  const warnings: string[] = [];
  const pairs: string[] = [];
  for (let i = 0; i < lights.length; i++) {
    for (let j = i + 1; j < lights.length; j++) {
      const dot = lights[i].reduce((sum, v, k) => sum + v * lights[j][k], 0);
      if (dot > Math.cos((8 * Math.PI) / 180)) pairs.push(`${i + 1} und ${j + 1}`);
    }
  }
  if (pairs.length) {
    const more = pairs.length > 3 ? ' und weitere' : '';
    warnings.push(`Fast gleiche Lichtrichtung bei Foto ${pairs.slice(0, 3).join(', ')}${more}.`);
  }

  // Kleinster Eigenwert: wie gut die Lampen auch die „schwächste“ Richtung abdecken
  const spread = [0, 1, 2].map((r) =>
    [0, 1, 2].map((c) => lights.reduce((sum, l) => sum + l[r] * l[c], 0) / lights.length),
  );
  const [weakest] = symmetricEigen(spread);
  if (Math.sqrt(Math.max(0, weakest.value)) < 0.2) {
    warnings.push(
      Math.abs(weakest.vector[2]) > 0.8
        ? 'Alle Lampen stehen sehr flach. Nimm auch Fotos auf, bei denen das Licht mehr von vorn kommt.'
        : 'Die Lichtrichtungen sind sich insgesamt zu ähnlich. Verteile die Lampe weiter rund um die Figur.',
    );
  }
  return warnings;
}
