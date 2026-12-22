'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { FileText, ImagePlus, Paperclip } from 'lucide-react';
import { ActionForm, type FormAction } from '@/components/action-form';
import { sendUpload, UPLOAD_UNCONFIRMED } from '@/lib/upload-error';
import { articleMarkdown } from './article-document';
import { RichMarkdownEditor, type RichMarkdownEditorHandle } from './rich-markdown-editor';

interface KnowledgeAttachment {
  id: string;
  displayName: string;
  mimeType: string;
}

interface Props {
  action: FormAction;
  categories: Array<{ id: string; name: string }>;
  draftToken: string;
  initial?: {
    id: string;
    title: string;
    body: string;
    categoryId: string;
    published: boolean;
    /** Bearbeitungsstand (ISO); die Action speichert nur auf diesem Stand. */
    updatedAt: string;
    attachments: KnowledgeAttachment[];
  };
}

type UploadMode = 'image' | 'file';

function attachmentMarkdown({ id, displayName }: KnowledgeAttachment, image: boolean): string {
  const url = `/api/staff/knowledge/attachments/${id}`;
  const label = displayName.trim() || 'Anhang';
  const link = { type: 'link', attrs: { href: `${url}?download=1` } };
  const node = image
    ? { type: 'image', attrs: { src: url, alt: label } }
    : { type: 'text', text: label, marks: [link] };
  return articleMarkdown({ content: [{ type: 'paragraph', content: [node] }] });
}

function AttachmentList({
  attachments,
  onInsert,
}: {
  attachments: KnowledgeAttachment[];
  onInsert: (attachment: KnowledgeAttachment) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <section className="border-t border-default bg-gray-50/50 px-6 py-4">
      <div className="mb-3 flex items-center gap-2">
        <Paperclip className="h-4 w-4 text-muted" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-primary">Anhänge ({attachments.length})</h2>
      </div>
      <div className="flex flex-wrap gap-2">
        {attachments.map((attachment) => {
          const image = attachment.mimeType.startsWith('image/');
          return (
            <div
              key={attachment.id}
              className="inline-flex items-center gap-2 rounded-md border border-default bg-surface px-3 py-2 text-xs"
            >
              {image ? (
                <ImagePlus className="h-4 w-4 text-blue-600" aria-hidden="true" />
              ) : (
                <FileText className="h-4 w-4 text-violet-600" aria-hidden="true" />
              )}
              <span className="max-w-64 truncate text-secondary">{attachment.displayName}</span>
              <button
                type="button"
                className="text-brand-700 hover:underline"
                onClick={() => onInsert(attachment)}
              >
                Im Text einfügen
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ArticleEditor({ action, categories, draftToken, initial }: Props) {
  // Ältere Artikel stehen mit CRLF in der Datenbank; die Schreibmarke im
  // Quelltextfeld zählt je Umbruch nur ein Zeichen.
  const [body, setBody] = useState((initial?.body ?? '').replace(/\r\n?/g, '\n'));
  // Bleibt beim geöffneten Stand, auch wenn die Seite im Hintergrund neu lädt.
  const [openedAt] = useState(initial?.updatedAt);
  const [attachments, setAttachments] = useState<KnowledgeAttachment[]>(initial?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const composerRef = useRef<RichMarkdownEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadModeRef = useRef<UploadMode>('file');

  function insertAttachment(attachment: KnowledgeAttachment, forceImage?: boolean) {
    const image = forceImage ?? attachment.mimeType.startsWith('image/');
    composerRef.current?.insertMarkdown(`\n${attachmentMarkdown(attachment, image)}\n`);
  }

  function chooseUpload(mode: UploadMode) {
    uploadModeRef.current = mode;
    const input = fileInputRef.current;
    if (!input) return;
    input.accept = mode === 'image' ? 'image/png,image/jpeg,image/gif,image/webp' : '';
    input.click();
  }

  async function uploadAttachment(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (uploadModeRef.current === 'image' && !file.type.startsWith('image/')) {
      setUploadMessage(null);
      setUploadError('Bitte eine Bilddatei auswählen.');
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadMessage(null);
    try {
      const formData = new FormData();
      formData.set('file', file);
      formData.set('draftToken', draftToken);
      formData.set('displayName', file.name);
      formData.set('mimeType', file.type || 'application/octet-stream');
      if (initial?.id) formData.set('articleId', initial.id);
      const response = await sendUpload('/api/staff/knowledge/attachments', formData);
      const result = (await response.json().catch(() => ({}))) as {
        attachment?: KnowledgeAttachment;
      };
      if (!result.attachment) throw new Error(UPLOAD_UNCONFIRMED);
      setAttachments((current) => [...current, result.attachment!]);
      insertAttachment(result.attachment, uploadModeRef.current === 'image');
      setUploadMessage(`${result.attachment.displayName} wurde hochgeladen und eingefügt.`);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Upload fehlgeschlagen.');
    } finally {
      setUploading(false);
    }
  }

  function validateContent(): boolean {
    if (body.trim()) {
      setContentError(null);
      return true;
    }
    setContentError('Bitte einen Artikelinhalt erfassen.');
    return false;
  }

  return (
    <ActionForm action={action} className="card overflow-hidden" beforeSubmit={validateContent}>
      {initial && <input type="hidden" name="id" value={initial.id} />}
      {openedAt && <input type="hidden" name="expectedUpdatedAt" value={openedAt} />}
      <input type="hidden" name="body" value={body} />
      <input type="hidden" name="attachmentDraftToken" value={draftToken} />
      <input
        type="hidden"
        name="attachmentIds"
        value={JSON.stringify(attachments.map((attachment) => attachment.id))}
      />
      <input
        ref={fileInputRef}
        type="file"
        className="sr-only"
        onChange={uploadAttachment}
        aria-label="Artikelanhang auswählen"
      />

      <div className="grid gap-4 border-b border-default p-6 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <div>
          <label className="label" htmlFor="title">
            Titel
          </label>
          <input
            id="title"
            name="title"
            type="text"
            className="input text-lg font-semibold"
            required
            minLength={1}
            maxLength={300}
            defaultValue={initial?.title ?? ''}
            placeholder="Worum geht es in diesem Artikel?"
          />
        </div>
        <div>
          <label className="label" htmlFor="categoryId">
            Kategorie
          </label>
          <select
            id="categoryId"
            name="categoryId"
            className="input"
            defaultValue={initial?.categoryId ?? ''}
          >
            <option value="">— Ohne Kategorie —</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {(uploadError || contentError) && (
        <div className="mx-6 mt-4 alert-error-sm" role="alert" aria-live="assertive">
          {uploadError ?? contentError}
        </div>
      )}
      {uploadMessage && !uploadError && (
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {uploadMessage}
        </div>
      )}

      <RichMarkdownEditor
        ref={composerRef}
        value={body}
        onChange={(markdown) => {
          setBody(markdown);
          if (markdown.trim()) setContentError(null);
        }}
        onChooseUpload={chooseUpload}
        uploading={uploading}
      />

      <AttachmentList attachments={attachments} onInsert={insertAttachment} />

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-default bg-surface px-6 py-4">
        <div className="text-sm text-secondary">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="published"
              value="1"
              defaultChecked={initial?.published ?? true}
              aria-describedby="published-hint"
            />
            Veröffentlicht
          </label>
          <p id="published-hint" className="mt-1 text-xs text-muted">
            Ohne Häkchen steht der Artikel unter „Entwürfe“ und lässt sich nicht als Leitfaden
            verknüpfen.
          </p>
        </div>
        <button type="submit" className="btn-primary" disabled={uploading}>
          {initial ? 'Artikel speichern' : 'Artikel anlegen'}
        </button>
      </div>
    </ActionForm>
  );
}
