/**
 * Tippt gerade jemand in ein Eingabefeld? Dann lädt sich die Seite nicht von selbst neu:
 * Offene Formulare und Dialoge würden gestört, und nach einem Update der Anwendung lädt
 * Next die Seite dabei vollständig neu.
 */
export function isUserTyping(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = (active.tagName ?? '').toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    (active as HTMLElement).isContentEditable
  );
}
