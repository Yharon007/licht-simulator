import '@fontsource/barlow/400.css';
import '@fontsource/barlow/600.css';
import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { brightestImage } from './core/mask';
import { createPracticeProject } from './project/practice';
import { createProject } from './project/project';
import type { Project } from './project/project';
import { loadProject } from './project/storage';
import { showDemoScreen } from './ui/demo-screen';
import type { Cleanup } from './ui/dom';
import { errorText } from './ui/dom';
import { showLightScreen } from './ui/light-screen';
import { showLightsScreen } from './ui/lights-screen';
import { showMaskScreen } from './ui/mask-screen';
import { showPhotosScreen } from './ui/photos-screen';
import { showSolveScreen } from './ui/solve-screen';
import { showStartScreen } from './ui/start-screen';

registerSW({ immediate: true });

type ProjectScreen = 'photos' | 'lights' | 'mask' | 'solve' | 'view';
/** Steht im Browser-Verlauf, damit die Zurück-Taste einen Schritt zurückführt */
type Route = { screen: 'start' | 'demo' } | { screen: ProjectScreen; id: string };

const root = document.querySelector<HTMLElement>('#app')!;
let current: Project | null = null;
let cleanup: Cleanup = () => {};
let visit = 0;

function go(route: Route, replace = false): void {
  history[replace ? 'replaceState' : 'pushState'](route, '');
  void render(route);
}

async function render(route: Route): Promise<void> {
  const thisVisit = ++visit;
  cleanup();
  cleanup = () => {};
  root.replaceChildren();

  if (route.screen === 'demo') {
    cleanup = showDemoScreen(root);
    return;
  }
  if (!('id' in route)) {
    current = null;
    cleanup = showStartScreen(root, {
      onNew() {
        current = createProject();
        go({ screen: 'photos', id: current.id });
      },
      onDemo: () => go({ screen: 'demo' }),
      async onPractice() {
        const project = await createPracticeProject();
        if (thisVisit !== visit) return;
        current = project;
        go({ screen: 'photos', id: project.id });
      },
      onOpen: (id, done) => go({ screen: done ? 'view' : 'photos', id }),
    });
    return;
  }

  const { id } = route;
  if (current?.id !== id) {
    root.innerHTML = '<main class="page"><p class="status" role="status">Figur wird geöffnet …</p></main>';
    const loaded = await loadProject(id).catch((error) => {
      alert(`Die Figur lässt sich nicht öffnen: ${errorText(error)}`);
      return null;
    });
    if (thisVisit !== visit) return;
    if (!loaded) return go({ screen: 'start' }, true);
    current = loaded;
  }
  cleanup = showProjectScreen(availableScreen(route.screen, current), current);
}

/** Fehlt etwas (z. B. nach geänderten Fotos), geht es beim nötigen Schritt weiter */
function availableScreen(wanted: ProjectScreen, project: Project): ProjectScreen {
  if (!project.aligned) return 'photos';
  if (wanted === 'solve' && !project.mask) return 'mask';
  if (wanted === 'view' && !project.figure) return project.mask ? 'mask' : 'lights';
  return wanted;
}

function showProjectScreen(screen: ProjectScreen, project: Project): Cleanup {
  const { id } = project;
  switch (screen) {
    case 'photos':
      return showPhotosScreen(root, project, () => go({ screen: 'lights', id }));
    case 'lights':
      return showLightsScreen(root, project, () => go({ screen: 'mask', id }));
    case 'mask':
      return showMaskScreen(root, project, () => go({ screen: 'solve', id }));
    case 'solve':
      return showSolveScreen(root, project, () => go({ screen: 'view', id }, true));
    case 'view':
      return showLightScreen(root, project.figure!, {
        original: brightestImage(project.photos.map((photo) => photo.rgba)),
        name: project.name,
        onEdit: () => go({ screen: 'photos', id }),
      });
  }
}

window.addEventListener('popstate', (event) => render((event.state as Route) ?? { screen: 'start' }));
render((history.state as Route) ?? { screen: 'start' });
