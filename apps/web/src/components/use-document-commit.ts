'use client';

import { useCallback } from 'react';
import { sendUpload, type UploadFetch } from '@/lib/upload-error';

export interface DocumentCommitResult {
  documentId: string;
}

export async function commitDocumentUpload(
  formData: FormData,
  request?: UploadFetch,
): Promise<DocumentCommitResult> {
  const response = await sendUpload('/api/staff/documents/commit', formData, request);
  const body = (await response.json().catch(() => ({}))) as { documentId?: unknown };
  if (typeof body.documentId !== 'string') {
    throw new Error('Upload-Antwort enthält keine Dokument-ID. Bitte Seite neu laden.');
  }
  return { documentId: body.documentId };
}

export function useDocumentCommit(): (formData: FormData) => Promise<DocumentCommitResult> {
  return useCallback((formData: FormData) => commitDocumentUpload(formData), []);
}
