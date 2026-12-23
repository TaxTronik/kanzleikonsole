// Fachkatalog: PORTAL-INBOX-SUBMISSION-001
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001
// Rückfragen der Mandantin (K-T01) durchgehend gegen echtes PostgreSQL als
// taxtronik_app: Frage unter der ID aus fibu mit Glocke und E-Mail-Auftrag an die
// Betreuung, Antwort der Kanzlei unter der Nachrichten-ID aus fibu mit Hinweismail,
// weitere Nachricht der Mandantin als Portal-Kontakt mit Anlage und der Vermerk einer
// Rücknahme. Ersetzt werden nur Sitzung, Rate-Limit, Next-Cache, Logger, Object Store
// und die Übergabe an den Mailserver. Mit Attrappen blieb unbemerkt, dass ein Kontakt in
// einem Verlauf nicht antworten konnte (Zeilensperre unter RLS, Migration
// 20261222103001); davon hängen hier Anlage und Rücknahme ab.
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PortalSession } from '@/server/auth/portal';
import {
  assertLoopbackDatabase,
  createInboxClient,
  createInboxDbFixture,
  portalSessionOf,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({
  session: null as unknown,
  anstoss: vi.fn(),
  sent: [] as Array<{ to: string; text: string }>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({
  checkPortalWriteLimit: async () => ({ ok: true }),
  checkPortalInboxThreadLimit: async () => ({ ok: true }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/mail/outbox', async (original) => ({
  ...(await original<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: h.anstoss,
}));
vi.mock('@taxtronik/storage', async (original) => ({
  ...(await original<typeof import('@taxtronik/storage')>()),
  ...(await import('@/server/inbox/__tests__/inbox-memory-storage')),
}));
vi.mock('../../../../../../../packages/mail/src/send', async (original) => ({
  ...(await original<typeof import('../../../../../../../packages/mail/src/send')>()),
  sendMail: async (mail: { to: string; text: string }) => {
    h.sent.push({ to: mail.to, text: mail.text });
    return {};
  },
}));

import { prisma, prismaOwner as owner, withTenantContext } from '@taxtronik/db';
import {
  addInboxMessageAction,
  createInboxUploadBatchAction,
} from '@/app/portal/(protected)/inbox/actions';
import { sendInboxClientActivityMail } from '@/server/inbox/client-notification';
import { stageInboxAttachment } from '@/server/inbox/staging-upload';
import { resolveInboxThreadTx } from '@/server/inbox/staff-mutations';
import {
  antwortSpeichern,
  antwortVorpruefenTx,
  rueckfrageAnlegen,
  ruecknahmeVermerken,
  RUECKFRAGE_TEXTE,
} from '../rueckfragen';

// Quality hat Platzhalter-URLs, aber keine Datenbank: im db-CI-Job DB_TESTS=1.
const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

const FRAGE = 'Gehört das Futter zum Betrieb?';

(enabled ? describe : describe.skip)('K-T01: Rückfragen über das Postfach', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    // Betreuung des Mandanten; Hinweise bekommt ein Kontakt erst nach einer Anmeldung.
    await owner.clientResponsibility.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        staffId: f.caseworkerId,
        role: 'HAUPTBEARBEITER',
      },
    });
    await owner.clientContact.update({
      where: { id: f.contactId },
      data: { lastLoginAt: new Date() },
    });
  });

  beforeEach(() => {
    h.session = portalSessionOf(f) satisfies PortalSession;
    h.anstoss.mockClear();
    h.sent.length = 0;
  });

  const kontakt = () => ({
    ctx: { tenantId: f.tenantId, actorId: f.contactId, actorType: 'CLIENT_CONTACT' as const },
    actor: { tenantId: f.tenantId, clientId: f.clientId, contactId: f.contactId },
  });
  const kanzlei = () => ({
    ctx: { tenantId: f.tenantId, actorId: f.adminId, actorType: 'STAFF' as const },
    session: staffSessionOf(f.tenantId, f.adminId, 'ADMIN'),
  });

  async function gestellt(mitBeleg = false): Promise<string> {
    const threadId = randomUUID();
    const { ctx, actor } = kontakt();
    expect(await rueckfrageAnlegen(ctx, actor, { threadId, text: FRAGE, mitBeleg })).toBe(true);
    return threadId;
  }

  const verlauf = (threadId: string) =>
    owner.portalInboxThread.findUniqueOrThrow({
      where: { id: threadId },
      select: {
        subject: true,
        topic: true,
        attention: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, authorType: true, authorId: true, body: true },
        },
      },
    });

  it('Frage: Verlauf unter der ID aus fibu, Glocke und E-Mail-Auftrag ohne Text und Namen', async () => {
    const threadId = await gestellt(true);
    expect(await verlauf(threadId)).toMatchObject({
      subject: `Frage: ${FRAGE}`,
      topic: 'DOCUMENTS',
      attention: 'STAFF',
      messages: [{ authorType: 'CLIENT_CONTACT', authorId: f.contactId, body: FRAGE }],
    });
    expect(
      await owner.notification.count({
        where: { tenantId: f.tenantId, resourceId: threadId, kind: 'PORTAL_INBOX_ACTIVITY' },
      }),
    ).toBeGreaterThan(0);
    const auftraege = await owner.mailOutbox.findMany({ where: { resourceId: threadId } });
    const betreuung = await owner.staffUser.findUniqueOrThrow({ where: { id: f.caseworkerId } });
    expect(auftraege).toHaveLength(1);
    expect(auftraege[0]).toMatchObject({
      purpose: 'taxone-rueckfrage',
      clientId: f.clientId,
      staffHref: `/staff/clients/${f.clientId}/taxone/fragen`,
    });
    const inhalt = JSON.stringify(auftraege[0]!.payload);
    expect(inhalt).toContain(betreuung.email);
    expect(inhalt).not.toContain('Futter');
    expect(inhalt).not.toContain('Max Beispiel');
    expect(h.anstoss).toHaveBeenCalledTimes(1);
  });

  it('O3: ohne Recht „Mandantenpost“ in der Betreuung erfährt die Leitung per Glocke und E-Mail davon', async () => {
    const recht = {
      staffUserId_permission: {
        staffUserId: f.caseworkerId,
        permission: 'PORTAL_INBOX_MANAGE' as const,
      },
    };
    await owner.staffPermission.delete({ where: recht });
    try {
      const threadId = await gestellt();
      const glocke = await owner.notification.findMany({
        where: { tenantId: f.tenantId, resourceId: threadId, kind: 'PORTAL_INBOX_ACTIVITY' },
        select: { staffId: true },
      });
      expect(glocke).toEqual([{ staffId: f.adminId }]);
      const auftraege = await owner.mailOutbox.findMany({ where: { resourceId: threadId } });
      const empfaenger = auftraege.map(
        (auftrag) => (auftrag.payload as { relevance: { staffId: string } }).relevance.staffId,
      );
      expect(empfaenger.sort()).toEqual([f.adminId, f.caseworkerId].sort());
    } finally {
      await owner.staffPermission.create({ data: recht.staffUserId_permission });
    }
  });

  it('Antwort der Kanzlei: Nachricht unter der ID aus fibu, Hinweis an den Kontakt ohne Text', async () => {
    const threadId = await gestellt();
    const { ctx, session } = kanzlei();
    const pruefen = (mandantId: string) =>
      withTenantContext(ctx, (tx) =>
        antwortVorpruefenTx(tx, { tenantId: f.tenantId, mandantId, frageId: threadId }),
      );
    expect(await pruefen(f.clientId)).toEqual({ ok: true });
    const fremd = await createInboxClient(owner, f.tenantId, f.adminId, 'Zweites Beispiel GmbH');
    expect(await pruefen(fremd.clientId)).toEqual({
      ok: false,
      text: RUECKFRAGE_TEXTE.ohneVerlauf,
    });

    const nachrichtId = randomUUID();
    const antwort = { frageId: threadId, nachrichtId, text: 'Ja, vollständig.' };
    const gespeichert = await antwortSpeichern(ctx, session, antwort);
    expect(gespeichert).toMatchObject({ clientId: f.clientId, messageId: nachrichtId });
    expect(await verlauf(threadId)).toMatchObject({
      attention: 'CLIENT',
      messages: [{ body: FRAGE }, { id: nachrichtId, authorType: 'STAFF', body: antwort.text }],
    });
    expect(
      await sendInboxClientActivityMail({
        context: ctx,
        tenantId: f.tenantId,
        clientId: f.clientId,
        staffId: f.adminId,
        threadId,
        messageId: nachrichtId,
      }),
    ).toMatchObject({ delivered: true });
    expect(h.sent.map((mail) => mail.to)).toEqual([`kontakt-${f.clientId}@example.test`]);
    expect(h.sent[0]!.text).not.toContain('vollständig');
  });

  it('Mandantin schreibt als Portal-Kontakt weiter, mit Anlage; die Kanzlei bekommt den Hinweis', async () => {
    const threadId = await gestellt();
    const { ctx, session } = kanzlei();
    await antwortSpeichern(ctx, session, {
      frageId: threadId,
      nachrichtId: randomUUID(),
      text: 'Bitte senden Sie den Lieferschein.',
    });
    await owner.notification.deleteMany({ where: { resourceId: threadId } });

    const formular = (werte: Record<string, string>) => {
      const daten = new FormData();
      for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
      return daten;
    };
    const entwurf = await createInboxUploadBatchAction(
      formular({ purpose: 'REPLY', targetThreadId: threadId, shownClientId: f.clientId }),
    );
    expect(entwurf).toMatchObject({ ok: true });
    const { batchId } = entwurf as { batchId: string };
    const { attachmentId } = await stageInboxAttachment({
      actor: { context: kontakt().ctx, ...kontakt().actor },
      batchId,
      fileData: Buffer.from(`%PDF-1.7 ${randomUUID()}`),
      originalName: 'lieferschein.pdf',
    });
    const gesendet = await addInboxMessageAction(
      formular({
        threadId,
        body: 'Hier ist er.',
        clientMutationId: randomUUID(),
        batchId,
      }),
    );
    expect(gesendet).toMatchObject({ ok: true, threadId });
    const { messageId } = gesendet as { messageId: string };
    expect(
      await owner.portalInboxAttachment.findUniqueOrThrow({
        where: { id: attachmentId },
        select: { messageId: true, originalName: true },
      }),
    ).toEqual({ messageId, originalName: 'lieferschein.pdf' });
    expect((await verlauf(threadId)).attention).toBe('STAFF');
    expect(
      await owner.notification.count({
        where: { tenantId: f.tenantId, resourceId: threadId, kind: 'PORTAL_INBOX_ACTIVITY' },
      }),
    ).toBeGreaterThan(0);
  });

  it('wiederholte Rücknahme: ein Vermerk und ein Hinweis, auch gleichzeitig und von zwei Personen', async () => {
    const threadId = await gestellt();
    const kollege = await owner.clientContact.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        fullName: 'Anna Muster',
        email: `zweiter-kontakt-${f.clientId}@example.test`,
        active: true,
      },
    });
    const { ctx, actor } = kontakt();
    const zweite = {
      ctx: { ...ctx, actorId: kollege.id },
      actor: { ...actor, contactId: kollege.id },
    };
    await owner.notification.deleteMany({ where: { resourceId: threadId } });
    await Promise.all([
      ruecknahmeVermerken(ctx, actor, threadId),
      ruecknahmeVermerken(ctx, actor, threadId),
      ruecknahmeVermerken(zweite.ctx, zweite.actor, threadId),
    ]);
    const hinweise = () => owner.notification.count({ where: { resourceId: threadId } });
    const nachDerErsten = await hinweise();
    await owner.notification.deleteMany({ where: { resourceId: threadId } });
    await ruecknahmeVermerken(ctx, actor, threadId);
    await ruecknahmeVermerken(zweite.ctx, zweite.actor, threadId);
    expect((await verlauf(threadId)).messages.map((n) => n.body)).toEqual([
      FRAGE,
      RUECKFRAGE_TEXTE.zurueckgenommen,
    ]);
    expect(nachDerErsten).toBeGreaterThan(0);
    expect(await hinweise()).toBe(0);
  });

  it('Rücknahme: fester Vermerk der Mandantin; ohne offenen eigenen Verlauf nichts', async () => {
    const threadId = await gestellt();
    const { ctx, actor } = kontakt();
    await ruecknahmeVermerken(ctx, actor, threadId);
    expect((await verlauf(threadId)).messages).toMatchObject([
      { body: FRAGE },
      {
        authorType: 'CLIENT_CONTACT',
        authorId: f.contactId,
        body: RUECKFRAGE_TEXTE.zurueckgenommen,
      },
    ]);

    await withTenantContext(kanzlei().ctx, (tx) =>
      resolveInboxThreadTx(tx, kanzlei().session, threadId),
    );
    await ruecknahmeVermerken(ctx, actor, threadId);
    await ruecknahmeVermerken(ctx, actor, randomUUID());
    expect((await verlauf(threadId)).messages).toHaveLength(2);
    const vorpruefung = await withTenantContext(kanzlei().ctx, (tx) =>
      antwortVorpruefenTx(tx, {
        tenantId: f.tenantId,
        mandantId: f.clientId,
        frageId: threadId,
      }),
    );
    expect(vorpruefung).toEqual({ ok: false, text: RUECKFRAGE_TEXTE.verlaufErledigt });
  });

  it('Nachrichtenfach aus: kein Verlauf, kein Auftrag; der Aufrufer nimmt die Frage zurück', async () => {
    const wo = { tenantId_key: { tenantId: f.tenantId, key: 'portal.features' } };
    await owner.tenantSetting.update({ where: wo, data: { value: { clientInbox: false } } });
    try {
      const threadId = randomUUID();
      const { ctx, actor } = kontakt();
      expect(await rueckfrageAnlegen(ctx, actor, { threadId, text: FRAGE, mitBeleg: false })).toBe(
        false,
      );
      expect(await owner.portalInboxThread.count({ where: { id: threadId } })).toBe(0);
      expect(await owner.mailOutbox.count({ where: { resourceId: threadId } })).toBe(0);
    } finally {
      await owner.tenantSetting.update({ where: wo, data: { value: { clientInbox: true } } });
    }
  });
});
