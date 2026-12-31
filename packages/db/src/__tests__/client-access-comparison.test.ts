// =============================================================================
// Vergleich je Person (scripts/verify-client-access.ts) an der Probewelt.
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-TENANT-RLS-001
//
// Eigene Kopien der Datenbank, je Fall eine:
//   richtig   die echten Policies; dazu Zeilen in jedem Zustand, für den es eine Regel gibt
//   vorher    wie vor der Mandantengrenze: Einige Tabellen prüfen nur die Kanzlei
//   fehler    einzelne Policies absichtlich geweitet oder verengt
//   offen, zu jede Policy zeigt alles oder nichts
// =============================================================================

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, escapeIdentifier } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { vergleiche, ZUGEWIESEN, type Vergleich } from '../../scripts/client-access-comparison';
import { hatAbweichung, kanzleiZeigen } from '../../scripts/client-access-report';
import { GRUNDREGELN, REGELN, type Zugang } from '../../scripts/client-access-rules';
import { katalogLesen } from '../../scripts/client-access-tables';
import { Sichten } from '../../scripts/client-access-views';
import { createPostgresAdapter } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';
import {
  bestandAnlegen,
  einfuegen,
  KONTEXT,
  PERSONEN,
  uuid,
  type Person,
  type Welt,
} from '../testing/probewelt';
import { mitDatenbank, prozessDatenbank } from '../testing/prozess-datenbank';
import { SONDERZEILEN } from '../testing/schutzklassen';
import { mandantentabellen } from '../testing/schutzziel';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Der Vergleich je Person braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const KANZLEIEN = [KONTEXT.leitung[0], KONTEXT.andereKanzlei[0]] as const;
const VERTRAULICH = uuid('vertraulich', 'client');
const ANDERER_KONTAKT = uuid('vertraulich', 'kontaktGesperrt');
const ANONYM = uuid('probe', 'anonymisiert');
const BEENDET = uuid('probe', 'beendet');
const KONTAKT_BEENDET = uuid('probe', 'kontakt am beendeten Mandat');
const PAKET = uuid('probe', 'uebergabepaket');
const STRUKTUR = uuid('probe', 'struktur');
const GEHEIM = uuid('probe', 'vertrauliche analyse');
const GEHEIM_OHNE_MANDANT = uuid('probe', 'vertrauliche analyse ohne mandant');

type Zusatz = readonly [tabelle: string, werte: Record<string, string | null>, welt?: Welt];

/** Zustände, zu denen weder die Probewelt noch SONDERZEILEN eine Zeile haben. */
const ZUSATZ: readonly Zusatz[] = [
  ['client', { id: ANONYM, vertraulich: 'false', anonymized_at: '2020-01-15' }],
  ['client', { id: BEENDET, vertraulich: 'false', mandate_ended_at: '2020-01-15' }],
  [
    'client_contact',
    { id: KONTAKT_BEENDET, client_id: BEENDET, email: 'kontaktbeendet@example.test' },
  ],
  ['invoice', { client_id: BEENDET }],
  ['power_of_attorney', { client_id: BEENDET, signer_contact_id: KONTAKT_BEENDET }],
  ['power_of_attorney', { signer_contact_id: ANDERER_KONTAKT }],
  ['client_interaction', { contact_id: ANDERER_KONTAKT }],
  ['tax_notice', { filing_id: null }],
  ['payroll_intake', {}],
  ['payroll_employer_grant', { contact_id: ANDERER_KONTAKT }],
  ['payroll_attachment', { audience: 'EMPLOYEE' }],
  ['payroll_attachment', { audience: 'EMPLOYER' }],
  ['payroll_attachment', { audience: 'STAFF' }],
  ['portal_inbox_read', { contact_id: ANDERER_KONTAKT }],
  ['portal_inbox_upload_batch', { created_by_contact_id: ANDERER_KONTAKT }],
  ['document', { vertraulich: 'true' }],
  ['risk_analysis', { id: GEHEIM, vertraulich: 'true' }, 'offen'],
  ['document', { analysis_id: GEHEIM }, 'offen'],
  // Ohne Mandanten ist niemand zuständig, auch nicht, wer es für einen anderen ist.
  ['risk_analysis', { id: GEHEIM_OHNE_MANDANT, vertraulich: 'true', client_id: null }, 'offen'],
  ['document', { analysis_id: GEHEIM_OHNE_MANDANT, client_id: null }, 'offen'],
  ['document', { id: PAKET }, 'offen'],
  [
    'mandate_artifact',
    {
      id: PAKET,
      kind: 'OFFBOARDING',
      structure_version_id: null,
      document_id: PAKET,
      document_version_id: null,
    },
    'offen',
  ],
  ['mandate_structure_version', { id: STRUKTUR }, 'offen'],
  [
    'mandate_structure_node',
    { version_id: STRUKTUR, linked_client_id: ANONYM, node_key: 'anonym' },
    'offen',
  ],
  [
    'mandate_artifact',
    {
      structure_version_id: STRUKTUR,
      document_id: null,
      document_version_id: null,
    },
    'offen',
  ],
  ['mandate_artifact', { client_id: ANONYM, document_id: null, document_version_id: null }],
  ['gwg_structure_binding', { structure_version_id: null }],
  [
    'risk_research_result',
    { research_request_id: null, marking_id: null, shelf_document_id: null },
  ],
];

/** Mehrere Zeilen je Kanzlei und Elternzeile; Schlüssel hinter Verweisen bleiben. */
const OHNE_EINDEUTIGKEIT = `DO $f$ DECLARE befehl text; BEGIN
    FOR befehl IN
      SELECT format('ALTER TABLE %s DROP CONSTRAINT %I', conrelid::regclass, conname)
        FROM pg_constraint WHERE contype = 'u' AND connamespace = 'public'::regnamespace
      UNION ALL
      SELECT format('DROP INDEX %s', i.indexrelid::regclass)
        FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
       WHERE i.indisunique AND c.relnamespace = 'public'::regnamespace
         AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p', 'u'))
    LOOP
      BEGIN EXECUTE befehl; EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
    END LOOP;
  END $f$`;

const jedePolicy = (tabelle: string, neu: string) => `DO $f$ DECLARE p record; BEGIN
    FOR p IN SELECT policyname FROM pg_policies WHERE tablename = '${tabelle}'
    LOOP EXECUTE format('DROP POLICY %I ON ${tabelle}', p.policyname); END LOOP;
    CREATE POLICY probe ON ${tabelle} USING (${neu});
  END $f$`;

const VORHER = [
  ...['invoice', 'request', 'tax_deadline', 'tax_filing', 'time_entry'].map((t) =>
    jedePolicy(t, 'tenant_id = app.current_tenant_id()'),
  ),
  jedePolicy('tax_notice', 'false'),
];

const IM_PORTAL = `tenant_id = app.current_tenant_id() AND client_id = app.contact_open_client_id()`;
const FEHLER = [
  // Zu weit: Entwürfe und Vollmachten im Portal, interne Zeiten für alle.
  `CREATE POLICY probe ON invoice FOR SELECT USING (${IM_PORTAL})`,
  `CREATE POLICY probe ON power_of_attorney FOR SELECT USING (${IM_PORTAL} AND status <> 'DRAFT')`,
  `CREATE POLICY probe ON time_entry FOR SELECT
     USING (tenant_id = app.current_tenant_id() AND client_id IS NULL AND app.client_scope() IS NOT NULL)`,
  // Zu eng: Erklärungen im Portal, Fristen für Hintergrundprozesse.
  `CREATE POLICY probe ON tax_filing AS RESTRICTIVE FOR SELECT
     USING (app.current_actor_type() <> 'CLIENT_CONTACT')`,
  `CREATE POLICY probe ON tax_deadline AS RESTRICTIVE FOR SELECT
     USING (app.current_actor_type() <> 'SYSTEM')`,
];

const FEHLERHAFT = ['invoice', 'power_of_attorney', 'time_entry', 'tax_filing', 'tax_deadline'];

describeWithDatabase('Vergleich je Person', () => {
  const quelle = new URL(process.env['DATABASE_URL']!).pathname.slice(1);
  const lauf = randomBytes(4).toString('hex');
  const ordner = mkdtempSync(join(tmpdir(), 'tt-zugriff-'));
  const server = new Client({
    connectionString: mitDatenbank(process.env['DATABASE_URL']!, 'postgres'),
    // Mit diesem Namen hält ein anderer Lauf die Datenbank nicht für einen Rest.
    application_name: `db-suiten ${lauf}`,
  });
  const kopien: string[] = [];
  const url = (name: string) => mitDatenbank(process.env['DATABASE_URL']!, name);
  const appUrl = (name: string) => mitDatenbank(process.env['DATABASE_APP_URL']!, name);

  async function kopie(vorlage: string, befehle: readonly string[] = []): Promise<string> {
    const name = prozessDatenbank(quelle.replace(/_vitest_.*$/u, ''), lauf, kopien.length + 1);
    kopien.push(name);
    await server.query(
      `CREATE DATABASE ${escapeIdentifier(name)} TEMPLATE ${escapeIdentifier(vorlage)}`,
    );
    const db = new Client({ connectionString: url(name) });
    await db.connect();
    for (const befehl of befehle) await db.query(befehl);
    await db.end();
    return name;
  }

  const lesend = async (connectionString: string) => {
    const db = new Client({ connectionString });
    await db.connect();
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return db;
  };

  /** Beide Kanzleien der Probewelt; ohne `alt` nur gegen das Soll. */
  async function vergleich(
    neu: string,
    alt?: string,
    { stichprobe = 100, zeit = Infinity, sichten = 200 } = {},
  ): Promise<Vergleich[]> {
    const offen = await Promise.all([
      lesend(appUrl(neu)),
      lesend(appUrl(neu)),
      lesend(url(neu)),
      ...(alt ? [lesend(appUrl(alt))] : []),
    ]);
    const [a, b, owner, davor] = offen as [Client, Client, Client, Client?];
    const prisma = new PrismaClient({ adapter: createPostgresAdapter(url(neu)) });
    try {
      return await prisma.$transaction(
        async (ownerTx) => {
          const ergebnis: Vergleich[] = [];
          for (const kanzlei of KANZLEIEN) {
            ergebnis.push(
              await vergleiche(
                { neu: [a, b], owner, ownerTx, ...(davor ? { alt: [davor] } : {}) },
                kanzlei,
                {
                  stichprobe,
                  zeit,
                  fortschritt: () => undefined,
                  aufschluesseln: { sichten, zeilen: 100_000 },
                },
              ),
            );
          }
          return ergebnis;
        },
        { timeout: 60_000 },
      );
    } finally {
      await prisma.$disconnect();
      await Promise.all(offen.map((db) => db.end()));
    }
  }

  const abweichungen = (v: readonly Vergleich[]) =>
    v.flatMap((k) => [...k.befunde, ...k.nichtAufgeschluesselt]);

  let richtig: string;

  beforeAll(async () => {
    await server.connect();
    richtig = await kopie(quelle);
    const prisma = new PrismaClient({ adapter: createPostgresAdapter(url(richtig)) });
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        const tabellen = await bestandAnlegen(tx);
        await tx.$executeRawUnsafe(OHNE_EINDEUTIGKEIT);
        const zeilen: readonly Zusatz[] = [
          ...SONDERZEILEN.filter((s) => mandantentabellen().includes(s.tabelle)).map(
            ({ tabelle, werte }) => [tabelle, werte] as const,
          ),
          ...ZUSATZ,
        ];
        for (const [nr, [tabelle, werte, welt = 'vertraulich']] of zeilen.entries()) {
          const spalten = tabellen.get(tabelle)!;
          const id = spalten.some((s) => s.spalte === 'id')
            ? { id: uuid('zusatz', String(nr)) }
            : undefined;
          await tx.$executeRawUnsafe(einfuegen(spalten, welt, { ...id, ...werte }));
        }
        for (const befehl of [
          `UPDATE workflow_item SET assignee_staff_id = '${KONTEXT.fachlich[1]}'
            WHERE id = '${uuid('vertraulich', 'workflow_item')}'`,
          `UPDATE tenant_setting SET value = '{"clientInbox":false}'
            WHERE tenant_id = '${KANZLEIEN[1]}' AND key = 'portal.features'`,
          // Sonst setzt es ein Trigger.
          `UPDATE document d SET has_mandate_artifact = true
            WHERE EXISTS (SELECT 1 FROM mandate_artifact a WHERE a.document_id = d.id)`,
        ]) {
          await tx.$executeRawUnsafe(befehl);
        }
      },
      { timeout: 60_000 },
    );
    await prisma.$disconnect();
  });

  afterAll(async () => {
    for (const name of kopien) {
      await server.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(name)} WITH (FORCE)`);
    }
    await server.end();
    rmSync(ordner, { recursive: true, force: true });
  });

  it.each(['OPEN', 'RESTRICTED'])(
    'die echten Policies ergeben keinen Befund (%s)',
    async (modus) => {
      const name = await kopie(richtig, [
        `UPDATE tenant_setting SET value = '{"clientAccessMode":"${modus}"}' WHERE key = 'access'`,
      ]);
      const ergebnis = await vergleich(name);
      expect(ergebnis[0]!.modus).toBe(modus);
      expect(abweichungen(ergebnis)).toEqual([]);
      const gesehen = new Set(
        ergebnis.flatMap((k) => k.personen.flatMap((p) => Object.keys(p.neu))),
      );
      expect(mandantentabellen().filter((t) => !gesehen.has(t))).toEqual([]);
      const personen = ergebnis[0]!.personen.map((p) => p.person);
      expect(personen).toContain(KONTEXT.pruefer[1]);
      expect(personen).not.toContain(KONTEXT.gesperrt[1]);
      expect(personen).not.toContain(KONTEXT.kontaktGesperrt[1]);
    },
  );

  it('zeigt eine Policy alles, fällt jede Tabelle auf und jede Regel wird als Grund genannt', async () => {
    const offen = await kopie(
      richtig,
      mandantentabellen().map((t) => jedePolicy(t, 'true')),
    );
    const befunde = (await vergleich(offen)).flatMap((k) => k.befunde);
    expect(new Set(befunde.map((b) => b.art))).toEqual(new Set(['zu weit']));
    const tabellen = new Set(befunde.map((b) => b.tabelle));
    expect(mandantentabellen().filter((t) => !tabellen.has(t))).toEqual([]);
    const genannt = new Set(befunde.flatMap((b) => Object.keys(b.regeln)));
    const alle = [...REGELN.map((r) => r.id), ...Object.keys(GRUNDREGELN)];
    expect(alle.filter((id) => !genannt.has(id))).toEqual([]);
  });

  it('zeigt eine Policy nichts, fällt jede Tabelle auf', async () => {
    const zu = await kopie(
      richtig,
      mandantentabellen().map((t) => jedePolicy(t, 'false')),
    );
    const befunde = (await vergleich(zu)).flatMap((k) => k.befunde);
    expect(new Set(befunde.map((b) => b.art))).toEqual(new Set(['zu eng']));
    const tabellen = new Set(befunde.map((b) => b.tabelle));
    expect(mandantentabellen().filter((t) => !tabellen.has(t))).toEqual([]);
  });

  describe('einzelne falsche Policies', () => {
    let name: string;
    beforeAll(async () => {
      name = await kopie(richtig, FEHLER);
    });

    it('meldet genau diese, mit Regel, Personen und Kennungen', async () => {
      const [kanzlei] = await vergleich(name);
      const kurz = [
        ...new Set(
          kanzlei!.befunde.map((b) =>
            [b.art, b.tabelle, b.konto, ...Object.keys(b.regeln)].join(' '),
          ),
        ),
      ].sort();
      expect(kurz).toEqual([
        'zu eng tax_deadline SYSTEM',
        'zu eng tax_filing CLIENT_CONTACT',
        // Der Bescheid ist nur über seine Erklärung sichtbar.
        'zu eng tax_notice CLIENT_CONTACT',
        'zu weit invoice CLIENT_CONTACT rechnung-entwurf',
        'zu weit power_of_attorney CLIENT_CONTACT nicht-im-portal',
        'zu weit time_entry STAFF zeit-intern',
      ]);
      const befund = (person: Person, tabelle: string) =>
        kanzlei!.befunde.find((b) => b.person === KONTEXT[person][1] && b.tabelle === tabelle);
      expect(befund('system', 'tax_deadline')).toMatchObject({
        anzahl: 2,
        kennungen: [uuid('offen', 'tax_deadline'), uuid('vertraulich', 'tax_deadline')].sort(),
      });
      expect(befund('kontakt', 'tax_filing')!.kennungen).toEqual([
        uuid('vertraulich', 'tax_filing'),
      ]);
      expect(befund('fremd', 'time_entry')).toMatchObject({ anzahl: 1 });
      expect(befund('zustaendig', 'time_entry')).toBeUndefined();
    });

    it('verschweigt keine Abweichung, deren Zeilen es nicht einzeln bestimmt', async () => {
      const genau = (await vergleich(name))[0]!;
      const [grob] = await vergleich(name, undefined, { sichten: 0 });
      expect(grob!.befunde).toEqual([]);
      expect(grob!.nichtAufgeschluesselt.map((o) => o.was)).not.toContain('Änderung');
      const jeTabelle = (liste: ReadonlyArray<{ tabelle: string; personen: number }>) =>
        Object.fromEntries(liste.map((o) => [o.tabelle, o.personen]));
      const erwartet = [...FEHLERHAFT, 'tax_notice'].map((tabelle) => ({
        tabelle,
        personen: genau.befunde.filter((b) => b.tabelle === tabelle).length,
      }));
      expect(jeTabelle(grob!.nichtAufgeschluesselt)).toEqual(jeTabelle(erwartet));
      expect(hatAbweichung(grob!)).toBe(true);
    });

    it('sagt bei zu engen Policies, ob die Zeilen vorher sichtbar waren', async () => {
      const vorher = (await vergleich(name, richtig))[0]!.befunde
        .filter((b) => b.art === 'zu eng')
        .map((b) => b.vorher);
      expect(new Set(vorher)).toEqual(new Set(['sichtbar']));
    });

    it('jede zusammengefasste Sicht stimmt mit der einzeln gemessenen überein', async () => {
      const verbindungen = await Promise.all([lesend(appUrl(name)), lesend(appUrl(name))]);
      const [db] = verbindungen;
      try {
        const zugaenge = PERSONEN.filter((p) => KONTEXT[p][0] === KANZLEIEN[0]).map(
          (p): Zugang => ({
            id: KONTEXT[p][1],
            konto: KONTEXT[p][2] as Zugang['konto'],
            erlaubt: null,
            leitung: false,
            rechte: new Set(),
            portalOffen: false,
          }),
        );
        const tabellen = mandantentabellen();
        const sichten = new Sichten(
          'Probe',
          verbindungen,
          await katalogLesen(db),
          KANZLEIEN[0],
          zugaenge,
        );
        await sichten.messen(tabellen, {
          stichprobe: 1,
          zeit: { rest: Infinity },
          fortschritt: () => undefined,
        });
        expect(sichten.messungen).toBeLessThan(zugaenge.length * tabellen.length);
        const falsch: string[] = [];
        for (const tabelle of tabellen) {
          await sichten.kennungen(tabelle, zugaenge, (zugang, einzeln) => {
            const { anzahl } = sichten.bestand(tabelle, zugang)!;
            if (anzahl !== einzeln.length) falsch.push(`${tabelle} ${zugang.id}`);
          });
        }
        expect(falsch).toEqual([]);
      } finally {
        await Promise.all(verbindungen.map((v) => v.end()));
      }
    });

    it('reicht die Zeit nicht, nennt das Ergebnis Tabelle und Größe der Stichprobe', async () => {
      const [knapp] = await vergleich(name, undefined, { stichprobe: 1, zeit: 0 });
      expect(knapp!.kontakte).toBeGreaterThan(1);
      const rechnungen = knapp!.nichtGeprueft.neu.find((u) => u.tabelle === 'invoice')!;
      expect(rechnungen.von).toBe(knapp!.kontakte);
      expect(rechnungen.geprueft).toBeGreaterThanOrEqual(1);
      expect(rechnungen.geprueft).toBeLessThan(rechnungen.von);
      // Mitarbeitende und Hintergrundprozesse sind trotzdem alle geprüft.
      expect(knapp!.befunde.map((b) => b.tabelle)).toEqual(
        expect.arrayContaining(['tax_deadline', 'time_entry']),
      );
      const zeilen = kanzleiZeigen(knapp!, false).join('\n');
      expect(zeilen).toContain(`    invoice: ${rechnungen.geprueft} von ${rechnungen.von}`);
      expect(zeilen).toMatch(/FEHLER zu weit: \d+ von \d+ geprüften Kontakten, Tabelle invoice/);
      expect((await vergleich(name))[0]!.nichtGeprueft.neu).toEqual([]);
    });
  });

  it('erklärt jede Änderung gegenüber vorher mit der Regel, die Zeilen verbirgt', async () => {
    const vorher = await kopie(richtig, VORHER);
    const [kanzlei] = await vergleich(richtig, vorher);
    expect(kanzlei!.befunde).toEqual([]);
    const verlust = (regel: string, konto: string) =>
      kanzlei!.verluste.find((e) => e.regel === regel && e.konto === konto);
    // Kinder ohne eigene Mandantenprüfung folgen der Elternzeile.
    expect(Object.keys(verlust('mandant', 'STAFF')!.zeilen).sort()).toEqual([
      'invoice',
      'invoice_position',
      'request',
      'request_internal_comment',
      'request_response',
      'tax_deadline',
      'tax_filing',
      'time_entry',
    ]);
    expect(verlust('rechnung-entwurf', 'CLIENT_CONTACT')!.zeilen).toEqual({ invoice: 1 });
    expect(verlust('portal-ruht', 'CLIENT_CONTACT')).toMatchObject({
      personen: 1,
      zeilen: { invoice: 1 },
    });
    expect(verlust('fremder-mandant', 'CLIENT_CONTACT')).toBeDefined();
    expect(verlust('nicht-im-portal', 'CLIENT_CONTACT')!.zeilen).toHaveProperty('tax_deadline');
    expect(verlust('prueferkonto', 'FIBU_AUDITOR')).toMatchObject({ personen: 1 });
    expect(new Set(kanzlei!.hinzugekommen.map((h) => h.tabelle))).toEqual(new Set(['tax_notice']));
    const fremd = kanzlei!.personen.find((p) => p.person === KONTEXT.fremd[1])!;
    expect(fremd.fristenAlt! - fremd.fristenNeu).toBeGreaterThanOrEqual(0);
    expect(fremd.neuGesamt).toBe(fremd.soll);
  });

  it('nennt Zugewiesenes ohne Zugriff auf den Mandanten', async () => {
    const [kanzlei] = await vergleich(richtig);
    const zugewiesen = kanzlei!.zugewiesen.map((z) => [z.person, z.bezug, z.kennung, z.mandanten]);
    expect(zugewiesen).toEqual(
      expect.arrayContaining([
        [
          KONTEXT.fachlich[1],
          'client_responsibility.role',
          `FACHLICH ${VERTRAULICH}`,
          [VERTRAULICH],
        ],
        [
          KONTEXT.fachlich[1],
          'workflow_item.assignee_staff_id',
          uuid('vertraulich', 'workflow_item'),
          [VERTRAULICH],
        ],
        [
          KONTEXT.vertretung[1],
          'client_responsibility.role',
          `VERTRETER ${VERTRAULICH}`,
          [VERTRAULICH],
        ],
      ]),
    );
    expect(zugewiesen).toHaveLength(3);
    const db = await lesend(url(richtig));
    for (const [tabelle, spalte] of ZUGEWIESEN) {
      await db.query(`SELECT "${spalte}" FROM public."${tabelle}" LIMIT 0`);
    }
    await db.end();
  });

  describe('der Befehl', () => {
    const befehl = (env: Record<string, string | undefined>, ...optionen: string[]) =>
      new Promise<{ code: unknown; text: string }>((fertig) => {
        execFile(
          process.execPath,
          ['--import', 'tsx', 'scripts/verify-client-access.ts', '--parallel', '2', ...optionen],
          {
            cwd: fileURLToPath(new URL('../..', import.meta.url)),
            env: { ...process.env, ...env },
          },
          (fehler, stdout, stderr) => fertig({ code: fehler?.code ?? 0, text: stdout + stderr }),
        );
      });
    const an = (name: string) => ({ DATABASE_URL: url(name), DATABASE_APP_URL: appUrl(name) });

    it('endet mit 0 und sagt, dass nichts zu tun ist', async () => {
      const { code, text } = await befehl(an(richtig), '--alt', richtig);
      expect(code, text).toBe(0);
      expect(text).toContain('ERGEBNIS: BESTANDEN');
      expect(text).toContain('Es ist nichts zu tun.');
      expect(text).toContain('Gegenüber vorher hat sich nichts geändert.');
      expect(text).not.toContain('FEHLER');
    });

    it('endet bei Abweichungen mit 1, nennt die Schritte und keine Inhalte', async () => {
      const name = await kopie(richtig, FEHLER);
      // Der Ordner des Aufrufs, nicht der des Pakets.
      const umgebung = { ...an(name), INIT_CWD: ordner };
      const { code, text } = await befehl(umgebung, '--json', 'ergebnis.json');
      expect(code, text).toBe(1);
      expect(text).toMatch(/FEHLER zu weit: \d+ Kontakte?, Tabelle invoice: \d+ Zeilen sichtbar/);
      expect(text).toContain('Verborgen sein müssten: Rechnungsentwürfe; Regel rechnung-entwurf');
      expect(text).toMatch(/FEHLER zu eng: Hintergrundprozesse, Tabelle tax_deadline: 2 Zeilen/);
      expect(text).toContain('Was zu tun ist:');
      expect(text).toContain('disaster-recovery.md, Abschnitt 9.3');
      expect(text).not.toContain('@');
      const gelesen = JSON.parse(
        readFileSync(join(ordner, 'ergebnis.json'), 'utf8'),
      ) as Vergleich[];
      // Die Vorlage enthält auch Kanzleien gleichzeitig laufender Suiten.
      const db = await lesend(url(name));
      const { rows } = await db.query<{ id: string }>('SELECT id FROM tenant');
      await db.end();
      expect(gelesen.map((v) => v.kanzlei).sort()).toEqual(rows.map(({ id }) => id).sort());
    });

    it.each([
      ['ohne Verbindung der App-Rolle', () => '', [], 'DATABASE_APP_URL ist nicht gesetzt'],
      ['mit dem Eigentümer als App-Rolle', url, [], 'Erwartet ist taxtronik_app'],
      ['bei zwei Datenbanken', () => appUrl(quelle), [], 'nennen verschiedene Datenbanken'],
      ['ohne die genannte Kopie', appUrl, ['--alt', 'fehlt'], 'gibt es auf diesem Server nicht'],
      ['bei einer falschen Zahl', appUrl, ['--minuten', 'x'], '--minuten erwartet eine ganze Zahl'],
      ['bei einer unbekannten Option', appUrl, ['--alles'], '--alles'],
    ] as const)('endet %s mit 2', async (_fall, app, optionen, meldung) => {
      const umgebung = { DATABASE_URL: url(richtig), DATABASE_APP_URL: app(richtig) };
      const { code, text } = await befehl(umgebung, ...optionen);
      expect(code, text).toBe(2);
      expect(text).toContain('ERGEBNIS: NICHT GEPRÜFT');
      expect(text).toContain(meldung);
    });
  });
});
