import type { Photo } from '../core/types';
import { lightOf } from '../project/project';
import type { Project } from '../project/project';
import { saveProject } from '../project/storage';
import { runJob } from '../worker/client';
import { errorText, finder } from './dom';
import type { Cleanup } from './dom';

export function showSolveScreen(root: HTMLElement, project: Project, onDone: () => void): Cleanup {
  root.innerHTML = `
    <main class="page">
      <h1>Flächen werden berechnet</h1>
      <progress max="1" value="0" aria-label="Fortschritt"></progress>
      <p class="status" role="status">Fotos werden verglichen …</p>
    </main>`;
  const find = finder(root);
  const status = find('.status');
  const job = new AbortController();

  const run = async () => {
    const photos = project.photos.map((photo): Photo => {
      const light = lightOf(project, photo);
      if (!light) throw new Error('Bei einem Foto fehlt die Lichtrichtung.');
      return { rgba: photo.rgba, light };
    });
    if (!project.mask) throw new Error('Die Maske fehlt.');
    const { width, height, mask, ambient } = project;
    const input = { width, height, mask, ambient, photos };
    project.figure = await runJob('solve', input, job.signal, (fraction) => {
      find<HTMLProgressElement>('progress').value = fraction;
      status.textContent = `${Math.round(fraction * 100)} %`;
    });
    status.textContent = 'Wird gespeichert …';
    // Ein volles Handy soll das fertige Ergebnis nicht verhindern
    await saveProject(project).catch((error) => alert(`Speichern hat nicht geklappt: ${errorText(error)}`));
    if (!job.signal.aborted) onDone();
  };
  run().catch((error) => {
    if (!job.signal.aborted) status.textContent = `Das hat nicht geklappt: ${errorText(error)}`;
  });
  return () => job.abort();
}
