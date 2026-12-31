// Fachkatalog: ACCESS-CLIENT-MODE-001, RISK-EXTERNAL-ANONYMIZATION-001
//
// Rechercheauftrag gegen PostgreSQL mit der App-Rolle: Entfällt der Zugriff auf den
// Mandanten, während n8n den Auftrag nicht annimmt, steht der Auftrag trotzdem als
// gescheitert da, und die Person erfährt den tatsächlichen Grund.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { RiskDbFixture } from './risk-db-fixture';

const m = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock('@/server/n8n/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/n8n/outbox')>()),
  enqueueN8nEvent: m.enqueue,
}));

import { riskDbFixture } from './risk-db-fixture';
import { sendResearchToN8n } from '../research';

dbSuite('Rechercheauftrag, den n8n nicht annimmt', () => {
  let f!: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  afterAll(async () => f?.close());
  const vertraulich = (wert: boolean) =>
    f.owner.client.update({ where: { id: f.clientId }, data: { vertraulich: wert } });
  afterEach(() => vertraulich(false));

  it.each([
    ['bestehendem', false],
    ['inzwischen entzogenem', true],
  ])('gilt bei %s Zugriff als gescheitert', async (_fall, entzogen) => {
    const { id: analysisId } = await f.analyse();
    m.enqueue.mockImplementationOnce(async () => {
      await vertraulich(entzogen);
      return { status: 'UNROUTED' };
    });

    const { requestId, delivery } = await sendResearchToN8n(f.kollegeCtx, {
      analysisId,
      sachverhalt: 'full',
      finalText: 'Welche Folgen hat die Ausschüttung?',
      finalPrompt: null,
      finalRechtsfrage: 'Verdeckte Gewinnausschüttung',
      finalNormAnker: [],
      finalGovernanceTyp: null,
    });

    expect(delivery.status).toBe('UNROUTED');
    expect(
      await f.owner.riskResearchRequest.findUniqueOrThrow({ where: { id: requestId } }),
    ).toMatchObject({ status: 'FAILED', createdById: f.kollegeId });
  });
});
