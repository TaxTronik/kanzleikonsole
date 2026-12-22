// @vitest-environment jsdom
// Rechnungstypen: Die Mailvorlage wird über ihre ID zugeordnet (selbst angelegte
// Vorlagen haben keinen Slug); vor dem Löschen steht, wann es möglich ist.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), confirm: vi.fn() }));
vi.mock('../actions', () => ({
  saveInvoiceCategoryAction: m.save,
  deleteInvoiceCategoryAction: m.remove,
}));
vi.mock('@/components/ui/modal', () => ({ confirmDialog: m.confirm }));

import { InvoiceCategoryEditor } from '../editor';

const TYP = { id: 'typ-1', name: 'Honorar', slug: 'honorar', emailTemplateId: null, active: true };
const VORLAGE = { id: '11111111-1111-4111-8111-111111111111', name: 'Honorarrechnung' };

beforeEach(() => {
  vi.clearAllMocks();
  m.save.mockResolvedValue({ ok: true });
  m.confirm.mockResolvedValue(true);
});
afterEach(() => cleanup());

describe('Rechnungstypen', () => {
  it('ordnet eine selbst angelegte Vorlage zu', async () => {
    render(<InvoiceCategoryEditor initial={[TYP]} emailTemplates={[VORLAGE]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rechnungstyp „Honorar“ bearbeiten' }));
    const auswahl = screen.getByLabelText<HTMLSelectElement>('E-Mail-Vorlage (optional)');
    expect([...auswahl.options].map((o) => o.text)).toEqual([
      '— Standardvorlage „Rechnung versendet“ —',
      'Honorarrechnung',
    ]);
    fireEvent.change(auswahl, { target: { value: VORLAGE.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ emailTemplateId: VORLAGE.id })),
    );
  });

  it('nennt vor dem Löschen die Bedingung und danach den Grund der Ablehnung', async () => {
    const grund = 'Der Rechnungstyp ist in 2 festgeschriebenen Rechnungen verwendet.';
    m.remove.mockResolvedValue({ ok: false, error: grund });
    render(<InvoiceCategoryEditor initial={[TYP]} emailTemplates={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rechnungstyp „Honorar“ löschen' }));
    await screen.findByText(grund);
    expect(m.confirm.mock.calls[0]![0]).toContain('andernfalls bitte deaktivieren');
    expect(m.confirm.mock.calls[0]![0]).not.toContain('gelöscht —');
    // Die Meldung gehört zum Löschen, nicht zum danach geöffneten Formular.
    fireEvent.click(screen.getByRole('button', { name: 'Rechnungstyp „Honorar“ bearbeiten' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('zeigt eine deaktivierte Vorlage als solche an, nicht als Standardauswahl', () => {
    const typ = { ...TYP, emailTemplateId: VORLAGE.id };
    render(<InvoiceCategoryEditor initial={[typ]} emailTemplates={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rechnungstyp „Honorar“ bearbeiten' }));
    const auswahl = screen.getByLabelText<HTMLSelectElement>('E-Mail-Vorlage (optional)');
    expect(auswahl.value).toBe(VORLAGE.id);
    expect(auswahl.selectedOptions[0]!.text).toContain('Deaktivierte Vorlage');
  });
});
