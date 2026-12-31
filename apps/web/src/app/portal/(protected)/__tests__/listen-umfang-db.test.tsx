// Fachkatalog: ACCESS-TENANT-RLS-001, CLIENT-FEEDBACK-001
//
// Umfang der Portallisten gegen PostgreSQL mit der Portalrolle im Kontext des Kontakts:
// Offenes steht vor Erledigtem und fehlt nie, Älteres bleibt über die Seitennavigation
// erreichbar. Was ein Kontakt ohne Mengengrenze anlegt, lädt keine Seite ganz (docs/adr/0027).
// Ersetzt sind Sitzung und Browserteile.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import type { PrismaClient } from '@taxtronik/db';

const h = vi.hoisted(() => ({ session: null as unknown }));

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
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';
import { underPortalLayout } from '@/__tests__/portal-layout';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';
import AppointmentsPage from '../appointments/page';
import BwaPage from '../bwa/page';
import HandoversPage from '../handovers/page';
import InteractionsPage from '../interactions/page';
import PayrollPage from '../payroll/page';
import RequestPage from '../requests/[id]/page';
import StammdatenPage from '../stammdaten/page';

type Suche = Record<string, string | undefined>;
type Seite = (props: {
  params: Promise<Suche>;
  searchParams: Promise<Suche>;
}) => Promise<ReactNode>;

const nummer = (i: number) => String(i + 1).padStart(3, '0');
const minute = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i));
const reihe = (anzahl: number) => Array.from({ length: anzahl }, (_, i) => i);

dbSuite('Umfang der Portallisten', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let staffId = '';
  let contactId = '';
  let basis!: { tenantId: string; clientId: string };

  beforeAll(async () => {
    ({ prisma: app } = await import('@taxtronik/db'));
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    const suffix = randomUUID();
    const { id: tenantId } = await owner.tenant.create({
      data: { slug: `portallisten-${suffix}`, name: 'Kanzlei Beispiel' },
    });
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'modules',
        value: {
          appointments: true,
          bwa: true,
          handovers: true,
          workflows: true,
          feedbackSurveys: true,
          payrollIntake: true,
        },
      },
    });
    await owner.tenantSetting.create({
      data: { tenantId, key: 'portal.features', value: { bwaView: true, bwaPlanning: true } },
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
    await openPortalFixture(owner, { ...basis, verifiedBy: staffId });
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

  const zeige = async (Page: unknown, suche: Suche = {}, pfad: Suche = {}) =>
    renderToStaticMarkup(
      await underPortalLayout(
        (Page as Seite)({
          params: Promise.resolve(pfad),
          searchParams: Promise.resolve(suche),
        }),
      ),
    );
  /** Gezeigt sind die Einträge „Wort <von>“ bis „Wort <bis>“ in dieser Folge. */
  const zeigtReihe = (html: string, wort: string, von: number, bis: number) =>
    expect(html.match(new RegExp(`${wort} \\d{3}`, 'g'))).toEqual(
      reihe(bis - von + 1).map((i) => `${wort} ${nummer(von - 1 + i)}`),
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

  it('Anforderung: die neuesten 200 Antworten, älteste zuerst', async () => {
    const id = randomUUID();
    await ohneSchutztrigger(async (tx) => {
      await tx.request.create({
        data: { ...basis, id, title: 'Belege', description: 'x', createdByStaff: staffId },
      });
      await tx.requestResponse.createMany({
        data: reihe(201).map((i) => ({
          requestId: id,
          authorType: 'CLIENT_CONTACT' as const,
          authorId: contactId,
          message: `Beitrag ${nummer(i)}`,
          createdAt: minute(i),
        })),
      });
    });
    const html = await zeige(RequestPage, {}, { id });
    zeigtReihe(html, 'Beitrag', 2, 201);
    expect(html).toContain('Angezeigt werden die 200 neuesten von 201.');
  });

  it('BWA: höchstens 100 Planungen, die der Kanzlei gehen vor', async () => {
    await owner.bwaPeriod.create({
      data: {
        ...basis,
        periodType: 'YEAR',
        periodKey: '2025',
        fromDate: new Date('2025-01-01'),
        toDate: new Date('2025-12-31'),
        source: 'ADDISON',
        importedById: staffId,
      },
    });
    await ohneSchutztrigger((tx) =>
      tx.bwaPlan.createMany({
        data: [
          {
            ...basis,
            name: 'Planung der Kanzlei',
            year: 2026,
            createdBy: staffId,
            createdByType: 'STAFF',
            updatedAt: new Date('2025-01-01'),
          },
          ...reihe(100).map((i) => ({
            ...basis,
            name: `Entwurf ${nummer(i)}`,
            year: 2027,
            createdBy: contactId,
            createdByType: 'CLIENT_CONTACT',
            updatedAt: minute(i),
          })),
        ],
      }),
    );
    const html = await zeige(BwaPage);
    // Die zuletzt geänderte steht oben; jeder Name steht auch in der Beschriftung des Kästchens.
    expect([...new Set(html.match(/Entwurf \d{3}/g))]).toEqual(
      reihe(99).map((i) => `Entwurf ${nummer(99 - i)}`),
    );
    expect(html).toContain('Planung der Kanzlei');
    expect(html).toContain(
      'Angezeigt werden die 100 neuesten von 101. Planungen der Kanzlei gehen vor.',
    );
  });

  it('Lohnanlagen: höchstens so viele, wie ein Vorgang annimmt', async () => {
    const intakeId = randomUUID();
    await ohneSchutztrigger(async (tx) => {
      await tx.payrollIntake.create({
        data: {
          ...basis,
          id: intakeId,
          employeeLabel: 'Anna Muster',
          schemaSnapshot: PAYROLL_SCHEMA,
          expiresAt: new Date('2099-01-01'),
          createdByStaff: staffId,
        },
      });
      await tx.payrollEmployerGrant.create({
        data: { tenantId: basis.tenantId, intakeId, contactId },
      });
      await tx.payrollAttachment.createMany({
        data: reihe(61).map((i) => ({
          tenantId: basis.tenantId,
          intakeId,
          audience: 'EMPLOYER',
          uploadedBy: contactId,
          revision: 0,
          filename: `Anlage ${nummer(i)}`,
          mimeType: 'application/pdf',
          storageBucket: 'general',
          storageKey: `tenants/${basis.tenantId}/none/2026/12/${randomUUID()}.bin`,
          sha256: 'a'.repeat(64),
          sizeBytes: 1n,
          createdAt: minute(i),
        })),
      });
    });
    const html = await zeige(PayrollPage);
    zeigtReihe(html, 'Anlage', 2, 61);
    expect(html).toContain('Angezeigt werden die 60 neuesten von 61.');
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
