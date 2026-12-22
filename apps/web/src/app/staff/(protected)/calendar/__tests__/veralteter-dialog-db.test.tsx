// @vitest-environment jsdom
// Fachkatalog: MAIL-OUTBOX-001, APPT-CLIENT-VISIBILITY-001
//
// Termindialog gegen PostgreSQL als Rolle taxtronik_app: echte Kalenderseite,
// echter Dialog, echte Actions. Ein Dialog mit einem überholten Stand setzt eine
// Verschiebung nicht zurück und erzeugt keine Mandantenmail mit der alten Zeit.
// Ersetzt sind Sitzung, Modulschalter, next/cache, Router, Logger und der
// Anstoß des Mail-Workers.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown, refresh: vi.fn() };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/settings/module-page', () => ({
  requireModulePage: async () => ({ taxNotices: false, appointments: true }),
}));
vi.mock('@/server/mail/outbox', async (original) => ({
  ...(await original<typeof import('@/server/mail/outbox')>()),
  kickMailOutboxDelivery: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: m.refresh, push: vi.fn() }),
}));
vi.mock('../new-appointment-dialog', () => ({ NewAppointmentDialog: () => null }));
vi.mock('../appointment-mails', () => ({ AppointmentMails: () => null }));

import CalendarPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Überholter Termindialog (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  let appointmentId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `termindialog-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'unused',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    clientId = (
      await owner.client.create({
        data: {
          tenantId,
          kind: 'JURPERS',
          name: 'Max Beispiel GmbH',
          contacts: {
            create: { tenantId, fullName: 'Anna Muster', email: `${randomUUID()}@example.test` },
          },
        },
      })
    ).id;
  });

  beforeEach(async () => {
    m.refresh.mockReset();
    await owner.mailOutbox.deleteMany({ where: { tenantId } });
    await owner.appointment.deleteMany({ where: { tenantId } });
    appointmentId = (
      await owner.appointment.create({
        data: {
          tenantId,
          clientId,
          ownerStaffId: staffId,
          createdByStaff: staffId,
          title: 'Jahresgespräch',
          startsAt: new Date('2027-01-20T09:00:00Z'), // 10:00 Berlin
          endsAt: new Date('2027-01-20T10:00:00Z'),
        },
      })
    ).id;
  });

  afterEach(cleanup);

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  /** Kalender im Browser einer Person; mehrere Aufrufe sind mehrere Fenster. */
  async function kalender() {
    const seite = await CalendarPage({ searchParams: Promise.resolve({ month: '2027-01' }) });
    const { container } = render(seite);
    return {
      termin: () => within(container).getByRole('button', { name: /Jahresgespräch/ }),
    };
  }

  async function dialog(fenster: Awaited<ReturnType<typeof kalender>>) {
    fireEvent.click(fenster.termin());
    return within(await screen.findByRole('dialog'));
  }

  type Dialog = Awaited<ReturnType<typeof dialog>>;
  const setze = (d: Dialog, label: RegExp, value: string) =>
    fireEvent.change(d.getByLabelText(label), { target: { value } });
  const speichern = (d: Dialog) => fireEvent.click(d.getByRole('button', { name: 'Speichern' }));
  const geschlossen = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  async function verschiebe(fenster: Awaited<ReturnType<typeof kalender>>) {
    const d = await dialog(fenster);
    setze(d, /^Beginn|^Start|^Von/, '2027-01-20T14:00');
    setze(d, /^Ende|^Bis/, '2027-01-20T15:00');
    speichern(d);
    await geschlossen();
  }

  const gespeichert = () =>
    owner.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      select: { startsAt: true, notes: true, status: true },
    });
  const mails = () => owner.mailOutbox.count({ where: { tenantId } });

  // Vollprüfung 2026-12-21 (M14).
  it('setzt eine Verschiebung nicht zurück und mailt nicht die alte Zeit', async () => {
    const [a, b] = [await kalender(), await kalender()];
    await verschiebe(b);
    expect(await mails()).toBe(1);

    const d = await dialog(a);
    setze(d, /^Notiz/, 'Unterlagen mitbringen');
    speichern(d);
    const meldung = await d.findByRole('alert');
    expect(meldung.textContent).toContain('Der Termin wurde inzwischen geändert');
    // Neuer Stand in Kanzleizeit.
    expect(meldung.textContent).toContain('20.01.27, 14:00');
    expect(d.getByLabelText<HTMLTextAreaElement>(/^Notiz/).value).toBe('Unterlagen mitbringen');

    expect(await gespeichert()).toEqual({
      startsAt: new Date('2027-01-20T13:00:00Z'),
      notes: null,
      status: 'PLANNED',
    });
    expect(await mails()).toBe(1);

    // Nach dem Schließen lädt der Kalender den neuen Stand; damit gelingt die Notiz.
    m.refresh.mockReset();
    fireEvent.click(d.getByRole('button', { name: 'Abbrechen' }));
    await geschlossen();
    expect(m.refresh).toHaveBeenCalledTimes(1);
    cleanup();
    const neu = await dialog(await kalender());
    setze(neu, /^Notiz/, 'Unterlagen mitbringen');
    speichern(neu);
    await geschlossen();
    expect(await gespeichert()).toEqual({
      startsAt: new Date('2027-01-20T13:00:00Z'),
      notes: 'Unterlagen mitbringen',
      status: 'PLANNED',
    });
    // Nur die Notiz geändert: nichts mitzuteilen.
    expect(await mails()).toBe(1);
  });

  it('sagt keinen inzwischen verschobenen Termin ab', async () => {
    const [a, b] = [await kalender(), await kalender()];
    await verschiebe(b);

    const d = await dialog(a);
    fireEvent.click(d.getByRole('button', { name: 'Absage bestätigen', hidden: true }));
    expect((await d.findByRole('alert', { hidden: true })).textContent).toContain(
      'Der Termin wurde inzwischen geändert',
    );
    expect((await gespeichert()).status).toBe('PLANNED');
    expect(await mails()).toBe(1);
  });
});
