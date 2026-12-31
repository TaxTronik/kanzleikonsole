import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import { cancelOpenGwgInvitesTx, GWG_INVITE_MANDATE_ENDED } from '@/server/gwg/open-invites';
import { prepareGwgInviteIssueTx } from '../invite-lifecycle';

afterEach(() => {
  vi.useRealTimers();
});

describe('GwG-Einladungs-Lifecycle', () => {
  it('führt beide Staff-Ausstellpfade über denselben Supersession-Helper', () => {
    // Working-Copy-Zeilenenden folgen der Plattform (.gitattributes, autocrlf):
    // vor dem Mehrzeilenvergleich normalisieren.
    const directInvite = readFileSync(
      new URL('../../../app/staff/(protected)/clients/[id]/gwg/invite-actions.ts', import.meta.url),
      'utf8',
    ).replaceAll('\r\n', '\n');
    const onboardingInvite = readFileSync(
      new URL('../../../app/staff/(protected)/clients/onboarding/[id]/actions.ts', import.meta.url),
      'utf8',
    ).replaceAll('\r\n', '\n');

    expect(directInvite).toContain('await prepareGwgInviteIssueTx(tx,');
    expect(onboardingInvite).toContain('await prepareGwgInviteIssueTx(tx,');
    expect(directInvite).toContain('await prepareGwgInviteBindingTx(tx,');
    expect(directInvite).toContain('requestedCheckId: gwgCheckId');
    expect(directInvite).toContain('bindLatestDraft: false');
    expect(onboardingInvite).toContain('await prepareGwgInviteBindingTx(tx,');
    expect(onboardingInvite).toContain('bindLatestDraft: true');
    expect(onboardingInvite).toContain('gwgCheckId: binding.gwgCheckId');
    expect(onboardingInvite).toContain('boundCheckRevision: binding.boundCheckRevision');
    // Direkt nach dem Commit emittiert (nicht über das Outbox-Feld n8nEvent);
    // unabhängig von der Einrückung des Aufrufs.
    expect(directInvite).toMatch(/await emitN8nEvent\(\s*'gwg\.invite\.created'/);
    expect(onboardingInvite).toMatch(/await emitN8nEvent\(\s*'gwg\.invite\.created'/);
    expect(directInvite).not.toContain("n8nEvent: 'gwg.invite.created'");
    expect(onboardingInvite).not.toContain("n8nEvent: 'gwg.invite.created'");
    expect(directInvite).not.toContain("n8nEvent: 'client.created'");
    expect(onboardingInvite).not.toContain("n8nEvent: 'client.created'");
    expect(directInvite).not.toMatch(/n8nPayload:\s*\{[\s\S]{0,300}\blink[,}]/);
    expect(onboardingInvite).not.toMatch(/n8nPayload:\s*\{[\s\S]{0,300}\blink[,}]/);
  });

  // CLIENT-MANDATE-LIFECYCLE-001
  it('widerruft beim Mandatsende alle offenen Links mit Grund und nennt ihre Anzahl', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = { gwgOnboardingInvite: { updateMany } } as unknown as TxClient;

    await expect(
      cancelOpenGwgInvitesTx(tx, {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        cancelledByStaff: 'staff-1',
        cancellationReason: GWG_INVITE_MANDATE_ENDED,
      }),
    ).resolves.toBe(2);
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        status: { in: ['PENDING', 'STARTED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: expect.any(Date),
        cancelledByStaff: 'staff-1',
        cancellationReason: 'Mandat beendet',
        tokenHash: '',
      },
    });
  });

  it('entwertet offene Links bei Review-Submit, Verify, Reject und neuem Zyklus', () => {
    // K-03: Die Abläufe der GwG-Staff-Actions liegen als Services in server/gwg.
    const services = ['../../gwg/check-cycle.ts', '../../gwg/check-decisions.ts'].map((path) =>
      readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n'),
    );
    expect(
      services.flatMap((service) => service.match(/await cancelOpenGwgInvitesTx\(tx,/g) ?? []),
    ).toHaveLength(4);
    for (const serviceName of [
      'startGwgCheckCycleTx',
      'submitCheckForReviewTx',
      'verifyCheckTx',
      'rejectCheckTx',
    ]) {
      const service = services.find((source) => source.includes(`function ${serviceName}(`))!;
      const serviceStart = service.indexOf(`function ${serviceName}(`);
      const nextExport = service.indexOf('\nexport ', serviceStart + 1);
      const serviceSource = service.slice(
        serviceStart,
        nextExport === -1 ? service.length : nextExport,
      );
      expect(serviceSource).toContain('await cancelOpenGwgInvitesTx(tx,');
    }
  });

  it('entwertet offene Vorgänger unter dem Lock und vergibt createdAt strikt monoton', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-15T12:00:00.000Z'));
    const executeRaw = vi.fn().mockResolvedValue(0);
    const findLatest = vi.fn().mockResolvedValue({
      createdAt: new Date('2026-07-15T12:00:00.000Z'),
    });
    const cancelOpen = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      $executeRaw: executeRaw,
      gwgOnboardingInvite: {
        findFirst: findLatest,
        updateMany: cancelOpen,
      },
    } as unknown as TxClient;

    const result = await prepareGwgInviteIssueTx(tx, {
      tenantId: 'tenant-1',
      clientId: 'client-1',
      cancelledByStaff: 'staff-1',
    });

    expect(result).toEqual({
      createdAt: new Date('2026-07-15T12:00:00.001Z'),
      supersededInviteCount: 2,
    });
    expect(cancelOpen).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        status: { in: ['PENDING', 'STARTED'] },
      },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date('2026-07-15T12:00:00.000Z'),
        cancelledByStaff: 'staff-1',
        tokenHash: '',
      },
    });
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      findLatest.mock.invocationCallOrder[0]!,
    );
    expect(findLatest.mock.invocationCallOrder[0]).toBeLessThan(
      cancelOpen.mock.invocationCallOrder[0]!,
    );
  });
});
