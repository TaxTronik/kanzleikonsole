// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Codeversand zur Vollmacht: Der Stand am Ende sagt, was der Mailserver gesagt hat, und der Code
// verlässt den Worker nur in der Mail.
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  sendTemplateMail: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('../../mail', () => ({ sendTemplateMail: h.sendTemplateMail }));
vi.mock('../../prisma-owner', () => ({
  prismaOwner: { $queryRaw: h.queryRaw, $executeRaw: h.executeRaw },
}));

import { JOB_QUEUES } from '@taxtronik/config/job-queues';
import { processors } from './mocks/bullmq';
import '../poa-signing-code';

const requestId = '713f53a9-0622-4c2e-9ef0-1a1151d9bed2';
const AUFTRAG = {
  tenantId: 'tenant-1',
  clientId: 'client-1',
  subject: 'Vollmacht Finanzamt',
  signerName: 'Anna Muster',
  signerEmail: 'anna.muster@example.test',
  validMinutes: 10,
};
const run = () => processors.get(JOB_QUEUES.poaSigningCode.name)!({ data: {} });
const code = () => h.sendTemplateMail.mock.calls[0]![0].vars.otp as string;
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');

beforeEach(() => {
  vi.resetAllMocks();
  // Erst die offenen Anforderungen, dann der Auftrag zu ihrer Kennung.
  h.queryRaw.mockImplementation(async (_sql, id?: string) =>
    id === undefined ? [{ id: requestId }] : [AUFTRAG],
  );
  h.sendTemplateMail.mockResolvedValue({ ok: true, sentViaTemplate: false });
});

/** Alles, was den Job außer der Mail verlässt. */
const spuren = (ergebnis: unknown) =>
  JSON.stringify([ergebnis, Object.values(h.log).flatMap((zeile) => zeile.mock.calls)]);

describe('poa-signing-code', () => {
  it('hinterlegt den Hash und verschickt den Code an die Adresse aus der Datenbank', async () => {
    const ergebnis = await run();
    expect(code()).toMatch(/^\d{6}$/);
    expect(h.queryRaw.mock.calls[1]!.slice(1)).toEqual([requestId, hash(code())]);
    expect(h.sendTemplateMail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        clientId: 'client-1',
        slug: 'poa-otp',
        to: 'anna.muster@example.test',
        vars: {
          contact: { fullName: 'Anna Muster', email: 'anna.muster@example.test' },
          subject: 'Vollmacht Finanzamt',
          otp: code(),
          expiresMinutes: 10,
        },
      }),
    );
    expect(h.executeRaw.mock.calls[0]!.slice(1)).toEqual([requestId, hash(code()), 'SENT']);
    expect(spuren(ergebnis)).not.toContain(code());
  });

  it('erzeugt je Auftrag einen neuen Code', async () => {
    for (let i = 0; i < 20; i += 1) await run();
    const codes = h.sendTemplateMail.mock.calls.map(([mail]) => mail.vars.otp);
    expect(new Set(codes).size).toBeGreaterThan(15);
  });

  it('verschickt nichts, wenn die Anforderung nicht mehr gilt', async () => {
    h.queryRaw.mockResolvedValueOnce([{ id: requestId }]).mockResolvedValueOnce([]);
    await run();
    expect(h.sendTemplateMail).not.toHaveBeenCalled();
    expect(h.executeRaw).not.toHaveBeenCalled();
  });

  it('meldet einen Ausfall der Datenbank erst, wenn die übrigen Codes verschickt sind', async () => {
    h.queryRaw.mockImplementation(async (_sql, id?: string) => {
      if (id === undefined) return [{ id: 'kaputt' }, { id: requestId }];
      if (id === 'kaputt') throw new Error('Verbindung getrennt');
      return [AUFTRAG];
    });
    await expect(run()).rejects.toThrow('Verbindung getrennt');
    expect(h.sendTemplateMail).toHaveBeenCalledOnce();
  });

  it.each([
    ['sicher gescheitert', { ok: false, uncertainFailure: false }, 'FAILED'],
    ['Ausgang offen', { ok: false, uncertainFailure: true }, 'UNCERTAIN'],
  ])('vermerkt das Ergebnis des Mailservers: %s', async (_name, antwort, stand) => {
    h.sendTemplateMail.mockResolvedValue({ sentViaTemplate: false, ...antwort });
    const ergebnis = await run();
    expect(h.executeRaw.mock.calls[0]![3]).toBe(stand);
    expect(h.log.warn).toHaveBeenCalledOnce();
    expect(spuren(ergebnis)).not.toContain(code());
  });

  it.each([
    ['vor dem Mailserver', { beforeSmtpContact: true }, 'FAILED'],
    ['danach', {}, 'UNCERTAIN'],
  ])(
    'ordnet einen Abbruch ein und gibt seinen Text nicht weiter: %s',
    async (_n, merkmal, stand) => {
      h.sendTemplateMail.mockImplementation(async ({ vars }) => {
        throw Object.assign(new Error(`550 abgelehnt: ${vars.otp}`), merkmal);
      });
      const ergebnis = await run();
      expect(h.executeRaw.mock.calls[0]![3]).toBe(stand);
      expect(h.log.error).toHaveBeenCalledOnce();
      expect(spuren(ergebnis)).not.toContain(code());
    },
  );
});
