// @vitest-environment jsdom
// Fachkatalog: TAX-NOTICE-DATARETRIEVAL-001, TAX-NOTICE-APPEAL-001,
// TAX-CONTROL-STATUS-001
//
// Bescheiderfassung vom Formular bis in PostgreSQL: Seite, Server-Action,
// Fristberechnung und Constraints laufen echt, geschrieben wird als Rolle
// taxtronik_app unter RLS. Ersetzt sind nur Sitzung, next/cache, der Router und
// das Log. Jeder Wert kommt aus dem gerenderten Formular; ein Auswahlfeld sendet
// also immer einen Wert, auch wenn nichts gewählt ist.
//
// Belegt je Bekanntgabeweg: Eine vollständige Erfassung wird gespeichert, und was
// die Datenbank nicht annimmt, weist schon die Action mit einer Fachmeldung ab.
// Ein Bescheid ohne jedes Fristdatum steht als ungeklärt im Fristenkontrollbuch,
// im CSV-Auszug und im Tagesabschluss.
import { randomUUID } from 'node:crypto';
import { Component, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { UNEXPECTED_ACTION_ERROR } from '@/server/actions/to-action-error';

const m = vi.hoisted(() => ({
  session: null as unknown,
  /** Datenbank- und unbehandelte Fehler, die nur im Server-Log stehen. */
  fehler: [] as Array<Record<string, unknown>>,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: (felder: Record<string, unknown>) => m.fehler.push(felder),
  },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => m.session,
}));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('@/server/rate-limit', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkStaffExportLimit: async () => ({ ok: true, remaining: 1, retryAfter: 0 }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { NextRequest } from 'next/server';
import { GET as fristenExport } from '@/app/api/staff/fristen/export/route';
import { completeDailyReviewAction } from '@/app/staff/(protected)/fristen/actions';
import FristenPage from '@/app/staff/(protected)/fristen/page';
import { createNoticeAction, updateNoticeStatusAction } from '../actions';
import NewNoticePage from '../new/page';

// B-02: lokal per NOTICE_CREATE_DB_TEST=1, im db-CI-Job per DB_TESTS=1.
const enabled = process.env['NOTICE_CREATE_DB_TEST'] === '1' || process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error(
    'NOTICE_CREATE_DB_TEST=1 oder DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.',
  );
}

type Angaben = Record<string, string | boolean>;

/** Fängt die Weiterleitung nach dem Speichern, wie es sonst der Router tut. */
class Weiterleitung extends Component<{ children: ReactNode }, { ziel: string | null }> {
  override state = { ziel: null };
  static getDerivedStateFromError(fehler: { digest?: string }) {
    const [art, , ziel] = (fehler.digest ?? '').split(';');
    if (art !== 'NEXT_REDIRECT') throw fehler;
    return { ziel };
  }
  override render() {
    return this.state.ziel ? <p>Weiter zu {this.state.ziel}</p> : this.props.children;
  }
}

const DATENBANKFEHLER = 'Datenbankfehler.';

/** Angaben, die unabhängig vom Bekanntgabeweg auszufüllen sind. */
const GRUNDANGABEN: Angaben = {
  kind: 'EST',
  legalRemedyInstruction: 'WIRKSAM',
  legalRemedyInstructionNote: 'Belehrung vollständig geprüft',
  holidayContextNote: 'Feiertagskalender beider Orte geprüft',
  recipientRegion: 'DE-HE',
  recipientLocality: 'Alsfeld',
  recipientHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
  authorityName: 'Finanzamt Musterstadt',
  authorityRegion: 'DE-HE',
  authorityLocality: 'Musterstadt',
  authorityHolidayContextStatus: 'CONFIRMED_FOR_DATE_AND_LOCATION',
};
const BELEGT: Angaben = {
  deliveryEvidenceStatus: 'SUBSTANTIATED',
  deliveryEvidenceNote: 'Bekanntgabevorgang anhand der Akte geprüft',
};
/** Aufgabetag erfasst, Nachweisstatus auf der Vorgabe des Formulars belassen. */
const NUR_ANGEGEBEN: Angaben = { dateBasis: 'DISPATCH_DATE', noticeDate: '2026-11-25' };
const ZUGANG_FESTGESTELLT: Angaben = {
  noticeDate: '2026-11-25',
  dateBasis: 'ACTUAL_ACCESS_DETERMINED',
  deliveryEvidenceStatus: 'PROFESSIONALLY_DETERMINED',
  deliveryEvidenceNote: 'Zustellungsurkunde geprüft',
  receivedAt: '2026-11-25',
  accessEvidenceStatus: 'PROFESSIONALLY_DETERMINED',
  accessEvidenceNote: 'Zustellungsurkunde geprüft',
};
const DATENABRUF: Angaben = {
  deliveryMethod: 'DATA_RETRIEVAL',
  dateBasis: 'PROVISION_DATE',
  noticeDate: '2026-11-25',
  retrievalIssuedAt: '2026-11-25',
  ...BELEGT,
};

(enabled ? describe : describe.skip)('Bescheiderfassung je Bekanntgabeweg (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let periode = 0;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `bekanntgabe-${randomUUID()}`, name: 'Bekanntgabewege' },
      })
    ).id;
    const staffId = (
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
      await owner.client.create({ data: { tenantId, kind: 'NATPERS', name: 'Max Beispiel' } })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
  });

  beforeEach(() => {
    m.fehler.length = 0;
  });

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await owner.client.deleteMany({ where: { tenantId } });
      await owner.staffUser.deleteMany({ where: { tenantId } });
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  async function formular(angaben: Angaben): Promise<HTMLFormElement> {
    const seite = await NewNoticePage({ params: Promise.resolve({ id: clientId }) });
    render(<Weiterleitung>{seite}</Weiterleitung>, { onCaughtError: () => undefined });
    const form = document.querySelector<HTMLFormElement>('form:last-of-type')!;
    ausfuellen(form, { period: `P-${++periode}`, ...GRUNDANGABEN, ...angaben });
    return form;
  }

  function ausfuellen(form: HTMLFormElement, angaben: Angaben): void {
    for (const [name, wert] of Object.entries(angaben)) {
      const feld = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
      if (typeof wert === 'boolean') {
        (feld as HTMLInputElement).checked = wert;
        continue;
      }
      feld.value = wert;
      expect(feld.value, `${name} bietet „${wert}“ an`).toBe(wert);
    }
  }

  /** Ruft die echte Action mit den Formularwerten auf; `null` = gespeichert (redirect). */
  async function senden(daten: FormData): Promise<string | null> {
    try {
      const ergebnis = await createNoticeAction(null, daten);
      return ergebnis.ok ? null : (ergebnis.error ?? '');
    } catch (fehler) {
      if (String((fehler as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')) return null;
      throw fehler;
    }
  }

  async function erfassen(angaben: Angaben) {
    const daten = new FormData(await formular(angaben));
    expect(await senden(daten), JSON.stringify(m.fehler)).toBeNull();
    return owner.taxNotice.findFirstOrThrow({
      where: { tenantId, period: String(daten.get('period')) },
    });
  }

  it('speichert den Datenabruf beim Absenden des Formulars ohne Zugangsnachweis', async () => {
    const form = await formular({ ...DATENABRUF, retrievalConsentStatus: 'CONFIRMED' });
    expect(new FormData(form).get('accessEvidenceStatus')).toBe('');
    fireEvent.submit(form);
    await waitFor(() =>
      expect(document.body.textContent).toContain(`Weiter zu /staff/clients/${clientId}/notices`),
    );
    expect(await owner.taxNotice.count({ where: { tenantId, period: `P-${periode}` } })).toBe(1);
  });

  it.each<[string, Angaben, Record<string, unknown>]>([
    [
      'Post',
      { deliveryMethod: 'POST', dateBasis: 'DISPATCH_DATE', noticeDate: '2026-11-25', ...BELEGT },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'Post ins Ausland',
      {
        deliveryMethod: 'POST_ABROAD',
        dateBasis: 'DISPATCH_DATE',
        noticeDate: '2026-11-25',
        ...BELEGT,
      },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'Elektronische Übermittlung',
      {
        deliveryMethod: 'ELECTRONIC',
        dateBasis: 'DISPATCH_DATE',
        noticeDate: '2026-11-25',
        ...BELEGT,
      },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'Datenabruf nach Altrecht',
      {
        ...DATENABRUF,
        noticeDate: '2025-11-25',
        retrievalIssuedAt: '2025-11-25',
        retrievalNotificationStatus: 'SENT',
        retrievalNotificationDate: '2025-11-25',
      },
      { deliveryMethod: 'DATA_RETRIEVAL', accessEvidenceStatus: null, receivedAt: null },
    ],
    [
      'Datenabruf 2026 mit Einwilligung',
      { ...DATENABRUF, retrievalConsentStatus: 'CONFIRMED' },
      { deliveryMethod: 'DATA_RETRIEVAL', accessEvidenceStatus: null },
    ],
    [
      'Datenabruf 2026 mit unbekannter Einwilligung',
      { ...DATENABRUF, retrievalConsentStatus: 'UNKNOWN' },
      { deadlineCalculationStatus: 'MANUAL_REVIEW', appealDeadline: null },
    ],
    [
      'Förmliche Zustellung',
      { deliveryMethod: 'FORMAL', ...ZUGANG_FESTGESTELLT },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'Persönliche Übergabe',
      { deliveryMethod: 'PERSONAL', ...ZUGANG_FESTGESTELLT },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'Sonstiger nachgewiesener Zugang',
      { deliveryMethod: 'OTHER', ...ZUGANG_FESTGESTELLT },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
  ])('speichert %s', async (_name, angaben, erwartet) => {
    expect(await erfassen(angaben)).toMatchObject({
      deliveryMethod: angaben['deliveryMethod'],
      ...erwartet,
    });
  });

  // Ab 2027 gelten eigene Voraussetzungen für die Bereitstellung zum Abruf; ein
  // Bescheid kann erst nach der Bereitstellung erfasst werden, daher mit Uhr.
  it.each<[string, Angaben, Record<string, unknown>]>([
    [
      'erfüllten Voraussetzungen',
      {
        retrievalEligibility2027Status: 'CONFIRMED',
        retrievalPostalRequestStatus: 'NONE_EFFECTIVE',
      },
      { deadlineCalculationStatus: 'CALCULATED' },
    ],
    [
      'unbekannten Voraussetzungen',
      { retrievalEligibility2027Status: 'UNKNOWN', retrievalPostalRequestStatus: 'UNKNOWN' },
      { deadlineCalculationStatus: 'MANUAL_REVIEW', appealDeadline: null },
    ],
  ])('speichert den Datenabruf ab 2027 mit %s', async (_name, angaben, erwartet) => {
    vi.useFakeTimers({ now: new Date('2027-02-09T23:30:00.000Z'), toFake: ['Date'] });
    try {
      const daten = {
        ...DATENABRUF,
        noticeDate: '2027-02-10',
        retrievalIssuedAt: '2027-02-10',
        retrievalNotificationStatus: 'SENT',
        retrievalNotificationDate: '2027-02-10',
      };
      expect(await erfassen({ ...daten, ...angaben })).toMatchObject({
        deliveryMethod: 'DATA_RETRIEVAL',
        ...erwartet,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('führt den behaupteten späteren Zugang ohne Kontrollwert nicht als einzigen Termin', async () => {
    // Zwei Behauptungen (Aufgabetag und späterer Zugang) ergeben keinen Termin,
    // auch nicht den späteren (TAX-NOTICE-APPEAL-001).
    const angaben = {
      deliveryMethod: 'POST',
      dateBasis: 'DISPATCH_DATE',
      noticeDate: '2026-11-25',
      deliveryEvidenceStatus: 'CLAIMED',
      accessStatus: 'LATER_RECEIPT_CLAIMED',
      accessEvidenceStatus: 'CLAIMED',
      accessEvidenceNote: 'Angabe des Mandanten',
      receivedAt: '2026-12-10',
    };
    expect(await erfassen(angaben)).toMatchObject({
      deadlineCalculationStatus: 'MANUAL_REVIEW',
      appealDeadline: null,
      internalRiskDeadline: null,
      alternativeClaimedAccessDeadline: null,
    });
    // Mit belegtem Aufgabetag bleibt der Vergleichstermin neben dem Kontrollwert.
    const belegt = await erfassen({ ...angaben, ...BELEGT });
    expect(belegt.internalRiskDeadline).not.toBeNull();
    expect(belegt.alternativeClaimedAccessDeadline!.getTime()).toBeGreaterThan(
      belegt.internalRiskDeadline!.getTime(),
    );
  });

  // Vollprüfung 2026-12-21 (M10): „nur angegeben“ ist die Vorgabe des Formulars.
  it('führt den Bescheid mit nur angegebenem Aufgabetag als ungeklärte Fristlage', async () => {
    const notice = await erfassen(NUR_ANGEGEBEN);
    expect(notice).toMatchObject({
      deliveryMethod: 'POST',
      dateBasis: 'DISPATCH_DATE',
      deliveryEvidenceStatus: 'CLAIMED',
      deadlineCalculationStatus: 'MANUAL_REVIEW',
      appealDeadline: null,
      // Kein erfundener Risikotermin.
      internalRiskDeadline: null,
    });

    cleanup();
    render(await FristenPage({ searchParams: Promise.resolve({ tage: '7' }) }));
    const zeile = screen.getByText(`ESt ${notice.period}`).closest('tr')!;
    const [faellig, art, frist, mandant] = [...zeile.children].map((zelle) => zelle.textContent);
    expect(faellig).toBe('ohne Datum');
    expect(art).toBe('Fristlage ungeklärt');
    expect(frist).toContain('Fristlage ungeklärt, bitte prüfen');
    expect(mandant).toBe('Max Beispiel');
    const tabelle = zeile.closest('[role="region"]')!;
    expect(tabelle.getAttribute('aria-label')).toMatch(/^Ohne Fristdatum/);

    const csv = await (
      await fristenExport(new NextRequest('http://localhost/api/staff/fristen/export?tage=7'))
    ).text();
    const auszug = csv.split(/\r?\n/).find((z) => z.includes(`ESt ${notice.period}`))!;
    expect(auszug).toMatch(/^"?ohne Datum"?;/);
    expect(auszug).toContain('OPEN');
  });

  it('nimmt ungeklärte Fristlagen in Vorschau und Snapshot des Tagesabschlusses auf', async () => {
    const notice = await erfassen(NUR_ANGEGEBEN);
    cleanup();
    render(await FristenPage({ searchParams: Promise.resolve({}) }));
    const ohneDatum = await owner.taxNotice.count({
      where: { tenantId, appealDeadline: null, internalRiskDeadline: null },
    });
    expect(document.body.textContent).toContain(`und ${ohneDatum} ohne Fristdatum`);

    const notiz = new FormData();
    expect(await completeDailyReviewAction(null, notiz)).toMatchObject({ ok: false });
    notiz.set('escalationNote', 'Bekanntgabe wird heute geklärt.');
    expect(await completeDailyReviewAction(null, notiz), JSON.stringify(m.fehler)).toMatchObject({
      ok: true,
    });
    const abschluss = await owner.deadlineDailyReview.findFirstOrThrow({ where: { tenantId } });
    const { entries } = abschluss.entriesSnapshot as { entries: Array<Record<string, unknown>> };
    expect(entries.filter((e) => e['faelligAm'] === null)).toHaveLength(ohneDatum);
    expect(entries).toContainEqual({
      quelle: 'EINSPRUCHSFRIST',
      kontrollart: 'UNRESOLVED_DEADLINE',
      id: notice.id,
      clientId,
      faelligAm: null,
      verantwortlichId: null,
    });
    expect(abschluss.openCount - abschluss.overdueCount - abschluss.dueTodayCount).toBe(ohneDatum);
  });

  it('beendet die ungeklärte Fristlage erst mit vollständiger Disposition', async () => {
    const notice = await erfassen(NUR_ANGEGEBEN);
    const offen = async () => {
      cleanup();
      render(await FristenPage({ searchParams: Promise.resolve({ filter: 'alle' }) }));
      return screen.queryByText(`ESt ${notice.period}`) !== null;
    };
    const setzen = (angaben: Omit<Parameters<typeof updateNoticeStatusAction>[0], 'noticeId'>) =>
      updateNoticeStatusAction({ noticeId: notice.id, ...angaben });
    const abschluss = {
      status: 'BESTANDSKRAEFTIG',
      eventDate: '2026-12-11',
      legalFinalReason: 'Abhilfebescheid geprüft, kein weiterer Rechtsbehelf.',
    } as const;

    expect(await setzen({ status: 'GEPRUEFT' })).toEqual({ ok: true });
    // Ohne berechnete Frist ist nicht prüfbar, ob sie abgelaufen ist.
    expect(await setzen(abschluss)).toMatchObject({ ok: false });
    expect(await offen()).toBe(true);
    expect(await setzen({ status: 'EINSPRUCH', eventDate: '2026-12-01' })).toEqual({ ok: true });
    expect(await offen()).toBe(true);
    expect(await setzen({ status: 'ABGEHOLFEN', eventDate: '2026-12-10' })).toEqual({ ok: true });
    expect(await offen()).toBe(true);
    expect(await setzen(abschluss), JSON.stringify(m.fehler)).toEqual({ ok: true });
    expect(await offen()).toBe(false);
  });

  // Die Angaben zur Bekanntgabe sind nach dem Speichern nicht mehr änderbar.
  it('nennt vor dem Speichern die Folge eines nur angegebenen Datums', async () => {
    const form = await formular(NUR_ANGEGEBEN);
    const nachweis = form.elements.namedItem('deliveryEvidenceStatus') as HTMLSelectElement;
    expect(nachweis.value).toBe('CLAIMED');
    const hinweis = document.getElementById(nachweis.getAttribute('aria-describedby') ?? '');
    expect(hinweis?.textContent).toMatch(/„Fristlage ungeklärt“.*nicht mehr ändern/);
  });

  it.each<[string, Angaben, RegExp]>([
    ['nur Leerzeichen als Empfänger', { recipientName: '   ' }, /Empfänger muss benannt/],
    ['nur Leerzeichen als Behörde', { authorityName: '   ' }, /Behörde muss benannt/],
    [
      'nur Leerzeichen zur Belehrung',
      { legalRemedyInstructionNote: '    ' },
      /Prüfung der Rechtsbehelfsbelehrung/,
    ],
    [
      'ein Bundesland zu einem ausländischen Ort',
      { recipientCountryCode: 'AT', recipientHolidayContextStatus: 'UNKNOWN' },
      /nur für Orte in Deutschland/,
    ],
  ])('weist %s mit einer Fachmeldung ab', async (_name, angaben, meldung) => {
    const form = await formular({
      deliveryMethod: 'POST',
      dateBasis: 'DISPATCH_DATE',
      noticeDate: '2026-11-25',
      ...BELEGT,
      ...angaben,
    });
    expect(await senden(new FormData(form))).toMatch(meldung);
    expect(m.fehler).toEqual([]);
  });

  /** Alle Kombinationen der angegebenen Auswahlwerte. */
  function* kombinationen(felder: Record<string, readonly string[]>): Generator<Angaben> {
    const [erstes, ...rest] = Object.entries(felder);
    if (!erstes) return yield {};
    for (const wert of erstes[1])
      for (const weitere of kombinationen(Object.fromEntries(rest)))
        yield { [erstes[0]]: wert, ...weitere };
  }

  it.each<[string, Angaben, Record<string, readonly string[]>]>([
    [
      'Zugangslagen',
      {
        deliveryMethod: 'POST',
        noticeDate: '2026-11-25',
        deliveryEvidenceNote: 'Bekanntgabevorgang geprüft',
        accessEvidenceNote: 'Zugang geprüft',
      },
      {
        dateBasis: ['DISPATCH_DATE', 'DOCUMENT_DATE_RISK_ONLY', 'ACTUAL_ACCESS_DETERMINED'],
        deliveryEvidenceStatus: ['CLAIMED', 'SUBSTANTIATED', 'PROFESSIONALLY_DETERMINED'],
        accessStatus: [
          'UNCONTESTED',
          'NOT_RECEIVED_DISPUTED',
          'EARLIER_RECEIPT_RECORDED',
          'LATER_RECEIPT_CLAIMED',
          'LATER_RECEIPT_DETERMINED',
        ],
        accessEvidenceStatus: ['', 'CLAIMED', 'SUBSTANTIATED', 'PROFESSIONALLY_DETERMINED'],
        receivedAt: ['', '2026-12-10'],
      },
    ],
    [
      'Datenabruf-Nachweise',
      DATENABRUF,
      {
        retrievalConsentStatus: ['NOT_APPLICABLE', 'CONFIRMED', 'NOT_GIVEN', 'UNKNOWN'],
        retrievalPostalRequestStatus: ['NOT_APPLICABLE', 'NONE_EFFECTIVE', 'EFFECTIVE', 'UNKNOWN'],
        retrievalNotificationStatus: ['NOT_RECORDED', 'SENT', 'FAILED', 'UNKNOWN'],
        retrievalNotificationDate: ['', '2026-11-26'],
        retrievedAt: ['', '2026-11-27'],
      },
    ],
  ])(
    'lehnt bei keiner Kombination der %s erst in der Datenbank ab',
    async (_name, basis, felder) => {
      const form = await formular({});
      const offen: string[] = [];
      let gespeichert = 0;
      for (const auswahl of kombinationen(felder)) {
        m.fehler.length = 0;
        const daten = new FormData(form);
        const werte = { ...basis, ...auswahl, period: `P-${++periode}` };
        if (!('accessEvidenceStatus' in auswahl) || auswahl['accessEvidenceStatus'] === '')
          Object.assign(werte, { accessEvidenceNote: '' });
        for (const [name, wert] of Object.entries(werte)) daten.set(name, String(wert));
        const fehler = await senden(daten);
        if (fehler === null) gespeichert++;
        else if (fehler === DATENBANKFEHLER || fehler === UNEXPECTED_ACTION_ERROR)
          offen.push(JSON.stringify(auswahl));
      }
      expect(offen).toEqual([]);
      expect(gespeichert).toBeGreaterThan(0);
    },
    120_000,
  );
});
