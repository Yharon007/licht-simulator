/**
 * Koordinaten überall gleich: x nach rechts, y nach OBEN, z zum Betrachter.
 * Bilddaten liegen zeilenweise vor, Zeile 0 ist oben.
 */
export type Vec3 = readonly [number, number, number];

export interface Photo {
  /** sRGB-Pixel, 4 Bytes pro Pixel */
  rgba: Uint8ClampedArray;
  /** Einheitsvektor von der Figur ZUR Lampe */
  light: Vec3;
}

export interface SolveInput {
  width: number;
  height: number;
  photos: Photo[];
  /** Foto ohne Lampe (sRGB); wird von allen Fotos abgezogen */
  ambient?: Uint8ClampedArray | null;
  /** 1 = Figur, 0 = Hintergrund */
  mask: Uint8Array;
}

export interface SolveResult {
  width: number;
  height: number;
  /** Einheitsvektoren, 3 Werte pro Pixel (0,0,0 im Hintergrund) */
  normals: Float32Array;
  /** Grundfarbe ohne Licht, linear, 3 Werte pro Pixel */
  albedo: Float32Array;
}

/** Glanzkugel im Bild: Mittelpunkt und Radius in Pixeln (y nach unten) */
export interface Ball {
  x: number;
  y: number;
  r: number;
}
