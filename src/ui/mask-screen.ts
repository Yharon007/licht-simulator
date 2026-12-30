import type { Point } from '../core/lights';
import { toCanvas } from '../project/images';
import type { Project } from '../project/project';
import { saveProject } from '../project/storage';
import { runJob } from '../worker/client';
import { errorText, finder, markPressed } from './dom';
import type { Cleanup } from './dom';
import { PhotoStage } from './photo-stage';

const MAX_UNDO = 15;
/** Farbe über dem Hintergrund: R, G, B, Deckkraft */
const VEIL = [20, 60, 110, 190];

export function showMaskScreen(root: HTMLElement, project: Project, onNext: () => void): Cleanup {
  root.innerHTML = `
    <main class="editor">
      <header><p class="step">Schritt 3 von 3</p><h1>Figur freistellen</h1></header>
      <div class="stage"></div>
      <section class="panel">
        <p class="hint" role="status">Figur wird gesucht …</p>
        <div class="switch" role="group" aria-label="Pinsel">
          <button type="button" data-brush="1">Dazu malen</button>
          <button type="button" data-brush="0">Weg malen</button>
        </div>
        <label class="slider">
          <span>Pinselgröße</span>
          <input type="range" name="size" min="6" max="60" step="1" value="22">
        </label>
        <div class="pair">
          <button type="button" class="quiet" data-undo disabled>Rückgängig</button>
          <button type="button" class="quiet" data-redo disabled>Neu erkennen</button>
        </div>
        <button type="button" class="primary" data-next disabled>Berechnen</button>
      </section>
    </main>`;
  const find = finder(root);
  const { width, height } = project;
  const hint = find('.hint');
  const size = find<HTMLInputElement>('[name=size]');
  const brushes = root.querySelectorAll<HTMLButtonElement>('[data-brush]');
  const undoButton = find<HTMLButtonElement>('[data-undo]');
  const redetect = find<HTMLButtonElement>('[data-redo]');
  const next = find<HTMLButtonElement>('[data-next]');
  const job = new AbortController();

  const veil = document.createElement('canvas');
  veil.width = width;
  veil.height = height;
  const veilContext = veil.getContext('2d')!;
  let brush = 0;
  let ring: Point | null = null;
  const undo: Uint8Array[] = [];

  const paintVeil = (x0 = 0, y0 = 0, x1 = width, y1 = height) => {
    const mask = project.mask;
    if (!mask || x1 <= x0 || y1 <= y0) return;
    const patch = new ImageData(x1 - x0, y1 - y0);
    for (let y = y0, i = 0; y < y1; y++) {
      for (let x = x0; x < x1; x++, i += 4) if (!mask[y * width + x]) patch.data.set(VEIL, i);
    }
    veilContext.putImageData(patch, x0, y0);
  };

  const brushRadius = () => Number(size.value) / stage.scale;
  const stroke = (from: Point, to: Point) => {
    const mask = project.mask;
    if (!mask) return;
    const r = brushRadius();
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (r / 3)));
    for (let s = 0; s <= steps; s++) {
      const cx = from.x + ((to.x - from.x) * s) / steps;
      const cy = from.y + ((to.y - from.y) * s) / steps;
      for (let y = Math.max(0, Math.ceil(cy - r)); y < Math.min(height, cy + r); y++) {
        for (let x = Math.max(0, Math.ceil(cx - r)); x < Math.min(width, cx + r); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) mask[y * width + x] = brush;
        }
      }
    }
    paintVeil(
      Math.max(0, Math.floor(Math.min(from.x, to.x) - r)),
      Math.max(0, Math.floor(Math.min(from.y, to.y) - r)),
      Math.min(width, Math.ceil(Math.max(from.x, to.x) + r)),
      Math.min(height, Math.ceil(Math.max(from.y, to.y) + r)),
    );
    project.figure = null;
    stage.redraw();
  };
  const restore = () => {
    const previous = undo.pop();
    if (previous) project.mask = previous;
    undoButton.disabled = !undo.length;
    paintVeil();
    stage.redraw();
  };

  const stage = new PhotoStage(find('.stage'), width, height, {
    overlay(context) {
      const { x, y } = stage.toScreen({ x: 0, y: 0 });
      context.drawImage(veil, x, y, width * stage.scale, height * stage.scale);
      if (!ring) return;
      const center = stage.toScreen(ring);
      context.lineWidth = 2;
      context.strokeStyle = '#ffc766';
      context.beginPath();
      context.arc(center.x, center.y, Number(size.value), 0, Math.PI * 2);
      context.stroke();
    },
    onStart() {
      if (!project.mask) return;
      undo.push(project.mask.slice());
      if (undo.length > MAX_UNDO) undo.shift();
    },
    onMove(point, previous) {
      ring = point;
      stroke(previous, point);
    },
    onEnd(point, tapped) {
      if (tapped) stroke(point, point);
      ring = null;
      undoButton.disabled = !undo.length;
      stage.redraw();
    },
    onCancel() {
      ring = null;
      restore();
    },
  });

  const load = async (suggest: boolean) => {
    redetect.disabled = next.disabled = true;
    try {
      const input = {
        width,
        height,
        images: project.photos.map((photo) => photo.rgba),
        ball: project.lightMode === 'ball' ? project.ball : null,
        suggest,
      };
      const { brightest, mask } = await runJob('mask', input, job.signal);
      if (mask) {
        if (project.mask) undo.push(project.mask);
        project.mask = mask;
        project.figure = null;
      }
      paintVeil();
      stage.show(toCanvas(brightest, width, height));
      hint.textContent = 'Blau wird ignoriert. Male mit dem Finger Fehler weg oder Fehlendes dazu. Mit zwei Fingern kannst du zoomen.';
      undoButton.disabled = !undo.length;
      redetect.disabled = next.disabled = false;
    } catch (error) {
      if (!job.signal.aborted) hint.textContent = `Das hat nicht geklappt: ${errorText(error)}`;
    }
  };

  const chooseBrush = (value: number) => {
    brush = value;
    markPressed(brushes, (button) => Number(button.dataset.brush) === value);
  };
  for (const button of brushes) button.addEventListener('click', () => chooseBrush(Number(button.dataset.brush)));
  size.addEventListener('input', () => {
    ring = stage.center;
    stage.redraw();
  });
  size.addEventListener('change', () => {
    ring = null;
    stage.redraw();
  });
  undoButton.addEventListener('click', restore);
  redetect.addEventListener('click', () => load(true));
  next.addEventListener('click', async () => {
    if (!project.mask?.includes(1)) {
      hint.textContent = 'Es ist noch keine Figur markiert. Male sie mit „Dazu malen“ an.';
      return;
    }
    next.disabled = true;
    try {
      await saveProject(project);
      onNext();
    } catch (error) {
      next.disabled = false;
      hint.textContent = `Speichern hat nicht geklappt: ${errorText(error)}`;
    }
  });

  chooseBrush(0);
  void load(!project.mask);
  return () => {
    job.abort();
    stage.dispose();
  };
}
