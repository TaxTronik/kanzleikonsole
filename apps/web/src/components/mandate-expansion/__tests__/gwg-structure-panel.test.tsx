// @vitest-environment jsdom
// Fachkatalog: GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_UNCONFIRMED } from '@/lib/call-action';
import type { StaffSession } from '@/server/auth/staff';

const h = vi.hoisted(() => ({
  refresh: vi.fn(),
  bind: vi.fn(),
  /** Gespeicherter Stand der Seite; `gebunden`: letzte Übernahme, auch eine nicht einsehbare. */
  stand: {} as {
    revision: number;
    gebunden?: number;
    kind: string;
    status: string;
    destroyedAt?: Date;
  },
}));

// 15. Juli 2026, 00:30 Uhr in Berlin; in UTC noch der 14. Juli.
const pruefung = () => ({
  id: 'pruefung',
  status: h.stand.status,
  destroyedAt: h.stand.destroyedAt ?? null,
  createdAt: new Date('2026-07-14T22:30:00Z'),
  client: { kind: h.stand.kind },
});
const struktur = { id: 'v1', revision: 1, contentHash: 'hash', input: { nodes: [], edges: [] } };

vi.mock('@taxtronik/db', () => ({
  withTenantContext: async () => ({
    history: [
      {
        binding: {
          id: 'bindung',
          gwgCheckId: 'pruefung',
          revision: h.stand.revision,
          note: 'Übernommen',
          createdAt: pruefung().createdAt,
          createdBy: 'staff-1',
          creator: { fullName: 'Anna Muster' },
          structureHash: 'hash',
          check: pruefung(),
        },
        version: struktur,
      },
    ],
    check: pruefung(),
    current: struktur,
    gesperrt: false,
    bindingRevision: h.stand.gebunden ?? h.stand.revision,
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: h.refresh }),
}));
vi.mock('@/server/settings/modules', () => ({
  readModules: async () => ({ mandateStructure: true }),
}));
vi.mock('@/server/mandate-expansion/service', () => ({
  loadStructureTx: vi.fn(),
  STRUKTUR_ANONYMISIERT: '',
}));
vi.mock('@/server/mandate-expansion/gwg-structure', () => ({
  loadGwgStructureHistoryTx: vi.fn(),
  loadGwgStructureRevisionTx: vi.fn(),
}));

import { GwgStructurePanel } from '../gwg-structure-panel';

const bereich = () =>
  GwgStructurePanel({
    session: { user: { tenantId: 'tenant-1', staffId: 'staff-1' } } as StaffSession,
    clientId: 'client-1',
    bindAction: h.bind,
  });

beforeEach(() => {
  h.refresh.mockReset();
  h.bind.mockReset();
  h.stand = { revision: 1, kind: 'JURPERS', status: 'DRAFT' };
});

it('nennt die Prüfung mit dem Berliner Kalendertag ihrer Anlage', async () => {
  render(await bereich());
  expect(screen.getByText(/offene Prüfung vom 15\.7\.2026 übernehmen/)).toBeTruthy();
  expect(screen.getByText(/^Prüfung 15\.7\.2026 \(Entwurf\)/)).toBeTruthy();
  expect(
    screen.getByText(/^Gebunden 15\.07\.2026, 00:30 Uhr · Anna Muster · SHA-256/),
  ).toBeTruthy();
});

it('nennt eine nicht einsehbare letzte Übernahme auch bei abgeschlossener Prüfung', async () => {
  const HINWEIS =
    'Die letzte Übernahme zu dieser Prüfung ist mit Ihren Zugriffsrechten nicht einsehbar.';
  const hinweis = () => screen.queryByText(/^Die letzte Übernahme/)?.textContent;
  h.stand = { ...h.stand, gebunden: 2 };
  const { rerender } = render(await bereich());
  expect(hinweis()).toBe(
    `${HINWEIS} Eine neue Übernahme löst sie als aktuelle Arbeitsgrundlage ab.`,
  );
  h.stand = { ...h.stand, status: 'VERIFIED' };
  rerender(await bereich());
  expect(hinweis()).toBe(HINWEIS);
  h.stand = { ...h.stand, destroyedAt: new Date('2026-07-15T08:00:00Z') };
  rerender(await bereich());
  expect(hinweis()).toBeUndefined();
  h.stand = { revision: 2, kind: 'JURPERS', status: 'VERIFIED' };
  rerender(await bereich());
  expect(hinweis()).toBeUndefined();
});

describe('Übernahme einer Strukturversion', () => {
  const VERMERK = 'Arbeitsgrundlage laut Gesellschafterliste';
  const vermerk = () => screen.getByLabelText<HTMLTextAreaElement>(/^Herkunft, Bedeutung/);
  const bestaetigt = () => screen.getByRole<HTMLInputElement>('checkbox');
  const binden = async () => {
    fireEvent.change(vermerk(), { target: { value: VERMERK } });
    if (!bestaetigt().checked) fireEvent.click(bestaetigt());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /binden$/ }));
    });
  };
  const gesendet = () => Object.fromEntries(h.bind.mock.lastCall![1] as FormData);

  it('nennt dem Server den gezeigten Stand samt Mandantenart', async () => {
    h.bind.mockResolvedValue({ ok: true });
    render(await bereich());
    await binden();
    expect(gesendet()).toEqual({
      clientId: 'client-1',
      checkId: 'pruefung',
      shownClientKind: 'JURPERS',
      versionId: 'v1',
      expectedBindingRevision: '1',
      note: VERMERK,
      confirmed: 'on',
    });
    expect(screen.getByRole('status').textContent).toBe('Gespeichert.');
    expect([vermerk().value, bestaetigt().checked]).toEqual(['', false]);
    expect(h.refresh).toHaveBeenCalledOnce();
  });

  it('behält nach einer fremden Änderung Meldung und Vermerk, aber nicht die Bestätigung', async () => {
    h.bind.mockResolvedValueOnce({
      ok: false,
      error: 'Zwischenzeitlich geändert.',
      errorCode: 'CONFLICT',
    });
    const { rerender } = render(await bereich());
    await binden();
    expect(h.refresh).toHaveBeenCalledOnce();
    expect([vermerk().value, bestaetigt().checked]).toEqual([VERMERK, true]);

    h.stand = { ...h.stand, revision: 2, kind: 'PERSGES' };
    rerender(await bereich());
    expect(screen.getByRole('alert').textContent).toContain('Zwischenzeitlich geändert.');
    expect([vermerk().value, bestaetigt().checked]).toEqual([VERMERK, false]);

    h.bind.mockResolvedValueOnce({ ok: true });
    await binden();
    expect(gesendet()).toMatchObject({ expectedBindingRevision: '2', shownClientKind: 'PERSGES' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('zeigt die Meldung auch, wenn die Prüfung inzwischen abgeschlossen ist', async () => {
    h.bind.mockResolvedValueOnce({
      ok: false,
      error: 'Es wurde nichts gespeichert.',
      errorCode: 'CONFLICT',
    });
    const { rerender } = render(await bereich());
    await binden();
    h.stand = { ...h.stand, status: 'VERIFIED' };
    rerender(await bereich());
    expect(screen.queryByRole('button', { name: /binden$/ })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('Es wurde nichts gespeichert.');
    expect(screen.getByText(/Die neueste GwG-Prüfung ist nicht offen/)).toBeTruthy();
  });

  it('lässt die Seite ohne Antwort des Servers stehen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    h.bind.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(await bereich());
    await binden();
    expect(screen.getByRole('alert').textContent).toContain(ACTION_UNCONFIRMED);
    expect([vermerk().value, bestaetigt().checked]).toEqual([VERMERK, true]);
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
