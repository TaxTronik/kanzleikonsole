// @vitest-environment jsdom
// Fachkatalog: FIBU-AKTEUR-001
// Das Abmelden der Prüferansicht räumt den Browser wie jedes andere: Meldet sich
// am selben Rechner danach jemand anderes an, ist nichts von vorher übrig.
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderServer } from '@/__tests__/render-helpers';

vi.mock('@/server/auth/fibu-auditor-page', () => ({
  requireFibuAuditorPage: async () => ({ user: { fullName: 'Erika Beispiel' } }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/staff/pruefer',
}));

import FibuPrueferLayout from '../layout';

beforeEach(() => localStorage.clear());

it('Abmelden räumt abgelegte Eingaben und bleibt ein POST an force-logout', async () => {
  localStorage.setItem('tx1-editor:rechnung', '{"notes":"Muster"}');
  await renderServer(FibuPrueferLayout({ children: null }));
  const formular = screen.getByRole('button', { name: 'Abmelden' }).closest('form')!;
  expect(formular.getAttribute('action')).toBe('/api/staff/force-logout');
  expect(formular.getAttribute('method')).toBe('post');
  // jsdom sendet keine Formulare ab; der Handler läuft davor.
  formular.addEventListener('submit', (ereignis) => ereignis.preventDefault());
  fireEvent.submit(formular);
  expect(localStorage.getItem('tx1-editor:rechnung')).toBeNull();
});
