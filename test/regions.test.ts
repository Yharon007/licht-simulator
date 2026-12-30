import { expect, test } from 'vitest';
import { findRegions } from '../src/core/regions';

const COLORS = [[60, 90, 170], [200, 170, 90], [150, 40, 40]];

/** Drei Farbstreifen mit Helligkeitsverlauf und Rauschen, außen herum Hintergrund */
function stripes(width: number, height: number) {
  const albedoImage = new Uint8Array(width * height * 4);
  for (let y = 10; y < height - 10; y++) {
    for (let x = 10; x < width - 10; x++) {
      const i = (y * width + x) * 4;
      const shade = 0.85 + (0.3 * x) / width + 0.04 * Math.sin(x * 12.9 + y * 78.2);
      const color = COLORS[y < height * 0.5 ? 0 : y < height * 0.8 ? 1 : 2];
      albedoImage.set([...color.map((v) => v * shade), 255], i);
    }
  }
  return { width, height, albedoImage };
}

test('trennt Farben und nummeriert die größte Fläche zuerst', () => {
  const [width, height] = [300, 400];
  const regions = findRegions(stripes(width, height));
  const at = (x: number, y: number) => regions[y * width + x];
  expect(at(2, 2)).toBe(0);
  for (const x of [20, 150, 280]) {
    expect(at(x, 60)).toBe(1);
    expect(at(x, 260)).toBe(2);
    expect(at(x, 360)).toBe(3);
  }
});

test('eine grundierte Figur ist eine einzige Fläche', () => {
  const albedoImage = new Uint8Array(100 * 100 * 4).map((_, i) => (i % 4 === 3 ? 255 : 120 + (i % 7)));
  expect(new Set(findRegions({ width: 100, height: 100, albedoImage }))).toEqual(new Set([1]));
});
