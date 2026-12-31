// Fachkatalog: APPT-CLIENT-VISIBILITY-001, ACCESS-TENANT-RLS-001
//
// Die Terminseite des Portals gegen PostgreSQL mit der Portalrolle im Kontext des
// Kontakts: Mandantentermine erscheinen, interne und private Termine desselben
// Mandanten sowie Notizen nicht. Ersetzt sind nur Sitzung, Modulschalter und die
// interaktiven Teile der Seite.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';

const m = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => m.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/settings/portal-module-page', () => ({ requirePortalModulePage: vi.fn() }));
vi.mock('../request-form', () => ({ AppointmentRequestForm: () => null }));
vi.mock('../cancel-request-button', () => ({ CancelRequestButton: () => null }));
vi.mock('../ical-subscribe', () => ({ IcalSubscribe: () => null }));

import { underPortalLayout } from '@/__tests__/portal-layout';
import PortalAppointmentsPage from '../page';

dbSuite('Portal-Termine je Terminart', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let contactId = '';
  let staffId = '';

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `portaltermine-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `termine-${suffix}@example.test`,
          fullName: 'Person Beispiel',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await openPortalFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    contactId = (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          fullName: 'Anna Muster',
          email: `anna-${suffix}@example.test`,
        },
      })
    ).id;
    m.session = { user: { tenantId, clientId, contactId, fullName: 'Anna Muster' } };
  });

  afterAll(async () => {
    await owner.tenant.deleteMany({ where: { id: tenantId } });
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  function appointment(kind: 'CLIENT_MEETING' | 'INTERNAL' | 'PRIVATE', title: string) {
    return owner.appointment.create({
      data: {
        tenantId,
        clientId,
        ownerStaffId: staffId,
        createdByStaff: staffId,
        kind,
        title,
        location: `Ort ${title}`,
        notes: `Notiz ${title}`,
        startsAt: new Date('2099-01-13T09:00:00Z'),
        endsAt: new Date('2099-01-13T10:00:00Z'),
      },
    });
  }

  it('zeigt Mandantentermine ohne Notizen und keine internen oder privaten Termine', async () => {
    await appointment('CLIENT_MEETING', 'Jahresgespräch');
    await appointment('INTERNAL', 'Honorarstreit');
    await appointment('PRIVATE', 'Blocker');

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).toContain('Jahresgespräch');
    expect(html).toContain('Bearbeiter: Person Beispiel');
    expect(html).toContain('Ort Jahresgespräch');
    expect(html).not.toMatch(/Honorarstreit|Blocker/);
    expect(html).not.toContain('Notiz ');
  });

  it('nennt keine Bestätigungszeit mehr, wenn der Termin nachträglich intern wird', async () => {
    const { id } = await appointment('INTERNAL', 'Ursprünglich vereinbart');
    await owner.appointmentRequest.create({
      data: {
        tenantId,
        clientId,
        createdByContact: contactId,
        subject: 'Beratungswunsch',
        proposedSlots: [{ startsAt: '2099-01-13T10:00', endsAt: '2099-01-13T11:00' }],
        acceptedSlot: { startsAt: '2099-01-13T10:00', endsAt: '2099-01-13T11:00' },
        status: 'ACCEPTED',
        acceptedAppointmentId: id,
        decidedByStaff: staffId,
        decidedAt: new Date(),
      },
    });

    const html = renderToStaticMarkup(
      await underPortalLayout(PortalAppointmentsPage({ searchParams: Promise.resolve({}) })),
    );

    expect(html).toContain('Beratungswunsch');
    expect(html).toContain('Termin nicht mehr aktuell');
    expect(html).not.toMatch(/Bestätigt für|Ursprünglich vereinbart/);
  });
});
