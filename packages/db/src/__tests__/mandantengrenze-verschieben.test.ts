// =============================================================================
// Niemand schiebt eine Zeile zu einem Mandanten, den er nicht öffnen darf.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Je Tabelle mit Mandantenbezug setzt eine Person an ihrer eigenen Zeile den Mandanten,
// bei Kindtabellen die Elternzeile, auf den vertraulichen. Trigger und Fremdschlüssel sind
// aus: Ablehnen muss die Policy selbst.
// =============================================================================

import { beforeAll, expect, it } from 'vitest';
import {
  inProbewelt,
  KONTEXT,
  text,
  uuid,
  zeile,
  type Person,
  type Spalte,
} from '../testing/probewelt';
import { VERSUCH } from '../testing/schutzprobe';
import { mandantentabellen } from '../testing/schutzziel';

/** Verweise einer Kindtabelle neben dem auf ihre Elternzeile; sie ändern die Zugehörigkeit nicht. */
const NEBENVERWEISE = [
  'client_assistance_output.document_version_id',
  'gwg_beneficial_owner.person_anchor_id',
  'gwg_id_document.beneficial_owner_subject_id',
  'gwg_id_document.document_id',
  'gwg_id_document.natural_client_subject_id',
  'gwg_id_document.representative_subject_id',
  'gwg_representative.linked_beneficial_owner_id',
  'gwg_representative.person_anchor_id',
  'mandate_offboarding_document.document_version_id',
  'payroll_employer_grant.contact_id',
  'payroll_export.attachment_id',
  'request_response.document_id',
  'risk_marking.reminder_id',
  'risk_research_request.marking_id',
  'risk_research_result.shelf_document_id',
];

const TABELLEN = new Set(['client', ...mandantentabellen()]);

/** Die Verweise, die den Mandanten einer Zeile bestimmen können, mit ihrem Ziel. */
function verweise(spalten: readonly Spalte[]): Array<[spalte: string, ziel: string]> {
  const moeglich = spalten.filter((s) => s.aenderbar && !s.erzeugt && s.spalte !== 'id');
  if (moeglich.some((s) => s.spalte === 'client_id')) return [['client_id', 'client']];
  return moeglich.flatMap((s) => (s.ziel && TABELLEN.has(s.ziel) ? [[s.spalte, s.ziel]] : []));
}

let gelungen: Record<string, string[]>;

beforeAll(async () => {
  const personen: Person[] = ['leitung', 'fremd', 'kontaktFremd'];
  gelungen = await inProbewelt(async ({ tx, sql, tabellen }) => {
    await sql(VERSUCH);
    const versuche = mandantentabellen().flatMap((tabelle) => {
      const spalten = tabellen.get(tabelle)!;
      const setzen = (spalte: string, wert: string) =>
        `UPDATE public."${tabelle}" SET "${spalte}" = ${wert} WHERE ${zeile(spalten, 'offen')}`;
      return verweise(spalten).flatMap(([spalte, ziel]) => [
        [`${tabelle}.${spalte}`, setzen(spalte, text(uuid('vertraulich', ziel)))],
        ...(spalten.some((s) => s.spalte === spalte && spalte === 'client_id' && s.leer)
          ? [[`${tabelle}.${spalte} leer`, setzen(spalte, 'NULL')]]
          : []),
      ]);
    });
    const treffer = await tx.$queryRawUnsafe<Array<{ person: Person; merkmal: string }>>(`
      SELECT p.person, v.merkmal
        FROM (VALUES ${versuche.map((v) => `(${v.map(text).join(', ')})`).join(', ')}) AS v(merkmal, befehl),
             (VALUES ${personen.map((p) => `(${[p, ...KONTEXT[p]].map(text).join(', ')})`).join(', ')}) AS p(person, k, a, art)
       WHERE pg_temp.versuch(v.befehl, '', p.k, p.a, p.art)`);
    return Object.fromEntries(
      personen.map((p) => [
        p,
        treffer
          .filter((t) => t.person === p)
          .map((t) => t.merkmal)
          .sort(),
      ]),
    );
  });
}, 90_000);

const zumVertraulichen = (person: Person) =>
  gelungen[person]!.filter((merkmal) => !merkmal.endsWith(' leer'));

it('die Leitung verschiebt, die Versuche sind also gültig', () => {
  expect(zumVertraulichen('leitung').length).toBeGreaterThan(85);
});

it('Mitarbeitende verschieben nichts zu einem gesperrten Mandanten', () => {
  expect(zumVertraulichen('fremd')).toEqual(NEBENVERWEISE);
});

it('Kontakte verschieben nichts zu einem anderen Mandanten und lösen keinen Mandanten ab', () => {
  expect(gelungen['kontaktFremd']).toEqual(['client_assistance_output.document_version_id']);
});
