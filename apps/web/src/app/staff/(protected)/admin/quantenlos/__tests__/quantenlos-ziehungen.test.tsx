// Fachkatalog: TCMS-SAMPLE-PROOF-001
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { LosZiehung } from '@/server/risk';
import { LosZiehungenListe } from '../quantenlos-ziehungen';

it('nennt den Zeitraum einer Ziehung mit deutschem Datum', () => {
  const ziehung: LosZiehung = {
    auditId: '7',
    rahmenTyp: 'audit',
    gezogenAm: '2026-10-05T07:00:00.000Z',
    zeitraum: { von: '2026-09-01', bis: '2026-09-30' },
    backend: 'fallback',
    quelleKlasse: 'csprng',
    jobId: null,
    commitment: 'c'.repeat(64),
    n: 5,
    k: 2,
    stichprobe: [],
    nachschau: [],
    rohCountsSha256: null,
    extraktor: 'keiner',
    drbg: 'HMAC-DRBG',
    hinweise: [],
  };
  const html = renderToStaticMarkup(
    <LosZiehungenListe
      ziehungen={[ziehung]}
      neueste={null}
      pruefErgebnisse={{}}
      pruefBusy={null}
      onPruefen={vi.fn()}
    />,
  );
  expect(html).toContain('Zeitraum 01.09.2026 – 30.09.2026');
});
