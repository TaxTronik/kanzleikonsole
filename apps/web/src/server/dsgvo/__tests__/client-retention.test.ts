// Fachkatalog: DSGVO-MANDATE-ANONYMIZATION-001
// Fachkatalog: CLIENT-MANDATE-LIFECYCLE-001
// Fachkatalog: POA-SIGNER-RETENTION-001
import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '@taxtronik/db/prisma-client';
import type { TxClient } from '@taxtronik/db';
import {
  clientAnonymizationDeadline,
  isClientAnonymizationDue,
  findDueClientAnonymizations,
  findDuePoaSignerAnonymizations,
  countDueClientAnonymizations,
  dueClientAnonymizationsWhere,
  CLIENT_ANONYMIZATION_YEARS,
  HAND_FILE_RETENTION_YEARS,
} from '../client-retention';
import {
  anonymizeClientSideTablesInTx,
  POA_PERSONAL_DATA_PRESENT_WHERE,
} from '../anonymize-client-data';

describe('clientAnonymizationDeadline — Art. 17 (Jahresende + längste Frist)', () => {
  it('Mandatsende 2026-03-15 → fällig ab 2037-01-01', () => {
    expect(clientAnonymizationDeadline(new Date('2026-03-15T10:00:00Z')).toISOString()).toBe(
      '2037-01-01T00:00:00.000Z',
    );
  });

  it('Jahresanfang zählt zum Vorjahres-Schluss: 2026-01-01 → 2037-01-01', () => {
    // Frist beginnt mit Schluss des Kalenderjahres 2026, nicht ab dem Tag.
    expect(clientAnonymizationDeadline(new Date('2026-01-01T00:00:00Z')).toISOString()).toBe(
      '2037-01-01T00:00:00.000Z',
    );
  });

  it('Silvester 2026-12-31 → noch Kalenderjahr 2026 → 2037-01-01', () => {
    expect(clientAnonymizationDeadline(new Date('2026-12-31T22:59:59.999Z')).toISOString()).toBe(
      '2037-01-01T00:00:00.000Z',
    );
  });

  it('beginnt mit dem neuen deutschen Jahr bei einem Mandatsende um Berliner Mitternacht', () => {
    const mandateEnd = new Date('2026-12-31T23:00:00Z');
    expect(clientAnonymizationDeadline(mandateEnd).toISOString()).toBe('2038-01-01T00:00:00.000Z');
    expect(isClientAnonymizationDue(mandateEnd, new Date('2037-01-01T00:00:00Z'))).toBe(false);
  });

  it('die längste Aufbewahrungsfrist gewinnt (§ 66 StBerG 10 J. > GwG 5 J.)', () => {
    expect(HAND_FILE_RETENTION_YEARS).toBe(10);
    expect(CLIENT_ANONYMIZATION_YEARS).toBe(10);
  });
});

describe('isClientAnonymizationDue', () => {
  const mandateEnd = new Date('2026-06-01T00:00:00Z'); // fällig ab 2037-01-01

  it('false ohne Mandatsende', () => {
    expect(isClientAnonymizationDue(null)).toBe(false);
    expect(isClientAnonymizationDue(undefined)).toBe(false);
  });

  it('false vor dem Stichtag (ein Tag davor)', () => {
    expect(isClientAnonymizationDue(mandateEnd, new Date('2036-12-31T23:59:59Z'))).toBe(false);
  });

  it('true am Stichtag', () => {
    expect(isClientAnonymizationDue(mandateEnd, new Date('2037-01-01T00:00:00Z'))).toBe(true);
  });

  it('true lange nach dem Stichtag', () => {
    expect(isClientAnonymizationDue(mandateEnd, new Date('2045-01-01T00:00:00Z'))).toBe(true);
  });
});

describe('findDueClientAnonymizations — Review-Queue (NATPERS, Fristablauf)', () => {
  const NOW = new Date('2037-06-01T00:00:00Z');

  function fakeTx(clients: unknown[], counts: Record<string, number> = {}) {
    const findMany = vi.fn().mockResolvedValue(clients);
    const zaehler = (model: string) => ({
      groupBy: vi.fn(async (_args: unknown) =>
        counts[model] ? [{ clientId: 'client-1', _count: { _all: counts[model] } }] : [],
      ),
    });
    const tx = {
      client: { findMany },
      clientContact: zaehler('clientContact'),
      document: zaehler('document'),
      gwgCheck: zaehler('gwgCheck'),
    };
    return { tx: tx as unknown as TxClient, findMany, mocks: tx };
  }

  it('filtert auf NATPERS + nicht anonymisiert + Grobfilter, mappt Zähler', async () => {
    const mandateEnd = new Date('2026-06-01T00:00:00Z'); // fällig ab 2037-01-01
    const { tx, findMany, mocks } = fakeTx(
      [{ id: 'client-1', name: 'Max Mustermann', mandateEndedAt: mandateEnd }],
      { clientContact: 2, document: 1, gwgCheck: 1 },
    );

    const out = await findDueClientAnonymizations(tx, NOW);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          kind: 'NATPERS',
          anonymizedAt: null,
          mandateEndedAt: { lt: new Date('2026-12-31T23:00:00Z') },
        },
      }),
    );
    expect(out).toEqual([
      {
        clientId: 'client-1',
        clientName: 'Max Mustermann',
        mandateEndedAt: mandateEnd,
        anonymizationDeadline: new Date('2037-01-01T00:00:00.000Z'),
        contacts: 2,
        openGwgItems: 2,
      },
    ]);
    const clientId = { in: ['client-1'] };
    expect(mocks.document.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientId, classification: 'GWG_EVIDENCE', deletedAt: null },
      }),
    );
    expect(mocks.gwgCheck.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientId, destroyedAt: null } }),
    );
  });

  it('Mandat noch nicht fällig (exakte Jahresende-Rundung) → kein Item', async () => {
    // Grobfilter könnte den Client liefern; die exakte Prüfung verwirft ihn.
    const { tx } = fakeTx([
      {
        id: 'client-2',
        name: 'Erika Musterfrau',
        mandateEndedAt: new Date('2027-02-01T00:00:00Z'), // fällig erst ab 2038-01-01
      },
    ]);

    expect(await findDueClientAnonymizations(tx, NOW)).toEqual([]);
  });
});

describe('countDueClientAnonymizations — Admin-Kachel per COUNT (P-21)', () => {
  it('zählt mit genau dem Filter der Review-Queue', async () => {
    const NOW = new Date('2037-06-01T00:00:00Z');
    const count = vi.fn().mockResolvedValue(3);
    const tx = { client: { count } } as unknown as TxClient;

    expect(await countDueClientAnonymizations(tx, NOW)).toBe(3);
    expect(count).toHaveBeenCalledWith({ where: dueClientAnonymizationsWhere(NOW) });
    expect(dueClientAnonymizationsWhere(NOW)).toEqual({
      kind: 'NATPERS',
      anonymizedAt: null,
      mandateEndedAt: { lt: new Date('2026-12-31T23:00:00Z') },
    });
  });

  it('der Datenbankfilter entspricht exakt isClientAnonymizationDue', () => {
    const nows = ['2036-12-31T23:59:59Z', '2037-01-01T00:00:00Z', '2037-06-01T00:00:00Z'];
    const ends = [
      '2025-12-31T23:59:59Z',
      '2026-01-01T00:00:00Z',
      '2026-06-15T12:00:00Z',
      '2026-12-31T22:59:59.999Z',
      '2026-12-31T23:00:00Z',
      '2026-12-31T23:59:59Z',
      '2027-01-01T00:00:00Z',
    ];
    for (const nowIso of nows)
      for (const endIso of ends) {
        const now = new Date(nowIso);
        const end = new Date(endIso);
        const where = dueClientAnonymizationsWhere(now) as { mandateEndedAt: { lt: Date } };
        expect(end < where.mandateEndedAt.lt, `${endIso} @ ${nowIso}`).toBe(
          isClientAnonymizationDue(end, now),
        );
      }
  });
});

describe('findDuePoaSignerAnonymizations — JURPERS/PERSGES-Signer', () => {
  const NOW = new Date('2037-06-01T00:00:00Z');

  it('listet nur fällige Gesellschaften mit noch vorhandenen PoA-Personendaten', async () => {
    const mandateEndedAt = new Date('2026-06-01T00:00:00Z');
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'legal-1',
        name: 'Muster GmbH',
        kind: 'JURPERS',
        mandateEndedAt,
      },
    ]);
    const groupBy = vi.fn(async () => [{ clientId: 'legal-1', _count: { _all: 3 } }]);
    const tx = { client: { findMany }, powerOfAttorney: { groupBy } } as unknown as TxClient;

    await expect(findDuePoaSignerAnonymizations(tx, NOW)).resolves.toEqual([
      {
        clientId: 'legal-1',
        clientName: 'Muster GmbH',
        clientKind: 'JURPERS',
        mandateEndedAt,
        anonymizationDeadline: new Date('2037-01-01T00:00:00.000Z'),
        poas: 3,
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          kind: { in: ['JURPERS', 'PERSGES'] },
          mandateEndedAt: { lt: new Date('2026-12-31T23:00:00Z') },
          poas: { some: POA_PERSONAL_DATA_PRESENT_WHERE },
        },
      }),
    );
  });
});

describe('anonymizeClientSideTablesInTx — personentragende Nebentabellen (eine Tx)', () => {
  const CLIENT_ID = 'client-1';
  const CONTACT_IDS = ['contact-1', 'contact-2'];

  function fakeTx() {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      powerOfAttorney: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      gwgOnboardingInvite: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      formSubmission: { updateMany: vi.fn().mockResolvedValue({ count: 3 }) },
      appointment: { updateMany: vi.fn().mockResolvedValue({ count: 4 }) },
      appointmentRequest: { deleteMany: vi.fn().mockResolvedValue({ count: 5 }) },
      clientReminder: { updateMany: vi.fn().mockResolvedValue({ count: 6 }) },
      pendingBinder: { updateMany: vi.fn().mockResolvedValue({ count: 7 }) },
      clientHandover: { updateMany: vi.fn().mockResolvedValue({ count: 8 }) },
      riskAnalysis: { updateMany: vi.fn().mockResolvedValue({ count: 9 }) },
      // Zuerst die Markierungen der Kanzlei (mit Begriff), danach alle übrigen.
      riskMarking: {
        updateMany: vi.fn().mockResolvedValueOnce({ count: 4 }).mockResolvedValueOnce({ count: 6 }),
      },
      riskResearchRequest: { updateMany: vi.fn().mockResolvedValue({ count: 11 }) },
      riskResearchResult: { updateMany: vi.fn().mockResolvedValue({ count: 12 }) },
      clientConsent: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
      clientReminderNote: { updateMany: vi.fn().mockResolvedValue({ count: 13 }) },
      workflowInstance: { updateMany: vi.fn().mockResolvedValue({ count: 14 }) },
      workflowItem: { updateMany: vi.fn().mockResolvedValue({ count: 15 }) },
      workflowItemComment: { updateMany: vi.fn().mockResolvedValue({ count: 16 }) },
      workflowEmailRecipient: { deleteMany: vi.fn().mockResolvedValue({ count: 17 }) },
      workflowN8nDispatch: { deleteMany: vi.fn().mockResolvedValue({ count: 18 }) },
      request: { updateMany: vi.fn().mockResolvedValue({ count: 19 }) },
      requestResponse: { updateMany: vi.fn().mockResolvedValue({ count: 20 }) },
      requestInternalComment: { updateMany: vi.fn().mockResolvedValue({ count: 21 }) },
    };
    return { tx: tx as unknown as TxClient, mocks: tx };
  }

  // Zielbild je Klasse. Dass danach in keiner Spalte ein Name stehen bleibt, belegt
  // anonymisierung-db.test.ts gegen PostgreSQL.
  it('nullt/ersetzt alle Klassen und liefert die Zähler fürs Audit-Event', async () => {
    const { tx, mocks } = fakeTx();
    // Alle Bedingungen sind auf diesen Mandanten und auf Zeilen mit Resten begrenzt.
    const scoped = (extra: object = {}) =>
      expect.objectContaining({ clientId: CLIENT_ID, OR: expect.any(Array), ...extra });

    const out = await anonymizeClientSideTablesInTx(tx, {
      clientId: CLIENT_ID,
      contactIds: CONTACT_IDS,
    });

    // Vollmachten: gebundene Personen-/Inhaltskopie und Signaturmetadaten
    // werden nach Ablauf aller Fristen redigiert; Dokumentobjekte durchlaufen
    // vorher ihren eigenen Retentionpfad.
    expect(mocks.powerOfAttorney.updateMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT_ID, AND: [POA_PERSONAL_DATA_PRESENT_WHERE] },
      data: {
        signerContactId: null,
        signerName: 'Anonymisiert',
        signerEmail: 'anonymisiert@taxtronik.local',
        subject: 'Anonymisiert',
        scope: 'Anonymisiert',
        signingTokenHash: null,
        signingTokenExpiresAt: null,
        signingOtpHash: null,
        signingOtpExpiresAt: null,
        signingOtpAttempts: 0,
        signingOtpAttemptsTotal: 0,
        signingContentSnapshot: null,
        signingContentSha256: null,
        signingDocumentVersionId: null,
        signedAt: null,
        signedContentSha256: null,
        signedDocumentVersionId: null,
        signedByIp: null,
        signedByUserAgent: null,
        documentId: null,
        revokedReason: null,
      },
    });
    // GwG-Invites zwecklos nach Fristablauf → löschen.
    expect(mocks.gwgOnboardingInvite.deleteMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT_ID },
    });
    // Formular-Antworten: clientId ODER über Kontakte des Mandanten.
    expect(mocks.formSubmission.updateMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: [{ clientId: CLIENT_ID }, { submittedByContact: { in: CONTACT_IDS } }] },
          {
            OR: [
              { name: { not: 'Anonymisiert' } },
              { answers: { not: { anonymized: true } } },
              { reviewNotes: { not: null } },
            ],
          },
        ],
      },
      data: { name: 'Anonymisiert', answers: { anonymized: true }, reviewNotes: null },
    });
    expect(mocks.appointment.updateMany).toHaveBeenCalledWith({
      where: scoped(),
      data: { title: 'Anonymisiert', notes: null, location: null },
    });
    // Terminanfragen (Portal-Kontakt) → löschen; appointment.from_request_id
    // ist ON DELETE SET NULL, abgeleitete Termine bleiben.
    expect(mocks.appointmentRequest.deleteMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT_ID },
    });
    expect(mocks.clientReminder.updateMany).toHaveBeenCalledWith({
      where: scoped(),
      data: { subject: 'Anonymisiert', notes: null },
    });
    expect(mocks.pendingBinder.updateMany).toHaveBeenCalledWith({
      where: scoped(),
      data: { label: 'Anonymisiert', contents: null },
    });
    expect(mocks.clientHandover.updateMany).toHaveBeenCalledWith({
      where: scoped(),
      data: { label: 'Anonymisiert', contents: null, notifiedContactEmail: null },
    });
    // Sachverhalt: sourceText NOT NULL → '', Rich-Doc-Kopie → DbNull;
    // Markierungen zitieren den Text wörtlich → mit-leeren.
    expect(mocks.riskAnalysis.updateMany).toHaveBeenCalledWith({
      where: scoped(),
      data: { sourceText: '', sourceDoc: Prisma.DbNull, title: null },
    });
    const cleared = { matchedText: '', notiz: null, kontrolle: null, label: null };
    expect(mocks.riskMarking.updateMany.mock.calls).toEqual([
      [
        {
          where: {
            analysis: { clientId: CLIENT_ID },
            herkunft: 'BERATER',
            begriff: { not: 'Anonymisiert' },
          },
          data: { ...cleared, begriff: 'Anonymisiert' },
        },
      ],
      [{ where: { analysis: { clientId: CLIENT_ID }, OR: expect.any(Array) }, data: cleared }],
    ]);
    // Abgeschlossene Anforderungen löscht der Worker; feste Nachweise bleiben.
    expect(mocks.request.updateMany).toHaveBeenCalledWith({
      where: scoped({
        status: { notIn: ['CLOSED', 'CANCELLED'] },
        clientInteraction: { is: null },
        yearEndCampaignEntry: { is: null },
      }),
      data: { title: 'Anonymisiert', description: 'Anonymisiert' },
    });

    expect(out).toEqual({
      poaSignersAnonymized: 2,
      gwgInvitesDeleted: 1,
      formSubmissionAnswersAnonymized: 3,
      formSubmissionRevisionsAnonymized: 0,
      consentsAnonymized: 0,
      appointmentsAnonymized: 4,
      appointmentRequestsDeleted: 5,
      remindersAnonymized: 6,
      reminderNotesAnonymized: 13,
      pendingBindersAnonymized: 7,
      handoversAnonymized: 8,
      riskAnalysesCleared: 9,
      riskMarkingsCleared: 10,
      riskResearchRequestsAnonymized: 11,
      riskResearchResultsAnonymized: 12,
      workflowsAnonymized: 14,
      workflowItemsAnonymized: 15,
      workflowCommentsAnonymized: 16,
      workflowDeliveriesDeleted: 35,
      requestsAnonymized: 19,
      requestResponsesAnonymized: 20,
      requestCommentsAnonymized: 21,
    });
  });

  it('ohne Kontakte: Formular-Filter bleibt korrekt (leeres in-Array trifft nichts)', async () => {
    const { tx, mocks } = fakeTx();

    await anonymizeClientSideTablesInTx(tx, { clientId: CLIENT_ID, contactIds: [] });

    expect(mocks.formSubmission.updateMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { OR: [{ clientId: CLIENT_ID }, { submittedByContact: { in: [] } }] },
          expect.any(Object),
        ],
      },
      data: { name: 'Anonymisiert', answers: { anonymized: true }, reviewNotes: null },
    });
  });
});
