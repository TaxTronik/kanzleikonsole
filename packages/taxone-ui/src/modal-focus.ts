/**
 * Fokus in Blättern und Dialogen, die über der Seite liegen (`aria-modal`):
 * Tab bleibt darin, und beim Schließen kehrt der Fokus dorthin zurück, wo er
 * vor dem Öffnen war (etwa auf den Knopf, der geöffnet hat). Ohne das stünde er
 * danach auf `body`, und Tab liefe in die Seite dahinter.
 */

const CANDIDATES =
  'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable="true"]';

/** Was in `container` mit Tab erreichbar ist: ohne Deaktiviertes, Ausgeblendetes und `tabindex="-1"`. */
function tabbables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(CANDIDATES)).filter(
    (element) =>
      element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0,
  );
}

/**
 * Für den keydown-Handler eines offenen Blatts: Tab am letzten Element springt
 * zum ersten, Umschalt+Tab am ersten zum letzten. Steht der Fokus außerhalb
 * (etwa weil ein Knopf gerade deaktiviert wurde), holt Tab ihn zurück.
 */
export function keepTabInside(container: HTMLElement | null, event: KeyboardEvent): void {
  if (event.key !== 'Tab' || !container) return;
  const items = tabbables(container);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    event.preventDefault();
    container.focus({ preventScroll: true });
    return;
  }
  const active = document.activeElement;
  const inside = active instanceof Node && active !== container && container.contains(active);
  if (event.shiftKey ? !inside || active === first : !inside || active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Das Element mit dem Fokus, wenn es außerhalb von `container` liegt; sonst `null`. */
export function focusOutside(container: HTMLElement | null): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  return container?.contains(active) ? null : active;
}

/** Gibt den Fokus zurück, ohne die Seite zu rollen. Ein inzwischen entferntes Element wird übergangen. */
export function returnFocus(element: Element | null): void {
  if (element instanceof HTMLElement && element !== document.body && element.isConnected) {
    element.focus({ preventScroll: true });
  }
}
