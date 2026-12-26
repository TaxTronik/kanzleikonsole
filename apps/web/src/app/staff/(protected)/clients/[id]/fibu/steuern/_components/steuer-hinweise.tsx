// =============================================================================
// Hinweise zu Voranmeldungen und Steuerübersicht
// Fachkatalog: FIBU-DIENST-001; im Dienst FIBU-USTVA-001 (ungeprüfte Entwürfe)
//
// - Überholte Fassung (`entriesSinceCutoff`, FP-S1-N05): seit der Berechnung
//   festgeschriebene oder durch eine geänderte Gestattung der Ist-Versteuerung
//   verschobene Buchungen (`entriesMovedSinceCutoff`), oder die Gestattung endete
//   (`cashVatEndedSinceCutoff`); kein Prüfvermerk und kein ELSTER bis zur
//   Neuberechnung. Die Sondervorauszahlung bleibt übermittelbar, wenn sich das Vorjahr
//   ändert; dort nur ein Hinweis.
// - Nicht festgeschriebene Transaktionen (`unpostedTransactions`, FP-S2-N02): Hinweis,
//   keine Sperre. Ob und in welchem Zeitraum eine zählt, steht erst mit ihrer Buchung
//   fest; der Buchungstag des Kontos ist nur ein Anhaltspunkt.
// - Entwürfe einer früheren Einstellung (`otherDrafts`, FP-A1-05): fehlen nach einem
//   Wechsel des Voranmeldungszeitraums in der Liste, sind aber weiter da.
// =============================================================================

import Link from 'next/link';
import type {
  SteuerUebersichtAntwortSchema,
  VoranmeldungenAntwortSchema,
} from '@taxtronik/fibu-contract';
import { SNAPSHOT_STATUS, zustand } from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { fmtNumber } from '@/lib/fmt';
import { transaktionen } from '../../_components/free-transactions';
import { fibuHref } from '../../_components/pfade';
import { umsatzsteuerjahrHref } from '../../_components/uebersicht-hinweise';
import { mitSondervorauszahlung } from '../../_components/umsatzsteuerjahr';
import type { SeitDerBerechnung } from './vat-return-state';
import { abgabeBezeichnung } from './vorgaben';

type Voranmeldungen = z.output<typeof VoranmeldungenAntwortSchema>;
type SteuerUebersicht = z.output<typeof SteuerUebersichtAntwortSchema>;
export type OffeneUmsaetze = NonNullable<SteuerUebersicht['unpostedTransactions']>;

/** „1 Buchung“, „1.200 Buchungen“. */
function buchungen(zahl: number): string {
  return `${fmtNumber(zahl)} Buchung${zahl === 1 ? '' : 'en'}`;
}

/** Neu festgeschriebene und nur verschobene Buchungen einer Fassung. */
function zahlen(fassung: SeitDerBerechnung): { neu: number; verschoben: number } {
  const gesamt = fassung.entriesSinceCutoff ?? 0;
  const verschoben = Math.min(fassung.entriesMovedSinceCutoff ?? 0, gesamt);
  return { neu: gesamt - verschoben, verschoben };
}

/** Kurzform in der Zeile eines Zeitraums. */
export function ueberholtKurz(fassung: SeitDerBerechnung): string {
  const { neu, verschoben } = zahlen(fassung);
  const gruende = [
    ...(neu > 0 ? [`${buchungen(neu)} seit der Berechnung`] : []),
    ...(verschoben > 0 ? [`${buchungen(verschoben)} durch geänderte Gestattung verschoben`] : []),
    ...(fassung.cashVatEndedSinceCutoff ? ['Gestattung der Ist-Versteuerung beendet'] : []),
  ];
  return `überholt, bitte neu berechnen (${gruende.join(', ')})`;
}

/** Sondervorauszahlung: Das Vorjahr, aus dem sie gerechnet ist, hat sich geändert. */
export function vorjahrGeaendertText(zahl: number): string {
  return `Vorjahr seit der Berechnung geändert (${buchungen(zahl)}), Neuberechnung prüfen`;
}

/** Oben im Detail: warum die Fassung nicht mehr gilt und ob ihre Werte noch stimmen. */
export function UeberholteFassung({ fassung }: { fassung: SeitDerBerechnung }) {
  const { neu, verschoben } = zahlen(fassung);
  const wurden = (zahl: number) => (zahl === 1 ? 'wurde' : 'wurden');
  const saetze = [
    ...(neu > 0
      ? [
          `Seit der Berechnung ${wurden(neu)} ${buchungen(neu)} für diesen Zeitraum festgeschrieben.`,
        ]
      : []),
    ...(verschoben > 0
      ? [
          `Durch eine geänderte Gestattung der Ist-Versteuerung ${verschoben === 1 ? 'zählt' : 'zählen'} ${buchungen(verschoben)} in einem anderen Zeitraum.`,
        ]
      : []),
    ...(neu + verschoben > 0 ? ['Die Werte unten entsprechen nicht mehr den Büchern.'] : []),
    ...(fassung.cashVatEndedSinceCutoff
      ? [
          'Die Gestattung der Ist-Versteuerung endete seither und deckt den Zeitraum nicht mehr ganz ab. Erst die Neuberechnung nennt Ausgangsrechnungen, die noch nicht gebucht sind.',
        ]
      : []),
  ];
  return (
    <section className="alert-warning" role="alert" aria-label="Überholte Fassung">
      <strong className="font-semibold">Diese Fassung ist überholt.</strong> {saetze.join(' ')}{' '}
      Prüfvermerk und ELSTER sind erst nach einer Neuberechnung wieder möglich.
    </section>
  );
}

/** Hinweis ohne Sperre an der Sondervorauszahlung. */
export function VorjahrGeaendert({ zahl }: { zahl: number }) {
  if (zahl === 0) return null;
  return (
    <section className="alert-warning" role="note" aria-label="Vorjahr geändert">
      Seit der Berechnung {zahl === 1 ? 'hat' : 'haben'} sich in den Voranmeldungen des Vorjahres{' '}
      {buchungen(zahl)} geändert. Gesperrt ist dadurch nichts; bitte prüfen Sie, ob die
      Sondervorauszahlung neu zu berechnen ist.
    </section>
  );
}

/** Nicht festgeschriebene Transaktionen eines Zeitraums oder Jahres. */
export function NichtFestgeschrieben({
  clientId,
  offen,
  zeitraum,
}: {
  clientId: string;
  offen: OffeneUmsaetze | undefined;
  /** „in diesem Zeitraum“, „im Jahr 2026“. */
  zeitraum: string;
}) {
  if (!offen || offen.count === 0) return null;
  const eine = offen.count === 1;
  return (
    <section
      className="alert-warning space-y-1"
      role="note"
      aria-label="Nicht festgeschriebene Transaktionen"
    >
      <p>
        {transaktionen(offen.count)} mit Buchungstag {zeitraum} {eine ? 'ist' : 'sind'} nicht
        festgeschrieben
        {offen.withoutBatch > 0
          ? eine
            ? ' und in keinem Stapel'
            : `, ${fmtNumber(offen.withoutBatch)} davon in keinem Stapel`
          : ''}
        . {eine ? 'Sie fehlt' : 'Sie fehlen'} in den Werten. Ob und in welchem Zeitraum{' '}
        {eine ? 'sie zählt' : 'sie zählen'}, zeigt erst die Buchung; gesperrt ist dadurch nichts.
      </p>
      <p>
        <Link className="underline" href={fibuHref(clientId, 'buchungen')}>
          Zu den Buchungsstapeln
        </Link>
      </p>
    </section>
  );
}

/** Statt der Liste: Ohne Umsatzsteuerjahr gibt es keine Zeiträume. */
export function OhneUmsatzsteuerjahr({
  clientId,
  jahr,
  darfVerwalten,
}: {
  clientId: string;
  jahr: number;
  darfVerwalten: boolean;
}) {
  return (
    <p className="px-4 py-6 text-sm text-secondary">
      Für {jahr} ist kein Umsatzsteuerjahr angelegt. Ohne diese Angabe gibt es keine Voranmeldungen
      und keine Fristen dazu.{' '}
      {darfVerwalten ? (
        <Link className="underline" href={umsatzsteuerjahrHref(clientId, jahr)}>
          Umsatzsteuerjahr {jahr} anlegen
        </Link>
      ) : (
        'Anlegen darf es, wer das Recht „Verwalten“ hat.'
      )}
    </p>
  );
}

/** Sondervorauszahlung ohne erfasste Vorjahressumme: woraus gerechnet wird. */
export function VorjahressummeOffen({
  clientId,
  overview,
}: {
  clientId: string;
  overview: Voranmeldungen;
}) {
  const jahr = overview.vatYear;
  if (jahr === null || !mitSondervorauszahlung(jahr) || jahr.specialPrepaymentBase !== null) {
    return null;
  }
  return (
    <p className="text-sm text-secondary">
      Für die Sondervorauszahlung {overview.year} ist keine Vorjahressumme erfasst. Sie wird aus den
      Voranmeldungen {overview.year - 1} dieser Buchhaltung berechnet. Fehlen sie hier, erfassen Sie
      die Summe mit Begründung:{' '}
      <Link className="underline" href={umsatzsteuerjahrHref(clientId, overview.year)}>
        Vorjahressumme erfassen
      </Link>
    </p>
  );
}

/** Entwürfe, die zur Einstellung des Umsatzsteuerjahres nicht mehr passen. */
export function AndereEntwuerfe({
  clientId,
  jahr,
  entwuerfe,
  snapshots,
}: {
  clientId: string;
  jahr: number;
  entwuerfe: Voranmeldungen['otherDrafts'];
  /** Arbeitsstände des Jahres; sie nennen die Kennung der jüngsten Revision. */
  snapshots: SteuerUebersicht['snapshots'];
}) {
  if (!entwuerfe || entwuerfe.length === 0) return null;
  const juengste = (entwurf: (typeof entwuerfe)[number]) =>
    snapshots
      .filter((s) => s.returnType === entwurf.returnType && s.period === entwurf.period)
      .sort((links, rechts) => rechts.revision - links.revision)[0]?.id;
  return (
    <section
      className="space-y-2 border-t border-default px-4 py-3 text-sm"
      aria-label="Entwürfe einer früheren Einstellung"
    >
      <h3 className="font-medium text-primary">Entwürfe einer früheren Einstellung</h3>
      <p className="text-secondary">
        Sie gehören nicht zu den für {jahr} eingestellten Zeiträumen und fehlen deshalb oben;
        gelöscht ist nichts.
      </p>
      <ul className="space-y-1">
        {entwuerfe.map((entwurf) => {
          const id = juengste(entwurf);
          const name = abgabeBezeichnung(entwurf);
          return (
            <li key={`${entwurf.returnType}:${entwurf.period}`}>
              {id ? (
                <Link className="underline" href={fibuHref(clientId, `steuern/voranmeldung/${id}`)}>
                  {name}
                </Link>
              ) : (
                name
              )}{' '}
              <TonBadge zustand={zustand(SNAPSHOT_STATUS, entwurf.latestStatus)} />{' '}
              <span className="text-xs text-muted">
                {entwurf.revisions} {entwurf.revisions === 1 ? 'Revision' : 'Revisionen'}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
