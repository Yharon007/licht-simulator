import { describe, expect, it } from 'vitest';
import { applyShift, checkAlignment, findShifts } from '../src/core/align';
import { estimateCorrections } from '../src/core/exposure';
import { checkLights, clockFromLight, findHighlight, lightFromHighlight } from '../src/core/lights';
import { brightestImage, suggestMask } from '../src/core/mask';
import { solve } from '../src/core/photometric';
import { DEMO_LIGHTS, meanAngleError, renderSphere } from '../src/core/synthetic';
import type { Vec3 } from '../src/core/types';
import { lightFromClock } from '../src/core/vec';
import { renderTable } from './scene';

const W = 480;
const H = 640;
const GAINS = [1, 0.7, 1.3, 0.85, 1.15, 0.6, 1, 1.25];
const SHIFTS = [[0, 0], [3, -2], [-5, 1], [0, 4], [7, 6], [-2, -3], [1, 0], [-9, 5]].map(([x, y]) => ({ x, y }));
const angle = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;

describe('Helligkeit angleichen', () => {
  it('findet unterschiedliche Lampenstärken: unter 5 Grad', () => {
    const scene = renderSphere({ size: 160, lights: DEMO_LIGHTS });
    scene.photos = DEMO_LIGHTS.map((light, i) => renderSphere({ size: 160, lights: [light], intensity: GAINS[i] }).photos[0]);
    const corrections = estimateCorrections(scene);
    const products = corrections.map((f, i) => f * GAINS[i]);
    expect(Math.max(...products) / Math.min(...products)).toBeLessThan(1.03);
    expect(meanAngleError(solve(scene).normals, scene.trueNormals, scene.mask)).toBeLessThan(5);
  });
});

describe('Ausrichten', () => {
  const images = DEMO_LIGHTS.map((light, i) => renderTable({ width: W, height: H, light, shift: SHIFTS[i] }).rgba);

  it('findet Verschiebungen trotz wechselndem Licht auf 1 Pixel genau', () => {
    const { shifts } = findShifts(images, W, H);
    shifts.forEach((s, i) => {
      expect(Math.abs(s.x - SHIFTS[i].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(s.y - SHIFTS[i].y)).toBeLessThanOrEqual(1);
    });
  });

  it('warnt bei bewegten und unscharfen Fotos, sonst nicht', () => {
    const still = DEMO_LIGHTS.map((light) => renderTable({ width: W, height: H, light }).rgba);
    expect(checkAlignment(findShifts(still, W, H), W, H)).toEqual([]);
    const blurred = [...still];
    blurred[3] = Uint8ClampedArray.from(still[3], (_, i) => {
      let sum = 0;
      for (let d = -5; d <= 5; d++) sum += still[3][Math.min(still[3].length - 1, Math.max(0, i + d * 4))];
      return sum / 11;
    });
    expect(checkAlignment(findShifts(blurred, W, H), W, H).join()).toMatch(/unscharf: Foto 4\./);
    expect(checkAlignment(findShifts(images, W, H), W, H).join()).toMatch(/bewegt/);
  });
});

describe('Lichtrichtung', () => {
  it('Glanzkugel liefert die Richtung auf 2 Grad genau', () => {
    for (const light of DEMO_LIGHTS) {
      const { rgba, ball } = renderTable({ width: W, height: H, light });
      const spot = findHighlight(rgba, null, W, H, ball)!;
      expect(angle(lightFromHighlight(ball, spot), light)).toBeLessThan(2);
    }
  });

  it('Uhrzeit und Höhe lassen sich zurückrechnen', () => {
    const { hour, elevation } = clockFromLight(lightFromClock(4.5, 35));
    expect(hour).toBeCloseTo(4.5);
    expect(elevation).toBeCloseTo(35);
  });

  it('warnt nur bei schlechten Lichtrichtungen', () => {
    expect(checkLights(DEMO_LIGHTS)).toEqual([]);
    expect(checkLights([1, 2, 3, 4, 5, 6].map((i) => lightFromClock(i * 0.3, 45))).length).toBeGreaterThan(0);
    expect(checkLights([0, 2, 4, 6, 8, 10].map((h) => lightFromClock(h, 5))).join()).toMatch(/flach/);
    expect(checkLights([...DEMO_LIGHTS, DEMO_LIGHTS[2]]).join()).toMatch(/3 und 9/);
  });
});

describe('Ganzer Ablauf mit künstlichen Fotos', () => {
  it('verschoben, ungleich hell, mit Umgebungslicht: unter 5 Grad', () => {
    const truth = renderTable({ width: W, height: H, light: DEMO_LIGHTS[0] });
    const raw = DEMO_LIGHTS.map((light, i) =>
      renderTable({ width: W, height: H, light, shift: SHIFTS[i], gain: 0.9 + 0.1 * (GAINS[i] - 1), ambient: 0.08 }).rgba);
    const ambient = renderTable({ width: W, height: H, light: null, ambient: 0.08, gain: 0.9 }).rgba;
    const { shifts } = findShifts(raw, W, H);
    const images = raw.map((rgba, i) => applyShift(rgba, W, H, shifts[i]));

    const mask = suggestMask(brightestImage(images), W, H, truth.ball);
    let both = 0, either = 0;
    mask.forEach((m, i) => { both += m & truth.mask[i]; either += m | truth.mask[i]; });
    expect(both / either).toBeGreaterThan(0.95);

    const photos = images.map((rgba) => ({
      rgba,
      light: lightFromHighlight(truth.ball, findHighlight(rgba, ambient, W, H, truth.ball)!),
    }));
    const { normals } = solve({ width: W, height: H, photos, mask: truth.mask, ambient });
    const error = meanAngleError(normals, truth.normals, truth.mask);
    console.log(`Ganzer Ablauf: ${error.toFixed(2)}°, Maske ${((both / either) * 100).toFixed(1)} %`);
    expect(error).toBeLessThan(5);
  });
});
