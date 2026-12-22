// Fachkatalog: STBVV-CALCULATION-001, INV-STORNO-REFERENCE-001
//
// Bestandsentwürfe nach der Migration 20261222109002: Der Wortlaut früherer
// Fassungen wird in PostgreSQL auf den Text gebracht, den die Übernahme heute
// erzeugt. Festgeschriebene Belege, eigene Texte und der Nachweis bleiben, wie sie
// sind. Die Kalkulation kommt aus dem echten Rechner, die Übernahme aus der echten
// Funktion unter der App-Rolle.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { STBVV_VERSION, type FeeCalculation, type FeeCalculationInput } from '@taxtronik/tax';
import type { PrismaClient } from '@taxtronik/db';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import { createFeeInvoice, feeJson, validateFeeCalculation } from '../service';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const MIGRATION = readFileSync(
  new URL(
    '../../../../../../packages/db/prisma/migrations/20261222109002_invoice_draft_printed_texts/migration.sql',
    import.meta.url,
  ),
  'utf8',
);
/** Einzelne Anweisungen: Der Treiber nimmt je Aufruf genau eine an. */
const ANWEISUNGEN = MIGRATION.split('\n')
  .filter((zeile) => !zeile.startsWith('--') && !/^(BEGIN|COMMIT);$/.test(zeile))
  .join('\n')
  .split(/\n(?=UPDATE |DO )/)
  .map((anweisung) => anweisung.trim())
  .filter(Boolean);

const RUECKZAHLUNG =
  'Original war bereits BEZAHLT — Rückzahlung/Zahlungsrückabwicklung gesondert veranlassen (kein automatischer Zahlungsfluss).';

const eingaben: FeeCalculationInput = {
  lawVersion: STBVV_VERSION,
  currentLawConfirmed: true,
  matterReviewConfirmed: true,
  lines: [
    {
      id: 'beratung',
      feeId: '21-1',
      matter: 'Einkommensteuer 2025',
      rate: 7.5,
      rawValue: 10000.5,
      justification: 'Rahmenwahl geprüft.',
    },
    {
      id: 'erklaerung',
      feeId: '24-1-1',
      matter: 'Einkommensteuer 2025',
      rate: 2.5,
      rawValue: 10000.5,
      justification: 'Summe geprüft.',
      creditFromLineId: 'beratung',
    },
    {
      id: 'zeit',
      feeId: '28',
      matter: 'Bescheid 2025',
      rate: 20,
      minutes: 31,
      justification: 'Zeit geprüft.',
    },
  ],
  expenses: (
    [
      { kind: 'POST_PERCENT' },
      { kind: 'DOCUMENTS', pagesBw: 12 },
      { kind: 'ELECTRONIC_DOCUMENTS', files: 2 },
      { kind: 'TRAVEL_KM', km: 12.5 },
      { kind: 'ABSENCE', hours: 5 },
      { kind: 'ACTUAL', amount: 12.34 },
    ] as const
  ).map((e, index) => ({
    ...e,
    id: `auslage-${index}`,
    matter: 'Einkommensteuer 2025',
    justification: 'Interner Beleg 1.5',
  })),
  vatRate: 19,
};

/** Positionstexte der ersten (Pfeil) und zweiten Fassung („ergibt“), wörtlich nachgebaut. */
function fruehererText(result: FeeCalculation, pfeil: boolean): string[] {
  return [
    ...result.lines.map((l) => {
      const spur = l.trace.join(' ');
      return `${l.description} · ${l.provision} · ${l.matter}\n${l.value === null ? '' : `Gegenstandswert: ${l.value} EUR; `}${l.rate}/${l.denominator}; Anzahl ${l.quantity}; Gebühr vor Anrechnung ${(l.beforeCreditCents / 100).toFixed(2)} EUR; Anrechnung ${(l.creditCents / 100).toFixed(2)} EUR.\n${pfeil ? spur : spur.replaceAll('→', 'ergibt')}\n${l.source}`;
    }),
    ...result.expenses.map((e) => `Auslagen · ${e.matter} · ${e.description}`),
  ];
}

(enabled ? describe : describe.skip)('Bestandsentwürfe (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let staffId = '';
  let clientId = '';

  async function uebernommen() {
    const { input, result } = validateFeeCalculation(eingaben);
    return db.withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, async (tx) => {
      const quote = await tx.stbvvQuote.create({
        data: {
          tenantId,
          clientId,
          title: 'Honorar 2025',
          lawVersion: STBVV_VERSION,
          inputs: feeJson(input),
          result: feeJson(result),
          createdBy: staffId,
        },
      });
      const { invoiceId } = await createFeeInvoice(
        tx,
        tenantId,
        staffId,
        clientId,
        quote.id,
        '2026-09-06',
        '2026-09-20',
        null,
      );
      return { quoteId: quote.id, invoiceId, result };
    });
  }
  const texte = async (invoiceId: string) =>
    (
      await owner.invoicePosition.findMany({ where: { invoiceId }, orderBy: { position: 'asc' } })
    ).map(({ description }) => description);
  const notiz = async (id: string) =>
    (await owner.invoice.findUniqueOrThrow({ where: { id } })).notes;
  const migrieren = () =>
    owner.$transaction(async (tx) => {
      for (const anweisung of ANWEISUNGEN) await tx.$executeRawUnsafe(anweisung);
    });

  /** Entwurf im Zustand einer früheren Fassung samt heutigem Sollwert. */
  async function bestand(pfeil: boolean) {
    const { quoteId, invoiceId, result } = await uebernommen();
    const soll = await texte(invoiceId);
    const alt = fruehererText(result, pfeil);
    for (const [index, description] of alt.entries()) {
      await owner.invoicePosition.update({
        where: { invoiceId_position: { invoiceId, position: index + 1 } },
        data: { description },
      });
    }
    await owner.invoice.update({
      where: { id: invoiceId },
      data: {
        notes: `Kalkulation ${quoteId} · ${STBVV_VERSION}. Fachlicher Entwurf; vor Versand Leistungszeitraum, Voraussetzungen, Vorschüsse und Angemessenheit prüfen.`,
      },
    });
    return { quoteId, invoiceId, soll, alt };
  }

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({
        data: { slug: `stbvv-bestand-${suffix}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `stbvv-bestand-${suffix}@example.test`,
          fullName: 'Person Verwaltung',
          passwordHash: 'x',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
    await createVerifiedLegalEntityGwgFixture(owner, { tenantId, clientId, verifiedBy: staffId });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
  }, 60_000);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-06T10:00:00.000Z'));
    return () => vi.useRealTimers();
  });

  // Ausgestellte Rechnungen sind unlöschbar: Die Fixtures bleiben in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), db?.prisma.$disconnect()]);
  });

  it.each([
    ['erste Fassung mit Pfeil', true],
    ['zweite Fassung mit „ergibt“', false],
  ])('bringt Entwürfe auf den heutigen Wortlaut (%s)', async (_fassung, pfeil) => {
    const { quoteId, invoiceId, soll, alt } = await bestand(pfeil);
    const nachweis = await owner.stbvvQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(alt.join('\n')).not.toBe(soll.join('\n'));
    for (let lauf = 1; lauf <= 2; lauf += 1) {
      await migrieren();
      expect(await texte(invoiceId)).toEqual(soll);
      expect(await notiz(invoiceId)).toBeNull();
    }
    expect(await owner.stbvvQuote.findUniqueOrThrow({ where: { id: quoteId } })).toEqual(nachweis);
  });

  it.each(['SENT', 'CANCELLED'] as const)(
    'lässt Belege im Status %s unverändert',
    async (status) => {
      const { invoiceId, alt } = await bestand(false);
      await owner.invoice.update({ where: { id: invoiceId }, data: { status } });
      const vorher = await owner.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      await migrieren();
      expect(await texte(invoiceId)).toEqual(alt);
      expect(await owner.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).toEqual(vorher);
    },
  );

  it('ändert keinen Text, der vom erzeugten Wortlaut abweicht', async () => {
    const { invoiceId, soll, alt } = await bestand(false);
    await owner.invoicePosition.update({
      where: { invoiceId_position: { invoiceId, position: 1 } },
      data: { description: `${alt[0]} Ergänzt.` },
    });
    await owner.invoice.update({
      where: { id: invoiceId },
      data: { notes: 'Zahlbar in 2.5 Raten.' },
    });
    await migrieren();
    expect(await texte(invoiceId)).toEqual([`${alt[0]} Ergänzt.`, ...soll.slice(1)]);
    expect(await notiz(invoiceId)).toBe('Zahlbar in 2.5 Raten.');
  });

  it('bereinigt offene Korrekturbelege und nennt die Leistung des Originals', async () => {
    const daten = {
      tenantId,
      clientId,
      subject: 'Beratung',
      dueDate: new Date('2026-09-20'),
      format: 'ZUGFERD' as const,
      vatRate: 19,
      createdByStaff: staffId,
    };
    const beleg = (over: object) =>
      owner.invoice.create({
        data: {
          ...daten,
          number: randomUUID(),
          issueDate: new Date('2026-08-01'),
          netAmount: 100,
          vatAmount: 19,
          totalAmount: 119,
          ...over,
        },
      });
    const korrektur = async (over: object = {}) =>
      beleg({
        stornoOfId: (await beleg({})).id,
        issueDate: new Date('2026-09-06'),
        netAmount: -100,
        vatAmount: -19,
        totalAmount: -119,
        notes: RUECKZAHLUNG,
        ...over,
      });
    const offen = await korrektur();
    const zeitraum = {
      servicePeriodStart: new Date('2026-07-01'),
      servicePeriodEnd: new Date('2026-07-31'),
    };
    const mitZeitraum = await korrektur(zeitraum);
    const versendet = await korrektur();
    await owner.invoice.update({ where: { id: versendet.id }, data: { status: 'SENT' } });
    await migrieren();
    const lese = (id: string) => owner.invoice.findUniqueOrThrow({ where: { id } });
    expect(await lese(offen.id)).toMatchObject({
      notes: null,
      servicePeriodStart: new Date('2026-08-01'),
      servicePeriodEnd: new Date('2026-08-01'),
    });
    expect(await lese(mitZeitraum.id)).toMatchObject({ notes: null, ...zeitraum });
    expect(await lese(versendet.id)).toMatchObject({
      notes: RUECKZAHLUNG,
      servicePeriodStart: null,
      servicePeriodEnd: null,
    });
  });
});
