// @vitest-environment jsdom
// Fachkatalog: ACCESS-INTERNAL-DOCUMENT-001
// Kennzeichen „vertraulich“ in „Kanzlei-intern“: Schalter und Ablagewahl nur für Admin
// und Partner, Aufheben nur nach Rückfrage. Klickabläufe in jsdom; wer es darf,
// entscheiden Server und Datenbank (documents/__tests__/vertraulich-db.test.ts).
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Entry, ManagedDoc } from '../types';

const h = vi.hoisted(() => ({
  setConfidential: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => h.router }));
vi.mock('@/app/staff/(protected)/documents/actions', () => ({
  softDeleteDocumentsAction: vi.fn(),
  restoreDocumentAction: vi.fn(),
  setDocumentConfidentialAction: h.setConfidential,
  setDocumentShareAction: vi.fn(),
  setDocumentsShareAction: vi.fn(),
  retagDocumentsAction: vi.fn(),
}));
vi.mock('@/app/staff/(protected)/documents/folder-actions', () => ({
  createFolderAction: vi.fn(),
  renameFolderAction: vi.fn(),
  deleteFolderAction: vi.fn(),
  moveDocumentItemsAction: vi.fn(),
}));

import { DocumentExplorer } from '..';

const DOC: ManagedDoc = {
  id: 'doc-1',
  title: 'Protokoll',
  mimeType: 'application/pdf',
  classification: 'STAFF_PRIVATE',
  typeName: 'Intern',
  typeId: null,
  tier: 'NONE',
  sizeBytes: 2048,
  createdAt: '2026-09-01T10:00:00.000Z',
  folderId: null,
  deletedAt: null,
  shared: false,
  vertraulich: false,
};
const KENNZEICHNEN = 'Als vertraulich kennzeichnen (nur Admin und Partner)';
const AUFHEBEN = 'Vertraulichkeit aufheben';
const HINWEIS = 'Nur Admin und Partner sehen dieses Dokument';

const zeige = (canMarkConfidential: boolean, daten: Partial<ManagedDoc> = {}) =>
  render(
    <DocumentExplorer
      variant="browser"
      crumbs={[{ label: 'Kanzlei-intern', href: '/staff/documents?type=INTERNAL' }]}
      entries={[{ kind: 'file', ...DOC, ...daten } as Entry]}
      scope={{ clientId: null, typeParam: 'INTERNAL', canMarkConfidential }}
      folders={[]}
      currentFolderId={null}
      deleted={false}
      q=""
    />,
  );
const klick = (element: HTMLElement) => act(async () => void fireEvent.click(element));

let felder: FormData | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  felder = undefined;
  h.setConfidential.mockResolvedValue({ ok: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('document-types')) {
        const typ = { id: 'intern', name: 'Intern', classificationKey: 'GENERAL', tier: 'NONE' };
        return Response.json({ types: [{ ...typ, retentionYears: null, builtin: true }] });
      }
      felder = init?.body as FormData;
      return Response.json({ documentId: 'doc-2' });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Schalter in der Dokumentzeile', () => {
  it('kennzeichnet ohne Rückfrage', async () => {
    zeige(true);
    expect(screen.queryByTitle(HINWEIS)).toBeNull();
    await klick(screen.getByTitle(KENNZEICHNEN));
    expect(h.setConfidential.mock.calls).toEqual([[{ documentId: 'doc-1', vertraulich: true }]]);
  });

  it('hebt erst nach der Rückfrage auf', async () => {
    zeige(true, { vertraulich: true });
    expect(screen.getByTitle(HINWEIS)).toBeTruthy();
    await klick(screen.getByTitle(AUFHEBEN));
    expect(h.setConfidential).not.toHaveBeenCalled();
    expect(screen.getByText('Danach sehen alle Personen der Kanzlei „Protokoll“.')).toBeTruthy();
    await klick(screen.getByRole('button', { name: 'Aufheben' }));
    expect(h.setConfidential.mock.calls).toEqual([[{ documentId: 'doc-1', vertraulich: false }]]);
  });

  it('meldet eine Ablehnung des Servers', async () => {
    h.setConfidential.mockResolvedValue({ ok: false, error: 'Dokument nicht gefunden.' });
    zeige(true);
    await klick(screen.getByTitle(KENNZEICHNEN));
    expect(screen.getByRole('alert').textContent).toContain('Dokument nicht gefunden.');
  });

  it('fehlt für die übrigen Personen und bei gelöschten Dokumenten', () => {
    zeige(false).unmount();
    expect(screen.queryByTitle(KENNZEICHNEN)).toBeNull();
    zeige(false);
    expect(screen.queryByTitle(KENNZEICHNEN)).toBeNull();
    zeige(true, { deletedAt: '2026-09-02T10:00:00.000Z' });
    expect(screen.queryByTitle(KENNZEICHNEN)).toBeNull();
  });
});

describe('Ablage', () => {
  const oeffnen = () => klick(screen.getByRole('button', { name: 'Hochladen' }));
  const wahl = () => screen.queryByRole<HTMLInputElement>('checkbox', { name: /^Vertraulich/ });
  const hochladen = async () => {
    fireEvent.change(screen.getByLabelText('Datei'), {
      target: { files: [new File(['x'], 'protokoll.pdf', { type: 'application/pdf' })] },
    });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('Datei').closest('form')!);
    });
  };

  it('sendet das Kennzeichen nur, wenn es gewählt ist, und beginnt danach ohne', async () => {
    zeige(true);
    await oeffnen();
    expect(wahl()!.checked).toBe(false);
    await hochladen();
    expect(felder!.has('vertraulich')).toBe(false);

    await oeffnen();
    fireEvent.click(wahl()!);
    await hochladen();
    expect(felder!.get('vertraulich')).toBe('1');

    await oeffnen();
    expect(wahl()!.checked).toBe(false);
  });

  it('bietet die Wahl den übrigen Personen nicht an', async () => {
    zeige(false);
    await oeffnen();
    expect(wahl()).toBeNull();
  });
});
