// @vitest-environment jsdom
// Fachkatalog: GWG-REPRESENTATIVE-AUTHORITY-001
//
// Jedes Formular der GwG-Seite nennt dem Server die gezeigte Mandantenart. Dass er danach
// abweist, prüft mandantenart-db.test.tsx an allen Actions.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GwgCheckFields } from '../shown-check';
import { renderGwg } from './gwg-seite';

const ORDNER = join(import.meta.dirname, '..');

it('sendet Prüfung, Mandant und gezeigte Mandantenart', () => {
  const { container } = renderGwg(<GwgCheckFields checkId="check-1" clientId="client-1" />);
  expect(
    [...container.querySelectorAll('input')].map(({ type, name, value }) => [type, name, value]),
  ).toEqual([
    ['hidden', 'checkId', 'check-1'],
    ['hidden', 'clientId', 'client-1'],
    ['hidden', 'shownClientKind', 'JURPERS'],
  ]);
});

it('fällt ohne den Rahmen der Seite sofort auf', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => render(<GwgCheckFields checkId="check-1" clientId="client-1" />)).toThrow(
    /GwgShownClientKind/,
  );
});

// Die Strukturübernahme steht auch auf einer Seite ohne den Rahmen und sendet das Feld
// selbst; das prüft gwg-structure-panel.test.tsx.
it('steht als einzige Stelle für das Feld checkId', () => {
  const eigene = readdirSync(ORDNER).filter(
    (name) =>
      name.endsWith('.tsx') && readFileSync(join(ORDNER, name), 'utf8').includes('name="checkId"'),
  );
  expect(eigene).toEqual(['shown-check.tsx']);
});
