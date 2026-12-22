// Fachkatalog: RISK-ARCHIVE-SNAPSHOT-001, REMINDER-TICKET-001
//
// Einreichen eines Rechercheergebnisses gegen PostgreSQL mit der App-Rolle:
// Zuständigkeit, Erledigt-Stand des Tickets und Archivstand der Subsumtion.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RiskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/jobs/reminder-done-queue', () => ({
  scheduleReminderDoneNotification: vi.fn(),
  cancelReminderDoneNotification: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { riskDbFixture } from '@/server/risk/__tests__/risk-db-fixture';
import { GET } from '@/app/api/staff/clients/[id]/reminders/route';
import { submitResearchResultAction } from '../actions';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

describe.skipIf(!enabled)('Rechercheergebnis zur Wiedervorlage', () => {
  let f!: RiskDbFixture;
  let analysisId = '';
  let markingId = '';

  beforeAll(async () => {
    f = await riskDbFixture();
    await f.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: f.tenantId, key: 'modules' } },
      data: { value: { reminders: true, risk: true } },
    });
  });
  afterAll(async () => f?.close());

  beforeEach(async () => {
    m.session = f.kollegeSession;
    analysisId = (await f.analyse()).id;
    markingId = (await f.markierung(analysisId)).id;
  });

  const einreichen = (reminderId: string) =>
    submitResearchResultAction({ reminderId, clientId: f.clientId, body: 'Kein Fremdvergleich.' });
  const stand = async (reminderId: string) => ({
    ergebnisse: await f.owner.riskResearchResult.count({ where: { markingId } }),
    erledigt: Boolean(
      (await f.owner.clientReminder.findUniqueOrThrow({ where: { id: reminderId } })).doneAt,
    ),
  });
  /** Was die Mandantenseite der angemeldeten Person zum Ticket anbietet. */
  const angeboten = async (reminderId: string): Promise<boolean> => {
    const res = await GET(new Request('http://localhost/'), {
      params: Promise.resolve({ id: f.clientId }),
    });
    const { items } = (await res.json()) as { items: { id: string; canSubmitResearch: boolean }[] };
    return items.find((item) => item.id === reminderId)!.canSubmitResearch;
  };

  it('lehnt unbeteiligte Personen ab; der Auftrag bleibt offen', async () => {
    // Von Max selbst angelegtes Ticket: Anlegen allein macht nicht zuständig.
    const { id } = await f.rechercheauftrag(
      markingId,
      { ticket: f.staffId, markierung: f.staffId },
      { createdByStaff: f.kollegeId },
    );
    expect(await angeboten(id)).toBe(false);
    expect(await einreichen(id)).toEqual({
      ok: false,
      error: 'Das Ergebnis kann nur die zuständige Person einreichen.',
    });
    expect(await stand(id)).toEqual({ ergebnisse: 0, erledigt: false });
  });

  it.each([
    ['der Markierung', 'markierung'],
    ['dem Ticket nach einer Umverteilung', 'ticket'],
  ] as const)('nimmt das Ergebnis der an %s zuständigen Person einmal an', async (_name, art) => {
    const { id } = await f.rechercheauftrag(markingId, {
      ticket: f.staffId,
      markierung: f.staffId,
      [art]: f.kollegeId,
    });
    expect(await angeboten(id)).toBe(true);
    expect(await einreichen(id)).toMatchObject({ ok: true });
    expect(await stand(id)).toEqual({ ergebnisse: 1, erledigt: true });

    expect(await einreichen(id)).toEqual({
      ok: false,
      error: 'Diese Wiedervorlage ist bereits erledigt.',
    });
    expect(await stand(id)).toEqual({ ergebnisse: 1, erledigt: true });
    expect(await angeboten(id)).toBe(false);
  });

  it('nimmt das Ergebnis einer Person mit Schreibrecht am Mandanten an', async () => {
    m.session = f.session;
    const { id } = await f.rechercheauftrag(markingId, {
      ticket: f.kollegeId,
      markierung: f.kollegeId,
    });
    expect(await angeboten(id)).toBe(true);
    expect(await einreichen(id)).toMatchObject({ ok: true });
    expect(await stand(id)).toEqual({ ergebnisse: 1, erledigt: true });
  });

  it('lehnt Ergebnisse zu einer archivierten Subsumtion ab', async () => {
    const { id } = await f.rechercheauftrag(markingId, {
      ticket: f.kollegeId,
      markierung: f.kollegeId,
    });
    await f.archivieren(analysisId);
    expect(await angeboten(id)).toBe(false);
    for (const session of [f.kollegeSession, f.session]) {
      m.session = session;
      expect(await einreichen(id)).toEqual({
        ok: false,
        error: 'Diese Subsumtion ist archiviert (schreibgeschützt).',
      });
    }
    expect(await stand(id)).toEqual({ ergebnisse: 0, erledigt: false });
  });
});
