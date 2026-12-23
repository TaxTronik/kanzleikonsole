// @vitest-environment jsdom
// Fachkatalog: FIBU-PORTAL-001. Kopf des taxone-Bereichs in der Mandantenakte:
// Der offene Bereich ist gekennzeichnet, und jede Seite hat genau eine
// Hauptüberschrift; die Ansichten aus @taxone/ui bringen in den Unterbereichen
// ihre eigene mit.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ segment: null as string | null }));
vi.mock('next/navigation', () => ({ useSelectedLayoutSegment: () => h.segment }));
// Nur der Hinweistext; die echte Komponente zieht die Anmeldung nach.
vi.mock('@/components/fibu/zustand', () => ({ FibuZustandHinweis: () => null }));

const { TaxoneKanzleiRahmen } = await import('../_components/rahmen');

function zeige(segment: string | null, ansicht: boolean) {
  h.segment = segment;
  render(
    <TaxoneKanzleiRahmen mandantId="m-1" mandantName="Beispiel GmbH" ansicht={ansicht}>
      {segment && ansicht ? <h1>Leistungen</h1> : <p>Inhalt</p>}
    </TaxoneKanzleiRahmen>,
  );
}

const ueberschriften = () =>
  screen.getAllByRole('heading', { level: 1 }).map((titel) => titel.textContent);
const offen = () =>
  screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

afterEach(cleanup);

describe('Kopf von taxone in der Mandantenakte', () => {
  it('kennzeichnet den Einstieg und trägt dort die Hauptüberschrift', () => {
    zeige(null, true);
    expect(offen()).toEqual(['Freischaltung und Bankkonten']);
    expect(ueberschriften()).toEqual(['taxone im Portal']);
  });

  it('kennzeichnet den Unterbereich und überlässt der Ansicht die Hauptüberschrift', () => {
    zeige('leistungen', true);
    expect(offen()).toEqual(['Leistungen']);
    expect(ueberschriften()).toEqual(['Leistungen']);
  });

  it('behält die Hauptüberschrift, wenn statt der Ansicht ein Hinweis steht', () => {
    zeige('leistungen', false);
    expect(ueberschriften()).toEqual(['taxone im Portal']);
  });
});
