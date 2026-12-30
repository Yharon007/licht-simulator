import { linearToSrgb, srgbToLinear } from '../core/color';

/** Schwaches Grundlicht, damit Schatten nicht pechschwarz sind (auch im Shader) */
export const AMBIENT = 0.05;

const NAMES: Record<number, string[]> = {
  3: ['Schatten', 'Base', 'Highlight'],
  4: ['Schatten', 'Base', 'Layer', 'Highlight'],
  5: ['Tiefen', 'Schatten', 'Base', 'Layer', 'Highlight'],
  6: ['Tiefen', 'Schatten', 'Base', 'Layer', 'Highlight', 'Kanten'],
};

export interface PaintLevel {
  name: string;
  /** Lichtmenge dieser Stufe, linear 0–1 */
  light: number;
  /** Grauton der Stufe als sRGB-Byte, für Legende und Grau-Ansicht */
  gray: number;
}

/**
 * Mal-Stufen, gleichmäßig verteilt nach Helligkeitsempfinden des Auges.
 * Stufe k umfasst den Bereich k/n bis (k+1)/n zwischen Grundlicht und Weiß.
 */
export function paintLevels(count: number): PaintLevel[] {
  const dark = linearToSrgb(AMBIENT);
  return NAMES[count].map((name, k) => {
    const tone = dark + (1 - dark) * (k / (count - 1));
    return { name, light: srgbToLinear(tone), gray: Math.round(tone * 255) };
  });
}

/** Wie hell das Auge eine Lichtmenge sieht: 0 = Grundlicht, 1 = volles Licht */
export function toneOf(light: number): number {
  const dark = linearToSrgb(AMBIENT);
  return (linearToSrgb(Math.min(1, light)) - dark) / (1 - dark);
}

/** Welche Stufe eine Lichtmenge bekommt; muss zur Rechnung im Shader passen */
export function levelIndex(light: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.floor(toneOf(light) * count)));
}
