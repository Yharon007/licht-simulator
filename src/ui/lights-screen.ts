import { checkLights, clockFromLight } from '../core/lights';
import type { Vec3 } from '../core/types';
import { toCanvas, toThumbnail } from '../project/images';
import { detectHighlights, lightOf } from '../project/project';
import type { Project } from '../project/project';
import { saveProject } from '../project/storage';
import { errorText, finder, markPressed, showWarnings } from './dom';
import type { Cleanup } from './dom';
import { PhotoStage } from './photo-stage';

const LAMP = '#ffc766';

export function showLightsScreen(root: HTMLElement, project: Project, onNext: () => void): Cleanup {
  root.innerHTML = `
    <main class="editor">
      <header><p class="step">Schritt 2 von 3</p><h1>Woher kam das Licht?</h1></header>
      <div class="stage"><ul class="warnings" hidden></ul></div>
      <section class="panel">
        <div class="switch" role="group" aria-label="Methode">
          <button type="button" data-mode="ball">Mit Glanzkugel</button>
          <button type="button" data-mode="manual">Von Hand</button>
        </div>
        <div class="strip" role="group" aria-label="Foto wählen"></div>
        <p class="hint" role="status"></p>
        <label class="slider" data-ball>
          <span>Kreisgröße</span>
          <input type="range" name="radius" min="0" max="1" step="0.001">
        </label>
        <label class="slider" data-manual>
          <span>Höhe</span>
          <input type="range" name="elevation" min="5" max="85" step="1">
          <span class="ends"><span>flach von der Seite</span><span>von vorn</span></span>
        </label>
        <button type="button" class="primary" data-next>Weiter</button>
      </section>
    </main>`;
  const find = finder(root);
  const { photos, ball, width, height } = project;
  const radius = find<HTMLInputElement>('[name=radius]');
  const elevation = find<HTMLInputElement>('[name=elevation]');
  const modes = root.querySelectorAll<HTMLButtonElement>('[data-mode]');
  const strip = find('.strip');
  const next = find<HTMLButtonElement>('[data-next]');
  const size = Math.min(width, height);
  let index = 0;

  // Regler quadratisch, damit kleine Kugeln fein einstellbar sind
  const minRadius = size * 0.015;
  const maxRadius = size * 0.3;
  const toRadius = (v: number) => minRadius + (maxRadius - minRadius) * v * v;
  const fromRadius = (r: number) => Math.sqrt((r - minRadius) / (maxRadius - minRadius));

  const stage = new PhotoStage(find('.stage'), width, height, {
    overlay(context) {
      context.lineWidth = 2;
      if (project.lightMode === 'ball') drawBall(context);
      else drawDial(context);
    },
    onMove(point, previous) {
      if (project.lightMode === 'ball') {
        ball.x = Math.min(width, Math.max(0, ball.x + point.x - previous.x));
        ball.y = Math.min(height, Math.max(0, ball.y + point.y - previous.y));
        ballChanged();
      } else aim(point);
    },
    onEnd(point, tapped) {
      if (!tapped) return;
      if (project.lightMode === 'manual') return aim(point);
      if (!project.ballPlaced) {
        Object.assign(ball, point);
        return ballChanged();
      }
      // Tippen in den Kreis korrigiert den Glanzpunkt dieses Fotos
      if (Math.hypot(point.x - ball.x, point.y - ball.y) > ball.r) return;
      photos[index].highlight = point;
      changed();
    },
  });

  const drawBall = (context: CanvasRenderingContext2D) => {
    const center = stage.toScreen(ball);
    context.strokeStyle = LAMP;
    context.beginPath();
    context.arc(center.x, center.y, ball.r * stage.scale, 0, Math.PI * 2);
    context.stroke();
    const { highlight } = photos[index];
    if (!project.ballPlaced || !highlight) return;
    const { x, y } = stage.toScreen(highlight);
    context.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      context.moveTo(x + dx * 5, y + dy * 5);
      context.lineTo(x + dx * 13, y + dy * 13);
    }
    context.stroke();
  };

  const drawDial = (context: CanvasRenderingContext2D) => {
    const center = stage.toScreen({ x: width / 2, y: height / 2 });
    const reach = size * 0.42 * stage.scale;
    const [x, y] = lightOf(project, photos[index])!;
    const lamp = { x: center.x + x * reach, y: center.y - y * reach };
    context.strokeStyle = 'rgb(255 255 255 / 0.7)';
    context.beginPath();
    context.arc(center.x, center.y, reach, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = context.fillStyle = LAMP;
    context.beginPath();
    context.moveTo(center.x, center.y);
    context.lineTo(lamp.x, lamp.y);
    context.stroke();
    context.beginPath();
    context.arc(lamp.x, lamp.y, 13, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#1a1a1a';
    context.stroke();
  };

  const aim = (point: { x: number; y: number }) => {
    const angle = Math.atan2(point.x - width / 2, height / 2 - point.y);
    // Auf Viertelstunden gerundet
    photos[index].hour = ((Math.round((angle / (2 * Math.PI)) * 48) / 4) + 12) % 12;
    changed();
  };

  let detection = 0;
  const ballChanged = () => {
    project.ballPlaced = true;
    cancelAnimationFrame(detection);
    detection = requestAnimationFrame(() => {
      detectHighlights(project);
      changed();
    });
  };
  const changed = () => {
    project.figure = null;
    update();
  };

  const describe = (light: Vec3) => {
    const { hour, elevation: angle } = clockFromLight(light);
    const quarters = Math.round(hour * 4) % 48;
    const clock = `${Math.floor(quarters / 4) || 12}${['', ':15', ':30', ':45'][quarters % 4]}`;
    return `Foto ${index + 1}: Licht aus Richtung ${clock} Uhr, Höhe ${Math.round(angle)}°.`;
  };

  const update = () => {
    const manual = project.lightMode === 'manual';
    markPressed(modes, (button) => button.dataset.mode === project.lightMode);
    find('[data-ball]').hidden = manual;
    find('[data-manual]').hidden = !manual;
    radius.value = String(fromRadius(ball.r));
    elevation.value = String(photos[index].elevation);

    const lights = photos.map((photo) => lightOf(project, photo));
    const missing = lights.flatMap((light, i) => (light ? [] : [i + 1]));
    const ready = manual || (project.ballPlaced && !missing.length);
    [...strip.children].forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index));
      button.classList.toggle('missing', !manual && project.ballPlaced && !lights[i]);
    });

    const light = lights[index];
    const hint = manual
      ? 'Zieh die Lampe dorthin, wo sie im Foto stand. 12 Uhr ist über der Figur, 3 Uhr rechts.'
      : !project.ballPlaced
        ? 'Schieb den Kreis genau auf den Kugelrand. Mit zwei Fingern kannst du zoomen.'
        : light
          ? 'Sitzt das Kreuz nicht auf dem Glanzpunkt? Dann tippe den Punkt an.'
          : 'Hier finde ich keinen Glanzpunkt. Tippe ihn auf der Kugel an.';
    find('.hint').textContent = light && (manual || project.ballPlaced) ? `${describe(light)} ${hint}` : hint;
    showWarnings(
      find('.warnings'),
      ready
        ? checkLights(lights as Vec3[])
        : project.ballPlaced ? [`Glanzpunkt fehlt bei Foto ${missing.join(', ')}.`] : [],
    );
    next.disabled = !ready;
    stage.redraw();
  };

  const select = (i: number) => {
    index = i;
    stage.show(toCanvas(photos[i].rgba, width, height));
    update();
  };

  strip.append(
    ...photos.map((photo, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `Foto ${i + 1}`);
      const number = document.createElement('span');
      number.textContent = String(i + 1);
      button.append(toThumbnail(photo.rgba, width, height, 96), number);
      button.addEventListener('click', () => {
        select(i);
        button.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
      });
      return button;
    }),
  );
  for (const button of modes) {
    button.addEventListener('click', () => {
      if (project.lightMode === button.dataset.mode) return;
      project.lightMode = button.dataset.mode as Project['lightMode'];
      changed();
    });
  }
  radius.addEventListener('input', () => {
    ball.r = toRadius(Number(radius.value));
    ballChanged();
  });
  elevation.addEventListener('input', () => {
    photos[index].elevation = Number(elevation.value);
    changed();
  });
  next.addEventListener('click', async () => {
    next.disabled = true;
    try {
      await saveProject(project);
      onNext();
    } catch (error) {
      next.disabled = false;
      find('.hint').textContent = `Speichern hat nicht geklappt: ${errorText(error)}`;
    }
  });

  select(0);
  return () => {
    cancelAnimationFrame(detection);
    stage.dispose();
  };
}
