// Fachkatalog: CLIENT-OFFBOARDING-001
//
// Datenbankprüfungen der Mandatsübergabe als Rolle taxtronik_app. Freigaben und
// Quellen werden gebündelt eingefügt und je Anweisung geprüft: Eine einzige
// unzulässige Zeile weist die ganze Auswahl ab. Der Leseaufwand hängt am Bestand,
// nicht an Auswahl mal Bestand, auch wenn der Planer die Tabellengröße nicht kennt.
//
// Jeder Fall läuft in einer zurückgerollten Transaktion.
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';
import { dbAbgewiesen } from '../testing/db-fehler';

const run =
  process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL'] ? describe : describe.skip;

type Tx = Prisma.TransactionClient;
type Fassung = { documentId: string; versionId: string };
type Dokument = {
  clientId?: string;
  classification?: 'GENERAL' | 'STAFF_PRIVATE' | 'PERSONNEL';
  deleted?: boolean;
  scanStatus?: 'CLEAN' | 'PENDING';
};
const ROLLBACK = Symbol('rollback');
const HASH = '01'.repeat(32);

run('Datenbankprüfungen der Mandatsübergabe', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
  });
  afterAll(() => owner.$disconnect());

  async function inRollback(fn: (tx: Tx) => Promise<void>): Promise<void> {
    await owner
      .$transaction(
        async (tx) => {
          await fn(tx);
          throw ROLLBACK;
        },
        { timeout: 60_000 },
      )
      .catch((fehler: unknown) => {
        if (fehler !== ROLLBACK) throw fehler;
      });
  }

  /** Grunddaten ohne Trigger, danach Rolle und Kontext der Anwendung. */
  async function aufbau(
    tx: Tx,
    optionen: {
      rolle?: 'ADMIN' | 'EMPLOYEE';
      recipient?: string;
      completed?: boolean;
      artifact?: 'RESERVED' | 'PENDING';
      dokumente: (ids: { clientId: string; fremderMandant: string }) => Dokument[];
      statistikVeraltet?: boolean;
    },
  ) {
    const [tenantId, staffId, clientId, fremderMandant, offboardingId, artifactId] = Array.from(
      { length: 6 },
      () => randomUUID(),
    ) as [string, string, string, string, string, string];
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.tenant.create({
      data: { id: tenantId, slug: `uebergabe-${tenantId}`, name: 'Übergabe' },
    });
    await tx.staffUser.create({
      data: {
        id: staffId,
        tenantId,
        email: `${staffId}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'unused',
        roles: { create: { role: optionen.rolle ?? 'ADMIN' } },
      },
    });
    await tx.client.createMany({
      data: [clientId, fremderMandant].map((id) => ({
        id,
        tenantId,
        kind: 'JURPERS' as const,
        name: 'Muster GmbH',
      })),
    });
    const angaben = optionen.dokumente({ clientId, fremderMandant });
    const fassungen: Fassung[] = angaben.map(() => ({
      documentId: randomUUID(),
      versionId: randomUUID(),
    }));
    await tx.document.createMany({
      data: angaben.map((a, i) => ({
        id: fassungen[i]!.documentId,
        tenantId,
        clientId: a.clientId ?? clientId,
        title: `Beleg ${i + 1}`,
        classification: a.classification ?? 'GENERAL',
        mimeType: 'application/pdf',
        deletedAt: a.deleted ? new Date() : null,
      })),
    });
    await tx.documentVersion.createMany({
      data: angaben.map((a, i) => ({
        id: fassungen[i]!.versionId,
        documentId: fassungen[i]!.documentId,
        versionNo: 1,
        storageBucket: 'gobd',
        storageKey: `tenants/${tenantId}/none/${i}`,
        sha256: Buffer.from(HASH, 'hex'),
        sizeBytes: 8n,
        createdById: staffId,
        scanStatus: a.scanStatus ?? 'CLEAN',
        scanCompletedAt: new Date(),
      })),
    });
    await tx.mandateOffboarding.create({
      data: {
        id: offboardingId,
        tenantId,
        clientId,
        endDate: new Date('2026-12-31T00:00:00.000Z'),
        sourceHash: 'a'.repeat(64),
        sourceSnapshot: {},
        handoverNote: 'Übergabevermerk',
        retentionNote: 'Aufbewahrungsvermerk',
        createdBy: staffId,
        recipient: optionen.recipient ?? 'Beispiel KG, Marktplatz 1',
        completedAt: optionen.completed ? new Date() : null,
      },
    });
    await tx.mandateArtifact.create({
      data: {
        id: artifactId,
        tenantId,
        clientId,
        offboardingId,
        sourceKey: `offboarding:${offboardingId}`,
        sourceHash: 'a'.repeat(64),
        generatorVersion: 'test/1',
        manifest: {},
        kind: 'OFFBOARDING',
        groupKey: 'PROTOCOL',
        classification: 'STAFF_PRIVATE',
        createdBy: staffId,
        status: optionen.artifact ?? 'RESERVED',
      },
    });
    await tx.$executeRaw`SET LOCAL session_replication_role = origin`;
    if (optionen.statistikVeraltet) {
      // Stand nach dem Leeren einer großen Tabelle: viele Seiten, keine Zeilen.
      await tx.$queryRaw`
        SELECT pg_restore_relation_stats('schemaname', 'public', 'relname', t,
                                         'relpages', 2000, 'reltuples', 0::real)
          FROM unnest(ARRAY['document', 'document_version']) t`;
    }
    await tx.$executeRaw`SET LOCAL ROLE taxtronik_app`;
    await tx.$queryRaw`
      SELECT set_config('app.current_tenant_id', ${tenantId}, true),
             set_config('app.current_actor_id', ${staffId}, true),
             set_config('app.current_actor_type', 'STAFF', true)`;
    const freigabe = (versionId: string | null) => ({
      tenantId,
      offboardingId,
      documentVersionId: versionId,
      approvedBy: staffId,
      approvedAt: new Date(),
      sensitiveApproved: false,
    });
    const quelle = (versionId: string) => ({
      artifactId,
      documentVersionId: versionId,
      sourceHash: HASH,
    });
    return { staffId, offboardingId, fassungen, freigabe, quelle };
  }

  type Stand = Awaited<ReturnType<typeof aufbau>>;
  type Freigabe = ReturnType<Stand['freigabe']>;
  const drei = (letztes: Dokument = {}) => [{}, {}, letztes];

  it('nimmt eine zulässige Auswahl an, auch sensible Fassungen mit eigener Freigabe', () =>
    inRollback(async (tx) => {
      const s = await aufbau(tx, {
        dokumente: () => [{}, { classification: 'STAFF_PRIVATE' }, { classification: 'PERSONNEL' }],
      });
      const { count } = await tx.mandateOffboardingDocument.createMany({
        data: s.fassungen.map((f, i) => ({
          ...s.freigabe(f.versionId),
          sensitiveApproved: i > 0,
        })),
      });
      expect(count).toBe(3);
      const quellen = await tx.mandateArtifactSource.createMany({
        data: s.fassungen.map((f) => s.quelle(f.versionId)),
      });
      expect(quellen.count).toBe(3);
      // Leere Auswahl: Es gibt nichts zu prüfen.
      expect(
        await tx.$executeRaw`
          INSERT INTO mandate_offboarding_document (tenant_id, offboarding_id)
          SELECT tenant_id, id FROM mandate_offboarding WHERE false`,
      ).toBe(0);
    }));

  const abgelehnt: {
    fall: string;
    meldung: string;
    optionen: Omit<Parameters<typeof aufbau>[1], 'dokumente'> &
      Partial<Pick<Parameters<typeof aufbau>[1], 'dokumente'>>;
    aendern?: (zeile: Freigabe) => Freigabe;
  }[] = [
    {
      fall: 'Fassung eines anderen Mandanten',
      meldung: 'Invalid handover evidence',
      optionen: { dokumente: ({ fremderMandant }) => drei({ clientId: fremderMandant }) },
    },
    {
      fall: 'Freigabe ohne Fassung',
      meldung: 'Invalid handover evidence',
      optionen: {},
      aendern: (z) => ({ ...z, documentVersionId: null }),
    },
    {
      fall: 'ungeprüfte Datei',
      meldung: 'release document unavailable',
      optionen: { dokumente: () => drei({ scanStatus: 'PENDING' }) },
    },
    {
      fall: 'gelöschtes Dokument',
      meldung: 'release document unavailable',
      optionen: { dokumente: () => drei({ deleted: true }) },
    },
    {
      fall: 'sensible Fassung ohne eigene Freigabe',
      meldung: 'additional sensitive release required',
      optionen: { dokumente: () => drei({ classification: 'STAFF_PRIVATE' }) },
    },
    {
      fall: 'Freigabe im Namen einer anderen Person',
      meldung: 'explicit staff release required',
      optionen: {},
      aendern: (z) => ({ ...z, approvedBy: null as never }),
    },
    {
      fall: 'Freigabe ohne Zeitpunkt',
      meldung: 'explicit staff release required',
      optionen: {},
      aendern: (z) => ({ ...z, approvedAt: null as never }),
    },
    {
      fall: 'Person ohne Rolle ADMIN oder PARTNER',
      meldung: 'explicit staff release required',
      optionen: { rolle: 'EMPLOYEE' },
    },
    {
      fall: 'unbestimmter Empfänger',
      meldung: 'explicit staff release required',
      optionen: { recipient: 'unklar' },
    },
    {
      fall: 'abgeschlossene Übergabe',
      meldung: 'completed handover is immutable',
      optionen: { completed: true },
    },
  ];

  it.each(abgelehnt)(
    'weist die ganze Auswahl ab: $fall',
    ({ meldung, optionen, aendern = (z) => z }) =>
      inRollback(async (tx) => {
        const s = await aufbau(tx, { dokumente: () => drei(), ...optionen });
        const zeilen = s.fassungen.map((f) => s.freigabe(f.versionId));
        await dbAbgewiesen(
          tx.mandateOffboardingDocument.createMany({
            data: [...zeilen.slice(0, 2), aendern(zeilen[2]!)],
          }),
          { meldung, sqlState: 'P0001' },
        );
      }),
  );

  it('prüft das Ändern und Löschen einzelner Freigaben weiterhin', async () => {
    const mitFreigabe = async (tx: Tx) => {
      const s = await aufbau(tx, {
        dokumente: ({ fremderMandant }) => [{}, { clientId: fremderMandant }],
      });
      await tx.mandateOffboardingDocument.create({ data: s.freigabe(s.fassungen[0]!.versionId) });
      return s;
    };
    await inRollback(async (tx) => {
      const s = await mitFreigabe(tx);
      await dbAbgewiesen(
        tx.mandateOffboardingDocument.updateMany({
          where: { offboardingId: s.offboardingId },
          data: { documentVersionId: s.fassungen[1]!.versionId },
        }),
        'Invalid handover evidence',
      );
    });
    await inRollback(async (tx) => {
      const s = await mitFreigabe(tx);
      await tx.mandateOffboarding.update({
        where: { id: s.offboardingId },
        data: { completedAt: new Date() },
      });
      await dbAbgewiesen(
        tx.mandateOffboardingDocument.deleteMany({ where: { offboardingId: s.offboardingId } }),
        'completed handover is immutable',
      );
    });
  });

  it.each([
    { fall: 'anderer Inhalt', meldung: 'invalid artifact source', hash: 'b'.repeat(64) },
    { fall: 'anderer Mandant', meldung: 'invalid artifact source', fremd: true },
    {
      fall: 'Ausgabe schon in der Ablage',
      meldung: 'artifact sources must be bound before upload',
      artifact: 'PENDING' as const,
    },
  ])('weist unzulässige Quellen einer Ausgabe ab: $fall', ({ meldung, hash, fremd, artifact }) =>
    inRollback(async (tx) => {
      const s = await aufbau(tx, {
        ...(artifact ? { artifact } : {}),
        dokumente: ({ clientId, fremderMandant }) =>
          drei({ clientId: fremd ? fremderMandant : clientId }),
      });
      const quellen = s.fassungen.map((f) => s.quelle(f.versionId));
      await dbAbgewiesen(
        tx.mandateArtifactSource.createMany({
          data: [...quellen.slice(0, 2), { ...quellen[2]!, sourceHash: hash ?? HASH }],
        }),
        { meldung, sqlState: 'P0001' },
      );
    }),
  );

  it('hält eine gebundene Quelle unveränderlich', () =>
    inRollback(async (tx) => {
      const s = await aufbau(tx, { dokumente: () => [{}] });
      await tx.mandateArtifactSource.create({ data: s.quelle(s.fassungen[0]!.versionId) });
      // Der Anwendung fehlt das Recht; der Zeilentrigger gilt für jede Rolle.
      await tx.$executeRaw`RESET ROLE`;
      await dbAbgewiesen(
        tx.mandateArtifactSource.updateMany({
          where: { documentVersionId: s.fassungen[0]!.versionId },
          data: { sourceHash: 'c'.repeat(64) },
        }),
        'immutable artifact source',
      );
    }));

  // Vollprüfung 2026-12-21: Bei unbekannter Tabellengröße lief jede der 200
  // Zeilenprüfungen über den ganzen Bestand; die Abfragegrenze riss.
  it('liest den Dokumentbestand für 200 Fassungen nicht je Fassung erneut', () =>
    inRollback(async (tx) => {
      const BESTAND = 1_000;
      const s = await aufbau(tx, {
        dokumente: () => Array.from({ length: BESTAND }, () => ({})),
        statistikVeraltet: true,
      });
      const auswahl = s.fassungen.slice(0, 200);
      const gelesen = async () => {
        const [zeile] = await tx.$queryRaw<{ zeilen: bigint }[]>`
          SELECT sum(seq_tup_read + idx_tup_fetch)::bigint AS zeilen
            FROM pg_stat_xact_all_tables
           WHERE schemaname = 'public' AND relname IN ('document', 'document_version')`;
        return Number(zeile!.zeilen);
      };
      const vorher = await gelesen();
      await tx.mandateOffboardingDocument.createMany({
        data: auswahl.map((f) => s.freigabe(f.versionId)),
      });
      const freigaben = await gelesen();
      await tx.mandateArtifactSource.createMany({
        data: auswahl.map((f) => s.quelle(f.versionId)),
      });
      const quellen = await gelesen();
      // Je Prüfung höchstens wenige Durchläufe; bisher über 200 mal den Bestand.
      expect(freigaben - vorher).toBeLessThan(10 * BESTAND);
      expect(quellen - freigaben).toBeLessThan(10 * BESTAND);
    }));
});
