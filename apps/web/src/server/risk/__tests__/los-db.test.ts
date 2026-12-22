import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// =============================================================================
// Fachkatalog: TCMS-SAMPLE-PROOF-001, RISK-CONFIDENTIAL-ANALYSIS-001
//
// Quantenlos gegen PostgreSQL: Ziehung und Fortsetzung mit Mandantentreffer
// legen die Review-Wiedervorlage an, Zeitraum und Fälligkeit zählen in
// Berliner Kalendertagen. Nur die Risk-Engine ist ein Stellvertreter.
// =============================================================================

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 ist in der Datenbank-CI verpflichtend.');
}

vi.mock('server-only', () => ({}));

import { withTenantContext } from '@taxtronik/db';
import type { LosNachweis } from '@taxtronik/risk-layer';
import { evidenceService } from '@/server/container';
import { buildLosRahmen, getLosStart, resumeLosStartProof, zieheLosStichprobe } from '../los';
import { riskDbFixture, type RiskDbFixture } from './risk-db-fixture';

// 15. Juli 2026, 00:30 Uhr in Berlin; in UTC noch der 14. Juli.
const JETZT = new Date('2026-07-14T22:30:00.000Z');
const HEUTE = { von: '2026-07-15', bis: '2026-07-15' };

function nachweis(rahmen: string[], stichprobe: string[]): LosNachweis {
  return {
    protokoll_version: 1,
    gezogen_am: JETZT.toISOString(),
    rahmen: { commitment: `probe-${rahmen.length}-${stichprobe[0]}`, n: rahmen.length },
    k: stichprobe.length,
    stichprobe,
    entropie: { quelle_klasse: 'csprng', backend: 'csprng' },
    ableitung: { extraktor: 'sha256-vn', drbg: 'hmac-drbg-sha256' },
  } as LosNachweis;
}

describe.skipIf(!enabled)('Quantenlos-Ziehung mit Mandantentreffer', () => {
  let f: RiskDbFixture;
  beforeAll(async () => {
    f = await riskDbFixture();
  });
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: JETZT }));
  afterEach(async () => {
    vi.useRealTimers();
    await f.owner.clientReminder.deleteMany({ where: { tenantId: f.tenantId } });
    await f.owner.tenantSetting.deleteMany({ where: { tenantId: f.tenantId } });
    await f.owner.riskAnalysis.deleteMany({ where: { tenantId: f.tenantId } });
  });
  afterAll(() => f.close());

  const aufgaben = () =>
    f.owner.clientReminder.findMany({
      where: { tenantId: f.tenantId },
      select: { subject: true, dueDate: true, assignees: { select: { staffId: true } } },
    });

  it('legt die Review-Aufgabe zum Berliner Kalendertag an und gibt den Auftrag frei', async () => {
    const { id } = await f.analyse({ createdAt: JETZT });
    const r = await zieheLosStichprobe(
      f.ctx,
      { zeitraum: HEUTE, k: 1, backend: 'csprng' },
      {
        losZiehen: async ({ rahmen }) => ({
          ok: true,
          status: 'fertig',
          nachweis: nachweis(rahmen, [id]),
        }),
      },
    );

    expect(r.status).toBe('fertig');
    expect(await aufgaben()).toEqual([
      {
        subject: 'Quantenlos-Review: Gewinnausschüttung',
        dueDate: new Date('2026-07-29T00:00:00.000Z'),
        assignees: [{ staffId: f.staffId }],
      },
    ]);
    expect(await getLosStart(f.ctx)).toBeNull();
  });

  it('setzt einen blockierten Auftrag mit gespeicherter Engine-Antwort fort', async () => {
    const { id } = await f.analyse({ createdAt: JETZT });
    const proof = nachweis([id], [id]);
    const attemptId = 'a5a5a5a5-0000-4000-8000-000000000001';
    await f.owner.tenantSetting.create({
      data: {
        tenantId: f.tenantId,
        key: 'quantenlos.start',
        value: {
          attemptId,
          backend: 'csprng',
          k: 1,
          rahmen: [id],
          rahmenTyp: 'subsumtion',
          zeitraum: HEUTE,
          beantragtAm: JETZT.toISOString(),
          beantragtVon: f.staffId,
          engineResponse: JSON.parse(
            JSON.stringify({ ok: true, status: 'fertig', nachweis: proof }),
          ),
        },
      },
    });

    const r = await resumeLosStartProof(
      f.ctx,
      { attemptId, proof },
      { losPruefen: async () => ({ ok: true, gueltig: true, geprueft: [], hinweise: [] }) },
    );

    expect(r.status).toBe('fertig');
    expect(await aufgaben()).toHaveLength(1);
    expect(await getLosStart(f.ctx)).toBeNull();
  });

  it('nennt den Titel einer vertraulichen Analyse nicht in der Aufgabe', async () => {
    const { id } = await f.analyse({ createdAt: JETZT, vertraulich: true });
    await zieheLosStichprobe(
      f.ctx,
      { zeitraum: HEUTE, k: 1, backend: 'csprng' },
      {
        losZiehen: async ({ rahmen }) => ({
          ok: true,
          status: 'fertig',
          nachweis: nachweis(rahmen, [id]),
        }),
      },
    );
    expect((await aufgaben()).map((a) => a.subject)).toEqual([
      'Quantenlos-Review: Vertrauliche Subsumtion',
    ]);
  });

  it('grenzt beide Rahmen nach Berliner Kalendertagen ab', async () => {
    const amTag = await f.analyse({ createdAt: JETZT });
    await f.analyse({ createdAt: new Date('2026-07-14T21:59:59.999Z') });
    await f.analyse({ createdAt: new Date('2026-07-15T22:00:00.000Z') });
    await withTenantContext(f.ctx, (tx) =>
      evidenceService.record(tx, {
        tenantId: f.tenantId,
        actorType: 'STAFF',
        actorId: f.staffId,
        action: 'client.update.administrative',
        resourceType: 'client',
        resourceId: f.clientId,
      }),
    );
    const protokoll = await f.owner.auditLog.findMany({
      where: {
        tenantId: f.tenantId,
        occurredAt: {
          gte: new Date('2026-07-14T22:00:00.000Z'),
          lt: new Date('2026-07-15T22:00:00.000Z'),
        },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });

    expect(await buildLosRahmen(f.ctx, HEUTE)).toEqual([amTag.id]);
    expect(protokoll.length).toBeGreaterThan(0);
    expect(await buildLosRahmen(f.ctx, HEUTE, 'audit')).toEqual(protokoll.map((p) => String(p.id)));
  });
});
