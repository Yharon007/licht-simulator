import type { Vec3 } from './types';

export function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Lampenrichtung aus Uhrzeit (12 = oben, 3 = rechts) und Höhe in Grad (90 = von vorn) */
export function lightFromClock(hour: number, elevationDeg: number): Vec3 {
  const angle = (hour / 12) * 2 * Math.PI;
  const elevation = (elevationDeg * Math.PI) / 180;
  return [
    Math.sin(angle) * Math.cos(elevation),
    Math.cos(angle) * Math.cos(elevation),
    Math.sin(elevation),
  ];
}
