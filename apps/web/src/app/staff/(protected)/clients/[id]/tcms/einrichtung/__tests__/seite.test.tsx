// @vitest-environment jsdom
// TCMS Stufe 3, Bereich A: Einrichtungsassistent als Render-Test mit der
// Antwort des Dienstes (Entwurf nach Schritt 4, Demo-Mandant Bergkamm). Die
// Seiten-Helfer sind gemockt; ihre Prüfkette testet
// server/tcms/__tests__/seite.test.ts. Geprüft wird, was die Seite aus der
// Antwort macht: Plan und offene Punkte nur aus dem Dienst, Personen nur aus
// der kanzleikonsole bzw. den Rollen des Mandanten, Schreibrecht laut Dienst.
// Fachkatalog: TCMS-DIENST-001
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  zust: vi.fn(),
  portal: vi.fn(),
  speichern: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../actions', async (orig) => ({
  ...(await orig<typeof import('../actions')>()),
  einrichtungSpeichernAction: h.speichern,
}));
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
vi.mock('@/server/tcms/personen', async (orig) => ({
  ...(await orig<typeof import('@/server/tcms/personen')>()),
  kontakteMitPortalzugangTx: h.portal,
}));
vi.mock('@/server/tcms/seite', () => ({
  tcmsMandantSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsLesenOptional: h.lesenOptional,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: h.tenantLesen,
}));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { tippe } from '@/components/ui/__tests__/tippen';
import { renderServer, resolveServerTree } from '@/__tests__/render-helpers';
import { erwarteIsoliert, markiert } from '@/__tests__/tcms-isolation';
import { ENDPUNKTE } from '@taxtronik/tcms-contract';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import { TCMS_KEIN_RECHT } from '@/server/tcms/zustand';
import TcmsEinrichtungPage from '../page';
import { KEIN_EMPFAENGER_MIT_PORTALZUGANG, OHNE_PORTALZUGANG } from '@/components/tcms/empfaenger';
import {
  GEGENZEICHNUNG_PFLICHT,
  OHNE_GEGENZEICHNUNG,
  OHNE_VERTRETUNG,
  PERSON_BITTE_WAEHLEN,
} from '../schritte';

const LEA = 'b1000000-0000-4000-8000-000000000051';
const NILS = 'b1000000-0000-4000-8000-000000000052';
const FREMD = 'b1000000-0000-4000-8000-0000000000ff';
const BASIS = `/staff/clients/${DEMO.bergkamm}/tcms`;
const seiteMit = (roles: string[] = ['EMPLOYEE']) => ({
  ok: true,
  art: 'MANDANT',
  session: { user: { tenantId: DEMO.tenant, staffId: DEMO.anna, roles } },
  akteur: {},
  mandantId: DEMO.bergkamm,
  mandant: { id: DEMO.bergkamm, name: 'Bergkamm Sport GmbH', datevNo: null },
  basis: BASIS,
});
const NAMEN: Record<string, string> = {
  [DEMO.anna]: 'StB Dr. Anna Muster',
  [LEA]: 'Lea Probe',
  [NILS]: 'Nils Ohm',
};
const ZUST = {
  berufstraeger: { id: DEMO.anna, name: 'StB Dr. Anna Muster' },
  bearbeitung: { id: DEMO.leon, name: 'Leon Mustermann' },
  kanzlei: [
    { id: DEMO.leon, name: 'Leon Mustermann' },
    { id: DEMO.anna, name: 'StB Dr. Anna Muster' },
    { id: DEMO.thomas, name: 'Thomas Probe' },
  ],
  vertretung: { id: DEMO.thomas, name: 'Thomas Probe' },
};

function antwort(e = tcmsFixtures.einrichtungBergkamm()) {
  h.lesenOptional.mockResolvedValue({ ok: true, daten: e, requestId: 'r' });
  return e;
}

const seite = (sp: Record<string, string>) =>
  TcmsEinrichtungPage({
    params: Promise.resolve({ id: DEMO.bergkamm }),
    searchParams: Promise.resolve(sp),
  });
const rendern = (sp: Record<string, string> = {}) => renderServer(seite(sp));

beforeEach(() => {
  vi.clearAllMocks();
  h.seite.mockResolvedValue(seiteMit());
  // Tenant-Lesen führt die Funktion aus; die Datenzugriffe dahinter sind gemockt.
  h.tenantLesen.mockImplementation(async (_seite: unknown, f: (tx: unknown) => unknown) =>
    f({ tx: true }),
  );
  h.zust.mockResolvedValue(ZUST);
  h.portal.mockResolvedValue(new Set([LEA, NILS]));
  h.lesen.mockResolvedValue({ ok: true, daten: tcmsFixtures.kontakteBergkamm(), requestId: 'r' });
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
});

describe('Einrichtungsassistent', () => {
  it('liest mit der Zuständigkeit der kanzleikonsole und öffnet den nächsten offenen Schritt', async () => {
    antwort();
    const { container } = await rendern();
    expect(h.lesenOptional).toHaveBeenCalledWith(
      expect.objectContaining({ mandantId: DEMO.bergkamm }),
      expect.objectContaining({ name: 'einrichtungLesen' }),
      {
        query: {
          berufstraegerId: DEMO.anna,
          bearbeitungId: DEMO.leon,
          vertretungId: DEMO.thomas,
        },
      },
    );
    const leiste = screen.getByRole('navigation', { name: 'Schritte des Einrichtungsassistenten' });
    expect(within(leiste).getAllByRole('link')).toHaveLength(4);
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain(
      '5 Kontrollvorschlag',
    );
    const offen = screen.getByRole('region', { name: 'Kontrollvorschlag' });
    expect(within(offen).getByText('Schritt 5 von 5')).toBeTruthy();
    // Zuständigkeiten: Kanzleipersonen aus der kanzleikonsole, Mandant nur Kontakte mit Rolle.
    const durch = within(offen).getByRole('combobox', { name: 'Durchführend K-EC-09' });
    expect([...durch.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Lea Probe',
      'Nils Ohm',
    ]);
    const kanzlei = within(offen).getByRole('combobox', { name: 'Durchführend K-EC-03' });
    expect([...kanzlei.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Leon Mustermann',
      'StB Dr. Anna Muster',
      'Thomas Probe',
    ]);
    expect(
      within(offen).getByRole('combobox', {
        name: 'Gegenzeichnung K-EC-04 (Pflicht bei Schlüsselkontrolle)',
      }),
    ).toBeTruthy();
    // Prüflast und Durchführungen aus dem Plan des Dienstes.
    const geplant = within(offen).getByText('Durchführungen im Wirksamkeitszeitraum geplant');
    expect(geplant.previousElementSibling?.textContent).toBe('62');
    expect(within(offen).getByRole('button', { name: /Tax-CMS Version 1 anlegen/ })).toBeTruthy();
    // Erledigte Schritte als Kurzfassung mit Werten des Dienstes.
    const risiken = screen.getByRole('region', { name: /4 · Risikovorschlag/ });
    expect(risiken.textContent).toContain('11 übernommen');
    expect(risiken.textContent).toContain('1 begründet abgelehnt');
    const ziele = screen.getByRole('region', { name: /3 · Compliance-Ziele/ });
    expect(ziele.textContent).toContain('Freigabe bei Lea Probe anfordern');
    // Ansprechpersonen des Mandanten aus den Rollen, Katalog nur für Admin.
    expect(container.textContent).toContain('Lea Probe (Geschäftsführerin)');
    expect(screen.queryByRole('link', { name: 'Katalog des Pakets ansehen' })).toBeNull();
  });

  it('Schritt aus der Adresse nur bis zum erreichbaren; Schritt 1 mit beschrifteter Paketvorlage', async () => {
    const e = antwort();
    e.entwurf!.abgeschlossen = 0;
    const { container } = await rendern({ schritt: '4' });
    expect(container.querySelector('[aria-current="step"]')?.textContent).toContain(
      '1 Teilbereich',
    );
    expect(screen.getByRole('radio', { name: /Umsatzsteuer & Erlös-Datenkette/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Organschaft \(geplant\)/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: /Zurück/ })).toHaveProperty('disabled', true);
    // Spätere Schritte ohne Link.
    expect(
      screen.getByRole('region', { name: /5 · Kontrollvorschlag/ }).querySelector('a'),
    ).toBeNull();
  });

  it.each(['0', '-1', 'abc', '2.5', '99'])(
    'ungültiger Schritt „%s“: nächster offener',
    async (s) => {
      antwort();
      const { container } = await rendern({ schritt: s });
      expect(container.querySelector('[aria-current="step"]')?.textContent).toContain('5');
    },
  );

  it('Profil: neue Monatsangaben nach „heute“ des Dienstes, nicht nach der Uhr des Web-Servers (TCMS s7)', async () => {
    const e = antwort();
    e.heute = '2027-03-05';
    await rendern({ schritt: '2' });
    const profil = screen.getByRole('region', { name: /Geschäftsprofil/ });
    fireEvent.click(within(profil).getByRole('button', { name: /Lager hinzufügen/ }));
    const n = within(profil).getAllByRole('combobox', { name: /^Lager \d+: Land$/ }).length;
    const beginn = within(profil).getByLabelText(`Lager ${n}: Beginn`) as HTMLInputElement;
    expect(beginn.value).toBe('2027-03');
  });

  // Vollprüfung 2026-12-21 (H10): `type="number"` las „1.500“ als 1,5.
  it.each<[string, number, number]>([
    ['1.500', 1500, 1500],
    ['2.500,00', 2500, 2500],
    ['2500,00', 2500, 2500],
    ['12,50', 12.5, 12],
  ])('Beträge: „%s“ geht als %s in Profil und Ziele', async (text, umsatz, grenze) => {
    const daten = (container: HTMLElement) =>
      JSON.parse(container.querySelector<HTMLInputElement>('input[name="daten"]')!.value);
    const feld = (label: string) => screen.getAllByLabelText<HTMLInputElement>(label)[0]!;

    antwort();
    const profil = await rendern({ schritt: '2' });
    for (const label of [
      'Vorjahresumsatz',
      'EU-Fernverkäufe Vorjahr',
      'EU-Fernverkäufe laufendes Jahr',
    ]) {
      tippe(feld(label), text);
      expect(feld(label).value).toBe(text);
    }
    expect(daten(profil.container).profil.p10).toEqual({
      vorjahresumsatzEur: umsatz,
      euFernverkaeufeVorjahrEur: umsatz,
      euFernverkaeufeLfdEur: umsatz,
    });
    profil.unmount();

    // Die Wesentlichkeitsgrenze kennt laut Vertrag nur volle Euro.
    const ziele = await rendern({ schritt: '3' });
    tippe(feld('Wesentlichkeitsgrenze (€)'), text);
    if (Number.isInteger(umsatz)) {
      expect(feld('Wesentlichkeitsgrenze (€)').validity.valid).toBe(true);
      expect(daten(ziele.container).ziele[0].wesentlichkeitEur).toBe(grenze);
    } else {
      expect(feld('Wesentlichkeitsgrenze (€)').validity.valid).toBe(false);
      expect(screen.getByText('Bitte keine Nachkommastellen angeben.')).toBeTruthy();
    }
  });

  it('zeigt die offenen Punkte des Dienstes zum geöffneten Schritt', async () => {
    const e = antwort();
    e.pruefung = [{ schritt: 3, fehler: ['Freigabe: Empfänger ist keine gesetzliche Vertretung'] }];
    await rendern({ schritt: '3' });
    const hinweis = screen.getByRole('note');
    expect(hinweis.textContent).toContain('Noch offen in diesem Schritt');
    expect(hinweis.textContent).toContain('Empfänger ist keine gesetzliche Vertretung');
    // Empfänger der Zielfreigabe: nur gesetzliche Vertretung laut Dienst UND Rolle des Mandanten.
    const gv = screen.getByRole('combobox', { name: 'Empfänger' });
    expect([...gv.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Bitte wählen …',
      'Lea Probe (gesetzliche Vertretung)',
    ]);
  });

  it('kk-tcms-s11: gesetzliche Vertretung ohne Portalzugang nicht wählbar, mit Hinweis', async () => {
    const e = antwort();
    e.entwurf!.freigabe = { anfordern: true, empfaengerId: null };
    h.portal.mockResolvedValue(new Set());
    await rendern({ schritt: '3' });
    expect(h.portal).toHaveBeenCalledWith(
      { tx: true },
      { tenantId: DEMO.tenant, mandantId: DEMO.bergkamm },
      e.gesetzlicheVertreter,
    );
    const gv = screen.getByRole('combobox', { name: 'Empfänger' }) as HTMLSelectElement;
    expect([...gv.options].map((o) => [o.textContent, o.disabled])).toEqual([
      ['Bitte wählen …', false],
      [`Lea Probe (gesetzliche Vertretung) (${OHNE_PORTALZUGANG})`, true],
    ]);
    expect(screen.getByText(new RegExp(KEIN_EMPFAENGER_MIT_PORTALZUGANG))).toBeTruthy();
  });

  it('kk-tcms-s11: ohne Portalzugang lässt sich die Freigabe nicht neu anfordern (Kästchen gesperrt)', async () => {
    const e = antwort();
    e.entwurf!.freigabe = { anfordern: false, empfaengerId: null };
    h.portal.mockResolvedValue(new Set());
    await rendern({ schritt: '3' });
    const kaestchen = screen.getByRole('checkbox', {
      name: 'Freigabe beim Mandanten anfordern',
    }) as HTMLInputElement;
    expect(kaestchen.disabled).toBe(true);
  });

  it('ohne Schreibrecht des Dienstes: Hinweis, Formular gesperrt, keine Knöpfe aktiv', async () => {
    const e = antwort();
    e.darfBearbeiten = false;
    const { container } = await rendern();
    expect(container.textContent).toContain(TCMS_KEIN_RECHT.BEARBEITEN);
    const fs = container.querySelector('form fieldset') as HTMLFieldSetElement;
    expect(fs.disabled).toBe(true);
    for (const name of [/Entwurf speichern/, /Version 1 anlegen/]) {
      expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true);
    }
  });

  it('vorbelegte Person ohne Zugriff bleibt sichtbar und markiert', async () => {
    const e = antwort();
    e.plan!.kontrollen.find((k) => k.code === 'K-EC-03')!.zust.durchfuehrendId = FREMD;
    await rendern();
    const sel = screen.getByRole('combobox', { name: 'Durchführend K-EC-03' }) as HTMLSelectElement;
    expect(sel.value).toBe(FREMD);
    expect(sel.selectedOptions[0]!.textContent).toBe('Person ohne Zugriff – bitte ändern');
  });

  it('unbekannte Personen kommen als null (TCMS s10): keine leere Auswahl als Person, Gegenzeichnung verständlich', async () => {
    const e = antwort();
    // Berufsträger:in und Hauptbearbeitung unbekannt: Der Dienst setzt nichts
    // vor; bei Kanzleikontrollen bleibt auch die Gegenzeichnung offen.
    for (const code of ['K-EC-03', 'K-EC-04']) {
      const k = e.plan!.kontrollen.find((x) => x.code === code)!;
      k.zust = { ...k.zust, durchfuehrendId: null, vertretungId: null, gegenzeichnerId: null };
    }
    e.entwurf!.freigabe = { anfordern: true, empfaengerId: null };
    const { container } = await rendern();
    const optionen = (name: string) => {
      const sel = screen.getByRole('combobox', { name }) as HTMLSelectElement;
      return {
        sel,
        texte: [...sel.options].map((o) => o.textContent),
        leer: [...sel.options].filter((o) => o.value === ''),
      };
    };
    // Durchführend (Pflicht): nur ein gesperrter Platzhalter, keine wählbare leere Person.
    const durch = optionen('Durchführend K-EC-03');
    expect(durch.sel.value).toBe('');
    expect(durch.sel.selectedOptions[0]!.textContent).toBe(PERSON_BITTE_WAEHLEN);
    expect(durch.leer).toHaveLength(1);
    expect(durch.leer[0]!.disabled).toBe(true);
    expect(durch.texte).not.toContain('—');
    expect(durch.texte).toEqual([PERSON_BITTE_WAEHLEN, ...ZUST.kanzlei.map((p) => p.name)]);
    // Vertretung (optional): „keine Vertretung“ statt eines leeren Eintrags.
    const vertretung = optionen('Vertretung K-EC-03');
    expect(vertretung.sel.selectedOptions[0]!.textContent).toBe(OHNE_VERTRETUNG);
    expect(vertretung.leer[0]!.disabled).toBe(false);
    // Gegenzeichnung null: ohne Schlüssel „keine Gegenzeichnung“ (wählbar), mit
    // Schlüssel ein gesperrter Pflicht-Platzhalter.
    const gegen = optionen('Gegenzeichnung K-EC-03');
    expect(gegen.sel.value).toBe('');
    expect(gegen.sel.selectedOptions[0]!.textContent).toBe(OHNE_GEGENZEICHNUNG);
    expect(gegen.leer[0]!.disabled).toBe(false);
    const pflicht = optionen('Gegenzeichnung K-EC-04 (Pflicht bei Schlüsselkontrolle)');
    expect(pflicht.sel.selectedOptions[0]!.textContent).toBe(GEGENZEICHNUNG_PFLICHT);
    expect(pflicht.leer[0]!.disabled).toBe(true);
    // Nirgends ein Platzhalter „—“ als Person.
    for (const sel of container.querySelectorAll('select')) {
      expect([...sel.options].map((o) => o.textContent)).not.toContain('—');
    }
    // Zielfreigabe ohne Empfänger: fester Text statt „—“.
    expect(container.textContent).toContain(
      'Freigabe bei der noch zu wählenden gesetzlichen Vertretung anfordern',
    );
    expect(container.textContent).toContain(
      'wird bei der noch zu wählenden gesetzlichen Vertretung angefordert',
    );
    expect(container.textContent).not.toContain('bei —');
  });

  it('gesetzte Personen: keine leere Auswahl bei Pflichtrollen', async () => {
    antwort();
    await rendern();
    const sel = screen.getByRole('combobox', { name: 'Durchführend K-EC-03' }) as HTMLSelectElement;
    expect([...sel.options].some((o) => o.value === '')).toBe(false);
  });

  it('Admin sieht den Verweis auf den Katalog', async () => {
    antwort();
    h.seite.mockResolvedValue(seiteMit(['ADMIN']));
    await rendern();
    expect(
      screen.getByRole('link', { name: 'Katalog des Pakets ansehen' }).getAttribute('href'),
    ).toBe('/staff/tcms/katalog');
  });

  it('eingerichtet: kein Assistent, Verweise in die Bereiche', async () => {
    antwort(tcmsFixtures.einrichtungTalwind());
    await rendern();
    expect(
      screen.getByText(/Das Tax-CMS ist eingerichtet – Version 1 vom 01\.03\.2026/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Geschäftsprofil' }).getAttribute('href')).toBe(
      `${BASIS}/profil`,
    );
    expect(h.lesen).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('Mandant nicht im Tax-CMS: Verweis auf das Cockpit, keine weiteren Abfragen', async () => {
    h.lesenOptional.mockResolvedValue({ ok: true, daten: null, requestId: null });
    await rendern();
    expect(screen.getByRole('link', { name: 'Zum Cockpit' }).getAttribute('href')).toBe(BASIS);
    expect(h.lesen).not.toHaveBeenCalled();
    expect(h.namen).not.toHaveBeenCalled();
  });

  it('Antwort ohne Entwurf/Plan: Störungszustand statt erratener Daten', async () => {
    const e = antwort();
    e.plan = null;
    await rendern();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('r');
  });

  it('Störung des Dienstes: Zustand mit requestId', async () => {
    h.lesenOptional.mockResolvedValue({
      ok: false,
      zustand: { art: 'NICHT_ERREICHBAR', requestId: 'req-7' },
    });
    await rendern();
    expect(screen.getByRole('heading', { name: 'Tax-CMS derzeit nicht erreichbar' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('req-7');
  });
});

// Schlussprüfung 2026-12-22: Jeder gespeicherte Stand baut den Schritt neu auf; die
// Meldung verschwand dabei, bevor sie jemand lesen konnte.
describe('Einrichtungsassistent – Meldung nach dem Speichern', () => {
  it('bleibt nach dem Neuaufbau stehen, übernimmt den Fokus und weicht einem Fehler', async () => {
    const e = antwort();
    const { rerender } = await rendern({ schritt: '3' });
    const speichern = async () => {
      const knopf = screen.getByRole('button', { name: 'Entwurf speichern' });
      knopf.focus();
      await act(async () => void fireEvent.click(knopf));
    };
    const neu = async () => rerender(<>{await resolveServerTree(seite({ schritt: '3' }))}</>);
    h.speichern.mockResolvedValue({ ok: true, meldung: 'Entwurf gespeichert.' });
    await speichern();
    e.entwurf = { ...e.entwurf!, stand: (e.entwurf!.stand ?? 0) + 1 };
    await neu();
    expect(document.activeElement).toBe(screen.getByText('Entwurf gespeichert.'));

    h.speichern.mockResolvedValue({ ok: false, error: 'Inzwischen geändert.' });
    await speichern();
    expect(screen.queryByText('Entwurf gespeichert.')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Inzwischen geändert.');
  });

  it('gilt nur für den gespeicherten Schritt', async () => {
    antwort();
    const { rerender } = await rendern({ schritt: '3' });
    h.speichern.mockResolvedValue({ ok: true, meldung: 'Entwurf gespeichert.' });
    await act(
      async () => void fireEvent.click(screen.getByRole('button', { name: 'Entwurf speichern' })),
    );
    expect(screen.getByText('Entwurf gespeichert.')).toBeTruthy();
    rerender(<>{await resolveServerTree(seite({ schritt: '1' }))}</>);
    expect(screen.queryByText('Entwurf gespeichert.')).toBeNull();
  });
});

// kk-tcms-qual (s9-Rest): Texte des Einrichtungsentwurfs isoliert, je Schritt.
describe('Einrichtungsassistent – Richtungsisolation', () => {
  it.each(['1', '2', '3', '4', '5'])('Schritt %s', async (schritt) => {
    antwort(markiert(tcmsFixtures.einrichtungBergkamm(), ENDPUNKTE.einrichtungLesen.antwortSchema));
    const { container } = await rendern({ schritt });
    erwarteIsoliert(container, 1);
  });
});
