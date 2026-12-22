// Fachkatalog: WORKFLOW-LIFECYCLE-001, MAIL-OUTBOX-001
// Ausführungsstand je Schrittart: Quelle für Haken, Hinweise und Server-Grenze.
import { describe, expect, it } from 'vitest';
import {
  stepCompletable,
  workflowStepState,
  type WorkflowStepState,
  type WorkflowStepStateInput,
} from '../workflow-step-state';

const JETZT = new Date('2026-12-21T12:00:00.000Z');
const vor = (minuten: number) => new Date(JETZT.getTime() - minuten * 60_000);
const versendet = { claimedAt: vor(60), sentAt: vor(60) };
const unklar = { claimedAt: vor(60), sentAt: null };
const abgelehnt = { claimedAt: null, sentAt: null };

const faelle: Array<[string, string, Partial<WorkflowStepStateInput>, WorkflowStepState]> = [
  ['Aufgabe', 'TASK', {}, 'NOT_EXECUTED'],
  ['Upload ohne Dokument', 'DOCUMENT_UPLOAD', { startedAt: vor(1) }, 'NOT_EXECUTED'],
  ['Upload mit Dokument', 'DOCUMENT_UPLOAD', { documents: [{}] }, 'EXECUTED'],
  ['Anforderung offen', 'CLIENT_REQUEST', {}, 'NOT_EXECUTED'],
  ['Anforderung erzeugt', 'CLIENT_REQUEST', { startedAt: vor(1) }, 'EXECUTED'],
  ['Formular erzeugt', 'CLIENT_FORM', { startedAt: vor(1) }, 'EXECUTED'],
  ['Mail offen', 'CLIENT_EMAIL', {}, 'NOT_EXECUTED'],
  ['Mail läuft', 'CLIENT_EMAIL', { startedAt: vor(29), emailRecipients: [unklar] }, 'RUNNING'],
  [
    'Mail nach Absturz',
    'CLIENT_EMAIL',
    { startedAt: vor(31), emailRecipients: [unklar] },
    'UNCERTAIN',
  ],
  ['Mail abgelehnt', 'CLIENT_EMAIL', { emailRecipients: [versendet, abgelehnt] }, 'NOT_EXECUTED'],
  ['Mail teils unklar', 'CLIENT_EMAIL', { emailRecipients: [abgelehnt, unklar] }, 'UNCERTAIN'],
  [
    'Mail versendet',
    'CLIENT_EMAIL',
    { startedAt: vor(1), emailRecipients: [versendet] },
    'EXECUTED',
  ],
  ['Altbestand Mail', 'CLIENT_EMAIL', { startedAt: vor(600) }, 'EXECUTED'],
  ['n8n offen', 'N8N_TRIGGER', {}, 'NOT_EXECUTED'],
  [
    'n8n beim Worker',
    'N8N_TRIGGER',
    { startedAt: vor(40), n8nDispatch: { claimedAt: vor(4), enqueuedAt: null } },
    'RUNNING',
  ],
  [
    'n8n verwaist',
    'N8N_TRIGGER',
    { startedAt: vor(40), n8nDispatch: { claimedAt: vor(6), enqueuedAt: null } },
    'NOT_EXECUTED',
  ],
  [
    'n8n übergeben',
    'N8N_TRIGGER',
    { startedAt: vor(1), n8nDispatch: { claimedAt: null, enqueuedAt: vor(1) } },
    'EXECUTED',
  ],
  ['Altbestand n8n', 'N8N_TRIGGER', { startedAt: vor(600) }, 'EXECUTED'],
];

describe('workflowStepState', () => {
  it.each(faelle)('%s', (_name, kind, daten, erwartet) => {
    const stand = workflowStepState(
      { kind, startedAt: null, documents: [], emailRecipients: [], n8nDispatch: null, ...daten },
      JETZT,
    );
    expect(stand).toBe(erwartet);
    expect(stepCompletable(kind, stand)).toBe(kind === 'TASK' || erwartet === 'EXECUTED');
  });
});
