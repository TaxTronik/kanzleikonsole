// @vitest-environment jsdom
// Fachkatalog: TAX-NOTICE-APPEAL-001
// Vollprüfung 2026-12-21 (H10): Beträge der Bescheiderfassung in deutscher Schreibweise.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tippe } from '@/components/ui/__tests__/tippen';
import { betragOptional } from '@/server/actions/betrag-schema';

const m = vi.hoisted(() => ({ anlegen: vi.fn() }));
vi.mock('../../actions', () => ({ createNoticeAction: m.anlegen }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => ({ user: { tenantId: 'tenant', staffId: 'staff' } }),
}));
vi.mock('@/server/settings/module-page', () => ({ requireStaffModulePage: async () => undefined }));
vi.mock('@taxtronik/db', () => ({
  withTenantContext: async (_ctx: unknown, run: (tx: unknown) => unknown) =>
    run({ client: { findUnique: async () => ({ id: 'mandant', name: 'Max Beispiel GmbH' }) } }),
}));

import NewNoticePage from '../page';

const NAMEN = ['assessedAmount', 'expectedAmount', 'prepaidAmount', 'payAmount'] as const;
const feld = (name: (typeof NAMEN)[number]) =>
  document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const absenden = () => act(async () => void fireEvent.submit(feld('payAmount').form!));

beforeEach(async () => {
  vi.clearAllMocks();
  m.anlegen.mockResolvedValue({ ok: true });
  render(await NewNoticePage({ params: Promise.resolve({ id: 'mandant' }) }));
});

describe('Bescheid erfassen: Beträge', () => {
  it.each<[string, number]>([
    ['1.500', 1500],
    ['2.500,00', 2500],
    ['2500,00', 2500],
    ['12,50', 12.5],
    ['-1.500,50', -1500.5],
  ])('„%s“ kommt in allen vier Feldern als %s an', async (text, wert) => {
    for (const name of NAMEN) {
      expect(feld(name).labels).toHaveLength(1);
      tippe(feld(name), text);
      expect(feld(name).validity.valid).toBe(true);
    }
    await absenden();
    const daten = m.anlegen.mock.calls[0]![1] as FormData;
    expect(NAMEN.map((name) => betragOptional().parse(daten.get(name)))).toEqual(
      Array(4).fill(wert),
    );
  });

  it('nennt am Feld das Format, statt einen mehrdeutigen Betrag zu raten', () => {
    tippe(feld('payAmount'), '1,234.56');
    expect(feld('payAmount').validity.valid).toBe(false);
    expect(feld('payAmount').value).toBe('1,234.56');
    expect(screen.getByText('Bitte einen Betrag im Format 1.234,56 angeben.')).toBeTruthy();
  });
});
