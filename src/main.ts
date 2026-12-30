import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { meanAngleError } from './core/synthetic';
import type { Photo } from './core/types';
import { showLightScreen } from './ui/light-screen';
import { runJob } from './worker/client';

registerSW({ immediate: true });

const root = document.querySelector<HTMLElement>('#app')!;

/** Räumt den aktuellen Bildschirm auf (Rechnung abbrechen, Grafik freigeben) */
let leave: () => void = () => {};

function showStart(): void {
  leave();
  leave = () => {};
  root.innerHTML = `
    <main class="start">
      <div class="orb" aria-hidden="true"></div>
      <h1>Licht-Simulator</h1>
      <p>Verschiebe ein virtuelles Licht um deine Figur und sieh, wo Highlights und Schatten hinkommen.</p>
      <button type="button" class="primary">Demo starten</button>
    </main>`;
  root.querySelector('button')!.addEventListener('click', () => {
    // Eigener Verlaufseintrag, damit die Zurück-Taste zum Start führt
    history.pushState({ screen: 'demo' }, '');
    void showDemo();
  });
}

function drawThumbnail(photo: Photo, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(photo.rgba);
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
}

async function showDemo(): Promise<void> {
  leave();
  const job = new AbortController();
  leave = () => job.abort();
  root.innerHTML = `
    <main class="demo">
      <h1>Demo: bemalte Kugel</h1>
      <p>Acht künstliche Fotos derselben Kugel. Nur die Lampe steht jedes Mal woanders.</p>
      <div class="photos"></div>
      <div class="action">
        <progress max="1" value="0" aria-label="Fortschritt" hidden></progress>
        <p class="status" role="status">Demo-Fotos werden erzeugt …</p>
        <button type="button" class="primary" disabled>Berechnen</button>
      </div>
    </main>`;
  const status = root.querySelector('.status')!;
  const button = root.querySelector('button')!;
  const progress = root.querySelector('progress')!;
  const fail = (error: unknown) => {
    if (job.signal.aborted) return;
    const reason = error instanceof Error ? error.message : String(error);
    status.textContent = `Das hat nicht geklappt: ${reason} Geh zurück und versuche es noch einmal.`;
  };

  try {
    const { scene } = await runJob({ type: 'demo' }, job.signal);
    const { photos, mask, width, height, trueNormals } = scene;
    root
      .querySelector('.photos')!
      .append(...photos.map((photo) => drawThumbnail(photo, width, height)));
    status.textContent = '';
    button.disabled = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      progress.hidden = false;
      try {
        const input = { photos, mask, width, height };
        const { figure } = await runJob({ type: 'solve', input }, job.signal, (fraction) => {
          progress.value = fraction;
          status.textContent = `Flächen werden berechnet: ${Math.round(fraction * 100)} %`;
        });
        const error = meanAngleError(figure.normals, trueNormals, mask);
        const degrees = error.toLocaleString('de', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
        leave = showLightScreen(
          root,
          figure,
          `Selbsttest: Flächen im Schnitt auf ${degrees}° genau berechnet.`,
        );
      } catch (error) {
        fail(error);
      }
    });
  } catch (error) {
    fail(error);
  }
}

window.addEventListener('popstate', showStart);
showStart();
