import { describe, expect, it } from 'vitest';
import { assistanceFormInput } from '../form-data';

describe('assistanceFormInput', () => {
  it('Antworten behalten die Zeichenzahl des Eingabefelds (Zeilenumbruch = ein Zeichen)', async () => {
    const antwort = `${'x'.repeat(5999)}\n${'y'.repeat(6000)}`;
    const form = new FormData();
    form.set('kind', 'ADVISORY');
    form.set('answer.sachverhalt', antwort);
    const received = (await new Response(form).formData()) as FormData;
    expect(String(received.get('answer.sachverhalt'))).toHaveLength(12_001);
    expect(assistanceFormInput(received).answers).toEqual({ sachverhalt: antwort });
  });
});
