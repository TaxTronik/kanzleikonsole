// @vitest-environment jsdom
// Quer rollbare Tabellen der Finanzbuchführung sind mit der Tastatur erreichbar
// (WCAG 2.1.1): Der rollbare Kasten selbst nimmt den Fokus und hat einen Namen.
// Ohne das bleiben Spalten außerhalb des Bildes nur mit Maus oder Finger sichtbar,
// sobald die Tabelle keine Links oder Schaltflächen enthält.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Rollbereich } from '../rollbereich';

const SRC = join(import.meta.dirname, '..', '..', '..');
const BEREICHE = [
  'app/staff/(protected)/clients/[id]/fibu',
  'app/staff/(protected)/clients/[id]/taxone',
  'app/staff/(protected)/fibu',
  'app/staff/pruefer',
  'app/portal/(protected)/taxone',
  'components/fibu',
];

function komponenten(ordner: string): string[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((eintrag) => {
    const pfad = join(ordner, eintrag.name);
    if (eintrag.isDirectory()) return eintrag.name === '__tests__' ? [] : komponenten(pfad);
    return eintrag.name.endsWith('.tsx') ? [pfad] : [];
  });
}

afterEach(cleanup);

describe('Rollbereich', () => {
  it('nimmt den Fokus und trägt den Namen der Tabelle', () => {
    render(
      <Rollbereich label="Journal">
        <table />
      </Rollbereich>,
    );
    expect(screen.getByRole('group', { name: 'Journal' }).tabIndex).toBe(0);
  });

  it('bleibt mit einer Überschrift der benannte Abschnitt der Seite', () => {
    render(
      <Rollbereich labelledBy="titel" className="card">
        <h2 id="titel">Konten</h2>
      </Rollbereich>,
    );
    const abschnitt = screen.getByRole('region', { name: 'Konten' });
    expect(abschnitt.tabIndex).toBe(0);
    expect(abschnitt.classList.contains('card')).toBe(true);
  });

  it('ist in den Bereichen der Finanzbuchführung der einzige quer rollbare Kasten', () => {
    const dateien = BEREICHE.flatMap((bereich) => komponenten(join(SRC, bereich)));
    expect(dateien.length).toBeGreaterThan(50);
    const ohne = dateien
      .filter((datei) => !datei.endsWith('rollbereich.tsx'))
      .filter((datei) => readFileSync(datei, 'utf8').includes('overflow-x-auto'))
      .map((datei) => relative(SRC, datei).split(sep).join('/'));
    expect(ohne).toEqual([]);
  });
});
