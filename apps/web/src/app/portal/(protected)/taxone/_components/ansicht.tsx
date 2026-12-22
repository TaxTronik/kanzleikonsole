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
//
// Umgekehrt dürfen die Daten einer solchen Seite nicht unter dem Namen des
// früheren stehen: Nach einem Rückwechsel im anderen Tab passten Layout und
// Sitzung wieder zusammen, und das Formular schriebe die Angaben des einen
// Mandanten beim anderen. Seite und taxone-Layout nennen deshalb den Mandanten,
// für den sie gerendert sind (`mandant`); weicht er vom Portal-Layout ab, steht
// statt der Ansicht der Hinweis zum Neuladen.
// =============================================================================

import { useEffect, useMemo, useState, type ComponentProps, type ComponentType } from 'react';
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

/** Statt der Ansicht, wenn Seite, Layout und Browser nicht denselben Mandanten meinen. */
function ProfilGewechselt() {
  return (
    <div className="tx1-page tx1-page-narrow">
      <div className="alert-warning leading-relaxed" role="status">
        <p className="font-semibold">Mandantenprofil gewechselt</p>
        <p>
          Das Mandantenprofil wurde inzwischen gewechselt. Bitte laden Sie die Seite neu, damit alle
          Angaben zum selben Mandanten gehören.
        </p>
        <button
          type="button"
          className="btn-secondary mt-3"
          onClick={() => window.location.reload()}
        >
          Seite neu laden
        </button>
      </div>
    </div>
  );
}

/** Mandant der angefangenen Stände des Beleg-Editors in diesem Browser. */
const STAND_MANDANT = 'taxone-portal-mandant';

/**
 * Mandant, für den dieser Tab die Stände zuletzt geführt hat; leer nach jedem
 * Neuladen. Gesetzt nur in Effekten, auf dem Server also nie.
 */
let standDesTabs: string | null = null;

/**
 * Der Tab hat die Stände schon für `mandant` geführt, seitdem hat sie ein
 * anderer Tab für einen anderen Mandanten übernommen. So kommt eine Seite aus
 * dem Router-Cache zurück (Zurück-Taste): Sie passt noch zum Layout, aber beide
 * stammen aus der Zeit vor dem Wechsel.
 */
function andererTabUebernahm(mandant: string): boolean {
  if (standDesTabs !== mandant) return false;
  try {
    const stand = window.localStorage.getItem(STAND_MANDANT);
    return stand !== null && stand !== mandant;
  } catch {
    return false;
  }
}

/**
 * Der Beleg-Editor hält angefangene Eingaben im Browser, und zwar je Belegart,
 * nicht je Mandant. Ohne Trennung stünden Text und Positionen des einen
 * Mandanten nach dem Profilwechsel in der neuen Rechnung des anderen. Beim
 * ersten Aufruf für einen anderen Mandanten fallen sie deshalb weg, wie beim
 * Abmelden; offene Editoren in anderen Tabs legen danach nichts mehr ab. Ein
 * veralteter Tab kommt nicht bis hierher und lässt die Stände stehen.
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
      standDesTabs = mandant;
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

type TaxoneAnsichtProps<P> = {
  ansicht: ComponentType<P>;
  /** Mandant, für den die Seite gerendert ist (`seite.mandantId`). */
  mandant: string;
} & AnsichtProps<P>;

/**
 * Eine Ansicht aus @taxone/ui im Portal, auch ohne Aktionen. Die Seite gibt
 * ihren Mandanten und die Aktionen unverändert weiter (`_aktionen/`); hier kommt
 * der angezeigte Mandant als erstes Argument jeder Aktion dazu.
 */
export function TaxoneAnsicht<P extends object>(eingang: TaxoneAnsichtProps<P>) {
  if (eingang.mandant !== useShownClientId()) return <ProfilGewechselt />;
  return <PassendeAnsicht {...eingang} />;
}

/** Seite und Layout gehören zum selben Mandanten. */
function PassendeAnsicht<P extends object>(eingang: TaxoneAnsichtProps<P>) {
  const { ansicht: Ansicht, mandant } = eingang;
  // Nur beim Öffnen: Eine schon offene Ansicht behält ihre Eingaben, auch wenn
  // ein anderer Tab wechselt; Speichern lehnt dann der Server ab.
  const [veraltet] = useState(() => andererTabUebernahm(mandant));
  const props = useMemo(() => {
    const { ansicht: _ansicht, mandant: _mandant, ...rest } = eingang as Record<string, unknown>;
    const gebunden = bindeAlle(rest, mandant);
    for (const name of ['actions', 'setupActions']) {
      if (rest[name]) gebunden[name] = bindeAlle(rest[name], mandant);
    }
    return gebunden as P;
  }, [eingang, mandant]);
  if (veraltet) return <ProfilGewechselt />;
  return (
    <>
      <StaendeJeMandant mandant={mandant} />
      <Ansicht {...props} />
    </>
  );
}

type ProviderProps = Omit<ComponentProps<typeof TaxoneProvider>, 'apiBasePath' | 'hints'> & {
  /** Mandant, für den das taxone-Layout gerendert ist (`seite.mandantId`). */
  mandant: string;
  hints: Pick<TaxoneHints, 'dismissed'> & { dismiss: MitMandant<TaxoneHints['dismiss']> };
};

/** `TaxoneProvider` mit den Routen und Hinweisen des angezeigten Mandanten. */
export function TaxonePortalProvider({ mandant, hints, ...props }: ProviderProps) {
  const shownClientId = useShownClientId();
  const { dismissed, dismiss } = hints;
  const gebunden = useMemo(
    () => ({ dismissed, dismiss: (id: string) => dismiss(shownClientId, id) }),
    [dismissed, dismiss, shownClientId],
  );
  if (mandant !== shownClientId) return <ProfilGewechselt />;
  return (
    <TaxoneProvider {...props} apiBasePath={taxonePortalApi(shownClientId)} hints={gebunden} />
  );
}
