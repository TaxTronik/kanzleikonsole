// Fachkatalog: PAYROLL-INTAKE-001
import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/upload-limits.mjs';
import { payrollUploadFromForm } from '../upload-form';

const RESUME_ID = '11111111-1111-4111-8111-111111111111';

function formWith(values: Record<string, string | File>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return form;
}

const file = (size: number) => new File([new Uint8Array(size)], 'anlage.pdf');

describe('payrollUploadFromForm', () => {
  it('übernimmt Name und Bytes und lässt einen leeren Verweis weg', async () => {
    const upload = payrollUploadFromForm(formWith({ file: file(3), resumeId: '' }));
    expect(upload).not.toHaveProperty('resumeId');
    expect(upload.filename).toBe('anlage.pdf');
    expect((await upload.bytes()).byteLength).toBe(3);
  });

  it('setzt einen vorgemerkten Upload auch ohne Datei fort', async () => {
    const upload = payrollUploadFromForm(formWith({ resumeId: RESUME_ID }));
    expect(upload).toMatchObject({ filename: 'Anlage', resumeId: RESUME_ID });
    await expect(upload.bytes()).rejects.toMatchObject({ message: 'Datei auswählen.' });
  });

  it('weist leere und zu große Dateien ab, bevor sie in den Speicher gehen', async () => {
    const tooLarge = file(MAX_UPLOAD_BYTES_BY_KIND.payrollFile + 1);
    await expect(payrollUploadFromForm(formWith({ file: file(0) })).bytes()).rejects.toMatchObject({
      message: 'Die Datei ist leer.',
    });
    await expect(payrollUploadFromForm(formWith({ file: tooLarge })).bytes()).rejects.toMatchObject(
      { message: expect.stringMatching(/^Datei zu groß \(max\. \d+ MB\)\.$/) },
    );
  });

  it('nimmt keinen fremd geformten Verweis an', () => {
    expect(() => payrollUploadFromForm(formWith({ resumeId: 'x' }))).toThrow();
  });
});
