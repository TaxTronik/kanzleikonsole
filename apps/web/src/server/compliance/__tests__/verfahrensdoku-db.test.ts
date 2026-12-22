// Fachkatalog: GOBD-VERFAHRENSDOKU-001
//
// Verfahrensdokumentation aus dem Stand einer Kanzlei in PostgreSQL, gelesen als
// Rolle taxtronik_app: Zeitstempelstelle in derselben Auflösung wie der Worker,
// Sicherungsstatus aus letztem und letztem erfolgreichen Lauf, vollständige
// Modulliste. Geprüft wird jeweils das erzeugte Dokument.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import { BOOLEAN_MODULE_KEYS } from '@taxtronik/db/tenant-modules';
import { buildVerfahrensdoku, collectVerfahrensdokuData } from '../verfahrensdoku';

// Lokal per VERFAHRENSDOKU_DB_TEST=1, im db-Job per DB_TESTS=1. In CI scheitert
// die Suite ohne Opt-in, statt still übersprungen zu werden.
const enabled = process.env['VERFAHRENSDOKU_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('VERFAHRENSDOKU_DB_TEST=1 oder DB_TESTS=1 fehlt.');
}

(enabled ? describe : describe.skip)('Verfahrensdokumentation aus PostgreSQL', () => {
  let owner: InstanceType<typeof PrismaClient>;
  let tenantId: string;

  beforeAll(() => {
    owner = new PrismaClient({
      adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
    });
  });
  beforeEach(async () => {
    vi.stubEnv('TIMESTAMP_AUTHORITY_URL', '');
    const tenant = await owner.tenant.create({
      data: { slug: `verfahrensdoku-${randomUUID()}`, name: 'Musterkanzlei Beispiel' },
    });
    tenantId = tenant.id;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await owner.tenant.delete({ where: { id: tenantId } });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  async function dokument(): Promise<string> {
    const ctx = { tenantId, actorId: null, actorType: 'SYSTEM' as const };
    return buildVerfahrensdoku(await collectVerfahrensdokuData(ctx, 'Anna Muster'));
  }

  async function setting(key: string, value: object): Promise<void> {
    await owner.tenantSetting.create({ data: { tenantId, key, value } });
  }

  async function backup(startedAt: string, status: 'SUCCESS' | 'FAILED' | 'RUNNING') {
    await owner.backupRecord.create({
      data: {
        tenantId,
        startedAt: new Date(startedAt),
        status,
        ...(status === 'SUCCESS'
          ? {
              sizeBytes: 5n * 1024n * 1024n,
              finishedAt: new Date(Date.parse(startedAt) + 5 * 60_000),
            }
          : {}),
      },
    });
  }

  describe('Zeitstempelstelle: Einstellung → TIMESTAMP_AUTHORITY_URL → GlobalSign', () => {
    it('nennt ohne Einstellung die Adresse der Umgebung statt GlobalSign', async () => {
      vi.stubEnv(
        'TIMESTAMP_AUTHORITY_URL',
        'https://nutzer:geheim@tsa.example.test/tsr?token=geheim',
      );
      const md = await dokument();
      expect(md).toContain('**https://tsa.example.test/tsr** (Vorgabe der Betriebsumgebung)');
      expect(md).not.toContain('**GlobalSign**');
      expect(md).not.toContain('geheim');
    });

    it('nennt die gespeicherte Auswahl vor der Umgebung', async () => {
      vi.stubEnv('TIMESTAMP_AUTHORITY_URL', 'https://tsa.example.test/tsr');
      await setting('evidence.tsa', { providerId: 'freetsa', customUrl: '' });
      const md = await dokument();
      expect(md).toContain('**FreeTSA** (Einstellung der Kanzlei)');
      expect(md).not.toContain('tsa.example.test');
    });

    it('nennt ohne Einstellung und Umgebung die Vorgabe GlobalSign', async () => {
      expect(await dokument()).toContain('**GlobalSign** (Standardvorgabe)');
    });
  });

  it('warnt, wenn seit Tagen keine Sicherung mehr gelaufen ist', async () => {
    // Ausgefallener Worker: kein FAILED, die letzte erfolgreiche Sicherung veraltet nur.
    await backup('2026-12-10T01:00:00Z', 'SUCCESS');
    const md = await dokument();
    expect(md).toContain('Letzte erfolgreiche Sicherung: 10.12.2026, 02:00:00 (5 MB)');
    expect(md).toContain('älter als 26 Stunden. Maßnahme erforderlich!');
  });

  it('nennt nach einer fehlgeschlagenen Sicherung Warnung und letzte erfolgreiche', async () => {
    await backup('2026-12-19T01:00:00Z', 'SUCCESS');
    await backup('2026-12-20T01:00:00Z', 'FAILED');
    const md = await dokument();
    expect(md).toContain('Letzte erfolgreiche Sicherung: 19.12.2026, 02:00:00 (5 MB)');
    expect(md).toContain('Letzter Sicherungslauf: 20.12.2026, 02:00:00 — FEHLGESCHLAGEN');
    expect(md).toContain('Maßnahme erforderlich!');
  });

  it('nennt jedes eingeschaltete Modul und die Betriebsmodi', async () => {
    await setting('modules', {
      ...Object.fromEntries(BOOLEAN_MODULE_KEYS.map((key) => [key, true])),
      invoiceMode: 'IN_APP',
      poaMode: 'MARKDOWN_OTP',
    });
    const md = await dokument();
    const line = /Aktive Module: ([^\n]*)/.exec(md)?.[1] ?? '';
    // Tax-CMS und fibu wirken nur mit eingerichtetem Dienst und stehen gesondert.
    expect(line.split(', ')).toHaveLength(BOOLEAN_MODULE_KEYS.length - 2);
    for (const label of ['Personalfragebogen', 'Smart-Mailbox', 'Sanktions- und PEP-Prüfung']) {
      expect(line).toContain(label);
    }
    expect(md).toContain('Rechnungen: In-App (Erstellung mit XRechnung/ZUGFeRD)');
    expect(md).toContain('Vollmachten: In-App (Signatur per E-Mail-Code)');
    expect(md).toMatch(/Tax-CMS: Modul eingeschaltet, Dienst nicht eingerichtet/);
    expect(md).toMatch(
      /Finanzbuchführung \(fibu\): Modul eingeschaltet, Dienst nicht eingerichtet/,
    );
  });
});
