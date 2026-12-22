'use client';

import { useEffect, useState } from 'react';
import { X, Download, Eye, Loader2 } from 'lucide-react';
import { OfficeViewer } from './office-viewer';
import { deliveredPreviewKind } from './document-preview-kind';
import { MarkdownContent } from './markdown-content';
import { Modal } from '@/components/ui/modal';
import { dekodiereText } from '@/lib/text-dekodieren';

// Prose-Styling für die Markdown-Inline-Vorschau (z. B. im Aktenregal
// gespeicherte Rechercheergebnisse). MarkdownContent escapet jeden Textblock —
// kein HTML-Passthrough.
const MD_PROSE_CLASS =
  'text-sm text-secondary space-y-2 leading-relaxed ' +
  '[&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-primary [&_h1]:mt-4 ' +
  '[&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-primary [&_h2]:mt-4 ' +
  '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-primary [&_h3]:mt-3 ' +
  '[&_p]:my-2 [&_ul]:list-disc [&_ul]:ml-5 [&_ol]:list-decimal [&_ol]:ml-5 [&_li]:my-1 ' +
  '[&_a]:text-brand-700 [&_a:hover]:underline ' +
  '[&_code]:bg-gray-100 dark:[&_code]:bg-gray-800 [&_code]:px-1 [&_code]:rounded ' +
  '[&_pre]:bg-gray-100 dark:[&_pre]:bg-gray-800 [&_pre]:p-2 [&_pre]:rounded [&_pre]:overflow-x-auto ' +
  '[&_blockquote]:border-l-4 [&_blockquote]:border-strong [&_blockquote]:pl-3 [&_blockquote]:text-muted ' +
  '[&_hr]:my-4 [&_hr]:border-subtle ' +
  '[&_table]:w-full [&_table]:border-collapse [&_table]:my-3 ' +
  '[&_th]:border [&_th]:border-default [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_th]:text-primary ' +
  '[&_td]:border [&_td]:border-default [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:align-top';

// Anzeigegrenze: Ein Upload darf 25 MiB groß sein, so viel Text in einem Stück
// blockiert den Browser-Tab. Die ganze Datei gibt es im Download.
const PREVIEW_MAX_CHARS = 500_000;

function TextPreview({ markdown, text }: { markdown: boolean; text: string }) {
  if (markdown) return <MarkdownContent className={MD_PROSE_CLASS} source={text} />;
  // Als Textknoten: Der Inhalt einer fremden Datei wird nie zu Markup.
  return <pre className="text-sm text-secondary whitespace-pre-wrap break-words">{text}</pre>;
}

type ApiPrefix = '/api/staff' | '/api/portal';

/**
 * Steuerbares Vorschau-Modal. Render-Pfad je MIME (deliveredPreviewKind):
 *  - PNG, JPEG, GIF, WebP            → <img>
 *  - application/pdf                  → <iframe>
 *  - text/markdown                   → MarkdownContent
 *  - text/plain                      → Textknoten in <pre>
 *  - …spreadsheetml                  → XLSX-Inline-Viewer
 *  - DOCX                            → Download-Fallback (kein fremdes OOXML
 *                                      im privilegierten App-DOM)
 *  - sonst                            → Download-Fallback
 */
interface DocumentPreviewProps {
  documentId: string;
  documentTitle: string;
  apiPrefix?: ApiPrefix;
  onClose: () => void;
}

export function DocumentPreviewModal(props: DocumentPreviewProps) {
  return (
    <DocumentPreviewContent
      key={`${props.apiPrefix ?? '/api/staff'}:${props.documentId}`}
      {...props}
    />
  );
}

function DocumentPreviewContent({
  documentId,
  documentTitle,
  apiPrefix = '/api/staff',
  onClose,
}: DocumentPreviewProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string | null>(null);
  // Gespeicherter Dokumenttyp — nur fuer die Wahl des eigenen Viewers. Der
  // Transport-Typ oben bleibt sanitisiert (Inline-Whitelist), damit XLSX nicht
  // ueber diesen Weg doch vom Browser gerendert wird.
  const [documentMimeType, setDocumentMimeType] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${apiPrefix}/documents/${documentId}/preview-url`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          url: string;
          mimeType: string;
          documentMimeType?: string;
        };
        if (cancelled) return;
        setUrl(data.url);
        setMimeType(data.mimeType);
        setDocumentMimeType(data.documentMimeType ?? null);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentId, apiPrefix]);

  const kind = deliveredPreviewKind(mimeType, documentMimeType, documentTitle);
  const readsText = kind === 'markdown' || kind === 'text';

  // Markdown und Text: Inhalt laden und selbst darstellen.
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!readsText || !url) return;
    let cancelled = false;
    fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((bytes) => {
        if (!cancelled) setText(dekodiereText(bytes));
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [readsText, url]);

  const modal = (
    <Modal
      title={documentTitle}
      onClose={onClose}
      panelClassName="w-full max-w-5xl h-[90vh] bg-surface rounded-lg shadow-xl flex flex-col"
      backdropClassName="bg-black/60 p-4"
      showCloseButton={false}
    >
      <div className="flex items-center justify-between px-6 py-3 border-b border-default">
        <h2 className="text-sm font-medium text-primary truncate flex-1">{documentTitle}</h2>
        <div className="flex items-center gap-2">
          <a
            href={`${apiPrefix}/documents/${documentId}/download`}
            className="text-muted hover:text-primary p-2"
            title="Herunterladen"
          >
            <Download className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={onClose}
            className="text-muted hover:text-primary p-2"
            title="Schließen (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-hidden bg-gray-100 dark:bg-gray-950">
        {loading && (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="h-6 w-6 text-disabled animate-spin" />
          </div>
        )}
        {error && (
          <div className="h-full flex items-center justify-center text-sm text-red-700 dark:text-red-400 px-6 text-center">
            Vorschau konnte nicht geladen werden: {error}
          </div>
        )}
        {url && !loading && !error && (
          <>
            {readsText ? (
              <div className="h-full overflow-y-auto bg-surface px-8 py-6">
                {text === null ? (
                  <div className="h-full flex items-center justify-center">
                    <Loader2 className="h-6 w-6 text-disabled animate-spin" />
                  </div>
                ) : (
                  <>
                    {text.length > PREVIEW_MAX_CHARS && (
                      <p className="alert-info-sm mb-4">
                        Vorschau gekürzt. Den ganzen Text enthält die heruntergeladene Datei.
                      </p>
                    )}
                    <TextPreview
                      markdown={kind === 'markdown'}
                      text={text.slice(0, PREVIEW_MAX_CHARS)}
                    />
                  </>
                )}
              </div>
            ) : kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element -- Document previews use short-lived blob URLs from the authenticated API.
              <img
                src={url}
                alt={documentTitle}
                className="w-full h-full object-contain bg-white"
              />
            ) : kind === 'pdf' ? (
              <iframe src={url} className="w-full h-full border-0" title={documentTitle} />
            ) : kind === 'xlsx' ? (
              <OfficeViewer url={url} />
            ) : (
              <div className="h-full flex flex-col items-center justify-center gap-3 text-muted">
                <p className="text-sm">
                  Keine Inline-Vorschau für {documentMimeType ?? mimeType ?? 'diesen Dateityp'}.
                </p>
                <a href={`${apiPrefix}/documents/${documentId}/download`} className="btn-primary">
                  <Download className="h-4 w-4" />
                  Herunterladen
                </a>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );

  return modal;
}

/** Auge-Button mit eigenem State (Kompatibilität für bestehende Aufrufer). */
export function DocumentPreviewButton({
  documentId,
  documentTitle,
  apiPrefix = '/api/staff',
}: {
  documentId: string;
  documentTitle: string;
  apiPrefix?: ApiPrefix;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-disabled hover:text-brand-700 dark:hover:text-brand-300 p-1"
        title="Vorschau"
      >
        <Eye className="h-4 w-4" />
      </button>
      {open && (
        <DocumentPreviewModal
          documentId={documentId}
          documentTitle={documentTitle}
          apiPrefix={apiPrefix}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
