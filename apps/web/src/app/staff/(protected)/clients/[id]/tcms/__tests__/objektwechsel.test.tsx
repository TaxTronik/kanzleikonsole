// @vitest-environment jsdom
// Detailbereiche der Tax-CMS-Seiten beim Wechsel des Objekts über die Liste
// (Suchparameter: dieselbe Seite rendert neu) und nach dem Speichern
// (Revalidierung mit neuen Props). Seiten und Formulare sind echt; ersetzt sind
// der Dienst (Demo-Antworten) und die Aktionen. Vollprüfung 2026-12-21:
//   - M77: „Zuständigkeiten ändern“ zeigt und sendet immer die Personen der
//     gewählten Kontrolle in ihrem aktuellen Stand;
//   - N69: Eine Erfolgsmeldung steht nur beim Objekt, zu dem sie gehört, und
//     die Rückmeldung der Sammelfreigabe bleibt stehen, auch wenn danach kein
//     Risiko mehr auswählbar ist oder der Filter keines mehr zeigt.
// Fachkatalog: TCMS-DIENST-001
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TcmsAktionsErgebnis } from '@/components/tcms/ergebnis';

const h = vi.hoisted(() => ({
  seite: vi.fn(),
  lesen: vi.fn(),
  lesenOptional: vi.fn(),
  namen: vi.fn(),
  tenantLesen: vi.fn(),
  /** Letzte Formulardaten und Antwort der ersetzten Aktionen. */
  gesendet: [] as FormData[],
  antwort: { ok: true } as object,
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
vi.mock('@/server/tcms/seite', () => ({
  tcmsMandantSeite: h.seite,
  tcmsLesen: h.lesen,
  tcmsLesenOptional: h.lesenOptional,
  tcmsNamenLesen: h.namen,
  tcmsTenantLesen: h.tenantLesen,
}));
vi.mock('@/server/tcms/durchfuehrung/abgleich', () => ({ verworfeneEreignisseFreigeben: vi.fn() }));
/** Jede Aktion der Seiten: Formulardaten merken, feste Antwort. */
async function aktionsModul(original: () => Promise<object>) {
  const aktion = async (...args: unknown[]) => {
    h.gesendet.push(args.at(-1) as FormData);
    return h.antwort;
  };
  return Object.fromEntries(Object.keys(await original()).map((name) => [name, aktion]));
}
vi.mock('../kontrollen/actions', (original) => aktionsModul(original));
vi.mock('../risiken/actions', (original) => aktionsModul(original));
vi.mock('../ereignisse/actions', (original) => aktionsModul(original));
vi.mock('../laender/actions', (original) => aktionsModul(original));

import { DEMO, tcmsFixtures } from '@/__tests__/tcms-fixtures';
import { resolveServerTree } from '@/__tests__/render-helpers';
import { KEINE_PERSON, UNBEKANNTE_PERSON } from '@/server/tcms/namen';
import TcmsEreignissePage from '../ereignisse/page';
import TcmsKontrollenPage from '../kontrollen/page';
import TcmsLaenderPage from '../laender/page';
import TcmsRisikenPage from '../risiken/page';

const SEITE = {
  ok: true,
  art: 'MANDANT',
  session: { user: { tenantId: DEMO.tenant, staffId: DEMO.anna, roles: [] } },
  akteur: {},
  mandantId: DEMO.talwind,
  mandant: { id: DEMO.talwind, name: 'Talwind Outdoor GmbH', datevNo: null },
  basis: `/staff/clients/${DEMO.talwind}/tcms`,
};
const NAMEN: Record<string, string> = {
  [DEMO.anna]: 'StB Dr. Anna Muster',
  [DEMO.leon]: 'Leon Mustermann',
  [DEMO.thomas]: 'Thomas Probe',
};
const PERSONEN = Object.entries(NAMEN).map(([id, name]) => ({ id, name, funktion: null }));

type Seite = (p: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string>>;
}) => Promise<ReactNode>;

/** Seite rendern und mit neuen Suchparametern bzw. Daten neu rendern (gleicher Baum). */
async function zeige(Seite: Seite, sp: Record<string, string>) {
  const baum = async (suche: Record<string, string>) =>
    resolveServerTree(
      Seite({
        params: Promise.resolve({ id: DEMO.talwind }),
        searchParams: Promise.resolve(suche),
      }),
    );
  const { rerender } = render(<>{await baum(sp)}</>);
  return async (suche = sp) => rerender(<>{await baum(suche)}</>);
}

function antworten(daten: Record<string, () => unknown>) {
  const lesen = async (_s: unknown, e: { name: string }) => ({
    ok: true,
    daten: daten[e.name]?.() ?? null,
    requestId: 'r',
  });
  h.lesen.mockImplementation(lesen);
  h.lesenOptional.mockImplementation(lesen);
}

const erfolg = (meldung: string): TcmsAktionsErgebnis => ({ ok: true, meldung });

beforeEach(() => {
  vi.clearAllMocks();
  h.gesendet.length = 0;
  h.seite.mockResolvedValue(SEITE);
  h.namen.mockImplementation(async () => ({
    name: (id: string | null) => (id ? (NAMEN[id] ?? UNBEKANNTE_PERSON) : KEINE_PERSON),
    bekannt: (id: string | null) => !!id && id in NAMEN,
  }));
});

/** Dialog über die Schaltfläche öffnen und absenden; wartet auf die Meldung. */
async function dialogAbsenden(schaltflaeche: RegExp, meldung: string) {
  h.antwort = erfolg(meldung);
  fireEvent.click(screen.getByRole('button', { name: schaltflaeche }));
  fireEvent.submit(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' }).closest('form')!,
  );
  expect(await screen.findByText(meldung)).toBeTruthy();
}

describe('Kontrollmatrix: Zuständigkeiten ändern (M77)', () => {
  let liste = tcmsFixtures.kontrollenTalwind();
  const eintrag = (code: string) => liste.kontrollen.find((k) => k.code === code)!;
  const formular = () => screen.getByRole('form', { name: 'Zuständigkeiten ändern' });
  const wahl = (name: RegExp) =>
    within(formular()).getByRole('combobox', { name }) as HTMLSelectElement;

  beforeEach(() => {
    liste = tcmsFixtures.kontrollenTalwind();
    h.tenantLesen.mockResolvedValue({ seite: PERSONEN, kanzlei: PERSONEN });
    antworten({
      kontextLesen: () => tcmsFixtures.kontextTalwindB(),
      kontrollenLesen: () => liste,
    });
  });

  it('Wechsel zu einer anderen Kontrolle: deren Personen, auch in den gesendeten Daten', async () => {
    const a = eintrag('K-EC-01');
    const b = eintrag('K-EC-10');
    Object.assign(a, { durchfuehrendId: DEMO.leon, vertretungId: DEMO.thomas });
    Object.assign(b, { durchfuehrendId: DEMO.thomas, vertretungId: DEMO.leon });
    const neu = await zeige(TcmsKontrollenPage, { kontrolle: a.id });
    expect(wahl(/^Durchführend/).value).toBe(DEMO.leon);
    await neu({ kontrolle: b.id });
    expect(wahl(/^Durchführend/).value).toBe(DEMO.thomas);
    expect(wahl(/^Vertretung/).value).toBe(DEMO.leon);
    const fd = new FormData(formular() as HTMLFormElement);
    expect(Object.fromEntries(fd)).toMatchObject({
      kontrolleId: b.id,
      standId: b.standId,
      durchfuehrendId: DEMO.thomas,
      vertretungId: DEMO.leon,
    });
  });

  it('zweite Änderung nach dem Speichern sendet die Personen des neuen Stands', async () => {
    const a = eintrag('K-EC-01');
    const neu = await zeige(TcmsKontrollenPage, { kontrolle: a.id });
    h.antwort = erfolg('K-EC-01: Zuständigkeiten gespeichert.');
    fireEvent.change(wahl(/^Durchführend/), { target: { value: DEMO.thomas } });
    fireEvent.submit(formular());
    expect(await screen.findByText('K-EC-01: Zuständigkeiten gespeichert.')).toBeTruthy();
    // Revalidierung: neuer Kontrollstand mit der gespeicherten Person.
    Object.assign(a, { durchfuehrendId: DEMO.thomas, standId: 'cmvfneuerstand0000000001' });
    await neu();
    expect(wahl(/^Durchführend/).value).toBe(DEMO.thomas);
    // Die Rückmeldung bleibt beim Formular stehen.
    expect(screen.getByText('K-EC-01: Zuständigkeiten gespeichert.')).toBeTruthy();
    fireEvent.change(wahl(/^Vertretung/), { target: { value: DEMO.leon } });
    fireEvent.submit(formular());
    await waitFor(() => expect(h.gesendet).toHaveLength(2));
    expect(Object.fromEntries(h.gesendet[1]!)).toMatchObject({
      standId: 'cmvfneuerstand0000000001',
      durchfuehrendId: DEMO.thomas,
      vertretungId: DEMO.leon,
    });
  });

  it('gespeichert, Seite noch nicht neu geladen: die Eingabe springt nicht zurück', async () => {
    await zeige(TcmsKontrollenPage, { kontrolle: eintrag('K-EC-01').id });
    h.antwort = erfolg('gespeichert');
    fireEvent.change(wahl(/^Durchführend/), { target: { value: DEMO.thomas } });
    fireEvent.submit(formular());
    expect(await screen.findByText('gespeichert')).toBeTruthy();
    expect(wahl(/^Durchführend/).value).toBe(DEMO.thomas);
  });

  it('N69: Meldung zu Kontrolle A steht nach dem Wechsel nicht unter Kontrolle B', async () => {
    const neu = await zeige(TcmsKontrollenPage, { kontrolle: eintrag('K-EC-01').id });
    await dialogAbsenden(/beurteilen/, 'K-EC-01: Design beurteilt.');
    await neu();
    expect(screen.getByText('K-EC-01: Design beurteilt.')).toBeTruthy();
    await neu({ kontrolle: eintrag('K-EC-10').id });
    expect(screen.queryByText('K-EC-01: Design beurteilt.')).toBeNull();
  });
});

describe('Risikoinventar (N69)', () => {
  let liste = tcmsFixtures.risikenTalwind();
  const eintrag = (code: string) => liste.risiken.find((r) => r.code === code)!;

  beforeEach(() => {
    liste = tcmsFixtures.risikenTalwind();
    h.tenantLesen.mockResolvedValue([]);
    antworten({ kontextLesen: () => tcmsFixtures.kontextTalwindB(), risikenLesen: () => liste });
  });

  it('Meldung zu Risiko A steht nach dem Wechsel nicht unter Risiko B', async () => {
    const neu = await zeige(TcmsRisikenPage, { risiko: eintrag('EC-ERT-01').id });
    await dialogAbsenden(/^Neu bewerten|^Bewertung erfassen/, 'EC-ERT-01 neu bewertet.');
    await neu({ risiko: eintrag('EC-UST-02').id });
    expect(screen.queryByText('EC-ERT-01 neu bewertet.')).toBeNull();
  });

  it.each([
    ['kein Risiko mehr auswählbar', {}],
    ['der Filter zeigt kein Risiko mehr', { q: 'gibt-es-nicht' }],
  ])('Sammelfreigabe: die Rückmeldung bleibt stehen (%s)', async (_fall, suche) => {
    for (const r of liste.risiken) Object.assign(r, { freigabe: 'BEWERTET' });
    const neu = await zeige(TcmsRisikenPage, {});
    const meldung = '2 Risiken freigegeben. Übersprungen: EC-GOB-03 (Bewertung geändert).';
    h.antwort = erfolg(meldung);
    fireEvent.submit(screen.getByRole('form', { name: 'Risiken zur Freigabe auswählen' }));
    expect(await screen.findByText(meldung)).toBeTruthy();
    for (const r of liste.risiken) Object.assign(r, { freigabe: 'FREIGEGEBEN' });
    await neu(suche);
    expect(screen.queryByRole('button', { name: /Freigeben \(zweite Person\)/ })).toBeNull();
    expect(screen.getByText(meldung)).toBeTruthy();
  });
});

describe('Ereignistriage und Länder (N69)', () => {
  it('Meldung zu Ereignis A steht nach dem Wechsel nicht unter Ereignis B', async () => {
    const a = tcmsFixtures.ereignis0345();
    const b = { ...tcmsFixtures.ereignis0345(), nummer: '2026-T-0342' };
    const liste = tcmsFixtures.ereignisseTalwind();
    b.id = liste.ereignisse.find((e) => e.id !== a.id)!.id;
    let gezeigt = a;
    h.tenantLesen.mockResolvedValueOnce([]);
    h.tenantLesen.mockResolvedValue([]);
    antworten({
      kontextLesen: () => tcmsFixtures.kontextTalwind(),
      ereignisseLesen: () => liste,
      ereignisLesen: () => gezeigt,
    });
    // Personenauswahl der Triage; die ungeklärten Anlagen bleiben leer.
    h.tenantLesen.mockImplementation(async (_s: unknown, fn: (tx: unknown) => unknown) =>
      String(fn).includes('triageKanzleiAuswahlTx')
        ? { optionen: [], berufstraeger: null, hauptbearbeitung: null }
        : [],
    );
    const neu = await zeige(TcmsEreignissePage, { e: a.id });
    h.antwort = erfolg('2026-T-0345 in Prüfung genommen.');
    fireEvent.click(screen.getByRole('button', { name: 'In Prüfung nehmen' }));
    expect(await screen.findByText('2026-T-0345 in Prüfung genommen.')).toBeTruthy();
    gezeigt = b;
    await neu({ e: b.id });
    expect(screen.queryByText('2026-T-0345 in Prüfung genommen.')).toBeNull();
  });

  it('Meldung und Datenstand zu Land A stehen nach dem Wechsel nicht unter Land B', async () => {
    const kontext = tcmsFixtures.kontextTalwindB();
    const daten = tcmsFixtures.laenderTalwind();
    antworten({ kontextLesen: () => kontext, laenderLesen: () => daten });
    const [a, b] = daten.historie.map((x) => x.land) as [string, string];
    const neu = await zeige(TcmsLaenderPage, { land: a });
    h.antwort = erfolg(`Neuer Stand für ${a} gespeichert.`);
    fireEvent.submit(screen.getByRole('form', { name: `Neuen Stand für ${a} erfassen` }));
    expect(await screen.findByText(`Neuer Stand für ${a} gespeichert.`)).toBeTruthy();
    await neu({ land: b });
    expect(screen.getByRole('form', { name: `Neuen Stand für ${b} erfassen` })).toBeTruthy();
    expect(screen.queryByText(`Neuer Stand für ${a} gespeichert.`)).toBeNull();
  });
});
