import { normalize } from '../core/vec';
import { Relighter } from '../view/relighter';
import type { Figure } from '../worker/messages';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Baut die Licht-Ansicht auf. Gibt eine Funktion zum Aufräumen zurück. */
export function showLightScreen(root: HTMLElement, figure: Figure, options: { note?: string; onEdit?: () => void }): () => void {
  root.innerHTML = `
    <main class="light">
      <div class="stage" tabindex="0" role="application"
           aria-label="Licht verschieben: mit dem Finger ziehen oder Pfeiltasten benutzen">
        <canvas></canvas>
        <div class="lamp" aria-hidden="true"></div>
      </div>
      <section class="panel" aria-label="Licht einstellen">
        <p class="note" hidden></p>
        <label class="slider">
          <span>Höhe</span>
          <input type="range" name="height" min="0.1" max="2" step="0.01" value="0.6">
          <span class="ends"><span>flach von der Seite</span><span>von vorn</span></span>
        </label>
        <label class="slider">
          <span>Stärke</span>
          <input type="range" name="strength" min="0.2" max="2" step="0.01" value="1">
          <span class="ends"><span>schwach</span><span>stark</span></span>
        </label>
        <div class="switch" role="group" aria-label="Farbe der Figur">
          <button type="button" data-gray="false">Originalfarben</button>
          <button type="button" data-gray="true">Grau</button>
        </div>
        <button type="button" class="quiet" data-edit hidden>Fotos, Licht oder Maske ändern</button>
      </section>
    </main>`;

  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const stage = find('.stage');
  const lamp = find('.lamp');
  const heightInput = find<HTMLInputElement>('[name=height]');
  const strengthInput = find<HTMLInputElement>('[name=strength]');
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-gray]')];
  if (options.note) {
    find('.note').textContent = options.note;
    find('.note').hidden = false;
  }
  if (options.onEdit) {
    find('[data-edit]').hidden = false;
    find('[data-edit]').addEventListener('click', options.onEdit);
  }

  const relighter = new Relighter(find<HTMLCanvasElement>('canvas'), figure);
  let gray = false;
  // Lampenposition: 0 = Bildmitte, ±1 = Rand der Bühne (y nach oben)
  let x = -0.6;
  let y = 0.6;

  const update = () => {
    x = clamp(x, -1, 1);
    y = clamp(y, -1, 1);
    const halfWidth = stage.clientWidth / 2;
    const halfHeight = stage.clientHeight / 2;
    // Gleicher Maßstab in beide Richtungen, damit der Winkel stimmt
    const unit = Math.min(halfWidth, halfHeight);
    const strength = Number(strengthInput.value);
    relighter.render({
      direction: normalize([
        (x * halfWidth) / unit,
        (y * halfHeight) / unit,
        Number(heightInput.value),
      ]),
      strength,
      gray,
    });
    lamp.style.left = `${(x + 1) * 50}%`;
    lamp.style.top = `${(1 - y) * 50}%`;
    lamp.style.setProperty('--glow', String(0.3 + strength * 0.35));
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String((button.dataset.gray === 'true') === gray));
    }
  };

  // Ziehen verschiebt die Lampe um die gleiche Strecke wie der Finger. So
  // verdeckt der Daumen sie nicht. Kurzes Tippen setzt sie direkt dorthin.
  let drag: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null = null;
  stage.addEventListener('pointerdown', (event) => {
    if (drag) return;
    stage.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y, moved: false };
  });
  stage.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    x = drag.x + dx / (stage.clientWidth / 2);
    y = drag.y - dy / (stage.clientHeight / 2);
    update();
  });
  stage.addEventListener('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved) {
      const box = stage.getBoundingClientRect();
      x = ((event.clientX - box.left) / box.width) * 2 - 1;
      y = 1 - ((event.clientY - box.top) / box.height) * 2;
      update();
    }
    drag = null;
  });
  stage.addEventListener('pointercancel', () => (drag = null));
  stage.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!step) return;
    event.preventDefault();
    x += step[0] * 0.05;
    y += step[1] * 0.05;
    update();
  });
  heightInput.addEventListener('input', update);
  strengthInput.addEventListener('input', update);
  for (const button of buttons) {
    button.addEventListener('click', () => {
      gray = button.dataset.gray === 'true';
      update();
    });
  }
  const resizeObserver = new ResizeObserver(update);
  resizeObserver.observe(stage);
  update();

  return () => {
    resizeObserver.disconnect();
    relighter.dispose();
  };
}
