// Fachkatalog: DOC-VERSION-IMMUTABILITY-001
//
// DATEV-Belegexport gegen PostgreSQL als taxtronik_app: Papierkorb, Kalendertage
// der Kanzlei und Beträge in index.csv. Ersetzt sind Sitzung, Rate-Limit und
// Object Store.
import { createHash, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { unzipSync } from 'fflate';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';
import { putMemoryObject } from '@/server/documents/__tests__/memory-object-store';

const h = vi.hoisted(() => ({ staff: null as unknown }));

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => h.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  checkStaffExportLimit: async () => ({ ok: true }),
}));
vi.mock('@taxtronik/storage', async (importOriginal) =>
  (await import('@/server/documents/__tests__/memory-object-store')).memoryStorageModule(
    await importOriginal(),
  ),
);

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { GET } from '../route';

const BYTES = Buffer.from('%PDF-1.7\nBeleg');

dbSuite('DATEV-Belegexport gegen PostgreSQL', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
  });
  beforeEach(async () => {
    f = await createInboxDbFixture(owner);
    h.staff = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    // Die synthetischen Tenants bleiben mit ihren unveränderlichen Versionen und
    // Audit-Zeilen in der Wegwerf-Datenbank.
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  async function beleg(
    title: string,
    data: {
      createdAt?: Date;
      deletedAt?: Date;
      scanStatus?: 'CLEAN' | 'INFECTED';
      analysisId?: string;
      requiresPayrollAccess?: boolean;
    } = {},
  ): Promise<string> {
    const { id } = await owner.document.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        title,
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
        createdAt: data.createdAt ?? new Date(),
        deletedAt: data.deletedAt ?? null,
        analysisId: data.analysisId ?? null,
        requiresPayrollAccess: data.requiresPayrollAccess ?? false,
      },
      select: { id: true },
    });
    const ref = { bucket: 'gobd', key: `tenants/${f.tenantId}/gobd/${id}`, versionId: `v-${id}` };
    putMemoryObject(ref, BYTES);
    await owner.documentVersion.create({
      data: {
        documentId: id,
        versionNo: 1,
        storageBucket: ref.bucket,
        storageKey: ref.key,
        storageVersionId: ref.versionId,
        sha256: createHash('sha256').update(BYTES).digest(),
        sizeBytes: BigInt(BYTES.length),
        scanStatus: data.scanStatus ?? 'CLEAN',
        scanCompletedAt: new Date(),
        mimeType: 'application/pdf',
        createdById: f.adminId,
      },
    });
    return id;
  }

  const abrufen = (query = '') =>
    GET(
      new NextRequest(
        `http://localhost:3000/api/staff/clients/${f.clientId}/datev-belege-export${query}`,
      ),
      { params: Promise.resolve({ id: f.clientId }) },
    );

  async function exportieren(query = '') {
    const response = await abrufen(query);
    expect(response.status).toBe(200);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const text = (name: string) => Buffer.from(files[name]!).toString('utf8');
    return {
      zipName: /filename="(.*)"/.exec(response.headers.get('content-disposition') ?? '')?.[1],
      belege: Object.keys(files).filter((name) => name.startsWith('belege/')),
      rows: text('index.csv')
        .replace(/^\uFEFF/, '')
        .split('\r\n')
        .slice(1),
      manifest: text('manifest.txt'),
    };
  }

  it('lässt Belege im Papierkorb aus und nennt sie im Manifest', async () => {
    const kept = await beleg('Eingangsrechnung');
    await beleg('Falscher Mandant', { deletedAt: new Date() });
    await beleg('Zweiter\nIrrläufer', { deletedAt: new Date() });

    const result = await exportieren();

    expect(result.belege).toEqual(['belege/0001_Eingangsrechnung.pdf']);
    expect(result.rows).toHaveLength(1);
    expect(result.manifest).toContain('Anzahl Belege: 1 (von 1 insgesamt)');
    expect(result.manifest).toContain(
      'Nicht exportiert: Belege im Papierkorb (2)\r\n- Falscher Mandant\r\n- Zweiter Irrläufer\r\n',
    );
    const audit = await owner.auditLog.findFirstOrThrow({
      where: { tenantId: f.tenantId, action: 'client.belege.export' },
      orderBy: { id: 'desc' },
    });
    expect(audit.after).toMatchObject({
      documents: 1,
      documentIds: [kept],
      omittedInTrash: 2,
      omittedNotReady: 0,
    });
  });

  it('nennt auch Belege ohne bestandene Virenprüfung, sonst keinen Abschnitt', async () => {
    await beleg('Sauber');
    expect((await exportieren()).manifest).not.toContain('Nicht exportiert');
    await beleg('Abgewiesen', { scanStatus: 'INFECTED' });
    const { belege, manifest } = await exportieren();
    expect(belege).toEqual(['belege/0001_Sauber.pdf']);
    expect(manifest).toContain(
      'Nicht exportiert: Belege ohne bestandene Virenprüfung (1)\r\n- Abgewiesen\r\n',
    );
    expect(manifest).not.toContain('Papierkorb');
  });

  // ACCESS-CLIENT-MODE-001: Wer am Mandanten arbeiten darf, sieht einzelne Belege
  // trotzdem nicht (Lohnkennzeichen, vertrauliche Subsumtion). Der Export ist dann
  // unvollständig; wer ihn weitergibt, muss das am Archiv erkennen, ohne die Titel.
  it.each([
    ['mit Lohnkennzeichen', async () => ({ requiresPayrollAccess: true })],
    [
      'einer vertraulichen Subsumtion',
      async () => ({
        analysisId: (
          await owner.riskAnalysis.create({
            data: {
              tenantId: f.tenantId,
              clientId: f.clientId,
              sourceText: 'Sachverhalt',
              textHash: 'hash',
              katalogVersion: '1',
              engineVersion: '1',
              createdById: f.adminId,
              vertraulich: true,
            },
            select: { id: true },
          })
        ).id,
      }),
    ],
  ])('sagt im Manifest, dass ein Beleg %s fehlt', async (_art, daten) => {
    await beleg('Eingangsrechnung');
    await beleg('Verborgener Titel', await daten());
    // Im Papierkorb fehlt er auch der Leitung; er ist keine Lücke dieser Person.
    await beleg('Abgelegter Titel', { ...(await daten()), deletedAt: new Date() });
    // Die Leitung bekommt beide Belege.
    expect((await exportieren()).belege).toHaveLength(2);

    h.staff = staffSessionOf(f.tenantId, f.caseworkerId, 'EMPLOYEE');
    const { belege, manifest } = await exportieren();

    expect(belege).toEqual(['belege/0001_Eingangsrechnung.pdf']);
    expect(manifest).not.toMatch(/Verborgener Titel|Abgelegter Titel|Papierkorb/);
    expect(manifest).toMatch(/Nicht exportiert: .*\(1\)/);
  });

  it('zählt verborgene Belege nur im Zeitraum, nach Berliner Kalendertagen', async () => {
    for (const createdAt of [
      '2024-12-31T22:59:59.999Z',
      '2024-12-31T23:00:00Z',
      '2025-12-31T22:59:59.999Z',
      '2025-12-31T23:00:00Z',
    ])
      await beleg('Lohn', { createdAt: new Date(createdAt), requiresPayrollAccess: true });
    h.staff = staffSessionOf(f.tenantId, f.caseworkerId, 'EMPLOYEE');
    const verborgen = async (query: string) =>
      /nicht sehen dürfen \((\d+)\)/.exec((await exportieren(query)).manifest)?.[1];
    expect(await verborgen('?from=2025-01-01&to=2025-12-31')).toBe('2');
    expect(await verborgen('?from=2025-01-01')).toBe('3');
    expect(await verborgen('?to=2024-12-31')).toBe('1');
    expect(await verborgen('?from=2026-01-02')).toBeUndefined();
  });

  // ACCESS-TENANT-RLS-001: Was ein übernommenes Portal in Massen ablegt, darf einen Export
  // weder scheitern lassen noch den Prozess beenden. Früher luden diese Fälle alles.
  describe('sehr viele oder sehr lange Belege', { timeout: 120_000 }, () => {
    /** Belege ohne Fassung, wie das Portal sie anlegen könnte; `lohn` nur für Lohnberechtigte. */
    const viele = (anzahl: number, titel: number, dateityp = 15, lohn = false) =>
      ohneSchutztrigger(
        (tx) => tx.$executeRaw`
          INSERT INTO document (tenant_id, client_id, title, classification, mime_type,
                                requires_payroll_access, updated_at)
          SELECT ${f.tenantId}::uuid, ${f.clientId}::uuid, repeat('x', ${titel}::int),
                 'GOBD_INVOICE', repeat('y', ${dateityp}::int), ${lohn}::boolean, now()
            FROM generate_series(1, ${anzahl}::int)`,
      );
    const nachweise = () =>
      owner.auditLog.count({ where: { tenantId: f.tenantId, action: 'client.belege.export' } });

    it('nimmt 40.000 Belege an, einen mehr nicht', async () => {
      await viele(39_999, 10);
      await beleg('Eingangsrechnung');
      const { belege, manifest } = await exportieren();
      expect(belege).toEqual(['belege/0001_Eingangsrechnung.pdf']);
      expect(manifest).toContain(
        'Nicht exportiert: Belege ohne bestandene Virenprüfung (39999)\r\n- xxxxxxxxxx\r\n',
      );
      expect(manifest.match(/^- x+\r$/gm)).toHaveLength(39_999);

      await viele(1, 10);
      const zuViele = await abrufen();
      expect(zuViele.status).toBe(413);
      expect(await zuViele.json()).toMatchObject({ error: 'export_too_large' });
      expect(await nachweise()).toBe(1);
    });

    it('zählt verborgene Belege nicht mit und verrät sie in der Ablehnung nicht', async () => {
      await beleg('Eingangsrechnung');
      await viele(40_001, 10, 15, true);
      h.staff = staffSessionOf(f.tenantId, f.caseworkerId, 'EMPLOYEE');
      const { belege, manifest } = await exportieren();
      expect(belege).toEqual(['belege/0001_Eingangsrechnung.pdf']);
      expect(manifest).toContain('Nicht exportiert: Belege, die Sie nicht sehen dürfen (40001)');

      await viele(40_000, 10);
      const zuViele = await abrufen();
      expect(zuViele.status).toBe(413);
      expect(Object.values(await zuViele.json())).toEqual([
        'export_too_large',
        'Es sind mehr als 40.000 Belege. Bitte einen kürzeren Zeitraum wählen und die Belege in mehreren Exporten abrufen.',
      ]);
    });

    it('verliert über Blockgrenzen und gleiche Zeitpunkte hinweg keinen Beleg', async () => {
      const ref = { bucket: 'gobd', key: `tenants/${f.tenantId}/gobd/probe`, versionId: 'v-probe' };
      putMemoryObject(ref, BYTES);
      const sha256 = createHash('sha256').update(BYTES).digest();
      await ohneSchutztrigger(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO document (tenant_id, client_id, title, classification, mime_type,
                                created_at, updated_at, deleted_at)
          SELECT ${f.tenantId}::uuid, ${f.clientId}::uuid, 'Beleg ' || i, 'GOBD_INVOICE', 'application/pdf',
                 timestamp '2026-03-01 10:00' + (i / 7) * interval '1 second', now(),
                 CASE WHEN i % 11 = 0 THEN now() END
            FROM generate_series(1, 20500) i`;
        await tx.$executeRaw`
          INSERT INTO document_version (document_id, version_no, storage_bucket, storage_key,
                                        storage_version_id, sha256, size_bytes, scan_status,
                                        scan_completed_at, mime_type, created_by_id)
          SELECT id, 1, ${ref.bucket}, ${ref.key}, ${ref.versionId}, ${sha256}, ${BYTES.length}::int,
                 CASE WHEN row_number() OVER (ORDER BY id) % 13 = 0 THEN 'INFECTED' ELSE 'CLEAN' END,
                 now(), 'application/pdf', ${f.adminId}::uuid
            FROM document WHERE client_id = ${f.clientId}::uuid AND title LIKE 'Beleg %'`;
      });
      const alle = await owner.$queryRaw<{ id: string; title: string; da: boolean }[]>`
        SELECT d.id::text, d.title, d.deleted_at IS NULL AND v.scan_status = 'CLEAN' AS da
          FROM document d JOIN document_version v ON v.document_id = d.id
         WHERE d.client_id = ${f.clientId}::uuid AND d.title LIKE 'Beleg %'
         ORDER BY d.created_at, d.id`;
      const da = alle.filter((d) => d.da);

      const { belege, rows, manifest } = await exportieren();
      expect(belege).toHaveLength(da.length);
      expect(rows.map((zeile) => zeile.split(';')[3])).toEqual(da.map((d) => d.title));
      expect(manifest.match(/^- Beleg \d+\r?$/gm)).toHaveLength(alle.length - da.length);
      const nachweis = await owner.auditLog.findFirstOrThrow({
        where: { tenantId: f.tenantId, action: 'client.belege.export' },
      });
      expect(nachweis.after).toMatchObject({ documentIds: da.map((d) => d.id) });
    });

    it.each([
      ['Titeln', 32_000, 15],
      ['Dateitypen', 10, 32_000],
    ])('lehnt übergroße Angaben in %s ab, ein Zeitraum ohne sie geht', async (_art, titel, typ) => {
      await beleg('Vorjahr', { createdAt: new Date('2025-06-01T10:00:00Z') });
      await viele(1_100, titel, typ);
      const zuLang = await abrufen();
      expect(zuLang.status).toBe(413);
      expect((await zuLang.json()).message).toMatch(/zusammen zu lang\. Bitte einen kürzeren/);
      expect(await nachweise()).toBe(0);
      expect((await exportieren('?to=2025-12-31')).belege).toEqual(['belege/0001_Vorjahr.pdf']);
    });

    it('sagt ohne Zugriff auf den Mandanten nichts über die Menge', async () => {
      await viele(40_001, 10);
      await owner.client.update({ where: { id: f.clientId }, data: { vertraulich: true } });
      await owner.clientResponsibility.deleteMany({ where: { clientId: f.clientId } });
      h.staff = staffSessionOf(f.tenantId, f.caseworkerId, 'EMPLOYEE');
      expect((await abrufen()).status).toBe(404);
    });
  });

  it('zieht die Zeitraumgrenzen und den Dateinamen nach Berliner Kalendertagen', async () => {
    // 31.12.2025 23:30 UTC ist in der Kanzlei bereits der 01.01.2026.
    await beleg('Silvester', { createdAt: new Date('2025-12-31T22:59:59.999Z') });
    await beleg('Neujahr', { createdAt: new Date('2025-12-31T23:30:00Z') });
    // Ende Dezember 2026: 23:30 UTC gehört schon zum Folgejahr.
    await beleg('Jahresende', { createdAt: new Date('2026-12-31T22:30:00Z') });
    await beleg('Folgejahr', { createdAt: new Date('2026-12-31T23:30:00Z') });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T23:30:00Z') });

    const jahr = await exportieren('?from=2026-01-01&to=2026-12-31');

    expect(jahr.belege).toEqual(['belege/0001_Neujahr.pdf', 'belege/0002_Jahresende.pdf']);
    expect(jahr.rows.map((row) => row.split(';')[1])).toEqual(['1.1.2026', '31.12.2026']);
    expect(jahr.zipName).toMatch(/_2027-01-01\.zip$/);
    expect((await exportieren('?to=2025-12-31')).belege).toEqual(['belege/0001_Silvester.pdf']);
    expect((await exportieren('?from=2027-01-01')).belege).toEqual(['belege/0001_Folgejahr.pdf']);
  });

  it('schreibt Beträge mit zwei Nachkommastellen, auch bei Stornorechnungen als Zahl', async () => {
    const rechnung = async (
      documentId: string,
      number: string,
      totalAmount: number,
      stornoOfId: string | null = null,
    ) =>
      owner.invoice.create({
        data: {
          tenantId: f.tenantId,
          clientId: f.clientId,
          createdByStaff: f.adminId,
          number: `${number}-${randomUUID().slice(0, 8)}`,
          issueDate: new Date('2026-08-01'),
          dueDate: new Date('2026-08-31'),
          subject: 'Beratung',
          netAmount: totalAmount,
          vatAmount: 0,
          totalAmount,
          documentId,
          stornoOfId,
        },
        select: { id: true },
      });
    const { id } = await rechnung(
      await beleg('Rechnung', { createdAt: new Date('2026-08-01T10:00:00Z') }),
      'RE',
      1234.5,
    );
    await rechnung(
      await beleg('Storno', { createdAt: new Date('2026-08-02T10:00:00Z') }),
      'ST',
      -1234.5,
      id,
    );
    // Ohne verknüpfte Rechnung bleibt das Feld leer; Titel behalten den Formelschutz.
    await beleg('=SUMME(1)', { createdAt: new Date('2026-08-03T10:00:00Z') });

    const { rows, manifest } = await exportieren();

    expect(rows.map((row) => row.split(';')[5])).toEqual(['1234,50', '-1234,50', '']);
    expect(rows[2]!.split(';')[3]).toBe("'=SUMME(1)");
    expect(manifest).toContain('document.upload');
    expect(manifest).toContain('document.version.add');
    expect(manifest).not.toContain('document.commit');
  });
});
