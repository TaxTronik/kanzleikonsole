// Fachkatalog: MAIL-INBOX-001
//
// Interner Posteingang gegen PostgreSQL mit der App-Rolle: Auch Nachrichten jenseits
// der ersten Seite bleiben erreichbar, und Anhänge ohne Zuordnung lassen sich
// gezielt aufrufen.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: vi.fn() }));

import { prismaOwner as owner } from '@taxtronik/db';
import MailboxPage from '../page';

const ANZAHL = 101;

(enabled ? describe : describe.skip)('Interner Posteingang (PostgreSQL)', () => {
  let f!: InboxDbFixture;

  beforeAll(async () => {
    f = await createInboxDbFixture(owner);
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN', ['INBOUND_MAIL_MANAGE']);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { smartMailbox: true } },
    });
    const { id: mailboxId } = await owner.inboundMailbox.create({
      data: {
        tenantId: f.tenantId,
        name: 'Posteingang',
        host: 'imap.example.test',
        username: 'kanzlei@example.test',
      },
    });
    const nachrichten = Array.from({ length: ANZAHL }, (_, i) => ({
      id: crypto.randomUUID(),
      mailboxId,
      uidValidity: '1',
      uid: i + 1,
      subject: `Nachricht ${String(i + 1).padStart(3, '0')}`,
      status: 'COMPLETE',
      receivedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    }));
    await owner.inboundMessage.createMany({ data: nachrichten });
    // Offen sind die beiden ältesten (geprüft, Ablage begonnen); die jüngeren sind
    // abgelegt, gesperrt oder noch ungeprüft.
    const stand = (i: number) =>
      ['CLEAN', 'IMPORTING', 'BLOCKED', 'SCAN_ERROR', 'PENDING'][i] ?? 'IMPORTED';
    await owner.inboundAttachment.createMany({
      data: nachrichten.map(({ id }, i) => ({
        messageId: id,
        part: 1,
        filename: `anhang-${String(i + 1).padStart(3, '0')}.pdf`,
        mimeType: 'application/pdf',
        sha256: String(i).padStart(64, '0'),
        sizeBytes: 100,
        status: stand(i),
        storageKey: `tenants/${f.tenantId}/inbound/${id}`,
      })),
    });
  });

  const zeige = async (params: Record<string, string> = {}) => {
    const html = renderToStaticMarkup(await MailboxPage({ searchParams: Promise.resolve(params) }));
    return { html, nachrichten: html.match(/Nachricht \d{3}/g) ?? [] };
  };

  it('blättert bis zur ältesten Nachricht und nennt die Gesamtzahl', async () => {
    const erste = await zeige();
    expect(erste.nachrichten).toHaveLength(50);
    expect(erste.nachrichten[0]).toBe('Nachricht 101');
    expect(erste.html).toContain('1–50 von 101');
    expect(erste.html).toContain('href="/staff/mailbox?page=2"');

    const letzte = await zeige({ page: '3' });
    expect(letzte.nachrichten).toEqual(['Nachricht 001']);
    expect(letzte.html).toContain('anhang-001.pdf');
    expect(letzte.html).toContain('Zuordnung bestätigen und ablegen');
  });

  it('nennt Nachrichten mit offenem Anhang auf jeder Seite und zeigt sie auf Wunsch allein', async () => {
    const { html } = await zeige();
    expect(html).toMatch(
      /href="\/staff\/mailbox\?anhang=offen"[^>]*>Anhang noch nicht zugeordnet \(2\)</,
    );

    const offen = await zeige({ anhang: 'offen' });
    expect(offen.nachrichten).toEqual(['Nachricht 002', 'Nachricht 001']);
    expect(offen.html).not.toContain('Seitennavigation');
  });

  it('meldet, wenn kein Anhang mehr auf eine Zuordnung wartet', async () => {
    const offen = {
      message: { mailbox: { tenantId: f.tenantId } },
      status: { in: ['CLEAN', 'IMPORTING'] },
    };
    const vorher = await owner.inboundAttachment.findMany({ where: offen });
    await owner.inboundAttachment.updateMany({ where: offen, data: { status: 'IMPORTED' } });
    try {
      const seite = await zeige({ anhang: 'offen' });
      expect(seite.nachrichten).toEqual([]);
      expect(seite.html).toContain('Kein Anhang wartet auf eine Zuordnung');
      expect(seite.html).not.toContain('Noch keine Nachrichten');
    } finally {
      for (const { id, status } of vorher)
        await owner.inboundAttachment.update({ where: { id }, data: { status } });
    }
  });
});
