// Fachkatalog: GWG-IDENTIFICATION-EVIDENCE-001, GWG-SELF-ONBOARDING-001
// P-13: Die Seitenzahl einer PDF-Ausweisquelle zählt beim Upload der Lesedienst.
// Welche PDF er wie zählt, prüft packages/lesedienst (dateien.test.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ zaehlePdfSeiten: vi.fn(), logError: vi.fn() }));
vi.mock('@taxtronik/lesedienst', async () => ({
  ...(await import('@taxtronik/lesedienst/fehler')),
  zaehlePdfSeiten: h.zaehlePdfSeiten,
}));
vi.mock('@/server/logger', () => ({ log: { error: h.logError } }));

import { LesedienstFehler } from '@taxtronik/lesedienst/fehler';
import { identityPdfPageCountForUpload } from '../identity-pdf-pages';

const PDF = Buffer.from('%PDF-1.7 Probe');
const beleg = { classification: 'GWG_EVIDENCE', mimeType: 'application/pdf', bytes: PDF };

beforeEach(() => {
  vi.resetAllMocks();
  h.zaehlePdfSeiten.mockResolvedValue(2);
});

describe('P-13 identityPdfPageCountForUpload', () => {
  it('zählt nur GwG-Belege, die als PDF gemeldet oder erkannt sind', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(await identityPdfPageCountForUpload({ ...beleg, classification: 'GENERAL' })).toBeNull();
    expect(
      await identityPdfPageCountForUpload({ ...beleg, mimeType: 'image/png', bytes: png }),
    ).toBeNull();
    expect(h.zaehlePdfSeiten).not.toHaveBeenCalled();

    expect(await identityPdfPageCountForUpload(beleg)).toBe(2);
    expect(
      await identityPdfPageCountForUpload({ ...beleg, mimeType: 'application/octet-stream' }),
    ).toBe(2);
    expect(h.zaehlePdfSeiten).toHaveBeenCalledTimes(2);
  });

  it('verhindert den Upload nicht und meldet nur eine Störung', async () => {
    h.zaehlePdfSeiten.mockRejectedValueOnce(new LesedienstFehler('unlesbar'));
    expect(await identityPdfPageCountForUpload(beleg)).toBeNull();
    expect(h.logError).not.toHaveBeenCalled();
    h.zaehlePdfSeiten.mockRejectedValueOnce(new LesedienstFehler('gestoert'));
    expect(await identityPdfPageCountForUpload(beleg)).toBeNull();
    expect(h.logError).toHaveBeenCalledWith(
      { component: 'gwg-identity-pdf', grund: 'gestoert' },
      expect.any(String),
    );
  });
});
