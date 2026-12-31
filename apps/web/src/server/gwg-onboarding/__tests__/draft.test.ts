// Fachkatalog: GWG-SELF-ONBOARDING-001
// Zwischenstand je Einladung: nur Verweise auf eigene Uploads, kaputte Inhalte
// zählen nicht, und zwei Geräte überschreiben sich nie still (Revision).
import { describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import {
  OnboardingDraftPayloadSchema,
  draftDocumentIds,
  invalidOnboardingDraftRevisionTx,
  loadOnboardingDraftTx,
  onboardingDraftRevisionTx,
  sanitizeDraftDocuments,
  saveOnboardingDraftTx,
  type OnboardingDraftPayload,
} from '../draft';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function payload(): OnboardingDraftPayload {
  return {
    version: 1,
    step: 1,
    reached: 1,
    master: {
      companyName: 'Muster GmbH',
      street: 'Hauptstr. 1',
      postalCode: '36304',
      city: 'Alsfeld',
      countryIso: 'DE',
    },
    owners: [
      {
        id: 'owner-1',
        fullName: 'Erika Beispiel',
        birthDate: '',
        birthPlace: '',
        nationality: 'DE',
        street: '',
        postalCode: '',
        city: '',
        countryIso: 'DE',
        sharePercent: '',
        isPep: null,
        idType: 'PERSONALAUSWEIS',
        idNumber: '',
        idIssuedBy: '',
        idIssueDate: '',
        idExpiryDate: '',
        idFront: { documentId: uuid(1), fileName: 'vorne.jpg' },
        idBack: { documentId: uuid(9), fileName: 'fremd.jpg' },
      },
    ],
    representatives: [
      {
        id: 'representative-1',
        fullName: '',
        linkedOwnerId: 'owner-1',
        idType: 'PERSONALAUSWEIS',
        idNumber: '',
        idIssuedBy: '',
        idIssueDate: '',
        idExpiryDate: '',
        idFront: null,
        idBack: null,
      },
    ],
    extraDocuments: [
      { documentId: uuid(2), fileName: 'hr.pdf', type: 'HANDELSREGISTERAUSZUG' },
      { documentId: uuid(8), fileName: 'fremd.pdf', type: 'SONSTIGES' },
    ],
    noRegisterEntry: false,
  };
}

const STAND = '2026-10-22T08:00:00.000Z';
type Row = { revision: number; payload: unknown };

/** `stored`: gespeicherter Stand; `saves`: Antworten der Speicherfunktion der Reihe nach. */
function fakeTx(stored: Row | null = null, saves: Array<(Row & { saved: boolean }) | null> = []) {
  const saved: Array<{ expectedRevision: number; payload: unknown }> = [];
  const withTime = <T>(row: T | null) => (row ? { ...row, updatedAt: STAND } : null);
  const queryRaw = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    if (sql.join('').includes('app.gwg_guest_draft()')) return [{ draft: withTime(stored) }];
    saved.push({
      expectedRevision: values[0] as number,
      payload: JSON.parse(values[1] as string) as unknown,
    });
    return [{ result: withTime(saves.shift() ?? null) }];
  });
  return { tx: { $queryRaw: queryRaw } as unknown as TxClient, saved };
}

describe('Zwischenstand – Inhalt', () => {
  it('behält nur Dateiverweise dieser Einladung', () => {
    const cleaned = sanitizeDraftDocuments(payload(), new Set([uuid(1), uuid(2)]));
    expect(cleaned.owners[0]!.idFront).toEqual({ documentId: uuid(1), fileName: 'vorne.jpg' });
    expect(cleaned.owners[0]!.idBack).toBeNull();
    expect(cleaned.extraDocuments.map((document) => document.documentId)).toEqual([uuid(2)]);
  });

  it('nimmt die Belege des gebundenen Prüfentwurfs als erlaubte Verweise', () => {
    expect(
      draftDocumentIds({
        owners: [{ idFront: { documentId: uuid(1) }, idBack: null }],
        representatives: [{ idFront: null, idBack: { documentId: uuid(3) } }],
        extraDocuments: [{ documentId: uuid(2) }],
      }),
    ).toEqual([uuid(1), uuid(3), uuid(2)]);
    expect(draftDocumentIds(null)).toEqual([]);
  });

  it('lehnt fremde Formate, zu lange Werte und unbekannte Schritte ab', () => {
    expect(OnboardingDraftPayloadSchema.safeParse(payload()).success).toBe(true);
    expect(OnboardingDraftPayloadSchema.safeParse({ ...payload(), version: 2 }).success).toBe(
      false,
    );
    expect(OnboardingDraftPayloadSchema.safeParse({ ...payload(), step: 5 }).success).toBe(false);
    const tooLong = payload();
    tooLong.owners[0]!.fullName = 'x'.repeat(201);
    expect(OnboardingDraftPayloadSchema.safeParse(tooLong).success).toBe(false);
  });
});

describe('Zwischenstand – Laden', () => {
  it('liefert Revision, Zeitpunkt und bereinigten Inhalt', async () => {
    const { tx } = fakeTx({ revision: 4, payload: payload() });
    const loaded = await loadOnboardingDraftTx(tx, new Set([uuid(1)]));
    expect(loaded).toMatchObject({ revision: 4, updatedAt: STAND });
    expect(loaded!.payload.owners[0]!.idBack).toBeNull();
    expect(loaded!.payload.extraDocuments).toEqual([]);
  });

  it('zählt einen ungültigen gespeicherten Stand als keinen und nennt seine Revision', async () => {
    const { tx } = fakeTx({ revision: 4, payload: { version: 99 } });
    expect(await loadOnboardingDraftTx(tx, new Set())).toBeNull();
    expect(await onboardingDraftRevisionTx(tx)).toBe(0);
    expect(await invalidOnboardingDraftRevisionTx(tx)).toBe(4);
  });

  it('nennt die Revision eines gültigen Stands nur als Grundlage', async () => {
    const { tx } = fakeTx({ revision: 4, payload: payload() });
    expect(await onboardingDraftRevisionTx(tx)).toBe(4);
    expect(await invalidOnboardingDraftRevisionTx(tx)).toBeNull();
    expect(await onboardingDraftRevisionTx(fakeTx().tx)).toBe(0);
    expect(await invalidOnboardingDraftRevisionTx(fakeTx().tx)).toBeNull();
  });
});

// Die Sperre auf die Revision prüft `gwg-gastzugang.test.ts` in der Datenbank.
describe('Zwischenstand – Speichern mit Revision', () => {
  const other = { ...payload(), step: 0 };

  it('meldet den gespeicherten Stand', async () => {
    const { tx, saved } = fakeTx(null, [{ saved: true, revision: 1, payload: null }]);
    expect(await saveOnboardingDraftTx(tx, { expectedRevision: 0, payload: payload() })).toEqual({
      ok: true,
      revision: 1,
      updatedAt: STAND,
    });
    expect(saved).toEqual([{ expectedRevision: 0, payload: payload() }]);
  });

  it('meldet eine nicht mehr offene Einladung', async () => {
    const { tx } = fakeTx();
    expect(await saveOnboardingDraftTx(tx, { expectedRevision: 0, payload: payload() })).toBeNull();
  });

  it.each([0, 3])(
    'meldet einen Konflikt, wenn ein anderes Gerät gespeichert hat (Ausgangsrevision %i)',
    async (expectedRevision) => {
      const { tx, saved } = fakeTx(null, [{ saved: false, revision: 5, payload: other }]);
      expect(await saveOnboardingDraftTx(tx, { expectedRevision, payload: payload() })).toEqual({
        ok: false,
        conflict: true,
        revision: 5,
      });
      expect(saved).toHaveLength(1);
    },
  );

  // Prüfung 2026-12-25: Die Wiederholung nach einer verlorenen Antwort galt als fremde Änderung.
  it.each([0, 3])(
    'bestätigt denselben Inhalt nach verlorener Antwort (Ausgangsrevision %i)',
    async (expectedRevision) => {
      const revision = expectedRevision + 1;
      const { tx } = fakeTx(null, [{ saved: false, revision, payload: payload() }]);
      expect(await saveOnboardingDraftTx(tx, { expectedRevision, payload: payload() })).toEqual({
        ok: true,
        revision,
        updatedAt: STAND,
      });
    },
  );

  it('ersetzt einen ungültigen Stand, den das Laden als nicht vorhanden meldet', async () => {
    const invalid = { saved: false, revision: 4, payload: { version: 99 } };
    const first = fakeTx(null, [invalid, { saved: true, revision: 5, payload: null }]);
    expect(
      await saveOnboardingDraftTx(first.tx, { expectedRevision: 0, payload: payload() }),
    ).toMatchObject({ ok: true, revision: 5 });
    expect(first.saved.map((entry) => entry.expectedRevision)).toEqual([0, 4]);

    // Wer schon auf einer Revision aufbaut, hat einen gültigen Stand geladen.
    const later = fakeTx(null, [invalid]);
    expect(
      await saveOnboardingDraftTx(later.tx, { expectedRevision: 3, payload: payload() }),
    ).toEqual({ ok: false, conflict: true, revision: 4 });
  });
});
