// Fachkatalog: TAX-CONTROL-STATUS-001
// Die Zeitleiste nennt Bescheid- und Terminarten wie alle übrigen Seiten.
import { TaxNoticeKind, TaxScheduleKind } from '@prisma/client';
import { SCHEDULE_LABELS } from '@taxtronik/tax';
import { describe, expect, it } from 'vitest';
import { NOTICE_KIND_LABELS } from '@/lib/domain-labels';
import { projectTimelineEvents } from '../events';
import type { TimelineRecords } from '../records';

const WANN = new Date('2026-12-22T09:00:00.000Z');
const LEER = {
  docs: [],
  requests: [],
  responses: [],
  phoneNotes: [],
  invoices: [],
  gwgChecks: [],
  poas: [],
  taxNotices: [],
  taxDeadlines: [],
  workflowItems: [],
  riskAnalyses: [],
} as TimelineRecords;

const titel = (records: Partial<TimelineRecords>) =>
  projectTimelineEvents({ ...LEER, ...records }, 'client-1', {
    title: () => true,
    link: () => true,
  }).map((e) => e.title);

describe('Bezeichnungen der Zeitleiste', () => {
  it.each(Object.values(TaxNoticeKind))('Bescheid %s', (kind) => {
    const bescheid = {
      id: 'n1',
      kind,
      period: '2025',
      assessedAmount: null,
      expectedAmount: null,
      createdAt: WANN,
    } as TimelineRecords['taxNotices'][number];
    expect(NOTICE_KIND_LABELS[kind]).toBeTruthy();
    expect(titel({ taxNotices: [bescheid] })).toEqual([
      `Bescheid erfasst: ${NOTICE_KIND_LABELS[kind]} 2025`,
    ]);
  });

  it.each(Object.values(TaxScheduleKind))('Steuertermin %s', (kind) => {
    const termin = {
      id: 'd1',
      kind,
      period: '2025-01',
      completedAt: WANN,
    } as TimelineRecords['taxDeadlines'][number];
    expect(titel({ taxDeadlines: [termin] })).toEqual([
      `Steuertermin erledigt: ${SCHEDULE_LABELS[kind]} 2025-01`,
    ]);
  });
});
