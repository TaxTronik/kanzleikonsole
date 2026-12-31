// Fachkatalog: POA-SIGNING-CONFIRMATION-001, ACCESS-TENANT-RLS-001
//
// Der Codeversand gegen PostgreSQL mit der Anmeldung des Workers (taxtronik_owner). Ersetzt ist
// nur der Mailversand. Wer den Code eingibt und was der Portalprozess darf, prüft
// apps/web/src/server/poa/__tests__/signing-link-db.test.ts.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  createClientFixture,
  createStaffFixture,
  createTenantFixture,
} from '../../__tests__/app-role-db';

const m = vi.hoisted(() => ({
  mails: [] as Array<{ to: string; tenantId: string; vars: { otp: string } }>,
  antwort: { ok: true, uncertainFailure: false },
  waehrend: null as null | (() => Promise<unknown>),
}));
vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../mail', () => ({
  sendTemplateMail: async (mail: (typeof m.mails)[number]) => {
    m.mails.push(mail);
    await m.waehrend?.();
    return { sentViaTemplate: false, ...m.antwort };
  },
}));

import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { sendPoaSigningCode, sendRequestedSigningCodes } from '../poa-signing-code';
import { processors } from './mocks/bullmq';
import '../magic-link-cleanup';

const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');

dbSuite('poa-signing-code gegen PostgreSQL', () => {
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  beforeAll(async () => {
    tenantId = await createTenantFixture(owner, 'poa-code');
    staffId = await createStaffFixture(owner, tenantId, { name: 'poa-code', role: 'ADMIN' });
    clientId = await createClientFixture(owner, tenantId, 'poa-code');
  });
  beforeEach(() => {
    m.mails = [];
    m.antwort = { ok: true, uncertainFailure: false };
    m.waehrend = null;
  });
  afterAll(async () => {
    await owner.tenant.delete({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  async function versendet() {
    const inhalt = {
      subject: 'Vollmacht Finanzamt',
      signerName: 'Anna Muster',
      signerEmail: `anna.${randomUUID()}@example.test`,
      scope: 'Vertretung gegenüber dem Finanzamt',
    };
    const { id } = await owner.powerOfAttorney.create({
      data: {
        ...inhalt,
        tenantId,
        clientId,
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
        createdByStaff: staffId,
      },
    });
    const stand = JSON.stringify({
      schemaVersion: 1,
      ...inhalt,
      validFrom: '2026-01-01',
      validUntil: null,
      document: null,
    });
    const tokenHash = hash(randomUUID());
    await owner.powerOfAttorney.update({
      where: { id },
      data: {
        status: 'SENT',
        signingTokenHash: tokenHash,
        signingTokenExpiresAt: new Date(Date.now() + 3_600_000),
        signingContentSnapshot: stand,
        signingContentSha256: createHash('sha256').update(stand).digest(),
      },
    });
    return { id, tokenHash, signerEmail: inhalt.signerEmail };
  }
  const fordere = async (tokenHash: string) =>
    (
      await owner.$queryRaw<Array<{ id: string }>>`
        SELECT request_id::text AS id FROM app.poa_signing_request_code(${tokenHash})`
    )[0]!.id;
  const stand = async (id: string) =>
    (await owner.poaSigningCode.findUniqueOrThrow({ where: { id } })).status;
  const vollmacht = (id: string) => owner.powerOfAttorney.findUniqueOrThrow({ where: { id } });
  /** An der Vollmacht steht der Code nur zusammen mit dem Zufallswert seiner Anforderung. */
  const gespeichert = async (id: string, code: string) => {
    const { codeSalt } = await owner.poaSigningCode.findUniqueOrThrow({ where: { id } });
    return hash(`${codeSalt}:${hash(code)}`);
  };

  it('verschickt den Code, dessen Hash zehn Minuten an der Vollmacht gilt', async () => {
    const v = await versendet();
    const id = await fordere(v.tokenHash);
    await sendPoaSigningCode(id);
    expect(m.mails).toEqual([expect.objectContaining({ tenantId, to: v.signerEmail })]);
    const poa = await vollmacht(v.id);
    expect(poa.signingOtpHash).toBe(await gespeichert(id, m.mails[0]!.vars.otp));
    const rest = poa.signingOtpExpiresAt!.getTime() - Date.now();
    expect(rest).toBeGreaterThan(9 * 60_000);
    expect(rest).toBeLessThanOrEqual(10 * 60_000 + 1000);
    expect(await stand(id)).toBe('SENT');
    // Eine Wiederholung des Jobs verschickt keinen zweiten Code.
    await sendPoaSigningCode(id);
    expect(m.mails).toHaveLength(1);
  });

  it('entwertet den Code nach sicherem Fehlschlag und lässt ihn bei offenem Ausgang gelten', async () => {
    const v = await versendet();
    m.antwort = { ok: false, uncertainFailure: false };
    const gescheitert = await fordere(v.tokenHash);
    await sendPoaSigningCode(gescheitert);
    expect(await stand(gescheitert)).toBe('FAILED');
    expect((await vollmacht(v.id)).signingOtpHash).toBeNull();

    m.antwort = { ok: false, uncertainFailure: true };
    const offen = await fordere(v.tokenHash);
    await sendPoaSigningCode(offen);
    expect(await stand(offen)).toBe('UNCERTAIN');
    expect((await vollmacht(v.id)).signingOtpHash).toBe(
      await gespeichert(offen, m.mails[1]!.vars.otp),
    );
  });

  it('hält während des Versands keine Sperre auf der Vollmacht', async () => {
    const v = await versendet();
    m.waehrend = () =>
      owner.$queryRaw`SELECT id FROM power_of_attorney WHERE id = ${v.id}::uuid FOR UPDATE NOWAIT`;
    const id = await fordere(v.tokenHash);
    await sendPoaSigningCode(id);
    expect(await stand(id)).toBe('SENT');
  });

  it('verschickt jede offene Anforderung einmal, aber keine abgelaufene', async () => {
    const [a, b, alt] = [await versendet(), await versendet(), await versendet()];
    await fordere(a.tokenHash);
    await fordere(b.tokenHash);
    const zuSpaet = await fordere(alt.tokenHash);
    await owner.$executeRaw`
      UPDATE poa_signing_code SET requested_at = now() - INTERVAL '3 minutes'
       WHERE id = ${zuSpaet}::uuid`;
    // Zwei Läufe zugleich: jede Anforderung gilt nur einmal.
    await Promise.all([sendRequestedSigningCodes(), sendRequestedSigningCodes()]);
    expect(m.mails.map((mail) => mail.to).sort()).toEqual([a.signerEmail, b.signerEmail].sort());
    expect(await stand(zuSpaet)).toBe('REQUESTED');
  });

  it('räumt Anforderungen erst nach dem Ablauf des Links ab', async () => {
    const v = await versendet();
    const alt = await fordere(v.tokenHash);
    await owner.$executeRaw`
      UPDATE poa_signing_code SET requested_at = now() - INTERVAL '8 days' WHERE id = ${alt}::uuid`;
    const neu = await fordere(v.tokenHash);
    await processors.get('magic-link-cleanup')!({ data: { trigger: 'manual' } });
    expect(
      await owner.poaSigningCode.findMany({ where: { poaId: v.id }, select: { id: true } }),
    ).toEqual([{ id: neu }]);
  });
});
