// Fachkatalog: MAIL-INBOX-001, ACCESS-CLIENT-MODE-001
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const DOC_ID = '99999999-9999-4999-8999-999999999999';
const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const HIDDEN_ID = '22222222-2222-4222-8222-222222222222';

const m = vi.hoisted(() => ({
  contactFindMany: vi.fn(),
  clientFindMany: vi.fn(),
  mailboxes: vi.fn(),
  admin: false,
  message: {} as Record<string, unknown>,
  access: { OR: [{ vertraulich: false }] },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => ({}) }));
// Modul-Gate der Seite (requireStaffModulePage) ist separat getestet; hier aktiv.
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: vi.fn(async () => ({})),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/server/actions/staff-action', () => ({
  staffActionGuard: async () => ({
    ok: true,
    tenantId: 'tenant-1',
    staffId: 'staff-1',
    ctx: { tenantId: 'tenant-1', actorId: 'staff-1', actorType: 'STAFF' },
    session: { user: { tenantId: 'tenant-1', staffId: 'staff-1', roles: ['EMPLOYEE'] } },
  }),
}));
vi.mock('@/server/auth/rbac', () => ({
  accessibleClientsWhereFor: async () => m.access,
  isStaffAdmin: () => m.admin,
}));
vi.mock('../actions', () => ({
  connectMicrosoft: vi.fn(),
  importAttachment: vi.fn(),
  replaceMailboxSecret: vi.fn(),
  saveMailbox: vi.fn(),
  setMailboxEnabled: vi.fn(),
}));
vi.mock('@/server/mailbox/document-types', () => ({
  loadMailboxDocumentTypesTx: async () => [{ id: 'type-1', name: 'Beleg' }],
}));

const attachment = (patch: Record<string, unknown>) => ({
  id: 'att-' + String(patch.part),
  messageId: 'msg-1',
  filename: 'beleg.pdf',
  mimeType: 'application/pdf',
  sha256: 'a'.repeat(64),
  sizeBytes: 100,
  storageKey: 'key',
  documentId: null,
  clientId: null,
  error: null,
  createdAt: new Date(),
  ...patch,
});

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({
      inboundMailbox: { findMany: m.mailboxes },
      inboundMessage: {
        count: async () => 1,
        findMany: async () => [
          {
            id: 'msg-1',
            subject: 'Belege',
            sender: 'Kunde <KUNDE@example.test>',
            recipients: 'kanzlei@example.test',
            bodyText: 'Anbei',
            bodyTruncated: false,
            status: 'CLEAN',
            mailbox: { name: 'Postfach' },
            attachments: [
              attachment({ part: 1, status: 'IMPORTED', documentId: DOC_ID, clientId: CLIENT_ID }),
              attachment({ part: 2, status: 'CLEAN', clientId: CLIENT_ID }),
              attachment({ part: 3, status: 'IMPORTING', clientId: HIDDEN_ID }),
            ],
            ...m.message,
          },
        ],
      },
      clientContact: { findMany: m.contactFindMany },
      client: { findMany: m.clientFindMany },
    }),
}));

import MailboxPage from '../page';

beforeEach(() => {
  vi.clearAllMocks();
  m.admin = false;
  m.message = {};
  m.mailboxes.mockResolvedValue([]);
  m.contactFindMany.mockResolvedValue([
    { email: 'kunde@example.test', client: { id: CLIENT_ID, name: 'Kunde GmbH' } },
  ]);
  // Sichtbar ist nur CLIENT_ID; HIDDEN_ID fehlt unter der Zugriffsregel.
  m.clientFindMany.mockResolvedValue([
    {
      id: CLIENT_ID,
      name: 'Kunde GmbH',
      datevNo: null,
      addisonNo: null,
      allowActive: true,
      mandateEndedAt: null,
    },
  ]);
});

async function render() {
  return renderToStaticMarkup(await MailboxPage({ searchParams: Promise.resolve({}) }));
}

describe('Interner Posteingang — Mandantenzuordnung', () => {
  it('verlinkt importierte Anhänge auf die echte Dokumentroute', async () => {
    const html = await render();
    expect(html).toContain(`href="/staff/documents/${DOC_ID}"`);
    expect(html).not.toContain(`/staff/clients/${CLIENT_ID}/documents`);
  });

  it('rendert je offenem Anhang eine Suche statt eines <select> mit allen Mandanten', async () => {
    const html = await render();
    expect(html).not.toMatch(/<select[^>]*name="clientId"/);
    expect(html.match(/role="combobox"/g)).toHaveLength(2);
    // Vorgemerkte, sichtbare Zuordnung bleibt vorausgewählt; eine nicht
    // sichtbare wird weder vorausgewählt noch benannt.
    expect(html).toContain(`name="clientId" value="${CLIENT_ID}"`);
    expect(html).toContain('name="clientId" value=""');
    expect(html).not.toContain(HIDDEN_ID);
    expect(m.clientFindMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        AND: [
          {
            AND: [
              { tenantId: 'tenant-1' },
              m.access,
              { allowActive: true },
              { mandateEndedAt: null },
              { anonymizedAt: null },
            ],
          },
          { id: { in: [CLIENT_ID, HIDDEN_ID] } },
        ],
      },
      select: expect.objectContaining({ id: true, name: true }),
    });
  });

  it('berechnet Vorschläge per Datenbankabfrage über Kontaktadressen', async () => {
    const html = await render();
    expect(html).toContain('Unbestätigte Zuordnungsvorschläge aus Kontaktadressen: Kunde GmbH');
    expect(m.contactFindMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        active: true,
        email: { in: ['kunde@example.test', 'kanzlei@example.test'] },
        client: {
          AND: [
            m.access,
            { tenantId: 'tenant-1', allowActive: true, anonymizedAt: null, mandateEndedAt: null },
          ],
        },
      },
      select: { email: true, client: { select: { id: true, name: true } } },
    });
  });
});

describe('MAIL-INBOX-001 Text und Zustand des Eingangs', () => {
  it('nennt Status und Größe mit Bezeichnung und Einheit', async () => {
    m.message = {
      status: 'COMPLETE',
      attachments: ['PENDING', 'SCAN_ERROR', 'BLOCKED', 'CLEAN', 'IMPORTING', 'IMPORTED'].map(
        (status, i) => attachment({ part: i, status, sizeBytes: 1536 }),
      ),
    };
    const html = await render();
    expect(html).toContain('>Abgerufen</span>');
    expect([...html.matchAll(/>1,5 KB · ([^<]+)</g)].map(([, status]) => status)).toEqual([
      'Prüfung ausstehend',
      'Prüfung fehlgeschlagen',
      'Gesperrt',
      'Geprüft',
      'Übernahme läuft',
      'Übernommen',
    ]);
  });

  it('kennzeichnet einen gekürzten Text', async () => {
    m.message = { status: 'COMPLETE', bodyText: 'Anfang', bodyTruncated: true };
    const html = await render();
    expect(html).toContain('Anfang');
    expect(html).toContain('Text gekürzt');
    m.message = { status: 'COMPLETE', bodyText: 'Vollständig', bodyTruncated: false };
    expect(await render()).not.toContain('Text gekürzt');
  });

  it.each([
    ['nicht umgewandeltes HTML', true, 'nur als HTML'],
    ['ein Eingang ohne gespeicherten Text', false, 'Kein Text gespeichert'],
  ])(
    'erklärt ein leeres Textfeld (%s) statt es leer zu zeigen',
    async (_fall, bodyTruncated, hinweis) => {
      m.message = { status: 'COMPLETE', bodyText: ' \n', bodyTruncated };
      const html = await render();
      expect(html).toContain(hinweis);
      expect(html).toContain('im Mailprogramm öffnen');
      expect(html).not.toContain('<pre');
    },
  );

  it('bietet nur der Administration das Ersetzen der Zugangsdaten an, ohne sie anzuzeigen', async () => {
    m.mailboxes.mockResolvedValue([
      {
        id: 'mailbox-1',
        name: 'Kanzlei',
        provider: 'IMAP',
        username: 'kanzlei@example.test',
        enabled: false,
        lastSuccessAt: null,
        lastError: 'Anmeldung vom Mailserver abgelehnt.',
      },
    ]);
    expect(await render()).not.toContain('Zugangsdaten ersetzen');
    m.admin = true;
    const html = await render();
    expect(html).toContain('Zugangsdaten ersetzen');
    expect(html).toMatch(/<input[^>]*id="mailbox-new-secret-mailbox-1"[^>]*type="password"/);
    expect(m.mailboxes.mock.calls.at(-1)![0].select).not.toHaveProperty('secretEnc');
  });
});
