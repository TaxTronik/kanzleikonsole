// Fachkatalog: TAX-NOTICE-DECISION-001, CLIENT-FEEDBACK-001
//
// Umfang der Seite „Rückmeldungen“ gegen PostgreSQL mit der App-Rolle: Auch ältere
// Bescheide, Workflows und Anfragen bleiben erreichbar, und eine Antwort ohne
// Kanzleiprüfung steht vor jüngeren erledigten Anfragen.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import { loadInteractionSourcesAction } from '../actions';
import InteractionsPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const ANZAHL = 201;
const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));

(enabled ? describe : describe.skip)('Umfang der Rückmeldungen', () => {
  let f!: WorkflowDbFixture;

  beforeAll(async () => {
    f = await workflowDbFixture();
    h.session = f.session;
    await f.owner.tenantSetting.updateMany({
      where: { tenantId: f.tenantId, key: 'modules' },
      data: {
        value: { workflows: true, taxNotices: true, noticeDecisions: true, feedbackSurveys: true },
      },
    });
    const basis = { tenantId: f.tenantId, clientId: f.clientId };
    const reihe = Array.from({ length: ANZAHL }, (_, i) => i);
    await f.owner.workflowInstance.createMany({
      data: reihe.map((i) => ({
        ...basis,
        name: `Vorgang ${nummer(i)}`,
        startedByStaff: f.staffId,
        startedAt: minute(i),
      })),
    });
    await f.owner.taxNotice.createMany({
      data: reihe.map((i) => ({
        ...basis,
        kind: 'EST' as const,
        period: `Bescheid ${nummer(i)}`,
        noticeDate: new Date('2026-12-01'),
        authorityName: 'Finanzamt Beispiel',
        status: 'GEPRUEFT' as const,
        createdByStaff: f.staffId,
        createdAt: minute(i),
      })),
    });
    const { id: contactId } = await f.owner.clientContact.findFirstOrThrow({ where: basis });
    const anforderungen = reihe.map((i) => ({
      ...basis,
      id: randomUUID(),
      title: `Rückmeldung ${nummer(i)}`,
      description: 'x',
      createdByStaff: f.staffId,
    }));
    await f.owner.request.createMany({ data: anforderungen });
    // Gegenstand ist die Liste: Anfragen ohne den Abschlussweg ihrer Workflows anlegen.
    // Die beiden ältesten sind beantwortet; nur bei der zweitältesten ist die
    // Kanzleiprüfung dokumentiert.
    await ohneSchutztrigger((tx) =>
      tx.clientInteraction.createMany({
        data: anforderungen.map(({ id: requestId }, i) => ({
          ...basis,
          contactId,
          requestId,
          kind: 'FEEDBACK',
          sourceId: randomUUID(),
          snapshot: {},
          expiresAt: new Date('2099-01-01'),
          createdByStaff: f.staffId,
          createdAt: minute(i),
          ...(i < 2 ? { status: 'RESPONDED', response: '4', respondedAt: minute(500) } : {}),
          ...(i === 1 ? { reviewedAt: minute(600), reviewedByStaff: f.staffId } : {}),
        })),
      }),
    );
  });
  afterAll(async () => f?.close());

  const seite = async (page?: string) => {
    const html = renderToStaticMarkup(
      await InteractionsPage({ searchParams: Promise.resolve({ page }) }),
    );
    return { html, anfragen: html.split('<article').slice(1) };
  };

  it.each([
    ['workflow', 'Vorgang', ' (laufend)'],
    ['notice', 'Einkommensteuer Bescheid', ' vom 1.12.2026'],
  ] as const)(
    'bietet zu %s alle Vorgänge des gewählten Mandanten an',
    async (source, name, rest) => {
      const ergebnis = await loadInteractionSourcesAction(source, f.clientId);
      expect(ergebnis).toMatchObject({
        ok: true,
        choice: { contacts: [{ fullName: 'Erika Beispiel' }] },
      });
      const angebot = ergebnis.choice!.sources.map((eintrag) => eintrag.label);
      expect(angebot).toHaveLength(ANZAHL);
      expect(angebot[0]).toBe(`${name} 201${rest}`);
      expect(angebot).toContain(`${name} 001${rest}`);
    },
  );

  it('zeigt eine alte Antwort ohne Kanzleiprüfung zuerst und blättert durch den Rest', async () => {
    const erste = await seite();
    expect(erste.html).toContain('Eine Antwort wartet auf die Kanzleiprüfung');
    expect(erste.anfragen).toHaveLength(50);
    expect(erste.anfragen[0]).toContain('Antwort eingegangen – Prüfung offen');
    expect(erste.anfragen[1]).toContain('Antwort offen');
    expect(erste.html).toContain('1–50 von 201');
    expect(erste.html).toContain('href="/staff/interactions?page=2"');

    // Jede Anfrage steht auf genau einer Seite.
    const alle = [erste, await seite('2'), await seite('3'), await seite('4'), await seite('5')];
    const verweise = alle.flatMap(({ html }) => html.match(/\/staff\/requests\/[0-9a-f-]{36}/g)!);
    expect(new Set(verweise).size).toBe(ANZAHL);
    expect(verweise).toHaveLength(ANZAHL);
    expect(alle[4]!.anfragen).toHaveLength(1);
    expect(alle[4]!.anfragen[0]).toContain('Kanzleiprüfung dokumentiert');
  });
});
