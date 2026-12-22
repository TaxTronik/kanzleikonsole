// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { InvoiceFormatDownload } from '../invoice-format-download';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
});

it.each([
  [
    { error: 'rate_limited' },
    429,
    'Zu viele Abrufe in kurzer Zeit. Bitte später erneut versuchen.',
  ],
  [
    { error: 'timeout', message: 'Erzeugung dauerte zu lange.' },
    504,
    'Erzeugung dauerte zu lange.',
  ],
])('zeigt bei einer Ablehnung %j eine Meldung statt des Codes', async (body, status, message) => {
  vi.stubGlobal('fetch', async () => Response.json(body, { status }));
  render(<InvoiceFormatDownload href="/api/staff/invoices/1/zugferd" label="ZUGFeRD" />);

  fireEvent.click(screen.getByText('ZUGFeRD'));

  expect(await screen.findByText(message)).not.toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});
