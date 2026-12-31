// Fachkatalog: FIBU-NACHWEIS-001, CLIENT-ASSISTANCE-001
//
// E3 (Prüfbericht docs/reviews/2026-12-17-fibu-abschluss.md, K-T02): Eingangsweg
// eines Dokuments am Dokument selbst (Migration 20261218100000_document_origin).
//   - Standard OTHER; Upload der Kanzlei, Upload im Portal, Abholung aus fibu,
//     Ausgabe des Assistenten durch einen Kontakt.
//   - Nach dem Anlegen unveränderlich, für jede Rolle (Trigger
//     document_origin_immutable, Regelname in DETAIL).
//   - Bestand: Ausgaben von Kontakten vermerkt 20261228170100_portal_enge_funktionen.
// Datenbankfehler prüft die gemeinsame Prüfhilfe (testing/db-fehler.ts).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma as PrismaTypen } from '@prisma/client';
import { dbAbgewiesen } from '../testing/db-fehler';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Test des Eingangswegs braucht DATABASE_URL und DATABASE_APP_URL in CI.');
}
const describeWithDatabase = hasDatabase ? describe : describe.skip;

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});
const app = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_APP_URL'])),
});

let tenantId = '';
let staffId = '';
let clientId = '';

type Tx = PrismaTypen.TransactionClient;

function imTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return app.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
      set_config('app.current_actor_id', ${staffId}, true),
      set_config('app.current_actor_type', 'STAFF', true)`;
    return fn(tx);
  });
}

function dokument(daten: Partial<PrismaTypen.DocumentUncheckedCreateInput> = {}) {
  return {
    tenantId,
    clientId,
    title: 'Rechnung Beispiel GmbH',
    classification: 'GOBD_INVOICE',
    mimeType: 'application/pdf',
    ...daten,
  } satisfies PrismaTypen.DocumentUncheckedCreateInput;
}

beforeAll(async () => {
  if (!hasDatabase) return;
  const seed = randomUUID();
  tenantId = (await owner.tenant.create({ data: { slug: `doc-origin-${seed}`, name: 'Herkunft' } }))
    .id;
  staffId = (
    await owner.staffUser.create({
      data: {
        tenantId,
        email: `doc-origin-${seed}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'synthetic',
        roles: { create: { role: 'ADMIN' } },
      },
    })
  ).id;
  clientId = (
    await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH', allowActive: false },
    })
  ).id;
  await createVerifiedLegalEntityGwgFixture(owner, {
    tenantId,
    clientId,
    verifiedBy: staffId,
    registerNumber: `HRB-HERKUNFT-${seed}`,
  });
  await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
});

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describeWithDatabase('document: Eingangsweg (K-T02, FIBU-NACHWEIS-001)', () => {
  it('Standard OTHER; die Eingangswege der Konsole lassen sich setzen', async () => {
    const standard = await imTenant((tx) => tx.document.create({ data: dokument() }));
    expect(standard.origin).toBe('OTHER');
    for (const origin of [
      'STAFF_UPLOAD',
      'PORTAL_UPLOAD',
      'FIBU_PICKUP',
      'PORTAL_ASSISTANCE',
    ] as const) {
      const d = await imTenant((tx) => tx.document.create({ data: dokument({ origin }) }));
      expect(d.origin).toBe(origin);
    }
  });

  it('nach dem Anlegen unveränderlich, auch für die Owner-Rolle', async () => {
    const d = await imTenant((tx) =>
      tx.document.create({ data: dokument({ origin: 'PORTAL_UPLOAD' }) }),
    );
    const gesperrt = {
      sqlState: '23001',
      meldung: 'document: Der Eingangsweg bleibt nach dem Anlegen unverändert.',
    };
    await dbAbgewiesen(
      imTenant((tx) => tx.document.update({ where: { id: d.id }, data: { origin: 'OTHER' } })),
      gesperrt,
      'App-Rolle',
    );
    await dbAbgewiesen(
      owner.document.update({ where: { id: d.id }, data: { origin: 'STAFF_UPLOAD' } }),
      gesperrt,
      'Owner',
    );
    // Andere Felder bleiben änderbar.
    const umbenannt = await imTenant((tx) =>
      tx.document.update({ where: { id: d.id }, data: { title: 'Rechnung Muster KG' } }),
    );
    expect(umbenannt).toMatchObject({ title: 'Rechnung Muster KG', origin: 'PORTAL_UPLOAD' });
  });

  it('vermerkt vorhandene Ausgaben von Kontakten, nicht die der Kanzlei', async () => {
    const migration = readFileSync(
      new URL(
        '../../prisma/migrations/20261228170100_portal_enge_funktionen/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const [uebernahme] =
      migration.match(
        /^ALTER TABLE public\.document DISABLE TRIGGER.*^ALTER TABLE public\.document ENABLE TRIGGER [a-z_]+;$/ms,
      ) ?? [];
    const zurueck = new Error('rollback');
    await expect(
      owner.$transaction(async (tx) => {
        // Der Altstand entsteht ohne die Schutztrigger des Fassungsverlaufs.
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        const vorgang = await tx.clientAssistanceCase.create({
          data: {
            tenantId,
            clientId,
            kind: 'EIGENBELEG',
            title: 'Eigenbeleg',
            schemaSnapshot: {},
            answers: {},
          },
        });
        const ausgabe = async (revision: number, actorType: 'CLIENT_CONTACT' | 'STAFF') => {
          const { id: revisionId } = await tx.clientAssistanceRevision.create({
            data: {
              caseId: vorgang.id,
              revision,
              answers: {},
              status: 'SUBMITTED',
              actorId: staffId,
              actorType,
              occurredAt: new Date(),
            },
          });
          const { id, versions } = await tx.document.create({
            data: {
              ...dokument(),
              versions: {
                create: {
                  versionNo: 1,
                  storageKey: `tenants/${tenantId}/none/${randomUUID()}`,
                  storageBucket: 'general',
                  sha256: Buffer.alloc(32),
                  sizeBytes: 1n,
                  createdById: staffId,
                },
              },
            },
            include: { versions: true },
          });
          await tx.clientAssistanceOutput.create({
            data: {
              revisionId,
              format: 'pdf',
              generatorVersion: '1',
              snapshotHash: '0'.repeat(64),
              manifest: {},
              status: 'PENDING',
              outputHash: '0'.repeat(64),
              documentVersionId: versions[0]!.id,
              createdBy: staffId,
              actorType,
            },
          });
          return id;
        };
        const kontakt = await ausgabe(1, 'CLIENT_CONTACT');
        const kanzlei = await ausgabe(2, 'STAFF');
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
        await tx.$executeRawUnsafe(`DO $do$ BEGIN ${uebernahme} END $do$`);
        const herkunft = async (id: string) =>
          (await tx.document.findUniqueOrThrow({ where: { id } })).origin;
        expect([await herkunft(kontakt), await herkunft(kanzlei)]).toEqual([
          'PORTAL_ASSISTANCE',
          'OTHER',
        ]);
        throw zurueck;
      }),
    ).rejects.toBe(zurueck);
  });
});
