import { linearToSrgb, srgbToLinear } from '../core/color';
import type { Vec3 } from '../core/types';
import { normalize } from '../core/vec';
import { paintLevels } from '../view/levels';
import { MAX_SPOTS, Relighter } from '../view/relighter';
import type { LightState, Spot } from '../view/relighter';
import type { Figure } from '../worker/messages';
import { errorText, finder, markPressed } from './dom';
import type { Cleanup } from './dom';

type Mode = 'free' | 'zenithal' | 'osl';

export interface LightScreenOptions {
  /** Foto zum Vergleichen, gleiche Größe wie die Figur */
  original: Uint8ClampedArray;
  /** Dateiname beim Speichern, ohne Endung */
  name: string;
  note?: string;
  onEdit?: () => void;
}

const BACKDROP = '#545454';
const COLORS = [
  ['Feuer', '#ff7a1a'],
  ['Rot', '#ff2a20'],
  ['Grün', '#3dff4a'],
  ['Blau', '#2f8bff'],
  ['Violett', '#b045ff'],
  ['Weiß', '#ffffff'],
] as const;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const toLinearColor = (hex: string): Vec3 => {
  const byte = (i: number) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255);
  return [byte(1), byte(3), byte(5)];
};
const toHex = (color: Vec3) =>
  `#${color.map((v) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, '0')).join('')}`;

/** Nur einfache Zeichen, damit jedes Handy den Dateinamen übernimmt */
const fileName = (name: string) => {
  const umlauts: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
  const plain = name.toLowerCase().replace(/[äöüß]/g, (c) => umlauts[c]).replace(/[^a-z0-9]+/g, '-');
  return plain.replace(/^-|-$/g, '') || 'figur';
};

const slider = (name: string, label: string, min: number, max: number, low: string, high: string, ends = true) => `
  <label class="row" data-row="${name}">
    <span>${label}</span>
    <input type="range" name="${name}" min="${min}" max="${max}" step="0.01" aria-description="${low} bis ${high}">
    ${ends ? `<span class="ends"><span>${low}</span><span>${high}</span></span>` : ''}
  </label>`;

export function showLightScreen(root: HTMLElement, figure: Figure, options: LightScreenOptions): Cleanup {
  root.innerHTML = `
    <main class="light">
      <div class="stage" tabindex="0" role="application"
           aria-label="Licht verschieben: mit dem Finger ziehen oder Pfeiltasten benutzen">
        <canvas></canvas>
        <div class="lamps" aria-hidden="true"></div>
        <div class="divider" aria-hidden="true" hidden><span>Vorher</span><span>Nachher</span></div>
        <div class="corner">
          <button type="button" data-edit hidden>Ändern</button>
          <button type="button" data-save>Bild speichern</button>
        </div>
        <p class="toast" role="status" hidden></p>
      </div>
      <section class="panel" aria-label="Licht einstellen">
        <div class="switch three" role="group" aria-label="Art des Lichts">
          <button type="button" data-mode="free">Licht</button>
          <button type="button" data-mode="zenithal">Zenithal</button>
          <button type="button" data-mode="osl">OSL</button>
        </div>
        <p class="note" hidden></p>
        <div class="spots" data-only="osl" role="group" aria-label="Farbige Lichter"></div>
        <div class="colors" data-only="osl" role="group" aria-label="Lichtfarbe">
          ${COLORS.map(([name, hex]) => `<button type="button" data-color="${hex}" style="--color:${hex}" aria-label="${name}"></button>`).join('')}
          <label class="custom"><input type="color" aria-label="Eigene Farbe"></label>
        </div>
        ${slider('height', 'Höhe', 0.1, 2, 'flach', 'von vorn')}
        ${slider('strength', 'Stärke', 0.2, 2, 'schwach', 'stark')}
        ${slider('tilt', 'Winkel', 0, 1, 'genau oben', 'schräg vorn')}
        ${slider('spotStrength', 'Stärke', 0, 3, 'schwach', 'stark', false)}
        ${slider('reach', 'Reichweite', 0.1, 1.5, 'klein', 'groß', false)}
        ${slider('depth', 'Abstand', -0.4, 1, 'hinter Figur', 'davor')}
        ${slider('base', 'Raumlicht', 0, 1, 'dunkel', 'hell', false)}
        <div class="tools">
          <button type="button" data-gray>Grau</button>
          <button type="button" data-compare>Vergleich</button>
          <label class="select">
            <span>Stufen</span>
            <select name="levels">
              <option value="0">aus</option>
              <option>3</option><option>4</option><option>5</option><option>6</option>
            </select>
          </label>
        </div>
        <ol class="legend" aria-label="Mal-Stufen, dunkel nach hell" hidden></ol>
      </section>
    </main>`;

  const find = finder(root);
  const stage = find('.stage');
  const lamps = find('.lamps');
  const divider = find('.divider');
  const legend = find('.legend');
  const spotBar = find('.spots');
  const customColor = find<HTMLInputElement>('.custom input');
  const modeButtons = root.querySelectorAll<HTMLButtonElement>('[data-mode]');
  const colorButtons = root.querySelectorAll<HTMLButtonElement>('[data-color]');
  const levelSelect = find<HTMLSelectElement>('[name=levels]');
  const input = (name: string) => find<HTMLInputElement>(`[name=${name}]`);

  const relighter = new Relighter(find<HTMLCanvasElement>('canvas'), figure, options.original);

  let mode: Mode = 'free';
  let gray = false;
  let levels = 0;
  let split: number | null = null;
  // Freies Licht: 0 = Bildmitte, ±1 = Rand der Bühne (y nach oben)
  const lamp = { x: -0.6, y: 0.6, height: 0.6, strength: 1 };
  const zenithal = { tilt: 0.25, strength: 1 };
  let base = 0.25;
  const newSpot = (hex: string, x: number, y: number): Spot => ({
    x, y, z: 0.25, color: toLinearColor(hex), strength: 1.5, reach: 0.4,
  });
  const spots: Spot[] = [newSpot(COLORS[0][1], 0, 0)];
  let selected = 0;

  /** Regler: welcher Wert, in welchem Modus sichtbar */
  const sliders: Record<string, { modes: Mode[]; get: () => number; set: (v: number) => void }> = {
    height: { modes: ['free'], get: () => lamp.height, set: (v) => (lamp.height = v) },
    strength: {
      modes: ['free', 'zenithal'],
      get: () => (mode === 'zenithal' ? zenithal.strength : lamp.strength),
      set: (v) => ((mode === 'zenithal' ? zenithal : lamp).strength = v),
    },
    tilt: { modes: ['zenithal'], get: () => zenithal.tilt, set: (v) => (zenithal.tilt = v) },
    spotStrength: { modes: ['osl'], get: () => spots[selected].strength, set: (v) => (spots[selected].strength = v) },
    reach: { modes: ['osl'], get: () => spots[selected].reach, set: (v) => (spots[selected].reach = v) },
    depth: { modes: ['osl'], get: () => spots[selected].z, set: (v) => (spots[selected].z = v) },
    base: { modes: ['osl'], get: () => base, set: (v) => (base = v) },
  };

  const lampDirection = () => {
    const halfWidth = stage.clientWidth / 2;
    const halfHeight = stage.clientHeight / 2;
    // Gleicher Maßstab in beide Richtungen, damit der Winkel stimmt
    const unit = Math.max(1, Math.min(halfWidth, halfHeight));
    return normalize([(lamp.x * halfWidth) / unit, (lamp.y * halfHeight) / unit, lamp.height]);
  };
  const lightState = (): LightState => {
    const shared = { gray, levels, split };
    if (mode === 'zenithal') {
      return { ...shared, direction: normalize([0, 1, zenithal.tilt]), strength: zenithal.strength, softness: 0.4, spots: [] };
    }
    return {
      ...shared,
      direction: lampDirection(),
      strength: mode === 'osl' ? base * lamp.strength : lamp.strength,
      softness: 0,
      spots: mode === 'osl' ? spots : [],
    };
  };

  const drawLamps = () => {
    const marks =
      split !== null || mode === 'zenithal'
        ? []
        : mode === 'free'
          ? [{ x: ((lamp.x + 1) * stage.clientWidth) / 2, y: ((1 - lamp.y) * stage.clientHeight) / 2, color: '#ffc766', glow: 0.3 + lamp.strength * 0.35, active: true }]
          : spots.map((spot, i) => ({ ...relighter.toScreen(spot), color: toHex(spot.color), glow: 0.35, active: i === selected }));
    while (lamps.children.length > marks.length) lamps.lastElementChild!.remove();
    while (lamps.children.length < marks.length) lamps.append(document.createElement('div'));
    marks.forEach((mark, i) => {
      const element = lamps.children[i] as HTMLElement;
      element.className = mark.active ? 'lamp' : 'lamp idle';
      element.style.cssText = `left:${mark.x}px;top:${mark.y}px;--lamp-color:${mark.color};--glow:${mark.glow}`;
    });
  };

  const drawSpotBar = () => {
    const chips = spots.map((spot, i) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.style.setProperty('--color', toHex(spot.color));
      chip.textContent = `Licht ${i + 1}`;
      chip.setAttribute('aria-pressed', String(i === selected));
      chip.addEventListener('click', () => {
        selected = i;
        refresh();
      });
      return chip;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'plain';
    add.textContent = '+ Licht';
    add.hidden = spots.length >= MAX_SPOTS;
    add.addEventListener('click', () => {
      const used = spots.map((spot) => toHex(spot.color));
      const [, hex] = COLORS.find(([, color]) => !used.includes(color)) ?? COLORS[0];
      // Jedes neue Licht an eine andere Stelle, damit man es sieht
      const [x, y] = [[0, 0], [-0.4, 0.4], [0.4, 0.4], [0, -0.5]][spots.length];
      spots.push(newSpot(hex, x, y));
      selected = spots.length - 1;
      refresh();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'plain';
    remove.textContent = 'Entfernen';
    remove.hidden = spots.length < 2;
    remove.addEventListener('click', () => {
      spots.splice(selected, 1);
      selected = Math.max(0, selected - 1);
      refresh();
    });
    spotBar.replaceChildren(...chips, add, remove);
  };

  /** Nach Verschieben oder Reglern: nur neu zeichnen */
  const update = () => {
    relighter.render(lightState());
    drawLamps();
    if (split !== null) divider.style.left = `${split * 100}%`;
  };
  /** Nach Umschalten: auch die Bedienelemente anpassen */
  const refresh = () => {
    markPressed(modeButtons, (button) => button.dataset.mode === mode);
    for (const [name, { modes, get }] of Object.entries(sliders)) {
      find(`[data-row=${name}]`).hidden = !modes.includes(mode);
      if (modes.includes(mode)) input(name).value = String(get());
    }
    for (const element of root.querySelectorAll<HTMLElement>('[data-only]')) element.hidden = element.dataset.only !== mode;
    if (mode === 'osl') {
      drawSpotBar();
      const hex = toHex(spots[selected].color);
      markPressed(colorButtons, (button) => button.dataset.color === hex);
      customColor.value = hex;
    }
    find('[data-gray]').setAttribute('aria-pressed', String(gray));
    find('[data-compare]').setAttribute('aria-pressed', String(split !== null));
    divider.hidden = split === null;
    legend.hidden = levels === 0;
    if (levels) {
      legend.replaceChildren(
        ...paintLevels(levels).map((level) => {
          const item = document.createElement('li');
          item.style.setProperty('--tone', `rgb(${level.gray} ${level.gray} ${level.gray})`);
          item.textContent = level.name;
          return item;
        }),
      );
    }
    update();
  };

  const stagePoint = (event: PointerEvent) => {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  /** Verschiebt das aktive Licht um eine Strecke in Bildschirm-Pixeln */
  const nudge = (dx: number, dy: number) => {
    if (split !== null) {
      split = clamp(split + dx / stage.clientWidth, 0.02, 0.98);
    } else if (mode === 'free') {
      lamp.x = clamp(lamp.x + dx / (stage.clientWidth / 2), -1, 1);
      lamp.y = clamp(lamp.y - dy / (stage.clientHeight / 2), -1, 1);
    } else if (mode === 'zenithal') {
      zenithal.tilt = clamp(zenithal.tilt + dy / stage.clientHeight, 0, 1);
      input('tilt').value = String(zenithal.tilt);
    } else {
      const spot = spots[selected];
      spot.x = clamp(spot.x + dx / relighter.unitOnScreen, -1.6, 1.6);
      spot.y = clamp(spot.y - dy / relighter.unitOnScreen, -1.6, 1.6);
    }
    update();
  };
  const tap = (point: { x: number; y: number }) => {
    if (split !== null) return nudge(point.x - split * stage.clientWidth, 0);
    if (mode === 'zenithal') return;
    if (mode === 'free') {
      return nudge(point.x - ((lamp.x + 1) * stage.clientWidth) / 2, point.y - ((1 - lamp.y) * stage.clientHeight) / 2);
    }
    const distances = spots.map((spot) => {
      const mark = relighter.toScreen(spot);
      return Math.hypot(mark.x - point.x, mark.y - point.y);
    });
    const nearest = distances.indexOf(Math.min(...distances));
    if (distances[nearest] < 26 && nearest !== selected) {
      selected = nearest;
      return refresh();
    }
    const mark = relighter.toScreen(spots[selected]);
    nudge(point.x - mark.x, point.y - mark.y);
  };

  // Ziehen verschiebt das Licht um die gleiche Strecke wie der Finger. So
  // verdeckt der Daumen es nicht. Kurzes Tippen setzt es direkt dorthin.
  let drag: { id: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null = null;
  stage.addEventListener('pointerdown', (event) => {
    if (drag || (event.target as Element).closest('button')) return;
    stage.setPointerCapture(event.pointerId);
    const { x, y } = stagePoint(event);
    drag = { id: event.pointerId, startX: x, startY: y, x, y, moved: false };
  });
  stage.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const { x, y } = stagePoint(event);
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < 6) return;
    nudge(x - drag.x, y - drag.y);
    Object.assign(drag, { x, y, moved: true });
  });
  stage.addEventListener('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved) tap(stagePoint(event));
    drag = null;
  });
  stage.addEventListener('pointercancel', () => (drag = null));
  stage.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || event.target !== stage) return;
    event.preventDefault();
    nudge(step[0] * 12, step[1] * 12);
  });

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      mode = button.dataset.mode as Mode;
      refresh();
    });
  }
  for (const [name, { set }] of Object.entries(sliders)) {
    input(name).addEventListener('input', () => {
      set(Number(input(name).value));
      update();
    });
  }
  const setColor = (hex: string) => {
    spots[selected].color = toLinearColor(hex);
    refresh();
  };
  for (const button of colorButtons) button.addEventListener('click', () => setColor(button.dataset.color!));
  customColor.addEventListener('input', () => setColor(customColor.value));
  find('[data-gray]').addEventListener('click', () => {
    gray = !gray;
    refresh();
  });
  find('[data-compare]').addEventListener('click', () => {
    split = split === null ? 0.5 : null;
    refresh();
  });
  levelSelect.addEventListener('change', () => {
    levels = Number(levelSelect.value);
    refresh();
  });

  const toast = find('.toast');
  let toastTimer = 0;
  const showToast = (text: string) => {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), 4000);
  };
  find('[data-save]').addEventListener('click', async () => {
    try {
      const url = URL.createObjectURL(await relighter.toImage(BACKDROP));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${fileName(options.name)}-licht.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showToast('Bild gespeichert. Du findest es im Ordner „Downloads“.');
    } catch (error) {
      showToast(`Speichern hat nicht geklappt: ${errorText(error)}`);
    }
  });
  if (options.note) {
    find('.note').textContent = options.note;
    find('.note').hidden = false;
  }
  if (options.onEdit) {
    find('[data-edit]').hidden = false;
    find('[data-edit]').addEventListener('click', options.onEdit);
  }

  const resizeObserver = new ResizeObserver(update);
  resizeObserver.observe(stage);
  refresh();

  return () => {
    clearTimeout(toastTimer);
    resizeObserver.disconnect();
    relighter.dispose();
  };
}
