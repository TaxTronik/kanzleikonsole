// Fachkatalog: ELSTER-PRIVACY-NOTICE-001
//
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung
// (eric-integration.md, Abschnitt 2), ohne Datenbank: Lesen der Hinweisdatei,
// Bindung an den SHA-256, Sperre vor jedem Vorgang, Audit nur bei neuer
// Bestätigung. Die SQL-Seite prüft packages/db
// elster-privacy-acknowledgement.test.ts, den Ablauf gegen PostgreSQL
// privacy-notice-db.test.ts.
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ find: vi.fn(), insert: vi.fn(), audit: vi.fn() }));
vi.mock('@taxtronik/db/elster-privacy', () => ({
  findElsterPrivacyAcknowledgement: m.find,
  insertElsterPrivacyAcknowledgement: m.insert,
}));
vi.mock('@/server/actions/audit', () => ({ audit: m.audit }));

import { ActionError } from '@/server/actions/action-error';
import { ACTION_LABELS, RESOURCE_TYPE_LABELS } from '@/server/audit/labels';
import {
  acknowledgeElsterPrivacyNoticeTx,
  ELSTER_PRIVACY_AUDIT_ACTION,
  ELSTER_PRIVACY_RESOURCE_TYPE,
  elsterPrivacyStatusTx,
  loadElsterPrivacyNotice,
  noticeSha256,
  normalizeNoticeText,
  requireElsterPrivacyAcknowledgementTx,
  type ElsterPrivacyNoticeState,
} from '../privacy-notice';

const tx = {} as never;
const ctx = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actorId: '22222222-2222-4222-8222-222222222222',
  actorType: 'STAFF' as const,
};
const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const ready = (text: string): ElsterPrivacyNoticeState => ({
  kind: 'READY',
  notice: { text, sha256: noticeSha256(text) },
});

beforeEach(() => vi.clearAllMocks());

describe('Hinweisdatei (ELSTER_PRIVACY_NOTICE_FILE)', () => {
  it('ohne Pfad ist ELSTER gesperrt', () => {
    const state = loadElsterPrivacyNotice(env({}));
    expect(state.kind).toBe('MISSING');
  });

  it('eine nicht lesbare, leere oder zu große Datei sperrt ELSTER ebenfalls', () => {
    const file = env({ ELSTER_PRIVACY_NOTICE_FILE: '/etc/hinweis.txt' });
    expect(
      loadElsterPrivacyNotice(file, () => {
        throw new Error('ENOENT');
      }).kind,
    ).toBe('UNREADABLE');
    expect(loadElsterPrivacyNotice(file, () => Buffer.from('  \r\n ')).kind).toBe('UNREADABLE');
    expect(loadElsterPrivacyNotice(file, () => Buffer.alloc(70 * 1024, 'a')).kind).toBe(
      'UNREADABLE',
    );
  });

  it('bindet die Fassung an den SHA-256 des Textes, unabhängig von BOM und Zeilenenden', () => {
    const file = env({ ELSTER_PRIVACY_NOTICE_FILE: '/etc/hinweis.txt' });
    const lf = loadElsterPrivacyNotice(file, () => Buffer.from('Zeile 1\nZeile 2\n'));
    const crlf = loadElsterPrivacyNotice(file, () => Buffer.from('\uFEFFZeile 1\r\nZeile 2\r\n'));
    expect(lf).toEqual({
      kind: 'READY',
      notice: { text: 'Zeile 1\nZeile 2', sha256: sha('Zeile 1\nZeile 2') },
    });
    expect(crlf).toEqual(lf);
    expect(normalizeNoticeText('A\rB')).toBe('A\nB');
    const other = loadElsterPrivacyNotice(file, () => Buffer.from('Zeile 1\nZeile 3'));
    expect(other.kind === 'READY' && other.notice.sha256).not.toBe(
      lf.kind === 'READY' && lf.notice.sha256,
    );
  });
});

describe('Sperre vor jedem ELSTER-Vorgang', () => {
  it('lehnt ohne Hinweis und ohne eigene Kenntnisnahme ab', async () => {
    await expect(
      requireElsterPrivacyAcknowledgementTx(tx, ctx, { kind: 'MISSING', message: 'fehlt' }),
    ).rejects.toThrow(new ActionError('fehlt'));
    expect(m.find).not.toHaveBeenCalled();
    m.find.mockResolvedValue(null);
    await expect(
      requireElsterPrivacyAcknowledgementTx(tx, ctx, ready('Text')),
    ).rejects.toBeInstanceOf(ActionError);
    expect(m.find).toHaveBeenCalledWith(tx, {
      tenantId: ctx.tenantId,
      staffUserId: ctx.actorId,
      noticeSha256: noticeSha256('Text'),
    });
  });

  it('lässt mit Kenntnisnahme der aktuellen Fassung zu', async () => {
    m.find.mockResolvedValue({ id: 'ack', acknowledgedAt: new Date() });
    await expect(
      requireElsterPrivacyAcknowledgementTx(tx, ctx, ready('Text')),
    ).resolves.toBeUndefined();
  });

  it('verlangt eine angemeldete Person', async () => {
    await expect(
      requireElsterPrivacyAcknowledgementTx(tx, { ...ctx, actorId: null }, ready('Text')),
    ).rejects.toThrow(/nur angemeldeten Personen/);
  });

  it('zeigt den Stand für die Seite', async () => {
    m.find.mockResolvedValue({ id: 'ack', acknowledgedAt: new Date('2026-12-16T10:00:00.000Z') });
    await expect(elsterPrivacyStatusTx(tx, ctx, ready('Text'))).resolves.toEqual({
      notice: { text: 'Text', sha256: noticeSha256('Text') },
      problem: null,
      acknowledgedAt: '2026-12-16T10:00:00.000Z',
    });
    await expect(
      elsterPrivacyStatusTx(tx, ctx, { kind: 'MISSING', message: 'fehlt' }),
    ).resolves.toEqual({ notice: null, problem: 'fehlt', acknowledgedAt: null });
  });
});

describe('Bestätigung der Kenntnisnahme', () => {
  it('bestätigt nur die angezeigte Fassung', async () => {
    await expect(
      acknowledgeElsterPrivacyNoticeTx(tx, ctx, { noticeSha256: sha('alt') }, ready('neu')),
    ).rejects.toThrow(/inzwischen geändert/);
    expect(m.insert).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('schreibt das Audit-Ereignis nur bei einer neuen Bestätigung', async () => {
    const at = new Date('2026-12-16T10:00:00.000Z');
    m.insert.mockResolvedValueOnce({ id: 'ack-1', acknowledgedAt: at, created: true });
    const state = ready('Text');
    const sha256 = noticeSha256('Text');
    await expect(
      acknowledgeElsterPrivacyNoticeTx(tx, ctx, { noticeSha256: sha256 }, state),
    ).resolves.toEqual({ acknowledgedAt: at.toISOString(), created: true });
    expect(m.audit).toHaveBeenCalledWith(tx, ctx, {
      action: ELSTER_PRIVACY_AUDIT_ACTION,
      resourceType: ELSTER_PRIVACY_RESOURCE_TYPE,
      resourceId: 'ack-1',
      after: { noticeSha256: sha256, acknowledgedAt: at.toISOString() },
    });
    m.insert.mockResolvedValueOnce({ id: 'ack-1', acknowledgedAt: at, created: false });
    await acknowledgeElsterPrivacyNoticeTx(tx, ctx, { noticeSha256: sha256 }, state);
    expect(m.audit).toHaveBeenCalledTimes(1);
  });

  it('hat ein deutsches Label für Aktion und Ressource', () => {
    expect(ACTION_LABELS[ELSTER_PRIVACY_AUDIT_ACTION]).toMatch(/Datenschutzhinweis/);
    expect(RESOURCE_TYPE_LABELS[ELSTER_PRIVACY_RESOURCE_TYPE]).toMatch(/Kenntnisnahme/);
  });
});
