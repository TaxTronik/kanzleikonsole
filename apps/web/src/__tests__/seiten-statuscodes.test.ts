// =============================================================================
// Struktur-Guardrail: `notFound()` im Portal und in der Prüferansicht ergibt
// HTTP 404 (E3, Prüfbericht K-T14 und K-R04).
//
// Ein `loading.tsx` legt eine Suspense-Grenze um alles unterhalb seines
// Layouts. Next streamt dann zuerst die Hülle mit dem Platzhalter; Status 200
// und Kopfzeilen sind gesendet, bevor eine Seite oder ein inneres Layout
// `notFound()` ruft. Die Nicht-gefunden-Seite erscheint dann im Strom, aber mit
// 200 (Befund 4 des Ursprungsberichts, `portal/(protected)/loading.tsx`).
// Deshalb gibt es unter `app/portal` und oberhalb sowie unterhalb von
// `app/staff/pruefer` kein `loading.tsx` (der Portal-Platzhalter aus Review-Befund
// P-07 ist mit E3 entfallen). Für den Staff-Bereich `(protected)` gilt das nicht
// (eigener, offener Punkt im Prüfbericht E3).
//
// Den tatsächlichen Status prüft `apps/e2e/tests/28-statuscodes.spec.ts` gegen
// den laufenden Server.
// =============================================================================

import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

function dateienUnter(verzeichnis: string, name: string): string[] {
  const treffer: string[] = [];
  for (const eintrag of readdirSync(verzeichnis)) {
    const pfad = join(verzeichnis, eintrag);
    if (statSync(pfad).isDirectory()) treffer.push(...dateienUnter(pfad, name));
    else if (eintrag === name) treffer.push(relative(APP_DIR, pfad).replace(/\\/g, '/'));
  }
  return treffer;
}

describe('notFound() ergibt 404: keine Suspense-Grenze aus loading.tsx', () => {
  it('im ganzen Portal kein loading.tsx', () => {
    expect(dateienUnter(join(APP_DIR, 'portal'), 'loading.tsx')).toEqual([]);
  });

  it('in der Prüferansicht und auf dem Weg dorthin kein loading.tsx', () => {
    expect(dateienUnter(join(APP_DIR, 'staff', 'pruefer'), 'loading.tsx')).toEqual([]);
    for (const oben of ['loading.tsx', 'staff/loading.tsx']) {
      expect(existsSync(join(APP_DIR, oben)), oben).toBe(false);
    }
  });
});
