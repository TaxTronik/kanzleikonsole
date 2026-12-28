// @vitest-environment jsdom
// TCMS Stufe 3, Bereich D: Ereigniseingang und Triage als Render-Test mit
// Antworten des Dienstes (Demo: Talwind, 2026-T-0345 als Portal-Meldung).
// Schutzregeln der Anzeige:
//   - Vier-Augen beim Verwerfen: Wer den Antrag gestellt hat, sieht kein
//     „Verwerfen bestätigen“, nur „Antrag zurückziehen“ (entscheiden tut der
//     Dienst; die Aktion bildet seine Ablehnung ab).
//   - Ohne Bearbeitungsrecht laut Kontext bzw. zum historischen Stichtag:
//     Aktionen gesperrt mit sichtbarem Grund.
//   - Anlagen nur über den Abruf mit Hash; Hinweise nur für bekannte Codes.
//   - Ungeklärte Anlagen aus Portal-Meldungen (kk-tcms-s10nach) aus der
//     kanzleikonsole: sichtbar mit Hinweis, zuordnen nur Admins/Partner, nur zu
//     einem Ereignis aus der Liste; freigeben (kk-tcms-s11) nur Admins/Partner,
//     mit Pflichtbegründung über die gebundene Aktion.
// Fachkatalog: TCMS-DIENST-001
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  personen: vi.fn(),
  ungeklaert: vi.fn(),
  verworfene: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('@/server/tcms/portal/meldevorgang', () => ({
  ungeklaerteMeldungsAnlagenTx: h.ungeklaert,
}));
vi.mock('@/server/tcms/durchfuehrung/abgleich', () => ({
  verworfeneEreignisseFreigeben: h.verworfene,
}));
vi.mock('../ereignisse/actions', async (original) => ({
  ...(await original<typeof import('../ereignisse/actions')>()),
  ungeklaerteAnlageZuordnenAction: vi.fn(),
  ungeklaerteAnlageFreigebenAction: vi.fn(),
}));
vi.mock('@/server/tcms/seite', () => ({
  tcmsMandantSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsLesenOptional: h.lesenOptional,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: h.tenantLesen,
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { renderServer } from '@/__tests__/render-helpers';
import { erwarteIsoliert, MARKE, markiert } from '@/__tests__/tcms-isolation';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import { TCMS_KEIN_RECHT } from '@/server/tcms/zustand';
import TcmsEreignissePage from '../ereignisse/page';
import { ungeklaerteAnlageFreigebenAction } from '../ereignisse/actions';
import {
  FREIGABE_BEGRUENDUNG,
  FREIGEBEN_HINWEIS,
  UNGEKLAERT_TEXT,
  ZUORDNEN_NUR_ADMIN,
} from '@/components/tcms/ereignisse/anlage-texte';

const BASIS = `/staff/clients/${DEMO.talwind}/tcms`;
const SEITE = {
  ok: true,
  art: 'MANDANT',
  session: { user: { tenantId: DEMO.tenant, staffId: DEMO.leon } },
  akteur: {},
  mandantId: DEMO.talwind,
  mandant: { id: DEMO.talwind, name: 'Talwind Outdoor GmbH', datevNo: null },
  basis: BASIS,
};
const NAMEN: Record<string, string> = {
  [DEMO.anna]: 'StB Dr. Anna Muster',
  [DEMO.leon]: 'Leon Mustermann',
  [DEMO.murat]: 'Murat Beispiel',
};
const PERSONEN = {
  optionen: [
    { wert: `K:${DEMO.leon}`, label: 'Leon Mustermann (Kanzlei)' },
    { wert: `M:${DEMO.murat}`, label: 'Murat Beispiel (Mandant)' },
  ],
  berufstraeger: `K:${DEMO.anna}`,
  hauptbearbeitung: `K:${DEMO.leon}`,
};
const BEGRUENDUNG = 'Doppelte Meldung, bereits als 2026-T-0342 in Bearbeitung genommen.';

let kontext = tcmsFixtures.kontextTalwind();
let ereignis = tcmsFixtures.ereignis0345();

function seite(sp: Record<string, string> = {}) {
  return renderServer(
    TcmsEreignissePage({
      params: Promise.resolve({ id: DEMO.talwind }),
      searchParams: Promise.resolve(sp),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  kontext = tcmsFixtures.kontextTalwind();
  ereignis = tcmsFixtures.ereignis0345();
  h.seite.mockResolvedValue(SEITE);
  h.lesenOptional.mockImplementation(async (_s, e: { name: string }) => ({
    ok: true,
    daten: e.name === 'kontextLesen' ? kontext : tcmsFixtures.ereignisseTalwind(),
    requestId: 'r',
  }));
  h.lesen.mockImplementation(async () => ({ ok: true, daten: ereignis, requestId: 'r' }));
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
  h.personen.mockReturnValue(PERSONEN);
  h.ungeklaert.mockResolvedValue([]);
  // Zwei Lesungen aus der kanzleikonsole: ungeklärte Anlagen (Funktion gemockt,
  // berührt die Transaktion nicht) und die Personenauswahl (feste Antwort).
  h.tenantLesen.mockImplementation(async (_s, fn: (tx: unknown) => Promise<unknown>) => {
    const keineTx = new Proxy(
      {},
      {
        get: () => {
          throw new Error('KEINE_TX');
        },
      },
    );
    try {
      return await fn(keineTx);
    } catch {
      return h.personen();
    }
  });
});

describe('Ereigniseingang', () => {
  it('Liste und Triage des ersten neuen Ereignisses; Vorschläge mit Zuständigkeit aus der kanzleikonsole', async () => {
    await seite();
    expect(h.lesen).toHaveBeenCalledWith(
      SEITE,
      expect.objectContaining({ name: 'ereignisLesen' }),
      { params: { ereignisId: ereignis.id }, query: {} },
    );
    expect(screen.getAllByText('2026-T-0345').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-T-0342').length).toBeGreaterThan(0);
    for (const f of ereignis.folgen) expect(screen.getByText(f.text)).toBeTruthy();
    const vorschlaege = document.querySelectorAll<HTMLInputElement>('input[name="folge"]');
    expect([...vorschlaege].map((c) => c.value)).toEqual(ereignis.folgen.map((f) => f.id));
    // Zuständigkeit: nur Personen aus der Auswahl der kanzleikonsole.
    const optionen = screen
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'))
      .filter((v) => v?.startsWith('K:') || v?.startsWith('M:'));
    expect(new Set(optionen)).toEqual(new Set([`K:${DEMO.leon}`, `M:${DEMO.murat}`]));
    expect(screen.getByRole('button', { name: 'In Prüfung nehmen' })).toBeTruthy();
  });

  // Vollprüfung 2026-12-21 (M73): Freigabe nach verlorener Antwort beim Verwerfen
  // (gegen PostgreSQL: server/tcms/__tests__/nachweis-freigabe-db.test.ts).
  it('Anlagen verworfener Ereignisse werden am aktuellen Stand freigegeben, nie am historischen', async () => {
    await seite();
    expect(h.verworfene).toHaveBeenCalledTimes(1);
    expect(h.verworfene).toHaveBeenCalledWith(SEITE, tcmsFixtures.ereignisseTalwind().ereignisse);
    h.verworfene.mockClear();
    document.body.innerHTML = '';
    kontext.historisch = true;
    await seite({ stand: '2026-10-01' });
    expect(h.verworfene).not.toHaveBeenCalled();
  });

  it('Auswahl nur aus der Liste; unbekannte ID → erstes offenes Ereignis', async () => {
    await seite({ e: 'cmvf9ned0008hdy7dfremd0000' });
    expect(h.lesen).toHaveBeenCalledWith(SEITE, expect.anything(), {
      params: { ereignisId: ereignis.id },
      query: {},
    });
  });

  it('Vier-Augen: eigener Antrag ohne „Verwerfen bestätigen“, nur Zurückziehen', async () => {
    ereignis.verwerfenAntrag = {
      antragId: '01234567-aaaa-4444-8444-0123456789ab',
      vonId: DEMO.leon,
      am: '2026-10-19T09:00:00.000Z',
      begruendung: BEGRUENDUNG,
    };
    await seite();
    expect(screen.queryByRole('button', { name: 'Verwerfen bestätigen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Antrag zurückziehen' })).toBeTruthy();
    expect(screen.getByText(/zweite Person erfolgen/)).toBeTruthy();
  });

  it('Vier-Augen: Antrag einer anderen Person kann bestätigt oder abgelehnt werden', async () => {
    ereignis.verwerfenAntrag = {
      antragId: '01234567-aaaa-4444-8444-0123456789ab',
      vonId: DEMO.anna,
      am: '2026-10-19T09:00:00.000Z',
      begruendung: BEGRUENDUNG,
    };
    ereignis.rechte.verwerfen.bestaetigen = { erlaubt: true, verweigerung: null };
    await seite();
    expect(
      (screen.getByRole('button', { name: 'Verwerfen bestätigen' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(
      screen
        .getByRole('button', { name: 'Verwerfen bestätigen' })
        .closest('form')
        ?.querySelector<HTMLInputElement>('input[name="antragId"]')?.value,
    ).toBe(ereignis.verwerfenAntrag.antragId);
    expect(screen.getByRole('button', { name: 'Ablehnen' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Antrag zurückziehen' })).toBeNull();
  });

  it('Rechte am Ereignis (TCMS s7): gesperrt sichtbar mit dem festen Text zum Grund des Dienstes', async () => {
    const knopf = (name: string | RegExp) =>
      screen.getByRole('button', { name }) as HTMLButtonElement;
    const grund = (b: HTMLButtonElement) =>
      document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
    // Fixture (Anna, NEU): abschließen nur am Zustand gescheitert, beantragen erlaubt.
    await seite();
    expect(knopf('Ereignis abschließen').disabled).toBe(true);
    expect(grund(knopf('Ereignis abschließen'))).toContain('Erst wenn jede Folge erledigt');
    expect(knopf('Verwerfen …').disabled).toBe(false);

    // Verweigerung der Person: fester Text zum Grund, nie ein Text des Dienstes.
    document.body.innerHTML = '';
    ereignis.rechte.abschliessen = { erlaubt: false, verweigerung: 'BEARBEITEN' };
    ereignis.rechte.verwerfen.beantragen = { erlaubt: false, verweigerung: 'BEARBEITEN' };
    ereignis.verwerfenAntrag = {
      antragId: '01234567-aaaa-4444-8444-0123456789ab',
      vonId: DEMO.anna,
      am: '2026-10-19T09:00:00.000Z',
      begruendung: BEGRUENDUNG,
    };
    ereignis.rechte.verwerfen.bestaetigen = { erlaubt: false, verweigerung: 'VIER_AUGEN' };
    await seite();
    expect(knopf('Ereignis abschließen').disabled).toBe(true);
    expect(grund(knopf('Ereignis abschließen'))).toBe(TCMS_KEIN_RECHT.BEARBEITEN);
    expect(knopf('Verwerfen bestätigen').disabled).toBe(true);
    expect(grund(knopf('Verwerfen bestätigen'))).toBe(TCMS_KEIN_RECHT.VIER_AUGEN);

    // Erlaubt laut Dienst: frei, auch wenn die Vorschau der Domain anders aussähe.
    document.body.innerHTML = '';
    ereignis.verwerfenAntrag = null;
    ereignis.rechte.abschliessen = { erlaubt: true, verweigerung: null };
    ereignis.rechte.verwerfen.beantragen = { erlaubt: false, verweigerung: 'BEARBEITEN' };
    await seite();
    expect(knopf('Ereignis abschließen').disabled).toBe(false);
    expect(knopf('Verwerfen …').disabled).toBe(true);
  });

  describe('Abschluss ohne Nachweis: nur mit zweiter Person (TCMS-DIENST-001)', () => {
    const NEIN = { erlaubt: false, verweigerung: null };
    const folge = (aenderung: Partial<(typeof ereignis)['folgen'][number]> = {}) => ({
      ...tcmsFixtures.ereignis0345().folgen.find((f) => f.art === 'RISIKO_NEU_BEWERTEN')!,
      ziel: 'EC-UST-02',
      status: 'ERLEDIGT' as const,
      erledigtAm: '2026-10-15T09:00:00.000Z',
      neubewertet: false,
      ...aenderung,
    });
    const hinweis = () =>
      screen.queryAllByRole('note').find((n) => n.textContent?.startsWith('Zweite Person nötig:'));
    const beschreibung = (name: string) => {
      const knopf = screen.getByRole('button', { name }) as HTMLButtonElement;
      expect(knopf.disabled).toBe(true);
      return document.getElementById(knopf.getAttribute('aria-describedby') ?? '')?.textContent;
    };

    beforeEach(() => {
      ereignis.status = 'IN_TRIAGE';
      ereignis.rechte.abschliessen = NEIN;
      ereignis.rechte.verwerfen.beantragen = { erlaubt: true, verweigerung: null };
    });

    it('Risikofolge ohne Neubewertung: gekennzeichnet, mit dem Weg über das Verwerfen', async () => {
      ereignis.folgen = [folge()];
      await seite();
      expect(screen.getByText('ohne dokumentierte Neubewertung').getAttribute('title')).toBe(
        'Kein neuer Risikostand zu dieser Folge; sie ersetzt beim Abschließen die zweite Person nicht',
      );
      expect(hinweis()!.textContent).toContain(
        'Ohne dokumentierte Neubewertung erledigt: „Risiko neu bewerten EC-UST-02“. Keine andere erledigte Folge hat einen Nachweis. Bitte „Verwerfen …“ beantragen; eine zweite Person bestätigt.',
      );
      expect(beschreibung('Ereignis abschließen')).toContain(
        'Keine erledigte Folge mit Nachweis – bitte „Verwerfen …“',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Verwerfen …' }));
      expect(screen.getByRole('dialog').textContent).toContain(
        'Nur, solange keine Folge mit Nachweis (Durchführung, Feststellung, Neubewertung) angelegt oder erledigt ist.',
      );
    });

    it('nur wirkungslose Folgen: nennt den fehlenden Nachweis', async () => {
      ereignis.folgen = [folge({ art: 'HINWEIS', ziel: null, neubewertet: null })];
      await seite();
      expect(screen.queryByText('ohne dokumentierte Neubewertung')).toBeNull();
      expect(hinweis()!.textContent).toContain('Keine erledigte Folge hat einen Nachweis');
      expect(hinweis()!.textContent).not.toContain('weitere Folge');
    });

    it.each([
      ['Neubewertung dokumentiert', () => (ereignis.folgen = [folge({ neubewertet: true })])],
      ['Folge offen', () => (ereignis.folgen = [folge({ status: 'ANGELEGT', neubewertet: null })])],
      [
        'fehlendes Recht',
        () => {
          ereignis.folgen = [folge()];
          ereignis.rechte.abschliessen = { erlaubt: false, verweigerung: 'BEARBEITEN' };
        },
      ],
      [
        'Antrag liegt schon vor',
        () => {
          ereignis.folgen = [folge()];
          ereignis.verwerfenAntrag = {
            antragId: '01234567-aaaa-4444-8444-0123456789ab',
            vonId: DEMO.anna,
            am: '2026-10-19T09:00:00.000Z',
            begruendung: BEGRUENDUNG,
          };
        },
      ],
      [
        'historischer Stand',
        () => {
          ereignis.folgen = [folge()];
          kontext.historisch = true;
        },
      ],
    ])('kein Hinweis: %s', async (fall, vorbereiten) => {
      vorbereiten();
      if (fall === 'Neubewertung dokumentiert') {
        ereignis.rechte.abschliessen = { erlaubt: true, verweigerung: null };
      }
      await seite();
      expect(hinweis()).toBeUndefined();
    });
  });

  it('„neu bewerten“ am betroffenen Risiko: im Rückblick als heutiger Wert gekennzeichnet', async () => {
    ereignis.folgen[0]!.ziel = kontext.risiken[0]!.code;
    for (const r of kontext.risiken) r.neuBewerten = r === kontext.risiken[0];
    await seite();
    expect(screen.getByText('neu bewerten')).toBeTruthy();
    document.body.innerHTML = '';
    kontext.historisch = true;
    await seite();
    expect(screen.queryByText('neu bewerten')).toBeNull();
    expect(screen.getByText('heute: neu bewerten').getAttribute('title')).toBe(
      'Heutige Markierung; ob sie zum Stichtag bestand, ist nicht dokumentiert',
    );
  });

  it('ohne Bearbeitungsrecht laut Kontext: Aktionen gesperrt mit Grund, keine Personenabfrage', async () => {
    kontext.rechte.bearbeiten = false;
    await seite();
    const knopf = screen.getByRole('button', { name: 'In Prüfung nehmen' }) as HTMLButtonElement;
    expect(knopf.disabled).toBe(true);
    expect(screen.getAllByText(TCMS_KEIN_RECHT.BEARBEITEN).length).toBeGreaterThan(0);
    expect(h.personen).not.toHaveBeenCalled();
  });

  it('Anlagen über den Abruf mit Hash; Hinweis nur für bekannte Codes', async () => {
    const sha = 'ab'.repeat(32);
    ereignis.anlagen = [
      { dateiname: 'Bescheid.pdf', mime: 'application/pdf', groesse: 2048, sha256: sha },
    ];
    await seite({ anlage: 'abweichend' });
    const link = screen.getByRole('link', { name: /Bescheid\.pdf/ });
    expect(link.getAttribute('href')).toBe(
      `/api${BASIS}/ereignisse/anlage?e=${encodeURIComponent(ereignis.id)}&h=${sha}`,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/SHA-256/);

    document.body.innerHTML = '';
    await seite({ anlage: 'constructor' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Mandant noch nicht im Tax-CMS: Hinweis statt Liste', async () => {
    h.lesenOptional.mockResolvedValue({ ok: true, daten: null, requestId: 'r' });
    await seite();
    expect(screen.getByText(/noch kein Tax-CMS eingerichtet/)).toBeTruthy();
    expect(h.lesen).not.toHaveBeenCalled();
  });

  it('erledigtes Ereignis: Verlauf und Abschluss, keine Vorschlagsauswahl', async () => {
    ereignis = tcmsFixtures.ereignis0329();
    await seite({ e: ereignis.id });
    const panel = screen.getAllByRole('region').find((r) => within(r).queryByText(ereignis.titel));
    expect(panel).toBeTruthy();
    expect(document.querySelectorAll('input[name="folge"]')).toHaveLength(0);
  });
});

// kk-tcms-qual (s9-Rest): Titel, Beschreibung, Anlagen, Vorschläge, Folgen und
// Verlauf der Ereignisse mit Richtungsmarken bleiben isoliert.
describe('Ereigniseingang – Richtungsisolation', () => {
  it.each([
    ['neues Ereignis (Portal-Meldung)', () => tcmsFixtures.ereignis0345()],
    ['erledigtes Ereignis', () => tcmsFixtures.ereignis0329()],
  ])('%s: Liste und Detail isoliert', async (_fall, fixture) => {
    kontext = markiert(kontext, ENDPUNKTE.kontextLesen.antwortSchema);
    const liste = markiert(
      tcmsFixtures.ereignisseTalwind(),
      ENDPUNKTE.ereignisseLesen.antwortSchema,
    );
    ereignis = markiert(fixture(), ENDPUNKTE.ereignisLesen.antwortSchema);
    h.lesenOptional.mockImplementation(async (_s, e: { name: string }) => ({
      ok: true,
      daten: e.name === 'kontextLesen' ? kontext : liste,
      requestId: 'r',
    }));
    const { container } = await seite({ e: ereignis.id });
    erwarteIsoliert(container, 3);
  });

  it('Anlagen: Dateiname bereinigt (RT3B-K-04) und isoliert', async () => {
    ereignis.anlagen = [
      {
        dateiname: `${MARKE}Bescheid.pdf${MARKE}`,
        mime: 'application/pdf',
        groesse: 2048,
        sha256: 'cd'.repeat(32),
      },
    ];
    await seite();
    // Die Zeichenregel nimmt die Marke heraus; der Name steht trotzdem in <bdi>.
    expect(document.body.innerHTML).not.toContain(MARKE);
    const orte = screen.getAllByText('Bescheid.pdf');
    expect(orte.length).toBeGreaterThan(0);
    for (const ort of orte) expect(ort.tagName).toBe('BDI');
  });
});

describe('Ungeklärte Anlagen aus Portal-Meldungen (kk-tcms-s10nach)', () => {
  const ANLAGE = {
    verknuepfungId: '0b6f3c1e-2d4a-4f5b-9c8d-7e6f5a4b3c2d',
    mandantId: DEMO.talwind,
    dokumentId: '5f0c7a1b-8e2d-4c3f-a1b0-9d8e7f6a5b4c',
    titel: 'Kassenbericht Oktober.csv',
    seit: new Date('2026-10-19T08:30:00Z'),
    kontaktId: DEMO.murat,
  };

  it('nur dieser Mandant; ohne ungeklärte Anlagen kein Abschnitt', async () => {
    await seite();
    expect(h.ungeklaert).toHaveBeenCalledWith(expect.anything(), {
      tenantId: DEMO.tenant,
      mandantIds: [DEMO.talwind],
    });
    expect(screen.queryByText('Ungeklärte Anlagen aus Portal-Meldungen')).toBeNull();
  });

  it('sichtbar mit Hinweis und meldender Person; Zuordnen nur für Admins/Partner', async () => {
    h.ungeklaert.mockResolvedValue([ANLAGE]);
    await seite();
    const abschnitt = screen
      .getByText('Ungeklärte Anlagen aus Portal-Meldungen')
      .closest('section') as HTMLElement;
    expect(within(abschnitt).getByText('Kassenbericht Oktober.csv')).toBeTruthy();
    expect(within(abschnitt).getByText(/gemeldet von Murat Beispiel/)).toBeTruthy();
    expect(within(abschnitt).getByText(/nicht innerhalb von 23 Stunden bestätigt/)).toBeTruthy();
    const knopf = within(abschnitt).getByRole('button', {
      name: 'Ereignis zuordnen',
    }) as HTMLButtonElement;
    expect(knopf.disabled).toBe(true);
    // kk-tcms-s11: Freigeben ebenfalls nur für Admins/Partner (gesperrt mit Grund).
    const frei = within(abschnitt).getByRole('button', { name: 'Freigeben' }) as HTMLButtonElement;
    expect(frei.disabled).toBe(true);
    expect(within(abschnitt).getAllByText(ZUORDNEN_NUR_ADMIN)).toHaveLength(2);
  });

  it('Admin: Freigeben mit Hinweis auf die Prüfung im Tax-CMS und Pflichtbegründung (kk-tcms-s11)', async () => {
    h.ungeklaert.mockResolvedValue([ANLAGE]);
    h.seite.mockResolvedValue({
      ...SEITE,
      session: { user: { ...SEITE.session.user, roles: ['ADMIN'] } },
    });
    await seite();
    const abschnitt = screen
      .getByText('Ungeklärte Anlagen aus Portal-Meldungen')
      .closest('section') as HTMLElement;
    expect(within(abschnitt).getByText(UNGEKLAERT_TEXT)).toBeTruthy();
    const frei = within(abschnitt).getByRole('button', { name: 'Freigeben' }) as HTMLButtonElement;
    expect(frei.disabled).toBe(false);
    fireEvent.click(frei);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(FREIGEBEN_HINWEIS)).toBeTruthy();
    const begruendung = dialog.querySelector<HTMLTextAreaElement>('textarea[name="begruendung"]');
    expect(begruendung?.required).toBe(true);
    expect(begruendung?.minLength).toBe(FREIGABE_BEGRUENDUNG.min);
    expect(begruendung?.maxLength).toBe(FREIGABE_BEGRUENDUNG.max);
    // Gebunden an Mandant und Verknüpfung der Seite; die Begründung kommt aus dem Formular.
    const aktion = vi.mocked(ungeklaerteAnlageFreigebenAction);
    aktion.mockResolvedValue({ ok: true });
    const text = 'Kein Ereignis führt die Anlage; Meldung nie eingegangen.';
    fireEvent.change(begruendung!, { target: { value: text } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Freigeben' }));
    await waitFor(() => expect(aktion).toHaveBeenCalledTimes(1));
    const [mandant, verknuepfung, , formData] = aktion.mock.calls[0]! as unknown as [
      string,
      string,
      unknown,
      FormData,
    ];
    expect([mandant, verknuepfung]).toEqual([DEMO.talwind, ANLAGE.verknuepfungId]);
    expect(formData.get('begruendung')).toBe(text);
  });

  it('Admin: Auswahl nur aus den Ereignissen der Liste', async () => {
    h.ungeklaert.mockResolvedValue([ANLAGE]);
    h.seite.mockResolvedValue({
      ...SEITE,
      session: { user: { ...SEITE.session.user, roles: ['ADMIN'] } },
    });
    await seite();
    const abschnitt = screen
      .getByText('Ungeklärte Anlagen aus Portal-Meldungen')
      .closest('section') as HTMLElement;
    const knopf = within(abschnitt).getByRole('button', {
      name: 'Ereignis zuordnen',
    }) as HTMLButtonElement;
    expect(knopf.disabled).toBe(false);
    fireEvent.click(knopf);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/gleicher SHA-256, gleiches Dokument/)).toBeTruthy();
    const optionen = [
      ...dialog.querySelectorAll<HTMLOptionElement>('select[name="ereignisId"] option'),
    ]
      .map((o) => o.value)
      .filter(Boolean);
    expect(optionen).toEqual(tcmsFixtures.ereignisseTalwind().ereignisse.map((x) => x.id));
  });
});
