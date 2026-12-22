// @vitest-environment jsdom
// Upload je Workflow-Schritt: Der Titel kürzt nur eine Endung, die der Download
// wieder ergänzt; Ablehnungen stehen lesbar neben der Datei statt nur im Tooltip.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkflowUploadButton } from '../workflow-upload-button';

afterEach(() => vi.unstubAllGlobals());

it('nennt je Datei den Grund der Ablehnung und lädt die übrigen hoch', async () => {
  const antworten: Record<string, Response> = {
    'Summenliste Q3': Response.json({ documentId: 'dokument-1' }),
    'Mail.msg': Response.json({ error: 'TOO_LARGE' }, { status: 413 }),
    Beleg: Response.json({ error: 'storage_error' }, { status: 500 }),
  };
  const upload = vi.fn(
    async (_url: string, init: RequestInit) =>
      antworten[String((init.body as FormData).get('title'))]!,
  );
  vi.stubGlobal('fetch', upload);
  const onUploaded = vi.fn();
  render(
    <WorkflowUploadButton
      itemId="schritt-1"
      clientId="mandant-1"
      itemTitle="Unterlagen ablegen"
      expectedClassification="GENERAL"
      onUploaded={onUploaded}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Hochladen' }));
  fireEvent.change(screen.getByLabelText('Dateien wählen'), {
    target: {
      files: [
        new File(['x'], 'Summenliste Q3.xlsx', {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        new File(['x'], 'Mail.msg'),
        new File(['x'], 'Beleg.pdf', { type: 'application/pdf' }),
      ],
    },
  });
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name: 'Hochladen' }).at(-1)!);
  });

  expect(upload).toHaveBeenCalledTimes(3);
  expect(onUploaded).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('alert').map((element) => element.textContent)).toEqual([
    'Die Datei ist zu groß.',
    'Die Datei konnte nicht gespeichert werden. Bitte später erneut versuchen.',
  ]);
});
