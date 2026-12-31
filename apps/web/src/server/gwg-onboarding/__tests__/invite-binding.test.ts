import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import { prepareGwgInviteBindingTx } from '../invite-binding';

function txWith(check: Record<string, unknown> | null, mandateRunning = true) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(0),
    // Den Stand rechnet die Datenbank (`einladung-bindung-db.test.ts`).
    $queryRaw: vi.fn(async (_: TemplateStringsArray, stand: { sql: string; values: unknown[] }) => [
      { revision: `${stand.sql} ${stand.values.join()}` },
    ]),
    gwgCheck: { findFirst: vi.fn().mockResolvedValue(check) },
    tenantSetting: {
      findUnique: vi.fn().mockResolvedValue({
        value: {
          responsibleBody: 'Musterkanzlei',
          supervisoryAuthority: 'Musteraufsicht',
          privacyContact: 'datenschutz@example.test',
        },
      }),
    },
    client: {
      findFirst: vi.fn().mockResolvedValue(mandateRunning ? { id: 'client-1' } : null),
    },
  } as unknown as TxClient;
}

function draft() {
  return {
    id: 'check-1',
    tenantId: 'tenant-1',
    clientId: 'client-1',
    client: { id: 'client-1', tenantId: 'tenant-1', kind: 'PERSGES', name: 'Binding GbR' },
    status: 'DRAFT',
    changeScope: 'INITIAL',
    predecessorCheckId: null,
    verifiedAt: null,
    destroyedAt: null,
    riskLevel: null,
    riskScore: null,
    riskAnswers: null,
    riskBreakdown: null,
    notes: null,
    legalForm: null,
    registerNumber: null,
    registerAuthority: null,
    noRegisterEntry: false,
    representativeNames: [],
    representatives: [],
    ownershipStructureNotes: null,
    beneficialOwners: [],
    idDocuments: [],
    reviewSubmittedAt: null,
    reviewSubmittedBy: null,
  };
}

describe('GwG-Invite-Binding', () => {
  it('erlaubt ungebunden nur die echte Ersteinladung', async () => {
    await expect(
      prepareGwgInviteBindingTx(txWith(null), {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        bindLatestDraft: false,
      }),
    ).resolves.toEqual({
      ok: true,
      gwgCheckId: null,
      boundCheckRevision: null,
      boundClientRevision: 'app.gwg_invite_client_revision(?::uuid) client-1',
    });

    await expect(
      prepareGwgInviteBindingTx(txWith(draft()), {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        bindLatestDraft: false,
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('bindet im Onboarding-Wizard den neuesten DRAFT samt Revision', async () => {
    const result = await prepareGwgInviteBindingTx(txWith(draft()), {
      tenantId: 'tenant-1',
      clientId: 'client-1',
      bindLatestDraft: true,
    });
    expect(result).toEqual({
      ok: true,
      gwgCheckId: 'check-1',
      boundCheckRevision: 'app.gwg_invite_check_revision(?::uuid) check-1',
      boundClientRevision: null,
    });
  });

  // CLIENT-MANDATE-LIFECYCLE-001: Direkte und Onboarding-Einladung teilen diesen Vertrag.
  it('verweigert die Ausstellung nach dem Mandatsende', async () => {
    for (const check of [null, draft()]) {
      const tx = txWith(check, false);
      await expect(
        prepareGwgInviteBindingTx(tx, {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          bindLatestDraft: true,
        }),
      ).resolves.toEqual({
        ok: false,
        errorCode: 'CONFLICT',
        error:
          'Das Mandat ist beendet. Eine GwG-Einladung setzt ein laufendes Mandat voraus. Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen.',
      });
      expect(tx.gwgCheck.findFirst).not.toHaveBeenCalled();
    }
  });

  it('nennt eine inzwischen eingereichte Pruefung statt eines neuen Zyklus', async () => {
    const result = await prepareGwgInviteBindingTx(txWith({ ...draft(), status: 'IN_REVIEW' }), {
      tenantId: 'tenant-1',
      clientId: 'client-1',
      requestedCheckId: 'check-1',
      bindLatestDraft: false,
    });
    expect(result).toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringContaining('zur Freigabe eingereicht'),
    });
    expect(result).not.toMatchObject({ error: expect.stringContaining('Prüfzyklus') });
  });

  // GWG-RETENTION-DESTRUCTION-001: Eine vernichtete Prüfung behält ihren Status.
  it('nennt eine vernichtete Prüfung in jedem Status als solche', async () => {
    for (const status of ['DRAFT', 'IN_REVIEW', 'VERIFIED', 'REJECTED', 'EXPIRED']) {
      await expect(
        prepareGwgInviteBindingTx(txWith({ ...draft(), status, destroyedAt: new Date() }), {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          bindLatestDraft: true,
        }),
      ).resolves.toEqual({
        ok: false,
        errorCode: 'CONFLICT',
        error:
          'Die letzte GwG-Prüfung wurde vernichtet. Es wurde keine Einladung versendet; der aktuelle Stand wird nachgeladen. Bitte zuerst eine neue Prüfung beginnen.',
      });
    }
  });

  it('fordert fuer terminale Checks einen neuen Zyklus', async () => {
    for (const status of ['VERIFIED', 'REJECTED', 'EXPIRED']) {
      await expect(
        prepareGwgInviteBindingTx(txWith({ ...draft(), status }), {
          tenantId: 'tenant-1',
          clientId: 'client-1',
          bindLatestDraft: true,
        }),
      ).resolves.toMatchObject({ ok: false, error: expect.stringContaining('Prüfzyklus') });
    }
  });
});
