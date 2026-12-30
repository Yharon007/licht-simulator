export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** Tabelle: sRGB-Byte (0–255) -> lineares Licht (0–1) */
export const SRGB_BYTE_TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) =>
  srgbToLinear(i / 255),
);

/** Lineares Licht der Lampe allein: Foto minus Umgebungslicht */
export function lampLight(
  rgba: Uint8ClampedArray,
  ambient: Uint8ClampedArray | null | undefined,
  index: number,
): number {
  const total = SRGB_BYTE_TO_LINEAR[rgba[index]];
  return ambient ? Math.max(0, total - SRGB_BYTE_TO_LINEAR[ambient[index]]) : total;
}

/** Helligkeit eines Pixels in linearem Licht, ohne Umgebungslicht */
export function lampLuminance(
  rgba: Uint8ClampedArray,
  ambient: Uint8ClampedArray | null | undefined,
  index: number,
): number {
  return (
    0.2126 * lampLight(rgba, ambient, index) +
    0.7152 * lampLight(rgba, ambient, index + 1) +
    0.0722 * lampLight(rgba, ambient, index + 2)
  );
}
