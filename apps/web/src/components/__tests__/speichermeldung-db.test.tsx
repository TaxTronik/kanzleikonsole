// @vitest-environment jsdom
// Zusatz zur Vollprüfung 2026-12-21: Die Meldung „gespeichert“ bleibt stehen, wenn
// die Seite das Formular mit dem gespeicherten Stand neu aufbaut. Echte Seiten und
// Actions gegen PostgreSQL (Rolle taxtronik_app); ersetzt sind Sitzung, next/cache,
// Router und Logger. Struktureditor und Steuerdaten prüfen
// mandatsorganisation-db.test.tsx und stammdaten-db.test.tsx.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxDbFixture,
  staffSessionOf,
  type InboxDbFixture,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, ziel: null as string | null };
});
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => h.session,
}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => '/staff/client-assistance',
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
    replace: (href: string) => void (h.ziel = href),
  }),
}));
// Eigener Datenlader der Beteiligungsstruktur; für die Meldung ohne Bedeutung.
vi.mock('@/components/mandate-expansion/gwg-structure-panel', () => ({
  GwgStructurePanel: () => null,
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import {
  archiveAction,
  reimportAction,
  saveAction,
} from '@/app/staff/(protected)/client-assistance/actions';
import GwgPage from '@/app/staff/(protected)/clients/[id]/gwg/page';
import { AssistancePage } from '../client-assistance/assistance-page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

(enabled ? describe : describe.skip)('Speichermeldung nach dem Neuaufbau (PostgreSQL)', () => {
  let f: InboxDbFixture;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    f = await createInboxDbFixture(owner);
    await owner.tenantSetting.create({
      data: { tenantId: f.tenantId, key: 'modules', value: { expenseAssistance: true } },
    });
    h.session = staffSessionOf(f.tenantId, f.adminId, 'ADMIN');
  });
  beforeEach(() => void (h.ziel = null));
  afterEach(cleanup);

  describe('Mandantenhilfe', () => {
    const MELDUNG = /^Gespeichert\. Die Übersicht/;
    const seite = (search: Record<string, string> = {}) =>
      AssistancePage({
        surface: 'staff',
        search: { clientId: f.clientId, kind: 'EIGENBELEG', ...search },
        saveAction,
        archiveAction,
        reimportAction,
      });
    const speichern = (zweck: string) => {
      fireEvent.change(screen.getByLabelText(/^Geschäftsvorfall/), { target: { value: zweck } });
      fireEvent.click(screen.getByRole('button', { name: /^Entwurf/ }));
    };

    it('bleibt nach der Neuanlage und nach dem Bearbeiten stehen', async () => {
      const { rerender } = render(await seite());
      speichern('Parkgebühr');
      await waitFor(() => expect(h.ziel).not.toBeNull());
      const id = new URL(h.ziel!, 'https://example.test').searchParams.get('id')!;
      expect(await owner.clientAssistanceCase.count({ where: { id, revision: 1 } })).toBe(1);
      rerender(await seite({ id }));
      expect(screen.getByLabelText<HTMLInputElement>(/^Geschäftsvorfall/).value).toBe('Parkgebühr');
      expect(screen.getByText(MELDUNG)).toBeTruthy();

      speichern('Parkgebühr Messe');
      await waitFor(async () =>
        expect(await owner.clientAssistanceCase.count({ where: { id, revision: 2 } })).toBe(1),
      );
      rerender(await seite({ id }));
      expect(await screen.findByText(MELDUNG)).toBeTruthy();

      // Weder ein neuer Vorgang noch die spätere Rückkehr zeigt sie weiter.
      rerender(await seite());
      expect(screen.queryByText(MELDUNG)).toBeNull();
      rerender(await seite({ id }));
      expect(screen.queryByText(MELDUNG)).toBeNull();
    });
  });

  it('GwG-Rechtsträger: bleibt nach dem Speichern stehen', async () => {
    const client = await owner.client.create({
      data: {
        tenantId: f.tenantId,
        kind: 'JURPERS',
        name: 'Max Beispiel GmbH',
        gwgChecks: {
          create: {
            tenantId: f.tenantId,
            status: 'DRAFT',
            representatives: { create: { fullName: 'Anna Muster', position: 0 } },
          },
        },
      },
      select: { id: true },
    });
    const seite = () =>
      GwgPage({ params: Promise.resolve({ id: client.id }), searchParams: Promise.resolve({}) });
    const { rerender } = render(await seite());
    const nummer = `HRB ${randomUUID().slice(0, 8)}`;
    for (const [label, wert] of [
      [/^Rechtsform/, 'GmbH'],
      [/^Registernummer/, nummer],
      [/Registergericht$/, 'Amtsgericht Beispiel'],
      [/^Eigentums- und Kontrollstruktur/, 'Alleinige Gesellschafterin: Anna Muster'],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value: wert } });
    fireEvent.click(screen.getByRole('button', { name: /Rechtsträger-Angaben speichern/ }));
    await screen.findByText(/^Rechtsträger-Angaben gespeichert/);
    rerender(await seite());
    expect(screen.getByLabelText<HTMLInputElement>(/^Registernummer/).value).toBe(nummer);
    expect(screen.getByText(/^Rechtsträger-Angaben gespeichert/)).toBeTruthy();
  });
});
