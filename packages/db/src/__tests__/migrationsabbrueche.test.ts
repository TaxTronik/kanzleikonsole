// Fachkatalog: INV-LIFECYCLE-FREEZE-001, ACCESS-TENANT-RLS-001, INV-TIME-ENTRY-CLAIM-001,
// GWG-ACTIVATION-GATE-001
//
// Migrationen, die an einem beschädigten Bestand abbrechen, nennen das Betriebshandbuch. Der Test
// führt dessen Befehle aus: Findet die Suche die Zeile, und läuft die Prüfung der Migration danach
// durch? Ebenso die Suche nach Mandanten, denen eine Migration die Zulassung entzieht.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inProbewelt, uuid, type Probewelt } from '../testing/probewelt';

const lies = (pfad: string) =>
  readFileSync(new URL(`../../../../${pfad}`, import.meta.url), 'utf8');
/** Die Prüfung vor BEGIN; sie liest nur. */
const pruefung = (migration: string): string =>
  lies(`packages/db/prisma/migrations/${migration}/migration.sql`).match(
    /^DO \$\$[\s\S]*?^\$\$;/m,
  )![0];
/** Die Transaktion stellt der Test. */
const ohneTransaktion = (sql: string): string => sql.replace(/^(BEGIN|COMMIT);\n/gm, '').trim();
/** SQL-Beispiele des Handbuchs zu einer Migration. */
const handbuch = (migration: string): string[] =>
  [
    ...lies('docs/operations/day-2-operations.md')
      .split(`(\`${migration}\`)`)[1]!
      .split(/\n(?:\*\*|### )/)[0]!
      .matchAll(/```sql\n([\s\S]*?)```/g),
  ].map(([, sql]) => ohneTransaktion(sql!));

const RECHNUNG = '20261228130100_rechnung_festschreibung';
const MANDANTENPAAR = '20261228140100_mandantenpaar_fremdschluessel';
const ZEITEINTRAG = '20261231410000_zeiteintrag_rechnung_gleicher_mandant';
const ANONYMISIERT = '20261231420000_anonymisiert_ist_nicht_zugelassen';
const MANDANT = uuid('vertraulich', 'client');
const FREMDER_MANDANT = uuid('andereKanzlei', 'client');

const VERSUCH = `
  CREATE FUNCTION pg_temp.versuch(befehl text) RETURNS jsonb LANGUAGE plpgsql AS $f$
  DECLARE meldung text; hinweis text;
  BEGIN
    EXECUTE befehl;
    RETURN NULL;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS meldung = MESSAGE_TEXT, hinweis = PG_EXCEPTION_HINT;
    RETURN jsonb_build_object('meldung', meldung, 'hinweis', hinweis);
  END $f$`;

interface Lauf extends Probewelt {
  /** Fehler eines Befehls, `null` bei Erfolg. */
  versuch: (befehl: string) => Promise<{ meldung: string; hinweis: string } | null>;
  /** Stellt den beschädigten Bestand her; danach wirken Trigger und Fremdschlüssel wieder. */
  beschaedige: (befehl: string) => Promise<void>;
}

const imBestand = (lauf: (welt: Lauf) => Promise<void>) =>
  inProbewelt(async (welt) => {
    await welt.sql(VERSUCH);
    await lauf({
      ...welt,
      versuch: async (befehl) => {
        const [zeile] = await welt.tx.$queryRaw<
          [{ fehler: { meldung: string; hinweis: string } | null }]
        >`SELECT pg_temp.versuch(${befehl}) AS fehler`;
        return zeile.fehler;
      },
      beschaedige: async (befehl) => {
        await welt.sql(befehl);
        await welt.sql('SET LOCAL session_replication_role = origin');
      },
    });
  });

const einsetzen = (sql: string, werte: Record<string, string>) =>
  Object.entries(werte).reduce((s, [name, wert]) => s.replaceAll(`<${name}>`, wert), sql);

const VERWEIST = /docs\/operations\/day-2-operations\.md, Abschnitt „Abgebrochene Migration“/;

describe('Abbruch einer Migration: Der genannte Schritt behebt die Ursache', () => {
  it.each(['document_id', 'xrechnung_document_id'])(`${RECHNUNG}: %s`, (spalte) =>
    imBestand(async ({ versuch, beschaedige, tx }) => {
      const id = uuid('vertraulich', 'invoice');
      const ohneVersion = uuid('vertraulich', 'document');
      await beschaedige(`
        DO $d$ BEGIN
          UPDATE invoice SET document_id = NULL, xrechnung_document_id = NULL;
          DELETE FROM document_version WHERE document_id = '${ohneVersion}';
          UPDATE invoice SET status = 'SENT', format = 'ZUGFERD', ${spalte} = '${ohneVersion}'
           WHERE id = '${id}';
        END $d$`);
      const [suche, schritt] = handbuch(RECHNUNG);
      const abbruch = await versuch(pruefung(RECHNUNG));
      expect(abbruch?.meldung).toContain(`invoice.${spalte}=1`);
      expect(abbruch?.hinweis).toContain(spalte);
      expect(abbruch?.hinweis).toMatch(VERWEIST);
      expect(await tx.$queryRawUnsafe(suche!)).toEqual([expect.objectContaining({ id, spalte })]);

      // Den Verweis hält erst diese Migration fest; vor ihr ließ er sich leeren.
      await tx.$executeRaw`ALTER TABLE invoice DISABLE TRIGGER USER`;
      expect(await versuch(einsetzen(schritt!, { Spalte: spalte, Rechnung: id }))).toBeNull();
      expect(await versuch(pruefung(RECHNUNG))).toBeNull();
    }),
  );

  it.each(['notification', 'document'])(`${MANDANTENPAAR}: %s`, (tabelle) =>
    imBestand(async ({ versuch, beschaedige, sql, tx }) => {
      const id = uuid('vertraulich', tabelle);
      expect(await versuch(pruefung(MANDANTENPAAR)), 'heiler Bestand').toBeNull();
      await beschaedige(
        `UPDATE ${tabelle} SET client_id = '${FREMDER_MANDANT}' WHERE id = '${id}'`,
      );
      const [suche, schritt] = handbuch(MANDANTENPAAR);
      const abbruch = await versuch(pruefung(MANDANTENPAAR));
      expect(abbruch?.meldung).toContain(`${tabelle}.client_id=1`);
      expect(abbruch?.hinweis).toMatch(VERWEIST);
      expect(
        await tx.$queryRawUnsafe(
          `SELECT id FROM (${einsetzen(suche!, { Tabelle: tabelle }).replace(/;$/, '')}) z`,
        ),
      ).toEqual([{ id }]);

      const werte = { Tabelle: tabelle, Mandant: MANDANT, Zeile: id };
      // Ohne den Zusatz des Handbuchs hält ein Schutztrigger den Mandanten fest.
      const [zusatz, aendern] = einsetzen(schritt!, werte).split('\n');
      expect((await versuch(aendern!))?.meldung).toMatch(
        /unveränderlich|Mandantenwechsel gesperrt/,
      );
      await sql(zusatz!);
      expect(await versuch(aendern!)).toBeNull();
      await sql('SET LOCAL session_replication_role = origin');
      expect(await versuch(pruefung(MANDANTENPAAR))).toBeNull();
    }),
  );

  it.each([
    ['ohne Mandanten, Mandant berichtigt', 'NULL', 0],
    ['anderer Mandant, Abrechnung gelöst', `'${uuid('offen', 'client')}'`, 1],
  ])(`${ZEITEINTRAG}: %s`, (_, mandant, abhilfe) =>
    imBestand(async ({ versuch, beschaedige, tx }) => {
      const id = uuid('vertraulich', 'time_entry');
      const rechnung = uuid('vertraulich', 'invoice');
      expect(await versuch(pruefung(ZEITEINTRAG)), 'heiler Bestand').toBeNull();
      await beschaedige(`
        UPDATE time_entry SET client_id = ${mandant}, invoice_id = '${rechnung}'
         WHERE id = '${id}'`);
      const [suche, ...schritte] = handbuch(ZEITEINTRAG);
      const abbruch = await versuch(pruefung(ZEITEINTRAG));
      expect(abbruch?.meldung).toMatch(/oder ohne Mandanten: 1\.$/);
      expect(abbruch?.hinweis).toMatch(VERWEIST);
      expect(await tx.$queryRawUnsafe(suche!)).toEqual([
        expect.objectContaining({ id, rechnungsmandant: MANDANT }),
      ]);

      const schritt = einsetzen(schritte[abhilfe]!, { Mandant: MANDANT, Zeiteintrag: id });
      expect(await versuch(schritt)).toBeNull();
      expect(await versuch(pruefung(ZEITEINTRAG))).toBeNull();
    }),
  );

  it(`${MANDANTENPAAR}: Hinweis löschen`, () =>
    imBestand(async ({ versuch, beschaedige }) => {
      const id = uuid('vertraulich', 'notification');
      await beschaedige(
        `UPDATE notification SET client_id = '${FREMDER_MANDANT}' WHERE id = '${id}'`,
      );
      expect(await versuch(pruefung(MANDANTENPAAR))).not.toBeNull();
      expect(await versuch(`DELETE FROM notification WHERE id = '${id}'`)).toBeNull();
      expect(await versuch(pruefung(MANDANTENPAAR))).toBeNull();
    }));
});

it(`${ANONYMISIERT}: Die Suche nennt, wem die Migration die Zulassung entzieht`, () =>
  imBestand(async ({ versuch, beschaedige, tx }) => {
    await beschaedige(
      `UPDATE client SET allow_active = TRUE, anonymized_at = now() WHERE id = '${MANDANT}'`,
    );
    const [suche] = handbuch(ANONYMISIERT);
    expect(await tx.$queryRawUnsafe(suche!)).toEqual([expect.objectContaining({ id: MANDANT })]);
    const migration = lies(`packages/db/prisma/migrations/${ANONYMISIERT}/migration.sql`);
    expect(await versuch(ohneTransaktion(migration))).toBeNull();
    expect(await tx.$queryRawUnsafe(suche!)).toEqual([]);
  }));
