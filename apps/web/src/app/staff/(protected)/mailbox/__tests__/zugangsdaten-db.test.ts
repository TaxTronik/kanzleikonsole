// Fachkatalog: MAIL-INBOX-001, ACCESS-TENANT-RLS-001
//
// Zugangsdaten eines Postfachs ersetzen: Nach einer abgelehnten Anmeldung
// pausiert der Abruf. Ohne diesen Weg wäre nur ein neues Postfachprofil
// möglich, das den gesamten Bestand noch einmal abruft. Echt sind die Actions,
// die Rechteprüfung, die App-Rolle mit RLS und Trigger, die Verschlüsselung und
// das Audit; ersetzt sind nur Sitzung, Cache und Log.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env.MAILBOX_SECRET_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'MAILBOX_SECRET_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { prismaOwner as owner } from '@taxtronik/db';
import { decryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { replaceMailboxSecret, saveMailbox, setMailboxEnabled } from '../actions';

const describeDb = enabled ? describe : describe.skip;

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describeDb('Zugangsdaten eines Postfachs ersetzen (PostgreSQL)', () => {
  const kanzlei = { tenantId: '', staffId: '' };
  const fremd = { tenantId: '', staffId: '' };
  let mailboxId: string;

  async function lege(ziel: typeof kanzlei) {
    const suffix = randomUUID();
    ziel.tenantId = (
      await owner.tenant.create({ data: { slug: `postfach-${suffix}`, name: 'Postfachtest' } })
    ).id;
    ziel.staffId = (
      await owner.staffUser.create({
        data: {
          tenantId: ziel.tenantId,
          email: `${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId: ziel.tenantId, key: 'modules', value: { smartMailbox: true } },
    });
  }
  const anmelden = ({ tenantId, staffId }: typeof kanzlei, roles = ['ADMIN']) => {
    h.session = { user: { tenantId, staffId, roles, permissions: ['INBOUND_MAIL_MANAGE'] } };
  };
  const lese = () => owner.inboundMailbox.findUniqueOrThrow({ where: { id: mailboxId } });
  const kennwort = async () =>
    decryptSecret(
      (await lese()).secretEnc!,
      secretSlotContext(SECRET_SLOTS.mailboxSecret, {
        tenantId: kanzlei.tenantId,
        rowId: mailboxId,
      }),
    );

  beforeAll(async () => {
    await lege(kanzlei);
    await lege(fremd);
  });
  beforeEach(async () => {
    anmelden(kanzlei);
    const name = `Postfach ${randomUUID()}`;
    expect(
      await saveMailbox(
        null,
        form({
          name,
          provider: 'IMAP',
          host: 'imap.example.test',
          port: '993',
          username: 'kanzlei@example.test',
          folder: 'INBOX',
          secret: 'altes-kennwort',
          entraTenantId: '',
          entraClientId: '',
        }),
      ),
    ).toEqual({ ok: true });
    mailboxId = (await owner.inboundMailbox.findFirstOrThrow({ where: { name } })).id;
    // Stand nach einer abgelehnten Anmeldung mit bereits importierten Nachrichten.
    await owner.inboundMailbox.update({
      where: { id: mailboxId },
      data: { lastUid: 42, uidValidity: '7', lastError: 'Anmeldung vom Mailserver abgelehnt.' },
    });
  });

  it('speichert das neue Kennwort verschlüsselt, erhält den Abrufstand und bleibt pausiert', async () => {
    expect(
      await replaceMailboxSecret(null, form({ id: mailboxId, secret: 'neues-kennwort' })),
    ).toEqual({ ok: true });
    expect(await kennwort()).toBe('neues-kennwort');
    expect(await lese()).toMatchObject({
      enabled: false,
      lastUid: 42,
      uidValidity: '7',
      lastError: null,
    });
    const audit = await owner.auditLog.findFirstOrThrow({
      where: { tenantId: kanzlei.tenantId, resourceId: mailboxId },
      orderBy: { id: 'desc' },
    });
    expect(audit.action).toBe('mailbox.credentials_replaced');
    expect(audit.after).toEqual({ provider: 'IMAP', enabled: false });
    expect(await setMailboxEnabled(null, form({ id: mailboxId, enabled: 'true' }))).toEqual({
      ok: true,
    });
  });

  it('hebt die Sperre nach geänderter Ordnerkennung nicht auf', async () => {
    const lastError = 'UIDVALIDITY_CHANGED: Synchronisierung angehalten.';
    await owner.inboundMailbox.update({ where: { id: mailboxId }, data: { lastError } });
    expect(await replaceMailboxSecret(null, form({ id: mailboxId, secret: 'neu' }))).toEqual({
      ok: true,
    });
    expect((await lese()).lastError).toBe(lastError);
    expect(await setMailboxEnabled(null, form({ id: mailboxId, enabled: 'true' }))).toMatchObject({
      ok: false,
    });
  });

  it('lehnt leere Eingaben, fehlende Rechte und Postfächer anderer Kanzleien ab', async () => {
    expect(await replaceMailboxSecret(null, form({ id: mailboxId, secret: '' }))).toMatchObject({
      ok: false,
      fieldErrors: { secret: expect.anything() },
    });
    anmelden(kanzlei, ['EMPLOYEE']);
    expect(await replaceMailboxSecret(null, form({ id: mailboxId, secret: 'neu' }))).toMatchObject({
      ok: false,
    });
    anmelden(fremd);
    expect(await replaceMailboxSecret(null, form({ id: mailboxId, secret: 'neu' }))).toEqual({
      ok: false,
      error: 'Postfach nicht gefunden.',
    });
    expect(await kennwort()).toBe('altes-kennwort');
  });
});
