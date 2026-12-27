'use client';

// =============================================================================
// Angezeigter Mandant für taxone im Portal (lib/shown-client.ts, K-N01).
// Fachkatalog: FIBU-PORTAL-001, ACCESS-TENANT-RLS-001
//
// Dass Seite und Portal-Layout dasselbe Profil meinen, prüft wie auf jeder
// Portalseite `portalPage` (components/portal-page.tsx); hier steht nur, was
// taxone zusätzlich braucht.
//
// Die Oberfläche aus @taxone/ui kennt keinen Mandanten: Sie ruft die Server
// Actions als Funktionen auf und baut die Adressen der Routen aus
// `apiBasePath`. Diese Hülle ergänzt beides um den Mandanten, den das
// Portal-Layout anzeigt; der Server vergleicht ihn mit der Sitzung.
//
// Der Beleg-Editor hält angefangene Eingaben im Browser, und zwar je Belegart,
// nicht je Mandant. Nach einem Profilwechsel räumt sie das Portal-Layout
// (components/browser-data.tsx). Offen bleibt dabei die Zurück-Taste: Seite und
// Layout aus dem Router-Cache passen zueinander, stammen aber beide aus der Zeit
// vor dem Wechsel. Ein Editor läse dort den Stand des anderen Mandanten und
// überschriebe ihn. Dann steht auch hier der Hinweis zum Neuladen.
//
// Ein schon offener Editor behält nach einem Wechsel im anderen Tab seine
// Eingaben, legt sie aber nicht mehr ab, auch nicht nach dem Rückwechsel. Speichern
// lehnt der Server ab, solange das andere Profil gilt; nach dem Rückwechsel geht es
// wieder. `TaxoneEditor` nennt der Person den Weg, der gerade hilft.
//
// Ist die Anmeldung abgelaufen, leitet der Proxy die Aktion zur Anmeldeseite um, und
// Next lehnt den Aufruf ab. @taxone/ui hält das für eine abgebrochene Verbindung;
// `binde` fragt deshalb nach und nennt die abgelaufene Anmeldung. `signedOut` hält die
// Ansicht davon ab, danach neu zu laden: Das führte zur Anmeldeseite, ohne die Meldung.
// Dasselbe gilt, wenn die Sitzung auf einem anderen Gerät beendet wurde: Das Cookie ist noch
// da, der Proxy leitet nicht um, und die Aktion antwortet mit NOT_SIGNED_IN.
// =============================================================================

import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from 'react';
import { unstable_rethrow } from 'next/navigation';
import { DocumentEditor, TaxoneProvider, type TaxoneHints } from '@taxone/ui';
import {
  ProfileSwitchedNotice,
  useShownClientId,
  useShownContactId,
} from '@/components/shown-client';
import { BROWSER_OWNER_KEY, takenOverByOtherTab } from '@/lib/browser-data';
import { NOT_SIGNED_IN, PROFILE_SWITCHED } from '@/lib/shown-client';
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

const ABGEMELDET =
  'Ihre Anmeldung ist abgelaufen. Melden Sie sich in einem anderen Tab neu an, und versuchen Sie es hier dann noch einmal.';

/** Leitet das Portal diese Seite zur Anmeldung um? Ohne Antwort offen, also nein. */
async function abgemeldet(): Promise<boolean> {
  try {
    const { redirected, url } = await fetch(window.location.href, {
      method: 'HEAD',
      cache: 'no-store',
    });
    return redirected && new URL(url).pathname === '/portal/login';
  } catch {
    return false;
  }
}

const ANMELDUNG_FEHLT = { ok: false, error: ABGEMELDET, signedOut: true };

function binde(wert: unknown, shownClientId: string): unknown {
  if (typeof wert !== 'function') return wert;
  return async (...argumente: unknown[]) => {
    try {
      const ergebnis = (await wert(shownClientId, ...argumente)) as { error?: string } | undefined;
      return ergebnis?.error === NOT_SIGNED_IN ? ANMELDUNG_FEHLT : ergebnis;
    } catch (fehler) {
      unstable_rethrow(fehler);
      if (await abgemeldet()) return ANMELDUNG_FEHLT;
      throw fehler;
    }
  };
}

function bindeAlle(werte: object, shownClientId: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(werte).map(([name, wert]) => [name, binde(wert, shownClientId)]),
  );
}

type TaxoneAnsichtProps<P> = { ansicht: ComponentType<P> } & AnsichtProps<P>;

/**
 * Eine Ansicht aus @taxone/ui im Portal, auch ohne Aktionen. Die Seite gibt die
 * Aktionen unverändert weiter (`_aktionen/`); hier kommt der angezeigte Mandant
 * als erstes Argument jeder Aktion dazu.
 */
export function TaxoneAnsicht<P extends object>(eingang: TaxoneAnsichtProps<P>): ReactNode {
  const { ansicht: Ansicht } = eingang;
  const mandant = useShownClientId();
  const kontakt = useShownContactId();
  // Nur beim Öffnen: Eine schon offene Ansicht behält ihre Eingaben, auch wenn
  // ein anderer Tab wechselt; Speichern lehnt dann der Server ab.
  const [veraltet] = useState(() => kontakt !== undefined && takenOverByOtherTab(kontakt));
  const props = useMemo(() => {
    const { ansicht: _ansicht, ...rest } = eingang as Record<string, unknown>;
    const gebunden = bindeAlle(rest, mandant);
    for (const name of ['actions', 'setupActions']) {
      if (rest[name]) gebunden[name] = bindeAlle(rest[name], mandant);
    }
    return gebunden as P;
  }, [eingang, mandant]);
  if (veraltet) return <ProfileSwitchedNotice />;
  return <Ansicht {...props} />;
}

/**
 * Statt PROFILE_SWITCHED: Beim Neuladen gingen die Eingaben des Editors verloren. Die Meldung
 * bleibt bis zum nächsten Speichern stehen und muss auch nach dem Rückwechsel stimmen.
 */
const NICHT_GESPEICHERT =
  'Beim Speichern war ein anderes Mandantenprofil angemeldet. Es wurde nichts gespeichert. Speichern Sie noch einmal, sobald das Profil dieses Belegs wieder angemeldet ist; dazu wechseln Sie im anderen Tab zurück.';

function mitEditorabsage<T extends object>(aktionen: T): T {
  return Object.fromEntries(
    Object.entries(aktionen).map(([name, aktion]) => [
      name,
      async (...argumente: unknown[]) => {
        const ergebnis = (await aktion(...argumente)) as { ok?: boolean; error?: string };
        return ergebnis?.ok === false && ergebnis.error === PROFILE_SWITCHED
          ? { ...ergebnis, error: NICHT_GESPEICHERT }
          : ergebnis;
      },
    ]),
  ) as T;
}

/**
 * Beleg-Editor im Portal. Hat ein anderer Tab das Profil gewechselt oder sich
 * abgemeldet, hält `stopForeignEditors` (lib/browser-data.ts) die Ablage dieses
 * Editors an; derselbe Vergleich zeigt hier den Hinweis.
 */
export function TaxoneEditor(props: AnsichtProps<ComponentProps<typeof DocumentEditor>>) {
  const kontakt = useShownContactId();
  const actions = useMemo(() => mitEditorabsage(props.actions), [props.actions]);
  const [ablage, setAblage] = useState<'an' | 'gewechselt' | 'zurueck'>('an');
  useEffect(() => {
    if (kontakt === undefined) return;
    const pruefe = (event: StorageEvent) => {
      if (event.key !== null && event.key !== BROWSER_OWNER_KEY) return;
      const gewechselt = takenOverByOtherTab(kontakt);
      setAblage((bisher) => {
        if (gewechselt) return 'gewechselt';
        return bisher === 'an' ? 'an' : 'zurueck';
      });
    };
    window.addEventListener('storage', pruefe);
    return () => window.removeEventListener('storage', pruefe);
  }, [kontakt]);
  return (
    <>
      {ablage !== 'an' ? (
        <p className="alert-warning mx-4 mt-4 leading-relaxed" role="status">
          {ablage === 'gewechselt'
            ? 'In einem anderen Tab wurde das Mandantenprofil gewechselt oder das Portal abgemeldet. Speichern ist hier erst wieder möglich, wenn das Profil dieses Belegs angemeldet ist: Wechseln Sie im anderen Tab zurück oder melden Sie sich dort neu an, und speichern Sie dann hier. Laden Sie diese Seite vorher nicht neu: '
            : 'Das Mandantenprofil dieses Belegs ist wieder angemeldet. Speichern Sie den Beleg jetzt als Entwurf: '}
          Ihre Eingaben stehen noch hier, gehen beim Verlassen der Seite aber verloren.
        </p>
      ) : null}
      <TaxoneAnsicht ansicht={DocumentEditor} {...props} actions={actions} />
    </>
  );
}

type ProviderProps = Omit<ComponentProps<typeof TaxoneProvider>, 'apiBasePath' | 'hints'> & {
  hints: Pick<TaxoneHints, 'dismissed'> & { dismiss: MitMandant<TaxoneHints['dismiss']> };
};

/** `TaxoneProvider` mit den Routen und Hinweisen des angezeigten Mandanten. */
export function TaxonePortalProvider({ hints, ...props }: ProviderProps) {
  const mandant = useShownClientId();
  const { dismissed, dismiss } = hints;
  const gebunden = useMemo(
    () => ({ dismissed, dismiss: (id: string) => dismiss(mandant, id) }),
    [dismissed, dismiss, mandant],
  );
  return <TaxoneProvider {...props} apiBasePath={taxonePortalApi(mandant)} hints={gebunden} />;
}
