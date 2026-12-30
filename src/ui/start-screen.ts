import { deleteProject, listProjects } from '../project/storage';
import { errorText, finder } from './dom';
import type { Cleanup } from './dom';

export interface StartActions {
  onNew: () => void;
  onDemo: () => void;
  onPractice: () => Promise<void>;
  onOpen: (id: string, done: boolean) => void;
}

export function showStartScreen(root: HTMLElement, actions: StartActions): Cleanup {
  root.innerHTML = `
    <main class="page start">
      <div class="orb" aria-hidden="true"></div>
      <h1>Licht-Simulator</h1>
      <p class="lead">Verschiebe ein virtuelles Licht um deine Figur und sieh, wo Highlights und Schatten hinkommen.</p>
      <ul class="projects" aria-label="Deine Figuren" hidden></ul>
      <p class="status" role="status" hidden></p>
      <div class="action">
        <button type="button" class="primary" data-new>Neue Figur</button>
        <div class="pair">
          <button type="button" class="quiet" data-practice>Übungsfigur</button>
          <button type="button" class="quiet" data-demo>Demo-Kugel</button>
        </div>
      </div>
    </main>`;
  const find = finder(root);
  find('[data-new]').addEventListener('click', actions.onNew);
  find('[data-demo]').addEventListener('click', actions.onDemo);

  const list = find('.projects');
  const status = find('.status');
  const practice = find<HTMLButtonElement>('[data-practice]');
  practice.addEventListener('click', async () => {
    practice.disabled = true;
    try {
      await actions.onPractice();
    } catch (error) {
      practice.disabled = false;
      status.hidden = false;
      status.textContent = `Das hat nicht geklappt: ${errorText(error)}`;
    }
  });
  let urls: string[] = [];
  let closed = false;
  const release = () => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
  };

  const refresh = async () => {
    const projects = await listProjects();
    if (closed) return;
    release();
    list.hidden = projects.length === 0;
    find('.orb').hidden = find('.lead').hidden = projects.length > 0;
    list.replaceChildren(
      ...projects.map((project) => {
        const item = document.createElement('li');
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'project';
        const image = document.createElement('img');
        image.src = URL.createObjectURL(project.thumbnail);
        image.alt = '';
        urls.push(image.src);
        const text = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = project.name;
        const state = document.createElement('span');
        state.textContent = project.done ? 'Fertig berechnet' : 'Noch nicht berechnet';
        text.append(name, state);
        open.append(image, text);
        open.addEventListener('click', () => actions.onOpen(project.id, project.done));

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.textContent = 'Löschen';
        remove.setAttribute('aria-label', `${project.name} löschen`);
        remove.addEventListener('click', () => {
          if (!confirm(`„${project.name}“ mit allen Fotos aus der App löschen? Die Fotos in deiner Galerie bleiben.`)) return;
          deleteProject(project.id).then(refresh).catch(fail);
        });
        item.append(open, remove);
        return item;
      }),
    );
  };
  const fail = (error: unknown) => {
    status.hidden = false;
    status.textContent = `Gespeicherte Figuren sind nicht verfügbar: ${errorText(error)}`;
  };
  refresh().catch(fail);

  return () => {
    closed = true;
    release();
  };
}
