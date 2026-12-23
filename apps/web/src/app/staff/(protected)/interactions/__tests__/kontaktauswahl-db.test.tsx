// Fachkatalog: TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001, ACCESS-CLIENT-MODE-001
//
// Seite „Rückmeldungen“ gegen PostgreSQL (App-Rolle): Die Seite überträgt weder
// Vorgänge noch Kontakte. Beides gibt es erst zum gewählten Mandanten, Kontakte
// nur aktive. Unzugängliche Mandanten kommen weder in der Suche noch über die
// Action vor. Läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';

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

import { withTenantContext } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { searchClientPickerTx } from '@/server/clients/picker';
import { loadInteractionSourcesAction } from '../actions';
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
    await ohneSchutztrigger(async (tx) => {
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
        ids[`mandant${kurz}`] = clientId;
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
      await ohneSchutztrigger(async (tx) => {
        await tx.clientInteraction.deleteMany({ where: { tenantId } });
      });
      await db.prismaOwner.tenant.delete({ where: { id: tenantId } });
    }
    await Promise.all([db.prismaOwner.$disconnect(), db.prisma.$disconnect()]);
  });

  it('bietet vor der Mandantenwahl weder Vorgang noch Kontakt an', async () => {
    const { JSDOM } = await vi.importActual<{
      JSDOM: new (html: string) => { window: { document: Document } };
    }>('jsdom');
    const seite = new JSDOM(
      renderToStaticMarkup(
        (await InteractionsPage({ searchParams: Promise.resolve({}) })) as ReactElement,
      ),
    ).window.document;
    const optionen = (name: string) =>
      [...seite.querySelectorAll(`select[name="${name}"] option[value]:not([value=""])`)]
        .map((option) => option.textContent)
        .sort();
    for (const name of ['noticeId', 'instanceId', 'contactId']) {
      expect(seite.querySelector(`select[name="${name}"]`), name).not.toBeNull();
      expect(optionen(name), name).toEqual([]);
    }

    // Vorhandene Anfragen nennen ihren Kontakt; ehemalige bleiben ungenannt.
    const vorgaenge = [...seite.querySelectorAll('article')].map((a) => a.textContent ?? '');
    expect(vorgaenge).toHaveLength(4);
    expect(vorgaenge.filter((text) => text.includes('Kontakt Eins'))).toHaveLength(1);
    expect(vorgaenge.filter((text) => text.includes('Historischer Kontakt'))).toHaveLength(2);
    expect(seite.body.textContent).not.toMatch(/Vertraulich|Ehemalig/);
  });

  it.each([
    ['notice', 'reviewedNotice', 'bescheid', () => 'Einkommensteuer 2025 vom 1.12.2026'],
    ['workflow', 'feedbackWorkflow', 'workflow', (kurz: string) => `Vorgang ${kurz} (laufend)`],
  ] as const)(
    'findet zu %s zugängliche Mandanten und lädt deren Vorgänge und aktive Kontakte',
    async (source, filter, schluessel, label) => {
      const session = h.session as StaffSession;
      const { staffId } = session.user;
      const suche = await withTenantContext(
        { tenantId, actorId: staffId, actorType: 'STAFF' },
        (tx) => searchClientPickerTx(tx, session, { query: 'Beispiel', filters: [filter] }),
      );
      expect(suche.clients.map((client) => client.name)).toEqual([
        'Beispiel Eins GmbH',
        'Beispiel Zwei GmbH',
      ]);
      for (const kurz of ['Eins', 'Zwei']) {
        expect(await loadInteractionSourcesAction(source, ids[`mandant${kurz}`]!)).toEqual({
          ok: true,
          choice: {
            sources: [{ id: ids[`${schluessel}${kurz}`], label: label(kurz) }],
            contacts: [{ id: ids[`kontakt${kurz}`], fullName: `Kontakt ${kurz}` }],
          },
        });
      }
      for (const id of [ids['mandantVertraulich']!, randomUUID(), 'keine-kennung']) {
        const ergebnis = await loadInteractionSourcesAction(source, id);
        expect(ergebnis.ok, id).toBe(false);
        expect(ergebnis.choice, id).toBeUndefined();
      }
    },
  );
});
