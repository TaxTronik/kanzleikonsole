// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Umgang mit dem gespeicherten SMTP-Passwort in den E-Mail-Einstellungen:
//   - Die Seite gibt es nie an den Browser, nur seinen Zustand.
//   - „Beibehalten“ gilt nur für denselben Server und Benutzernamen, beim
//     Speichern wie beim Testversand.
//   - Ein nicht entschlüsselbares Passwort (Schlüsselwechsel) wird angezeigt
//     und beim Speichern anderer Felder unverändert erhalten.
// Echt sind Seite, Actions, Rechteprüfung, App-Rolle mit RLS, Verschlüsselung
// und Audit. Ersetzt sind Sitzung, Cache, Log und der Mailserver.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env.SMTP_PASSWORD_DB_TEST === '1' || process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error(
    'SMTP_PASSWORD_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const h = vi.hoisted(() => ({ session: null as unknown, sendTestMail: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/mail/send', () => ({ sendTestMail: h.sendTestMail }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { prismaOwner as owner } from '@taxtronik/db';
import { decryptSecret, encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { formRevision } from '@/server/actions/form-revision';
import { readSmtpFormConfig } from '@/server/settings/smtp';
import MailSettingsPage from '../mail/page';
import { saveSmtpAction, sendTestMailAction } from '../mail-actions';

const describeDb = enabled ? describe : describe.skip;
const PASSWORT = 'synthetisches-kennwort-77';

const gespeichert = {
  host: 'smtp.alt.example',
  port: 587,
  secure: false,
  user: 'kanzlei@example.test',
  from: 'kanzlei@example.test',
  replyTo: '',
};

function formular(felder: Record<string, string> = {}): FormData {
  const data = new FormData();
  const werte = { ...gespeichert, port: '587', secure: '', keepPassword: 'on', ...felder };
  for (const [name, wert] of Object.entries(werte)) data.set(name, String(wert));
  data.set('testTo', 'anna@example.test');
  return data;
}

describeDb('Gespeichertes SMTP-Passwort (PostgreSQL)', () => {
  let tenantId = '';
  const kontext = (tenant = tenantId) =>
    secretSlotContext(SECRET_SLOTS.smtpPassword, { tenantId: tenant });
  const lies = async () =>
    (
      await owner.tenantSetting.findUniqueOrThrow({
        where: { tenantId_key: { tenantId, key: 'mail.smtp' } },
      })
    ).value as Record<string, unknown>;
  async function hinterlege(passwort: Record<string, string>) {
    const value = { ...gespeichert, ...passwort };
    await owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'mail.smtp' } },
      create: { tenantId, key: 'mail.smtp', value },
      update: { value },
    });
  }
  /** Speichert wie das Formular nach dem Öffnen der Seite. */
  async function speichern(felder: Record<string, string> = {}) {
    const data = formular(felder);
    const smtp = await readSmtpFormConfig({ tenantId, actorId: null, actorType: 'SYSTEM' });
    data.set('expectedRevision', formRevision({ smtp }));
    return saveSmtpAction(null, data);
  }
  const letztesAudit = () =>
    owner.auditLog.findFirst({ where: { tenantId }, orderBy: { id: 'desc' } });
  /** Eigenschaften, die die Seite an das Client-Formular übergibt. */
  async function browserDaten() {
    const seite = JSON.stringify(await MailSettingsPage());
    const treffer = /"initial":(\{[^}]*\})/.exec(seite);
    return { seite, initial: JSON.parse(treffer![1]!) as Record<string, unknown> };
  }

  beforeAll(async () => {
    const suffix = randomUUID();
    tenantId = (await owner.tenant.create({ data: { slug: `smtp-${suffix}`, name: 'SMTP-Test' } }))
      .id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    h.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });
  beforeEach(async () => {
    h.sendTestMail.mockReset();
    await hinterlege({ passwordEncrypted: encryptSecret(PASSWORT, kontext()) });
  });

  it('gibt der Seite nur den Zustand des Passworts mit, nie den Wert', async () => {
    const { seite, initial } = await browserDaten();
    expect(seite).not.toContain(PASSWORT);
    expect(initial).toEqual({ ...gespeichert, passwordState: 'STORED' });

    await hinterlege({ passwordEncrypted: '' });
    expect((await browserDaten()).initial).toMatchObject({ passwordState: 'NONE' });
  });

  it.each([
    ['anderer Server', { host: 'smtp.neu.example' }],
    ['anderer Benutzername', { user: 'max@example.test' }],
  ])('gibt das Passwort nicht an ein neues Ziel: %s', async (_fall, felder) => {
    const vorher = await lies();
    const abgelehnt = { ok: false, error: expect.stringContaining('Passwort neu eingeben') };
    expect(await speichern(felder)).toMatchObject(abgelehnt);
    expect(await sendTestMailAction(null, formular(felder))).toMatchObject(abgelehnt);
    expect(h.sendTestMail).not.toHaveBeenCalled();
    expect(await lies()).toEqual(vorher);

    // Mit neuem Passwort ist der Wechsel möglich.
    const neu = { ...felder, keepPassword: '', password: 'neues-kennwort' };
    expect(await sendTestMailAction(null, formular(neu))).toEqual({ ok: true });
    expect(h.sendTestMail.mock.calls[0]![0]).toMatchObject({
      ...felder,
      password: 'neues-kennwort',
    });
    expect(await speichern(neu)).toMatchObject({ ok: true });
    expect(decryptSecret((await lies())['passwordEncrypted'] as string, kontext())).toBe(
      'neues-kennwort',
    );
  });

  it('behält das Passwort am selben Server, auch bei anderer Schreibweise und neuem Port', async () => {
    const vorher = (await lies())['passwordEncrypted'];
    const felder = { host: ' SMTP.Alt.example ', port: '465', secure: 'on' };
    expect(await sendTestMailAction(null, formular(felder))).toEqual({ ok: true });
    expect(h.sendTestMail.mock.calls[0]![0]).toMatchObject({ port: 465, password: PASSWORT });
    expect(await speichern(felder)).toMatchObject({ ok: true });
    expect(await lies()).toMatchObject({ port: 465, secure: true, passwordEncrypted: vorher });
    expect((await letztesAudit())!.after).toMatchObject({ password: '***' });
  });

  it('erhält ein nicht entschlüsselbares Passwort beim Ändern anderer Felder', async () => {
    // Geheimtext eines anderen Ablageorts: mit dem vorhandenen Schlüssel nicht lesbar.
    const unlesbar = encryptSecret(PASSWORT, kontext(randomUUID()));
    await hinterlege({ passwordEncrypted: unlesbar });
    expect((await browserDaten()).initial).toMatchObject({ passwordState: 'UNREADABLE' });

    expect(await speichern({ replyTo: 'max@example.test' })).toMatchObject({
      ok: true,
    });
    expect(await lies()).toMatchObject({
      replyTo: 'max@example.test',
      passwordEncrypted: unlesbar,
    });
    expect((await letztesAudit())!.after).toMatchObject({ password: '***' });

    expect(await sendTestMailAction(null, formular())).toMatchObject({
      ok: false,
      error: expect.stringContaining('nicht lesbar'),
    });
    expect(h.sendTestMail).not.toHaveBeenCalled();
  });

  it('verschlüsselt ein altes Klartext-Passwort beim Beibehalten', async () => {
    await hinterlege({ password: PASSWORT });
    expect(await speichern()).toMatchObject({ ok: true });
    const wert = await lies();
    expect(wert).not.toHaveProperty('password');
    expect(decryptSecret(wert['passwordEncrypted'] as string, kontext())).toBe(PASSWORT);
  });

  it('entfernt das Passwort nur, wenn es ausdrücklich nicht beibehalten wird', async () => {
    expect(await speichern({ keepPassword: '', user: '' })).toMatchObject({
      ok: true,
    });
    expect(await lies()).toMatchObject({ passwordEncrypted: '' });
    expect((await letztesAudit())!.after).toMatchObject({ password: null });
  });
});
