// Fachkatalog: FIBU-DIENST-001, PORTAL-INBOX-SUBMISSION-001
// E3 (K-T01): Bausteine der Rückfragen über das Postfach – Betreff aus der
// Frage (eine Zeile, Grenze des Postfachs), Vorprüfung der Antwort (Thread des
// Mandanten vorhanden und offen).
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('../benachrichtigung', () => ({ benachrichtigeBetreuungTx: vi.fn() }));
vi.mock('@/server/inbox/access', () => ({ assertActivePortalInboxIdentityTx: vi.fn() }));
vi.mock('@/server/inbox/portal-mutations', () => ({
  addPortalInboxMessageTx: vi.fn(),
  createPortalInboxThreadTx: vi.fn(),
}));
vi.mock('@/server/inbox/staff-mutations', () => ({ replyInboxThreadTx: vi.fn() }));
vi.mock('@taxtronik/db/tenant-context', () => ({ withTenantContext: vi.fn() }));

import { INBOX_SUBJECT_MAX_LENGTH } from '@/server/inbox/constants';
import { antwortVorpruefenTx, betreffFuer, RUECKFRAGE_TEXTE } from '../rueckfragen';

describe('betreffFuer', () => {
  it('eine Zeile mit „Frage: “, gekürzt auf die Grenze des Postfachs', () => {
    expect(betreffFuer('  Gehört das\n Futter   zum Hof? ')).toBe(
      'Frage: Gehört das Futter zum Hof?',
    );
    const lang = betreffFuer('x'.repeat(500));
    expect(lang).toHaveLength(INBOX_SUBJECT_MAX_LENGTH);
    expect(lang.startsWith('Frage: ')).toBe(true);
    expect(lang.endsWith('…')).toBe(true);
  });
});

describe('antwortVorpruefenTx', () => {
  const angaben = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    mandantId: '33333333-3333-4333-8333-333333333333',
    frageId: '66666666-6666-4666-8666-666666666666',
  };
  const tx = (zeile: unknown) =>
    ({ portalInboxThread: { findFirst: vi.fn(async () => zeile) } }) as never;

  it('offener Thread des Mandanten: ok; sucht nur im Tenant und beim Mandanten', async () => {
    const t = tx({ status: 'OPEN' });
    expect(await antwortVorpruefenTx(t, angaben)).toEqual({ ok: true });
    expect(
      (t as unknown as { portalInboxThread: { findFirst: ReturnType<typeof vi.fn> } })
        .portalInboxThread.findFirst,
    ).toHaveBeenCalledWith({
      where: { id: angaben.frageId, tenantId: angaben.tenantId, clientId: angaben.mandantId },
      select: { status: true },
    });
  });

  it('ohne Thread oder erledigt: fester Text', async () => {
    expect(await antwortVorpruefenTx(tx(null), angaben)).toEqual({
      ok: false,
      text: RUECKFRAGE_TEXTE.ohneVerlauf,
    });
    expect(await antwortVorpruefenTx(tx({ status: 'RESOLVED' }), angaben)).toEqual({
      ok: false,
      text: RUECKFRAGE_TEXTE.verlaufErledigt,
    });
  });
});
