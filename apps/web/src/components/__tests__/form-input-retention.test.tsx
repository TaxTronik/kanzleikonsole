// @vitest-environment jsdom
// Eingaben überstehen eine abgelehnte Übermittlung: Geprüft wird jeweils, was
// das Formular danach anzeigt und was ein zweites Absenden ohne Korrektur
// überträgt. React setzt `<form action={fn}>` sonst nach jeder Antwort zurück;
// kontrollierte Auswahlfelder fallen dabei auf die erste freie Option.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/server/actions/types';

const h = vi.hoisted(() => ({ createAppointmentRequest: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('@/app/portal/(protected)/appointments/actions', () => ({
  createAppointmentRequestAction: h.createAppointmentRequest,
}));

import { AppointmentRequestForm } from '@/app/portal/(protected)/appointments/request-form';
import { ClientContactsPanel } from '../client-contacts-panel';
import { NewRequestForm } from '../requests/new-request-form';

type Action = (previous: ActionResult | null, data: FormData) => Promise<ActionResult>;

const ABGELEHNT: ActionResult = { ok: false, error: 'Bitte später erneut versuchen.' };

async function submit(form: HTMLFormElement) {
  await act(async () => {
    fireEvent.submit(form);
  });
}

function change(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => h.createAppointmentRequest.mockReset());

describe('Eingaben nach einer Ablehnung', () => {
  it('Ansprechpartner anlegen: Name, Telefon und abgewählter Login-Link bleiben', async () => {
    const invite = vi.fn<Action>().mockResolvedValue(ABGELEHNT);
    render(
      <ClientContactsPanel
        clientId="client-1"
        contacts={[]}
        loginLinkBlocked={null}
        actions={{
          invite,
          deactivate: vi.fn(),
          update: vi.fn(),
          rotateIcalToken: vi.fn(),
          sendLoginLink: vi.fn(),
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Anlegen' }));
    change('Name', 'Anna Muster');
    change('E-Mail', 'a@b');
    change('Telefon (optional)', '0421 123456');
    fireEvent.click(screen.getByLabelText('Login-Link per E-Mail senden'));
    const form = screen.getByLabelText<HTMLInputElement>('Name').form!;

    await submit(form);
    expect(screen.getByRole('alert').textContent).toContain('Bitte später erneut versuchen.');
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Anna Muster');
    expect(screen.getByLabelText<HTMLInputElement>('Login-Link per E-Mail senden').checked).toBe(
      false,
    );

    change('E-Mail', 'a@b.test');
    await submit(form);
    expect(invite).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(invite.mock.calls[1]![1])).toEqual({
      clientId: 'client-1',
      fullName: 'Anna Muster',
      role: '',
      email: 'a@b.test',
      phone: '0421 123456',
    });
  });

  it('Terminanfrage im Portal: Anliegen und Notiz bleiben', async () => {
    h.createAppointmentRequest.mockResolvedValue(ABGELEHNT);
    render(<AppointmentRequestForm staffOptions={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Anfragen' }));
    const form = document.querySelector('form')!;
    const texts = [
      ...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        'input[type="text"], textarea',
      ),
    ];
    expect(texts.length).toBeGreaterThan(0);
    texts.forEach((field, index) =>
      fireEvent.change(field, { target: { value: `Angabe ${index}` } }),
    );
    await submit(form);
    expect(within(form).getByRole('alert')).toBeTruthy();
    expect(texts.map((field) => field.value)).toEqual(texts.map((_, index) => `Angabe ${index}`));
  });

  it('Anfrage anlegen: Priorität und Vorlage bleiben und gehen unverändert erneut mit', async () => {
    const action = vi.fn<Action>().mockResolvedValue(ABGELEHNT);
    render(
      <NewRequestForm
        action={action}
        requestId="request-1"
        clientId="client-1"
        templates={[
          {
            id: 'vorlage-1',
            name: 'Belege',
            category: null,
            title: 'Belege nachreichen',
            description: 'Bitte Belege hochladen.',
            priority: 'HIGH',
            dueAfterDays: null,
            formTemplateId: null,
          },
        ]}
        formTemplates={[]}
      />,
    );
    const template = screen.getByLabelText<HTMLSelectElement>(/Vorlage/);
    fireEvent.change(template, { target: { value: 'vorlage-1' } });
    const priority = screen.getByLabelText<HTMLSelectElement>(/Priorität/);
    expect(priority.value).toBe('HIGH');
    fireEvent.change(priority, { target: { value: 'URGENT' } });
    const form = priority.form!;

    await submit(form);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect([template.value, priority.value]).toEqual(['vorlage-1', 'URGENT']);
    await submit(form);
    expect(action.mock.calls.map(([, data]) => data.get('priority'))).toEqual(['URGENT', 'URGENT']);
  });
});
