/** Räumt einen Bildschirm auf, bevor der nächste erscheint */
export type Cleanup = () => void;

export function finder(root: HTMLElement) {
  return <T extends HTMLElement = HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Element fehlt: ${selector}`);
    return element;
  };
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Ersetzt den Inhalt durch eine Liste von Hinweisen; ohne Hinweise verschwindet sie */
export function showWarnings(list: HTMLElement, warnings: string[]): void {
  list.hidden = warnings.length === 0;
  list.replaceChildren(
    ...warnings.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
}

/** Schalter mit mehreren Knöpfen, von denen genau einer aktiv ist */
export function markPressed(buttons: Iterable<HTMLButtonElement>, active: (button: HTMLButtonElement) => boolean): void {
  for (const button of buttons) button.setAttribute('aria-pressed', String(active(button)));
}
