import { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';
import { readUploadFile } from '@/server/documents/upload-file';

/**
 * Anlage aus dem Upload-Formular, gleich für Personal, Portal und Beschäftigte.
 * Die Bytes werden erst gelesen, wenn kein vorgemerkter Upload fortgesetzt wird.
 */
export function payrollUploadFromForm(data: FormData) {
  const resumeId = z.union([z.uuid(), z.literal('')]).parse(data.get('resumeId') ?? '');
  const file = data.get('file');
  return {
    filename: file instanceof File ? file.name : 'Anlage',
    bytes: async () => {
      const upload = await readUploadFile(data, 'file', 'payrollFile', {
        missing: 'Datei auswählen.',
      });
      if (!upload.ok) throw new ActionError(upload.error);
      return upload.bytes;
    },
    ...(resumeId ? { resumeId } : {}),
  };
}
