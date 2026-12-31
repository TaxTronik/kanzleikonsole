// =============================================================================
// Fachkatalog: RISK-CONFIDENTIAL-ANALYSIS-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Dokumente einer vertraulichen Subsumtion ohne Mandanten (risk_analysis.client_id leer)
// sehen nur ADMIN und PARTNER: Ohne Mandanten gibt es keine Zuständigen. Das gilt auch für
// Personen, die an irgendeinem anderen Mandanten zuständig sind.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { withTenantContext } from '../tenant-context';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

describe('Aktenregal vertraulicher Subsumtionen ohne Mandanten', () => {
  let tenantId!: string;
  let documentId!: string;
  const person: Record<string, string> = {};

  const sieht = (name: string) =>
    withTenantContext({ tenantId, actorId: person[name]!, actorType: 'STAFF' }, async (tx) => ({
      liste: await tx.document.count({ where: { id: documentId } }),
      titelsuche: (
        await tx.$queryRaw<Array<{ document_id: string | null }>>`
          SELECT document_id::text
            FROM app.document_title_search_candidates(NULL, NULL, FALSE, 'Recherche', 10)`
      ).length,
      analyse: await tx.riskAnalysis.count({ where: { tenantId } }),
    }));

  beforeAll(async () => {
    const seed = randomUUID().slice(0, 8);
    ({ id: tenantId } = await owner.tenant.create({
      data: { slug: `ohne-mandant-${seed}`, name: 'Kanzlei Beispiel' },
    }));
    for (const [name, role] of [
      ['leitung', 'ADMIN'],
      ['zustaendig', 'EMPLOYEE'],
      ['ohneZuordnung', 'EMPLOYEE'],
    ] as const) {
      const { id } = await owner.staffUser.create({
        data: {
          tenantId,
          email: `${name.toLowerCase()}-${seed}@example.test`,
          fullName: `${name} Muster`,
          passwordHash: 'x',
          roles: { create: { role } },
        },
      });
      person[name] = id;
    }
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
    });
    await owner.clientResponsibility.create({
      data: { tenantId, clientId, staffId: person['zustaendig']!, role: 'HAUPTBEARBEITER' },
    });
    const { id: analysisId } = await owner.riskAnalysis.create({
      data: {
        tenantId,
        clientId: null,
        vertraulich: true,
        sourceText: 'Der Sachverhalt.',
        textHash: 'hash',
        katalogVersion: 'test',
        engineVersion: 'test',
        createdById: person['leitung']!,
      },
    });
    ({ id: documentId } = await owner.document.create({
      data: {
        tenantId,
        clientId: null,
        analysisId,
        title: 'Recherche Muster.md',
        classification: 'GENERAL',
        mimeType: 'text/markdown',
      },
    }));
  });

  afterAll(async () => {
    await owner.document.deleteMany({ where: { tenantId } });
    await owner.riskAnalysis.deleteMany({ where: { tenantId } });
    await owner.$disconnect();
  });

  it('zeigt sie der Leitung', async () => {
    expect(await sieht('leitung')).toEqual({ liste: 1, titelsuche: 1, analyse: 1 });
  });

  it('verbirgt sie vor Personal ohne Zuständigkeit', async () => {
    expect(await sieht('ohneZuordnung')).toEqual({ liste: 0, titelsuche: 0, analyse: 0 });
  });

  it('verbirgt sie vor Personal, das für einen anderen Mandanten zuständig ist', async () => {
    expect(await sieht('zustaendig')).toEqual({ liste: 0, titelsuche: 0, analyse: 0 });
  });
});
