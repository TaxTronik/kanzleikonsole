// =============================================================================
// Vergleich je Person (scripts/verify-client-access.ts) an der Probewelt.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Eigene Kopie der Datenbank im Zustand `vergleich` (testing/sichten/stand.ts): Die neue
// Sicht begrenzt tax_deadline richtig, sperrt tax_notice für alle und lässt den Rest, wie
// er war.
// =============================================================================

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, escapeIdentifier } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  tabellenMitMandant,
  vergleiche,
  ZUGEWIESEN,
  type Befund,
  type Vergleich,
} from '../../scripts/client-access-comparison';
import { createPostgresAdapter } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';
import { bestandAnlegen, KONTEXT, uuid, type Person } from '../testing/probewelt';
import { mitDatenbank, prozessDatenbank } from '../testing/prozess-datenbank';
import { NEUE_SICHT, sichten, standLesen } from '../testing/sichten/stand';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Vergleich je Person braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const NEUER_STAND = `
  CREATE FUNCTION app.probe_zugriff(p_client uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp' AS $f$
    SELECT CASE app.current_actor_type()
      WHEN 'SYSTEM' THEN true
      WHEN 'CLIENT_CONTACT' THEN EXISTS (SELECT 1 FROM public.client_contact k
        WHERE k.id = app.current_actor_id() AND k.client_id = p_client AND k.active)
      ELSE app.notification_staff_can_access_client(app.current_tenant_id(), app.current_actor_id(), p_client)
        AND EXISTS (SELECT 1 FROM public.staff_user s
          WHERE s.id = app.current_actor_id() AND s.account_kind = 'STAFF') END $f$;
  DO $f$ DECLARE p record; BEGIN
    FOR p IN SELECT policyname, tablename FROM pg_policies WHERE tablename IN ('tax_deadline', 'tax_notice')
    LOOP EXECUTE format('DROP POLICY %I ON %I', p.policyname, p.tablename); END LOOP;
  END $f$;
  CREATE POLICY richtig ON tax_deadline
    USING (tenant_id = app.current_tenant_id() AND app.probe_zugriff(client_id));
  CREATE POLICY zu_eng ON tax_notice USING (false);`;

describeWithDatabase('Vergleich je Person', () => {
  const quelle = new URL(process.env['DATABASE_URL']!).pathname.slice(1);
  const lauf = randomBytes(4).toString('hex');
  const name = prozessDatenbank(quelle.replace(/_vitest_.*$/u, ''), lauf, 1);
  const url = mitDatenbank(process.env['DATABASE_URL']!, name);
  const appUrl = mitDatenbank(process.env['DATABASE_APP_URL']!, name);
  const ordner = mkdtempSync(join(tmpdir(), 'tt-zugriff-'));
  const server = new Client({
    connectionString: mitDatenbank(process.env['DATABASE_URL']!, 'postgres'),
    // Mit diesem Namen hält ein anderer Lauf die Datenbank nicht für einen Rest.
    application_name: `db-suiten ${lauf}`,
  });
  const prisma = new PrismaClient({ adapter: createPostgresAdapter(url) });
  const kanzlei = KONTEXT.leitung[0];
  let ergebnis: Vergleich;

  const lesend = async (connectionString: string, options = '') => {
    const db = new Client({ connectionString, options });
    await db.connect();
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return db;
  };

  beforeAll(async () => {
    await server.connect();
    await server.query(
      `CREATE DATABASE ${escapeIdentifier(name)} TEMPLATE ${escapeIdentifier(quelle)}`,
    );
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        await bestandAnlegen(tx);
        await tx.$executeRawUnsafe(
          `UPDATE workflow_item SET assignee_staff_id = '${KONTEXT.fachlich[1]}'
            WHERE id = '${uuid('vertraulich', 'workflow_item')}'`,
        );
        await tx.$executeRawUnsafe(
          `UPDATE document SET client_id = NULL WHERE id = '${uuid('offen', 'document')}'`,
        );
      },
      { timeout: 60_000 },
    );
    const datei = join(ordner, 'neu.sql');
    writeFileSync(datei, NEUER_STAND);
    const admin = new Client({ connectionString: url });
    await admin.connect();
    const stand = sichten(await standLesen(admin), await standLesen(admin, datei));
    await admin.query(stand.skripte.vergleich);
    await admin.end();

    const [alt, neu, owner] = [
      await lesend(appUrl),
      await lesend(appUrl, NEUE_SICHT),
      await lesend(url),
    ];
    try {
      ergebnis = await prisma.$transaction(
        (ownerTx) => vergleiche({ alt, neu, owner, ownerTx }, kanzlei),
        { timeout: 60_000 },
      );
    } finally {
      await Promise.all([alt.end(), neu.end(), owner.end()]);
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await server.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
    await server.end();
    rmSync(ordner, { recursive: true, force: true });
  });

  const befunde = (person: Person, ...tabellen: string[]) =>
    ergebnis.befunde
      .filter((b) => b.person === KONTEXT[person][1] && tabellen.includes(b.tabelle))
      .map((b: Befund) => [b.art, b.tabelle, b.kennungen]);
  const VERTRAULICH = uuid('vertraulich', 'client');

  it('eine Policy nach ACCESS-CLIENT-MODE-001 ergibt für niemanden einen Befund', () => {
    expect(ergebnis.befunde.filter((b) => b.tabelle === 'tax_deadline')).toEqual([]);
    const sicht = (person: Person) =>
      ergebnis.messwerte.find(
        (m) => m.person === KONTEXT[person][1] && m.tabelle === 'tax_deadline',
      )!;
    expect(sicht('fremd')).toMatchObject({ alt: { anzahl: 2 }, neu: { anzahl: 1 } });
    expect(sicht('fremd').neu).toEqual(sicht('fremd').soll);
    expect(sicht('leitung')).toMatchObject({ alt: { anzahl: 2 }, neu: { anzahl: 2 } });
    expect(sicht('pruefer').neu.anzahl).toBe(0);
  });

  it('zu weit: Zeilen des vertraulichen Mandanten für Personen ohne Zugriff', () => {
    const request = [['zu weit', 'request', [uuid('vertraulich', 'request')]]];
    for (const person of ['fremd', 'vertretung', 'fachlich', 'kontaktZweitprofil'] as const) {
      expect(befunde(person, 'request'), person).toEqual(request);
    }
    expect(befunde('pruefer', 'request')[0]![2]).toHaveLength(2);
    for (const person of ['leitung', 'zustaendig'] as const) {
      expect(befunde(person, 'request'), person).toEqual([]);
    }
  });

  it('zu eng: Zeilen, die Berechtigte und der Systemprozess verlieren', () => {
    const beide = [uuid('offen', 'tax_notice'), uuid('vertraulich', 'tax_notice')].sort();
    expect(befunde('zustaendig', 'tax_notice')).toEqual([['zu eng', 'tax_notice', beide]]);
    expect(befunde('system', 'tax_notice')).toEqual([['zu eng', 'tax_notice', beide]]);
    expect(befunde('fremd', 'tax_notice')).toEqual([
      ['zu eng', 'tax_notice', [uuid('offen', 'tax_notice')]],
    ]);
    expect(befunde('kontakt', 'tax_notice')).toEqual([
      ['zu eng', 'tax_notice', [uuid('vertraulich', 'tax_notice')]],
    ]);
  });

  it('nennt Zugewiesenes ohne Zugriff und Zeilen ohne Mandant, inaktive Konten fehlen', () => {
    expect(ergebnis.zugewiesen).toEqual(
      expect.arrayContaining([
        {
          person: KONTEXT.fachlich[1],
          bezug: 'client_responsibility.role',
          kennung: `FACHLICH ${VERTRAULICH}`,
          mandanten: [VERTRAULICH],
        },
        {
          person: KONTEXT.fachlich[1],
          bezug: 'workflow_item.assignee_staff_id',
          kennung: uuid('vertraulich', 'workflow_item'),
          mandanten: [VERTRAULICH],
        },
        expect.objectContaining({
          person: KONTEXT.vertretung[1],
          kennung: `VERTRETER ${VERTRAULICH}`,
        }),
      ]),
    );
    expect(ergebnis.zugewiesen).toHaveLength(3);
    expect(ergebnis.ohneMandant).toContainEqual({
      person: KONTEXT.fremd[1],
      tabelle: 'document',
      alt: 1,
      neu: 1,
    });
    const personen = new Set(ergebnis.messwerte.map((m) => m.person));
    expect(personen).not.toContain(KONTEXT.gesperrt[1]);
    expect(personen).not.toContain(KONTEXT.kontaktGesperrt[1]);
  });

  it('kennt zu jeder Tabelle mit Mandantenbezug den Weg zum Mandanten', async () => {
    const db = await lesend(url);
    try {
      const tabellen = await tabellenMitMandant(db);
      for (const [name, spalte] of ZUGEWIESEN) {
        await db.query(`SELECT "${spalte}" FROM public."${name}" LIMIT 0`);
      }
      const zuordnung: Record<string, string[]> = {};
      for (const t of tabellen) {
        const { rows } = await db.query<{ m: string[] }>(
          `SELECT ${t.mandanten} AS m FROM public."${t.name}" t WHERE ${t.kennung} IN
             (SELECT ${t.kennung} FROM public."${t.name}" t ORDER BY 1)`,
        );
        zuordnung[t.name] = [...new Set(rows.flatMap((zeile) => zeile.m))];
      }
      const ohne = Object.keys(zuordnung).filter((t) => !zuordnung[t]!.includes(VERTRAULICH));
      // Den Kontakt eines Exports füllt die Probewelt nicht, er hat keinen Fremdschlüssel.
      expect(ohne).toEqual(['dsgvo_export']);
    } finally {
      await db.end();
    }
  });

  it('der Befehl gibt nur Zahlen und Kennungen aus und endet bei Befunden mit 1', async () => {
    const datei = join(ordner, 'ergebnis.json');
    const befehl = await new Promise<{ code: unknown; text: string }>((fertig) => {
      execFile(
        'pnpm',
        ['exec', 'tsx', 'scripts/verify-client-access.ts', '--alt', name, '--json', datei],
        {
          cwd: fileURLToPath(new URL('../..', import.meta.url)),
          env: { ...process.env, DATABASE_URL: url, DATABASE_APP_URL: appUrl },
        },
        (fehler, stdout, stderr) => fertig({ code: fehler?.code ?? 0, text: stdout + stderr }),
      );
    });
    expect(befehl.code, befehl.text).toBe(1);
    expect(befehl.text).toMatch(
      /FEHLER zu weit: STAFF [0-9a-f-]{36} \w+, \d+ Zeilen: [0-9a-f-]{36}/,
    );
    expect(befehl.text).toMatch(/und \d+ weitere Befunde, vollständig mit --json/);
    expect(befehl.text).not.toContain('@');
    const gelesen = JSON.parse(readFileSync(datei, 'utf8')) as Vergleich[];
    // Beide Verbindungen des Befehls sehen hier den alten Stand: nichts ging verloren.
    const { befunde: gemeldet } = gelesen.find((v) => v.kanzlei === kanzlei)!;
    expect(new Set(gemeldet.map((b) => b.art))).toEqual(new Set(['zu weit']));
    expect(gemeldet).toContainEqual(
      expect.objectContaining({ person: KONTEXT.fremd[1], tabelle: 'tax_deadline', anzahl: 1 }),
    );
  });
});
