// @vitest-environment jsdom
// Fachkatalog: GWG-CONTROL-EXPORT-001
// Die Auswahl umfasst alle sichtbaren Personen (bis zu 10.000) und stand zweimal
// in jeder Seite, auch bei zugeklapptem Bereich.
import { fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../actions', () => ({ changePersonLinkAction: vi.fn() }));

import { PersonLinkForm } from '../person-link-form';

const people = Array.from({ length: 300 }, (_, i) => ({
  id: `person-${i}`,
  name: `Max Beispiel ${i}`,
  clientName: 'Max Beispiel GmbH',
}));
const link = { id: 'link', fromAnchorId: 'person-1', toAnchorId: 'person-2' };

function bereich(offen: boolean) {
  const details = document.querySelector('details')!;
  details.open = offen;
  fireEvent(details, new Event('toggle'));
}

describe('Personen verknüpfen', () => {
  it('liefert die Personenauswahl nicht mit der zugeklappten Seite aus', () => {
    const html = renderToStaticMarkup(<PersonLinkForm people={people} links={[link]} />);
    expect(html.match(/<option/g)).toHaveLength(2);
    expect(html).toContain('Max Beispiel 1 — Max Beispiel GmbH ↔ Max Beispiel 2');
  });

  it('bietet nach dem Aufklappen in beiden Feldern alle Personen an und behält die Wahl', () => {
    render(<PersonLinkForm people={people} links={[]} />);
    bereich(true);
    for (const name of ['Person 1', 'Person 2'])
      expect(screen.getByLabelText<HTMLSelectElement>(name).options).toHaveLength(301);
    const erste = screen.getByLabelText<HTMLSelectElement>('Person 1');
    fireEvent.change(erste, { target: { value: 'person-7' } });
    bereich(false);
    bereich(true);
    expect(erste.value).toBe('person-7');
  });
});
