// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001
// F6 (ADR 0016): Vorbelegungen der Formulare in Jahresabschluss, Prüfung und
// Einstellungen und das Absenden mit erneuter Anmeldung (Vertragsregeln
// FIBU-UNIT-001, FIBU-AUDITOR-ACCESS-001, FIBU-POST-STEPUP-001 von fibu).
// Die Uhr steht auf 31.12.2026 23:30 UTC: In Berlin ist dann schon der
// 01.01.2027. Sollwert je Einstieg ist der Berliner Tag (Quellstand
// feat/fibu-modul @ 76ca3380, `berlinToday()`), geprüft vor der ersten Eingabe;
// der UTC-Tag (2026-12-31) darf nirgends erscheinen.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  stepUps: [] as string[],
  erteilen: vi.fn(),
  widerrufen: vi.fn(),
  abgabe: vi.fn(),
  exportieren: vi.fn(),
  pruefen: vi.fn(),
  wirtschaftsjahr: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/components/step-up-dialog', () => ({
  withStepUp: (action: string, run: () => Promise<unknown>) => {
    h.stepUps.push(action);
    return run();
  },
}));
vi.mock('../_aktionen/prueferzugang', () => ({
  prueferfreigabeErteilenAction: h.erteilen,
  prueferfreigabeWiderrufenAction: h.widerrufen,
}));
vi.mock('../_aktionen/auswertungen', () => ({
  abgabeAnfordernAction: h.abgabe,
  exportAnfordernAction: h.exportieren,
  pruefungAnfordernAction: h.pruefen,
}));
vi.mock('../_aktionen/einrichtung', () => ({
  wirtschaftsjahrAnlegenAction: h.wirtschaftsjahr,
  wirtschaftsjahrSperrenAction: vi.fn(),
  betriebAnlegenAction: vi.fn(),
  umsatzsteuerjahrSetzenAction: vi.fn(),
  kontenstammAbgleichenAction: vi.fn(),
}));

import { berlinerKalendertag } from '@taxtronik/fibu-contract/anzeige';
import { AuditorGrantForm, AuditorRevokeForm } from '../_components/auditor-access';
import { FibuFeedbackScope } from '../_components/feedback-scope';
import { CreateFiscalYearForm } from '../_components/fiscal-year-forms';
import { ExportRequestForm } from '../_components/export-form';
import {
  AuditRequestForm,
  EuerRequestForm,
  VatReturnRequestForm,
} from '../_components/request-forms';
import { VatYearForm } from '../_components/vat-year-form';
import { MasterDataSyncForm } from '../einstellungen/settings-forms';
import {
  berlinerJahr,
  euerJahrVorgabe,
  exportZeitraumVorgabe,
  neuesWirtschaftsjahrVorgabe,
} from '../jahresabschluss/vorgaben';
import { pruefungZeitraumVorgabe } from '../pruefung/vorgaben';
import { quartalVorgabe } from '../steuern/_components/vorgaben';

const CLIENT = '20000000-0000-4000-8000-0000000000c1';
const BETRIEB_A = '30000000-0000-4000-8000-0000000000a1';
const BETRIEB_B = '30000000-0000-4000-8000-0000000000b1';
/** fibu liefert die Wirtschaftsjahre absteigend. */
const JAHRE = [
  { businessUnitId: BETRIEB_A, year: 2027, startsOn: '2027-01-01', endsOn: '2027-12-31' },
  { businessUnitId: BETRIEB_A, year: 2026, startsOn: '2026-01-01', endsOn: '2026-12-31' },
];
const UNITS = [
  { id: BETRIEB_A, name: 'Beispiel GmbH Handel', datevReady: false },
  { id: BETRIEB_B, name: 'Beispiel GmbH Vermietung', datevReady: true },
];

let heute = '';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] });
  heute = berlinerKalendertag();
  h.stepUps.length = 0;
  for (const fn of [h.erteilen, h.widerrufen, h.abgabe, h.exportieren, h.pruefen]) fn.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function feld(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function mitRahmen(kind: ReactElement) {
  return render(<FibuFeedbackScope>{kind}</FibuFeedbackScope>);
}

describe('Vorgaben aus dem Berliner Tag (jahresabschluss/vorgaben.ts, pruefung/vorgaben.ts)', () => {
  it('heute ist der Berliner Tag, nicht der UTC-Tag', () => {
    expect(new Date().toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(heute).toBe('2027-01-01');
    expect(berlinerJahr(heute)).toBe(2027);
  });

  it('Wirtschaftsjahr anlegen: Jahr nach dem Berliner Jahr', () => {
    expect(neuesWirtschaftsjahrVorgabe(heute)).toBe(2028);
  });

  it('Export: Zeitraum des Wirtschaftsjahres, das den Berliner Tag enthält', () => {
    expect(exportZeitraumVorgabe(JAHRE, heute)).toEqual({ von: '2027-01-01', bis: '2027-12-31' });
    // Abweichendes Wirtschaftsjahr über den Jahreswechsel.
    expect(
      exportZeitraumVorgabe(
        [{ businessUnitId: BETRIEB_A, year: 2026, startsOn: '2026-07-01', endsOn: '2027-06-30' }],
        heute,
      ),
    ).toEqual({ von: '2026-07-01', bis: '2027-06-30' });
    // Ohne Wirtschaftsjahr: 1. Januar des Berliner Jahres bis heute.
    expect(exportZeitraumVorgabe([], heute)).toEqual({ von: '2027-01-01', bis: '2027-01-01' });
  });

  it('EÜR: Jahr des vorgewählten Wirtschaftsjahres des Betriebs, sonst das Berliner Jahr', () => {
    expect(euerJahrVorgabe(JAHRE, BETRIEB_A, heute)).toBe(2027);
    expect(euerJahrVorgabe(JAHRE, BETRIEB_B, heute)).toBe(2027);
    expect(euerJahrVorgabe(JAHRE, undefined, heute)).toBe(2027);
  });

  it('simulierte Prüfung: 1. Januar des Berliner Jahres bis heute', () => {
    expect(pruefungZeitraumVorgabe(heute)).toEqual({ von: '2027-01-01', bis: '2027-01-01' });
  });
});

describe('Formulare vor der ersten Eingabe', () => {
  it('Export: Von und Bis aus der Vorgabe, Bis nicht vor Von; DATEV nur mit Kopfdaten', async () => {
    const zeitraum = exportZeitraumVorgabe(JAHRE, heute);
    mitRahmen(
      <ExportRequestForm
        clientId={CLIENT}
        units={UNITS}
        defaultFrom={zeitraum.von}
        defaultTo={zeitraum.bis}
      />,
    );
    expect(feld('Von').value).toBe('2027-01-01');
    expect(feld('Bis').value).toBe('2027-12-31');
    expect(feld('Bis').min).toBe('2027-01-01');
    const senden = screen.getByRole('button', { name: 'Export anfordern' }) as HTMLButtonElement;
    expect(senden.disabled).toBe(true);
    expect(screen.getByText(/fehlen Berater- oder Mandantennummer/)).toBeTruthy();
    fireEvent.change(feld('Betrieb'), { target: { value: BETRIEB_B } });
    expect(senden.disabled).toBe(false);
    h.exportieren.mockResolvedValue({ ok: true, exportJobId: 'e-1' });
    await act(async () => {
      fireEvent.click(senden);
    });
    expect(h.stepUps).toEqual(['FIBU_EXPORT']);
    expect(h.exportieren).toHaveBeenCalledWith(CLIENT, {
      exportType: 'DATEV_EXTF',
      periodFrom: '2027-01-01',
      periodTo: '2027-12-31',
      businessUnitId: BETRIEB_B,
    });
  });

  it('simulierte Prüfung: Zeitraum aus der Vorgabe, ohne erneute Anmeldung', async () => {
    const zeitraum = pruefungZeitraumVorgabe(heute);
    mitRahmen(
      <AuditRequestForm clientId={CLIENT} defaultFrom={zeitraum.von} defaultTo={zeitraum.bis} />,
    );
    expect(feld('Von').value).toBe('2027-01-01');
    expect(feld('Bis').value).toBe('2027-01-01');
    expect(feld('Bis').min).toBe('2027-01-01');
    h.pruefen.mockResolvedValue({ ok: true, triggerReference: 'r' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prüfung starten' }));
    });
    expect(h.stepUps).toEqual([]);
    expect(h.pruefen).toHaveBeenCalledWith(CLIENT, {
      auditMode: 'QUICK',
      periodFrom: '2027-01-01',
      periodTo: '2027-01-01',
    });
  });

  it('Wirtschaftsjahr, EÜR, Umsatzsteuerjahr und Kontenstamm: Jahre aus dem Berliner Tag', () => {
    mitRahmen(
      <>
        <section aria-label="wj">
          <CreateFiscalYearForm
            clientId={CLIENT}
            units={UNITS}
            defaultYear={neuesWirtschaftsjahrVorgabe(heute)}
          />
        </section>
        <section aria-label="euer">
          <EuerRequestForm
            clientId={CLIENT}
            units={UNITS}
            defaultYear={euerJahrVorgabe(JAHRE, UNITS[0]!.id, heute)}
          />
        </section>
        <VatYearForm clientId={CLIENT} defaultYear={berlinerJahr(heute)} jahre={[]} />
        <MasterDataSyncForm clientId={CLIENT} defaultYear={berlinerJahr(heute)} />
      </>,
    );
    expect(feld('Jahr des Beginns').value).toBe('2028');
    expect(feld('Abweichendes Ende (Rumpfjahr)').value).toBe('');
    expect(feld('Wirtschaftsjahr').value).toBe('2027');
    expect(feld('Kalenderjahr').value).toBe('2027');
    expect(feld('Gültig ab Jahr').value).toBe('2027');
  });

  it('Erklärung des Bereichs Steuern: Quartal nur bei OSS, ZM und VOEC', async () => {
    const jahr = berlinerJahr(heute);
    mitRahmen(
      <VatReturnRequestForm
        clientId={CLIENT}
        defaultYear={jahr}
        defaultQuarter={quartalVorgabe(jahr, heute)}
      />,
    );
    expect(feld('Jahr').value).toBe('2027');
    fireEvent.change(feld('Erklärung'), { target: { value: 'ZM' } });
    h.abgabe.mockResolvedValue({ ok: true, auftragId: 'a-1' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Arbeitsstand berechnen' }));
    });
    expect(h.abgabe).toHaveBeenCalledWith(CLIENT, { returnType: 'ZM', period: '2027-Q1' });
  });
});

const OPTIONEN = {
  businessUnits: [
    { id: BETRIEB_A, name: 'Handel' },
    { id: BETRIEB_B, name: 'Vermietung' },
  ],
  fiscalYears: [{ id: 'fy-1', label: 'Handel 2026 (01.01.2026 bis 31.12.2026)' }],
};
const STEUERBEREICHE = ['VAT_ANNUAL', 'VAT_ADVANCE', 'EUER'];

describe('Prüferzugang (_components/auditor-access.tsx)', () => {
  it('„Gültig ab“ ist der Berliner Tag und untere Grenze beider Felder; „Gültig bis“ leer', () => {
    mitRahmen(
      <AuditorGrantForm
        clientId={CLIENT}
        today={heute}
        options={OPTIONEN}
        taxScopeOptions={STEUERBEREICHE}
        kontenAnlegen
      />,
    );
    expect(feld('Gültig ab').value).toBe('2027-01-01');
    expect(feld('Gültig ab').min).toBe('2027-01-01');
    expect(feld('Gültig bis einschließlich').value).toBe('');
    expect(feld('Gültig bis einschließlich').min).toBe('2027-01-01');
    expect(feld('Prüfungszeitraum von').value).toBe('');
    expect(
      (screen.getByRole('button', { name: 'Prüferzugang erteilen' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('erteilt mit erneuter Anmeldung; das erste Passwort erscheint genau einmal', async () => {
    mitRahmen(
      <AuditorGrantForm
        clientId={CLIENT}
        today={heute}
        options={OPTIONEN}
        taxScopeOptions={STEUERBEREICHE}
        kontenAnlegen
      />,
    );
    fireEvent.change(feld('E-Mail-Adresse des Prüfers'), {
      target: { value: 'pruefer@finanzamt.example' },
    });
    fireEvent.change(feld('Name des Prüfers'), { target: { value: 'Erika Beispiel' } });
    fireEvent.change(feld('Prüfungszeitraum von'), { target: { value: '2025-01-01' } });
    fireEvent.change(feld('bis'), { target: { value: '2025-12-31' } });
    fireEvent.click(screen.getByLabelText('Vermietung'));
    fireEvent.click(screen.getByLabelText('Umsatzsteuer-Voranmeldung'));
    fireEvent.change(feld('Gültig bis einschließlich'), { target: { value: '2027-03-31' } });
    fireEvent.change(screen.getByLabelText('Grund und Prüfungsanordnung'), {
      target: { value: 'Prüfungsanordnung vom 01.12.2026' },
    });
    h.erteilen.mockResolvedValueOnce({ ok: true, grantId: 'g-1', initialPassword: 'Ab3-einmalig' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prüferzugang erteilen' }));
    });
    expect(h.stepUps).toEqual(['FIBU_AUDITOR_GRANT']);
    expect(h.erteilen).toHaveBeenCalledWith(CLIENT, {
      auditorEmail: 'pruefer@finanzamt.example',
      auditorName: 'Erika Beispiel',
      scopeKind: 'PERIOD',
      periodFrom: '2025-01-01',
      periodTo: '2025-12-31',
      businessUnitIds: [BETRIEB_B],
      taxScopes: ['VAT_ADVANCE'],
      includeInternalAuditCases: false,
      validFrom: '2027-01-01',
      validUntil: '2027-03-31',
      reason: 'Prüfungsanordnung vom 01.12.2026',
    });
    expect(screen.getByText('Ab3-einmalig')).toBeTruthy();
    expect(screen.getByText(/Prüferkonto angelegt/)).toBeTruthy();

    // Nächste Freigabe für ein vorhandenes Konto: das Passwort verschwindet.
    fireEvent.change(screen.getByLabelText('Grund und Prüfungsanordnung'), {
      target: { value: 'Zweite Prüfungsanordnung 2027' },
    });
    h.erteilen.mockResolvedValueOnce({ ok: true, grantId: 'g-2', initialPassword: null });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prüferzugang erteilen' }));
    });
    expect(screen.queryByText('Ab3-einmalig')).toBeNull();
    expect(screen.getByText(/vorhandene Prüferkonto/)).toBeTruthy();
  });

  it('E18: ohne Recht „Prüferkonten“ nur vorhandene Konten, kein Verweis auf die Verwaltung', () => {
    mitRahmen(
      <AuditorGrantForm
        clientId={CLIENT}
        today={heute}
        options={OPTIONEN}
        taxScopeOptions={STEUERBEREICHE}
        kontenAnlegen={false}
      />,
    );
    expect(screen.getByTestId('pruefer-nur-vorhandene-konten').textContent).toMatch(
      /Nur für ein vorhandenes, aktives Prüferkonto/,
    );
    expect(screen.queryByRole('link', { name: 'Prüferkonten verwalten' })).toBeNull();
    expect(screen.queryByText(/wird es angelegt/)).toBeNull();
    cleanup();
    // Gegenprobe mit dem Recht: Hinweis aufs Anlegen und Verweis auf die Verwaltung.
    mitRahmen(
      <AuditorGrantForm
        clientId={CLIENT}
        today={heute}
        options={OPTIONEN}
        taxScopeOptions={STEUERBEREICHE}
        kontenAnlegen
      />,
    );
    expect(screen.queryByTestId('pruefer-nur-vorhandene-konten')).toBeNull();
    expect(screen.getByRole('link', { name: 'Prüferkonten verwalten' }).getAttribute('href')).toBe(
      '/staff/prueferkonten',
    );
  });

  it('Wirtschaftsjahre statt Zeitraum: nur die Jahre im Auftrag', async () => {
    mitRahmen(
      <AuditorGrantForm
        clientId={CLIENT}
        today={heute}
        options={OPTIONEN}
        taxScopeOptions={STEUERBEREICHE}
        kontenAnlegen
      />,
    );
    fireEvent.change(feld('E-Mail-Adresse des Prüfers'), {
      target: { value: 'pruefer@finanzamt.example' },
    });
    fireEvent.change(feld('Name des Prüfers'), { target: { value: 'Erika Beispiel' } });
    fireEvent.click(screen.getByLabelText('Wirtschaftsjahre'));
    fireEvent.click(screen.getByLabelText('Handel 2026 (01.01.2026 bis 31.12.2026)'));
    fireEvent.click(screen.getByLabelText('Einnahmenüberschussrechnung'));
    fireEvent.change(feld('Gültig bis einschließlich'), { target: { value: '2027-03-31' } });
    fireEvent.change(screen.getByLabelText('Grund und Prüfungsanordnung'), {
      target: { value: 'Prüfungsanordnung vom 01.12.2026' },
    });
    h.erteilen.mockResolvedValue({ ok: false, error: 'Bitte prüfen Sie die markierten Angaben.' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Prüferzugang erteilen' }));
    });
    const eingabe = h.erteilen.mock.calls[0]![1] as Record<string, unknown>;
    expect(eingabe).toMatchObject({ scopeKind: 'FISCAL_YEARS', fiscalYearIds: ['fy-1'] });
    expect(eingabe).not.toHaveProperty('periodFrom');
    expect(eingabe).not.toHaveProperty('businessUnitIds');
    expect(screen.getByRole('alert').textContent).toContain('markierten Angaben');
  });

  it('widerruft mit erneuter Anmeldung und Begründung', async () => {
    h.widerrufen.mockResolvedValue({ ok: true, grantId: 'g-1', revokedAt: '2026-12-31T23:30:00Z' });
    mitRahmen(<AuditorRevokeForm clientId={CLIENT} grantId="g-1" />);
    fireEvent.change(feld('Grund des Widerrufs'), {
      target: { value: 'Prüfung abgeschlossen' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Widerrufen' }));
    });
    expect(h.stepUps).toEqual(['FIBU_AUDITOR_GRANT']);
    expect(h.widerrufen).toHaveBeenCalledWith(CLIENT, {
      grantId: 'g-1',
      widerruf: { reason: 'Prüfung abgeschlossen' },
    });
  });
});
