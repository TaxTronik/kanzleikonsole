// =============================================================================
// Suite der Kanzlei, in der einzelne Schritte im Portal stattfinden.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Erster Import der Suite. Ohne Weiteres läuft alles als Kanzleiprozess (taxtronik_app). Als
// Portalprozess (taxtronik_portal) laufen `imPortalprozess(…)` und jedes Modul, das die Suite
// so ersetzt:
//   vi.mock('@/app/portal/(protected)/bwa/page', (laden) => portalmodul(laden));
// =============================================================================

import { imPortalprozess, kanzleiAlsVorgabe } from './portalprozess';

export { imKanzleiprozess, imPortalprozess } from './portalprozess';

kanzleiAlsVorgabe();

/** Das echte Modul; jeder Aufruf einer seiner Funktionen läuft als Portalprozess. */
export async function portalmodul(
  laden: () => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(await laden()).map(([name, wert]) => [
      name,
      typeof wert === 'function' && !/^class\b/.test(String(wert))
        ? (...args: unknown[]) => imPortalprozess(async () => await wert(...args))
        : wert,
    ]),
  );
}
