// Fachkatalog: POA-SIGNING-CONFIRMATION-001
//
// Text der Einladung zur Unterzeichnung: Einzige Quelle ist die Vorlagenverwaltung.
// Ein Begleittext, den eine frühere Fassung in den Modul-Einstellungen gespeichert
// hat, wirkt nicht. Vorlage und Einstellung liegen in PostgreSQL; ersetzt ist SMTP.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({ session: null as unknown, sendMail: vi.fn(async () => undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('../../../../../../packages/mail/src/send', () => ({ sendMail: m.sendMail }));

import { saveEmailTemplateAction } from '@/app/staff/(protected)/admin/email-templates/actions';
import { SYSTEM_STANDARD } from '@/app/staff/(protected)/admin/email-templates/system-vorlagen';
import { dispatchPoaSigningMail } from '../send-for-signature';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Einladung zur Unterzeichnung (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let clientId = '';

  async function einladung() {
    m.sendMail.mockClear();
    const zugestellt = await dispatchPoaSigningMail(tenantId, 'token', {
      poa: {
        clientId,
        signerEmail: 'anna.muster@example.test',
        signerName: 'Anna Muster',
        subject: 'Vollmacht 2026',
      },
      tenantName: 'Kanzlei Beispiel',
    });
    expect(zugestellt).toBe(true);
    const [mail] = m.sendMail.mock.calls[0] as unknown as [{ subject: string; text: string }];
    return mail;
  }

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `signatur-mail-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `signatur-mail-${suffix}@example.test`,
          fullName: 'Person Verwaltung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: {
          poaMode: 'PDF_TEMPLATE',
          poaPdfTemplate: { subject: 'Alter Begleittext', bodyMd: 'Alter Begleittext' },
        },
      },
    });
    m.session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  }, 60_000);

  beforeEach(() => vi.clearAllMocks());

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), db?.prisma.$disconnect()]);
  });

  it('nimmt den Standardtext und danach die eigene Fassung der Kanzlei', async () => {
    const standard = SYSTEM_STANDARD.find((v) => v.slug === 'poa-sign');
    expect(standard).toBeDefined();
    const vorher = await einladung();
    expect(vorher.subject).toBe('Bitte Vollmacht signieren — Kanzlei Beispiel');
    expect(vorher.text).toContain('/poa/sign?token=token');
    expect(vorher.text).not.toContain('Alter Begleittext');

    expect(
      await saveEmailTemplateAction({
        id: null,
        slug: 'poa-sign',
        name: standard!.name,
        category: standard!.category,
        subject: 'Vollmacht zur Unterzeichnung: {{subject}}',
        bodyMd: 'Guten Tag {{contact.fullName}}, bitte unterzeichnen Sie: {{link}}',
        active: true,
      }),
    ).toEqual({ ok: true });
    const nachher = await einladung();
    expect(nachher.subject).toBe('Vollmacht zur Unterzeichnung: Vollmacht 2026');
    expect(nachher.text).toContain('Guten Tag Anna Muster, bitte unterzeichnen Sie:');
  });
});
