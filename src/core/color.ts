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
