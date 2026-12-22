/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkingDTO } from '../_ui';

const mocks = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('@/lib/route-download', () => ({ downloadFromRoute: mocks.download }));

import { ExportPanel } from '../export-panel';

const markings = Array.from(
  { length: 1001 },
  (_, index) =>
    ({
      id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
      start: index,
      end: index + 1,
      matchedText: '',
      begriff: `Begriff ${index}`,
      herkunft: 'BERATER',
      streitig: false,
      farbe: null,
    }) as MarkingDTO,
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.download.mockResolvedValue(null);
});

describe('ExportPanel', () => {
  it('überträgt 1000 von 1001 Markierungen außerhalb der Adresse', async () => {
    render(<ExportPanel clientId="c" analysisId="a" markings={markings} />);
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Begriff 0(?!\d)/ }));
    expect(screen.getByText('1000 ausgewählt')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'DOCX' }));

    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    const [href, , payload] = mocks.download.mock.calls[0]!;
    expect(href).toBe('/api/staff/clients/c/subsumtion/a/export?format=docx');
    expect(payload).toEqual({ markingIds: markings.slice(1).map((m) => m.id) });
  });

  it('fordert bei voller Auswahl den ganzen Bericht ohne Liste an', async () => {
    render(<ExportPanel clientId="c" analysisId="a" markings={markings.slice(0, 2)} />);
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    expect(mocks.download.mock.calls[0]).toEqual([
      '/api/staff/clients/c/subsumtion/a/export?format=pdf',
      'Subsumtion.pdf',
      undefined,
    ]);
  });

  it('exportiert den reinen Sachverhalt, wenn es keine Markierungen gibt', async () => {
    render(<ExportPanel clientId="c" analysisId="a" markings={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    fireEvent.click(screen.getByRole('button', { name: 'DOCX' }));
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    expect(mocks.download.mock.calls[0]![2]).toBeUndefined();
  });
});
