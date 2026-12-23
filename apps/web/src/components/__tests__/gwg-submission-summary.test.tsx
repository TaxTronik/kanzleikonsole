// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GwgSubmissionSummary } from '../gwg-submission-summary';

const beteiligung = (ownershipPct: string | null) =>
  renderToStaticMarkup(
    <GwgSubmissionSummary
      data={{
        client: {
          name: 'Max Beispiel GmbH',
          street: null,
          postalCode: null,
          city: null,
          countryIso: null,
        },
        invite: null,
        owners: [
          {
            id: 'person-1',
            fullName: 'Anna Muster',
            birthDate: null,
            birthPlace: null,
            nationality: null,
            residence: null,
            ownershipPct,
            isPep: false,
            notes: null,
          },
        ],
        idDocuments: [],
        uploadedDocuments: [],
      }}
    />,
  );

const ausweis = (expiryDate: string | null) =>
  renderToStaticMarkup(
    <GwgSubmissionSummary
      data={{
        client: {
          name: 'Anna Muster',
          street: null,
          postalCode: null,
          city: null,
          countryIso: null,
        },
        invite: null,
        owners: [],
        idDocuments: [
          {
            id: 'ausweis-1',
            type: 'PERSONALAUSWEIS',
            ownerName: 'Anna Muster',
            number: null,
            issuedBy: null,
            issueDate: null,
            expiryDate,
            notes: null,
            document: null,
          },
        ],
        uploadedDocuments: [],
      }}
    />,
  );

afterEach(() => {
  vi.useRealTimers();
});

describe('Anteil in der GwG-Einreichung', () => {
  it.each([
    ['33.33', '33,33 %'],
    ['25.1', '25,1 %'],
    ['0', '0 %'],
  ])('zeigt %s mit Dezimalkomma', (gespeichert, text) => {
    expect(beteiligung(gespeichert)).toContain(`>${text}<`);
  });
});

describe('Ausweis in der GwG-Einreichung', () => {
  // Um 23:30 Uhr UTC am 20.12. ist in Berlin bereits der 21.12.
  it.each([
    ['2026-12-20', '2026-12-20T23:30:00.000Z', true],
    ['2026-12-21', '2026-12-20T23:30:00.000Z', false],
    ['2026-12-21', '2026-12-21T12:00:00.000Z', false],
    ['2026-12-21', '2026-12-21T23:30:00.000Z', true],
    [null, '2026-12-21T12:00:00.000Z', false],
  ])('gültig bis %s, Uhrzeit %s: abgelaufen %s', (tag, jetzt, abgelaufen) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(jetzt) });
    expect(ausweis(tag && `${tag}T00:00:00.000Z`).includes('abgelaufen')).toBe(abgelaufen);
  });
});
