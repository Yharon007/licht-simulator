import { brightestImage } from '../core/mask';
import { meanAngleError } from '../core/synthetic';
import { toThumbnail } from '../project/images';
import { runJob } from '../worker/client';
import { errorText, finder } from './dom';
import type { Cleanup } from './dom';
import { showLightScreen } from './light-screen';

export function showDemoScreen(root: HTMLElement): Cleanup {
  root.innerHTML = `
    <main class="page">
      <h1>Demo: bemalte Kugel</h1>
      <p>Acht künstliche Fotos derselben Kugel. Nur die Lampe steht jedes Mal woanders.</p>
      <div class="photos"></div>
      <div class="action">
        <progress max="1" value="0" aria-label="Fortschritt" hidden></progress>
        <p class="status" role="status">Demo-Fotos werden erzeugt …</p>
        <button type="button" class="primary" disabled>Berechnen</button>
      </div>
    </main>`;
  const find = finder(root);
  const status = find('.status');
  const button = find<HTMLButtonElement>('button');
  const progress = find<HTMLProgressElement>('progress');
  const job = new AbortController();
  let closeLight: Cleanup = () => {};
  const fail = (error: unknown) => {
    if (!job.signal.aborted) status.textContent = `Das hat nicht geklappt: ${errorText(error)}`;
  };

  const run = async () => {
    const { photos, mask, width, height, trueNormals } = await runJob('demo', null, job.signal);
    find('.photos').append(...photos.map((photo) => toThumbnail(photo.rgba, width, height)));
    status.textContent = '';
    button.disabled = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      progress.hidden = false;
      try {
        const figure = await runJob('solve', { photos, mask, width, height }, job.signal, (fraction) => {
          progress.value = fraction;
          status.textContent = `Flächen werden berechnet: ${Math.round(fraction * 100)} %`;
        });
        const error = meanAngleError(figure.normals, trueNormals, mask);
        const degrees = error.toLocaleString('de', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
        closeLight = showLightScreen(root, figure, {
          original: brightestImage(photos.map((photo) => photo.rgba)),
          name: 'Demo-Kugel',
          note: `Selbsttest: Flächen im Schnitt auf ${degrees}° genau berechnet.`,
        });
      } catch (error) {
        fail(error);
      }
    });
  };
  run().catch(fail);
  return () => {
    job.abort();
    closeLight();
  };
}
