// Optionen eines Auswahlfelds als Text: eine je Zeile, `wert` oder `wert=Anzeige`.
// Gemeinsam für eigene Mandantenfelder und Formularvorlagen. Die Editoren führen
// den eingegebenen Text und zerlegen ihn erst beim Speichern; sonst verschwinden
// Zeilenumbruch und Leerzeichen, während jemand tippt.

export interface AuswahlOption {
  value: string;
  label: string;
}

/** Gespeicherte Optionen (JSON): je Eintrag ein Text oder `{ value, label }`. */
export function readOptions(gespeichert: unknown): AuswahlOption[] {
  if (!Array.isArray(gespeichert)) return [];
  return gespeichert.flatMap((eintrag: unknown) => {
    const { value, label } =
      typeof eintrag === 'string'
        ? { value: eintrag, label: eintrag }
        : ((eintrag ?? {}) as { value?: unknown; label?: unknown });
    if (typeof value !== 'string') return [];
    return [{ value, label: typeof label === 'string' ? label : value }];
  });
}

export function parseOptions(text: string): AuswahlOption[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const idx = l.indexOf('=');
      if (idx < 0) return { value: l, label: l };
      return { value: l.slice(0, idx).trim(), label: l.slice(idx + 1).trim() };
    });
}

/** Gegenstück zu `parseOptions`; unvollständige Einträge der Datenbank entfallen. */
export function optionsToText(optionen: unknown): string {
  if (!Array.isArray(optionen)) return '';
  return optionen
    .map((o) => {
      if (typeof o !== 'object' || o === null) return '';
      const r = o as { value?: unknown; label?: unknown };
      const v = String(r.value ?? '');
      const l = String(r.label ?? r.value ?? '');
      return v === l ? v : `${v}=${l}`;
    })
    .filter(Boolean)
    .join('\n');
}
