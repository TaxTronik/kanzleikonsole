// @vitest-environment jsdom
// TCMS Stufe 3, Bereich D: Kontrollaufgabe, Ereignis melden und Freigaben im
// Portal als Render-Tests mit Antworten des Dienstes (Demo: Murat Beispiel bzw.
// Jana Beispiel, Talwind Outdoor GmbH). Schutzregeln der Anzeige:
//   - Was die Person darf (`rechte.*`, `darfFreigeben`, `sperrgrund`,
//     Codezustand, `pruefung.maengel`), kommt aus der Antwort; die Seite
//     rechnet nichts nach und zeigt den Grund.
//   - Der Bestätigungscode erscheint nie; das Eingabefeld gibt es nur bei
//     aktivem Code und es wird direkt nach dem Absenden geleert.
//   - Anlagen nur über den Abruf der kanzleikonsole.
// Fachkatalog: TCMS-DIENST-001
import type { ReactNode } from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  namen: vi.fn(),
  ansprech: vi.fn(),
  /** Dokumente der eigenen Ablage (Dateinamen der Anlagen, RT3B-K-04). */
  dokumente: vi.fn(),
  upload: true,
  /** Eigene Meldevorgänge mit offenem Ausgang. */
  offen: vi.fn(),
  klaeren: vi.fn(),
}));

// E21: Name der Instanz ohne Datenbank (server/settings/instanz-name.ts).
vi.mock('@/server/settings/instanz-name', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/settings/instanz-name')>()),
  readInstanzName: async () => 'Muster Steuerberatung',
  readInstanzNameTx: async () => 'Muster Steuerberatung',
}));
vi.mock('@/server/settings/portal-instanz-name', () => ({
  readPortalInstanzName: async () => 'Muster Steuerberatung',
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({
  portalAuth: async () => ({ user: { clientId: DEMO.talwind } }),
}));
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
vi.mock('@/server/tcms/portal-seite', () => ({
  tcmsPortalSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: (_seite: unknown, f: (tx: unknown) => unknown) =>
    f({ document: { findMany: h.dokumente } }),
}));
vi.mock('@/server/tcms/kanzlei-personen', () => ({ zustaendigePersonenTx: h.ansprech }));
vi.mock('@/server/settings/portal-features', () => ({
  readPortalFeaturesTx: async () => ({ documentUpload: h.upload }),
}));
// Aktionen werden nur gebunden, nicht ausgeführt.
vi.mock('../aufgaben/[id]/actions', () => ({
  portalAnlageEntfernenAction: vi.fn(),
  portalAnlagenHochladenAction: vi.fn(),
  portalAufgabeBestaetigenAction: vi.fn(),
  portalAufgabeSpeichernAction: vi.fn(),
  portalAufgabeZurueckgebenAction: vi.fn(),
}));
vi.mock('../ereignis/actions', () => ({
  portalEreignisMeldenAction: vi.fn(),
  portalMeldungenKlaerenAction: h.klaeren,
}));
vi.mock('@/server/tcms/portal/meldevorgang', () => ({
  offeneMeldevorgaengeTx: h.offen,
  neuerMeldeSchluessel: () => SCHLUESSEL,
}));
vi.mock('../freigaben/actions', () => ({
  portalFreigabeCodeAnfordernAction: vi.fn(),
  portalFreigebenAction: vi.fn(),
  portalKenntnisnahmeAction: vi.fn(),
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { underPortalLayout } from '@/__tests__/portal-layout';
import { renderServer as renderTree, resolveServerTree } from '@/__tests__/render-helpers';
import { chooseFiles, filesIn } from '@/__tests__/file-input';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { erwarteIsoliert, markiert } from '@/__tests__/tcms-isolation';
import { FreigabeCodeFormular, CODE_FELD } from '@/components/tcms/portal/freigabe-formulare';
import { NUR_EIGENE_MELDUNGEN } from '@/components/tcms/portal/texte';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import { TCMS_KEIN_RECHT } from '@/server/tcms/zustand';
import {
  portalAnlagenHochladenAction,
  portalAufgabeSpeichernAction,
} from '../aufgaben/[id]/actions';
import PortalKontrollaufgabePage from '../aufgaben/[id]/page';
import PortalEreignisPage from '../ereignis/page';
import PortalFreigabenPage from '../freigaben/page';

const AUFGABE = 'cmvf9ne7i007kdy7d467junj7';
const SCHLUESSEL = '3f2b8c1d-6e4a-4b7f-9a0c-1d2e3f4a5b6c';
const NAMEN: Record<string, string> = {
  [DEMO.jana]: 'Jana Beispiel',
  [DEMO.murat]: 'Murat Beispiel',
  [DEMO.sabine]: 'Sabine Musterfrau',
  [DEMO.anna]: 'StB Dr. Anna Muster',
};

const renderServer = (seite: Promise<ReactNode>) => renderTree(underPortalLayout(seite));

function seiteFuer(contactId: string) {
  return {
    ok: true,
    art: 'PORTAL',
    session: { user: { tenantId: DEMO.tenant, contactId, clientId: DEMO.talwind } },
    akteur: {},
    mandantId: DEMO.talwind,
    mandant: { id: DEMO.talwind, name: 'Talwind Outdoor GmbH' },
  };
}

/** Eigene Ablage zu den Nachweisen des Dienstes; ohne Angabe geprüft und unverändert. */
const ablage = (
  nachweise: ReturnType<typeof tcmsFixtures.portalAufgabeK23Murat>['nachweise'],
  titel: (n: (typeof nachweise)[number]) => string = (n) => n.dateiname.replace(/\.\w+$/, ''),
  scanStatus = 'CLEAN',
) =>
  nachweise.map((n) => ({
    id: n.dokumentId.toLowerCase(),
    title: titel(n),
    mimeType: n.mime,
    versions: [
      {
        mimeType: n.mime,
        sha256: Buffer.from(n.sha256, 'hex'),
        sizeBytes: BigInt(n.groesse),
        scanStatus,
        scanCompletedAt: scanStatus === 'CLEAN' ? new Date('2026-10-01T08:00:00Z') : null,
      },
    ],
  }));

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
  h.upload = true;
  h.dokumente.mockResolvedValue([]);
  h.offen.mockResolvedValue([]);
  h.klaeren.mockResolvedValue({ ok: true, meldung: 'Alle Meldungen sind übermittelt.' });
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
  h.ansprech.mockResolvedValue({
    berufstraeger: { id: DEMO.anna, name: 'StB Dr. Anna Muster' },
    hauptbearbeitung: { id: DEMO.leon, name: 'Leon Mustermann' },
  });
});

describe('Kontrollaufgabe im Portal', () => {
  let aufgabe = tcmsFixtures.portalAufgabeK23Murat();

  function inhalt(sp: Record<string, string> = {}, id = AUFGABE) {
    h.lesen.mockResolvedValue({ ok: true, daten: aufgabe, requestId: 'r' });
    return PortalKontrollaufgabePage({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(sp),
    });
  }
  const seite = (sp?: Record<string, string>, id?: string) => renderServer(inhalt(sp, id));
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    h.dokumente.mockResolvedValue(ablage(aufgabe.nachweise));
    h.seite.mockResolvedValue(seiteFuer(DEMO.murat));
  });

  it('Mängel laut Dienst, Anlagen über den Abruf, Upload mit Bearbeitungsrecht', async () => {
    await seite();
    expect(h.lesen).toHaveBeenCalledWith(
      seiteFuer(DEMO.murat),
      expect.objectContaining({ name: 'portalAufgabeLesen' }),
      { params: { durchfuehrungId: AUFGABE }, query: {} },
    );
    // Jeder Mangel des Dienstes steht in <bdi>: Abgleich auf den Absatz.
    const offen = `Noch offen: ${aufgabe.pruefung.maengel.join(' · ')}`;
    expect(
      screen.getByText((_, e) => e?.tagName === 'P' && !!e.textContent?.startsWith(offen)),
    ).toBeTruthy();
    for (const n of aufgabe.nachweise) {
      const links = screen.getAllByRole('link', {
        name: new RegExp(n.dateiname.replace('.', '\\.')),
      });
      expect(links[0]!.getAttribute('href')).toBe(
        `/api/portal/tcms/aufgaben/${AUFGABE}/anlagen/${n.id}`,
      );
    }
    expect(screen.getByLabelText('Dateien auswählen')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Entfernen/ })).toHaveLength(2);
  });

  it('bietet eine Anlage erst nach der Virenprüfung zum Abruf an', async () => {
    h.dokumente.mockResolvedValue(ablage(aufgabe.nachweise, undefined, 'PENDING'));
    await seite();
    const anlagen = within(screen.getByRole('region', { name: 'Anlagen' }));
    expect(anlagen.queryAllByRole('link')).toEqual([]);
    expect(anlagen.getAllByText('Virenprüfung läuft')).toHaveLength(aufgabe.nachweise.length);
  });

  it('Entwurf speichern lässt begonnene Anlagen samt Hinweis und den Fokus stehen', async () => {
    vi.mocked(portalAnlagenHochladenAction).mockResolvedValue({
      ok: true,
      warnung: '1 von 2 Dateien hochgeladen. Noch nicht versucht: b.csv.',
    });
    vi.mocked(portalAufgabeSpeichernAction).mockResolvedValue({
      ok: true,
      meldung: 'Entwurf gespeichert.',
    });
    const { rerender } = await seite();
    const dateien = screen.getByLabelText<HTMLInputElement>('Dateien auswählen');
    chooseFiles(dateien, [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')]);
    await act(async () => void fireEvent.submit(dateien.form!));
    const kommentar = () => screen.getByLabelText<HTMLInputElement>('Kommentar zu Schritt 1');
    fireEvent.change(kommentar(), { target: { value: ' Stichprobe geprüft ' } });
    const speichern = screen.getByRole('button', { name: 'Entwurf speichern' });
    speichern.focus();
    await act(async () => void fireEvent.click(speichern));

    aufgabe.inhalt = 'nach dem Speichern';
    aufgabe.schritte[0]!.kommentar = 'Stichprobe geprüft';
    rerender(<>{await resolveServerTree(underPortalLayout(inhalt()))}</>);
    expect(kommentar().value).toBe('Stichprobe geprüft');
    expect(screen.getByText('Entwurf gespeichert.')).toBeTruthy();
    expect(document.activeElement).toBe(speichern);
    expect(screen.getByLabelText('Dateien auswählen')).toBe(dateien);
    expect(filesIn(dateien)).toEqual(['a.csv', 'b.csv']);
    expect(screen.getByText(/^1 von 2 Dateien hochgeladen/)).toBeTruthy();
  });

  it('RT3B-K-04: Dateinamen der Anlagen aus der eigenen Ablage, sonst bereinigt – nie der Dienstwert', async () => {
    const [eins, zwei] = aufgabe.nachweise;
    eins!.dateiname = 'Rechnung\u202efdp.exe';
    zwei!.dateiname = 'Liste\u2066/../\u2069x.csv';
    eins!.mime = 'application/pdf';
    h.dokumente.mockResolvedValue(ablage([eins!], () => 'Kassenbericht Oktober'));
    await seite();
    // Nur freigegebene Dokumente des Sitzungsmandanten (wie die Auslieferung im Portal).
    expect(h.dokumente).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          clientId: DEMO.talwind,
          deletedAt: null,
          sharedWithClientAt: { not: null },
        }),
      }),
    );
    const html = document.body.innerHTML;
    expect(html).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
    expect(
      screen.getAllByRole('link', { name: /Kassenbericht Oktober\.pdf/ })[0]!.getAttribute('href'),
    ).toBe(`/api/portal/tcms/aufgaben/${AUFGABE}/anlagen/${eins!.id}`);
    expect(html).not.toContain('fdp.exe');
    // Ohne Dokument in der eigenen Ablage gibt es nichts abzurufen.
    expect(screen.getAllByText('Liste_.._x.csv').length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Liste_/ })).toBeNull();
  });

  it('Kennzahlen laut Dienst (TCMS s7): Differenz und Lage statt „wird berechnet“', async () => {
    aufgabe.kontrolle.kennzahlen = [
      { key: 'soll', label: 'Soll laut Report', sollEur: null, differenzAus: null },
      { key: 'ist', label: 'Ist laut Ablage', sollEur: null, differenzAus: null },
      { key: 'diff', label: 'Differenz', sollEur: null, differenzAus: ['soll', 'ist'] },
    ] as never;
    aufgabe.werte = [
      { key: 'soll', wert: 1000, bemerkung: '', erklaert: false },
      { key: 'ist', wert: 900, bemerkung: '', erklaert: false },
      { key: 'diff', wert: null, bemerkung: '', erklaert: false },
    ];
    aufgabe.pruefung.kennzahlen = [
      {
        key: 'soll',
        label: 'Soll laut Report',
        wert: 1000,
        abweichung: null,
        lage: null,
        berechnet: false,
      },
      {
        key: 'ist',
        label: 'Ist laut Ablage',
        wert: 900,
        abweichung: null,
        lage: null,
        berechnet: false,
      },
      {
        key: 'diff',
        label: 'Differenz',
        wert: 100,
        abweichung: 100,
        lage: 'AUSSERHALB',
        berechnet: true,
      },
    ];
    await seite();
    expect(screen.queryByText(/wird vom Tax-CMS berechnet/)).toBeNull();
    const zeile = screen.getByRole('rowheader', { name: /^Differenz/ }).closest('tr')!;
    expect(zeile.textContent).toContain('100,00');
    expect(zeile.textContent).toContain('außerhalb Toleranz');
  });

  it('ohne Bearbeitungsrecht laut Dienst: kein Upload, kein Entfernen, Grund sichtbar', async () => {
    aufgabe.rechte.bearbeiten = {
      erlaubt: false,
      grund: 'Nur die zugewiesene Person.',
      verweigerung: 'PORTAL_ZUGEORDNET',
    };
    await seite();
    expect(screen.queryByLabelText('Dateien auswählen')).toBeNull();
    expect(screen.queryByRole('button', { name: /Entfernen/ })).toBeNull();
    expect(screen.getAllByText(/Nur die zugewiesene Person\./).length).toBeGreaterThan(0);
  });

  it('Bestätigen sendet die Fassung, die die Seite gezeigt hat', async () => {
    aufgabe = tcmsFixtures.portalAufgabeK23Murat();
    aufgabe.status = 'ZUR_GEGENZEICHNUNG';
    aufgabe.kontrolle.gegenzeichnungMandant = true;
    aufgabe.rechte.mandantBestaetigen = { erlaubt: true, grund: null, verweigerung: null };
    const { container } = await renderServer(inhalt());
    const knopf = within(container).getByRole('button', { name: /Vollständigkeit bestätigen/ });
    expect(knopf).toHaveProperty('disabled', false);
    expect(knopf.closest('form')!.querySelector<HTMLInputElement>('[name="bisher"]')?.value).toBe(
      aufgabe.fassung,
    );
  });

  it('Portal-Uploads in der Kanzlei aus: Hinweis statt Upload', async () => {
    h.upload = false;
    await seite();
    expect(screen.queryByLabelText('Dateien auswählen')).toBeNull();
    expect(screen.getByText(/nicht freigeschaltet/)).toBeTruthy();
  });

  it('Hinweis nach Abruf nur für bekannte Codes', async () => {
    await seite({ anlage: 'abweichend' });
    expect(screen.getByRole('alert').textContent).toMatch(/nicht ausgeliefert/);
    document.body.innerHTML = '';
    await seite({ anlage: '__proto__' });
    expect(screen.queryByText(/nicht ausgeliefert/)).toBeNull();
  });

  it('ungültige ID oder zum Stichtag nicht vorhanden: 404', async () => {
    await expect(seite({}, '../x')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(h.lesen).not.toHaveBeenCalled();
    aufgabe.vorhandenZumStand = false;
    await expect(seite()).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('Ereignis melden', () => {
  function lesen(u = tcmsFixtures.portalUebersichtJana(), m = tcmsFixtures.portalMeldungenJana()) {
    h.lesen.mockImplementation(async (_s, e: { name: string }) => ({
      ok: true,
      daten: e.name === 'portalMeldungenLesen' ? m : u,
      requestId: 'r',
    }));
  }

  beforeEach(() => {
    h.seite.mockResolvedValue(seiteFuer(DEMO.jana));
  });

  it('mit Melderecht: Formular und bisherige Meldungen', async () => {
    lesen();
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('form', { name: 'Ereignis melden' })).toBeTruthy();
    expect(screen.getAllByText('2026-T-0345').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Anlagen (optional)')).toBeTruthy();
  });

  it('ohne Melderecht laut Dienst (`melden` der Meldungen, TCMS s7): Formular gesperrt mit festem Hinweis', async () => {
    const m = tcmsFixtures.portalMeldungenJana();
    m.melden = false;
    // Die Übersicht erlaubt weiterhin – maßgeblich ist das Kennzeichen der Meldungen.
    lesen(tcmsFixtures.portalUebersichtJana(), m);
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    const senden = screen.getByRole('button', { name: /Ereignis melden/ }) as HTMLButtonElement;
    expect(senden.disabled).toBe(true);
    expect(
      screen.getAllByText(TCMS_KEIN_RECHT.PORTAL_ROLLE, { exact: false }).length,
    ).toBeGreaterThan(0);
  });

  it('ohne Leserecht im Portal (TCMS s8): Hinweis, dass nur eigene Meldungen erscheinen', async () => {
    lesen();
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText(NUR_EIGENE_MELDUNGEN)).toBeNull();
    document.body.innerHTML = '';
    const u = tcmsFixtures.portalUebersichtJana();
    u.rechte.portalLesen = false;
    lesen(u);
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(NUR_EIGENE_MELDUNGEN)).toBeTruthy();
  });

  it('sagt ab 20 Meldungen, dass ältere hier fehlen', async () => {
    const m = tcmsFixtures.portalMeldungenJana();
    const [vorlage] = m.meldungen;
    const hinweis = async (anzahl: number) => {
      m.meldungen = Array.from({ length: anzahl }, (_, i) => ({ ...vorlage!, id: `m-${i}` }));
      lesen(tcmsFixtures.portalUebersichtJana(), m);
      await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
      const bereich = screen.getByRole('region', { name: 'Ihre bisherigen Meldungen' });
      const ergebnis = {
        hinweis: Boolean(within(bereich).queryByText(/höchstens die 20 neuesten Meldungen/)),
        zahl: Boolean(within(bereich).queryByText(String(anzahl))),
      };
      document.body.innerHTML = '';
      return ergebnis;
    };
    expect(await hinweis(19)).toEqual({ hinweis: false, zahl: true });
    // Eine 20 neben der Überschrift läse sich als Gesamtzahl.
    expect(await hinweis(20)).toEqual({ hinweis: true, zahl: false });
  });

  it('Idempotenzschlüssel je Formular als verstecktes Feld', async () => {
    lesen();
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    const form = screen.getByRole('form', { name: 'Ereignis melden' }) as HTMLFormElement;
    const feld = form.querySelector<HTMLInputElement>('input[name="idempotenzSchluessel"]');
    expect(feld?.type).toBe('hidden');
    // Im Browser je Einhängen ein eigener Schlüssel (meldung-schluessel.test.tsx).
    expect(feld?.value).toMatch(/^[0-9a-f-]{36}$/);
    expect(feld?.value).not.toBe(SCHLUESSEL);
    // Ohne offene Vorgänge: kein Abschnitt, keine automatische Klärung.
    expect(h.offen).toHaveBeenCalledWith(expect.anything(), {
      tenantId: DEMO.tenant,
      mandantId: DEMO.talwind,
      kontaktId: DEMO.jana,
    });
    expect(screen.queryByText('Meldungen in Übermittlung')).toBeNull();
    expect(h.klaeren).not.toHaveBeenCalled();
  });

  it('offene Meldungen der Person: Liste ohne Inhalt, beim Öffnen genau einmal geklärt', async () => {
    lesen();
    h.offen.mockResolvedValue([
      {
        id: 'a1b2c3d4-0000-4000-8000-000000000001',
        gesendetAm: new Date('2026-10-20T09:15:00Z'),
        versuche: 1,
        anlagen: 2,
        faellig: true,
      },
      {
        id: 'a1b2c3d4-0000-4000-8000-000000000002',
        gesendetAm: null,
        versuche: 0,
        anlagen: 0,
        faellig: false,
      },
    ]);
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    const abschnitt = screen.getByText('Meldungen in Übermittlung').closest('section')!;
    expect(abschnitt.textContent).toMatch(/Eingang noch nicht bestätigt · 2 Anlagen · 2\. Versuch/);
    expect(abschnitt.textContent).toContain('Meldung wird vorbereitet · ohne Anlagen');
    expect(abschnitt.textContent).toContain('Bitte melden Sie das Ereignis nicht erneut.');
    await waitFor(() => expect(h.klaeren).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Alle Meldungen sind übermittelt.')).toBeTruthy();
    expect(h.klaeren).toHaveBeenCalledTimes(1);
  });

  it('nichts fällig (Versuch läuft): keine automatische Klärung, Knopf gesperrt', async () => {
    lesen();
    h.offen.mockResolvedValue([
      {
        id: 'a1b2c3d4-0000-4000-8000-000000000003',
        gesendetAm: new Date('2026-10-20T09:15:00Z'),
        versuche: 0,
        anlagen: 1,
        faellig: false,
      },
    ]);
    await renderServer(PortalEreignisPage({ searchParams: Promise.resolve({}) }));
    const knopf = screen.getByRole('button', {
      name: /Jetzt erneut übermitteln/,
    }) as HTMLButtonElement;
    expect(knopf.disabled).toBe(true);
    expect(h.klaeren).not.toHaveBeenCalled();
  });

  it('Bestätigung nur für eine Vorgangsnummer aus der eigenen Liste', async () => {
    lesen();
    await renderServer(
      PortalEreignisPage({ searchParams: Promise.resolve({ gemeldet: '2026-T-0345' }) }),
    );
    expect(screen.getByText('Vorgangsnummer: 2026-T-0345')).toBeTruthy();
    expect(screen.getByText(/meldet sich Leon Mustermann/)).toBeTruthy();
    document.body.innerHTML = '';
    await renderServer(
      PortalEreignisPage({ searchParams: Promise.resolve({ gemeldet: '<b>x</b>' }) }),
    );
    expect(screen.queryByText(/Vorgangsnummer/)).toBeNull();
  });
});

describe('Freigaben und Kenntnisnahmen', () => {
  let freigaben = tcmsFixtures.portalFreigabenJana();

  async function seite() {
    h.lesen.mockResolvedValue({ ok: true, daten: freigaben, requestId: 'r' });
    return renderServer(PortalFreigabenPage({ searchParams: Promise.resolve({}) }));
  }

  function beschreibung() {
    return freigaben.freigaben.find((f) => f.art === 'BESCHREIBUNG')!;
  }

  beforeEach(() => {
    freigaben = tcmsFixtures.portalFreigabenJana();
    h.seite.mockResolvedValue(seiteFuer(DEMO.jana));
  });

  it('Code noch nicht angefordert: nur Anfordern, kein Eingabefeld; fremde Kenntnisnahme mit Grund', async () => {
    await seite();
    expect(
      screen.getByRole('button', { name: /Bestätigungscode per E-Mail anfordern/ }),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Bestätigungscode (6 Ziffern)')).toBeNull();
    expect(
      screen.getByText('Diese Kenntnisnahme ist an eine andere Person gerichtet.'),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /gelesen/ })).toBeNull();
  });

  it('aktiver Code: Eingabefeld (leer, ohne Vorbelegung) und Restversuche laut Dienst', async () => {
    beschreibung().code = {
      status: 'AKTIV',
      ablauf: '2026-10-19T18:00:00.000Z',
      verbleibendeVersuche: 4,
    };
    await seite();
    const feld = screen.getByLabelText('Bestätigungscode (6 Ziffern)') as HTMLInputElement;
    expect(feld.value).toBe('');
    expect(feld.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.getByText(/noch 4 Versuche/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Code erneut senden/ })).toBeTruthy();
  });

  it('abgelaufener Code: kein Eingabefeld, neuen Code anfordern; vor dem Ablaufdatum (Schlüsselwechsel) ohne Datum', async () => {
    beschreibung().code = {
      status: 'ABGELAUFEN',
      ablauf: '2026-10-01T18:00:00.000Z',
      verbleibendeVersuche: 5,
    };
    await seite();
    expect(screen.queryByLabelText('Bestätigungscode (6 Ziffern)')).toBeNull();
    expect(
      screen.getByRole('button', { name: /Neuen Bestätigungscode per E-Mail anfordern/ }),
    ).toBeTruthy();
    expect(screen.getByText(/am 01\.10\.2026 abgelaufen/)).toBeTruthy();
    document.body.innerHTML = '';
    beschreibung().code = {
      status: 'ABGELAUFEN',
      ablauf: '2999-01-01T00:00:00.000Z',
      verbleibendeVersuche: 5,
    };
    await seite();
    expect(
      screen.getByText('Der Code ist nicht mehr gültig. Bitte fordern Sie einen neuen an.'),
    ).toBeTruthy();
    expect(screen.queryByText(/2999/)).toBeNull();
  });

  it('gesperrter Code: weder Eingabe noch Anfordern', async () => {
    beschreibung().code = { status: 'GESPERRT', ablauf: null, verbleibendeVersuche: 0 };
    await seite();
    expect(screen.queryByLabelText('Bestätigungscode (6 Ziffern)')).toBeNull();
    expect(screen.queryByRole('button', { name: /anfordern|erneut senden/ })).toBeNull();
    expect(screen.getByText(/nach mehreren Fehlversuchen gesperrt/)).toBeTruthy();
  });

  it('vorgelegte Fassung über die gemeinsame Darstellung der Beschreibung (eingefroren, mit SHA-256)', async () => {
    const f = beschreibung();
    await seite();
    const karte = screen.getByRole('article', { name: new RegExp(f.titel) });
    expect(within(karte).getByText('Vorgelegte Fassung, durch SHA-256 gebunden.')).toBeTruthy();
    // Bausteine des Snapshots wie in der Kanzlei: eingefroren, ohne erfundene Daten.
    expect(within(karte).getAllByText(/eingefroren/).length).toBeGreaterThan(0);
    expect(within(karte).getByText(/enthält nur die Gliederung/)).toBeTruthy();
    expect(karte.querySelector(`#freigabe-${f.id}-teilbereich`)).not.toBeNull();
  });

  it('ohne Freigaberecht laut Dienst: Grund statt Bedienung', async () => {
    const f = beschreibung();
    f.darfFreigeben = false;
    f.sperrgrund = 'Nur die adressierte Person kann freigeben.';
    await seite();
    expect(screen.getByText('Nur die adressierte Person kann freigeben.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /anfordern/ })).toBeNull();
  });
});

describe('FreigabeCodeFormular', () => {
  it('liest den Code einmal, leert das Feld sofort und zeigt ihn nie an', async () => {
    let gesendet: string | null = null;
    const aktion = vi.fn(async (_v: unknown, fd: FormData) => {
      gesendet = String(fd.get(CODE_FELD));
      return { ok: false as const, error: 'Der Code stimmt nicht. Noch 2 Versuche.' };
    });
    render(<FreigabeCodeFormular aktion={aktion} freigabeTitel="CMS-Beschreibung v1.2" />);
    const feld = screen.getByLabelText('Bestätigungscode (6 Ziffern)') as HTMLInputElement;
    fireEvent.change(feld, { target: { value: '481516' } });
    await act(async () => {
      fireEvent.submit(feld.form!);
    });
    expect(feld.value).toBe('');
    await waitFor(() => expect(aktion).toHaveBeenCalledTimes(1));
    expect(gesendet).toBe('481516');
    await waitFor(() => expect(screen.getByText(/Noch 2 Versuche/)).toBeTruthy());
    expect(document.body.innerHTML).not.toContain('481516');
  });
});

// Texte des Dienstes im Portal (Aufgabe, Anlagen,
// Meldungen, Freigaben samt vorgelegter Beschreibung) bleiben isoliert.
describe('Portal – Richtungsisolation', () => {
  it('Kontrollaufgabe mit Anlagen', async () => {
    h.seite.mockResolvedValue(seiteFuer(DEMO.murat));
    h.lesen.mockResolvedValue({
      ok: true,
      daten: markiert(
        tcmsFixtures.portalAufgabeK23Murat(),
        ENDPUNKTE.portalAufgabeLesen.antwortSchema,
      ),
      requestId: 'r',
    });
    h.dokumente.mockResolvedValue(ablage(tcmsFixtures.portalAufgabeK23Murat().nachweise));
    const { container } = await renderServer(
      PortalKontrollaufgabePage({
        params: Promise.resolve({ id: AUFGABE }),
        searchParams: Promise.resolve({}),
      }),
    );
    erwarteIsoliert(container, 3);
    // Dateinamen der Anlagen kommen aus der eigenen Ablage oder bereinigt aus
    // dem Dienst (RT3B-K-04) und tragen deshalb keine Marke mehr; isoliert
    // stehen sie trotzdem: an Link, Herunterladen und Entfernen in <bdi>.
    const anlagen = within(screen.getByRole('region', { name: 'Anlagen' }));
    for (const n of tcmsFixtures.portalAufgabeK23Murat().nachweise) {
      const orte = anlagen.getAllByText(n.dateiname);
      expect(orte.length, n.dateiname).toBeGreaterThanOrEqual(3);
      for (const ort of orte) expect(ort.tagName, n.dateiname).toBe('BDI');
    }
  });

  it('Ereignis melden mit bisherigen Meldungen', async () => {
    h.seite.mockResolvedValue(seiteFuer(DEMO.jana));
    const u = markiert(
      tcmsFixtures.portalUebersichtJana(),
      ENDPUNKTE.portalUebersichtLesen.antwortSchema,
    );
    const m = markiert(
      tcmsFixtures.portalMeldungenJana(),
      ENDPUNKTE.portalMeldungenLesen.antwortSchema,
    );
    h.lesen.mockImplementation(async (_s, e: { name: string }) => ({
      ok: true,
      daten: e.name === 'portalMeldungenLesen' ? m : u,
      requestId: 'r',
    }));
    const { container } = await renderServer(
      PortalEreignisPage({ searchParams: Promise.resolve({}) }),
    );
    erwarteIsoliert(container, 1);
  });

  it('Freigaben und vorgelegte Beschreibung', async () => {
    h.seite.mockResolvedValue(seiteFuer(DEMO.jana));
    h.lesen.mockResolvedValue({
      ok: true,
      daten: markiert(
        tcmsFixtures.portalFreigabenJana(),
        ENDPUNKTE.portalFreigabenLesen.antwortSchema,
      ),
      requestId: 'r',
    });
    const { container } = await renderServer(
      PortalFreigabenPage({ searchParams: Promise.resolve({}) }),
    );
    erwarteIsoliert(container, 3);
  });
});
