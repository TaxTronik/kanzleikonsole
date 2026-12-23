// Fachkatalog: DOC-PORTAL-SHARING-001
//
// Steuererklärung von der Freigabe bis zum Abruf im Portal gegen PostgreSQL als
// Rolle taxtronik_app: echte Actions, Kanzlei- und Portalseite und die echte
// Download-Route. Ersetzt sind Sitzungen, next/cache, das Limit und das Lesen der
// Bytes aus dem Object Store.
//
// Belegt: Die Freigabe der Erklärung gibt das PDF nicht mit frei. Die Kanzlei
// erfährt das beim Freigeben, und das Portal verlinkt ein PDF genau dann, wenn
// die Route es ausliefert (Berechnung und Bescheid).
import { randomUUID } from 'node:crypto';
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const m = vi.hoisted(() => ({ staff: null as unknown, portal: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.staff }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => m.staff,
}));
vi.mock('@/server/settings/module-page', () => ({ requireModulePage: async () => undefined }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkPortalReadLimit: async () => ({ ok: true, remaining: 1, retryAfter: 0 }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@taxtronik/storage', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  streamVerifiedObject: vi.fn(async () => ({
    body: new Blob(['%PDF-1.7']).stream(),
    contentType: 'application/pdf',
    contentLength: 8,
  })),
}));

import { GET as portalDownload } from '@/app/api/portal/documents/[id]/download/route';
import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalSteuerPage from '@/app/portal/(protected)/steuer/page';
import { setDocumentShareAction } from '@/app/staff/(protected)/documents/actions';
import { betragOptional } from '@/server/actions/betrag-schema';
import ClientNoticesPage from '../../page';
import { saveTaxFilingAction, shareTaxFilingAction } from '../actions';
import { FilingsSection } from '../filings-section';

type Formularstand = ComponentProps<typeof FilingsSection>['filings'][number];
type Eingabe = Parameters<typeof saveTaxFilingAction>[0];

// B-02: lokal per FILING_SHARE_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env['FILING_SHARE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'FILING_SHARE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

const HINWEIS = /Berechnungs-PDF ist noch nicht freigegeben/;

(enabled ? describe : describe.skip)('Steuererklärung im Portal (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let jahr = 2000;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `erklaerung-${randomUUID()}`, name: 'Erklärungsfreigabe' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false },
      })
    ).id;
    // Dokumente brauchen einen aktiven Mandanten (GwG-Schranke).
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    const contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          fullName: 'Max Beispiel',
          email: `${randomUUID()}@example.test`,
        },
      })
    ).id;
    m.staff = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    m.portal = { user: { tenantId, contactId, clientId, fullName: 'Max Beispiel' } };
  });

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  async function pdf(title: string): Promise<string> {
    const document = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title,
        classification: 'GOBD_TAX',
        mimeType: 'application/pdf',
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'gobd',
            storageKey: `tenants/${tenantId}/${randomUUID()}.pdf`,
            sha256: Buffer.alloc(32, 1),
            sizeBytes: 8n,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            createdById: staffId,
          },
        },
      },
    });
    return document.id;
  }

  const erklaerung = (documentId: string | null) =>
    owner.taxFiling.create({
      data: {
        tenantId,
        clientId,
        kind: 'EST',
        period: String(++jahr),
        documentId,
        createdByStaff: staffId,
      },
    });

  const abruf = async (documentId: string) =>
    (
      await portalDownload(new NextRequest(`http://localhost/api/portal/documents/${documentId}`), {
        params: Promise.resolve({ id: documentId }),
      })
    ).status;
  const portalLink = async (documentId: string) =>
    renderToStaticMarkup(await underPortalLayout(PortalSteuerPage())).includes(
      `/api/portal/documents/${documentId}/download`,
    );
  const kanzleiseite = async () =>
    renderToStaticMarkup(await ClientNoticesPage({ params: Promise.resolve({ id: clientId }) }));

  /** Die Erklärung, wie die Kanzleiseite sie dem Bearbeitungsformular übergibt. */
  async function formularstand(filingId: string): Promise<Formularstand> {
    const suche = (knoten: ReactNode): Formularstand[] =>
      Children.toArray(knoten).flatMap((k) =>
        !isValidElement<{ children?: ReactNode; filings?: Formularstand[] }>(k)
          ? []
          : k.type === FilingsSection
            ? k.props.filings!
            : suche(k.props.children),
      );
    return suche(await ClientNoticesPage({ params: Promise.resolve({ id: clientId }) })).find(
      (f) => f.id === filingId,
    )!;
  }

  it('verlinkt die Berechnung erst nach der eigenen Dokumentfreigabe und weist die Kanzlei darauf hin', async () => {
    const documentId = await pdf('Berechnung.pdf');
    const filing = await erklaerung(documentId);

    const freigabe = await shareTaxFilingAction({ filingId: filing.id, clientId, share: true });
    expect(freigabe).toMatchObject({ ok: true, hinweis: expect.stringMatching(HINWEIS) });
    expect(
      (await owner.document.findUniqueOrThrow({ where: { id: documentId } })).sharedWithClientAt,
    ).toBeNull();
    expect(await portalLink(documentId)).toBe(false);
    expect(await abruf(documentId)).toBe(404);
    expect(await kanzleiseite()).toContain('PDF nicht freigegeben');

    expect(await setDocumentShareAction({ documentId, share: true })).toEqual({ ok: true });
    expect(await portalLink(documentId)).toBe(true);
    expect(await abruf(documentId)).toBe(200);
    expect(await kanzleiseite()).not.toContain('PDF nicht freigegeben');
    // Mit freigegebenem oder ohne PDF gibt es nichts zu melden.
    expect(await shareTaxFilingAction({ filingId: filing.id, clientId, share: true })).toEqual({
      ok: true,
    });
    expect(await shareTaxFilingAction({ filingId: filing.id, clientId, share: false })).toEqual({
      ok: true,
    });
    const ohnePdf = await erklaerung(null);
    expect(await shareTaxFilingAction({ filingId: ohnePdf.id, clientId, share: true })).toEqual({
      ok: true,
    });
  });

  it('zeigt Berechnung und Bescheid nur, wenn die Route das Dokument ausliefert', async () => {
    const filingPdf = await pdf('Berechnung.pdf');
    const noticePdf = await pdf('Bescheid.pdf');
    const filing = await erklaerung(filingPdf);
    await owner.taxFiling.update({ where: { id: filing.id }, data: { sharedWithClient: true } });
    await owner.taxNotice.create({
      data: {
        tenantId,
        clientId,
        kind: 'EST',
        period: filing.period,
        noticeDate: new Date('2026-11-25T00:00:00.000Z'),
        status: 'GEPRUEFT',
        filingId: filing.id,
        documentId: noticePdf,
        createdByStaff: staffId,
      },
    });
    const zustaende = [
      { fall: 'nicht freigegeben', shared: null, deletedAt: null, scan: 'CLEAN', ab: 404 },
      { fall: 'freigegeben', shared: new Date(), deletedAt: null, scan: 'CLEAN', ab: 200 },
      { fall: 'gelöscht', shared: new Date(), deletedAt: new Date(), scan: 'CLEAN', ab: 404 },
      { fall: 'Prüfung läuft', shared: new Date(), deletedAt: null, scan: 'PENDING', ab: 404 },
    ] as const;
    for (const documentId of [filingPdf, noticePdf]) {
      for (const { fall, shared, deletedAt, scan, ab } of zustaende) {
        await owner.document.update({
          where: { id: documentId },
          data: { sharedWithClientAt: shared, deletedAt },
        });
        await owner.documentVersion.updateMany({
          where: { documentId },
          data: { scanStatus: scan, scanCompletedAt: scan === 'CLEAN' ? new Date() : null },
        });
        expect(await abruf(documentId), fall).toBe(ab);
        expect(await portalLink(documentId), fall).toBe(ab === 200);
      }
    }
  });

  // Vollprüfung 2026-12-21 (M84): Die Oberfläche sperrt Steuerart und Zeitraum
  // einer gespeicherten Erklärung; der Server übernimmt sie auch nicht.
  it('ändert Steuerart und Zeitraum einer gespeicherten Erklärung nicht', async () => {
    const filing = await erklaerung(null);
    const eingabe = {
      expectedRevision: (await formularstand(filing.id)).revision,
      filingId: filing.id,
      clientId,
      kind: 'KST' as const,
      period: '1999',
      filingDate: '2026-05-31',
      expectedAssessed: '9.000,00',
      expectedPrepaid: '',
      expectedRefund: '',
      expectedPay: '',
      clientNote: null,
      internalNote: null,
    };
    expect(await saveTaxFilingAction(eingabe)).toEqual({ ok: true, id: filing.id });
    const danach = await owner.taxFiling.findUniqueOrThrow({ where: { id: filing.id } });
    expect(danach).toMatchObject({ kind: 'EST', period: filing.period });
    expect(danach.expectedAssessed?.toFixed(2)).toBe('9000.00');
    const [eintrag] = await owner.auditLog.findMany({
      where: { tenantId, resourceId: filing.id, action: 'tax_filing.update' },
    });
    expect(eintrag?.after).toMatchObject({ kind: 'EST', period: filing.period });
  });

  // Schlussprüfung 2026-12-22: Das Formular ersetzt Beträge und Notizen auf einmal.
  // Ein früher geöffnetes darf den Stand einer anderen Person nicht zurücksetzen.
  describe('zwei Personen an derselben Erklärung', () => {
    const KONFLIKT = {
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringMatching(/^Die Angaben der Steuererklärung wurden inzwischen geändert\./),
    };
    let zweite: unknown;
    beforeAll(async () => {
      const person = await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Ben Beispiel',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      });
      zweite = { user: { tenantId, staffId: person.id, roles: ['ADMIN'], permissions: [] } };
    });
    const als = async <T>(sitzung: unknown, tun: () => Promise<T>): Promise<T> => {
      const vorher = m.staff;
      m.staff = sitzung;
      try {
        return await tun();
      } finally {
        m.staff = vorher;
      }
    };
    const eingabe = (f: Formularstand, werte: Partial<Eingabe>): Eingabe => ({
      filingId: f.id,
      expectedRevision: f.revision,
      clientId,
      kind: 'EST',
      period: f.period,
      filingDate: null,
      expectedAssessed: f.expectedAssessed,
      expectedPrepaid: f.expectedPrepaid,
      expectedRefund: f.expectedRefund,
      expectedPay: f.expectedPay,
      clientNote: f.clientNote,
      internalNote: f.internalNote,
      ...werte,
    });
    const gespeichert = async (id: string) => {
      const f = await owner.taxFiling.findUniqueOrThrow({ where: { id } });
      return [f.expectedAssessed?.toFixed(2) ?? null, f.clientNote, f.internalNote, f.documentId];
    };

    it('weist das ältere Formular ab, mit und ohne PDF, und lässt den neueren Stand stehen', async () => {
      const filing = await erklaerung(null);
      const alt = await formularstand(filing.id);
      expect(
        await als(zweite, () =>
          saveTaxFilingAction(
            eingabe(alt, { expectedAssessed: '4.000,00', clientNote: 'Bitte 500 € zurücklegen.' }),
          ),
        ),
      ).toEqual({ ok: true, id: filing.id });
      const stand = await gespeichert(filing.id);
      expect(stand).toEqual(['4000.00', 'Bitte 500 € zurücklegen.', null, null]);

      const veraltet = eingabe(alt, { internalNote: 'Beleg fehlt' });
      expect(await saveTaxFilingAction(veraltet)).toEqual(KONFLIKT);
      const upload = new FormData();
      upload.set('pdf', new File(['%PDF-1.7'], 'Berechnung.pdf', { type: 'application/pdf' }));
      const dokumente = await owner.document.count({ where: { tenantId } });
      expect(await saveTaxFilingAction(veraltet, upload)).toEqual(KONFLIKT);
      expect(await owner.document.count({ where: { tenantId } })).toBe(dokumente);
      expect(await saveTaxFilingAction({ ...veraltet, expectedRevision: undefined })).toEqual(
        KONFLIKT,
      );
      expect(await gespeichert(filing.id)).toEqual(stand);

      // Mit neu geladenem Stand bleibt die fremde Notiz erhalten.
      const neu = await formularstand(filing.id);
      expect(await saveTaxFilingAction(eingabe(neu, { internalNote: 'Beleg fehlt' }))).toEqual({
        ok: true,
        id: filing.id,
      });
      expect(await gespeichert(filing.id)).toEqual([
        '4000.00',
        'Bitte 500 € zurücklegen.',
        'Beleg fehlt',
        null,
      ]);
    });

    it('nimmt von zwei gleichzeitigen Speicherungen genau eine an', async () => {
      const filing = await erklaerung(null);
      const stand = await formularstand(filing.id);
      const ergebnisse = await Promise.all(
        ['100,00', '200,00', '300,00'].map((betrag) =>
          saveTaxFilingAction(eingabe(stand, { expectedAssessed: betrag })),
        ),
      );
      expect(ergebnisse.filter((r) => r.ok)).toHaveLength(1);
      expect(ergebnisse.filter((r) => !r.ok)).toEqual([KONFLIKT, KONFLIKT]);
    });

    it('hält eine Freigabe zwischen Laden und Speichern nicht für eine Änderung der Angaben', async () => {
      const filing = await erklaerung(null);
      const stand = await formularstand(filing.id);
      await shareTaxFilingAction({ filingId: filing.id, clientId, share: true });
      expect(await saveTaxFilingAction(eingabe(stand, { expectedPay: '20,00' }))).toMatchObject({
        ok: true,
      });
    });
  });

  // Vollprüfung 2026-12-21 (N32): Saldo im Portal = Erstattung minus Nachzahlung.
  it.each([
    [0, 500, '-500,00', 'text-red-700'],
    [null, 500, '-500,00', 'text-red-700'],
    [500, null, '500,00', 'text-emerald-700'],
  ])(
    'zeigt bei Erstattung %s und Nachzahlung %s den Saldo %s',
    async (refund, pay, saldo, farbe) => {
      await owner.taxFiling.updateMany({ where: { tenantId }, data: { sharedWithClient: false } });
      const filing = await erklaerung(null);
      await owner.taxFiling.update({
        where: { id: filing.id },
        data: { expectedRefund: refund, expectedPay: pay, sharedWithClient: true },
      });
      const html = renderToStaticMarkup(await underPortalLayout(PortalSteuerPage()));
      const zeile = /<div class="text-sm font-medium ([^"]+)">Saldo: ([^<]*?)\s*€<\/div>/u.exec(
        html,
      );
      expect(zeile?.[2]).toBe(saldo);
      expect(zeile?.[1]).toBe(farbe);
    },
  );

  // Schlussprüfung 2026-12-22: Die Kanzlei erfasst zum Bescheid einen Betrag mit
  // Vorzeichen (negativ = Erstattung); refundAmount steht nur im Altbestand.
  const GRUEN = 'font-medium text-emerald-700';
  const ROT = 'font-medium text-red-700';
  const NEUTRAL = 'font-medium text-primary';
  it.each([
    ['-500,00', null, ['500,00 €', GRUEN], ['—', NEUTRAL]],
    ['500,00', null, ['—', NEUTRAL], ['500,00 €', ROT]],
    ['0,00', null, ['—', NEUTRAL], ['0,00 €', NEUTRAL]],
    ['', null, ['—', NEUTRAL], ['—', NEUTRAL]],
    ['', 250, ['250,00 €', GRUEN], ['—', NEUTRAL]],
  ])(
    'zeigt zum Bescheid mit Betrag „%s“ und Altwert %s Erstattung %j und Nachzahlung %j',
    async (eingabe, altwert, erstattung, nachzahlung) => {
      await owner.taxFiling.updateMany({ where: { tenantId }, data: { sharedWithClient: false } });
      const filing = await erklaerung(null);
      await owner.taxFiling.update({
        where: { id: filing.id },
        data: { sharedWithClient: true, expectedRefund: 0, expectedPay: 0 },
      });
      await owner.taxNotice.create({
        data: {
          tenantId,
          clientId,
          kind: 'EST',
          period: filing.period,
          noticeDate: new Date('2026-11-25T00:00:00.000Z'),
          status: 'GEPRUEFT',
          filingId: filing.id,
          payAmount: betragOptional().parse(eingabe),
          refundAmount: altwert,
          createdByStaff: staffId,
        },
      });
      const html = renderToStaticMarkup(await underPortalLayout(PortalSteuerPage()));
      const felder = new Map(
        [...html.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd class="([^"]*)">([^<]*)<\/dd>/gu)].map(
          ([, name, farbe, wert]) => [name!, [wert!.replace(/\s/gu, ' '), farbe!]],
        ),
      );
      expect(felder.get('Erstattung')).toEqual(erstattung);
      expect(felder.get('Nachzahlung')).toEqual(nachzahlung);
      // „0,00 €“ in der Erklärung ist weder Erstattung noch Nachzahlung.
      expect(felder.get('Erwartete Erstattung')).toEqual(['0,00 €', NEUTRAL]);
      expect(felder.get('Erwartete Nachzahlung')).toEqual(['0,00 €', NEUTRAL]);
      expect(html).toMatch(/<div class="text-sm font-medium text-primary">Saldo: 0,00\s*€<\/div>/u);
    },
  );
});
