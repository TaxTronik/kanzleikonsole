'use client';

// =============================================================================
// Angezeigter Mandant für taxone im Portal (lib/shown-client.ts, K-N01).
// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
//
// Die Oberfläche aus @taxone/ui kennt keinen Mandanten: Sie ruft die Server
// Actions als Funktionen auf und baut die Adressen der Routen aus
// `apiBasePath`. Diese Hülle ergänzt beides um den Mandanten, den das
// Portal-Layout anzeigt; der Server vergleicht ihn mit der Sitzung.
//
// Der Wert kommt aus dem Kontext des Layouts und nicht aus der Seite: Wechselt
// die Person das Profil in einem anderen Tab, rendert Next bei der nächsten
// Navigation nur die Seite neu (schon für den neuen Mandanten), das Layout mit
// dem Namen des früheren bleibt stehen. An die Seite gebundene Aktionen
// schrieben dann beim neuen Mandanten, obwohl der frühere darübersteht.
// =============================================================================

import { useEffect, useMemo, type ComponentProps, type ComponentType } from 'react';
import { clearEditorStashes, TaxoneProvider, type TaxoneHints } from '@taxone/ui';
import { useShownClientId } from '@/components/shown-client';
import { taxonePortalApi } from '@/server/fibu/taxone/pfade';

/** Server Action: der angezeigte Mandant vor den Argumenten der Oberfläche. */
type MitMandant<F> = F extends (...argumente: infer A) => infer R
  ? (shownClientId: string, ...argumente: A) => R
  : F;
type Aktionen<T> = { [K in keyof T]: MitMandant<T[K]> };

/** Props einer Ansicht; Funktionen stehen einzeln oder in `actions`/`setupActions`. */
type AnsichtProps<P> = {
  [K in keyof P]: K extends 'actions' | 'setupActions' ? Aktionen<P[K]> : MitMandant<P[K]>;
};

function binde(wert: unknown, shownClientId: string): unknown {
  if (typeof wert !== 'function') return wert;
  return (...argumente: unknown[]) => wert(shownClientId, ...argumente) as unknown;
}

function bindeAlle(werte: object, shownClientId: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(werte).map(([name, wert]) => [name, binde(wert, shownClientId)]),
  );
}

/** Mandant der angefangenen Stände des Beleg-Editors in diesem Browser. */
const STAND_MANDANT = 'taxone-portal-mandant';

/**
 * Der Beleg-Editor hält angefangene Eingaben im Browser, und zwar je Belegart,
 * nicht je Mandant. Ohne Trennung stünden Text und Positionen des einen
 * Mandanten nach dem Profilwechsel in der neuen Rechnung des anderen. Beim
 * ersten Aufruf für einen anderen Mandanten fallen sie deshalb weg, wie beim
 * Abmelden; offene Editoren in anderen Tabs legen danach nichts mehr ab.
 *
 * Als Geschwister VOR der Ansicht: Effekte laufen in Baumreihenfolge, das
 * Aufräumen also nach dem Ablegen des verlassenen und vor dem Lesen des neuen
 * Editors.
 */
function StaendeJeMandant({ mandant }: { mandant: string }): null {
  useEffect(() => {
    try {
      if (window.localStorage.getItem(STAND_MANDANT) !== mandant) {
        clearEditorStashes();
        window.localStorage.setItem(STAND_MANDANT, mandant);
      }
    } catch {
      // Gesperrter Speicher: Dann hält auch der Editor nichts fest.
    }
    const beiWechsel = (ereignis: StorageEvent) => {
      if (ereignis.key === STAND_MANDANT && ereignis.newValue !== mandant) clearEditorStashes();
    };
    window.addEventListener('storage', beiWechsel);
    return () => window.removeEventListener('storage', beiWechsel);
  }, [mandant]);
  return null;
}

/**
 * Eine Ansicht aus @taxone/ui mit Server Actions der Mandantin. Die Seite gibt
 * die Aktionen unverändert weiter (`_aktionen/`); hier kommt der angezeigte
 * Mandant als erstes Argument dazu.
 */
export function TaxoneAnsicht<P extends object>(
  eingang: { ansicht: ComponentType<P> } & AnsichtProps<P>,
) {
  const shownClientId = useShownClientId();
  const props = useMemo(() => {
    const { ansicht: _ansicht, ...rest } = eingang as Record<string, unknown>;
    const gebunden = bindeAlle(rest, shownClientId);
    for (const name of ['actions', 'setupActions']) {
      if (rest[name]) gebunden[name] = bindeAlle(rest[name], shownClientId);
    }
    return gebunden as P;
  }, [eingang, shownClientId]);
  const Ansicht = eingang.ansicht;
  return (
    <>
      <StaendeJeMandant mandant={shownClientId} />
      <Ansicht {...props} />
    </>
  );
}

type ProviderProps = Omit<ComponentProps<typeof TaxoneProvider>, 'apiBasePath' | 'hints'> & {
  hints: Pick<TaxoneHints, 'dismissed'> & { dismiss: MitMandant<TaxoneHints['dismiss']> };
};

/** `TaxoneProvider` mit den Routen und Hinweisen des angezeigten Mandanten. */
export function TaxonePortalProvider({ hints, ...props }: ProviderProps) {
  const shownClientId = useShownClientId();
  const { dismissed, dismiss } = hints;
  const gebunden = useMemo(
    () => ({ dismissed, dismiss: (id: string) => dismiss(shownClientId, id) }),
    [dismissed, dismiss, shownClientId],
  );
  return (
    <TaxoneProvider {...props} apiBasePath={taxonePortalApi(shownClientId)} hints={gebunden} />
  );
}
