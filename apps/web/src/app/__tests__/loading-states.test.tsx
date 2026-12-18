// Review-Befund P-07: Unter staff/(protected) streamt der Seiteninhalt hinter
// einer loading-Grenze; bis dahin steht ein zugänglicher Platzhalter.
// Das Portal hat seit E3 (Prüfbericht K-T14) keine loading-Grenze mehr: Sie
// sendete Status 200, bevor eine Seite notFound() rufen konnte
// (src/__tests__/seiten-statuscodes.test.ts).

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import StaffLoading from '../staff/(protected)/loading';

describe('Ladezustand des Kanzleibereichs', () => {
  it('meldet den Ladevorgang einmal als Status', () => {
    const html = renderToStaticMarkup(<StaffLoading />);

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/Seite wird geladen/g)).toHaveLength(1);
  });
});
