import { describe, expect, it } from 'vitest';
import { solve } from '../src/core/photometric';
import { DEMO_LIGHTS, demoAlbedo, meanAngleError, renderSphere } from '../src/core/synthetic';
import type { SphereOptions } from '../src/core/synthetic';
import { lightFromClock } from '../src/core/vec';

function errorFor(options: Partial<SphereOptions> = {}): number {
  const scene = renderSphere({ size: 160, lights: DEMO_LIGHTS, ...options });
  const error = meanAngleError(solve(scene).normals, scene.trueNormals, scene.mask);
  console.log(`Winkelfehler ${JSON.stringify(Object.keys(options))}: ${error.toFixed(2)}°`);
  return error;
}

describe('Photometric Stereo an der künstlichen Kugel', () => {
  it('graue Kugel ohne Rauschen: unter 5 Grad', () => {
    expect(errorFor()).toBeLessThan(5);
  });

  it('bemalte Demo-Kugel ohne Rauschen: unter 5 Grad', () => {
    expect(errorFor({ albedoAt: demoAlbedo })).toBeLessThan(5);
  });

  it('nur 6 Fotos: unter 5 Grad', () => {
    const lights = [0, 2, 4, 6, 8, 10].map((hour) => lightFromClock(hour, 45));
    expect(errorFor({ lights })).toBeLessThan(5);
  });

  it('überbelichtete Stellen werden ignoriert: unter 5 Grad', () => {
    expect(errorFor({ intensity: 2.6 })).toBeLessThan(5);
  });

  it('sehr dunkle Farbe: unter 5 Grad', () => {
    expect(errorFor({ albedoAt: () => [0.03, 0.03, 0.03] })).toBeLessThan(5);
  });

  it('mit leichtem Bildrauschen: unter 5 Grad', () => {
    expect(errorFor({ noise: 3 })).toBeLessThan(5);
  });

  it('findet die Grundfarbe wieder', () => {
    const scene = renderSphere({ size: 160, lights: DEMO_LIGHTS, albedoAt: demoAlbedo });
    const { albedo } = solve(scene);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < albedo.length; i++) {
      if (!scene.mask[Math.floor(i / 3)]) continue;
      sum += Math.abs(albedo[i] - scene.trueAlbedo[i]);
      count++;
    }
    expect(sum / count).toBeLessThan(0.02);
  });

  it('tiefe Falte, die nur von einer Lampe Licht bekommt: Lösung bleibt nah an der Kamera', () => {
    const lights = DEMO_LIGHTS;
    const photos = lights.map((light, i) => {
      const value = i === 0 ? 180 : 0;
      return { light, rgba: new Uint8ClampedArray([value, value, value, 255]) };
    });
    const { normals } = solve({ width: 1, height: 1, photos, mask: new Uint8Array([1]) });
    expect(Math.hypot(...normals)).toBeCloseTo(1, 3);
    // Zur Lampe geneigt, aber nicht von der Kamera weg
    expect(normals[2]).toBeGreaterThan(0.5);
    expect(normals[1]).toBeGreaterThan(0);
  });

  it('meldet Fortschritt bis 100 %', () => {
    const scene = renderSphere({ size: 64, lights: DEMO_LIGHTS });
    const steps: number[] = [];
    solve(scene, (fraction) => steps.push(fraction));
    expect(steps.at(-1)).toBe(1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('lehnt weniger als 3 Fotos ab', () => {
    const scene = renderSphere({ size: 16, lights: DEMO_LIGHTS.slice(0, 2) });
    expect(() => solve(scene)).toThrow();
  });
});
