// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001
// Fachkatalog: FIBU-NACHWEIS-001
//
// Bricht die Verbindung beim Freischalten oder Speichern ab, bleibt die Seite
// mit ihren Eingaben stehen und nennt den offenen Ausgang. FP-A7-16: Die Kanzlei
// behebt hier, warum fibu einen Kontoauszug nicht annimmt (IBAN berichtigen,
// Standardkonto festlegen); FP-A2-20: eine ungültige IBAN steht am Konto und am Feld.
// FP-A2-13: Bei mehreren Betrieben nennt das Bankkonto den, dem seine Umsätze gehören.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import { PortalSettings } from '../_components/portal-settings';

const actions = {
  setTaxonePortal: vi.fn(),
  saveBankAccount: vi.fn(),
  assignMoneyAccount: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const GESCHAEFT = {
  id: 'a',
  label: 'Geschäftskonto',
  iban: 'DE00120300000000202051',
  ibanValid: false,
  bic: 'BYLADEM1001',
  bankName: 'Beispielbank',
  isDefault: false,
  archived: false,
  moneyAccountKey: 'bank',
};
const LADEN = { id: 'u-1', name: 'Laden', active: true };
const HOF = { id: 'u-2', name: 'Hof', active: true };
const SPAR = { ...GESCHAEFT, id: 'b', label: 'Sparkonto', iban: null, ibanValid: true };

type Konto = (typeof GESCHAEFT | typeof SPAR) & { businessUnitId?: string | null };

function zeige(accounts: Konto[], darfVerwalten = true, betriebe: (typeof LADEN)[] = [LADEN]) {
  return render(
    <PortalSettings
      portalEnabled
      changedAt={null}
      accounts={accounts}
      betriebe={betriebe}
      moneyAccountKeys={['bank']}
      darfVerwalten={darfVerwalten}
      actions={actions}
    />,
  );
}

const klicke = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

describe('Freischaltung von taxone im Portal', () => {
  it('meldet Abbruch der Verbindung und Ablehnung neben der Schaltfläche', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <PortalSettings
        portalEnabled={false}
        changedAt={null}
        accounts={[]}
        betriebe={[]}
        moneyAccountKeys={[]}
        darfVerwalten
        actions={actions}
      />,
    );
    const knopf = screen.getByRole('button', { name: 'Für den Mandanten freischalten' });
    const klick = () =>
      act(async () => {
        fireEvent.click(knopf);
      });
    actions.setTaxonePortal.mockRejectedValue(new TypeError('Failed to fetch'));
    await klick();
    expect(actions.setTaxonePortal).toHaveBeenCalledWith(true);
    expect(screen.getByRole('alert').textContent).toBe(ACTION_UNCONFIRMED);
    expect(knopf).toHaveProperty('disabled', false);
    actions.setTaxonePortal.mockResolvedValue({ ok: false, error: 'Nicht erlaubt.' });
    await klick();
    expect(screen.getByRole('alert').textContent).toBe('Nicht erlaubt.');
    actions.setTaxonePortal.mockResolvedValue({ ok: true });
    await klick();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Bankkonten für Kontoauszüge', () => {
  it('FP-A7-16: mehrere Konten ohne Standardkonto: Hinweis und Festlegung mit allen Angaben', async () => {
    actions.saveBankAccount.mockResolvedValue({ ok: true });
    zeige([GESCHAEFT, SPAR]);
    expect(screen.getByText(/Kein Konto ist das Standardkonto/)).toBeTruthy();
    await klicke('Geschäftskonto als Standardkonto verwenden');
    // `bankkontoSpeichern` ersetzt das Konto: BIC und Bankname gehen mit.
    expect(actions.saveBankAccount).toHaveBeenCalledWith({
      id: 'a',
      label: 'Geschäftskonto',
      iban: GESCHAEFT.iban,
      bic: 'BYLADEM1001',
      bankName: 'Beispielbank',
      isDefault: true,
    });
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('„Geschäftskonto“ ist jetzt das Standardkonto.');
    expect(within(status).getByRole('link', { name: 'Arbeitsliste' })).toHaveProperty(
      'pathname',
      '/staff/fibu',
    );
    cleanup();
    zeige([{ ...GESCHAEFT, isDefault: true }, SPAR]);
    expect(screen.queryByText(/Kein Konto ist das Standardkonto/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Geschäftskonto als Standard/ })).toBeNull();
  });

  it('FP-A7-16, FP-A2-20: IBAN berichtigen; ungültige IBAN am Konto und am Feld', async () => {
    zeige([{ ...GESCHAEFT, isDefault: true }]);
    expect(screen.getByText(/Prüfziffer oder Länge dieser IBAN stimmt nicht/)).toBeTruthy();
    await klicke('Geschäftskonto bearbeiten');
    const formular = within(screen.getByRole('form', { name: 'Geschäftskonto bearbeiten' }));
    const iban = formular.getByLabelText('IBAN');
    expect(iban).toHaveProperty('value', GESCHAEFT.iban);
    const speichern = async (wert: string) => {
      fireEvent.change(iban, { target: { value: wert } });
      await klicke('Bankkonto speichern');
    };
    const text = 'Prüfziffer oder Länge der IBAN stimmt nicht. Bitte vergleichen Sie die Eingabe.';
    actions.saveBankAccount.mockResolvedValue({
      ok: false,
      error: text,
      fieldErrors: { iban: [text] },
    });
    await speichern('DE03 1203 0000 0000 2020 51');
    expect(formular.getAllByText(text)).toHaveLength(1);
    expect(iban.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(iban.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      text,
    );
    expect(iban).toHaveProperty('value', 'DE03 1203 0000 0000 2020 51');
    actions.saveBankAccount.mockResolvedValue({ ok: true });
    await speichern(' DE02 1203 0000 0000 2020 51 ');
    expect(actions.saveBankAccount).toHaveBeenLastCalledWith({
      id: 'a',
      label: 'Geschäftskonto',
      iban: 'DE02 1203 0000 0000 2020 51',
      bic: 'BYLADEM1001',
      bankName: 'Beispielbank',
      isDefault: true,
    });
    expect(screen.queryByRole('form', { name: 'Geschäftskonto bearbeiten' })).toBeNull();
    // Die Erfolgsmeldung gilt nur dem letzten Speichern: Scheitert das nächste, geht sie weg.
    expect(screen.getByText(/Das Bankkonto ist gespeichert/)).toBeTruthy();
    actions.saveBankAccount.mockResolvedValue({ ok: false, error: 'Bitte noch einmal.' });
    await klicke('Geschäftskonto bearbeiten');
    await klicke('Bankkonto speichern');
    expect(screen.getByText('Bitte noch einmal.')).toBeTruthy();
    expect(screen.queryByText(/Das Bankkonto ist gespeichert/)).toBeNull();
  });

  it('FP-A2-13: ordnet das Bankkonto einem Betrieb zu und nimmt die Zuordnung zurück', async () => {
    actions.saveBankAccount.mockResolvedValue({ ok: true });
    zeige([GESCHAEFT], true, [LADEN, HOF, { id: 'u-3', name: 'Alt', active: false }]);
    const wahl = screen.getByLabelText('Betrieb für Geschäftskonto') as HTMLSelectElement;
    expect(wahl.value).toBe('');
    // Nur aktive Betriebe; andere lehnt fibu ab.
    expect([...wahl.options].map((option) => option.text)).toEqual([
      'Ohne Betrieb',
      'Laden',
      'Hof',
    ]);
    expect(screen.getByText(/in wessen Stapel seine Transaktionen kommen/)).toBeTruthy();
    await act(async () => {
      fireEvent.change(wahl, { target: { value: 'u-2' } });
    });
    // `bankkontoSpeichern` ersetzt das Konto: Die übrigen Angaben gehen mit.
    expect(actions.saveBankAccount).toHaveBeenLastCalledWith({
      id: 'a',
      label: 'Geschäftskonto',
      iban: GESCHAEFT.iban,
      bic: 'BYLADEM1001',
      bankName: 'Beispielbank',
      isDefault: false,
      businessUnitId: 'u-2',
    });
    cleanup();
    zeige([{ ...GESCHAEFT, businessUnitId: 'u-3' }], true, [
      LADEN,
      { id: 'u-3', name: 'Alt', active: false },
    ]);
    const alt = screen.getByLabelText('Betrieb für Geschäftskonto') as HTMLSelectElement;
    expect(alt.selectedOptions[0]?.text).toBe('Alt (inaktiv)');
    await act(async () => {
      fireEvent.change(alt, { target: { value: '' } });
    });
    expect(actions.saveBankAccount.mock.lastCall?.[0]).toMatchObject({ businessUnitId: null });
  });

  it('FP-A2-13: nennt einen inzwischen stillgelegten Betrieb; andere Änderungen lassen ihn stehen', async () => {
    actions.saveBankAccount.mockResolvedValue({
      ok: false,
      error: 'Allgemeiner Text.',
      konflikt: 'STATUS_UNPASSEND',
    });
    zeige([{ ...GESCHAEFT, businessUnitId: 'u-1' }, SPAR], true, [LADEN, HOF]);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Betrieb für Geschäftskonto'), {
        target: { value: 'u-2' },
      });
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Dieser Betrieb ist nicht mehr aktiv. Bitte laden Sie die Seite neu.',
    );
    await klicke('Geschäftskonto als Standardkonto verwenden');
    expect(actions.saveBankAccount.mock.lastCall?.[0]).not.toHaveProperty('businessUnitId');
  });

  it('FP-A2-13: ohne Auswahl, solange es nur einen Betrieb gibt', () => {
    zeige([GESCHAEFT]);
    expect(screen.queryByLabelText('Betrieb für Geschäftskonto')).toBeNull();
    expect(screen.queryByText(/in wessen Stapel/)).toBeNull();
  });

  it('Anlegen: das erste Konto wird Standardkonto; ohne „Verwalten“ gesperrt', async () => {
    actions.saveBankAccount.mockResolvedValue({ ok: true });
    zeige([]);
    fireEvent.change(screen.getByLabelText('Bezeichnung'), { target: { value: 'Hauptkonto' } });
    await klicke('Bankkonto anlegen');
    expect(actions.saveBankAccount).toHaveBeenLastCalledWith({
      label: 'Hauptkonto',
      iban: null,
      isDefault: true,
    });
    expect(screen.getByLabelText('Bezeichnung')).toHaveProperty('value', '');
    cleanup();
    zeige([GESCHAEFT, SPAR], false);
    for (const knopf of screen.getAllByRole('button')) {
      expect(knopf).toHaveProperty('disabled', true);
    }
  });
});
