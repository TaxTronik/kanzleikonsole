// Fachkatalog: DOC-UPLOAD-JOURNAL-001, RISK-AI-SUGGESTION-001
// Welle 15: Die Freigabe für Leser mit Begründung (Textübernahme der Subsumtion)
// ist exakt die Auslieferungsfreigabe von Download und Vorschau; unterschieden
// wird nur, ob die Prüfung noch läuft oder die Fassung abgewiesen wurde.
import { describe, expect, it } from 'vitest';
import {
  documentVersionReadiness,
  isDocumentVersionReady,
  portalAbruf,
} from '../delivery-readiness';

const DONE = new Date('2026-10-01T08:00:00.000Z');

describe('documentVersionReadiness', () => {
  it.each([
    [{ scanStatus: 'CLEAN', scanCompletedAt: DONE }, 'ready'],
    [{ scanStatus: 'CLEAN', scanCompletedAt: null }, 'scan_pending'],
    [{ scanStatus: 'PENDING', scanCompletedAt: null }, 'scan_pending'],
    [{ scanStatus: 'INFECTED', scanCompletedAt: DONE }, 'scan_rejected'],
    [{ scanStatus: 'ERROR', scanCompletedAt: null }, 'scan_rejected'],
    [{ scanStatus: 'BLOCKED', scanCompletedAt: DONE }, 'scan_rejected'],
  ] as const)('%o → %s', (version, expected) => {
    expect(documentVersionReadiness(version)).toBe(expected);
    // „ready“ genau dann, wenn Download und Vorschau ausliefern würden.
    expect(documentVersionReadiness(version) === 'ready').toBe(isDocumentVersionReady(version));
  });
});

// Fachkatalog: DOC-PORTAL-SHARING-001
describe('portalAbruf', () => {
  const freigegeben = {
    id: 'd1',
    title: 'Bescheid.pdf',
    clientId: 'mandant',
    deletedAt: null as Date | null,
    sharedWithClientAt: DONE as Date | null,
    requiresPayrollAccess: false,
    versions: [{ scanStatus: 'CLEAN', scanCompletedAt: DONE as Date | null }],
  };
  it.each([
    ['freigegeben und geprüft', {}, 'abrufbar'],
    ['nicht freigegeben', { sharedWithClientAt: null }, 'nicht_freigegeben'],
    ['gelöscht', { deletedAt: DONE }, 'gesperrt'],
    ['fremder Mandant', { clientId: 'anderer' }, 'gesperrt'],
    ['Lohnunterlage', { requiresPayrollAccess: true }, 'gesperrt'],
    ['ohne Fassung', { versions: [] }, 'gesperrt'],
    ['Prüfung offen', { versions: [{ scanStatus: 'PENDING', scanCompletedAt: null }] }, 'gesperrt'],
  ] as const)('%s → %s', (_name, werte, erwartet) => {
    expect(portalAbruf({ ...freigegeben, ...werte } as typeof freigegeben, 'mandant')).toBe(
      erwartet,
    );
  });
});
