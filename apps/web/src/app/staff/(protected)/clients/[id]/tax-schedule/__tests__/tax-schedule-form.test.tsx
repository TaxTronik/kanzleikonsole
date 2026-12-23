// @vitest-environment jsdom
// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SCHEDULE_KINDS, SCHEDULE_LABELS } from '@taxtronik/tax';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '../actions';

const h = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../actions', () => ({ saveScheduleConfigAction: h.save }));

import { TaxScheduleForm, type ScheduleConfigDto } from '../tax-schedule-form';

const ART = 'USTA_MONATLICH';
const config = (autoRequest: boolean): ScheduleConfigDto => ({
  kind: ART,
  active: true,
  hasDauerfrist: false,
  advised: false,
  autoRequest,
  reminderDaysBefore: 14,
  staffLeadDays: 5,
});

function zeile() {
  return screen.getByRole('row', { name: new RegExp(`^${'USt-Voranmeldung \\(monatlich\\)'}`) });
}
function feld(name: string): HTMLInputElement {
  return zeile().querySelector<HTMLInputElement>(`[name="${name}.${ART}"]`)!;
}
async function speichern(anzahl: number): Promise<FormData> {
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  await waitFor(() => expect(h.save).toHaveBeenCalledTimes(anzahl));
  await screen.findByText(/Konfiguration gespeichert/);
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Speichern' }).disabled).toBe(
      false,
    ),
  );
  return h.save.mock.calls[anzahl - 1]![1] as FormData;
}

describe('TaxScheduleForm', () => {
  beforeEach(() => {
    h.save.mockReset();
    h.save.mockImplementation(async (): Promise<ActionResult> => ({ ok: true }));
  });
  afterEach(cleanup);

  // Das zweite Speichern liest das DOM: Es muss denselben Stand senden, den das
  // Formular zeigt und der Server beim ersten Mal gespeichert hat.
  it.each([
    ['ausgeschaltet', true, null],
    ['eingeschaltet', false, 'on'],
  ])(
    'die gerade %se Auto-Anforderung bleibt beim nächsten Speichern so',
    async (_richtung, vorher, erwartet) => {
      const { rerender } = render(
        <TaxScheduleForm clientId="client-1" revision="stand-1" configs={[config(vorher)]} />,
      );
      fireEvent.click(feld('autoRequest'));
      const erstes = await speichern(1);
      expect(erstes.get(`autoRequest.${ART}`)).toBe(erwartet);
      expect(feld('autoRequest').checked).toBe(!vorher);
      expect(feld('reminder').disabled).toBe(vorher);

      // Nur die Dauerfrist ändern, die Automatik nicht anfassen.
      fireEvent.click(feld('dauerfrist'));
      const zweites = await speichern(2);
      expect(zweites.get(`dauerfrist.${ART}`)).toBe('on');
      expect(zweites.get(`autoRequest.${ART}`)).toBe(erwartet);

      // Auch nach dem Neuladen des Serverstands.
      rerender(
        <TaxScheduleForm
          clientId="client-1"
          revision="stand-3"
          configs={[{ ...config(!vorher), hasDauerfrist: true }]}
        />,
      );
      const drittes = await speichern(3);
      expect(drittes.get(`autoRequest.${ART}`)).toBe(erwartet);
    },
  );

  it('zeigt jede Terminart und bietet Dauerfrist und Beraten nur an, wo sie gelten', () => {
    const { container } = render(
      <TaxScheduleForm clientId="client-1" revision="stand-1" configs={[]} />,
    );
    const zeilen = within(container.querySelector('tbody')!).getAllByRole('row');
    expect(zeilen.map((r) => r.querySelectorAll('td')[1]!.textContent)).toEqual(
      SCHEDULE_KINDS.map((kind) => SCHEDULE_LABELS[kind]),
    );
    const mitFeld = (name: string) =>
      [...container.querySelectorAll<HTMLInputElement>(`[name^="${name}."]`)].map((i) =>
        i.name.slice(name.length + 1),
      );
    expect(mitFeld('dauerfrist')).toEqual(['USTA_MONATLICH', 'USTA_QUARTAL']);
    expect(mitFeld('advised')).toEqual([
      'USTA_JAEHRLICH',
      'EST_ERKLAERUNG',
      'KST_ERKLAERUNG',
      'GEWST_ERKLAERUNG',
    ]);
  });

  it.each([
    [undefined, 'Konfiguration gespeichert. Termine sind aktualisiert.'],
    [
      { umdatiert: 3, nachgetragen: 0, ueberfaellig: 1 },
      'Konfiguration gespeichert. 3 Termine umdatiert, davon 1 jetzt überfällig.',
    ],
    [
      { umdatiert: 1, nachgetragen: 1, ueberfaellig: 0 },
      'Konfiguration gespeichert. 1 Termin umdatiert, 1 Termin nachgetragen.',
    ],
  ])('nennt die Folgen für bestehende Termine', async (umplanung, text) => {
    h.save.mockResolvedValue({ ok: true, ...(umplanung ? { umplanung } : {}) });
    render(<TaxScheduleForm clientId="client-1" revision="stand-1" configs={[config(true)]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect((await screen.findByText(/Konfiguration gespeichert/)).textContent).toBe(text);
  });
});
