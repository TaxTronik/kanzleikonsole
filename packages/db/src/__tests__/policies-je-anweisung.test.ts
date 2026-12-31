// =============================================================================
// Policies bestimmen den Zugriff einmal je Anweisung
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001,
// ACCESS-TENANT-RLS-001
//
// Migration 20261228180200 schreibt die Zugriffsprüfungen um, ohne ein Ergebnis zu
// ändern. Verglichen wird mit dem Stand davor, den die Rücknahme herstellt: je
// Tabelle, Mandant, Person und Lage, was sie lesen, anlegen, ändern, zu einem anderen
// Mandanten verschieben und löschen darf. Ändert eine spätere Migration eine dieser
// Policies, sind Rücknahme und Vergleich überholt und entfallen.
// =============================================================================

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  inProbewelt,
  KONTEXT,
  text,
  uuid,
  WELTEN,
  zeile,
  type Probewelt,
  type Spalte,
  type Welt,
} from '../testing/probewelt';
import { erlaubte, VERSUCH } from '../testing/schutzprobe';

const RUECKNAHME = readFileSync(
  new URL('../../prisma/rollback/20261228180200_policies_je_anweisung.sql', import.meta.url),
  'utf8',
).replace(/^(BEGIN|COMMIT);$/gm, '');

/** Tabellen, deren Policies vorher je Zeile mehr fragten als Kanzlei und Akteur. */
const TABELLEN = new Set(
  [...RUECKNAHME.matchAll(/^ALTER POLICY \S+ ON public\.(\S+)$([^;]*);/gm)]
    .filter(([, , bedingung]) => /app\.(?!current_)|client_contact/.test(bedingung!))
    .map(([, tabelle]) => tabelle!),
);

const AKTEURE: Record<string, readonly [string, string, string]> = {
  ...KONTEXT,
  unbekannteArt: [KONTEXT.leitung[0], KONTEXT.leitung[1], 'GAST'],
  ohneAkteur: [KONTEXT.leitung[0], '', 'STAFF'],
};

const RESTRICTED = `INSERT INTO tenant_setting (tenant_id, key, value, updated_at)
  SELECT id, 'access', '{"clientAccessMode":"RESTRICTED"}', now() FROM tenant
  ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value`;
const DAVON_ZUSTAENDIG = `FROM client_responsibility z WHERE z.client_id =`;
/** Änderungen am Bestand, begrenzt auf die Tabellen, deren Policies davon abhängen. */
const LAGEN: Record<string, { aendern?: string[]; nur?: RegExp }> = {
  offen: {},
  begrenzt: { aendern: [RESTRICTED] },
  Vertretung: { aendern: [`UPDATE client_responsibility SET role = 'VERTRETER'`] },
  'keine Zuständigkeit, begrenzt': { aendern: [RESTRICTED, `DELETE FROM client_responsibility`] },
  'ohne Einzelrechte': { aendern: [`DELETE FROM staff_permission`] },
  gesperrt: {
    aendern: [`UPDATE staff_user SET active = false`, `UPDATE client_contact SET active = false`],
  },
  Prüferkonto: { aendern: [`UPDATE staff_user SET account_kind = 'FIBU_AUDITOR'`] },
  'Mandat beendet': {
    aendern: [`UPDATE client SET mandate_ended_at = now()`],
    nur: /payroll|portal_inbox|assistance|interaction|appointment/,
  },
  'Zugang des Mandanten gesperrt': {
    aendern: [`UPDATE client SET allow_active = false`],
    nur: /payroll|portal_inbox|assistance|interaction|appointment/,
  },
  'Mandantenpost aus': {
    aendern: [
      `UPDATE tenant_setting SET value = '{"clientInbox":false}' WHERE key = 'portal.features'`,
    ],
    nur: /portal_inbox/,
  },
  'Fristen abgelaufen': {
    aendern: [
      `UPDATE payroll_intake SET expires_at = '2020-01-01'`,
      `UPDATE portal_inbox_upload_batch SET expires_at = '2020-01-01'`,
    ],
    nur: /payroll|portal_inbox/,
  },
  'Anlage des Arbeitgebers': {
    aendern: [`UPDATE payroll_attachment SET audience = 'EMPLOYER'`],
    nur: /payroll_attachment/,
  },
  'Anhang versandt': {
    aendern: [
      `UPDATE portal_inbox_upload_batch SET status = 'CONSUMED'`,
      `UPDATE portal_inbox_attachment SET scan_status = 'CLEAN', message_id = m.id
         FROM portal_inbox_message m WHERE m.client_id = portal_inbox_attachment.client_id`,
    ],
    nur: /portal_inbox/,
  },
  'Nachricht der Person': {
    aendern: [
      `UPDATE portal_inbox_message SET author_type = 'STAFF', author_id = z.staff_id
         ${DAVON_ZUSTAENDIG} portal_inbox_message.client_id`,
    ],
    nur: /portal_inbox_message/,
  },
  'Nachricht des Kontakts': {
    aendern: [
      `UPDATE portal_inbox_message SET author_type = 'CLIENT_CONTACT', author_id = k.id
         FROM client_contact k WHERE k.client_id = portal_inbox_message.client_id`,
    ],
    nur: /portal_inbox_message/,
  },
  'Lauf ohne Person': {
    aendern: [`UPDATE screening_run SET created_by = NULL`],
    nur: /screening_run/,
  },
  'Hinweis an die Person': {
    aendern: [
      `UPDATE notification SET staff_id = z.staff_id ${DAVON_ZUSTAENDIG} notification.client_id`,
    ],
    nur: /notification/,
  },
  'Hinweis der Mandantenpost': {
    aendern: [
      `UPDATE notification SET kind = 'PORTAL_INBOX_ACTIVITY', staff_id = z.staff_id
         ${DAVON_ZUSTAENDIG} notification.client_id`,
    ],
    nur: /notification/,
  },
  'Hinweis ohne Mandant': {
    aendern: [
      `UPDATE notification SET client_id = NULL, resource_type = 'staff_user',
              resource_id = '${KONTEXT.leitung[1]}'`,
    ],
    nur: /notification/,
  },
  'Hinweis der Mandantenpost ohne Mandant': {
    aendern: [`UPDATE notification SET client_id = NULL, kind = 'PORTAL_INBOX_ACTIVITY'`],
    nur: /notification/,
  },
  'Dokumente beschränkt': {
    aendern: [`UPDATE document SET requires_payroll_access = true, vertraulich = true`],
    nur: /document/,
  },
};

/** Legt die Zeile, wie sie gerade steht, wieder an; `ersetzt` überschreibt Spalten. */
const ANLEGEN = `
  CREATE FUNCTION pg_temp.anlegen(tabelle text, spalten text, bedingung text, ersetzt jsonb = '{}')
  RETURNS text LANGUAGE plpgsql AS $f$
  DECLARE inhalt jsonb;
  BEGIN
    EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE %s', tabelle, bedingung) INTO inhalt;
    RETURN format('INSERT INTO public.%1$I (%2$s) OVERRIDING SYSTEM VALUE SELECT %2$s '
                  'FROM jsonb_populate_record(NULL::public.%1$I, %3$L)',
                  tabelle, spalten, inhalt || ersetzt);
  END $f$`;
const namen = (spalten: Spalte[]) =>
  erlaubte(spalten, 'anlegbar')
    .map((s) => `"${s.spalte}"`)
    .join(', ');

/** Je Vorgang ein Befehl, der genau die Zeile der Welt trifft; `anlegen` folgt je Lage. */
function vorgaenge(spalten: Spalte[], welt: Welt): Array<[string, string]> {
  const name = `public."${spalten[0]!.tabelle}"`;
  const treffer = zeile(spalten, welt);
  const spalte = `"${erlaubte(spalten, 'aenderbar')[0]!.spalte}"`;
  const anderer = uuid(welt === 'offen' ? 'vertraulich' : 'offen', 'client');
  return [
    ['lesen', `SELECT 1 FROM ${name} WHERE ${treffer}`],
    ['anlegen', ''],
    ['ändern', `UPDATE ${name} SET ${spalte} = ${spalte} WHERE ${treffer}`],
    ...(spalten.some((s) => s.spalte === 'client_id' && s.aenderbar)
      ? ([['verschieben', `UPDATE ${name} SET client_id = '${anderer}' WHERE ${treffer}`]] as Array<
          [string, string]
        >)
      : []),
    ['löschen', `DELETE FROM ${name} WHERE ${treffer}`],
  ];
}

/** Was jede Person in jeder Lage darf, je Tabelle und Mandant. */
async function zugriffsbild({ tx, sql }: Probewelt): Promise<Record<string, string>> {
  const bild: Record<string, string> = {};
  for (const [lage, { aendern = [], nur }] of Object.entries(LAGEN)) {
    await sql('SAVEPOINT lage');
    for (const aenderung of aendern) await sql(aenderung);
    const zeilen = await tx.$queryRawUnsafe<Array<{ fall: string; erlaubt: string }>>(`
      WITH befehle AS MATERIALIZED (
        SELECT tabelle, welt, art, treffer,
               CASE art WHEN 'anlegen' THEN pg_temp.anlegen(tabelle, spalten, treffer)
                        ELSE befehl END AS befehl
          FROM pg_temp.vorgang WHERE tabelle ~ ${text(nur?.source ?? '')}
      )
      SELECT v.tabelle || ' (' || v.welt || '), ' || p.wer AS fall,
             coalesce(string_agg(v.art, ' ' ORDER BY v.art) FILTER (
               WHERE pg_temp.versuch(v.befehl,
                 CASE v.art WHEN 'anlegen'
                   THEN format('DELETE FROM public.%I WHERE %s', v.tabelle, v.treffer) END,
                 p.k, p.a, p.art)), '') AS erlaubt
        FROM befehle v,
             (VALUES ${Object.entries(AKTEURE)
               .map(([wer, kontext]) => `(${[wer, ...kontext].map(text).join(', ')})`)
               .join(', ')}) AS p(wer, k, a, art)
       GROUP BY v.tabelle, v.welt, p.wer`);
    await sql('ROLLBACK TO SAVEPOINT lage');
    for (const { fall, erlaubt } of zeilen) bild[`${lage}: ${fall}`] = erlaubt;
  }
  return bild;
}

describe('Policies je Anweisung', () => {
  it('ergeben denselben Zugriff wie der Stand vor der Umstellung', async () => {
    const { neu, alt } = await inProbewelt(
      async (welt) => {
        const { tx, sql, tabellen } = welt;
        await sql(VERSUCH);
        await sql(ANLEGEN);
        await sql(`CREATE TEMP TABLE vorgang
          (tabelle text, welt text, art text, befehl text, treffer text, spalten text)`);
        for (const tabelle of TABELLEN) {
          const spalten = tabellen.get(tabelle)!;
          for (const w of WELTEN) {
            const treffer = zeile(spalten, w);
            // Tabellen mit einer Zeile je Kanzlei haben für `offen` keine eigene.
            const da = await tx.$queryRawUnsafe<unknown[]>(
              `SELECT 1 FROM public."${tabelle}" WHERE ${treffer}`,
            );
            if (da.length === 0) continue;
            await sql(
              `INSERT INTO vorgang VALUES ${vorgaenge(spalten, w)
                .map(
                  ([art, befehl]) =>
                    `(${[tabelle, w, art, befehl, treffer, namen(spalten)].map(text).join(', ')})`,
                )
                .join(', ')}`,
            );
          }
        }
        const neu = await zugriffsbild(welt);
        await tx.$executeRawUnsafe(RUECKNAHME);
        return { neu, alt: await zugriffsbild(welt) };
      },
      { timeout: 300_000 },
    );
    expect(TABELLEN.size).toBeGreaterThan(30);
    expect(Object.values(neu).filter(Boolean).length).toBeGreaterThan(1_000);
    expect(neu).toEqual(alt);
  }, 300_000);

  it('kennen einen in derselben Anweisung angelegten Mandanten nicht', async () => {
    const neuerMandant = uuid('neu', 'client');
    const { mitPruefung, urteile } = await inProbewelt(async ({ tx, sql, tabellen }) => {
      await sql(VERSUCH);
      await sql(ANLEGEN);
      // `fremd` darf im offenen Modus für jeden nicht vertraulichen Mandanten schreiben.
      const [kanzlei, person, art] = KONTEXT.fremd;
      const mitPruefung = await tx.$queryRaw<Array<{ tabelle: string; anlegen: boolean }>>`
        SELECT tablename::text AS tabelle, bool_or(cmd IN ('INSERT', 'ALL')) AS anlegen
          FROM pg_policies WHERE with_check ~ '\\(client_id <> ALL' GROUP BY 1`;
      const mandant = `INSERT INTO client (id, tenant_id, kind, name, updated_at)
        VALUES ('${neuerMandant}', '${kanzlei}', 'NATPERS', 'Anna Muster', now())`;
      const urteile: Record<string, { vorher: boolean; zugleich: boolean }> = {};
      for (const { tabelle, anlegen } of mitPruefung) {
        const spalten = tabellen.get(tabelle)!;
        const zeileOffen = zeile(spalten, 'offen');
        const ersetzt = {
          ...Object.fromEntries(
            spalten
              .filter((s) => /^(created_by|author_id)$/.test(s.spalte))
              .map((s) => [s.spalte, person]),
          ),
          author_type: 'STAFF',
          client_id: neuerMandant,
          resource_id: neuerMandant,
        };
        const [{ einfuegung }] = await tx.$queryRawUnsafe<[{ einfuegung: string }]>(
          `SELECT pg_temp.anlegen(${[tabelle, namen(spalten), zeileOffen, JSON.stringify(ersetzt)]
            .map(text)
            .join(', ')}::jsonb) AS einfuegung`,
        );
        // Verläufe und Anhänge legt nur der Kontakt an; die Kanzlei ändert sie.
        const [befehl, weg] = anlegen
          ? [einfuegung, `DELETE FROM public."${tabelle}" WHERE ${zeileOffen}`]
          : [
              `UPDATE public."${tabelle}" SET client_id = '${neuerMandant}' WHERE ${zeileOffen}`,
              'SELECT 1',
            ];
        const versuch = async (versucht: string, vorher: string) => {
          const [{ ok }] = await tx.$queryRawUnsafe<[{ ok: boolean }]>(
            `SELECT pg_temp.versuch(${[versucht, vorher, kanzlei, person, art].map(text).join(', ')}) AS ok`,
          );
          return ok;
        };
        urteile[tabelle] = {
          vorher: await versuch(befehl, `${weg}; ${mandant}`),
          zugleich: await versuch(`WITH neu AS (${mandant}) ${befehl}`, weg),
        };
      }
      return { mitPruefung, urteile };
    });
    expect(mitPruefung.length).toBeGreaterThan(10);
    expect(urteile).toEqual(
      Object.fromEntries(
        mitPruefung.map(({ tabelle }) => [tabelle, { vorher: true, zugleich: false }]),
      ),
    );
  });

  it('zeigen Zeilen ohne Mandant nicht, weil die Ausschlussliste leer ist', async () => {
    const { falle, spalten, sichtbar } = await inProbewelt(async ({ tx, sql, als }) => {
      // NULL <> ALL ('{}') ist wahr: Ohne vertrauliche Mandanten ginge jede solche Zeile durch.
      const [{ falle }] = await tx.$queryRaw<[{ falle: boolean }]>`
        SELECT NULL::uuid <> ALL ('{}'::uuid[]) AS falle`;
      const spalten = await tx.$queryRaw<Array<{ policy: string }>>`
        SELECT p.tablename || '.' || p.policyname AS policy
          FROM pg_policies p
          JOIN information_schema.columns c
            ON c.table_schema = p.schemaname AND c.table_name = p.tablename
           AND c.column_name = 'client_id' AND c.is_nullable = 'YES'
         CROSS JOIN LATERAL (VALUES (p.qual), (p.with_check)) teil(bedingung)
         WHERE teil.bedingung ~ '\\(client_id <> ALL' AND teil.bedingung !~ 'client_id IS (NOT )?NULL'`;
      await sql(`UPDATE client SET vertraulich = false`);
      await sql(`UPDATE document SET client_id = NULL`);
      const lesen = (bestand: string) =>
        sql(`UPDATE notification SET client_id = NULL, ${bestand}`).then(() =>
          als('fremd', () => tx.$queryRaw<unknown[]>`SELECT 1 FROM notification`),
        );
      const neutral = `resource_type = 'document', resource_id = '${uuid('offen', 'document')}'`;
      const person = KONTEXT.fremd[1];
      return {
        falle,
        spalten,
        sichtbar: {
          neutralerVorgang: (await lesen(neutral)).length,
          vorgangEinesMandanten: (
            await lesen(`resource_type = 'client', resource_id = '${uuid('offen', 'client')}'`)
          ).length,
          mandantenpost: (
            await lesen(`${neutral}, kind = 'PORTAL_INBOX_ACTIVITY', staff_id = '${person}'`)
          ).length,
        },
      };
    });
    expect(falle).toBe(true);
    expect(spalten).toEqual([]);
    expect(sichtbar).toEqual({ neutralerVorgang: 2, vorgangEinesMandanten: 0, mandantenpost: 0 });
  });
});
