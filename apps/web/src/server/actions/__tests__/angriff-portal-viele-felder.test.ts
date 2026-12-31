// Fachkatalog: ACCESS-TENANT-RLS-001
// parseFormData läuft in requestMagicLinkAction vor jedem Limit und ohne Sitzung. Jedes
// FormData#get durchsucht alle Felder: Einmal je geschicktem Namen aufgerufen, wächst der
// Aufwand quadratisch, und eine einzige Anfrage hält den ganzen Portalprozess an.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { parseFormData } from '../form-data';

const Schema = z.object({ email: z.string().email(), tags: z.array(z.string()).optional() });

function formularMit(felder: number): FormData {
  const formData = new FormData();
  formData.set('email', 'anna.muster@example.test');
  for (let i = 0; i < felder; i++) formData.append(`f${i}`, '');
  return formData;
}

afterEach(() => vi.restoreAllMocks());

describe('parseFormData mit vielen fremden Feldern', () => {
  it('durchsucht das Formular nicht je geschicktem Feld neu', () => {
    const formData = formularMit(2000);
    const get = vi.spyOn(formData, 'get');
    const getAll = vi.spyOn(formData, 'getAll');

    expect(parseFormData(Schema, formData, { repeatable: ['tags'] }).ok).toBe(true);

    expect(get.mock.calls.length + getAll.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it('braucht für 20-mal so viele Felder nicht 100-mal so lange', () => {
    const dauer = (felder: number) => {
      const formData = formularMit(felder);
      const start = performance.now();
      parseFormData(Schema, formData);
      return performance.now() - start;
    };
    dauer(2000);
    const klein = Math.max(dauer(2000), 1);
    expect(dauer(40_000) / klein).toBeLessThan(100);
  }, 60_000);
});
