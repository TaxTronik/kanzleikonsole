// Fachkatalog: ACCESS-TENANT-RLS-001, GWG-ACTIVATION-GATE-001, DSGVO-MANDATE-ANONYMIZATION-001
//
// Wer eine Zeile zu einem Mandanten anlegt, sperrt ihn vor der Prüfung seines Stands. Sonst
// legt ein gleichzeitig laufender Vorgang noch Daten zu einem Mandanten an, der inzwischen
// anonymisiert ist oder dessen GwG-Prüfung abläuft.
import { randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { PrismaClient, type PrismaClientInstance } from '../prisma-client';
import { dbAbgewiesen, type DbErwartung } from '../testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';
import { sitzung, wartetAufSperre } from '../testing/sperren';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Test zur Mandantensperre braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}

const verbindung = (url: string | undefined) =>
  new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(url)),
    transactionOptions: { maxWait: 20_000, timeout: 20_000 },
  });
const owner = verbindung(process.env['DATABASE_URL']);
const halter = verbindung(process.env['DATABASE_APP_URL']);
const anleger = verbindung(process.env['DATABASE_APP_URL']);

type Tx = Prisma.TransactionClient;

const SHA = Buffer.alloc(32, 7);
const HASH = 'a'.repeat(64);

let tenantId = '';
let staffId = '';
let vorlageId = '';
let traegerId = '';
let strukturRevision = 1;

/** Aktiver Mandant mit allem, worauf die geprüften Tabellen verweisen. */
interface Mandant {
  id: string;
  documentId: string;
  documentVersionId: string;
  poaId: string;
  strukturId: string;
}

async function mandant(): Promise<Mandant> {
  const { id } = await owner.client.create({
    data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
  });
  await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId: id, verifiedBy: staffId });
  await owner.client.update({ where: { id }, data: { allowActive: true } });
  const doc = await owner.document.create({
    data: {
      tenantId,
      clientId: id,
      title: 'Rechnung',
      classification: 'GOBD_INVOICE',
      mimeType: 'application/pdf',
    },
  });
  const version = await owner.documentVersion.create({
    data: {
      documentId: doc.id,
      versionNo: 1,
      storageBucket: 'gobd',
      storageKey: `tenants/${tenantId}/gobd/2026/12/${doc.id}.bin`,
      sha256: SHA,
      sizeBytes: 812n,
      scanStatus: 'CLEAN',
      scanCompletedAt: new Date(),
      createdById: staffId,
    },
  });
  const poa = await owner.powerOfAttorney.create({
    data: {
      tenantId,
      clientId: id,
      signerEmail: 'paula@example.test',
      signerName: 'Paula Probe',
      subject: 'Vollmacht',
      scope: 'Vertretung gegenüber dem Finanzamt',
      validFrom: new Date('2026-08-01T00:00:00Z'),
      status: 'DRAFT',
      createdByStaff: staffId,
    },
  });
  const struktur = await owner.mandateStructureVersion.create({
    data: { tenantId, clientId: id, revision: 1, contentHash: HASH, createdBy: staffId },
  });
  return {
    id,
    documentId: doc.id,
    documentVersionId: version.id,
    poaId: poa.id,
    strukturId: struktur.id,
  };
}

function bezug(m: Mandant) {
  return {
    tenantId,
    clientId: m.id,
    documentId: m.documentId,
    documentVersionId: m.documentVersionId,
    sha256: SHA,
    createdBy: staffId,
  };
}

interface Fall {
  tabelle: string;
  anlegen: (tx: Tx, m: Mandant) => Promise<unknown>;
  /** Ohne Angabe prüft die Datenbank den Stand des Mandanten bei der Anlage nicht. */
  anonymisiert?: DbErwartung;
  /** Mandant als verknüpfter Beteiligter: Meldung bei einem verborgenen Mandanten. */
  verborgen?: DbErwartung;
  zaehlen: (tx: Tx, m: Mandant) => Promise<number>;
}

const gwgSchranke: DbErwartung = { sqlState: '23514', meldung: /ist nicht aktiv \(GwG-Schranke\)/ };
const mandatOderPerson: DbErwartung = {
  sqlState: 'P0001',
  meldung: 'Invalid mandate or actor scope',
};
const strukturScope: DbErwartung = { sqlState: 'P0001', meldung: 'Invalid structure scope' };

const faelle: Fall[] = [
  {
    tabelle: 'document',
    anlegen: (tx, m) =>
      tx.document.create({
        data: {
          tenantId,
          clientId: m.id,
          title: 'Neu',
          classification: 'GENERAL',
          mimeType: 'application/pdf',
        },
      }),
    anonymisiert: gwgSchranke,
    zaehlen: (tx, m) => tx.document.count({ where: { clientId: m.id, title: 'Neu' } }),
  },
  {
    tabelle: 'invoice',
    anlegen: (tx, m) =>
      tx.invoice.create({
        data: {
          tenantId,
          clientId: m.id,
          number: `RE-${randomUUID()}`,
          issueDate: new Date('2026-12-01'),
          dueDate: new Date('2026-12-15'),
          subject: 'Beratung',
          netAmount: '100',
          vatAmount: '19',
          totalAmount: '119',
          vatRate: '19',
          createdByStaff: staffId,
        },
      }),
    anonymisiert: gwgSchranke,
    zaehlen: (tx, m) => tx.invoice.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'request',
    anlegen: (tx, m) =>
      tx.request.create({
        data: {
          tenantId,
          clientId: m.id,
          title: 'Unterlagen',
          description: 'Bitte einreichen',
          createdByStaff: staffId,
        },
      }),
    anonymisiert: gwgSchranke,
    zaehlen: (tx, m) => tx.request.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'mandate_artifact',
    anlegen: (tx, m) =>
      tx.mandateArtifact.create({
        data: {
          tenantId,
          clientId: m.id,
          structureVersionId: m.strukturId,
          sourceKey: `structure:${m.strukturId}`,
          sourceHash: HASH,
          generatorVersion: 'test/1',
          manifest: {},
          kind: 'STRUCTURE',
          groupKey: 'PDF',
          classification: 'GENERAL',
          createdBy: staffId,
        },
      }),
    anonymisiert: { sqlState: 'P0001', meldung: 'invalid artifact mandate' },
    zaehlen: (tx, m) => tx.mandateArtifact.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'mandate_structure_version',
    anlegen: (tx, m) =>
      tx.mandateStructureVersion.create({
        data: { tenantId, clientId: m.id, revision: 2, contentHash: HASH, createdBy: staffId },
      }),
    anonymisiert: mandatOderPerson,
    zaehlen: (tx, m) =>
      tx.mandateStructureVersion.count({ where: { clientId: m.id, revision: 2 } }),
  },
  {
    tabelle: 'mandate_offboarding',
    anlegen: (tx, m) =>
      tx.mandateOffboarding.create({
        data: {
          tenantId,
          clientId: m.id,
          endDate: new Date('2026-12-31'),
          sourceHash: HASH,
          sourceSnapshot: {},
          handoverNote: 'Übergabevermerk',
          retentionNote: 'Aufbewahrungsvermerk',
          createdBy: staffId,
          recipient: 'Beispiel KG, Marktplatz 1',
        },
      }),
    anonymisiert: mandatOderPerson,
    zaehlen: (tx, m) => tx.mandateOffboarding.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'vdb_record',
    anlegen: (tx, m) =>
      tx.vdbRecord.create({
        data: {
          tenantId,
          clientId: m.id,
          poaId: m.poaId,
          status: 'PREPARED',
          revision: 1,
          note: 'Vorbereitet',
          recordedAt: new Date('2026-12-01'),
          createdBy: staffId,
        },
      }),
    anonymisiert: mandatOderPerson,
    zaehlen: (tx, m) => tx.vdbRecord.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'mandate_structure_node',
    // Eine Strukturversion nimmt Knoten nur in der Transaktion an, die sie anlegt.
    anlegen: async (tx, m) => {
      const version = await tx.mandateStructureVersion.create({
        data: {
          tenantId,
          clientId: traegerId,
          revision: ++strukturRevision,
          contentHash: HASH,
          createdBy: staffId,
        },
      });
      return tx.mandateStructureNode.create({
        data: {
          tenantId,
          versionId: version.id,
          nodeKey: 'beteiligter',
          kind: 'CLIENT',
          label: 'Beispiel GmbH',
          linkedClientId: m.id,
          x: 0,
          y: 0,
        },
      });
    },
    anonymisiert: strukturScope,
    verborgen: strukturScope,
    zaehlen: (tx, m) => tx.mandateStructureNode.count({ where: { linkedClientId: m.id } }),
  },
  {
    tabelle: 'gwg_person_anchor',
    anlegen: (tx, m) => tx.gwgPersonAnchor.create({ data: { tenantId, clientId: m.id } }),
    anonymisiert: { sqlState: 'P0001', meldung: 'Invalid person anchor scope' },
    zaehlen: (tx, m) => tx.gwgPersonAnchor.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'tcms_document_reference',
    anlegen: (tx, m) =>
      tx.tcmsDocumentReference.create({
        data: { ...bezug(m), tcmsSubject: 'EXECUTION', tcmsExecutionId: 'durchfuehrung01' },
      }),
    zaehlen: (tx, m) => tx.tcmsDocumentReference.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'fibu_document_reference',
    anlegen: (tx, m) =>
      tx.fibuDocumentReference.create({
        data: { ...bezug(m), fibuSubject: 'BELEG', fibuBelegZweck: 'FIBU_BELEG' },
      }),
    zaehlen: (tx, m) => tx.fibuDocumentReference.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'form_submission',
    anlegen: (tx, m) =>
      tx.formSubmission.create({
        data: {
          tenantId,
          clientId: m.id,
          templateId: vorlageId,
          name: 'Fragebogen',
          createdByStaff: staffId,
        },
      }),
    zaehlen: (tx, m) => tx.formSubmission.count({ where: { clientId: m.id } }),
  },
  {
    tabelle: 'gwg_onboarding_invite',
    anlegen: (tx, m) =>
      tx.gwgOnboardingInvite.create({
        data: {
          tenantId,
          clientId: m.id,
          inviteEmail: 'paula@example.test',
          inviteName: 'Paula Probe',
          tokenHash: randomUUID(),
          expiresAt: new Date('2099-01-01'),
          boundClientRevision: HASH,
          createdByStaff: staffId,
        },
      }),
    zaehlen: (tx, m) => tx.gwgOnboardingInvite.count({ where: { clientId: m.id } }),
  },
];
const geprueft = faelle.filter((fall) => fall.anonymisiert);

function kontext(tx: Tx) {
  return tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
    set_config('app.current_actor_id', ${staffId}, true),
    set_config('app.current_actor_type', 'STAFF', true)`;
}

function alsApp<T>(db: PrismaClientInstance, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await kontext(tx);
    return fn(tx);
  });
}

const sperren = (tx: Tx, clientId: string) =>
  tx.$queryRaw`SELECT id FROM client WHERE id = ${clientId}::uuid FOR UPDATE`;

/** Hält die eigene Transaktion eine Sperre auf die Mandantenzeile? */
async function gesperrt(tx: Tx, clientId: string): Promise<boolean> {
  const [zeile] = await tx.$queryRaw<Array<{ gesperrt: boolean }>>`
    SELECT coalesce(xmax = pg_current_xact_id_if_assigned()::xid, false) AS gesperrt
      FROM client WHERE id = ${clientId}::uuid`;
  return zeile!.gesperrt;
}

/** Der Ablauf der einzigen gültigen Prüfung; ein Trigger deaktiviert den Mandanten. */
const ablaufen = (tx: Tx, m: Mandant) =>
  tx.gwgCheck.updateMany({
    where: { clientId: m.id, status: 'VERIFIED' },
    data: { status: 'EXPIRED' },
  });

/**
 * Der Halter sperrt den Mandanten wie Anonymisierung und Mandatsende, die Anlage wartet
 * nachweislich darauf, dann ändert der Halter den Mandanten und schließt ab. Ohne Änderung
 * läuft stattdessen die GwG-Prüfung ab.
 */
async function anlageWaehrend(
  fall: Fall,
  m: Mandant,
  aenderung?: Prisma.ClientUncheckedUpdateInput,
): Promise<PromiseSettledResult<unknown>> {
  let anlage: Promise<PromiseSettledResult<unknown>[]> | undefined;
  await alsApp(halter, async (tx) => {
    await (aenderung ? sperren(tx, m.id) : ablaufen(tx, m));
    const vorgang = alsApp(anleger, (tx2) => fall.anlegen(tx2, m));
    anlage = Promise.allSettled([vorgang]);
    await wartetAufSperre(owner, await sitzung(tx), vorgang);
    if (aenderung) await tx.client.update({ where: { id: m.id }, data: aenderung });
  });
  return (await anlage!)[0]!;
}

class Zurueck extends Error {}

/** Als App-Rolle neben einer vorübergehenden Policy am Mandanten; danach alles zurück. */
async function mitPolicy(policy: string, fn: (tx: Tx) => Promise<unknown>): Promise<void> {
  try {
    await owner.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`CREATE POLICY probe ON public.client AS RESTRICTIVE ${policy}`);
      await tx.$executeRaw`SET LOCAL ROLE taxtronik_app`;
      await kontext(tx);
      await fn(tx);
      throw new Zurueck();
    });
  } catch (error) {
    if (!(error instanceof Zurueck)) throw error;
  }
}

/** Ruft die Sperre wie die Tabellen auf: als App-Rolle aus einem Trigger. */
async function ausTrigger(tx: Tx, tenant: string, client: string, aufruf: string): Promise<void> {
  await tx.$executeRaw`RESET ROLE`;
  await tx.$executeRaw`CREATE TEMP TABLE ausloeser (tenant uuid, client uuid) ON COMMIT DROP`;
  await tx.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION pg_temp.ausloesen() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN PERFORM ${aufruf}; RETURN NEW; END $$`);
  await tx.$executeRaw`CREATE TRIGGER ausloesen BEFORE INSERT ON ausloeser
    FOR EACH ROW EXECUTE FUNCTION pg_temp.ausloesen()`;
  await tx.$executeRaw`GRANT INSERT ON ausloeser TO taxtronik_app`;
  await tx.$executeRaw`SET LOCAL ROLE taxtronik_app`;
  await tx.$executeRaw`INSERT INTO ausloeser VALUES (${tenant}::uuid, ${client}::uuid)`;
}

describe.skipIf(!hasDatabase)('Mandant bei der Anlage gesperrt', () => {
  beforeAll(async () => {
    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `mandantensperre-${seed}`, name: 'Beispiel' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `mandantensperre-${seed}@example.test`,
          fullName: 'Paula Probe',
          passwordHash: 'synthetic',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    vorlageId = (
      await owner.formTemplate.create({
        data: { tenantId, name: 'Fragebogen', createdByStaff: staffId },
      })
    ).id;
    traegerId = (await mandant()).id;
  });

  afterAll(async () => {
    await Promise.all([owner, halter, anleger].map((db) => db.$disconnect()));
  });

  describe.each(faelle)('$tabelle', (fall) => {
    it('wartet auf eine laufende Anonymisierung und prüft danach', async () => {
      const m = await mandant();
      const vorher = await fall.zaehlen(owner, m);
      const ergebnis = await anlageWaehrend(fall, m, {
        allowActive: false,
        anonymizedAt: new Date(),
      });
      if (fall.anonymisiert) {
        await dbAbgewiesen(async () => {
          if (ergebnis.status === 'rejected') throw ergebnis.reason;
        }, fall.anonymisiert);
      } else {
        expect(ergebnis).toMatchObject({ status: 'fulfilled' });
      }
      expect(await fall.zaehlen(owner, m)).toBe(vorher + (fall.anonymisiert ? 0 : 1));
    });

    it('wartet auf ein laufendes Mandatsende und legt danach an', async () => {
      const m = await mandant();
      const vorher = await fall.zaehlen(owner, m);
      const ergebnis = await anlageWaehrend(fall, m, { mandateEndedAt: new Date('2026-12-31') });
      expect(ergebnis).toMatchObject({ status: 'fulfilled' });
      expect(await fall.zaehlen(owner, m)).toBe(vorher + 1);
    });

    it('lässt Anonymisierung und Mandatsende warten, bis die Zeile steht', async () => {
      const m = await mandant();
      const vorher = await fall.zaehlen(owner, m);
      let danach: Promise<number> | undefined;
      await alsApp(anleger, async (tx) => {
        await fall.anlegen(tx, m);
        danach = alsApp(halter, async (tx2) => {
          await sperren(tx2, m.id);
          return fall.zaehlen(tx2, m);
        });
        danach.catch(() => undefined);
        await wartetAufSperre(owner, await sitzung(tx), danach);
      });
      await expect(danach).resolves.toBe(vorher + 1);
    });
  });

  describe.each(faelle.filter((fall) => fall.anonymisiert === gwgSchranke))(
    'GWG-ACTIVATION-GATE-001: $tabelle, während die GwG-Prüfung abläuft',
    (fall) => {
      it('wartet auf den Ablauf und wird danach abgewiesen', async () => {
        const m = await mandant();
        const vorher = await fall.zaehlen(owner, m);
        const ergebnis = await anlageWaehrend(fall, m);
        await dbAbgewiesen(async () => {
          if (ergebnis.status === 'rejected') throw ergebnis.reason;
        }, gwgSchranke);
        expect(await fall.zaehlen(owner, m)).toBe(vorher);
      });

      it('lässt den Ablauf warten, bis die Zeile steht', async () => {
        const m = await mandant();
        const vorher = await fall.zaehlen(owner, m);
        let ablauf: Promise<number> | undefined;
        await alsApp(anleger, async (tx) => {
          await fall.anlegen(tx, m);
          ablauf = alsApp(halter, async (tx2) => {
            await ablaufen(tx2, m);
            return fall.zaehlen(tx2, m);
          });
          ablauf.catch(() => undefined);
          await wartetAufSperre(owner, await sitzung(tx), ablauf);
        });
        await expect(ablauf).resolves.toBe(vorher + 1);
        await expect(
          owner.client.findUniqueOrThrow({ where: { id: m.id } }),
        ).resolves.toMatchObject({ allowActive: false });
      });
    },
  );

  it('meldet einen verborgenen Mandanten wie einen, den es nicht gibt', async () => {
    const m = await mandant();
    for (const fall of geprueft) {
      const erwartet = fall.verborgen ?? {
        sqlState: '23503',
        meldung: `Mandant der referenzierten client_id ist im aktuellen DB-Scope nicht vorhanden (${fall.tabelle}).`,
      };
      await dbAbgewiesen(
        mitPolicy(`FOR SELECT USING (id <> '${m.id}')`, (tx) => fall.anlegen(tx, m)),
        erwartet,
        `${fall.tabelle}, verborgen`,
      );
      await dbAbgewiesen(
        alsApp(anleger, (tx) => fall.anlegen(tx, { ...m, id: randomUUID() })),
        erwartet,
        `${fall.tabelle}, nicht vorhanden`,
      );
    }
  });

  it('sperrt auch einen Mandanten, den die Person nur lesen darf', async () => {
    const m = await mandant();
    await mitPolicy('FOR UPDATE USING (false)', async (tx) => {
      expect(await sperren(tx, m.id)).toEqual([]);
      await ausTrigger(
        tx,
        tenantId,
        m.id,
        `app.lock_referenced_client(NEW.tenant, NEW.client, 'document')`,
      );
      expect(await gesperrt(tx, m.id)).toBe(true);
      for (const fall of geprueft) await fall.anlegen(tx, m);
    });
  });

  it('sperrt nur Mandanten der eigenen Kanzlei und meldet nichts zurück', async () => {
    const eigener = await mandant();
    const fremdeKanzlei = await owner.tenant.create({
      data: { slug: `mandantensperre-fremd-${randomUUID()}`, name: 'Beispiel' },
    });
    const fremder = await owner.client.create({
      data: { tenantId: fremdeKanzlei.id, kind: 'NATPERS', name: 'Muster' },
    });
    const sperrt = (tenant: string, client: string) =>
      owner.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE taxtronik_app`;
        await kontext(tx);
        await ausTrigger(tx, tenant, client, 'app.lock_own_client(NEW.tenant, NEW.client)');
        await tx.$executeRaw`RESET ROLE`;
        return gesperrt(tx, client);
      });
    expect(await sperrt(tenantId, eigener.id)).toBe(true);
    expect(await sperrt(fremdeKanzlei.id, fremder.id)).toBe(false);
    expect(await sperrt(tenantId, fremder.id)).toBe(false);
  });

  it('sperrt nichts, wenn jemand sie außerhalb eines Triggers aufruft', async () => {
    const m = await mandant();
    await alsApp(halter, async (tx) => {
      await tx.$executeRaw`SELECT app.lock_own_client(${tenantId}::uuid, ${m.id}::uuid)`;
      expect(await gesperrt(tx, m.id)).toBe(false);
    });
  });

  it('läuft nur für die Rollen der Anwendung, die Sperre mit festem Suchpfad als Eigentümer', async () => {
    const funktionen = await owner.$queryRaw`
      SELECT p.proname::text AS name, p.prosecdef AS definer, p.proconfig AS config,
             (SELECT array_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC'
                                             ELSE pg_get_userbyid(a.grantee)::text END)
                FROM aclexplode(p.proacl) a
               WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner) AS rechte
        FROM pg_proc p
       WHERE p.pronamespace = 'app'::regnamespace
         AND p.proname IN ('lock_own_client', 'lock_referenced_client')
       ORDER BY 1`;
    const suchpfad = 'search_path=pg_catalog, pg_temp';
    expect(funktionen).toEqual([
      {
        name: 'lock_own_client',
        definer: true,
        config: [suchpfad, 'row_security=off'],
        rechte: ['taxtronik_app', 'taxtronik_owner', 'taxtronik_portal'],
      },
      {
        name: 'lock_referenced_client',
        definer: false,
        config: [suchpfad],
        rechte: ['taxtronik_app', 'taxtronik_owner', 'taxtronik_portal'],
      },
    ]);
  });
});
