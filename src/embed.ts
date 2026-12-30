/** Baustein für andere Apps: wird mit `npm run build:embed` zu dist-embed/licht.js */
import { brightestImage } from './core/mask';
import { findRegions } from './core/regions';
import { loadImage, toCanvas } from './project/images';
import { createProject } from './project/project';
import type { Project } from './project/project';
import { createPracticeProject } from './project/practice';
import { turnStorageOff } from './project/storage';
import type { Cleanup } from './ui/dom';
import { showLightsScreen } from './ui/lights-screen';
import { showMaskScreen } from './ui/mask-screen';
import { showPhotosScreen } from './ui/photos-screen';
import { showSolveScreen } from './ui/solve-screen';
import type { Figure } from './worker/messages';

export { linearToSrgb, srgbToLinear } from './core/color';
export { findRegions } from './core/regions';
export { paintLevels } from './view/levels';
export { MAX_COLORS, MAX_SPOTS, Relighter } from './view/relighter';

turnStorageOff();

export interface LitFigure {
  figure: Figure;
  regions: Uint8Array;
}

const REGION_STEP = 25;

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Bild konnte nicht gespeichert werden.'))), type, quality),
  );

/** Zwei Bilder statt Zahlenfelder: Farbe mit Umriss, dazu Neigung (Rot, Grün) und Farbfläche (Blau) */
export async function pack({ figure, regions }: LitFigure): Promise<{ color: Blob; surface: Blob }> {
  const { width, height, normals, albedoImage } = figure;
  const surface = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    surface[i * 4] = Math.round((normals[i * 3] * 0.5 + 0.5) * 255);
    surface[i * 4 + 1] = Math.round((normals[i * 3 + 1] * 0.5 + 0.5) * 255);
    surface[i * 4 + 2] = regions[i] * REGION_STEP;
    surface[i * 4 + 3] = 255;
  }
  return {
    color: await toBlob(toCanvas(new Uint8ClampedArray(albedoImage), width, height), 'image/webp', 0.93),
    surface: await toBlob(toCanvas(surface, width, height), 'image/png'),
  };
}

export async function unpack(color: Blob, surface: Blob): Promise<LitFigure> {
  const [front, back] = await Promise.all([loadImage(color), loadImage(surface)]);
  const { width, height } = front;
  if (back.width !== width || back.height !== height) throw new Error('Die beiden Bilder der Figur passen nicht zusammen.');
  const normals = new Float32Array(width * height * 3);
  const regions = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    if (!front.rgba[i * 4 + 3]) continue;
    const x = (back.rgba[i * 4] / 255) * 2 - 1;
    const y = (back.rgba[i * 4 + 1] / 255) * 2 - 1;
    normals.set([x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))], i * 3);
    regions[i] = Math.round(back.rgba[i * 4 + 2] / REGION_STEP);
  }
  return { figure: { width, height, normals, albedoImage: new Uint8Array(front.rgba) }, regions };
}

export interface StudioResult extends LitFigure {
  name: string;
  original: Uint8ClampedArray;
}

/** Der Weg von den Fotos zur fertigen Figur. `practice` lädt die Übungsfotos. */
export function openStudio(root: HTMLElement, options: { practice?: boolean; onDone: (result: StudioResult) => void }): { back: () => boolean; close: Cleanup } {
  let project: Project = createProject();
  let step = 0;
  let cleanup: Cleanup = () => {};
  const steps = [
    () => showPhotosScreen(root, project, () => go(1)),
    () => showLightsScreen(root, project, () => go(2)),
    () => showMaskScreen(root, project, () => go(3)),
    () => showSolveScreen(root, project, finish),
  ];
  const go = (next: number) => {
    cleanup();
    step = next;
    cleanup = steps[step]();
  };
  const finish = () => {
    const { figure, name, photos } = project;
    if (!figure) return;
    options.onDone({ figure, name, regions: findRegions(figure), original: brightestImage(photos.map((photo) => photo.rgba)) });
  };
  if (options.practice) {
    createPracticeProject().then((loaded) => {
      project = loaded;
      go(0);
    }, () => go(0));
  } else go(0);
  return {
    /** Einen Schritt zurück; false, wenn es keinen gibt */
    back() {
      if (step === 0) return false;
      go(step === 3 ? 2 : step - 1);
      return true;
    },
    close: () => cleanup(),
  };
}
