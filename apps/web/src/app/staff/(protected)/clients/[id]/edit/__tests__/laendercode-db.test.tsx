// @vitest-environment jsdom
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001
//
// Ländercode der Stammdaten gegen PostgreSQL als Rolle taxtronik_app und taxtronik_portal, vom Formular
// der Kanzlei bzw. vom Portal-Antrag bis zum gespeicherten Wert: echte Seiten und
// echte Actions. Ersetzt sind Sitzungen, next/cache, Router und Logger.
//
// Unverändertes Speichern und eine andere Schreibweise sind keine Änderung der
// identifizierten Angaben. Vollprüfung 2026-12-21 (N19, N37).
import { portalmodul } from '@taxtronik/db/testing/zwei-prozesse';
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, portal: null as unknown };
});

vi.mock('@/app/portal/(protected)/stammdaten/page', (laden) => portalmodul(laden));
vi.mock('@/app/portal/(protected)/stammdaten/actions', (laden) => portalmodul(laden));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => m.session,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalStammdatenPage from '@/app/portal/(protected)/stammdaten/page';
import { submitMasterChangeAction } from '@/app/portal/(protected)/stammdaten/actions';
import { xrechnungBuyer } from '@/server/invoicing/archive';
import { decideChangeRequestAction } from '../../change-requests/actions';
import { saveGwgFieldsAction } from '../actions';
import ClientEditPage from '../page';

dbSuite('Ländercode der Stammdaten (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let contactId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    tenantId = (
      await owner.tenant.create({
        data: { slug: `laendercode-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          isProfessional: true,
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  /** Geprüfter, freigegebener Mandant mit Portalkontakt. */
  async function mandant(werte: { countryIso: string | null; postalCode?: string }) {
    clientId = (
      await owner.client.create({
        data: {
          tenantId,
          kind: 'JURPERS',
          name: 'Max Beispiel GmbH',
          street: 'Marktplatz 1',
          postalCode: '10115',
          city: 'Berlin',
          allowActive: false,
          responsibilities: { create: { staffId, role: 'BERUFSTRAEGER' } },
          ...werte,
        },
      })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Person Beispiel',
        },
      })
    ).id;
    m.portal = { user: { tenantId, clientId, contactId, fullName: 'Person Beispiel' } };
  }

  beforeEach(() => mandant({ countryIso: 'DE' }));
  afterEach(cleanup);

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  /** Geöffnete Karte „GwG-relevante Stammdaten“, mit geänderten Feldern abgesendet. */
  async function speichern(werte: Record<string, string> = {}) {
    const { unmount } = render(await ClientEditPage({ params: Promise.resolve({ id: clientId }) }));
    const daten = new FormData(
      screen.getByRole('heading', { name: /^GwG-relevante/ }).closest('form')!,
    );
    unmount();
    for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
    return saveGwgFieldsAction(null, daten);
  }

  const beantragen = (fields: Record<string, string>) =>
    submitMasterChangeAction({ clientId, fields });
  const offenerAntrag = () =>
    owner.clientMasterChangeRequest.findFirstOrThrow({ where: { clientId, status: 'PENDING' } });
  const freigeben = async () =>
    decideChangeRequestAction({
      requestId: (await offenerAntrag()).id,
      clientId,
      approve: true,
    });

  const gespeichert = async () => {
    const client = await owner.client.findUniqueOrThrow({
      where: { id: clientId },
      include: { gwgChecks: { select: { status: true } } },
    });
    return {
      countryIso: client.countryIso,
      postalCode: client.postalCode,
      allowActive: client.allowActive,
      pruefungen: client.gwgChecks.map(({ status }) => status).sort(),
    };
  };
  const GEPRUEFT = { allowActive: true, pruefungen: ['VERIFIED'] };
  const ERNEUT_ZU_PRUEFEN = { allowActive: false, pruefungen: ['DRAFT', 'EXPIRED'] };

  it('lässt die Prüfung bei unverändertem Speichern ohne Land bestehen', async () => {
    await mandant({ countryIso: null });
    expect(await speichern()).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: null, ...GEPRUEFT });
  });

  it('wertet eine andere Schreibweise im Formular der Kanzlei nicht als Änderung', async () => {
    expect(await speichern({ countryIso: ' de' })).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: 'DE', ...GEPRUEFT });
  });

  it('bereinigt einen klein geschriebenen Altbestand ohne erneute Prüfung', async () => {
    await mandant({ countryIso: 'de' });
    expect(await speichern()).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: 'DE', ...GEPRUEFT });
  });

  it('verlangt bei einem anderen Land weiterhin eine neue Prüfung', async () => {
    expect(await speichern({ countryIso: 'at', postalCode: '1010' })).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: 'AT', ...ERNEUT_ZU_PRUEFEN });
  });

  it('lehnt unbekannte Länder und eine geänderte PLZ mit falscher Stellenzahl ab', async () => {
    expect(await speichern({ countryIso: 'zz' })).toMatchObject({
      ok: false,
      fieldErrors: { countryIso: [expect.stringMatching(/Ländercode/)] },
    });
    expect(await speichern({ postalCode: '123' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/5 Ziffern/),
    });
    expect(await gespeichert()).toMatchObject({
      countryIso: 'DE',
      postalCode: '10115',
      ...GEPRUEFT,
    });
  });

  it('blockiert eine unveränderte Alt-PLZ nicht', async () => {
    await mandant({ countryIso: 'DE', postalCode: '123' });
    expect(await speichern({ name: 'Max Beispiel Holding GmbH' })).toMatchObject({ ok: true });
  });

  it('übernimmt „at“ aus dem Portal in Großbuchstaben bis in die Rechnungsdaten', async () => {
    expect(await beantragen({ countryIso: 'at', postalCode: '1010' })).toMatchObject({ ok: true });
    expect((await offenerAntrag()).fields).toEqual({ countryIso: 'AT', postalCode: '1010' });
    expect(await freigeben()).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: 'AT', ...ERNEUT_ZU_PRUEFEN });
  });

  it('normalisiert auch einen vor der Umstellung gestellten Antrag', async () => {
    const alterAntrag = (countryIso: string) =>
      owner.clientMasterChangeRequest.create({
        data: { tenantId, clientId, contactId, status: 'PENDING', fields: { countryIso } },
      });
    await alterAntrag('de');
    expect(await freigeben()).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({ countryIso: 'DE', ...GEPRUEFT });

    await alterAntrag('zz');
    expect(await freigeben()).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Ländercode/),
    });
    expect((await offenerAntrag()).status).toBe('PENDING');
    expect(await gespeichert()).toMatchObject({ countryIso: 'DE', ...GEPRUEFT });
  });

  it('prüft Land und PLZ schon beim Antrag', async () => {
    expect(await beantragen({ countryIso: 'zz' })).toMatchObject({
      ok: false,
      fieldErrors: { 'fields.countryIso': [expect.stringMatching(/Ländercode/)] },
    });
    // Geprüft wird die beantragte PLZ zusammen mit dem gespeicherten Land.
    expect(await beantragen({ postalCode: '123' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/5 Ziffern/),
    });
    expect(await owner.clientMasterChangeRequest.count({ where: { clientId } })).toBe(0);
  });

  it('nimmt aus dem Portal keinen leeren Namen an', async () => {
    expect(await beantragen({ name: '   ' })).toMatchObject({
      ok: false,
      fieldErrors: { 'fields.name': [expect.any(String)] },
    });
    // Ein Antrag von vor dieser Prüfung lässt sich nur ablehnen.
    await owner.clientMasterChangeRequest.create({
      data: { tenantId, clientId, contactId, status: 'PENDING', fields: { name: ' ' } },
    });
    expect(await freigeben()).toMatchObject({ ok: false, error: expect.stringMatching(/Name/) });
    expect((await offenerAntrag()).status).toBe('PENDING');
  });

  it('zeigt im Portal ein fehlendes Land leer und beantragt keine bloße Schreibweise', async () => {
    await mandant({ countryIso: null });
    const { unmount } = render(
      await underPortalLayout(PortalStammdatenPage({ searchParams: Promise.resolve({}) })),
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Land/).value).toBe('');
    unmount();

    await mandant({ countryIso: 'DE' });
    render(await underPortalLayout(PortalStammdatenPage({ searchParams: Promise.resolve({}) })));
    fireEvent.change(screen.getByLabelText(/^Land/), { target: { value: 'de' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Änderung einreichen/ })[0]!);
    await waitFor(() => expect(screen.getByText('Keine Änderungen vorgenommen.')).toBeTruthy());
    expect(await owner.clientMasterChangeRequest.count({ where: { clientId } })).toBe(0);
  });

  it('gibt einen klein geschriebenen Altbestand in der E-Rechnung groß aus', () => {
    const kaeufer = { name: 'Max Beispiel GmbH', street: null, postalCode: null, city: null };
    const land = (countryIso: string | null) =>
      xrechnungBuyer({ ...kaeufer, countryIso, vatId: null, invoiceEmail: null }).countryIso;
    expect([land('at'), land('de'), land(null)]).toEqual(['AT', 'DE', 'DE']);
  });
});
