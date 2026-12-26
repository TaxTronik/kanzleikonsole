// =============================================================================
// Hinweise der Übersicht: fehlende Umsatzsteuerjahre, Gestattungen ohne Nachweis, Stand
// der Prüfkette
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-UNIT-001, FIBU-USTVA-001,
// FIBU-AUDIT-TRAIL-001 (ungeprüfte Entwürfe)
//
// Ohne Umsatzsteuerjahr rechnet fibu keine Voranmeldungen; ihre Fristen fehlen dann
// in der Liste, ohne dass man es ihr ansieht. Der Hinweis führt zur Anlage.
//
// Die Prüfkette prüft fibu täglich. Eine ungültige oder nicht prüfbare Kette sperrt
// nichts; den Satz dazu (`note`) liefert der Dienst mit seiner erfolgreichen Antwort.
// =============================================================================

import type { UebersichtAntwortSchema } from '@taxtronik/fibu-contract';
import { zeitpunktBerlin } from '@taxtronik/fibu-contract/anzeige';
import Link from 'next/link';
import type { z } from 'zod';
import { fibuHref } from './pfade';

type Uebersicht = z.output<typeof UebersichtAntwortSchema>;

/** Einstellungen mit dem Formular „Umsatzsteuerjahr“ für ein bestimmtes Jahr. */
export function umsatzsteuerjahrHref(clientId: string, jahr: number): string {
  return fibuHref(clientId, `einstellungen?ustjahr=${String(jahr)}#umsatzsteuerjahre`);
}

/** „2026“, „2026 und 2027“. */
export function jahresliste(jahre: readonly number[]): string {
  return jahre.length < 2
    ? jahre.join('')
    : `${jahre.slice(0, -1).join(', ')} und ${String(jahre.at(-1))}`;
}

export function FehlendeUmsatzsteuerjahre({
  clientId,
  jahre,
  darfVerwalten,
}: {
  clientId: string;
  jahre: readonly number[] | undefined;
  darfVerwalten: boolean;
}) {
  if (!jahre || jahre.length === 0) return null;
  return (
    <section className="alert-warning mb-3 space-y-2" aria-label="Fehlende Umsatzsteuerjahre">
      <p>
        Für {jahresliste(jahre)} ist kein Umsatzsteuerjahr angelegt. In dieser Liste fehlen deshalb
        die Fristen der Voranmeldungen und der Sondervorauszahlung.
      </p>
      {darfVerwalten ? (
        <ul className="space-y-1">
          {jahre.map((jahr) => (
            <li key={jahr}>
              <Link className="underline" href={umsatzsteuerjahrHref(clientId, jahr)}>
                Umsatzsteuerjahr {jahr} anlegen
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>Anlegen darf es, wer das Recht „Verwalten“ hat.</p>
      )}
    </section>
  );
}

/** Gestattungen der Ist-Versteuerung ohne Nachweis; sie sperren das Festschreiben. */
export function GestattungOhneNachweis({
  clientId,
  anzahl = 0,
}: {
  clientId: string;
  anzahl: number | undefined;
}) {
  if (anzahl === 0) return null;
  return (
    <p className="alert-warning-sm" role="status">
      {anzahl === 1
        ? 'Bei einer Gestattung der Ist-Versteuerung fehlt der Nachweis.'
        : `Bei ${String(anzahl)} Gestattungen der Ist-Versteuerung fehlt der Nachweis.`}{' '}
      Umsätze in ihrem Zeitraum lassen sich erst festschreiben, wenn er in der Finanzbuchführung
      ergänzt ist.{' '}
      <Link className="underline" href={fibuHref(clientId, 'steuern')}>
        Zur Ist-Versteuerung
      </Link>
    </p>
  );
}

/** Ungültige oder nicht prüfbare Prüfkette, über den Kennzahlen. */
export function PruefketteGestoert({
  clientId,
  stand,
}: {
  clientId: string;
  stand: Uebersicht['auditTrail'];
}) {
  if (stand === null || stand.valid) return null;
  return (
    <section className="alert-error space-y-2" role="alert" aria-label="Prüfkette">
      <p>
        {stand.note ??
          'Die Prüfkette des Mandanten ist ungültig oder lässt sich nicht vollständig prüfen.'}
      </p>
      <p>
        Geprüft am {zeitpunktBerlin(stand.checkedAt)}. Gesperrt ist dadurch nichts; Exporte und neu
        berechnete Entwürfe tragen den Hinweis ebenfalls. Bitte informieren Sie die Leitung und die
        Systembetreuung.{' '}
        <Link className="underline" href={fibuHref(clientId, 'pruefung')}>
          Zur Prüfung
        </Link>
      </p>
    </section>
  );
}

/** Stand der täglichen Prüfung am Fuß der Übersicht. */
export function PruefketteStand({ stand }: { stand: Uebersicht['auditTrail'] }) {
  if (stand !== null && !stand.valid) return null;
  return (
    <p className="text-xs text-muted">
      {stand === null
        ? 'Die Prüfkette dieses Mandanten wurde noch nicht geprüft; das geschieht täglich.'
        : `Prüfkette zuletzt geprüft am ${zeitpunktBerlin(stand.checkedAt)}: ohne Abweichung.`}
    </p>
  );
}
