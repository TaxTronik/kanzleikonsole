// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-IDENTIFICATION-EVIDENCE-001
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import { ActionError } from '@/server/actions/action-error';
import {
  IdentitySourceStorageError,
  NO_IDENTITY_PDF_PAGE_COUNTS,
  type IdentityPdfPageCounts,
} from '@/server/gwg/identity-source';
import { emptyConsent } from '@/server/privacy/consent';
import { ConsentDisplayChangedError } from '@/server/privacy/consent-catalog';
import { consentDisplayRevision } from '@/server/privacy/consent-display';
import type { RenderedNotice } from '@/server/privacy/service';

const h = vi.hoisted(() => ({ privacy: vi.fn(), ignoredRevision: vi.fn() }));
vi.mock('../service', () => ({ loadGuestPrivacyTx: h.privacy }));
vi.mock('../draft', () => ({ invalidOnboardingDraftRevisionTx: h.ignoredRevision }));

import {
  assertSubmitted,
  BoundInviteDraftChangedError,
  InviteSupersededError,
  OnboardingDraftConflictError,
  onboardingIdentityViewSelections,
  OnboardingIdentitySetConflictError,
  PrivacyConfigIncompleteError,
  submitOnboardingTx,
  type OnboardingSubmission,
} from '../submission-transaction';

const id = (nummer: number) => `00000000-0000-4000-8000-${String(nummer).padStart(12, '0')}`;

const identity = (front: number, back: number) => ({
  idType: 'PERSONALAUSWEIS' as const,
  idNumber: ' L01X00T47 ',
  idIssuedBy: 'Berlin',
  idIssueDate: '2020-01-01',
  idExpiryDate: '2030-01-01',
  idFrontDocumentId: id(front),
  idBackDocumentId: id(back),
  idFrontViewport: fullIdentityViewport(id(front + 100), 'front'),
  idBackViewport: fullIdentityViewport(id(back + 100), 'back'),
  identityAssistedFields: [],
});

const notice = { complete: true, version: 1, body: 'Hinweis' } as RenderedNotice;
const displayRevision = consentDisplayRevision(notice, []);

const submission: OnboardingSubmission = {
  draftRevision: 3,
  master: {
    companyName: ' Muster GmbH ',
    street: 'Musterstraße 1',
    postalCode: '10115',
    city: 'Berlin',
    countryIso: 'de',
  },
  legalEntity: { noRegisterEntry: true },
  owners: [
    {
      localId: 'owner-1',
      fullName: 'Erika Muster',
      birthDate: '1980-01-01',
      birthPlace: 'Berlin',
      nationality: 'deutsch',
      street: 'Musterstraße 1',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
      sharePercent: '1/3',
      isPep: false,
      ...identity(1, 2),
    },
  ],
  representatives: [
    {
      localId: 'rep-1',
      fullName: 'Erika Muster',
      linkedOwnerLocalId: 'owner-1',
      idType: 'PERSONALAUSWEIS',
      idNumber: '',
      idIssuedBy: '',
      idIssueDate: '',
      idExpiryDate: '',
      idFrontDocumentId: null,
      idBackDocumentId: null,
      identityAssistedFields: [],
    },
    { localId: 'rep-2', fullName: ' Max Muster ', linkedOwnerLocalId: null, ...identity(3, 3) },
  ],
  extraDocuments: [{ documentId: id(4), type: 'HANDELSREGISTERAUSZUG' }],
  consent: { signedByName: ' Erika Muster ', selections: emptyConsent(), displayRevision },
};

const counts = (outcome: { ok: true; pages: number } | { ok: false; error: Error }) =>
  new Map([
    [id(101), { versionId: id(101), sha256: Buffer.alloc(32, 7), outcome }],
  ]) as IdentityPdfPageCounts;

describe('P-13 Vorabzählung im Onboarding', () => {
  it('GWG-SELF-ONBOARDING-001 wählt genau die Dateien und Ansichten, die die Einreichung prüft', () => {
    const [owner] = submission.owners;
    const [linked, other] = submission.representatives;
    expect(onboardingIdentityViewSelections(submission)).toEqual([
      { documentId: id(1), views: [owner!.idFrontViewport] },
      { documentId: id(2), views: [owner!.idBackViewport] },
      // Ein PDF mit beiden Seiten zählt einmal; die verknüpfte Rolle hat keinen eigenen Ausweis.
      { documentId: id(3), views: [other!.idFrontViewport, other!.idBackViewport] },
    ]);
    expect(linked!.linkedOwnerLocalId).toBe('owner-1');
  });
});

describe('submitOnboardingTx', () => {
  const queryRaw = vi.fn();
  const tx = { $queryRaw: queryRaw } as unknown as TxClient;
  const context = {
    ip: '192.0.2.1',
    userAgent: 'Testgerät',
    pageCounts: NO_IDENTITY_PDF_PAGE_COUNTS,
  };
  const privacy = { notice, options: [], sourceRevision: 'stand' };

  beforeEach(() => {
    vi.resetAllMocks();
    h.privacy.mockResolvedValue(privacy);
    h.ignoredRevision.mockResolvedValue(null);
    queryRaw.mockResolvedValue([{ outcome: { result: 'SUBMITTED', notificationError: null } }]);
  });

  async function payload(pageCounts: IdentityPdfPageCounts = NO_IDENTITY_PDF_PAGE_COUNTS) {
    await submitOnboardingTx(tx, submission, { ...context, pageCounts });
    const [, json, ip, userAgent] = queryRaw.mock.calls[0]! as [unknown, string, string, string];
    expect([ip, userAgent]).toEqual(['192.0.2.1', 'Testgerät']);
    return JSON.parse(json) as Record<string, unknown>;
  }

  it('gibt der Datenbank genau die Angaben des Formulars, ohne Kanzlei, Mandant und Einladung', async () => {
    h.ignoredRevision.mockResolvedValue(2);
    const sent = await payload();
    expect(sent).toMatchObject({
      draftRevision: 3,
      ignoredDraftRevision: 2,
      master: { name: 'Muster GmbH', countryIso: 'DE' },
      noRegisterEntry: true,
      owners: [
        {
          localId: 'owner-1',
          ownershipPct: null,
          shareNote: 'Anteil: 1/3',
          identity: { number: 'L01X00T47', front: { documentId: id(1) } },
        },
      ],
      representatives: [
        { localId: 'rep-1', linkedOwnerLocalId: 'owner-1', identity: null },
        { localId: 'rep-2', fullName: 'Max Muster', linkedOwnerLocalId: null },
      ],
      consent: {
        noticeVersion: 1,
        signedByName: 'Erika Muster',
        displayRevision,
        sourceRevision: 'stand',
      },
    });
    expect(JSON.stringify(sent)).not.toMatch(/tenant|clientId|inviteId|token/i);
  });

  it('reicht nur gelungene Seitenzählungen samt Prüfsumme weiter', async () => {
    expect((await payload(counts({ ok: true, pages: 2 }))).pageCounts).toEqual({
      [id(101)]: { sha256: '07'.repeat(32), pages: 2 },
    });
    queryRaw.mockClear();
    expect((await payload(counts({ ok: false, error: new Error('x') }))).pageCounts).toEqual({});
  });

  it('reicht ohne offene Einladung, mit unvollständigem oder geändertem Hinweis nichts ein', async () => {
    h.privacy.mockResolvedValueOnce(null);
    await expect(submitOnboardingTx(tx, submission, context)).resolves.toEqual({
      result: 'INVALID',
    });
    h.privacy.mockResolvedValueOnce({ ...privacy, notice: { complete: false } });
    await expect(submitOnboardingTx(tx, submission, context)).rejects.toBeInstanceOf(
      PrivacyConfigIncompleteError,
    );
    h.privacy.mockResolvedValueOnce({ ...privacy, notice: { ...notice, body: 'Neuer Hinweis' } });
    await expect(submitOnboardingTx(tx, submission, context)).rejects.toBeInstanceOf(
      ConsentDisplayChangedError,
    );
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('assertSubmitted', () => {
  const none = NO_IDENTITY_PDF_PAGE_COUNTS;
  const caught = (...args: Parameters<typeof assertSubmitted>) => {
    try {
      assertSubmitted(...args);
    } catch (error) {
      return error;
    }
    return null;
  };

  it('übersetzt jedes Ergebnis der Datenbank in seinen Fehler', () => {
    expect(caught({ result: 'SUBMITTED', notificationError: 'x' }, none)).toBeNull();
    expect(caught({ result: 'SUPERSEDED' }, none)).toBeInstanceOf(InviteSupersededError);
    expect(caught({ result: 'STALE' }, none)).toBeInstanceOf(BoundInviteDraftChangedError);
    expect(caught({ result: 'INVALID' }, none)).toBeInstanceOf(ActionError);
    const conflict = (code: 'DRAFT' | 'CONSENT_DISPLAY' | 'IDENTITY' | 'REFERENCES') =>
      caught({ result: 'CONFLICT', code }, none);
    expect(conflict('DRAFT')).toBeInstanceOf(OnboardingDraftConflictError);
    expect(conflict('CONSENT_DISPLAY')).toBeInstanceOf(ConsentDisplayChangedError);
    expect(conflict('IDENTITY')).toBeInstanceOf(OnboardingIdentitySetConflictError);
    expect(conflict('REFERENCES')).toBeInstanceOf(OnboardingIdentitySetConflictError);
  });

  it.each([
    ['Speicherfehler', new IdentitySourceStorageError(new Error('S3 503 SlowDown'))],
    ['fehlender Lesedienst', new LesedienstFehler('gestoert')],
  ])('F-05: %s gilt nicht als geänderter Entwurf', (_, error) => {
    expect(caught({ result: 'CONFLICT', code: 'PAGE_COUNT' }, counts({ ok: false, error }))).toBe(
      error,
    );
  });

  it('meldet eine unlesbare oder ersetzte Quelle als Konflikt mit Ursache', () => {
    const invalid = new Error('Die gewählte PDF-Seite existiert nicht.');
    const error = caught(
      { result: 'CONFLICT', code: 'PAGE_COUNT' },
      counts({ ok: false, error: invalid }),
    );
    expect(error).toBeInstanceOf(OnboardingIdentitySetConflictError);
    expect((error as Error).cause).toBe(invalid);
    expect(caught({ result: 'CONFLICT', code: 'PAGE_COUNT' }, none)).toBeInstanceOf(
      OnboardingIdentitySetConflictError,
    );
  });
});
