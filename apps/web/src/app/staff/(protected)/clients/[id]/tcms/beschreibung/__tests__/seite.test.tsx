// @vitest-environment jsdom
// TCMS Stufe 3, Bereich A: CMS-Beschreibung als Render-Test mit der Antwort
// des Dienstes (Demo-Mandant Talwind: v1.0 abgelöst, v1.1 freigegeben, v1.2
// beim Mandanten, v1.3 Entwurf). Die Seiten-Helfer sind gemockt; ihre
// Prüfkette testet server/tcms/__tests__/seite.test.ts. Geprüft wird:
// eingefrorene Versionen zeigen genau den eingefrorenen Inhalt mit Hash und
// bieten keine Bearbeitung an; lebende Bausteine zeigen Namen der
// kanzleikonsole; Aktionen je Status, Vier-Augen-Hinweis, Empfänger der
// Freigabe nur gesetzliche Vertretungen dieses Mandanten; ohne aktiven
// Portalzugang nicht wählbar, mit Hinweis (kk-tcms-s11).
// Fachkatalog: TCMS-DIENST-001, TCMS-AKTEUR-001
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  zust: vi.fn(),
  portal: vi.fn(),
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
vi.mock('@/server/tcms/programm/zustaendigkeit', () => ({ tcmsZustaendigkeitTx: h.zust }));
vi.mock('@/server/tcms/personen', () => ({ kontakteMitPortalzugangTx: h.portal }));
vi.mock('@/server/tcms/seite', () => ({
  tcmsMandantSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsLesenOptional: h.lesenOptional,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: h.tenantLesen,
}));
vi.mock('../actions', async (original) => ({
  ...(await original<typeof import('../actions')>()),
  abschnittSpeichernAction: vi.fn(),
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { renderServer } from '@/__tests__/render-helpers';
import { erwarteIsoliert, markiert } from '@/__tests__/tcms-isolation';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import { TCMS_KEIN_RECHT } from '@/server/tcms/zustand';
import TcmsBeschreibungPage from '../page';
import { abschnittSpeichernAction } from '../actions';
import { KEIN_EMPFAENGER_MIT_PORTALZUGANG, OHNE_PORTALZUGANG } from '@/components/tcms/empfaenger';

const BASIS = `/staff/clients/${DEMO.talwind}/tcms`;
const V12 = 'cmvf9k8n20093g87donaw4i34';
const V13 = 'cmvf9k8n80094g87dcb19jjso';
const SEITE = {
  ok: true,
  art: 'MANDANT',
  session: { user: { tenantId: DEMO.tenant, staffId: DEMO.anna, roles: ['EMPLOYEE'] } },
  akteur: {},
  mandantId: DEMO.talwind,
  mandant: { id: DEMO.talwind, name: 'Talwind Outdoor GmbH', datevNo: null },
  basis: BASIS,
};
const NAMEN: Record<string, string> = {
  [DEMO.anna]: 'StB Dr. Anna Muster',
  [DEMO.leon]: 'Leon Mustermann',
  [DEMO.jana]: 'Jana Beispiel',
  [DEMO.murat]: 'Murat Beispiel',
};
const ZUST = {
  berufstraeger: { id: DEMO.anna, name: 'StB Dr. Anna Muster' },
  bearbeitung: { id: DEMO.leon, name: 'Leon Mustermann' },
  kanzlei: [],
  vertretung: null,
};

function daten() {
  const kontext = tcmsFixtures.kontextTalwind();
  const b = tcmsFixtures.beschreibungTalwind();
  h.lesenOptional.mockResolvedValue({ ok: true, daten: kontext, requestId: 'r' });
  h.lesen.mockResolvedValue({ ok: true, daten: b, requestId: 'r' });
  return { kontext, b };
}

async function rendern(sp: Record<string, string> = {}) {
  return renderServer(
    TcmsBeschreibungPage({
      params: Promise.resolve({ id: DEMO.talwind }),
      searchParams: Promise.resolve(sp),
    }),
  );
}

function abschnitt() {
  return screen.getByRole('region', { name: /^(Abschnitt|Anhang|Gesamtansicht)/ });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(SEITE);
  // Tenant-Lesen führt die Funktion aus; die Datenzugriffe dahinter sind gemockt.
  h.tenantLesen.mockImplementation(async (_seite: unknown, f: (tx: unknown) => unknown) =>
    f({ tx: true }),
  );
  h.zust.mockResolvedValue(ZUST);
  h.portal.mockResolvedValue(new Set([DEMO.jana, DEMO.murat]));
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) =>
      id ? (NAMEN[id.toLowerCase()] ?? UNBEKANNTE_PERSON) : KEINE_PERSON,
    bekannt: (id: string | null) => !!id && id.toLowerCase() in NAMEN,
  }));
});

describe('CMS-Beschreibung', () => {
  it('aktueller Entwurf: Zuständigkeit an den Dienst, Bearbeiten und Einreichen angeboten', async () => {
    daten();
    await rendern();
    expect(h.lesen).toHaveBeenCalledWith(
      SEITE,
      expect.objectContaining({ name: 'beschreibungLesen' }),
      { query: { berufstraegerId: DEMO.anna, bearbeitungId: DEMO.leon } },
    );
    expect(screen.getByText('Version 1.3 · Entwurf')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Zur Kanzlei-Review einreichen/ })).toHaveProperty(
      'disabled',
      false,
    );
    const karte = abschnitt();
    expect(within(karte).getByRole('heading').textContent).toBe(
      'Abschnitt 0 – Teilbereich und Abgrenzung',
    );
    expect(
      within(karte)
        .getByRole('link', { name: /Bearbeiten/ })
        .getAttribute('href'),
    ).toBe(`${BASIS}/beschreibung?bearbeiten=1`);
    // Versionen neueste zuerst; aktuelle markiert.
    const versionen = screen.getByRole('region', { name: 'Versionen' });
    const links = within(versionen).getAllByRole('link');
    expect(links.map((l) => l.textContent?.match(/v\d\.\d/)?.[0])).toEqual([
      'v1.3',
      'v1.2',
      'v1.1',
      'v1.0',
    ]);
    expect(links[0]!.getAttribute('aria-current')).toBe('true');
    // Kein eingefrorener Inhalt für den Entwurf.
    const snap = screen.getByRole('region', { name: 'Eingefrorener Inhalt' });
    expect(snap.textContent).toContain('Lebende Bausteine zeigen den Stand 19.10.2026');
  });

  it('lebende Bausteine: Namen aus der kanzleikonsole statt Text des Dienstes', async () => {
    daten();
    await rendern({ abschnitt: 'organisation' });
    const karte = abschnitt();
    expect(karte.textContent).toContain('Gesetzliche Vertretung: Jana Beispiel');
    expect(karte.textContent).toContain('Berufsträger:in (Kanzlei): StB Dr. Anna Muster');
    // K-EC-23: Gegenzeichnung beim Mandanten als Feld (TCMS s7), Name aus der kanzleikonsole.
    const k23 = [...karte.querySelectorAll('tr')].find((tr) =>
      tr.textContent?.includes('K-EC-23'),
    )!;
    expect(k23.querySelectorAll('td')[4]!.textContent).toBe(
      `${NAMEN[DEMO.sabine] ?? UNBEKANNTE_PERSON} (Mandant)`,
    );
    // ID ohne Namen in der kanzleikonsole: „Unbekannte Person“, nie der Platzhalter des Dienstes.
    expect(karte.textContent).toContain(UNBEKANNTE_PERSON);
    expect(karte.textContent).toContain('automatisch · Stand 19.10.2026');
    expect(h.namen.mock.calls[0]![1]).toEqual(
      expect.arrayContaining([DEMO.jana, DEMO.murat, DEMO.anna, DEMO.leon]),
    );
  });

  it('eingefrorene Version: Inhalt mit Hash, eingefrorene Namen, keine Bearbeitung', async () => {
    const { b } = daten();
    const v12 = b.versionen.find((v) => v.id === V12)!;
    v12.snapshot!.bausteine = {
      VERANTWORTUNG: {
        rollen: [
          { rolle: 'Gesetzliche Vertretung', name: 'Jana Beispiel-Alt', personId: DEMO.jana },
        ],
        kontrollen: [],
      },
    } as never;
    await rendern({ version: V12, abschnitt: 'organisation', bearbeiten: '1' });
    expect(screen.getByText('Version 1.2 · Zur Mandantenfreigabe')).toBeTruthy();
    const karte = abschnitt();
    // Eingefrorener Name (Snapshot), nicht der heutige Name der kanzleikonsole.
    expect(karte.textContent).toContain('Gesetzliche Vertretung: Jana Beispiel-Alt');
    expect(karte.textContent).toContain('eingefroren');
    expect(within(karte).queryByRole('link', { name: /Bearbeiten/ })).toBeNull();
    expect(karte.querySelector('textarea')).toBeNull();
    expect(karte.textContent).toContain('Nur Entwürfe sind bearbeitbar');
    const snap = screen.getByRole('region', { name: 'Eingefrorener Inhalt' });
    expect(snap.textContent).toContain(
      'SHA-256 85050466cd367af859c683d047f4797ec64f2a757f31e84e1a4089ad34d808d3',
    );
    expect(snap.textContent).toContain('Hash geprüft: Inhalt unverändert');
    // Hinweis auf die offene Anforderung mit Empfänger aus der kanzleikonsole.
    const hinweis = screen
      .getAllByRole('note')
      .find((n) => n.textContent?.includes('Zur Freigabe'))!;
    expect(hinweis.textContent).toContain('Zur Freigabe bei Jana Beispiel');
    expect(within(hinweis).getByRole('link').getAttribute('href')).toBe(`${BASIS}/kommunikation`);
    expect(screen.getByText(/wartet auf Freigabe durch den/)).toBeTruthy();
  });

  it.each([
    [
      'unzustellbar',
      {
        zweck: 'FREIGABE_ANGEFORDERT',
        erstelltAm: '2026-10-02T08:00:00.000Z',
        status: 'UNZUSTELLBAR',
        am: '2026-10-09T08:00:00.000Z',
        grund: 'EMPFAENGER_UNGUELTIG',
      },
      'Empfänger gehört nicht (mehr) zu diesem Mandanten',
    ],
    [
      'verworfen',
      {
        zweck: 'FREIGABE_CODE',
        erstelltAm: '2026-10-02T08:00:00.000Z',
        status: 'VERWORFEN',
        am: '2026-10-03T08:00:00.000Z',
      },
      'Code galt nicht mehr',
    ],
  ] as const)(
    'Anforderung %s: Status im Hinweis und Neuadressierung über Kommunikation',
    async (_fall, zustellung, grund) => {
      const { b } = daten();
      b.freigaben[0]!.zustellung = { ...zustellung };
      await rendern({ version: V12 });
      const hinweis = screen
        .getAllByRole('note')
        .find((n) => n.textContent?.includes('Zur Freigabe'))!;
      expect(hinweis.textContent).toContain(
        'Die gesetzliche Vertretung hat die Anforderung nicht erhalten.',
      );
      expect(hinweis.textContent).toContain(grund);
      const link = within(hinweis).getByRole('link', { name: 'Neu adressieren (Kommunikation)' });
      expect(link.getAttribute('href')).toBe(`${BASIS}/kommunikation`);
    },
  );

  it('Anforderung zugestellt: Status ohne Aufforderung', async () => {
    const { b } = daten();
    b.freigaben[0]!.zustellung = {
      zweck: 'FREIGABE_ANGEFORDERT',
      erstelltAm: '2026-10-02T08:00:00.000Z',
      status: 'ZUGESTELLT',
      am: '2026-10-02T08:01:00.000Z',
    };
    await rendern({ version: V12 });
    const hinweis = screen
      .getAllByRole('note')
      .find((n) => n.textContent?.includes('Zur Freigabe'))!;
    expect(hinweis.textContent).toContain('Nachricht zugestellt (vom Mailserver angenommen)');
    expect(hinweis.textContent).not.toContain('nicht erhalten');
    expect(within(hinweis).getByRole('link').textContent).toBe('Empfänger ändern (Kommunikation)');
  });

  it('Snapshot ohne Bausteindaten: Hinweis statt lebender Daten', async () => {
    daten();
    await rendern({ version: V12, abschnitt: 'organisation' });
    const karte = abschnitt();
    expect(karte.textContent).toContain('Dieser Snapshot enthält nur die Gliederung');
    expect(karte.textContent).not.toContain('Jana Beispiel');
  });

  it('abweichender Hash: Warnung als Alarm', async () => {
    const { b } = daten();
    b.versionen.find((v) => v.id === V12)!.snapshotGeprueft = false;
    await rendern({ version: V12 });
    expect(screen.getByRole('alert').textContent).toContain('Hash weicht vom gespeicherten');
  });

  it('Bearbeiten öffnet den Editor nur für den Entwurf', async () => {
    const { b } = daten();
    await rendern({ bearbeiten: '1' });
    const karte = abschnitt();
    const v13 = b.versionen.find((v) => v.id === V13)!;
    // Gesehener Stand: das Merkmal des Dienstes zum gezeigten Abschnitt (TCMS-DIENST-001).
    const gesehen = v13.abschnittMerkmale!.find((x) => x.key === 'teilbereich')!.sha256;
    const bisher = () => karte.querySelector<HTMLInputElement>('input[name="bisher"]')!.value;
    expect(bisher()).toBe(gesehen);
    expect(karte.querySelectorAll('textarea[name="text"]').length).toBeGreaterThan(0);
    expect((karte.querySelector('input[name="versionId"]') as HTMLInputElement).value).toBe(V13);

    // Nach dem Speichern nennt derselbe Editor den gespeicherten Stand als gesehen.
    vi.mocked(abschnittSpeichernAction).mockResolvedValue({
      ok: true,
      revision: 'b'.repeat(64),
      meldung: 'Abschnitt in Version 1.3 gespeichert.',
    });
    const formular = karte.querySelector('form')!;
    fireEvent.submit(formular);
    expect(await within(karte).findByText('Abschnitt in Version 1.3 gespeichert.')).toBeTruthy();
    expect(bisher()).toBe('b'.repeat(64));
    fireEvent.submit(formular);
    await waitFor(() => expect(abschnittSpeichernAction).toHaveBeenCalledTimes(2));
    const gesendet = vi
      .mocked(abschnittSpeichernAction)
      .mock.calls.map((c) => (c.at(-1) as FormData).get('bisher'));
    expect(gesendet).toEqual([gesehen, 'b'.repeat(64)]);
  });

  it.each([
    [DEMO.anna, true],
    [DEMO.leon, false],
  ])(
    'Kanzlei-Review: wer mitgearbeitet hat (%s), bekommt den Abschluss nicht angeboten',
    async (letzte, gesperrt) => {
      const { b } = daten();
      Object.assign(b.versionen.at(-1)!, {
        status: 'KANZLEI_REVIEW',
        anzeige: 'KANZLEI_REVIEW',
        letzteBearbeitung: DEMO.leon,
        bearbeitende: [letzte, DEMO.leon],
        abschnitteSha256: 'c'.repeat(64),
      });
      await rendern();
      const knopf = screen.getByRole('button', { name: /Review abschließen/ });
      expect(knopf).toHaveProperty('disabled', gesperrt);
      expect(
        knopf.closest('form')?.querySelector<HTMLInputElement>('input[name="abschnitteSha256"]')
          ?.value,
      ).toBe('c'.repeat(64));
      expect(screen.getByRole('button', { name: /Zurück in den Entwurf/ })).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: /Freigabe beim Mandanten anfordern/ }),
      ).toBeNull();
    },
  );

  it('nach der Review: Freigabe anfordern nur an gesetzliche Vertretungen dieses Mandanten', async () => {
    const { b, kontext } = daten();
    Object.assign(b.versionen.at(-1)!, {
      status: 'KANZLEI_REVIEW',
      anzeige: 'KANZLEI_REVIEW',
      reviewVon: DEMO.leon,
      reviewAm: '2026-10-18T10:00:00.000Z',
    });
    // Rolle GV ohne Eintrag in `gesetzlicheVertreter` des Dienstes: nicht wählbar.
    kontext.kontaktRollen.push({
      kontaktId: DEMO.murat,
      rolle: 'GESETZLICHER_VERTRETER',
      funktion: null,
    });
    await rendern();
    fireEvent.click(screen.getByRole('button', { name: /Freigabe beim Mandanten anfordern/ }));
    const dialog = screen.getByRole('dialog');
    const auswahl = within(dialog).getByRole('combobox', {
      name: 'Empfänger (gesetzliche Vertretung)',
    });
    expect([...auswahl.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Jana Beispiel',
    ]);
    expect(dialog.textContent).toContain(
      'Die offene Anforderung für Version 1.2 wird zurückgezogen.',
    );
    expect((dialog.querySelector('input[name="versionId"]') as HTMLInputElement).value).toBe(V13);
  });

  it('kk-tcms-s11: gesetzliche Vertretung ohne Portalzugang nicht wählbar, mit Hinweis', async () => {
    const { b, kontext } = daten();
    Object.assign(b.versionen.at(-1)!, {
      status: 'KANZLEI_REVIEW',
      anzeige: 'KANZLEI_REVIEW',
      reviewVon: DEMO.leon,
      reviewAm: '2026-10-18T10:00:00.000Z',
    });
    // Murat ist ebenfalls gesetzliche Vertretung, hat aber keinen Portalzugang.
    kontext.kontaktRollen.push({
      kontaktId: DEMO.murat,
      rolle: 'GESETZLICHER_VERTRETER',
      funktion: null,
    });
    b.gesetzlicheVertreter.push(DEMO.murat);
    h.portal.mockResolvedValue(new Set([DEMO.jana]));
    await rendern();
    expect(h.portal).toHaveBeenCalledWith(
      { tx: true },
      { tenantId: DEMO.tenant, mandantId: DEMO.talwind },
      expect.arrayContaining([DEMO.jana, DEMO.murat]),
    );
    fireEvent.click(screen.getByRole('button', { name: /Freigabe beim Mandanten anfordern/ }));
    const auswahl = within(screen.getByRole('dialog')).getByRole('combobox', {
      name: 'Empfänger (gesetzliche Vertretung)',
    }) as HTMLSelectElement;
    const optionen = [...auswahl.options].map((o) => [o.textContent, o.disabled]);
    expect(optionen).toEqual([
      ['Jana Beispiel', false],
      [`Murat Beispiel (${OHNE_PORTALZUGANG})`, true],
    ]);
    // Einzige wählbare Person: vorausgewählt.
    expect(auswahl.value).toBe(DEMO.jana);
  });

  it('kk-tcms-s11: ohne Portalzugang aller gesetzlichen Vertretungen ist „Freigabe anfordern“ gesperrt', async () => {
    const { b } = daten();
    Object.assign(b.versionen.at(-1)!, {
      status: 'KANZLEI_REVIEW',
      anzeige: 'KANZLEI_REVIEW',
      reviewVon: DEMO.leon,
      reviewAm: '2026-10-18T10:00:00.000Z',
    });
    h.portal.mockResolvedValue(new Set());
    await rendern();
    const knopf = screen.getByRole('button', { name: /Freigabe beim Mandanten anfordern/ });
    expect(knopf).toHaveProperty('disabled', true);
    expect(screen.getByText(KEIN_EMPFAENGER_MIT_PORTALZUGANG)).toBeTruthy();
  });

  it('ohne Schreibrecht: Aktionen gesperrt mit Grund, keine Bearbeitung', async () => {
    const { b } = daten();
    b.darfBearbeiten = false;
    await rendern();
    expect(screen.getByRole('button', { name: /Zur Kanzlei-Review einreichen/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: /Neue Version anlegen/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(within(abschnitt()).queryByRole('link', { name: /Bearbeiten/ })).toBeNull();
    expect(screen.getAllByText(TCMS_KEIN_RECHT.BEARBEITEN).length).toBeGreaterThan(0);
  });

  it('historischer Stand: Stichtag an den Dienst, Links behalten ihn, nur Lesen', async () => {
    const { b, kontext } = daten();
    Object.assign(kontext, { historisch: true, stand: '2026-09-30' });
    Object.assign(b, { historisch: true, stand: '2026-09-30' });
    await rendern({ stand: '2026-09-30' });
    expect(h.lesen.mock.calls[0]![2]).toEqual({
      query: { stand: '2026-09-30', berufstraegerId: DEMO.anna, bearbeitungId: DEMO.leon },
    });
    expect(screen.getByText('Stand zum Stichtag – nur Lesen')).toBeTruthy();
    const gliederung = screen.getByRole('navigation', { name: 'Gliederung der CMS-Beschreibung' });
    for (const a of within(gliederung).getAllByRole('link')) {
      expect(a.getAttribute('href')).toContain('stand=2026-09-30');
    }
    expect(within(abschnitt()).queryByRole('link', { name: /Bearbeiten/ })).toBeNull();
  });

  it('Gliederung: Freitext nur aus unsichtbaren Zeichen bleibt eine Lücke (TCMS-DIENST-001)', async () => {
    const { b } = daten();
    const luecken = async (text: string) => {
      for (const v of b.versionen) {
        v.abschnitte = [{ key: 'teilbereich', bloecke: [{ typ: 'text', text }] }];
      }
      document.body.innerHTML = '';
      await rendern();
      const nav = screen.getByRole('navigation', { name: 'Gliederung der CMS-Beschreibung' });
      return [
        within(nav).getAllByText('(Lücke)').length,
        within(nav).getByText(/^Lücken \(/).textContent,
      ];
    };
    expect(await luecken('Umsatzsteuer')).toEqual([8, 'Lücken (8)']);
    expect(await luecken('\u200b\u2800\u2060')).toEqual([9, 'Lücken (9)']);
  });

  it('Freigabeverlauf: ältere Schritte bleiben hinter „Ältere Schritte“ erreichbar', async () => {
    const { b } = daten();
    b.zurueckweisungen = Array.from({ length: 12 }, (_, i) => ({
      ...b.zurueckweisungen[0],
      nummer: `0.${i + 1}`,
      actorId: DEMO.anna,
      begruendung: `Rückgabegrund ${i + 1}`,
      at: new Date(Date.UTC(2020, 0, 1 + i)).toISOString(),
    })) as typeof b.zurueckweisungen;
    await rendern();
    const karte = screen.getByRole('region', { name: 'Freigabeverlauf' });
    for (let i = 1; i <= 12; i += 1) {
      expect(karte.textContent).toContain(`„Rückgabegrund ${i}“`);
    }
    expect(within(karte).getByText(/^Ältere Schritte \(\d+\)$/)).toBeTruthy();
  });

  it('ohne Versionen: erste Version anlegen', async () => {
    const { b } = daten();
    b.versionen = [];
    b.freigaben = [];
    await rendern();
    expect(screen.getByRole('button', { name: /Erste Version anlegen/ })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('ohne Programm bzw. ohne Mandant im Tax-CMS: kein Abruf der Beschreibung', async () => {
    const { kontext } = daten();
    kontext.programm = null;
    await rendern();
    expect(
      screen.getByText('Für diesen Mandanten ist noch kein Tax-CMS eingerichtet.'),
    ).toBeTruthy();
    h.lesenOptional.mockResolvedValue({ ok: true, daten: null, requestId: null });
    await rendern();
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.tenantLesen).not.toHaveBeenCalled();
  });
});

// kk-tcms-qual (s9-Rest): Texte der Beschreibung (Abschnitte, Bausteine,
// eingefrorene Namen, Versionen) mit Richtungsmarken bleiben isoliert.
describe('CMS-Beschreibung – Richtungsisolation', () => {
  function markierteDaten() {
    const kontext = markiert(tcmsFixtures.kontextTalwind(), ENDPUNKTE.kontextLesen.antwortSchema);
    const b = markiert(
      tcmsFixtures.beschreibungTalwind(),
      ENDPUNKTE.beschreibungLesen.antwortSchema,
    );
    h.lesenOptional.mockResolvedValue({ ok: true, daten: kontext, requestId: 'r' });
    h.lesen.mockResolvedValue({ ok: true, daten: b, requestId: 'r' });
    return { kontext, b };
  }

  it.each<Record<string, string>>([{}, { abschnitt: 'organisation' }, { abschnitt: 'gesamt' }])(
    'Entwurf %o: Abschnitte, Bausteine und Versionen isoliert',
    async (sp) => {
      markierteDaten();
      const { container } = await rendern(sp);
      erwarteIsoliert(container, 3);
    },
  );

  it('eingefrorene Version: Inhalt und eingefrorene Namen isoliert', async () => {
    const { b } = markierteDaten();
    const v12 = b.versionen.find((v) => v.id === V12)!;
    v12.snapshot!.bausteine = {
      VERANTWORTUNG: {
        rollen: [
          {
            rolle: '\u200fGesetzliche Vertretung\u200f',
            name: '\u200fJana Beispiel-Alt\u200f',
            personId: DEMO.jana,
          },
        ],
        kontrollen: [],
      },
    } as never;
    for (const abschnitt of ['organisation', 'gesamt']) {
      const { container, unmount } = await rendern({ version: V12, abschnitt });
      erwarteIsoliert(container, 2);
      unmount();
    }
  });
});
