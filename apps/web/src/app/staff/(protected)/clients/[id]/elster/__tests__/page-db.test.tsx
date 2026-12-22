// Fachkatalog: TAX-MASTER-DATA-001
//
// Vollprüfung 2026-12-21 (M21): Das Formular verwies auf das Ergebnis in der
// Historie, dort standen aber nur Metadaten. Der Test führt die Abfrage gegen
// PostgreSQL (App-Rolle) aus und öffnet danach die Seite. Ersetzt sind Anmeldung,
// Bridge, Drossel und die Kenntnisnahme des Datenschutzhinweises (eigene Tests).
// Die Antworten sind frei erfunden und bilden kein ELSTER-Schema ab.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ staff: null as unknown, kontoabfrage: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.staff,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.staff }));
vi.mock('@/server/rate-limit', () => ({ checkRateLimit: async () => ({ ok: true }) }));
vi.mock('@/server/elster/privacy-notice', () => ({
  requireElsterPrivacyAcknowledgementTx: async () => undefined,
  elsterPrivacyStatusTx: async () => ({
    notice: { text: 'Hinweis', sha256: 'x' },
    problem: null,
    acknowledgedAt: new Date('2026-12-01T00:00:00Z'),
  }),
}));
vi.mock('@taxtronik/elster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@taxtronik/elster')>()),
  isElsterConfigured: () => true,
  ElsterBridgeClient: class {
    kontoabfrage = m.kontoabfrage;
  },
}));

import { kontoabfrageAction } from '../actions';
import ElsterPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

(enabled ? describe : describe.skip)('Abruf-Historie des Steuerkontos (PostgreSQL)', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';
  let registrationId = '';

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `elster-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `elster-${suffix}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    m.staff = {
      user: {
        id: staffId,
        staffId,
        tenantId,
        fullName: 'Anna Muster',
        roles: ['ADMIN'],
        permissions: [],
        accountKind: 'STAFF',
      },
    };
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  beforeEach(async () => {
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    registrationId = (
      await owner.clientTaxRegistration.create({
        data: {
          tenantId,
          clientId,
          label: 'Betrieb',
          numberElster: '1112034567890',
          taxOfficeCode: '1112',
          isPrimary: true,
        },
      })
    ).id;
  });

  function abfragen(antwort: {
    ok: boolean;
    returnCode: number;
    nutzdatenTicket: string;
    result: string | null;
    errorText: string | null;
  }) {
    m.kontoabfrage.mockResolvedValueOnce(antwort);
    const data = new FormData();
    for (const [key, value] of Object.entries({
      clientId,
      taxRegistrationId: registrationId,
      art: 'O',
      pin: 'nur-fuer-den-test',
      testmerker: '700000004',
    })) {
      data.set(key, value);
    }
    return kontoabfrageAction(null, data);
  }

  const seite = async (page?: string) =>
    renderToStaticMarkup(
      await ElsterPage({
        params: Promise.resolve({ id: clientId }),
        searchParams: Promise.resolve({ page }),
      }),
    );

  /** Inhalt des aufklappbaren Bereichs, wie ihn die Seite ausgibt. */
  async function aufklappbar(): Promise<string> {
    const html = await seite();
    expect(html).toContain('Abruf-Historie (1)');
    expect(html).not.toContain('Seitennavigation');
    const details = html.match(/<details[^>]*>.*?<\/details>/gs) ?? [];
    expect(details).toHaveLength(1);
    return details[0]!
      .replace(/<[^>]+>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"');
  }

  it('zeigt das gespeicherte Ergebnis eingerückt mit Nutzdatenticket', async () => {
    await expect(
      abfragen({
        ok: true,
        returnCode: 0,
        nutzdatenTicket: 'ticket-4711',
        result:
          '<Antwort><Posten art="Beispiel"><Betrag>1.234,56</Betrag><Leer/></Posten></Antwort>',
        errorText: null,
      }),
    ).resolves.toMatchObject({ ok: true });
    const inhalt = await aufklappbar();
    expect(inhalt).toContain('Ergebnis anzeigen');
    expect(inhalt).toContain('ticket-4711');
    expect(inhalt).toContain(
      [
        '<Antwort>',
        '  <Posten art="Beispiel">',
        '    <Betrag>1.234,56</Betrag>',
        '    <Leer/>',
        '  </Posten>',
        '</Antwort>',
      ].join('\n'),
    );
  });

  it('sagt ausdrücklich, wenn eine erfolgreiche Abfrage kein Ergebnis geliefert hat', async () => {
    await abfragen({
      ok: true,
      returnCode: 0,
      nutzdatenTicket: 'ticket-0',
      result: null,
      errorText: null,
    });
    expect(await aufklappbar()).toContain('Die Antwort enthielt kein Ergebnis.');
  });

  it('zeigt bei einem Fehler den Fehlertext und eine vorhandene Antwort', async () => {
    await expect(
      abfragen({
        ok: false,
        returnCode: 42,
        nutzdatenTicket: 'ticket-42',
        result: 'Antwort ohne Auszeichnung <5',
        errorText: 'Beispielfehler der Bridge',
      }),
    ).resolves.toMatchObject({ ok: false });
    const inhalt = await aufklappbar();
    expect(inhalt).toContain('Fehlermeldung anzeigen');
    expect(inhalt).toContain('Beispielfehler der Bridge');
    expect(inhalt).toContain('Antwort ohne Auszeichnung <5');
    expect(inhalt).toContain('ticket-42');
  });

  // Die Seite lud nur die 25 neuesten Abfragen; ältere Ergebnisse blieben ohne Zugang.
  it('erreicht auch ältere Ergebnisse als die 25 neuesten', async () => {
    await owner.elsterKontoabfrage.createMany({
      data: Array.from({ length: 26 }, (_, i) => ({
        tenantId,
        clientId,
        art: 'O',
        ok: true,
        returnCode: 0,
        result: `Antwort-${i + 1}.`,
        requestedBy: staffId,
        createdAt: new Date(Date.UTC(2026, 0, i + 1)),
      })),
    });
    const antworten = (html: string) => html.match(/Antwort-\d+(?=\.)/g);
    const neueste = await seite();
    expect(neueste).toContain('Abruf-Historie (26)');
    expect(neueste).toContain(`href="/staff/clients/${clientId}/elster?page=2"`);
    expect(antworten(neueste)).toEqual(Array.from({ length: 25 }, (_, i) => `Antwort-${26 - i}`));
    for (const page of ['2', '99']) expect(antworten(await seite(page))).toEqual(['Antwort-1']);
  });
});
