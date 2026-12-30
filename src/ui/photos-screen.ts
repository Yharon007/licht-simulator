import { loadImage, toThumbnail } from '../project/images';
import type { LoadedImage } from '../project/images';
import { MAX_PHOTOS, MIN_PHOTOS, photosChanged } from '../project/project';
import type { Project } from '../project/project';
import { saveProject } from '../project/storage';
import { runJob } from '../worker/client';
import { errorText, finder, showWarnings } from './dom';
import type { Cleanup } from './dom';

export function showPhotosScreen(root: HTMLElement, project: Project, onNext: () => void): Cleanup {
  root.innerHTML = `
    <main class="page">
      <p class="step">Schritt 1 von 3</p>
      <h1>Fotos laden</h1>
      <label class="field"><span>Name</span><input type="text" name="name" maxlength="60" autocomplete="off"></label>
      <details>
        <summary>So fotografierst du</summary>
        <ol>
          <li>Stell das Handy fest auf. Handy und Figur dürfen sich nicht mehr bewegen.</li>
          <li>Leg eine schwarze, glänzende Kugel neben die Figur, etwa eine Murmel. Ohne Kugel geht es auch.</li>
          <li>Mach den Raum dunkel und nimm einen einfarbigen Hintergrund.</li>
          <li>Halte in der Kamera den Finger auf die Figur, bis Schärfe und Helligkeit gesperrt sind. Blitz aus.</li>
          <li>Mach 8 Fotos. Stell die Lampe jedes Mal woanders hin: rundherum, mal flacher, mal mehr von vorn, immer gleich weit weg.</li>
          <li>Mach zum Schluss ein Foto ohne Lampe.</li>
        </ol>
      </details>
      <h2>Fotos mit Lampe <span class="count"></span></h2>
      <div class="photos" data-photos></div>
      <label class="button"><input type="file" accept="image/*" multiple data-add><span>Fotos auswählen</span></label>
      <h2>Foto ohne Lampe <span class="count">freiwillig</span></h2>
      <div class="photos" data-ambient></div>
      <label class="button" data-ambient-label><input type="file" accept="image/*" data-add-ambient><span>Foto auswählen</span></label>
      <div class="action">
        <ul class="warnings" hidden></ul>
        <progress max="1" value="0" aria-label="Fortschritt" hidden></progress>
        <p class="status" role="status"></p>
        <button type="button" class="primary" data-next></button>
      </div>
    </main>`;
  const find = finder(root);
  const status = find('.status');
  const next = find<HTMLButtonElement>('[data-next]');
  const progress = find<HTMLProgressElement>('progress');
  const name = find<HTMLInputElement>('[name=name]');
  const inputs = [...root.querySelectorAll<HTMLInputElement>('input[type=file]')];
  const job = new AbortController();
  let busy = false;

  name.value = project.name;
  name.addEventListener('change', () => {
    project.name = name.value.trim() || project.name;
    name.value = project.name;
    if (project.aligned) saveProject(project).catch(fail);
  });

  const fail = (error: unknown) => {
    if (!job.signal.aborted) status.textContent = errorText(error);
  };
  const setBusy = (value: boolean) => {
    busy = value;
    for (const input of inputs) input.disabled = value;
    updateNext();
  };
  const updateNext = () => {
    const count = project.photos.length;
    next.disabled = busy || count < MIN_PHOTOS;
    next.textContent =
      count < MIN_PHOTOS
        ? `Noch mindestens ${MIN_PHOTOS - count} ${MIN_PHOTOS - count === 1 ? 'Foto' : 'Fotos'}`
        : project.photoWarnings.length ? 'Trotzdem weiter' : 'Weiter';
  };

  const tile = (rgba: Uint8ClampedArray, label: string, onRemove: () => void) => {
    const box = document.createElement('div');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', `${label} entfernen`);
    remove.addEventListener('click', () => {
      if (busy) return;
      onRemove();
      photosChanged(project);
      render();
    });
    const number = document.createElement('span');
    number.textContent = label.replace('Foto ', '');
    number.hidden = !label.startsWith('Foto ');
    box.append(toThumbnail(rgba, project.width, project.height), number, remove);
    return box;
  };
  const render = () => {
    find('.count').textContent = `${project.photos.length} geladen, ${MIN_PHOTOS} bis ${MAX_PHOTOS} möglich`;
    find('[data-photos]').replaceChildren(
      ...project.photos.map((photo, i) =>
        tile(photo.rgba, `Foto ${i + 1}`, () => project.photos.splice(i, 1)),
      ),
    );
    find('[data-ambient]').replaceChildren(
      ...(project.ambient ? [tile(project.ambient, 'Ohne Lampe', () => (project.ambient = null))] : []),
    );
    find('[data-ambient-label]').hidden = project.ambient !== null;
    showWarnings(find('.warnings'), project.photoWarnings);
    updateNext();
  };

  /** Alle Fotos müssen gleich groß sein, sonst passen sie nicht übereinander */
  const accept = (image: LoadedImage, label: string) => {
    if (!project.photos.length && !project.ambient) {
      project.width = image.width;
      project.height = image.height;
    }
    if (image.width !== project.width || image.height !== project.height) {
      throw new Error(`${label} hat ein anderes Format als die übrigen Fotos (hoch/quer oder Zoom). Ich habe es weggelassen.`);
    }
  };
  const readFiles = async (input: HTMLInputElement, use: (image: LoadedImage, label: string) => void) => {
    const files = [...(input.files ?? [])].sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
    input.value = '';
    if (!files.length) return;
    setBusy(true);
    let problem = '';
    for (const [i, file] of files.entries()) {
      status.textContent = `Foto ${i + 1} von ${files.length} wird geladen …`;
      try {
        const image = await loadImage(file).catch(() => {
          throw new Error(`„${file.name}“ lässt sich nicht öffnen. Speichere es als JPG und versuche es noch einmal.`);
        });
        if (job.signal.aborted) return;
        accept(image, `„${file.name}“`);
        use(image, file.name);
      } catch (error) {
        problem = errorText(error);
      }
    }
    photosChanged(project);
    status.textContent = problem;
    setBusy(false);
    render();
  };

  find('[data-add]').addEventListener('change', () =>
    readFiles(find('[data-add]'), ({ rgba }) => {
      if (project.photos.length >= MAX_PHOTOS) throw new Error(`Mehr als ${MAX_PHOTOS} Fotos gehen nicht. Die übrigen habe ich weggelassen.`);
      project.photos.push({ rgba, highlight: null, hour: 0, elevation: 45 });
    }),
  );
  find('[data-add-ambient]').addEventListener('change', () =>
    readFiles(find('[data-add-ambient]'), ({ rgba }) => (project.ambient = rgba)),
  );

  next.addEventListener('click', async () => {
    if (project.aligned) return onNext();
    setBusy(true);
    progress.hidden = false;
    status.textContent = 'Fotos werden ausgerichtet …';
    try {
      const { width, height, photos } = project;
      const images = photos.map((photo) => photo.rgba);
      const output = await runJob('align', { width, height, images }, job.signal, (f) => (progress.value = f));
      output.images.forEach((rgba, i) => (photos[i].rgba = rgba));
      project.photoWarnings = output.warnings;
      project.aligned = true;
      status.textContent = 'Fotos werden gespeichert …';
      // Bittet den Browser, die Projekte bei Platzmangel nicht zu löschen
      void navigator.storage?.persist?.();
      await saveProject(project, true);
      if (job.signal.aborted) return;
      if (!project.photoWarnings.length) return onNext();
      status.textContent = '';
    } catch (error) {
      fail(error);
    }
    progress.hidden = true;
    setBusy(false);
    render();
  });

  render();
  return () => job.abort();
}
