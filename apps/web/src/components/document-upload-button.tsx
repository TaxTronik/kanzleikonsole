'use client';

import { useState, useTransition, useEffect, useRef, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, X } from 'lucide-react';
import { useDocumentCommit } from '@/components/use-document-commit';
import { Modal } from '@/components/ui/modal';
import {
  DOCUMENT_TITLE_LIMIT,
  titleFromFileName,
  titleKeepingFileType,
} from '@/lib/document-file-name';

interface Props {
  clientId?: string;
  folderId?: string;
  /** Optionaler Sachverhalts-Bezug — der Upload setzt analysis_id (Aktenregal-Tab). */
  analysisId?: string;
  /** Optionaler Wiedervorlage-Bezug — der Upload setzt reminder_id (Anhang). */
  reminderId?: string;
  /** Kanzlei-intern für Admin und Partner: Wahl „Vertraulich“ anbieten. */
  canMarkConfidential?: boolean;
  defaultClassification?: string;
  buttonLabel?: string;
  buttonClassName?: string;
  disabled?: boolean;
  /** Begrenzt den Uploaddialog auf Typen derselben Schutzstufe. */
  requiredTier?: DocType['tier'];
  /** Kombinierte Fachdialoge können das neue Dokument sofort weiterverarbeiten. */
  onUploaded?: (document: { id: string; title: string }) => void | Promise<void>;
}

interface DocType {
  id: string;
  name: string;
  tier: 'NONE' | 'GWG' | 'GOBD';
  retentionYears: number | null;
  builtin: boolean;
  classificationKey: string | null;
}
const tierHint = (type: DocType): string =>
  type.tier === 'NONE'
    ? ''
    : type.tier === 'GOBD'
      ? `GoBD · ${type.retentionYears ?? '?'} Jahre COMPLIANCE-Lock`
      : 'GwG · GOVERNANCE-Schutz; Löschfrist wird fachlich geprüft';

function defaultDocumentType(types: DocType[], classification: string): string {
  return (
    (
      types.find((type) => type.classificationKey === classification) ??
      types.find((type) => type.classificationKey === 'GENERAL') ??
      types[0]
    )?.id ?? ''
  );
}

function ConfidentialChoice({
  offered,
  checked,
  onChange,
}: {
  offered: boolean | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (!offered) return null;
  return (
    <label className="flex items-start gap-2 text-sm text-secondary">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      Vertraulich: nur Admin und Partner sehen das Dokument
    </label>
  );
}

export function DocumentUploadButton({
  clientId,
  folderId,
  analysisId,
  reminderId,
  canMarkConfidential,
  defaultClassification = 'GENERAL',
  buttonLabel = 'Hochladen',
  buttonClassName = 'btn-primary text-xs py-1.5',
  disabled = false,
  requiredTier,
  onUploaded,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [types, setTypes] = useState<DocType[]>([]);
  const [selectedTypeId, setTypeId] = useState<string>('');
  const typeId = selectedTypeId || defaultDocumentType(types, defaultClassification);
  const [vertraulich, setVertraulich] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<'idle' | 'presign' | 'upload' | 'commit'>('idle');
  const [isPending, startTransition] = useTransition();
  const commitDocument = useDocumentCommit();
  // Zuletzt gespeichertes Dokument mit den Angaben, zu denen es gehört. Scheitert
  // danach nur `onUploaded`, verknüpft der nächste Versuch dieses Dokument.
  const uploaded = useRef<{ file: File; typeId: string; title: string; id: string } | null>(null);

  // Typen erst beim Öffnen laden (Kern + eigene, nur aktive).
  useEffect(() => {
    if (!open || types.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/staff/document-types');
        if (!res.ok) return;
        const data = (await res.json()) as { types: DocType[] };
        if (cancelled) return;
        setTypes(
          requiredTier ? data.types.filter((type) => type.tier === requiredTier) : data.types,
        );
      } catch {
        /* ignore — Upload-Button bleibt nutzbar, Fehler beim Submit */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, requiredTier, types.length]);

  function reset() {
    setFile(null);
    setTitle('');
    setTypeId('');
    setVertraulich(false);
    setError(null);
    setProgress('idle');
    uploaded.current = null;
  }

  async function upload(source: File, documentTitle: string): Promise<string> {
    const previous = uploaded.current;
    if (
      previous?.file === source &&
      previous.typeId === typeId &&
      previous.title === documentTitle
    ) {
      return previous.id;
    }
    // Ein einziger POST: Datei + Felder als multipart. Die App
    // streamt intern zu SeaweedFS (kein presigned-direct mehr).
    setProgress('upload');
    const fd = new FormData();
    fd.set('file', source);
    fd.set('documentTypeId', typeId);
    fd.set('title', documentTitle);
    fd.set('mimeType', source.type || 'application/octet-stream');
    if (clientId) fd.set('clientId', clientId);
    if (folderId) fd.set('folderId', folderId);
    if (analysisId) fd.set('analysisId', analysisId);
    if (reminderId) fd.set('reminderId', reminderId);
    if (canMarkConfidential && vertraulich) fd.set('vertraulich', '1');

    setProgress('commit');
    const { documentId } = await commitDocument(fd);
    uploaded.current = { file: source, typeId, title: documentTitle, id: documentId };
    return documentId;
  }

  function close() {
    if (isPending || progress !== 'idle') return;
    reset();
    setOpen(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Das Portal kann logisch unter einem anderen Fachformular liegen. Der
    // Upload-Submit darf deshalb nicht bis zu diesem Elternformular bubbelen.
    event.stopPropagation();
    setError(null);
    if (!file) {
      setError('Bitte eine Datei auswählen.');
      return;
    }
    if (!typeId) {
      setError('Bitte einen Datei-Typ wählen.');
      return;
    }

    startTransition(async () => {
      try {
        const documentTitle = titleKeepingFileType(title || file.name, file);
        const uploadedDocument = { id: await upload(file, documentTitle), title: documentTitle };

        // Fachdialoge erhalten die ID direkt und können die Zuordnung im
        // selben Nutzerfluss abschließen. Alle bisherigen Aufrufer behalten
        // das Refresh-Verhalten unverändert.
        if (onUploaded) await onUploaded(uploadedDocument);
        reset();
        setOpen(false);
        if (!onUploaded) router.refresh();
      } catch (err) {
        setError((err as Error).message);
        setProgress('idle');
      }
    });
  }

  const modal = open ? (
    <Modal
      title="Dokument hochladen"
      onClose={close}
      panelClassName="w-full max-w-md card p-6 relative"
      backdropClassName="bg-black/40 p-4"
      showCloseButton={false}
      closeDisabled={isPending}
    >
      <button type="button" onClick={close} className="modal-close" aria-label="Schließen">
        <X className="h-5 w-5" />
      </button>

      <h2 className="text-lg font-semibold text-primary mb-4">Dokument hochladen</h2>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="label" htmlFor="upload-file">
            Datei
          </label>
          <input
            id="upload-file"
            type="file"
            className="input"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !title) setTitle(titleFromFileName(f));
            }}
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="upload-title">
            Titel
          </label>
          <input
            id="upload-title"
            type="text"
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={file?.name ?? 'Optionaler Titel'}
            maxLength={DOCUMENT_TITLE_LIMIT}
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="upload-type">
            Datei-Typ
          </label>
          <select
            id="upload-type"
            className="input"
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
          >
            {types.length === 0 && <option value="">Lädt…</option>}
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.tier !== 'NONE'
                  ? ` — ${t.tier === 'GOBD' ? 'GoBD' : 'GwG'} ${t.retentionYears ?? '?'} J.`
                  : ''}
              </option>
            ))}
          </select>
          {requiredTier && types.length === 0 && (
            <p className="mt-1 text-xs text-amber-700">
              Für die benötigte Schutzstufe ist kein aktiver Datei-Typ eingerichtet.
            </p>
          )}
          {(() => {
            const sel = types.find((t) => t.id === typeId);
            return sel && sel.tier !== 'NONE' ? (
              <p className="mt-1 text-xs text-amber-700">{tierHint(sel)}</p>
            ) : null;
          })()}
        </div>

        <ConfidentialChoice
          offered={canMarkConfidential}
          checked={vertraulich}
          onChange={setVertraulich}
        />

        {error && <div className="alert-error-sm">{error}</div>}

        {progress !== 'idle' && (
          <div className="alert-info-sm">
            {progress === 'presign' && 'Hochladevorbereitung…'}
            {progress === 'upload' && 'Datei wird hochgeladen…'}
            {progress === 'commit' && 'Virus-Scan & Verarbeitung…'}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={close}
            disabled={isPending}
            className="btn-secondary flex-1"
          >
            Abbrechen
          </button>
          <button
            type="submit"
            disabled={isPending || !file || !typeId}
            className="btn-primary flex-1"
          >
            {isPending ? 'Lädt…' : 'Hochladen'}
          </button>
        </div>
      </form>
    </Modal>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={buttonClassName}
        onClick={() => setOpen(true)}
        disabled={disabled}
      >
        <Upload className="h-3.5 w-3.5" />
        {buttonLabel}
      </button>
      {modal}
    </>
  );
}
