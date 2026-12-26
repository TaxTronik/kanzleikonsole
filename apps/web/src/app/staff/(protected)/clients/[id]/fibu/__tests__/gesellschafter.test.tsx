// @vitest-environment jsdom
// Fachkatalog: FIBU-DIENST-001
//
// Seite Gesellschafter und Inhaber (C1). Ohne sie ließ sich auf Privatkonten nicht
// buchen: fibu verlangt die Person, die Konsole konnte keine erfassen. Geprüft werden
// die Seite mit ihren Vorgaben vor der ersten Eingabe, die Formulare und was die
// Ablehnungen von fibu an der Stelle heißen, an der die Person arbeitet.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  lesen: vi.fn(),
  rechte: ['verwalten'] as string[],
  anlegen: vi.fn(),
  aendern: vi.fn(),
  austragen: vi.fn(),
  confirm: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh, push: vi.fn() }),
}));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (_action: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('@/components/fibu/zustand', () => ({
  FibuZustandHinweis: ({ zustand }: { zustand: { art: string } }) => (
    <p data-fibu-zustand={zustand.art}>Zustand</p>
  ),
}));
vi.mock('@/components/ui/modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui/modal')>()),
  confirmDialog: h.confirm,
}));
vi.mock('@/server/fibu/seite', () => ({
  fibuMandantSeite: async (id: string) => ({
    ok: true,
    akteur: { rechte: h.rechte, ltg: false },
    mandantId: id,
    mandant: { id, name: 'Beispiel Handel' },
  }),
  fibuLesen: h.lesen,
}));
vi.mock('../_aktionen/gesellschafter', () => ({
  gesellschafterAnlegenAction: h.anlegen,
  gesellschafterAendernAction: h.aendern,
  gesellschafterAustragenAction: h.austragen,
}));

import FibuShareholdersPage from '../gesellschafter/page';
import { naechstesKuerzel } from '../gesellschafter/personen';

const MANDANT = '11111111-1111-4111-8111-111111111111';
const person = (n: number, mehr: Record<string, unknown> = {}) => ({
  id: `22222222-2222-4222-8222-22222222222${n}`,
  code: `0${n}`,
  displayName: `Person ${n} Muster`,
  validFrom: '2026-01-01',
  validTo: null,
  inUse: false,
  ...mehr,
});

async function zeige(shareholders: unknown[], ledger: unknown = { legalForm: null }) {
  h.lesen.mockImplementation(async (_seite: unknown, endpunkt: { name: string }) => ({
    ok: true,
    daten: endpunkt.name === 'uebersichtLesen' ? { ledger } : { shareholders },
  }));
  render(await FibuShareholdersPage({ params: Promise.resolve({ id: MANDANT }) }));
}

const feld = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const tippe = (label: string, value: string) =>
  fireEvent.change(feld(label), { target: { value } });

beforeEach(() => {
  h.rechte = ['verwalten'];
  h.confirm.mockResolvedValue(true);
  for (const action of [h.anlegen, h.aendern, h.austragen]) action.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Liste', () => {
  it('sagt ohne Einträge, was fehlt und was der nächste Schritt ist', async () => {
    await zeige([]);
    const hinweis = screen.getByText(/Noch keine Person erfasst/);
    expect(hinweis.textContent).toContain('Entnahmen und Einlagen');
    expect(hinweis.textContent).toContain('im Formular darunter');
    expect(screen.getByText(/Bei einem Einzelunternehmen ist das nur der Inhaber/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Gesellschafter/Inhaber' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('bietet nur an, was noch möglich ist', async () => {
    await zeige([
      person(1),
      person(2, { inUse: true }),
      person(3, { inUse: true, validTo: '2026-06-30' }),
    ]);
    const [, neu, gebucht, ausgetreten] = screen.getAllByRole('row').map((zeile) => within(zeile));
    expect(neu!.getAllByRole('button').map((knopf) => knopf.textContent)).toEqual([
      'Berichtigen',
      'Austritt',
    ]);
    expect(gebucht!.getAllByRole('button').map((knopf) => knopf.textContent)).toEqual(['Austritt']);
    expect(gebucht!.getByText(/Kürzel, Name und Beginn stehen fest/)).toBeTruthy();
    expect(ausgetreten!.queryAllByRole('button')).toEqual([]);
    expect(ausgetreten!.getByText('30.06.2026')).toBeTruthy();
  });

  it('zeigt ohne das Recht „Verwalten“ nur die Liste', async () => {
    h.rechte = ['buchen'];
    await zeige([person(1)]);
    expect(screen.queryAllByRole('button', { name: /berichtigen|Austritt|erfassen/ })).toEqual([]);
    expect(screen.getByText(/wer die Buchhaltung verwalten darf/)).toBeTruthy();
    cleanup();
    await zeige([]);
    expect(screen.getByText(/Noch keine Person erfasst/).textContent).not.toContain('Formular');
  });

  it('führt ohne eingerichtete Buchhaltung zur Einrichtung, ohne die Liste abzufragen', async () => {
    await zeige([], null);
    expect(screen.getByRole('link', { name: 'Zur Einrichtung' })).toBeTruthy();
    expect(h.lesen).toHaveBeenCalledTimes(1);
  });
});

describe('Person erfassen', () => {
  it('schlägt vor der ersten Eingabe das nächste freie Kürzel vor und sonst nichts', async () => {
    await zeige([person(1), person(2, { code: 'GF' })]);
    expect(feld('Kürzel').value).toBe('02');
    expect(feld('Name').value).toBe('');
    expect(feld('Beteiligt ab').value).toBe('');
    expect(feld('Beteiligt ab').required).toBe(true);
    expect(naechstesKuerzel([])).toBe('01');
    expect(naechstesKuerzel(['01', '9', 'Muster'])).toBe('10');
  });

  it('sendet die Angaben und sagt, wofür die Person jetzt zur Auswahl steht', async () => {
    await zeige([]);
    tippe('Name', ' Anna Muster ');
    tippe('Beteiligt ab', '2026-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Person erfassen' }));
    expect(await screen.findByText(/Anna Muster ist erfasst/)).toBeTruthy();
    expect(h.anlegen).toHaveBeenCalledWith(MANDANT, {
      code: '01',
      displayName: 'Anna Muster',
      validFrom: '2026-01-01',
    });
    expect(h.refresh).toHaveBeenCalled();
  });

  it('zeigt ein vergebenes Kürzel am Feld', async () => {
    h.anlegen.mockResolvedValue({
      ok: false,
      error: 'Dieser Wert ist bereits vergeben.',
      konflikt: 'BEREITS_VORHANDEN',
    });
    await zeige([]);
    tippe('Name', 'Anna Muster');
    tippe('Beteiligt ab', '2026-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Person erfassen' }));
    await waitFor(() => expect(feld('Kürzel').getAttribute('aria-invalid')).toBe('true'));
    const meldung = document.getElementById(feld('Kürzel').getAttribute('aria-describedby')!);
    expect(meldung?.textContent).toContain('schon vergeben');
    expect(feld('Name').getAttribute('aria-invalid')).toBeNull();
  });

  it('nennt ein beanstandetes Feld wie im Formular', async () => {
    h.anlegen.mockResolvedValue({
      ok: false,
      error: 'Bitte prüfen Sie die markierten Angaben.',
      fieldErrors: { validFrom: ['Bitte ein gültiges Datum angeben.'] },
    });
    await zeige([]);
    fireEvent.submit(feld('Name').form!);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Beteiligt ab: Bitte ein gültiges Datum angeben.');
    expect(feld('Beteiligt ab').getAttribute('aria-describedby')).toContain('-error');
  });
});

describe('Berichtigen und Austritt', () => {
  it('berichtigt mit den gespeicherten Angaben als Vorgabe', async () => {
    await zeige([person(1)]);
    fireEvent.click(screen.getByRole('button', { name: 'Angaben zu Person 1 Muster berichtigen' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Angaben berichtigen' }));
    const name = dialog.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('Person 1 Muster');
    expect((dialog.getByLabelText('Beteiligt ab') as HTMLInputElement).value).toBe('2026-01-01');
    fireEvent.change(name, { target: { value: 'Anna Muster' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h.aendern).toHaveBeenCalledWith(MANDANT, {
      gesellschafterId: person(1).id,
      body: { code: '01', displayName: 'Anna Muster', validFrom: '2026-01-01' },
    });
    expect(await screen.findByText('Die Angaben zu Anna Muster sind berichtigt.')).toBeTruthy();
  });

  it('erklärt, warum eine inzwischen gebuchte Person feststeht', async () => {
    h.aendern.mockResolvedValue({ ok: false, error: '…', konflikt: 'STATUS_UNPASSEND' });
    await zeige([person(1)]);
    fireEvent.click(screen.getByRole('button', { name: /berichtigen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Eine Buchung nennt die Person',
    );
  });

  it('trägt den Austritt nur nach Rückfrage mit Datum ein', async () => {
    await zeige([person(1, { inUse: true })]);
    fireEvent.click(screen.getByRole('button', { name: 'Austritt von Person 1 Muster eintragen' }));
    const tag = feld('Letzter Tag der Beteiligung');
    expect(tag.value).toBe('');
    expect(tag.min).toBe('2026-01-01');
    fireEvent.change(tag, { target: { value: '2026-06-30' } });
    h.confirm.mockResolvedValueOnce(false);
    fireEvent.submit(tag.form!);
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(h.confirm.mock.calls[0]![0]).toContain('30.06.2026');
    expect(h.confirm.mock.calls[0]![0]).toContain('nicht zurücknehmen');
    expect(h.austragen).not.toHaveBeenCalled();
    fireEvent.submit(tag.form!);
    await waitFor(() =>
      expect(h.austragen).toHaveBeenCalledWith(MANDANT, {
        gesellschafterId: person(1).id,
        body: { validTo: '2026-06-30' },
      }),
    );
  });

  it('zeigt mit Ursache des Dienstes nur deren Text', async () => {
    h.austragen.mockResolvedValue({
      ok: false,
      error: 'Fester Text der Ursache.',
      konflikt: 'STATUS_UNPASSEND',
      ursache: 'AUSTRITT_EINGETRAGEN',
    });
    await zeige([person(1, { inUse: true })]);
    fireEvent.click(screen.getByRole('button', { name: /Austritt von/ }));
    fireEvent.submit(feld('Letzter Tag der Beteiligung').form!);
    expect((await screen.findByRole('alert')).textContent).toBe('Fester Text der Ursache.');
  });

  it('erklärt die Ablehnung eines Austritts vor der letzten Buchung', async () => {
    h.austragen.mockResolvedValue({ ok: false, error: '…', konflikt: 'STATUS_UNPASSEND' });
    await zeige([person(1, { inUse: true })]);
    fireEvent.click(screen.getByRole('button', { name: /Austritt von/ }));
    fireEvent.submit(feld('Letzter Tag der Beteiligung').form!);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Eine spätere Buchung nennt die Person',
    );
  });
});
