// @vitest-environment jsdom
// Fachkatalog: FORM-SCHEMA-SNAPSHOT-001
//
// Formular im Portal, das zwei Kontakte desselben Mandanten gleichzeitig offen
// haben: echte Seite, echte Eingaben, echte Actions gegen PostgreSQL als Rolle
// taxtronik_portal. Entwurf und Abgabe ersetzen alle Antworten; die Angaben des
// anderen Kontakts bleiben trotzdem stehen (Vollprüfung 2026-12-21, S2). Die
// Formularvorlage ist der Rolle verschlossen: Es gilt nur der gespeicherte Stand.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { WorkflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { portal: null as unknown };
});

vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.portal }));
vi.mock('@/server/rate-limit', () => ({
  checkRateLimit: async () => ({ ok: true }),
  checkPortalWriteLimit: async () => ({ ok: true }),
}));
vi.mock('@/server/n8n/portal-events', () => ({ meldePortalEreignis: async () => undefined }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/components/ui/modal', async (original) => ({
  ...(await original<typeof import('@/components/ui/modal')>()),
  confirmDialog: async () => true,
}));

import { ShownClientProvider } from '@/components/shown-client';
import { workflowDbFixture } from '@/server/workflows/__tests__/workflow-db-fixture';
import PortalFormPage from '../[id]/page';

dbSuite('Portal-Formular zweier Kontakte (PostgreSQL)', () => {
  let f!: WorkflowDbFixture;
  let profil!: { clientId: string; contactId: string };
  beforeAll(async () => {
    f = await workflowDbFixture();
    const kontakt = await f.owner.clientContact.findFirstOrThrow({
      where: { clientId: f.clientId },
    });
    profil = { clientId: f.clientId, contactId: kontakt.id };
    m.portal = {
      user: {
        ...profil,
        tenantId: f.tenantId,
        name: kontakt.fullName,
        email: kontakt.email,
      },
    };
  });
  afterEach(cleanup);
  afterAll(async () => {
    await f?.close();
  });

  async function formular() {
    const { id: templateId } = await f.owner.formTemplate.create({
      data: {
        tenantId: f.tenantId,
        name: `Checkliste ${randomUUID()}`,
        createdByStaff: f.staffId,
        fields: {
          create: [
            { position: 0, key: 'adresse', label: 'Adresse', type: 'TEXT' },
            { position: 1, key: 'umsatz', label: 'Umsatz', type: 'MONEY' },
          ],
        },
      },
    });
    const { id } = await f.owner.formSubmission.create({
      data: {
        tenantId: f.tenantId,
        clientId: f.clientId,
        templateId,
        name: 'Checkliste 2026',
        createdByStaff: f.staffId,
      },
    });
    return id;
  }
  const oeffnen = async (id: string) => {
    const seite = await PortalFormPage({ params: Promise.resolve({ id }) });
    const { container } = render(<ShownClientProvider {...profil}>{seite}</ShownClientProvider>);
    // Beide Ansichten stehen in einem Dokument und haben dieselben Feldkennungen.
    const feld = (name: string) =>
      container.querySelector<HTMLInputElement>(
        `[id="${within(container).getByText<HTMLLabelElement>(name).htmlFor}"]`,
      )!;
    return { ...within(container), feld };
  };
  type Ansicht = Awaited<ReturnType<typeof oeffnen>>;
  const setze = (ui: Ansicht, name: string, value: string) => {
    fireEvent.change(ui.feld(name), { target: { value } });
    fireEvent.blur(ui.feld(name));
  };
  const klick = (ui: Ansicht, name: string) =>
    act(async () => {
      fireEvent.click(ui.getByRole('button', { name }));
    });
  const stand = (id: string) =>
    f.owner.formSubmission.findUniqueOrThrow({
      where: { id },
      select: { answers: true, status: true },
    });

  it.each([
    ['Entwurf speichern', 'DRAFT'],
    ['Absenden', 'SUBMITTED'],
  ])('%s überschreibt die inzwischen gespeicherten Angaben nicht', async (knopf, danach) => {
    const id = await formular();
    const erika = await oeffnen(id);
    const max = await oeffnen(id);
    setze(max, 'Umsatz', '1.250,50');
    await klick(max, 'Entwurf speichern');
    await waitFor(async () => expect((await stand(id)).answers).toEqual({ umsatz: 1250.5 }));

    setze(erika, 'Adresse', 'Musterstraße 1');
    await klick(erika, knopf);
    await waitFor(() =>
      expect(erika.getByRole('alert').textContent).toMatch(/inzwischen geändert.*neu laden/),
    );
    expect(await stand(id)).toEqual({ answers: { umsatz: 1250.5 }, status: 'DRAFT' });

    // Nach dem Neuladen gelten beide Angaben.
    const neu = await oeffnen(id);
    setze(neu, 'Adresse', 'Musterstraße 1');
    await klick(neu, knopf);
    await waitFor(async () =>
      expect(await stand(id)).toEqual({
        answers: { adresse: 'Musterstraße 1', umsatz: 1250.5 },
        status: danach,
      }),
    );
  });

  // Ein abgegebenes Formular darf der Kontakt nicht mehr sperren; die Meldung nennt trotzdem die Abgabe.
  it('nennt die Abgabe, wenn der andere Kontakt schon abgesendet hat', async () => {
    const id = await formular();
    const erika = await oeffnen(id);
    const max = await oeffnen(id);
    setze(max, 'Umsatz', '1.250,50');
    await klick(max, 'Absenden');
    await waitFor(async () => expect((await stand(id)).status).toBe('SUBMITTED'));

    setze(erika, 'Adresse', 'Musterstraße 1');
    await klick(erika, 'Entwurf speichern');
    await waitFor(() =>
      expect(erika.getByRole('alert').textContent).toContain('Formular wurde bereits übermittelt.'),
    );
    expect(await stand(id)).toEqual({ answers: { umsatz: 1250.5 }, status: 'SUBMITTED' });
  });

  it('führt den eigenen Stand im offenen Formular weiter', async () => {
    const id = await formular();
    const ui = await oeffnen(id);
    for (const adresse of ['Musterstraße 1', 'Musterstraße 2']) {
      setze(ui, 'Adresse', adresse);
      await klick(ui, 'Entwurf speichern');
      await waitFor(async () => expect((await stand(id)).answers).toEqual({ adresse }));
      expect(ui.queryByRole('alert')).toBeNull();
    }
  });
});
