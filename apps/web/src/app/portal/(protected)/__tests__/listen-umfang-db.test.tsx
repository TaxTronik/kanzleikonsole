// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-FEEDBACK-001
//
// Umfang der Portallisten gegen PostgreSQL mit der App-Rolle im Kontext des Kontakts:
// Offenes steht vor Erledigtem und fehlt nie, Älteres bleibt über die Seitennavigation
// erreichbar. Ersetzt sind Sitzung und Browserteile.
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const h = vi.hoisted(() => ({ session: null as unknown }));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('../appointments/request-form', () => ({ AppointmentRequestForm: () => null }));
vi.mock('../appointments/ical-subscribe', () => ({ IcalSubscribe: () => null }));

import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { underPortalLayout } from '@/__tests__/portal-layout';
import AppointmentsPage from '../appointments/page';
import HandoversPage from '../handovers/page';
import InteractionsPage from '../interactions/page';
import StammdatenPage from '../stammdaten/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Suche = Record<string, string | undefined>;
type Seite = (props: { searchParams: Promise<Suche> }) => Promise<ReactNode>;

const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));
const reihe = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => i);

(enabled ? describe : describe.skip)('Umfang der Portallisten', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let staffId = '';
  let contactId = '';
  let basis!: { tenantId: string; clientId: string };

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    const { id: tenantId } = await owner.tenant.create({
      data: { slug: `portallisten-${suffix}`, name: 'Kanzlei Beispiel' },
    });
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: { appointments: true, handovers: true, workflows: true, feedbackSurveys: true },
      },
    });
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `listen-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
    });
    basis = { tenantId, clientId };
    contactId = (
      await owner.clientContact.create({
        data: { ...basis, fullName: 'Max Beispiel', email: `max-${suffix}@example.test` },
      })
    ).id;
    h.session = { user: { ...basis, contactId, fullName: 'Max Beispiel' } };
  });
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  const zeige = async (Page: unknown, suche: Suche = {}) =>
    renderToStaticMarkup(
      await underPortalLayout((Page as Seite)({ searchParams: Promise.resolve(suche) })),
    );

  it('Termine: alte offene Anfrage zuerst, entschiedene über alle Seiten', async () => {
    await owner.appointmentRequest.createMany({
      data: reihe(31).map((i) => ({
        ...basis,
        subject: `Anliegen ${nummer(i)}`,
        proposedSlots: [],
        createdByContact: contactId,
        createdAt: minute(i),
        ...(i === 0
          ? {}
          : { status: 'REJECTED' as const, decidedByStaff: staffId, decidedAt: minute(i) }),
      })),
    });

    const anliegen = (html: string) => html.match(/Anliegen \d{3}/g) ?? [];
    const erste = await zeige(AppointmentsPage);
    expect(anliegen(erste).slice(0, 2)).toEqual(['Anliegen 001', 'Anliegen 031']);
    expect(erste).toContain('1–25 von 31');
    const zweite = await zeige(AppointmentsPage, { page: '2' });
    expect(new Set([...anliegen(erste), ...anliegen(zweite)]).size).toBe(31);
  });

  it('Hinterlegte Unterlagen: vollständige Zahlen, Abgeholtes geblättert', async () => {
    await owner.clientHandover.createMany({
      data: reihe(130).map((i) => ({
        ...basis,
        label: `Ordner ${nummer(i)}`,
        createdByStaff: staffId,
        receivedAt: minute(i),
        ...(i < 101
          ? { status: 'RECEIVED' as const }
          : i === 101
            ? { status: 'READY' as const, readyAt: minute(i) }
            : { status: 'PICKED_UP' as const, pickedUpAt: minute(i) }),
      })),
    });

    const ordner = (html: string) => html.match(/Ordner \d{3}/g) ?? [];
    const erste = await zeige(HandoversPage);
    expect(erste).toContain('In Bearbeitung (101)');
    expect(erste).toContain('Bereit zur Abholung (1)');
    expect(erste).toContain('28 bereits abgeholt');
    expect(erste).toContain('1–25 von 28');
    expect(erste).not.toMatch(/<details[^>]* open/);
    const zweite = await zeige(HandoversPage, { page: '2', abgeholt: '1' });
    expect(zweite).toMatch(/<details[^>]* open/);
    expect(new Set([...ordner(erste), ...ordner(zweite)]).size).toBe(130);
  });

  it('Rückmeldungen: offene Anfrage vor jüngeren beantworteten', async () => {
    const anfragen = reihe(101).map((i) => ({
      ...basis,
      id: randomUUID(),
      title: `Rückmeldung ${nummer(i)}`,
      description: 'x',
      createdByStaff: staffId,
    }));
    // Gegenstand ist die Liste: Anfragen ohne GwG-Freigabe und Abschlussweg anlegen.
    await ohneSchutztrigger(async (tx) => {
      await tx.request.createMany({ data: anfragen });
      await tx.clientInteraction.createMany({
        data: anfragen.map(({ id: requestId }, i) => ({
          ...basis,
          contactId,
          requestId,
          kind: 'FEEDBACK',
          sourceId: randomUUID(),
          snapshot: {},
          expiresAt: new Date('2099-01-01'),
          createdByStaff: staffId,
          createdAt: minute(i),
          // Die zweitälteste ist abgelaufen und damit nicht mehr offen.
          ...(i === 1 ? { expiresAt: new Date('2026-02-01') } : {}),
          ...(i > 1
            ? {
                status: 'RESPONDED',
                response: '4',
                respondedAt: minute(i),
                message: `Antwort ${nummer(i)}`,
              }
            : {}),
        })),
      });
    });

    const erste = await zeige(InteractionsPage);
    const [ersteAnfrage, zweiteAnfrage] = erste.split('<section').slice(1);
    expect(ersteAnfrage).toContain('Antwort verbindlich übermitteln');
    expect(zweiteAnfrage).toContain('Antwort 101');
    expect(erste).toContain('1–25 von 101');
    const letzte = await zeige(InteractionsPage, { page: '5' });
    expect(letzte).toContain('Antwortzeitraum beendet');
  });

  it('Stammdaten: laufender Antrag sperrt auch hinter 20 jüngeren, Verlauf geblättert', async () => {
    await owner.clientMasterChangeRequest.createMany({
      data: reihe(30).map((i) => ({
        ...basis,
        contactId,
        fields: { city: 'Musterstadt' },
        createdAt: minute(i),
        ...(i === 0
          ? {}
          : {
              status: 'REJECTED' as const,
              decidedBy: staffId,
              decidedAt: minute(i),
              decisionNote: `Vermerk ${nummer(i)}`,
            }),
      })),
    });

    const vermerke = (html: string) => html.match(/Vermerk \d{3}/g) ?? [];
    const erste = await zeige(StammdatenPage);
    expect(erste).toContain('Änderung in Prüfung');
    expect(erste).toContain('1–25 von 30');
    const zweite = await zeige(StammdatenPage, { page: '2' });
    expect(zweite).toContain('Änderung in Prüfung');
    expect(new Set([...vermerke(erste), ...vermerke(zweite)]).size).toBe(29);
  });
});
