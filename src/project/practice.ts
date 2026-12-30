import { loadImage } from './images';
import { createProject, photosChanged } from './project';
import type { Project } from './project';

const LAMP_PHOTOS = 8;

/** Fertige Übungsfotos (siehe scripts/uebungsfigur.py), das letzte ist ohne Lampe */
export async function createPracticeProject(): Promise<Project> {
  const images = await Promise.all(
    Array.from({ length: LAMP_PHOTOS + 1 }, async (_, i) => {
      const response = await fetch(`./uebung/foto-${i + 1}.jpg`);
      if (!response.ok) throw new Error('Die Übungsfotos fehlen.');
      return loadImage(await response.blob());
    }),
  );
  const project = createProject();
  project.name = 'Übungsfigur';
  project.width = images[0].width;
  project.height = images[0].height;
  project.photos = images.slice(0, LAMP_PHOTOS).map(({ rgba }) => ({ rgba, highlight: null, hour: 0, elevation: 45 }));
  project.ambient = images[LAMP_PHOTOS].rgba;
  photosChanged(project);
  return project;
}
