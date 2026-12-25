// @vitest-environment jsdom
// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001
// Ein <details> mit eigenem Zustand hört nur auf sein eigenes Auf- und Zuklappen. React
// reicht auch die Ereignisse innerer Bereiche weiter; ein wirkungsloses „zu“ blieb
// vorgemerkt und machte das spätere Öffnen rückgängig.
import { act, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { PersonDetails } from '../person-cards';

/** jsdom meldet das Auf- und Zuklappen wie der Browser erst in einer eigenen Aufgabe. */
const toggleAbwarten = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const umklappen = async (name: string, open: boolean) => {
  await act(async () => void (bereich(name).open = open));
  await toggleAbwarten();
};
const bereich = (name: string) => screen.getByText(name).closest('details')!;
const seite = (needsReview: boolean) => (
  <PersonDetails needsReview={needsReview}>
    <summary>Person</summary>
    <details open>
      <summary>Ausweis</summary>
    </details>
  </PersonDetails>
);

describe.each([
  ['', undefined],
  [' (StrictMode)', StrictMode],
])('Bereich einer Person%s', (_modus, wrapper) => {
  it('öffnet sich, wenn ihr Ausweis wieder zu prüfen ist, auch mit offener Karte darin', async () => {
    const { rerender } = render(seite(false), { wrapper });
    await toggleAbwarten();
    expect([bereich('Person').open, bereich('Ausweis').open]).toEqual([false, true]);
    rerender(seite(true));
    await toggleAbwarten();
    expect(bereich('Person').open).toBe(true);
  });

  it('bleibt, wie zuletzt geklappt, bis der Ausweis wieder zu prüfen ist', async () => {
    const { rerender } = render(seite(true), { wrapper });
    await umklappen('Ausweis', false);
    expect(bereich('Person').open).toBe(true);
    rerender(seite(false));
    await toggleAbwarten();
    expect(bereich('Person').open).toBe(true);
    await umklappen('Person', false);
    await umklappen('Ausweis', true);
    rerender(seite(false));
    await toggleAbwarten();
    expect(bereich('Person').open).toBe(false);
    rerender(seite(true));
    await toggleAbwarten();
    expect(bereich('Person').open).toBe(true);
  });
});
