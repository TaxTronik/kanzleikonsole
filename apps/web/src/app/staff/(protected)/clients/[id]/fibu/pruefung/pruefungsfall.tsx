// =============================================================================
// Ein Prüfungsfall mit seinen Hinweisen
// Fachkatalog: FIBU-DIENST-001 (Konsole); im Dienst FIBU-BP-SIM-001,
// FIBU-AUDIT-TRAIL-001 (ungeprüfte Entwürfe)
//
// Offene Hinweise stehen zuerst, erledigte zugeklappt darunter (FP-V4-N01): Ein
// späterer Lauf schließt einen Hinweis, wenn der Punkt nicht mehr besteht oder in einer
// neueren Prüfung steht. fibu meldet auch die Zahl der gewechselten und der nicht
// aufgeführten Hinweise als erledigten Eintrag; das sind Angaben zum Fall, keine
// Hinweise. Eine ungültige Prüfkette steht abgesetzt voran (FP-A4-06).
//
// Was eine Prüfung nicht gelesen hat, sagt der Fall ausdrücklich (FP-A3-06). Maßgeblich
// sind die Zahlen des jüngsten Bestands (`sourceCoverage`; `null`: nicht gelesen); fehlen
// sie, die Art: Die Schnellprüfung liest nur Quelldatensätze und Buchungen.
// =============================================================================

import type { PruefungenAntwortSchema } from '@taxtronik/fibu-contract';
import {
  BEFUND_STATUS,
  betrag,
  kalendertag,
  PRUEFUNG_ART,
  PRUEFUNG_STATUS,
  text,
  zeitpunktBerlin,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import { fmtNumber } from '@/lib/fmt';

type Fall = z.output<typeof PruefungenAntwortSchema>['cases'][number];
type Hinweis = Fall['findings'][number];

/** Befund außerhalb des Regelkatalogs (`PRUEFKETTE_UNGUELTIG` im Worker von fibu). */
const PRUEFKETTE = 'audit-trail-integrity';
/** Einträge von `pruefungenLesen`, die nur eine Zahl von Hinweisen nennen. */
const SAMMELEINTRAEGE: ReadonlySet<string> = new Set(['nicht-aufgefuehrt', 'fortgefuehrt']);
const LAEUFT_NOCH: ReadonlySet<string> = new Set(['DRAFT', 'FROZEN', 'RUNNING']);

type Abdeckung = NonNullable<Fall['snapshotList'][number]['sourceCoverage']>;

const QUELLEN = {
  sourceRecords: 'Quelldatensätze',
  journalEntries: 'Buchungen',
  documents: 'Belege',
  taxFacts: 'Steuerdaten',
  returnSnapshots: 'Meldungen',
  assets: 'Anlagen',
} as const satisfies Readonly<Record<keyof Abdeckung, string>>;

const aufzaehlung = new Intl.ListFormat('de-DE', { type: 'conjunction' });

/** Gelesene Bestände mit ihrer Zahl und die nicht gelesenen. */
function abdeckungText(abdeckung: Abdeckung): string {
  const quellen = Object.keys(QUELLEN) as (keyof Abdeckung)[];
  const gelesen = quellen.filter((quelle) => abdeckung[quelle] !== null);
  const offen = quellen.filter((quelle) => abdeckung[quelle] === null);
  const saetze = [
    gelesen.length === 0
      ? 'Gelesen wurde kein Bestand.'
      : `Gelesen wurden ${aufzaehlung.format(gelesen.map((quelle) => `${QUELLEN[quelle]} (${fmtNumber(abdeckung[quelle]!)})`))}.`,
  ];
  if (offen.length > 0) {
    const namen = aufzaehlung.format(offen.map((quelle) => QUELLEN[quelle]));
    saetze.push(`Nicht gelesen: ${namen}; dazu sagt diese Prüfung nichts.`);
  }
  return saetze.join(' ');
}

/** Welche Bestände die Prüfung gelesen hat. */
function gelesenText({ mode, snapshotList }: Fall): string {
  // Neueste zuerst.
  const abdeckung = snapshotList[0]?.sourceCoverage ?? null;
  if (abdeckung !== null) return abdeckungText(abdeckung);
  if (mode === 'QUICK') {
    return 'Gelesen wurden nur Quelldatensätze und Buchungen. Zu Belegen, Steuerdaten, Meldungen und Anlagen sagt diese Prüfung nichts; sie liest erst die Vollprüfung.';
  }
  return mode === 'FULL'
    ? 'Gelesen wurden Quelldatensätze, Buchungen, Belege, Steuerdaten, Meldungen und Anlagen.'
    : 'Welche Bestände diese Prüfung gelesen hat, ist nicht vermerkt.';
}

function ohneOffeneText(fall: Fall, erledigt: number): string {
  if (fall.status === 'FAILED') {
    return 'Die Prüfung ist fehlgeschlagen und hat kein Ergebnis. Bitte starten Sie sie erneut.';
  }
  if (LAEUFT_NOCH.has(fall.status)) return 'Das Ergebnis steht noch aus.';
  return erledigt > 0 ? 'Keine offenen Hinweise.' : 'Keine Hinweise.';
}

function Pruefkettenbefund({ hinweis }: { hinweis: Hinweis }) {
  return (
    <div className="alert-error space-y-1 text-sm">
      <p className="font-medium">
        {hinweis.title} <span className="badge-gray">{text(BEFUND_STATUS, hinweis.status)}</span>
      </p>
      <p>{hinweis.explanation}</p>
      <p className="text-xs">
        Kein Hinweis aus dem Regelkatalog: Er betrifft die Prüfkette des Mandanten, nicht einzelne
        Buchungen.
      </p>
    </div>
  );
}

function Hinweisliste({ hinweise }: { hinweise: readonly Hinweis[] }) {
  return (
    <ul className="divide-y divide-border-subtle text-sm">
      {hinweise.map((hinweis) => (
        <li key={hinweis.id} className="py-2">
          <p className="font-medium text-primary">
            {hinweis.title}{' '}
            <span className="badge-gray">{text(BEFUND_STATUS, hinweis.status)}</span>{' '}
            {hinweis.status === 'RESOLVED' ? null : (
              <span className="badge-yellow">Risiko {hinweis.ruleRisk}</span>
            )}
          </p>
          <p className="text-secondary">{hinweis.explanation}</p>
          <p className="text-xs text-muted">
            Regel {hinweis.testId} · Reichweite {hinweis.reach}
            {hinweis.potentialTaxAmount
              ? ` · Steuerwirkung ${betrag(hinweis.potentialTaxAmount)}`
              : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Titel aus fibu; seine Kalendertage (JJJJ-MM-TT) wie überall in deutscher Schreibweise. */
function titelText(label: string): string {
  return label.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (tag) => kalendertag(tag));
}

export function Pruefungsfall({ fall }: { fall: Fall }) {
  const eigene = fall.findings.filter((hinweis) => !SAMMELEINTRAEGE.has(hinweis.testId));
  const angaben = fall.findings.filter((hinweis) => SAMMELEINTRAEGE.has(hinweis.testId));
  const erledigt = eigene.filter((hinweis) => hinweis.status === 'RESOLVED');
  const offen = eigene.filter((hinweis) => hinweis.status !== 'RESOLVED');
  const fertig = fall.status !== 'FAILED' && !LAEUFT_NOCH.has(fall.status);
  const kette = offen.filter((hinweis) => hinweis.testId === PRUEFKETTE);
  const regeln = offen.filter((hinweis) => hinweis.testId !== PRUEFKETTE);
  return (
    <article className="card space-y-3 p-4">
      <h3 className="text-base font-semibold text-primary">
        {titelText(fall.label)} <TonBadge zustand={zustand(PRUEFUNG_STATUS, fall.status)} />
      </h3>
      <p className="text-xs text-muted">
        {fall.mode ? text(PRUEFUNG_ART, fall.mode) : 'Prüfungsart nicht vermerkt'} ·{' '}
        {kalendertag(fall.periodFrom)}–{kalendertag(fall.periodTo)} · angelegt am{' '}
        {zeitpunktBerlin(fall.createdAt)} · {fall.snapshots}{' '}
        {fall.snapshots === 1 ? 'Bestand' : 'Bestände'} · mögliche Steuerwirkung der offenen
        Hinweise {betrag(fall.openPotentialTaxTotal)}
        {fall.potentialTaxTotal === fall.openPotentialTaxTotal
          ? ''
          : `, mit erledigten ${betrag(fall.potentialTaxTotal)}`}
      </p>
      {fertig ? <p className="text-xs text-muted">{gelesenText(fall)}</p> : null}
      {kette.map((hinweis) => (
        <Pruefkettenbefund key={hinweis.id} hinweis={hinweis} />
      ))}
      {offen.length === 0 ? (
        <p className="text-sm text-muted">{ohneOffeneText(fall, erledigt.length)}</p>
      ) : null}
      {regeln.length > 0 ? <Hinweisliste hinweise={regeln} /> : null}
      {angaben.map((hinweis) => (
        <p key={hinweis.id} className="text-sm text-muted">
          {hinweis.explanation}
        </p>
      ))}
      {erledigt.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm text-secondary">
            Erledigte Hinweise ({erledigt.length})
          </summary>
          <Hinweisliste hinweise={erledigt} />
        </details>
      ) : null}
    </article>
  );
}
