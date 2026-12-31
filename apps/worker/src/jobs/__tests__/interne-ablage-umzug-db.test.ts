// Fachkatalog: DOC-OBJECT-LOCK-001, DOC-UPLOAD-JOURNAL-001
// interne-ablage-umzug gegen PostgreSQL: Unterlagen nur für die Kanzlei und DSGVO-Pakete ziehen aus
// dem Bucket, den das Portal liest. Der Objektspeicher ist ersetzt (mocks/speicher.ts).
import { randomUUID } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentClassification, Prisma } from '@prisma/client';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import {
  assertAppRoleConnection,
  createActiveClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';

vi.mock('bullmq', () => import('./mocks/bullmq'));
const { aufraeumen } = vi.hoisted(() => ({ aufraeumen: vi.fn() }));
vi.mock('../../queues', () => ({
  connection: {},
  queues: { storageOrphanCleanup: { add: aufraeumen } },
}));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@taxtronik/storage', async (laden) =>
  (await import('./mocks/speicher')).mitSpeicher(laden),
);

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '../../prisma-owner';
import { TenantRun, type TenantRunScope } from '../../tenant-run';
import { legeInterneDateienZurueck } from '../../interne-ablage-zurueck';
import { runInterneAblageUmzug } from '../interne-ablage-umzug';
import { processors } from './mocks/bullmq';
import { speicher } from './mocks/speicher';

dbSuite('Interne Ablage umziehen (PostgreSQL)', () => {
  let tenantId = '';
  let clientId = '';
  let staffId = '';

  /** Ausgang je Datei dieser Kanzlei; Bestand anderer Suiten in derselben Datenbank bleibt liegen. */
  const lauf = async () => {
    const ausgang: Record<string, 'umgezogen' | 'übersprungen' | 'fehler'> = {};
    class NurEigene extends TenantRun {
      override async step<T>(scope: TenantRunScope, work: () => Promise<T>) {
        if (scope.tenantId !== tenantId) return { ok: true, value: false as T } as const;
        const schritt = await super.step(scope, work);
        const gelungen = schritt.ok && schritt.value ? 'umgezogen' : 'übersprungen';
        ausgang[scope['id'] as string] = schritt.ok ? gelungen : 'fehler';
        return schritt;
      }
    }
    await runInterneAblageUmzug(new NurEigene('interne-ablage-umzug'));
    return ausgang;
  };
  const schluessel = () => `tenants/${tenantId}/none/2026/03/${randomUUID()}.bin`;

  async function dokument(
    classification: DocumentClassification,
    fassung: Partial<Prisma.DocumentVersionUncheckedCreateInput> = {},
  ) {
    const key = schluessel();
    const inhalt = `Inhalt ${key}`;
    const sha256 = speicher.lege('general', key, inhalt);
    const { versionId: storageVersionId } = speicher.objekte.get(`general/${key}`)!;
    const { versions } = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: 'vermerk.pdf',
        classification,
        mimeType: 'application/pdf',
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'general',
            storageKey: key,
            storageVersionId,
            sha256: new Uint8Array(sha256),
            sizeBytes: BigInt(Buffer.byteLength(inhalt)),
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            createdById: staffId,
            ...fassung,
          },
        },
      },
      select: { versions: { select: { id: true } } },
    });
    return { id: versions[0]!.id, key, storageVersionId };
  }
  async function paket() {
    const key = schluessel();
    const sha256 = speicher.lege('general', key, 'Paket');
    const email = `${randomUUID()}@example.test`;
    const { id: contactId } = await owner.clientContact.create({
      data: { tenantId, clientId, email, fullName: 'Anna Muster' },
    });
    const { id: requestId } = await owner.dsgvoRequest.create({
      data: {
        tenantId,
        type: 'ACCESS',
        subjectType: 'CLIENT_CONTACT',
        subjectRefId: contactId,
        subjectEmail: email,
        subjectName: 'Anna Muster',
        description: 'Auskunft',
        receivedAt: new Date('2026-12-01'),
        createdByStaff: staffId,
      },
    });
    const { id } = await ohneSchutztrigger((tx) =>
      tx.dsgvoExport.create({
        data: {
          tenantId,
          requestId,
          contactId,
          requestedBy: staffId,
          status: 'DONE',
          finishedAt: new Date(),
          storageBucket: 'general',
          storageKey: key,
          storageVersionId: speicher.objekte.get(`general/${key}`)!.versionId,
          sha256: new Uint8Array(sha256),
          sizeBytes: 5n,
        },
      }),
    );
    return { id, key };
  }
  const ort = (id: string) =>
    owner.documentVersion.findUniqueOrThrow({
      where: { id },
      select: { storageBucket: true, storageKey: true, storageVersionId: true },
    });
  const vorgemerkt = (storageKey: string) =>
    owner.storageOrphan.findMany({
      where: { storageKey },
      select: { storageBucket: true, storageVersionId: true, cleanedAt: true, source: true },
    });

  beforeAll(async () => {
    await assertAppRoleConnection(prisma);
    tenantId = await createTenantFixture(owner, 'umzug');
    staffId = await createStaffFixture(owner, tenantId, { name: 'zustaendig' });
    clientId = await createActiveClientFixture(owner, tenantId, staffId, 'umzug');
  });
  beforeEach(() => speicher.leere());
  // Was ein Fall liegen lässt, soll den nächsten nicht treffen.
  afterEach(async () => {
    await owner.document.updateMany({
      where: { tenantId, classification: { in: ['STAFF_PRIVATE', 'PERSONNEL'] } },
      data: { classification: 'GENERAL' },
    });
  });

  it('hängt interne Fassungen um und merkt die alte Datei zum Löschen vor', async () => {
    const intern = [await dokument('STAFF_PRIVATE'), await dokument('PERSONNEL')];
    const allgemein = await dokument('GENERAL');
    expect(await lauf()).toEqual({ [intern[0]!.id]: 'umgezogen', [intern[1]!.id]: 'umgezogen' });
    for (const { id, key, storageVersionId } of intern) {
      expect(await ort(id)).toEqual({
        storageBucket: 'staff-private',
        storageKey: key,
        storageVersionId: speicher.objekte.get(`staff-private/${key}`)!.versionId,
      });
      expect(await vorgemerkt(key)).toEqual([
        {
          storageBucket: 'general',
          storageVersionId,
          cleanedAt: null,
          source: 'worker.interne-ablage-umzug',
        },
      ]);
    }
    expect(await ort(allgemein.id)).toMatchObject({ storageBucket: 'general' });
    expect(await vorgemerkt(allgemein.key)).toEqual([]);
    // Der zweite Lauf findet nichts mehr.
    expect(await lauf()).toEqual({});
  });

  it('zieht fertige DSGVO-Pakete um', async () => {
    const { id, key } = await paket();
    expect(await lauf()).toEqual({ [id]: 'umgezogen' });
    expect(await owner.dsgvoExport.findUnique({ where: { id } })).toMatchObject({
      storageBucket: 'staff-private',
      storageVersionId: speicher.objekte.get(`staff-private/${key}`)!.versionId,
    });
    expect(await vorgemerkt(key)).toHaveLength(1);
  });

  it('lässt eine Datei liegen, deren Inhalt nicht zur Zeile passt, und macht weiter', async () => {
    const [falsch, richtig] = [await dokument('PERSONNEL'), await dokument('PERSONNEL')];
    speicher.lege('general', falsch.key, 'anderer Inhalt');
    expect(await lauf()).toEqual({ [falsch.id]: 'fehler', [richtig.id]: 'umgezogen' });
    expect(await ort(falsch.id)).toMatchObject({ storageBucket: 'general' });
    expect(await vorgemerkt(falsch.key)).toEqual([]);
    expect(await ort(richtig.id)).toMatchObject({ storageBucket: 'staff-private' });
  });

  it('verwirft die Kopie, wenn die Zeile inzwischen umklassifiziert ist', async () => {
    const { id, key } = await dokument('STAFF_PRIVATE');
    speicher.nachAblage = async () => {
      await owner.document.updateMany({
        where: { versions: { some: { id } } },
        data: { classification: 'GENERAL' },
      });
    };
    expect(await lauf()).toEqual({ [id]: 'übersprungen' });
    expect(await ort(id)).toMatchObject({ storageBucket: 'general' });
    expect(await vorgemerkt(key)).toMatchObject([{ storageBucket: 'staff-private' }]);
  });

  // Umklassifizieren sperrt erst das Dokument, dann seine Fassungen.
  it('wartet auf eine Umklassifizierung, ohne die Fassung festzuhalten', async () => {
    const { id } = await dokument('STAFF_PRIVATE');
    const { umzug } = await owner.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT d.id FROM document d JOIN document_version v ON v.document_id = d.id
         WHERE v.id = ${id}::uuid FOR UPDATE OF d`;
      const umzug = lauf();
      await wartetAufSperre(owner, await sitzung(tx), umzug);
      await tx.$queryRaw`SELECT id FROM document_version WHERE id = ${id}::uuid FOR UPDATE`;
      return { umzug };
    });
    expect(await umzug).toEqual({ [id]: 'umgezogen' });
  });

  it('zieht alles Lesbare um, auch wenn die ersten Dateien dauerhaft fehlen', async () => {
    const fehlend = [];
    for (let i = 1; i <= 7; i += 1) {
      const datei = await dokument('PERSONNEL', { id: `00000000-0000-4000-8000-00000000000${i}` });
      speicher.objekte.delete(`general/${datei.key}`);
      fehlend.push(datei.id);
    }
    const heil = [(await dokument('STAFF_PRIVATE')).id, (await paket()).id];
    expect(await lauf()).toEqual({
      ...Object.fromEntries(fehlend.map((id) => [id, 'fehler'])),
      ...Object.fromEntries(heil.map((id) => [id, 'umgezogen'])),
    });
  });

  it('beendet den Lauf, wenn der Speicher nicht antwortet', async () => {
    for (let i = 0; i < 5; i += 1) await dokument('PERSONNEL');
    speicher.gestoert = true;
    const run = new TenantRun('interne-ablage-umzug');
    expect(await runInterneAblageUmzug(run)).toMatchObject({ umgezogen: 0, fehler: 3 });
    expect(() => run.throwIfFailed()).toThrow('ECONNREFUSED');
  });

  // Eine Sicherung von vor dem Umzug nennt wieder `general`; dort hat die Speicherbereinigung die
  // Datei inzwischen gelöscht.
  it('hängt nur die Zeile um, wenn die Datei allein am neuen Ort liegt', async () => {
    const { id, key } = await dokument('STAFF_PRIVATE', { storageVersionId: null });
    speicher.objekte.set(`staff-private/${key}`, speicher.objekte.get(`general/${key}`)!);
    speicher.objekte.delete(`general/${key}`);
    expect(await lauf()).toEqual({ [id]: 'umgezogen' });
    expect(await ort(id)).toEqual({
      storageBucket: 'staff-private',
      storageKey: key,
      storageVersionId: speicher.objekte.get(`staff-private/${key}`)!.versionId,
    });
    // Es gibt nur diese eine Datei; zu löschen ist nichts.
    expect(await vorgemerkt(key)).toEqual([]);
  });

  it('nimmt keine Datei am neuen Ort, die nicht zur Zeile passt', async () => {
    const { id, key } = await dokument('STAFF_PRIVATE');
    speicher.objekte.delete(`general/${key}`);
    speicher.lege('staff-private', key, 'anderer Inhalt');
    expect(await lauf()).toEqual({ [id]: 'fehler' });
    expect(await ort(id)).toMatchObject({ storageBucket: 'general' });
  });

  it('lässt die alten Dateien nach der Schonfrist löschen, nicht erst zum nächsten Takt', async () => {
    aufraeumen.mockClear();
    const { id } = await dokument('PERSONNEL');
    // Dateien anderer Suiten in derselben Datenbank fehlen im Speicher dieser; der Lauf meldet sie.
    await processors.get('interne-ablage-umzug')!({ data: {} }).catch(() => undefined);
    expect(await ort(id)).toMatchObject({ storageBucket: 'staff-private' });
    expect(aufraeumen).toHaveBeenCalledExactlyOnceWith(
      'storage-orphan-cleanup',
      {},
      { delay: 31 * 60_000 },
    );
  });

  describe('Rückweg auf eine Version ohne staff-private', () => {
    /** Zieht die Datei um und löscht die alte, wie es die Speicherbereinigung später tut. */
    async function umgezogen() {
      const datei = await dokument('STAFF_PRIVATE');
      await lauf();
      speicher.objekte.delete(`general/${datei.key}`);
      await owner.storageOrphan.updateMany({
        where: { storageKey: datei.key },
        data: { cleanedAt: new Date(), resolution: 'DELETED' },
      });
      return datei;
    }
    const inhalt = (bucket: string, key: string) =>
      speicher.objekte.get(`${bucket}/${key}`)?.bytes.toString();

    it('legt die Dateien einer Sicherung von vor dem Umzug zurück; das nächste Update zieht sie wieder um', async () => {
      const { id, key } = await umgezogen();
      await owner.documentVersion.update({
        where: { id },
        data: { storageBucket: 'general', storageVersionId: null },
      });
      await owner.storageOrphan.deleteMany({ where: { storageKey: key } });

      expect((await legeInterneDateienZurueck()).zurueckgelegt).toBe(1);
      expect(inhalt('general', key)).toBe(`Inhalt ${key}`);
      expect(await ort(id)).toMatchObject({ storageBucket: 'general', storageVersionId: null });
      // Löscht die ältere Version die Datei, bleibt keine Kopie zurück.
      const kopie = { storageBucket: 'staff-private', source: 'worker.interne-ablage-zurueck' };
      expect(await vorgemerkt(key)).toMatchObject([{ ...kopie, cleanedAt: null }]);
      expect(await legeInterneDateienZurueck()).toMatchObject({ zurueckgelegt: 0, vorhanden: 1 });

      expect(await lauf()).toEqual({ [id]: 'umgezogen' });
      const eintraege = await vorgemerkt(key);
      expect(eintraege).toHaveLength(2);
      expect(eintraege).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ ...kopie, cleanedAt: expect.any(Date) }),
          expect.objectContaining({ storageBucket: 'general', cleanedAt: null }),
        ]),
      );
    });

    it('wartet mit dem Umzug, solange die Bereinigung die frühere Kopie löscht', async () => {
      const { id, key } = await umgezogen();
      await owner.documentVersion.update({
        where: { id },
        data: { storageBucket: 'general', storageVersionId: null },
      });
      await owner.storageOrphan.deleteMany({ where: { storageKey: key } });
      await legeInterneDateienZurueck();
      const offen = { storageKey: key, storageBucket: 'staff-private' };
      await owner.storageOrphan.updateMany({
        where: offen,
        data: { cleanupClaimedAt: new Date() },
      });
      expect(await lauf()).toEqual({ [id]: 'fehler' });
      expect(await ort(id)).toMatchObject({ storageBucket: 'general' });

      speicher.objekte.delete(`staff-private/${key}`);
      await owner.storageOrphan.updateMany({
        where: offen,
        data: { cleanupClaimedAt: null, cleanedAt: new Date(), resolution: 'DELETED' },
      });
      expect(await lauf()).toEqual({ [id]: 'umgezogen' });
      expect(inhalt('staff-private', key)).toBe(`Inhalt ${key}`);
    });

    it('merkt keine Kopie vor, solange die Datei in general nicht zur Zeile passt', async () => {
      const { id, key } = await dokument('PERSONNEL');
      speicher.lege('general', key, 'anderer Inhalt');
      await legeInterneDateienZurueck();
      expect(await ort(id)).toMatchObject({ storageBucket: 'general' });
      expect(await vorgemerkt(key)).toEqual([]);
    });

    it('legt sie auch vor dem Einspielen zurück und öffnet dafür den Eintrag zum Löschen', async () => {
      const { id, key } = await umgezogen();
      expect((await legeInterneDateienZurueck()).zurueckgelegt).toBe(1);
      expect(inhalt('general', key)).toBe(`Inhalt ${key}`);
      expect(await ort(id)).toMatchObject({ storageBucket: 'staff-private' });
      expect(await vorgemerkt(key)).toMatchObject([
        { storageBucket: 'general', storageVersionId: '', cleanedAt: null },
      ]);
    });

    it('nennt Dateien, die nirgends liegen, und bricht bei einem Ausfall ab', async () => {
      const [fehlt, { id, key }] = [await dokument('PERSONNEL'), await umgezogen()];
      speicher.objekte.delete(`general/${fehlt.key}`);
      speicher.lege('staff-private', fehlt.key, 'anderer Inhalt');
      await owner.documentVersion.update({ where: { id }, data: { storageBucket: 'general' } });
      const ergebnis = await legeInterneDateienZurueck();
      expect(ergebnis.zurueckgelegt).toBe(1);
      expect(ergebnis.fehlend).toContain(fehlt.key);
      expect(inhalt('general', fehlt.key)).toBeUndefined();
      expect(inhalt('general', key)).toBeDefined();

      speicher.gestoert = true;
      await anwendungAbgewiesen(legeInterneDateienZurueck(), { meldung: 'ECONNREFUSED' });
    });
  });

  it('rührt offene Uploads nicht an', async () => {
    const { id } = await dokument('PERSONNEL', { scanStatus: 'PENDING', scanCompletedAt: null });
    expect(await lauf()).toEqual({});
    expect(await ort(id)).toMatchObject({ storageBucket: 'general' });
  });
});
