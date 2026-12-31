// Fachkatalog: REQ-LIFECYCLE-001
import { describe, expect, it } from 'vitest';
import { fileRejected } from '../rejected-answer';

const FRUEH = new Date('2026-12-28T09:00:00Z');
const SPAET = new Date('2026-12-28T10:00:00Z');
const ID = '3b0f8f0e-6d0b-4a53-9c1c-2f7a5f3f1a10';

const datei = (scanStatus: string) => ({ versions: [{ scanStatus, scanCompletedAt: SPAET }] });
const nachricht = (createdAt: Date, scanStatus?: string) => ({
  createdAt,
  document: scanStatus ? datei(scanStatus) : null,
});
const formular = (submittedAt: Date | null, scanStatus: string, genannt = true) => ({
  submittedAt,
  answers: { beleg: genannt ? { documentId: ID, fileName: 'beleg.pdf' } : null, name: 'Muster' },
  uploadDocuments: [{ id: ID, ...datei(scanStatus) }],
});

describe('fileRejected', () => {
  it.each([
    ['abgewiesene Datei der letzten Nachricht', nachricht(FRUEH, 'INFECTED'), null, true],
    ['abgewiesene Datei des Formulars', undefined, formular(FRUEH, 'SCAN_ERROR'), true],
    ['Rückfrage vor der Abgabe', nachricht(FRUEH, 'CLEAN'), formular(SPAET, 'INFECTED'), true],
    [
      'abgewiesene Ergänzung vor der Abgabe',
      nachricht(FRUEH, 'INFECTED'),
      formular(SPAET, 'CLEAN'),
      true,
    ],
    ['Nachricht nach der Abgabe', nachricht(SPAET), formular(FRUEH, 'INFECTED'), false],
    ['Prüfung läuft', nachricht(FRUEH, 'PENDING'), formular(SPAET, 'PENDING'), false],
    ['nicht abgegebenes Formular', nachricht(FRUEH), formular(null, 'INFECTED'), false],
    ['aus dem Entwurf gelöstes Dokument', undefined, formular(FRUEH, 'INFECTED', false), false],
    ['Antwort ohne Datei', nachricht(FRUEH), null, false],
    [
      'Antworten in fremder Form',
      undefined,
      { ...formular(FRUEH, 'INFECTED'), answers: null },
      false,
    ],
  ])('%s', (_fall, message, form, erwartet) => {
    expect(fileRejected(message, form)).toBe(erwartet);
  });
});
