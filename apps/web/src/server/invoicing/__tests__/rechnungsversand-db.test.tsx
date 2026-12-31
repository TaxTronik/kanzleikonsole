// Fachkatalog: INV-STORNO-REFERENCE-001, INV-LIFECYCLE-FREEZE-001, MAIL-OUTBOX-001
// Fachkatalog: INV-PORTAL-SHARING-001
//
// Versand, Storno und Fremdrechnung gegen PostgreSQL mit der App-Rolle: echte
// Actions und Seiten, echte Belege (PDF und XML), echte Versandaufträge und der
// Text, den der Worker daraus verschickt. Ersetzt sind Sitzung, Object Store,
// SMTP, das n8n-Ereignis und der Anstoß des Workers.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import type { CommitDocumentResult, PreparedBytesCommit } from '@taxtronik/storage';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { StaffSession } from '@/server/auth/staff';

const m = vi.hoisted(() => ({
  session: null as unknown,
  emit: vi.fn(async () => undefined),
  sendMail: vi.fn(async () => undefined),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({
  requireStaffModulePage: async () => ({ invoiceMode: 'IN_APP' }),
}));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: m.emit }));
vi.mock('@/server/mail/outbox', async (original) => ({
  ...(await original<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('../../../../../../packages/mail/src/send', () => ({ sendMail: m.sendMail }));
vi.mock('@taxtronik/storage', async () => {
  const { createHash, randomUUID: uuid } = await import('node:crypto');
  return {
    MAX_UPLOAD_BYTES: 25 * 1024 * 1024,
    prepareBytesCommitWithTier: async (input: {
      fileData: Buffer;
      tier: 'NONE' | 'GWG' | 'GOBD';
      tenantId: string;
    }): Promise<PreparedBytesCommit> => ({
      tier: input.tier,
      tenantId: input.tenantId,
      targetBucket: 'gobd',
      targetKey: `tenants/${input.tenantId}/gobd/rechnung-${uuid()}.bin`,
      sha256: createHash('sha256').update(input.fileData).digest(),
      sizeBytes: BigInt(input.fileData.length),
      immutable: true,
      retentionUntil: new Date(Date.UTC(2035, 0, 1)),
      detectedMime: input.fileData.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : null,
    }),
    commitPreparedBytes: async ({
      prepared,
    }: {
      prepared: PreparedBytesCommit;
    }): Promise<CommitDocumentResult> => ({
      ...prepared,
      sha256: Buffer.from(prepared.sha256),
      storageVersionId: `object-version-${uuid()}`,
    }),
    recoverPreparedBytesCommit: async () => null,
  };
});

// Die Auswahl selbst prüft der Komponententest; hier zählt, was die Seite anbietet.
vi.mock('@/app/staff/(protected)/admin/invoice-categories/editor', () => ({
  InvoiceCategoryEditor: ({ emailTemplates }: { emailTemplates: Array<{ name: string }> }) =>
    emailTemplates.map(({ name }) => `[${name}]`).join(''),
}));

import {
  cancelInvoiceAction,
  markPaidAction,
  markSentAction,
  uploadExternalInvoiceAction,
} from '@/app/staff/(protected)/invoices/actions';
import InvoiceDetailPage from '@/app/staff/(protected)/invoices/[id]/page';
import InvoiceCategoriesPage from '@/app/staff/(protected)/admin/invoice-categories/page';
import {
  deleteInvoiceCategoryAction,
  saveInvoiceCategoryAction,
} from '@/app/staff/(protected)/admin/invoice-categories/actions';
import {
  deleteEmailTemplateAction,
  saveEmailTemplateAction,
} from '@/app/staff/(protected)/admin/email-templates/actions';
import { formRevision } from '@/server/actions/form-revision';
import { invoiceCategoryState } from '@/server/actions/record-states';
import { sendTemplateMail } from '@taxtronik/mail';
import { mailOutboxDispatch, parseMailOutboxPayload } from '@taxtronik/mail/outbox';

const formular = (invoiceId: string) => {
  const daten = new FormData();
  daten.set('invoiceId', invoiceId);
  return daten;
};
const pdfUpload = () => {
  const upload = new FormData();
  upload.set(
    'pdf',
    new File([Buffer.from('%PDF-1.7\n%%EOF')], 'beleg.pdf', { type: 'application/pdf' }),
  );
  return upload;
};
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');

dbSuite('Rechnungsversand gegen PostgreSQL', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';

  interface Mandant {
    id: string;
    rechnung: string | null;
    kontakte: string[];
  }

  /** Aktiver Mandant; `anschrift: false` lässt den Beleg an der Pflichtangabe scheitern. */
  async function mandant({
    anschrift = true,
    rechnungsadresse = true,
    kontakte = 2,
  } = {}): Promise<Mandant> {
    const { createVerifiedLegalEntityGwgFixture } =
      await import('@taxtronik/db/testing/gwg-fixture');
    const suffix = randomUUID().slice(0, 8);
    const rechnung = rechnungsadresse ? `rechnung-${suffix}@example.test` : null;
    const { id } = await owner.client.create({
      data: {
        tenantId,
        kind: 'JURPERS',
        name: 'Max Beispiel GmbH',
        invoiceEmail: rechnung,
        ...(anschrift ? { street: 'Musterweg 1', postalCode: '12345', city: 'Musterstadt' } : {}),
      },
    });
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: `HRB-${suffix}`,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    const adressen = Array.from(
      { length: kontakte },
      (_, i) => `kontakt-${i}-${suffix}@example.test`,
    );
    for (const [i, email] of adressen.entries()) {
      await owner.clientContact.create({
        data: { tenantId, clientId: id, email, fullName: `Anna Muster ${i + 1}` },
      });
    }
    return { id, rechnung, kontakte: adressen };
  }

  let laufendeNummer = 0;
  async function entwurf(clientId: string, over: Record<string, unknown> = {}) {
    laufendeNummer += 1;
    return owner.invoice.create({
      data: {
        tenantId,
        clientId,
        number: `V-${laufendeNummer}-${randomUUID().slice(0, 6)}`,
        subject: 'Beratung',
        issueDate: new Date('2026-06-10'),
        dueDate: new Date('2026-06-24'),
        format: 'ZUGFERD',
        netAmount: 100,
        vatAmount: 19,
        totalAmount: 119,
        vatRate: 19,
        createdByStaff: staffId,
        positions: {
          create: [
            {
              position: 1,
              description: 'Beratung',
              quantity: 1,
              unitPrice: 100,
              netAmount: 100,
              vatRate: 19,
            },
          ],
        },
        ...over,
      },
    });
  }

  async function versendet(clientId: string) {
    const rechnung = await entwurf(clientId);
    expect(await markSentAction(null, formular(rechnung.id))).toEqual({ ok: true });
    return rechnung;
  }
  const stornieren = (id: string) => cancelInvoiceAction(null, formular(id));
  const status = async (id: string) =>
    (await owner.invoice.findUniqueOrThrow({ where: { id } })).status;
  const korrekturen = (id: string) =>
    owner.invoice.findMany({ where: { stornoOfId: id }, orderBy: { createdAt: 'asc' } });

  /** Mails einer Rechnung, wie sie der Worker aus den Versandaufträgen verschickt. */
  async function verschickt(invoiceId: string) {
    const rows = await owner.mailOutbox.findMany({
      where: { tenantId, resourceType: 'invoice', resourceId: invoiceId },
    });
    const mails = [];
    for (const row of rows) {
      const payload = parseMailOutboxPayload(row.payload);
      if (row.kind !== 'DIRECT') throw new Error('Rechnungsmails gehen an Einzeladressen.');
      const auftrag = mailOutboxDispatch({ ...row, kind: row.kind }, payload, {}, []);
      if (auftrag.kind !== 'DIRECT') throw new Error('Rechnungsmails gehen an Einzeladressen.');
      m.sendMail.mockClear();
      await sendTemplateMail(auftrag.options);
      const [mail] = m.sendMail.mock.calls[0] as unknown as [
        { to: string; subject: string; text: string },
      ];
      mails.push({
        to: mail.to,
        subject: mail.subject,
        // Beträge stehen mit geschütztem Leerzeichen vor dem Währungszeichen.
        text: mail.text.replace(/[^\S\n]/g, ' '),
        purpose: row.purpose,
        n8nEvent: payload.n8nEvent,
        anhaenge: payload.attachments?.length ?? 0,
      });
    }
    return mails.sort((a, b) => a.to.localeCompare(b.to));
  }

  const detailseite = async (id: string) =>
    text(renderToStaticMarkup(await InvoiceDetailPage({ params: Promise.resolve({ id }) })));

  const modul = (invoiceMode: 'IN_APP' | 'EXTERNAL', extra: object = {}) =>
    owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'modules' } },
      create: { tenantId, key: 'modules', value: { invoices: true, invoiceMode, ...extra } },
      update: { value: { invoices: true, invoiceMode, ...extra } },
    });

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `rechnungsversand-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `rechnungsversand-${suffix}@example.test`,
          fullName: 'Person Verwaltung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'invoicing.seller',
        value: {
          name: 'Kanzlei Beispiel',
          street: 'Beispielstraße 2',
          postalCode: '10115',
          city: 'Berlin',
          vatId: 'DE123456789',
          email: 'kanzlei@example.test',
          phone: '030 1234567',
          iban: 'DE02120300000000202051',
          bic: 'BYLADEM1001',
          bankName: 'Beispielbank',
        },
      },
    });
    m.session = {
      user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] },
    } as unknown as StaffSession;
  }, 60_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    await modul('IN_APP');
  });

  // Ausgestellte Rechnungen sind unlöschbar: Die Fixtures bleiben in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), db?.prisma.$disconnect()]);
  });

  describe('Storno nach abgebrochenem Korrekturbeleg', () => {
    it('stellt nach dem Abbruch einen neuen Korrekturbeleg aus', async () => {
      const { id: clientId } = await mandant();
      const original = await versendet(clientId);
      // Die Anschrift ist danach unvollständig: Der Korrekturbeleg bleibt Entwurf.
      await owner.client.update({ where: { id: clientId }, data: { street: null, city: null } });
      expect(await stornieren(original.id)).toMatchObject({
        ok: false,
        error: expect.stringContaining('Korrekturbeleg nicht versendet; Original bleibt aktiv'),
      });
      const [erster] = await korrekturen(original.id);
      expect(erster!.status).toBe('DRAFT');
      expect(await stornieren(erster!.id)).toEqual({ ok: true });
      expect(await status(erster!.id)).toBe('CANCELLED');
      expect(await detailseite(original.id)).not.toContain('Storniert durch');

      await owner.client.update({
        where: { id: clientId },
        data: { street: 'Musterweg 1', city: 'Musterstadt' },
      });
      expect(await stornieren(original.id)).toEqual({ ok: true });
      expect(await status(original.id)).toBe('CANCELLED');
      const belege = await korrekturen(original.id);
      expect(belege.map((b) => b.status)).toEqual(['CANCELLED', 'SENT']);
      expect(new Set(belege.map((b) => b.number)).size).toBe(2);
      expect(await detailseite(original.id)).toContain(`Storniert durch ${belege[1]!.number}`);
    }, 30_000);

    it('lässt je Original nur einen nicht abgebrochenen Korrekturbeleg zu', async () => {
      const { id: clientId } = await mandant();
      const original = await versendet(clientId);
      const beleg = { stornoOfId: original.id, netAmount: -100, vatAmount: -19, totalAmount: -119 };
      await entwurf(clientId, beleg);
      await dbAbgewiesen(entwurf(clientId, beleg), { sqlState: '23505' });
    });
  });

  describe('Korrekturbeleg', () => {
    it('informiert auf beiden Stornowegen gleich, mit eigenem neutralem Text', async () => {
      const { id: clientId, rechnung, kontakte } = await mandant();
      const direkt = await versendet(clientId);
      expect(await stornieren(direkt.id)).toEqual({ ok: true });

      const ueberEntwurf = await versendet(clientId);
      await owner.client.update({ where: { id: clientId }, data: { city: null } });
      expect(await stornieren(ueberEntwurf.id)).toMatchObject({ ok: false });
      await owner.client.update({ where: { id: clientId }, data: { city: 'Musterstadt' } });
      const [offen] = await korrekturen(ueberEntwurf.id);
      expect(await markSentAction(null, formular(offen!.id))).toEqual({ ok: true });

      const mails = [];
      for (const original of [direkt, ueberEntwurf]) {
        const [beleg] = await korrekturen(original.id);
        expect([await status(original.id), beleg!.status]).toEqual(['CANCELLED', 'SENT']);
        mails.push(
          (await verschickt(beleg!.id)).map((mail) => ({
            ...mail,
            subject: mail.subject
              .replace(beleg!.number, 'BELEG')
              .replace(original.number, 'ORIGINAL'),
            text: mail.text
              .replaceAll(beleg!.number, 'BELEG')
              .replaceAll(original.number, 'ORIGINAL'),
          })),
        );
        expect(m.emit).toHaveBeenCalledWith(
          'invoice.storno',
          { tenantId, invoiceId: beleg!.id },
          { tenantId },
        );
      }
      expect(mails[0]!.map((mail) => mail.to)).toEqual([...kontakte, rechnung].sort());
      expect(mails[1]).toEqual(mails[0]);
      const [mail] = mails[0]!;
      expect(mail!.subject).toBe('Korrekturbeleg BELEG zur Rechnung ORIGINAL');
      expect(mail!.text).toContain('ORIGINAL');
      expect(mail!.text).not.toMatch(/neue Rechnung|Fälligkeit|fällig|-119|€/i);
    }, 30_000);

    it('druckt keinen Rückzahlungsvermerk und nennt die Leistung des Originals', async () => {
      const { id: clientId } = await mandant();
      const original = await versendet(clientId);
      expect(await markPaidAction(null, formular(original.id))).toEqual({ ok: true });
      expect(await stornieren(original.id)).toEqual({ ok: true });
      const [beleg] = await korrekturen(original.id);
      expect(beleg).toMatchObject({
        notes: null,
        servicePeriodStart: new Date('2026-06-10'),
        servicePeriodEnd: new Date('2026-06-10'),
      });
      expect(await detailseite(beleg!.id)).toContain('Das Original war bereits bezahlt.');
      expect(await detailseite(original.id)).toContain('Das Original war bereits bezahlt.');
    }, 30_000);
  });

  it('nennt in der Mail zur eigenen Rechnung Betrag und Fälligkeit ohne Lücken im Text', async () => {
    const { id: clientId } = await mandant({ kontakte: 1, rechnungsadresse: false });
    const rechnung = await versendet(clientId);
    const [mail] = await verschickt(rechnung.id);
    expect(mail!.text).toContain('119,00 €');
    expect(mail!.text).toContain('Fälligkeit: 24.6.2026');
    expect(mail!.text).not.toContain('als PDF bei');
    expect(mail!.text).not.toMatch(/\n{3}/);
  });

  // Ein Einzelrecht (hier Lohn) kann nur den Beleg verbergen, nicht die Rechnung.
  describe('Beleg, den die Person nicht sehen darf', () => {
    const RECHTE = ['INVOICE_SEND', 'INVOICE_MANAGE'] as const;
    let leitung: unknown;
    beforeAll(async () => {
      leitung = m.session;
      const { id } = await owner.staffUser.create({
        data: {
          tenantId,
          email: `versand-${randomUUID()}@example.test`,
          fullName: 'Max Muster',
          passwordHash: 'x',
          roles: { create: { role: 'EMPLOYEE' } },
          permissions: { create: RECHTE.map((permission) => ({ permission })) },
        },
      });
      m.session = {
        user: { tenantId, staffId: id, roles: ['EMPLOYEE'], permissions: [...RECHTE] },
      } as unknown as StaffSession;
    });
    afterAll(() => {
      m.session = leitung;
    });
    const verborgenerBeleg = async (clientId: string) =>
      (
        await owner.document.create({
          data: {
            tenantId,
            clientId,
            title: 'Beleg',
            classification: 'GOBD_INVOICE',
            mimeType: 'application/pdf',
            requiresPayrollAccess: true,
          },
        })
      ).id;

    it('versendet nicht, statt den Mandanten ohne Beleg zu lassen', async () => {
      await modul('EXTERNAL');
      const { id: clientId } = await mandant();
      const rechnung = await entwurf(clientId, {
        format: 'PDF',
        documentId: await verborgenerBeleg(clientId),
      });
      expect(await markSentAction(null, formular(rechnung.id))).toEqual({
        ok: false,
        error: expect.stringContaining('konnte nicht für den Mandanten freigegeben werden'),
      });
      expect(await status(rechnung.id)).toBe('DRAFT');
      expect(await verschickt(rechnung.id)).toEqual([]);
    });

    it('verwirft keinen Entwurf, dessen Beleg in der Ablage stehen bliebe', async () => {
      const { id: clientId } = await mandant();
      const documentId = await verborgenerBeleg(clientId);
      const rechnung = await entwurf(clientId, { documentId });
      expect(await stornieren(rechnung.id)).toEqual({
        ok: false,
        error: expect.stringContaining('konnte nicht ausgeblendet werden'),
      });
      expect(await status(rechnung.id)).toBe('DRAFT');
      expect(
        await owner.invoice.findUniqueOrThrow({
          where: { id: rechnung.id },
          select: { documentId: true },
        }),
      ).toEqual({ documentId });
    });
  });

  describe('Mail zur Fremdrechnung', () => {
    beforeEach(() => modul('EXTERNAL', { invoicePdfTemplate: { subject: 'Alt', bodyMd: 'Alt' } }));

    const hochladen = async (clientId: string, categoryId: string | null = null) => {
      const nummer = `EXT-${randomUUID().slice(0, 8)}`;
      const ergebnis = await uploadExternalInvoiceAction(
        {
          clientId,
          categoryId,
          number: nummer,
          subject: 'Honorar',
          issueDate: '2026-06-10',
          dueDate: '2026-06-24',
          totalAmount: '1.234,50',
          vatRatePct: 19,
          notes: null,
        },
        pdfUpload(),
      );
      expect(ergebnis).toMatchObject({ ok: true, id: expect.any(String) });
      return { id: ergebnis.id!, nummer };
    };

    it('geht an Rechnungsadresse und Kontakte, mit formatierten Angaben und einem Ereignis', async () => {
      const { id: clientId, rechnung, kontakte } = await mandant();
      // Dieselbe Adresse als Kontakt, anders geschrieben: nur eine Mail.
      await owner.clientContact.create({
        data: { tenantId, clientId, email: rechnung!.toUpperCase(), fullName: 'Anna Muster' },
      });
      const { id, nummer } = await hochladen(clientId);
      const mails = await verschickt(id);
      expect(mails.map((mail) => mail.to.toLowerCase())).toEqual([...kontakte, rechnung].sort());
      for (const mail of mails) {
        expect(mail.subject).toBe(`Neue Rechnung ${nummer}`);
        expect(mail.text).toContain('1.234,50 €');
        expect(mail.text).toContain('Fälligkeit: 24.6.2026');
        expect(mail.text).toContain('als PDF bei');
        expect(mail.anhaenge).toBe(1);
        expect(mail.n8nEvent).toBeUndefined();
      }
      expect(m.emit.mock.calls).toEqual([
        ['invoice.due', { tenantId, invoiceId: id }, { tenantId }],
      ]);
    });

    it('erreicht einen Mandanten, der nur eine Rechnungsadresse hat', async () => {
      const { id: clientId, rechnung } = await mandant({ kontakte: 0 });
      const { id } = await hochladen(clientId);
      expect((await verschickt(id)).map((mail) => mail.to)).toEqual([rechnung]);
      expect(await detailseite(id)).not.toContain('Keine E-Mail-Adresse hinterlegt');
    });

    it('warnt auf der Rechnung, wenn niemand eine Mail erhält', async () => {
      const { id: clientId } = await mandant({ kontakte: 0, rechnungsadresse: false });
      const { id } = await hochladen(clientId);
      expect(await verschickt(id)).toEqual([]);
      expect(await detailseite(id)).toContain('Keine E-Mail-Adresse hinterlegt');
      expect(m.emit).toHaveBeenCalledTimes(1);
    });

    it('verwendet die eigene Vorlage des Rechnungstyps', async () => {
      const { id: clientId } = await mandant({ kontakte: 1, rechnungsadresse: false });
      const name = `Honorarrechnung ${randomUUID().slice(0, 6)}`;
      expect(
        await saveEmailTemplateAction({
          id: null,
          name,
          category: 'Rechnung',
          subject: 'Honorar {{invoice.number}}',
          bodyMd: 'Betrag {{invoice.total}}, fällig {{invoice.dueDate}}. Gruß {{tenant.name}}',
          active: true,
        }),
      ).toEqual({ ok: true });
      expect(
        await saveEmailTemplateAction({
          id: null,
          name: `Belege ${randomUUID().slice(0, 6)}`,
          category: 'FiBu',
          subject: 'Belege',
          bodyMd: 'Bitte Belege einreichen.',
          active: true,
        }),
      ).toEqual({ ok: true });
      const vorlage = await owner.emailTemplate.findFirstOrThrow({ where: { tenantId, name } });

      // Auswahl des Rechnungstyps: nur Rechnungsvorlagen, die eigene ist dabei.
      const angebot = renderToStaticMarkup(await InvoiceCategoriesPage());
      expect(angebot).toContain(`[${name}]`);
      expect(angebot).not.toContain('[Belege ');

      const typ = `Honorar ${randomUUID().slice(0, 6)}`;
      expect(
        await saveInvoiceCategoryAction({ name: typ, emailTemplateId: vorlage.id, active: true }),
      ).toEqual({ ok: true });
      const category = await owner.invoiceCategory.findFirstOrThrow({
        where: { tenantId, name: typ },
      });
      const erste = await hochladen(clientId, category.id);
      expect(await verschickt(erste.id)).toMatchObject([
        {
          subject: `Honorar ${erste.nummer}`,
          text: 'Betrag 1.234,50 €, fällig 24.6.2026. Gruß Kanzlei Beispiel',
        },
      ]);

      // Deaktiviert oder gelöscht gilt die Standardvorlage.
      await owner.emailTemplate.update({ where: { id: vorlage.id }, data: { active: false } });
      expect((await verschickt(erste.id))[0]!.subject).toBe(`Neue Rechnung ${erste.nummer}`);
      expect(await deleteEmailTemplateAction({ id: vorlage.id })).toEqual({ ok: true });
      expect(
        await owner.invoiceCategory.findUniqueOrThrow({ where: { id: category.id } }),
      ).toMatchObject({ tenantId, emailTemplateId: null });
      const zweite = await hochladen(clientId, category.id);
      expect((await verschickt(zweite.id))[0]!.subject).toBe(`Neue Rechnung ${zweite.nummer}`);
    });

    // Das vorige Image liest den Verweis über den Slug. Nach einem Rückfall darf es
    // keine Vorlage verwenden, die hier abgewählt wurde.
    it('hält den alten Slug-Verweis nur, solange die Zuordnung unverändert ist', async () => {
      const kennung = randomUUID().slice(0, 6);
      const vorlage = await owner.emailTemplate.create({
        data: {
          tenantId,
          name: `Bestand ${kennung}`,
          slug: `invoice-${kennung}`,
          category: 'Rechnung',
          subject: 'x',
          bodyMd: 'x',
        },
      });
      const typ = await owner.invoiceCategory.create({
        data: {
          tenantId,
          name: `Bestand ${kennung}`,
          slug: `bestand-${kennung}`,
          emailTemplateId: vorlage.id,
          emailTemplateSlug: vorlage.slug,
        },
      });
      const speichern = async (emailTemplateId: string | null) => {
        const gelesen = await owner.invoiceCategory.findUniqueOrThrow({ where: { id: typ.id } });
        expect(
          await saveInvoiceCategoryAction({
            id: typ.id,
            expectedRevision: formRevision(invoiceCategoryState(gelesen)),
            name: `${gelesen.name} neu`,
            slug: gelesen.slug,
            emailTemplateId,
            active: true,
          }),
        ).toEqual({ ok: true });
        return owner.invoiceCategory.findUniqueOrThrow({ where: { id: typ.id } });
      };
      expect(await speichern(vorlage.id)).toMatchObject({
        emailTemplateId: vorlage.id,
        emailTemplateSlug: vorlage.slug,
      });
      expect(await speichern(null)).toMatchObject({
        emailTemplateId: null,
        emailTemplateSlug: null,
      });
    });

    it('weist fremde und fachfremde Vorlagen am Rechnungstyp ab', async () => {
      const andere = await owner.tenant.create({
        data: { slug: `rechnungsversand-fremd-${randomUUID()}`, name: 'Andere Kanzlei' },
      });
      const vorlage = (tenant: string, category: string) =>
        owner.emailTemplate.create({
          data: { tenantId: tenant, name: randomUUID(), category, subject: 'x', bodyMd: 'x' },
        });
      for (const { id } of [
        await vorlage(andere.id, 'Rechnung'),
        await vorlage(tenantId, 'FiBu'),
      ]) {
        expect(
          await saveInvoiceCategoryAction({
            name: `Typ ${randomUUID().slice(0, 6)}`,
            emailTemplateId: id,
            active: true,
          }),
        ).toEqual({
          ok: false,
          error: 'Bitte eine E-Mail-Vorlage der Kategorie „Rechnung“ wählen.',
        });
      }
    });

    it('nimmt die angepasste Standardvorlage für beide Rechnungswege', async () => {
      expect(
        await saveEmailTemplateAction({
          id: null,
          slug: 'invoice-sent',
          name: 'Rechnung versendet',
          category: 'Rechnung',
          subject: 'Beleg {{invoice.number}}',
          bodyMd: 'Summe {{invoice.total}} – {{link}}',
          active: true,
        }),
      ).toEqual({ ok: true });
      try {
        const { id: clientId } = await mandant({ kontakte: 1, rechnungsadresse: false });
        const extern = await hochladen(clientId);
        await modul('IN_APP');
        const intern = await versendet(clientId);
        expect((await verschickt(extern.id))[0]).toMatchObject({
          subject: `Beleg ${extern.nummer}`,
          text: expect.stringMatching(/^Summe 1\.234,50 € – https?:\/\/\S+\/portal\/invoices$/),
        });
        expect((await verschickt(intern.id))[0]).toMatchObject({
          subject: `Beleg ${intern.number}`,
          text: expect.stringMatching(/^Summe 119,00 € – https?:\/\/\S+\/portal\/invoices$/),
        });
      } finally {
        await owner.emailTemplate.deleteMany({ where: { tenantId, slug: 'invoice-sent' } });
      }
    });
  });

  describe('Rechnungstyp löschen', () => {
    const typ = async () =>
      (
        await owner.invoiceCategory.create({
          data: { tenantId, name: 'Typ', slug: `typ-${randomUUID().slice(0, 8)}` },
        })
      ).id;

    it.each(['SENT', 'CANCELLED'] as const)(
      'weist das Löschen ab, solange festgeschriebene Rechnungen ihn tragen (%s)',
      async (zielstatus) => {
        const { id: clientId } = await mandant({ kontakte: 0 });
        const categoryId = await typ();
        const rechnung = await entwurf(clientId, { categoryId });
        await owner.invoice.update({ where: { id: rechnung.id }, data: { status: zielstatus } });
        expect(await deleteInvoiceCategoryAction({ id: categoryId })).toEqual({
          ok: false,
          error:
            'Der Rechnungstyp ist in 1 festgeschriebenen Rechnung verwendet und lässt sich nicht löschen. Bitte stattdessen deaktivieren.',
        });
        expect(await owner.invoice.findUniqueOrThrow({ where: { id: rechnung.id } })).toMatchObject(
          { categoryId, status: zielstatus },
        );
      },
    );

    it('löscht einen Typ, der nur an Entwürfen hängt', async () => {
      const { id: clientId } = await mandant({ kontakte: 0 });
      const categoryId = await typ();
      const rechnung = await entwurf(clientId, { categoryId });
      expect(await deleteInvoiceCategoryAction({ id: categoryId })).toEqual({ ok: true });
      expect(await owner.invoice.findUniqueOrThrow({ where: { id: rechnung.id } })).toMatchObject({
        categoryId: null,
      });
    });
  });
});
