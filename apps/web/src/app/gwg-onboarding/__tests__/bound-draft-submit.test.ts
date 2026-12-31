// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001, GWG-SELF-ONBOARDING-001
// Was die Einreichung speichert, prüft `gwg-gasteinreichung.test.ts` in der Datenbank.
import { createHash } from 'node:crypto';
import { mitLesedienst } from '@taxtronik/lesedienst/testing';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedNotice } from '@/server/privacy/service';
import { consentForNewDeclaration } from '@/server/privacy/consent';
import { checkRateLimit } from '@/server/rate-limit';
import { fullIdentityViewport } from '@/lib/gwg/identity-viewport';
import { guestDb } from './gast-datenbank';

const m = vi.hoisted(() => ({
  privacy: vi.fn(),
  logError: vi.fn(),
  fetchVerifiedObjectBytes: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'user-agent': 'Testgerät' })),
}));
vi.mock('@taxtronik/storage', () => ({
  fetchVerifiedObjectBytes: m.fetchVerifiedObjectBytes,
  StoredObjectError: class StoredObjectError extends Error {},
  MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
}));
vi.mock('@taxtronik/db/tenant-context', () => import('./gast-datenbank'));
vi.mock('@/server/auth/rbac', async () => ({
  // F-03: echtes Fehler-Mapping statt Nachbau (toActionError, Fehlerklassen).
  ...(await import('@/server/actions/to-action-error')),
}));
vi.mock('@/server/gwg-onboarding/service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/gwg-onboarding/service')>()),
  loadGuestPrivacyTx: m.privacy,
}));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ ok: true })),
  checkIpOrGlobalLimit: vi.fn(async () => ({ ok: true })),
  getClientIp: () => '192.0.2.1',
}));
vi.mock('@/server/logger', () => ({ log: { error: m.logError, warn: vi.fn() } }));

import { submitOnboardingAction } from '../actions';
import { hashInviteToken } from '@/server/gwg-onboarding/service';
import { consentDisplayRevision } from '@/server/privacy/consent-display';

const NOTICE = { complete: true, version: 1, body: 'Hinweis' } as RenderedNotice;
const OWNER_ONE = '11111111-1111-4111-8111-111111111111';
const OWNER_TWO = '22222222-2222-4222-8222-222222222222';
const REP_ONE = '33333333-3333-4333-8333-333333333333';
const REP_TWO = '44444444-4444-4444-8444-444444444444';
const DOCUMENT_IDS = [
  '51111111-1111-4111-8111-111111111111',
  '52222222-2222-4222-8222-222222222222',
  '53333333-3333-4333-8333-333333333333',
  '54444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '56666666-6666-4666-8666-666666666666',
  '57777777-7777-4777-8777-777777777777',
] as const;
const versionFor = (documentId: string) => documentId.replace(/^5/, '9');

function owner(
  localId: string,
  name: string,
  front: string,
  back: string,
  idType: 'PERSONALAUSWEIS' | 'REISEPASS' = 'PERSONALAUSWEIS',
) {
  return {
    localId,
    identityAssistedFields: [],
    fullName: name,
    birthDate: '1980-01-01',
    birthPlace: 'Berlin',
    nationality: 'DE',
    street: 'Musterweg 1',
    postalCode: '10115',
    city: 'Berlin',
    countryIso: 'DE',
    sharePercent: '50',
    isPep: false,
    idType,
    idNumber: 'ID-1',
    idIssuedBy: 'Berlin',
    idIssueDate: '2025-01-01',
    idExpiryDate: '2035-01-01',
    idFrontDocumentId: front,
    idBackDocumentId: back,
    idFrontViewport: fullIdentityViewport(versionFor(front), 'front'),
    idBackViewport: fullIdentityViewport(versionFor(back), 'back'),
  };
}

function validSubmission(): Parameters<typeof submitOnboardingAction>[0] {
  return {
    token: 'valid-looking-token',
    draftRevision: 2,
    master: {
      companyName: 'Muster GbR',
      street: 'Musterweg 1',
      postalCode: '10115',
      city: 'Berlin',
      countryIso: 'DE',
    },
    legalEntity: { noRegisterEntry: true },
    owners: [
      {
        ...owner(OWNER_ONE, 'Erika Eins', DOCUMENT_IDS[0], DOCUMENT_IDS[1]),
        identityAssistedFields: ['fullName', 'idNumber', 'fullName'],
      },
      owner(OWNER_TWO, 'Peter Zwei', DOCUMENT_IDS[2], DOCUMENT_IDS[3], 'REISEPASS'),
    ],
    representatives: [
      {
        localId: REP_ONE,
        // Doppelrolle: eigene Angaben gibt es nicht, also auch keine Herkunft.
        identityAssistedFields: ['idNumber'],
        fullName: 'Erika Eins',
        linkedOwnerLocalId: OWNER_ONE,
        idType: 'PERSONALAUSWEIS',
        idNumber: '',
        idIssuedBy: '',
        idIssueDate: '',
        idExpiryDate: '',
        idFrontDocumentId: null,
        idBackDocumentId: null,
      },
      {
        localId: REP_TWO,
        identityAssistedFields: ['idIssuedBy'],
        fullName: 'Rita Vertretung',
        linkedOwnerLocalId: null,
        idType: 'PERSONALAUSWEIS',
        idNumber: 'ID-2',
        idIssuedBy: 'Berlin',
        idIssueDate: '2025-01-01',
        idExpiryDate: '2035-01-01',
        idFrontDocumentId: DOCUMENT_IDS[4],
        idBackDocumentId: DOCUMENT_IDS[5],
        idFrontViewport: fullIdentityViewport(versionFor(DOCUMENT_IDS[4]), 'front'),
        idBackViewport: fullIdentityViewport(versionFor(DOCUMENT_IDS[5]), 'back'),
      },
    ],
    extraDocuments: [{ documentId: DOCUMENT_IDS[6], type: 'GESELLSCHAFTSVERTRAG' }],
    consent: {
      noticeAcknowledged: true,
      signedByName: 'Erika Eins',
      selections: consentForNewDeclaration(),
      displayRevision: consentDisplayRevision(NOTICE, []),
    },
  };
}

/** Zwischenstand, auf dem die Einreichung aufbaut (Revision 2). */
const DRAFT = {
  revision: 2,
  updatedAt: '2026-10-22T08:00:00.000Z',
  payload: {
    version: 1,
    step: 3,
    reached: 4,
    master: { companyName: '', street: '', postalCode: '', city: '', countryIso: 'DE' },
    owners: [],
    representatives: [],
    extraDocuments: [],
    noRegisterEntry: true,
  },
};

const invite = (
  documentIds: readonly string[] = DOCUMENT_IDS,
  pendingDocumentIds: readonly string[] = [],
) => ({
  inviteId: 'invite-1',
  tenantId: 'tenant-1',
  clientId: 'client-1',
  clientKind: 'PERSGES',
  documentIds,
  pendingDocumentIds,
});

const CHANGED =
  'Der GwG-Datenstand wurde zwischenzeitlich geändert. Bitte fordern Sie bei der einladenden Stelle eine neue Einladung an.';

/** Was die Einreichung an die Datenbank gibt. */
const submitted = () => {
  const [call] = guestDb.callsOf('gwg_guest_submit');
  return {
    ...call!,
    payload: JSON.parse(call!.values[0] as string) as Record<string, unknown>,
  };
};

describe('gebundener GwG-DRAFT Submit', () => {
  mitLesedienst();

  beforeEach(() => {
    vi.clearAllMocks();
    m.privacy.mockResolvedValue({ notice: NOTICE, options: [], sourceRevision: 'stand' });
    guestDb.reset();
    guestDb.answer('gwg_guest_invite', invite());
    guestDb.answer('gwg_guest_draft', DRAFT);
    guestDb.answer('gwg_guest_submit', { result: 'SUBMITTED', notificationError: null });
  });

  // D-08: Referenzierbar sind nur finalisierte Uploads der Einladung und Belege ihrer Prüfung.
  it('lehnt ein nicht über die Einladung hochgeladenes Dokument vor der Einreichungstransaktion ab', async () => {
    const [uebrig, letztes] = [DOCUMENT_IDS.slice(0, 6), DOCUMENT_IDS.slice(6)];
    guestDb.answer('gwg_guest_invite', invite(uebrig, letztes));
    expect(await submitOnboardingAction(validSubmission())).toEqual({
      ok: false,
      error: expect.stringMatching(/^Die Virenprüfung Ihrer Dateien läuft noch/),
    });

    guestDb.answer('gwg_guest_invite', invite(uebrig));
    expect(await submitOnboardingAction(validSubmission())).toEqual({
      ok: false,
      error: expect.stringMatching(/^Eine Datei steht nicht zur Verfügung/),
    });
    // Hat ein anderes Gerät die Datei ersetzt, ist das der Grund (GWG-SELF-ONBOARDING-001).
    expect(await submitOnboardingAction({ ...validSubmission(), draftRevision: 1 })).toMatchObject({
      ok: false,
      conflict: true,
    });
    expect(guestDb.callsOf('gwg_guest_submit')).toEqual([]);
  });

  it('reicht Kennungen und Angaben bei Kenntnisnahme ohne freiwillige Einwilligungen ein', async () => {
    const submission = validSubmission();
    expect(await submitOnboardingAction(submission)).toEqual({ ok: true });

    // Einen veralteten Stand meldet erst die Einreichung mit eigenem Text.
    expect(guestDb.callsOf('gwg_guest_invite')[0]!.values).toEqual([false]);
    const { hash, values, payload } = submitted();
    expect(hash).toBe(hashInviteToken(submission.token));
    expect(values.slice(1)).toEqual(['192.0.2.1', 'Testgerät']);
    expect(payload).toMatchObject({
      draftRevision: 2,
      ignoredDraftRevision: null,
      noRegisterEntry: true,
      owners: [
        // GWG-OCR-ASSIST-001: Herkunft aus der Ausweishilfe, nur Feldnamen, ohne Doppelte.
        {
          localId: OWNER_ONE,
          ownershipPct: 50,
          identityAssistedFields: ['fullName', 'idNumber'],
          identity: {
            front: { documentId: DOCUMENT_IDS[0] },
            back: { documentId: DOCUMENT_IDS[1] },
          },
        },
        { localId: OWNER_TWO, identityAssistedFields: [], identity: { type: 'REISEPASS' } },
      ],
      representatives: [
        // Doppelrolle: ein gemeinsamer Ausweis bei der wirtschaftlich berechtigten Person.
        { localId: REP_ONE, linkedOwnerLocalId: OWNER_ONE, identity: null },
        {
          localId: REP_TWO,
          linkedOwnerLocalId: null,
          identityAssistedFields: ['idIssuedBy'],
          identity: { front: { documentId: DOCUMENT_IDS[4] } },
        },
      ],
      extraDocuments: [{ documentId: DOCUMENT_IDS[6], type: 'GESELLSCHAFTSVERTRAG' }],
      pageCounts: {},
      consent: { noticeSnapshot: 'Hinweis', grantedCount: 0, signedByName: 'Erika Eins' },
    });
    const { selections } = payload.consent as { selections: typeof submission.consent.selections };
    expect(selections).toEqual(submission.consent.selections);
    expect(Object.values(selections.communication)).not.toContain(true);
    expect(Object.values(selections.marketing)).not.toContain(true);
    expect(selections.optionSelections).toEqual([]);
  });

  it.each([
    [{ result: 'SUPERSEDED' }, { error: expect.stringContaining('durch einen neueren Link') }],
    [{ result: 'STALE' }, { error: CHANGED }],
    [{ result: 'INVALID' }, { error: expect.stringContaining('bereits abgeschickt') }],
    [
      { result: 'CONFLICT', code: 'DRAFT' },
      { conflict: true, error: expect.any(String) },
    ],
    [{ result: 'CONFLICT', code: 'IDENTITY' }, { error: CHANGED }],
    [{ result: 'CONFLICT', code: 'REFERENCES' }, { error: CHANGED }],
    [
      { result: 'CONFLICT', code: 'CONSENT_DISPLAY' },
      { error: expect.stringContaining('Datenschutzhinweise') },
    ],
  ])('nennt dem Mandanten den Grund einer Abweisung: %o', async (outcome, expected) => {
    guestDb.answer('gwg_guest_submit', outcome);
    expect(await submitOnboardingAction(validSubmission())).toEqual({ ok: false, ...expected });
    // Die Entwertung eines veralteten Links bleibt nur mit dem Commit bestehen.
    expect(guestDb.rolledBack).toEqual([]);
  });

  it('gibt weder Datenbankfehler noch einen gescheiterten Hinweis an die Kanzlei weiter', async () => {
    guestDb.answer('gwg_guest_submit', () => {
      throw new Error('relation client on db-host');
    });
    const failed = await submitOnboardingAction(validSubmission());
    expect(failed.ok).toBe(false);
    expect(failed.error).not.toMatch(/db-host|relation/);

    m.logError.mockClear();
    guestDb.answer('gwg_guest_submit', { result: 'SUBMITTED', notificationError: 'P0001: voll' });
    expect(await submitOnboardingAction(validSubmission())).toEqual({ ok: true });
    expect(m.logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ inviteId: 'invite-1', err: 'P0001: voll' }),
      'GwG onboarding submit notification failed',
    );
  });

  // P-13: Alt-PDF ohne beim Upload gespeicherte Seitenzahl.
  async function legacyPdf(pages: number) {
    const pdf = await PDFDocument.create();
    for (let page = 0; page < pages; page += 1) pdf.addPage();
    const bytes = Buffer.from(await pdf.save());
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const documentId = DOCUMENT_IDS[0];
    guestDb.answer('gwg_guest_identity_source', () => ({
      documentId,
      title: 'Ausweis.pdf',
      mimeType: 'application/pdf',
      versionId: versionFor(documentId),
      bucket: 'test',
      key: documentId,
      storageVersionId: 'storage-version',
      sha256,
      sizeBytes: String(bytes.length),
      pdfPageCount: null,
    }));
    const submission = validSubmission();
    submission.owners[0]!.idFrontViewport = {
      ...fullIdentityViewport(versionFor(documentId), 'front'),
      page: 2,
      height: 0.5,
    };
    return { bytes, sha256, submission, versionId: versionFor(documentId) };
  }

  it.each([1, 2])(
    'P-13: zählt eine Alt-PDF ohne Upload-Seitenzahl vor der Einreichungstransaktion (%i Seite[n])',
    async (pages) => {
      const { bytes, sha256, submission, versionId } = await legacyPdf(pages);
      m.fetchVerifiedObjectBytes.mockImplementationOnce(async () => {
        // Download und Zählung laufen vor der Transaktion, die die Einladung beansprucht.
        expect(guestDb.callsOf('gwg_guest_submit')).toEqual([]);
        return bytes;
      });
      expect(await submitOnboardingAction(submission)).toEqual({ ok: true });
      expect(m.fetchVerifiedObjectBytes).toHaveBeenCalledOnce();
      // Nur zum Zählen: Die Datenbank protokolliert keine Ansicht.
      expect(guestDb.callsOf('gwg_guest_identity_source')[0]!.values).toEqual([
        DOCUMENT_IDS[0],
        false,
      ]);
      expect(submitted().payload.pageCounts).toEqual({ [versionId]: { sha256, pages } });
    },
  );

  it('F-05 reports an unreadable ID source as a temporary storage problem, not as a changed draft', async () => {
    const { submission } = await legacyPdf(2);
    m.fetchVerifiedObjectBytes.mockRejectedValueOnce(
      new Error('connect ECONNREFUSED seaweedfs:8333'),
    );
    guestDb.answer('gwg_guest_submit', { result: 'CONFLICT', code: 'PAGE_COUNT' });

    expect(await submitOnboardingAction(submission)).toEqual({
      ok: false,
      error:
        'Die Ausweisdatei kann gerade nicht geladen werden. Bitte versuchen Sie es in einigen Minuten erneut.',
    });
    expect(submitted().payload.pageCounts).toEqual({});
    expect(m.logError).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'submit', cause: 'connect ECONNREFUSED seaweedfs:8333' }),
      'gwg-onboarding: Ausweisdatei im Dokumentenspeicher nicht lesbar',
    );
  });

  it.each([undefined, false])(
    'weist fehlende Kenntnisnahme (%s) trotz aller freiwilligen Einwilligungen vor Nebenwirkungen ab',
    async (noticeAcknowledged) => {
      const submission = validSubmission();
      const consent: Omit<typeof submission.consent, 'noticeAcknowledged'> & {
        noticeAcknowledged?: boolean;
      } = {
        ...submission.consent,
        selections: {
          ...submission.consent.selections,
          communication: {
            portal: true,
            emailTls: true,
            emailE2e: true,
            phone: true,
            video: true,
            sms: true,
            fax: true,
            details: '',
          },
          marketing: {
            emailNewsletter: true,
            postal: true,
            phone: true,
            sms: true,
            details: '',
          },
        },
      };
      if (noticeAcknowledged === undefined) delete consent.noticeAcknowledged;
      else consent.noticeAcknowledged = noticeAcknowledged;

      const result = await submitOnboardingAction({
        ...submission,
        consent,
      } as Parameters<typeof submitOnboardingAction>[0]);

      expect(result).toEqual({
        ok: false,
        error: 'Datenschutzhinweise: Bitte bestätigen.',
      });
      expect(checkRateLimit).not.toHaveBeenCalled();
      expect(guestDb.calls).toEqual([]);
    },
  );

  // Fachkatalog: GWG-SELF-ONBOARDING-001
  it('nennt bei zu langen Angaben Person, Feld und Höchstlänge', async () => {
    const submission = validSubmission();
    submission.owners[1]!.sharePercent = 'x'.repeat(51);
    submission.master.companyName = 'x'.repeat(256);
    expect(await submitOnboardingAction(submission)).toEqual({
      ok: false,
      error: 'Firma / Name: Höchstens 255 Zeichen. Person 2, Anteil: Höchstens 50 Zeichen.',
    });
    expect(guestDb.calls).toEqual([]);
  });

  // Vollprüfung 2026-12-21 (N19, N37): dieselben Stammdatenregeln wie in der Kanzlei.
  it('nimmt weder einen leeren Namen noch eine deutsche PLZ mit falscher Stellenzahl an', async () => {
    const submission = validSubmission();
    submission.master = { ...submission.master, companyName: '  ', postalCode: '123' };
    const result = await submitOnboardingAction(submission);
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Firma \/ Name: .* PLZ: .*5 Ziffern\.$/),
    });
    expect(guestDb.calls).toEqual([]);
  });
});
