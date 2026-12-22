// Fachkatalog: TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001, ACCESS-CLIENT-MODE-001
//
// Seite „Rückmeldungen“ gegen PostgreSQL (App-Rolle): Die Seite überträgt keine
// Kontaktliste mehr. Kontakte gibt es erst zum gewählten Bescheid oder Workflow,
// nur aktive und nur dessen Mandanten. Unzugängliche Mandanten kommen weder in
// den Auswahllisten noch über die Action vor. Läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('notFound');
  },
}));

import { loadInteractionContactsAction } from '../actions';
import InteractionsPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Kontaktauswahl der Rückmeldungen', () => {
  let db: typeof import('@taxtronik/db');
  let tenantId = '';
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    const owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({ data: { slug: `rueck-${randomUUID()}`, name: 'Rückmeldung' } })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: { workflows: true, taxNotices: true, noticeDecisions: true, feedbackSurveys: true },
      },
    });
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: { role: 'EMPLOYEE' } },
        },
      })
    ).id;
    h.session = { user: { tenantId, staffId, roles: ['EMPLOYEE'], permissions: [] } };

    // Gegenstand ist die Auswahl: Bestand ohne den GwG-Aktivierungsweg anlegen.
    await owner.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      for (const [kurz, vertraulich] of [
        ['Eins', false],
        ['Zwei', false],
        ['Vertraulich', true],
      ] as const) {
        const { id: clientId } = await tx.client.create({
          data: {
            tenantId,
            kind: 'JURPERS',
            name: `Beispiel ${kurz} GmbH`,
            allowActive: true,
            vertraulich,
          },
        });
        const kontakt = async (fullName: string, active: boolean) =>
          (
            await tx.clientContact.create({
              data: {
                tenantId,
                clientId,
                fullName,
                active,
                email: `${randomUUID()}@example.test`,
              },
            })
          ).id;
        ids[`kontakt${kurz}`] = await kontakt(`Kontakt ${kurz}`, true);
        ids[`ehemalig${kurz}`] = await kontakt(`Ehemalig ${kurz}`, false);
        ids[`bescheid${kurz}`] = (
          await tx.taxNotice.create({
            data: {
              tenantId,
              clientId,
              kind: 'EST',
              period: '2025',
              noticeDate: new Date('2026-12-01'),
              authorityName: 'Finanzamt Beispiel',
              status: 'GEPRUEFT',
              createdByStaff: staffId,
            },
          })
        ).id;
        ids[`workflow${kurz}`] = (
          await tx.workflowInstance.create({
            data: { tenantId, clientId, name: `Vorgang ${kurz}`, startedByStaff: staffId },
          })
        ).id;
        for (const [stand, contactId] of [
          ['aktiv', ids[`kontakt${kurz}`]!],
          ['ehemalig', ids[`ehemalig${kurz}`]!],
        ] as const) {
          const request = await tx.request.create({
            data: {
              tenantId,
              clientId,
              title: `Rückmeldung ${stand}`,
              description: 'x',
              createdByStaff: staffId,
            },
          });
          await tx.clientInteraction.create({
            data: {
              tenantId,
              clientId,
              contactId,
              kind: 'FEEDBACK',
              revision: 1,
              sourceId: randomUUID(),
              requestId: request.id,
              snapshot: {},
              expiresAt: new Date('2099-01-01'),
              createdByStaff: staffId,
            },
          });
        }
      }
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await db.prismaOwner.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.clientInteraction.deleteMany({ where: { tenantId } });
      });
      await db.prismaOwner.tenant.delete({ where: { id: tenantId } });
    }
    await Promise.all([db.prismaOwner.$disconnect(), db.prisma.$disconnect()]);
  });

  it('bietet Bescheide und Workflows zugänglicher Mandanten an, aber noch keinen Kontakt', async () => {
    const { JSDOM } = await vi.importActual<{
      JSDOM: new (html: string) => { window: { document: Document } };
    }>('jsdom');
    const seite = new JSDOM(renderToStaticMarkup((await InteractionsPage()) as ReactElement)).window
      .document;
    const optionen = (name: string) =>
      [...seite.querySelectorAll(`select[name="${name}"] option[value]:not([value=""])`)]
        .map((option) => option.textContent)
        .sort();
    expect(optionen('noticeId')).toEqual([
      'Beispiel Eins GmbH: EST 2025',
      'Beispiel Zwei GmbH: EST 2025',
    ]);
    expect(optionen('instanceId')).toEqual([
      'Beispiel Eins GmbH: Vorgang Eins (ACTIVE)',
      'Beispiel Zwei GmbH: Vorgang Zwei (ACTIVE)',
    ]);
    expect(optionen('contactId')).toEqual([]);

    // Vorhandene Anfragen nennen ihren Kontakt; ehemalige bleiben ungenannt.
    const vorgaenge = [...seite.querySelectorAll('article')].map((a) => a.textContent ?? '');
    expect(vorgaenge).toHaveLength(4);
    expect(vorgaenge.filter((text) => text.includes('Kontakt Eins'))).toHaveLength(1);
    expect(vorgaenge.filter((text) => text.includes('Historischer Kontakt'))).toHaveLength(2);
    expect(seite.body.textContent).not.toMatch(/Vertraulich|Ehemalig/);
  });

  it.each([
    ['notice', 'bescheid'],
    ['workflow', 'workflow'],
  ] as const)(
    'lädt zu %s nur aktive Kontakte des zugehörigen Mandanten',
    async (source, schluessel) => {
      for (const kurz of ['Eins', 'Zwei']) {
        expect(await loadInteractionContactsAction(source, ids[`${schluessel}${kurz}`]!)).toEqual({
          ok: true,
          contacts: [{ id: ids[`kontakt${kurz}`], fullName: `Kontakt ${kurz}` }],
        });
      }
      for (const id of [ids[`${schluessel}Vertraulich`]!, randomUUID(), 'keine-kennung']) {
        const ergebnis = await loadInteractionContactsAction(source, id);
        expect(ergebnis.ok, id).toBe(false);
        expect(ergebnis.contacts, id).toBeUndefined();
      }
    },
  );
});
