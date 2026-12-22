import { describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/upload-limits.mjs';

vi.mock('@/server/actions/staff-action', async () => import('@/server/actions/action-error'));
vi.mock('@/server/auth/rbac', () => ({}));

import { readPoaPdfBytes } from '../create-poa';

function formWith(file?: File): FormData {
  const form = new FormData();
  if (file) form.set('poaPdf', file);
  return form;
}

const pdf = (size: number, type = 'application/pdf') =>
  new File([new Uint8Array(size)], 'vollmacht.pdf', { type });

/** Meldung der Ablehnung; ein angenommenes Formular ergibt `null`. */
const rejection = (form: FormData) =>
  readPoaPdfBytes(form).then(
    () => null,
    (error: Error) => error.message,
  );

describe('readPoaPdfBytes', () => {
  it('nimmt ein PDF bis zur Grenze der Upload-Art an', async () => {
    const limit = MAX_UPLOAD_BYTES_BY_KIND.poaPdf;
    expect((await readPoaPdfBytes(formWith(pdf(limit)))).byteLength).toBe(limit);
    expect(await rejection(formWith(pdf(limit + 1)))).toMatch(/^PDF zu groß \(max\. \d+ MB\)\.$/);
  });

  it('nennt bei fehlender, leerer und falscher Datei den Grund', async () => {
    expect(await rejection(formWith())).toBe('Bitte eine PDF-Datei hochladen.');
    expect(await rejection(formWith(pdf(0)))).toBe('Bitte eine PDF-Datei hochladen.');
    expect(await rejection(formWith(pdf(4, 'image/png')))).toBe('Nur PDF-Dateien erlaubt.');
  });
});
