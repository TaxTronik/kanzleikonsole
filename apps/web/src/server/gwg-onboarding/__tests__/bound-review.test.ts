import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import {
  gwgInviteClientBaselineHash,
  gwgInviteDraftRevisionHash,
  type GwgInviteDraftRevisionSource,
} from '../invite-draft-revision';
import { canStartUnboundGwgInviteTx, resolveBoundGwgInviteDraftTx } from '../bound-review';

function draft(): GwgInviteDraftRevisionSource {
  return {
    id: 'check-1',
    tenantId: 'tenant-1',
    clientId: 'client-1',
    client: {
      id: 'client-1',
      tenantId: 'tenant-1',
      kind: 'PERSGES',
      name: 'CAS GbR',
      street: null,
      postalCode: null,
      city: null,
      countryIso: 'DE',
      vatId: null,
    },
    status: 'DRAFT',
    changeScope: 'BOTH',
    predecessorCheckId: 'check-0',
    verifiedAt: null,
    destroyedAt: null,
    riskLevel: null,
    riskScore: null,
    riskAnswers: null,
    riskBreakdown: null,
    notes: null,
    legalForm: 'GbR',
    registerNumber: null,
    registerAuthority: null,
    noRegisterEntry: true,
    representativeNames: ['Rita Rolle'],
    representatives: [
      {
        id: 'rep-1',
        fullName: 'Rita Rolle',
        position: 0,
        linkedBeneficialOwnerId: 'owner-1',
      },
    ],
    ownershipStructureNotes: 'Rita Rolle kontrolliert die Gesellschaft.',
    beneficialOwners: [
      {
        id: 'owner-1',
        fullName: 'Rita Rolle',
        birthDate: new Date('1980-01-01T00:00:00.000Z'),
        birthPlace: 'Berlin',
        residence: 'Berlin',
        nationality: 'DE',
        ownershipPct: 100,
        isPep: false,
        notes: null,
      },
    ],
    idDocuments: [],
    reviewSubmittedAt: null,
    reviewSubmittedBy: null,
  } as unknown as GwgInviteDraftRevisionSource;
}

function txFor(check: ReturnType<typeof draft>, revision: string, mandateRunning = true) {
  return {
    client: { findFirst: vi.fn().mockResolvedValue(mandateRunning ? { id: 'client-1' } : null) },
    gwgOnboardingInvite: {
      findUnique: vi.fn().mockResolvedValue({
        gwgCheckId: check.id,
        boundCheckRevision: revision,
        boundClientRevision: null,
      }),
    },
    gwgCheck: { findFirst: vi.fn().mockResolvedValue(check) },
  } as unknown as TxClient;
}

describe('gebundener GwG-Änderungsentwurf', () => {
  it('gibt exakt den unveränderten neuesten DRAFT frei', async () => {
    const check = draft();
    const tx = txFor(check, gwgInviteDraftRevisionHash(check));

    await expect(
      resolveBoundGwgInviteDraftTx(tx, {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        inviteId: 'invite-1',
        expectedCheckId: check.id,
      }),
    ).resolves.toEqual({ id: check.id });
  });

  // CLIENT-MANDATE-LIFECYCLE-001: Einladungen setzen ein laufendes Mandat voraus.
  it('lehnt einen unveränderten Entwurf nach dem Mandatsende ab', async () => {
    const check = draft();
    const tx = txFor(check, gwgInviteDraftRevisionHash(check), false);

    await expect(
      resolveBoundGwgInviteDraftTx(tx, {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        inviteId: 'invite-1',
        expectedCheckId: check.id,
      }),
    ).resolves.toBeNull();
    expect(tx.client.findFirst).toHaveBeenCalledWith({
      where: { id: 'client-1', tenantId: 'tenant-1', mandateEndedAt: null, anonymizedAt: null },
      select: { id: true },
    });
  });

  it('lehnt nach einem Staff-Edit fail-closed ab, bevor irgendeine Mutation möglich ist', async () => {
    const issued = draft();
    const edited = {
      ...issued,
      beneficialOwners: [{ ...issued.beneficialOwners[0]!, nationality: 'FR' }],
    };
    const tx = txFor(edited, gwgInviteDraftRevisionHash(issued));

    await expect(
      resolveBoundGwgInviteDraftTx(tx, {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        inviteId: 'invite-1',
        expectedCheckId: issued.id,
      }),
    ).resolves.toBeNull();
  });

  it('verweigert eine ursprünglich ungebundene Einladung nach zwischenzeitlichem Staff-Check', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'staff-check' });
    const client = draft().client;
    const tx = {
      gwgOnboardingInvite: {
        findUnique: vi.fn().mockResolvedValue({
          gwgCheckId: null,
          boundCheckRevision: null,
          boundClientRevision: gwgInviteClientBaselineHash(client),
        }),
      },
      gwgCheck: { findFirst },
      client: { findFirst: vi.fn().mockResolvedValue(client) },
    } as unknown as TxClient;

    await expect(
      canStartUnboundGwgInviteTx(tx, {
        tenantId: 'tenant-1',
        clientId: 'client-1',
        inviteId: 'invite-1',
      }),
    ).resolves.toBe(false);
    expect(findFirst).toHaveBeenCalled();
  });

  it('führt Claim, CAS und Rechtsform-Recheck vor jeder Portal-Datenmutation aus', () => {
    const source = readFileSync(new URL('../submission-transaction.ts', import.meta.url), 'utf8');
    const script = source.slice(
      source.indexOf('export async function runOnboardingSubmissionTransactionTx'),
    );
    const claim = script.indexOf('await claimCurrentGwgInviteSubmitTx(tx,');
    const review = script.indexOf('await resolveSubmissionReviewTx(tx,');
    const currentClient = script.indexOf('await loadSubmissionClientTx(tx,');
    const firstClientMutation = script.indexOf('await persistClientMasterPhaseTx(tx,');
    const firstPersonMutation = script.indexOf('await replaceSubmittedPeopleTx(tx,');

    expect(claim).toBeGreaterThan(-1);
    expect(claim).toBeLessThan(review);
    expect(review).toBeLessThan(currentClient);
    expect(currentClient).toBeLessThan(firstClientMutation);
    expect(currentClient).toBeLessThan(firstPersonMutation);

    const reviewPhase = source.slice(
      source.indexOf('async function resolveSubmissionReviewTx'),
      source.indexOf('async function loadSubmissionClientTx'),
    );
    expect(reviewPhase).toContain('await resolveBoundGwgInviteDraftTx(tx,');
    expect(reviewPhase).toContain('await canStartUnboundGwgInviteTx(tx,');

    const clientPhase = source.slice(
      source.indexOf('async function loadSubmissionClientTx'),
      source.indexOf('async function resetSubmissionReviewRiskTx'),
    );
    expect(clientPhase.indexOf('await tx.client.findFirst(')).toBeLessThan(
      clientPhase.indexOf('client.kind !== invite.clientKind'),
    );
  });
});
