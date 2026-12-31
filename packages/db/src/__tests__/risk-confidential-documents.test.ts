// =============================================================================
// Fachkatalog: RISK-CONFIDENTIAL-ANALYSIS-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Dokumente im Aktenregal einer vertraulichen Subsumtion gegen PostgreSQL mit der
// App-Rolle: Lesen, Ändern und Anlegen nur für ADMIN, PARTNER und die am Mandanten
// Zuständigen. Eine Zuweisung an der Markierung genügt nicht, eine offene
// Subsumtion bleibt unverändert sichtbar.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import { dbAbgewiesen } from '../testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '../testing/gwg-fixture';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Vertrauliche Subsumtionen brauchen DATABASE_URL und DATABASE_APP_URL in CI.');
}

const verbindung = (url: string | undefined) =>
  new PrismaClient({ adapter: createPostgresAdapter(optionalDatabaseUrl(url)) });
const owner = verbindung(process.env['DATABASE_URL']);
const app = verbindung(process.env['DATABASE_APP_URL']);

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

describe.skipIf(!hasDatabase)('Aktenregal vertraulicher Subsumtionen', () => {
  let tenantId!: string;
  let clientId!: string;
  let kontaktId!: string;
  const person: Record<string, string> = {};
  const regal: Record<'offen' | 'geheim', { analysisId: string; documentId: string }> = {
    offen: { analysisId: '', documentId: '' },
    geheim: { analysisId: '', documentId: '' },
  };

  const als = <T>(
    actorId: string | null,
    actorType: string | null,
    fn: (tx: TxClient) => Promise<T>,
    tenant = tenantId,
  ): Promise<T> =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_tenant_id', ${tenant}, true),
               set_config('app.current_actor_id', ${actorId ?? ''}, true),
               set_config('app.current_actor_type', ${actorType ?? ''}, true)
      `;
      return fn(tx);
    });
  const dokument = (analysisId: string) => ({
    tenantId,
    clientId,
    analysisId,
    title: 'Recherche.md',
    classification: 'GENERAL' as const,
    mimeType: 'text/markdown',
  });
  const sichtbar = async (actorId: string | null, actorType: string | null, tenant = tenantId) => {
    const [dokumente, versionen] = await als(
      actorId,
      actorType,
      async (tx) => [
        await tx.document.findMany({ where: { analysisId: { not: null } } }),
        await tx.documentVersion.findMany({ where: { document: { analysisId: { not: null } } } }),
      ],
      tenant,
    );
    const name = (id: string) => (id === regal.geheim.documentId ? 'geheim' : 'offen');
    const gefunden = dokumente!.map((d) => name(d.id)).sort();
    // Die Dateiversionen folgen dem Dokument.
    expect(versionen!.map((v) => name((v as { documentId: string }).documentId)).sort()).toEqual(
      gefunden,
    );
    return gefunden;
  };

  beforeAll(async () => {
    const seed = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    tenantId = (
      await owner.tenant.create({ data: { slug: `geheim-${seed}`, name: 'Kanzlei Beispiel' } })
    ).id;
    const anlegen = async (name: string, role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE', active = true) => {
      const { id } = await owner.staffUser.create({
        data: {
          tenantId,
          email: `${name}-${seed}@example.test`,
          fullName: name,
          passwordHash: 'x',
          active,
          roles: { create: { role } },
        },
      });
      person[name] = id;
    };
    await anlegen('admin', 'ADMIN');
    await anlegen('partner', 'PARTNER');
    await anlegen('inaktiv', 'ADMIN', false);
    for (const name of ['berufstraeger', 'hauptbearbeiter', 'sachbearbeitung', 'zugewiesen']) {
      await anlegen(name, 'EMPLOYEE');
    }
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: person['admin']!,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    kontaktId = (
      await owner.clientContact.create({
        data: { tenantId, clientId, fullName: 'Erika Beispiel', email: `${seed}@example.test` },
      })
    ).id;
    await owner.clientResponsibility.createMany({
      data: [
        { tenantId, clientId, staffId: person['berufstraeger']!, role: 'BERUFSTRAEGER' },
        { tenantId, clientId, staffId: person['hauptbearbeiter']!, role: 'HAUPTBEARBEITER' },
      ],
    });
    for (const art of ['offen', 'geheim'] as const) {
      const { id: analysisId } = await owner.riskAnalysis.create({
        data: {
          tenantId,
          clientId,
          vertraulich: art === 'geheim',
          sourceText: 'Der Sachverhalt.',
          textHash: 'hash',
          katalogVersion: 'test',
          engineVersion: 'test',
          createdById: person['admin']!,
          markings: {
            create: {
              tenantId,
              start: 0,
              end: 3,
              matchedText: 'Der',
              herkunft: 'WOERTLICH',
              begriff: 'Begriff',
              verantwortlichId: person['zugewiesen']!,
            },
          },
        },
      });
      const { id: documentId } = await owner.document.create({
        data: {
          ...dokument(analysisId),
          versions: {
            create: {
              versionNo: 1,
              storageBucket: 'test',
              storageKey: `${seed}/${art}`,
              sha256: Buffer.alloc(32, art === 'offen' ? 1 : 2),
              sizeBytes: 1n,
              immutable: false,
              scanStatus: 'CLEAN',
              scanCompletedAt: new Date(),
              createdById: person['admin']!,
            },
          },
        },
      });
      regal[art] = { analysisId, documentId };
    }
  });

  it('zeigt sie der vollen Stufe, dem System und Mandantenkontakten', async () => {
    for (const name of ['admin', 'partner', 'berufstraeger', 'hauptbearbeiter']) {
      expect(await sichtbar(person[name]!, 'STAFF'), name).toEqual(['geheim', 'offen']);
    }
    expect(await sichtbar(null, 'SYSTEM')).toEqual(['geheim', 'offen']);
    // Für Kontakte entscheidet weiterhin die ausdrückliche Freigabe im Portal.
    expect(await sichtbar(kontaktId, 'CLIENT_CONTACT')).toEqual(['geheim', 'offen']);
  });

  it('verbirgt sie vor allen übrigen Kanzleipersonen', async () => {
    for (const name of ['sachbearbeitung', 'zugewiesen', 'inaktiv']) {
      expect(await sichtbar(person[name]!, 'STAFF'), name).toEqual(['offen']);
    }
    expect(await sichtbar(null, 'STAFF')).toEqual(['offen']);
    expect(await sichtbar(null, null)).toEqual(['offen']);
    expect(
      await sichtbar(person['admin']!, 'STAFF', '00000000-0000-4000-8000-000000000000'),
    ).toEqual([]);
  });

  it('lässt sie Unbeteiligte weder ändern noch anlegen', async () => {
    const { analysisId, documentId } = regal.geheim;
    const geaendert = await als(person['sachbearbeitung']!, 'STAFF', (tx) =>
      tx.document.updateMany({ where: { id: documentId }, data: { title: 'Neuer Titel' } }),
    );
    expect(geaendert.count).toBe(0);
    await dbAbgewiesen(
      als(person['sachbearbeitung']!, 'STAFF', (tx) =>
        tx.document.create({ data: dokument(analysisId) }),
      ),
      { sqlState: '42501' },
    );
    const { id } = await als(person['berufstraeger']!, 'STAFF', (tx) =>
      tx.document.create({ data: dokument(analysisId), select: { id: true } }),
    );
    await owner.document.delete({ where: { id } });
  });

  it('führt die Sichtbarkeitsprüfung nur für die vorgesehenen Rollen aus', async () => {
    const signatur = 'app.risk_analysis_documents_visible(uuid,uuid)';
    const [rechte] = await owner.$queryRaw<Array<{ app: boolean; oeffentlich: boolean }>>`
      SELECT has_function_privilege('taxtronik_app', p.oid, 'EXECUTE') AS app,
             EXISTS (
               SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
                WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS oeffentlich
        FROM pg_proc p WHERE p.oid = ${signatur}::regprocedure
    `;
    expect(rechte).toEqual({ app: true, oeffentlich: false });
  });
});
