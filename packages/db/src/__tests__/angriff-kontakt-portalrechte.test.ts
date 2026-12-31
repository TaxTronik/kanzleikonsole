// =============================================================================
// Portalrechte und Datenbank im Vergleich, in beide Richtungen.
//
// Für jede Tabelle, jeden Befehl und jede einzeln veränderte Spalte der eigenen Zeile:
// Erlaubt die Datenbank dem Kontakt genau das, was PORTALZEILEN als Bedarf nennt?
// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================

import { beforeAll, describe, expect, it } from 'vitest';
import { PORTALZEILEN } from '../testing/portalzeilen';
import { KONTEXT, text, wert, zeile, type Spalte } from '../testing/probewelt';
import { alsAngreifer, KANZLEI, type Angriffswelt } from './angriff-kontakt-welt';

const ARTEN = ['r', 'a', 'w', 'd'] as const;
type Art = (typeof ARTEN)[number];

/** Ein Unterschied an der eigenen Zeile; `spalte` ist die dafür geänderte. */
interface Unterschied {
  recht: string;
  datenbank: 'weiter' | 'enger';
  spalte: string;
}

/**
 * Hier ist die Datenbank enger als die Liste: Tabelle und Befehl, die Spalten, an denen es
 * sich zeigt, und der Grund. Jeder andere Unterschied lässt die Suite scheitern.
 */
const ENGER: Record<string, readonly [spalten: string[], grund: string]> = {
  'appointment r': [['kind'], 'interne und private Termine der Kanzlei'],
  'appointment_request a': [['*'], 'die Probezeile ist entschieden; angelegt wird nur offen'],
  'appointment_request w': [['*'], 'nur die Rücknahme eines offenen Wunsches'],
  'bwa_plan a': [['created_by', 'updated_by', 'updated_by_type'], 'nur im eigenen Namen'],
  'bwa_plan w': [['updated_by', 'updated_by_type'], 'nur im eigenen Namen'],
  'client_consent a': [['signed_by_contact', 'signed_by_name'], 'nur im eigenen Namen'],
  'client_contact r': [['client_id'], 'Kontakt und Mandant in derselben Kanzlei'],
  'client_contact w': [['client_id', 'active'], 'nur mit offenem Portalzugang'],
  'client_master_change_request a': [['contact_id', 'status'], 'nur offen und im eigenen Namen'],
  'document r': [['has_mandate_artifact', 'vertraulich'], 'Mandatsakte und Kanzleiinternes'],
  'document a': [['*'], 'nur eigene Uploads ohne Angaben der Kanzlei'],
  'document w': [
    ['form_submission_id', 'has_mandate_artifact', 'requires_payroll_access', 'vertraulich'],
    'nur sichtbare Dokumente eines offenen Formulars',
  ],
  'document_version a': [
    ['created_by_id', 'immutable', 'storage_key'],
    'nur im eigenen Namen, änderbar bis zur Prüfung und unter einem freien Speicherort',
  ],
  'fibu_document_reference a': [['created_by', 'von_art', 'von_id'], 'nur im eigenen Namen'],
  'form_submission w': [['status'], 'nur bis zur Abgabe'],
  'portal_inbox_attachment r': [['batch_id'], 'nur geprüfte Dateien gesendeter Nachrichten'],
  'portal_inbox_attachment w': [['client_id'], 'Datei und Entwurf am selben Mandanten'],
  'portal_inbox_upload_batch a': [['status'], 'nur als offener Entwurf'],
  'portal_inbox_upload_batch w': [['status'], 'nur solange der Entwurf offen ist'],
  'request w': [['*'], 'nur die Antwort auf eine offene Anforderung'],
  'request_response a': [['author_id', 'author_type'], 'nur im eigenen Namen'],
  'tax_notice r': [['filing_id'], 'nur über Erklärungen des eigenen Mandanten'],
  'tcms_document_reference a': [['created_by'], 'nur im eigenen Namen'],
  'tcms_portal_report a': [['contact_id'], 'nur eigene Meldungen'],
  'tcms_portal_report w': [['contact_id'], 'nur eigene Meldungen'],
};

/**
 * Hier ist die Datenbank weiter, und die Zeile kann es nicht geben: Der Fremdschlüssel hält
 * Datei und Entwurf in derselben Kanzlei, die Probewelt läuft ohne ihn.
 */
const NUR_OHNE_FREMDSCHLUESSEL = [
  { recht: 'portal_inbox_attachment r', datenbank: 'weiter', spalte: 'tenant_id' },
  { recht: 'portal_inbox_attachment a', datenbank: 'weiter', spalte: 'tenant_id' },
  { recht: 'portal_inbox_attachment w', datenbank: 'weiter', spalte: 'tenant_id' },
];

const MANDANT = `
  CREATE FUNCTION app.portalprobe_mandant() RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp'
  AS $f$
    SELECT c.client_id FROM public.client_contact c JOIN public.client m ON m.id = c.client_id
     WHERE c.id = app.current_actor_id() AND c.tenant_id = app.current_tenant_id()
       AND app.current_actor_type() = 'CLIENT_CONTACT' AND c.active
       AND m.allow_active AND m.anonymized_at IS NULL AND m.mandate_ended_at IS NULL
  $f$`;

const andereWerte = (c: Spalte): Array<string | null> =>
  [
    ...new Set<string | null>([
      wert(c, 'offen'),
      wert(c, 'andereKanzlei'),
      ...(c.auswahl ?? []),
      ...(c.typ === 'bool' ? ['true', 'false'] : []),
      null,
    ]),
  ].filter((v) => v !== null || c.leer);

/** Verweis auf die Elternzeile: Deren eigene Policies filtern in der Liste wie im Bestand. */
const eltern = (tabellen: Angriffswelt['tabellen'], c: Spalte) =>
  c.ziel !== null && !tabellen.get(c.tabelle)!.some((s) => s.spalte === 'client_id');

function versuch(art: Art, spalten: readonly Spalte[], name: string, wo: string) {
  const liste = spalten
    .filter((c) => !c.erzeugt)
    .map((c) => `"${c.spalte}"`)
    .join(', ');
  const erste = `"${(spalten.find((c) => c.aenderbar) ?? spalten[0]!).spalte}"`;
  const befehl = {
    r: `SELECT 1 FROM ${name} WHERE ${wo}`,
    a: `INSERT INTO ${name} (${liste}) SELECT ${liste} FROM vorlage`,
    w: `UPDATE ${name} SET ${erste} = ${erste} WHERE ${wo}`,
    d: `DELETE FROM ${name} WHERE ${wo}`,
  }[art];
  const vorlage = `; CREATE TEMP TABLE vorlage AS SELECT ${liste} FROM ${name} WHERE ${wo};
    GRANT SELECT ON vorlage TO taxtronik_app; DELETE FROM ${name} WHERE ${wo}`;
  return { befehl, dazu: art === 'a' ? vorlage : '' };
}

/** Eindeutige Werte lassen sich nicht an jeder Zeile herstellen. */
async function herstellbar({ sql }: Angriffswelt, vorher: string): Promise<boolean> {
  await sql('SAVEPOINT vorbereitung');
  const erfolg = await sql(vorher).then(
    () => true,
    () => false,
  );
  await sql('ROLLBACK TO vorbereitung');
  return erfolg;
}

/** Trifft die Bedingung der Liste auf die veränderte Zeile zu? */
async function laut({ sql, tx }: Angriffswelt, vorher: string, abfrage: string): Promise<boolean> {
  await sql('SAVEPOINT liste');
  const [kanzlei, akteur, art] = KONTEXT.kontakt;
  await sql(vorher);
  await sql(`SELECT set_config('app.current_tenant_id', '${kanzlei}', true),
    set_config('app.current_actor_id', '${akteur}', true),
    set_config('app.current_actor_type', '${art}', true)`);
  const zeilen = await tx.$queryRawUnsafe<unknown[]>(abfrage);
  await sql('ROLLBACK TO liste');
  return zeilen.length > 0;
}

async function vergleich(welt: Angriffswelt): Promise<Unterschied[]> {
  const { angriff, sql, tabellen } = welt;
  await sql(MANDANT);
  await sql('SET LOCAL session_replication_role = replica');
  const unterschiede: Unterschied[] = [];
  for (const [tabelle, spalten] of tabellen) {
    const name = `public."${tabelle}"`;
    const wo = zeile(spalten, 'vertraulich');
    const eigeneKanzlei = spalten.some((c) => c.spalte === 'tenant_id')
      ? `AND tenant_id = '${KANZLEI}'`
      : '';
    const faelle = spalten
      .filter((c) => !c.erzeugt && c.spalte !== 'id' && !eltern(tabellen, c))
      .flatMap((c) => andereWerte(c).map((v) => [c.spalte, v] as const));
    for (const [spalte, v] of [['', null] as const, ...faelle]) {
      const vorher = spalte
        ? `UPDATE ${name} SET "${spalte}" = ${v === null ? 'NULL' : text(v)} WHERE ${wo}`
        : 'SELECT 1';
      if (!(await herstellbar(welt, vorher))) continue;
      for (const art of ARTEN) {
        const bedarf = art === 'd' ? undefined : PORTALZEILEN[tabelle]?.[art];
        const { befehl, dazu } = versuch(art, spalten, name, wo);
        const ist = (await angriff(KONTEXT.kontakt, befehl, vorher + dazu)).zeilen > 0;
        const soll =
          bedarf !== undefined &&
          (await laut(
            welt,
            vorher,
            `SELECT 1 FROM ${name} WHERE ${wo} ${eigeneKanzlei} AND (${bedarf})`,
          ));
        if (ist !== soll) {
          unterschiede.push({
            recht: `${tabelle} ${art}`,
            datenbank: ist ? 'weiter' : 'enger',
            spalte,
          });
        }
      }
    }
  }
  return unterschiede;
}

describe('Portalrechte und Datenbank', () => {
  let unterschiede: Unterschied[];

  beforeAll(async () => {
    unterschiede = await alsAngreifer(vergleich, { timeout: 280_000 });
  }, 300_000);

  it('gibt dem Kontakt in keiner Tabelle mehr Zeilen als die Liste', () => {
    expect(unterschiede.filter((u) => u.datenbank === 'weiter')).toEqual(NUR_OHNE_FREMDSCHLUESSEL);
  });

  it('ist enger als die Liste nur aus den genannten Gründen', () => {
    const gemessen: Record<string, string[]> = {};
    for (const { recht, spalte } of unterschiede.filter((u) => u.datenbank === 'enger')) {
      const spalten = (gemessen[recht] ??= []);
      if (!spalten.includes(spalte)) spalten.push(spalte);
    }
    const kurz = Object.fromEntries(
      Object.entries(gemessen).map(([recht, spalten]) => [
        recht,
        // Schon die unveränderte Zeile scheitert.
        spalten.includes('') ? ['*'] : spalten.sort(),
      ]),
    );
    expect(kurz).toEqual(
      Object.fromEntries(
        Object.entries(ENGER).map(([recht, [spalten]]) => [recht, spalten.sort()]),
      ),
    );
  });
});
