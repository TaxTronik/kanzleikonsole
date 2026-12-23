// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001. Auf dem Telefon passen nur die ersten Bereiche in
// die Leiste. Der offene Bereich rollt deshalb ins Bild, sonst sieht die Mandantin
// unter „Belege“ oder „Konten“ keine Kennzeichnung.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ pfad: '/portal/taxone' }));
vi.mock('next/navigation', () => ({ usePathname: () => h.pfad }));
vi.mock('@taxone/ui', () => ({
  TaxoneSubNav: ({ hide }: { hide: readonly string[] }) => (
    <nav aria-label="Bereiche" data-hide={hide.join(' ')}>
      <button>Start</button>
      <button aria-current={h.pfad.endsWith('eingang') ? 'page' : undefined}>Belege</button>
    </nav>
  ),
}));

const { Bereichsleiste } = await import('../_components/bereichsleiste');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('rollt den offenen Bereich quer in die Mitte, auch nach einem Wechsel', () => {
  // Leiste 0–375 px breit, „Belege“ steht bei 600–680 px.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.tagName === 'NAV' ? new DOMRect(0, 0, 375, 50) : new DOMRect(600, 10, 80, 30);
  });
  h.pfad = '/portal/taxone';
  const { rerender } = render(<Bereichsleiste />);
  const leiste = screen.getByRole('navigation', { name: 'Bereiche' });
  expect(leiste.dataset['hide']).toBe('advisor');
  expect(leiste.scrollLeft).toBe(0);
  h.pfad = '/portal/taxone/eingang';
  rerender(<Bereichsleiste />);
  expect(leiste.scrollLeft).toBe(600 + 40 - 187.5);
});
