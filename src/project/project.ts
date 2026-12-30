import { findHighlight, lightFromHighlight } from '../core/lights';
import type { Point } from '../core/lights';
import type { Ball, Vec3 } from '../core/types';
import { lightFromClock } from '../core/vec';
import type { Figure } from '../worker/messages';

export const MIN_PHOTOS = 6;
export const MAX_PHOTOS = 12;

export interface ProjectPhoto {
  rgba: Uint8ClampedArray;
  /** Glanzpunkt auf der Kugel, gefunden oder von Hand gesetzt */
  highlight: Point | null;
  /** Von Hand eingestellte Lampenrichtung */
  hour: number;
  elevation: number;
}

export interface Project {
  id: string;
  name: string;
  updatedAt: number;
  width: number;
  height: number;
  photos: ProjectPhoto[];
  ambient: Uint8ClampedArray | null;
  /** true, sobald die Fotos ausgerichtet sind */
  aligned: boolean;
  photoWarnings: string[];
  lightMode: 'ball' | 'manual';
  ball: Ball;
  /** false, solange der Kreis noch auf der Startposition liegt */
  ballPlaced: boolean;
  mask: Uint8Array | null;
  figure: Figure | null;
}

export function createProject(): Project {
  const now = new Date();
  return {
    id: crypto.randomUUID(),
    name: `Figur vom ${now.toLocaleDateString('de', { day: 'numeric', month: 'long' })}`,
    updatedAt: now.getTime(),
    width: 0,
    height: 0,
    photos: [],
    ambient: null,
    aligned: false,
    photoWarnings: [],
    lightMode: 'ball',
    ball: { x: 0, y: 0, r: 0 },
    ballPlaced: false,
    mask: null,
    figure: null,
  };
}

/** Nach dem Ändern der Fotos passen Maske und Ergebnis nicht mehr */
export function photosChanged(project: Project): void {
  project.aligned = false;
  project.photoWarnings = [];
  project.mask = null;
  project.figure = null;
  // Startwerte von Hand: Lampe gleichmäßig im Kreis
  project.photos.forEach((photo, i) => {
    photo.highlight = null;
    photo.hour = (i * 12) / project.photos.length;
    photo.elevation = 45;
  });
  const size = Math.min(project.width, project.height);
  project.ball = { x: project.width * 0.2, y: project.height * 0.8, r: size * 0.08 };
  project.ballPlaced = false;
}

export function detectHighlights(project: Project): void {
  const { ambient, width, height, ball } = project;
  for (const photo of project.photos) {
    photo.highlight = findHighlight(photo.rgba, ambient, width, height, ball);
  }
}

/** Lampenrichtung eines Fotos; null, solange kein Glanzpunkt bekannt ist */
export function lightOf(project: Project, photo: ProjectPhoto): Vec3 | null {
  if (project.lightMode === 'manual') return lightFromClock(photo.hour, photo.elevation);
  return photo.highlight && lightFromHighlight(project.ball, photo.highlight);
}
