// Fachkatalog: MAIL-OUTBOX-001
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  process: vi.fn(),
  verteilen: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('bullmq', () => import('./mocks/bullmq'));
vi.mock('@taxtronik/storage', () => ({ fetchVerifiedObjectBytes: vi.fn() }));
vi.mock('../../queues', () => ({ connection: {} }));
vi.mock('../../logger', () => ({ log: h.log }));
vi.mock('../../mail', () => ({ notifyClientContacts: vi.fn(), sendTemplateMail: vi.fn() }));
vi.mock('../../notify', () => ({ notify: vi.fn() }));
vi.mock('../../prisma-owner', () => ({ prismaOwner: {} }));
vi.mock('../../tenant-context', () => ({ withWorkerTenantContext: vi.fn() }));
vi.mock('../mail-outbox', () => ({ processMailOutbox: h.process }));
vi.mock('../taxone-rueckfrage', () => ({ rueckfragenVerteilen: h.verteilen }));

import type { TenantRun } from '../../tenant-run';
import { processors } from './mocks/bullmq';
import '../mail-outbox-deliver';

const deliver = () => processors.get('mail-outbox-deliver')!({ data: {} });
/** Ein Batch mit `processed` bearbeiteten, `failed` gescheiterten und `escalated` hängenden Aufträgen. */
function batch(processed: number, failed = 0, escalated = 0) {
  return async (_deps: unknown, input: { run: TenantRun; failedIds: Set<string> }) => {
    for (let i = 0; i < failed; i++) {
      input.run.record({ tenantId: 'tenant-1' }, new Error('kaputt'));
      input.failedIds.add(`auftrag-${input.failedIds.size}`);
    }
    return {
      processed,
      providerAccepted: processed,
      retryPending: 0,
      noRecipient: 0,
      escalated,
      skipped: 0,
      resendContentCleared: 0,
    };
  };
}

describe('mail-outbox-deliver: Ausgang des Laufs', () => {
  beforeEach(() => vi.resetAllMocks());

  it('arbeitet nach einem gescheiterten Auftrag die übrigen Batches ab und scheitert danach', async () => {
    h.process.mockImplementationOnce(batch(24, 1)).mockImplementationOnce(batch(3));

    await expect(deliver()).rejects.toThrow(
      'mail-outbox-deliver: 1 Eintrag fehlgeschlagen (tenant-1: kaputt)',
    );

    expect(h.process).toHaveBeenCalledTimes(2);
    expect(h.log.info).toHaveBeenCalledWith(
      expect.objectContaining({ processed: 27, providerAccepted: 27 }),
      'mail-outbox-deliver: done',
    );
  });

  it('bearbeitet nach einem Batch, der ganz gescheitert ist, die Aufträge dahinter', async () => {
    h.process.mockImplementationOnce(batch(0, 25)).mockImplementationOnce(batch(3));
    await expect(deliver()).rejects.toThrow('mail-outbox-deliver: 25 Einträge fehlgeschlagen');
    expect(h.process).toHaveBeenCalledTimes(2);
    expect(h.log.info).toHaveBeenCalledWith(
      expect.objectContaining({ providerAccepted: 3 }),
      'mail-outbox-deliver: done',
    );
  });

  it('eskaliert hinter einem vollen Batch hängender Versuche die übrigen im selben Lauf', async () => {
    h.process.mockImplementationOnce(batch(0, 0, 25)).mockImplementationOnce(batch(0, 0, 3));
    await expect(deliver()).resolves.toMatchObject({ escalated: 28 });
    expect(h.process).toHaveBeenCalledTimes(2);
  });

  it('endet auch dann nach acht Batches, wenn jeder Auftrag scheitert', async () => {
    h.process.mockImplementation(batch(0, 25));
    await expect(deliver()).rejects.toThrow('mail-outbox-deliver: 200 Einträge fehlgeschlagen');
    expect(h.process).toHaveBeenCalledTimes(8);
  });

  it('ersetzt Aufträge an die Betreuung vor der Zustellung; ein Fehler hält sie nicht auf', async () => {
    h.verteilen.mockImplementationOnce(async (run: TenantRun) => {
      expect(h.process).not.toHaveBeenCalled();
      run.record({ tenantId: 'tenant-1' }, new Error('kaputt'));
    });
    h.process.mockImplementationOnce(batch(2));
    await expect(deliver()).rejects.toThrow('mail-outbox-deliver: 1 Eintrag fehlgeschlagen');
    expect(h.process).toHaveBeenCalledTimes(1);
  });

  it('endet ohne Fehler mit den Summen', async () => {
    h.process.mockImplementationOnce(batch(2));
    await expect(deliver()).resolves.toMatchObject({ processed: 2 });
  });
});
