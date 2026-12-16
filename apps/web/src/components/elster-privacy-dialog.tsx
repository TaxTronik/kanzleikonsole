'use client';

// =============================================================================
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001 (ungeprüfter Entwurf)
//
// docs/development/eric-integration.md, Abschnitt 2: Der Hinweis der
// Finanzverwaltung wird im Wortlaut angezeigt, den der Betrieb hinterlegt
// (`ELSTER_PRIVACY_NOTICE_FILE`); die Konsole formuliert ihn nicht selbst. Die
// Bestätigung gilt für die angezeigte Fassung (SHA-256) und die angemeldete
// Person. Den Aufruf der Bestätigung übernimmt der Aufrufer (`onConfirm`),
// damit Rückmeldungen dort erscheinen, wo die Seite sie führt.
// =============================================================================

import { useId, useState, type ReactNode } from 'react';
import { Modal } from '@/components/ui/modal';

export interface ElsterPrivacyNoticeView {
  readonly text: string;
  readonly sha256: string;
}

export function ElsterPrivacyDialog({
  notice,
  busy,
  onConfirm,
  onClose,
  feedback,
}: {
  notice: ElsterPrivacyNoticeView;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  feedback?: ReactNode;
}) {
  const id = useId();
  const [read, setRead] = useState(false);
  return (
    <Modal
      title="Datenschutzhinweis der Finanzverwaltung"
      onClose={onClose}
      maxWidth="max-w-2xl"
      // Ein langer Wortlaut scrollt im Dialog; Häkchen und Knöpfe bleiben erreichbar.
      panelClassName="card max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6"
      closeDisabled={busy}
    >
      <div className="space-y-4">
        <h2 className="text-lg font-semibold text-primary">
          Datenschutzhinweis der Finanzverwaltung
        </h2>
        <p className="text-sm text-secondary">
          Vor der ersten Nutzung der ELSTER-Funktionen ist der folgende Hinweis zur Kenntnis zu
          nehmen. Die Bestätigung gilt für Sie persönlich und für diese Fassung des Hinweises; sie
          wird mit Zeitpunkt im Prüfpfad festgehalten.
        </p>
        <div
          className="whitespace-pre-line rounded-md border border-default bg-surface-raised p-3 text-sm text-primary"
          role="region"
          aria-label="Wortlaut des Datenschutzhinweises"
        >
          {notice.text}
        </div>
        <p className="text-xs text-muted">Fassung {notice.sha256.slice(0, 12)}</p>
        <label className="flex items-start gap-2 text-sm text-primary" htmlFor={`${id}-read`}>
          <input
            id={`${id}-read`}
            type="checkbox"
            className="mt-1"
            checked={read}
            disabled={busy}
            onChange={(event) => setRead(event.target.checked)}
          />
          Ich habe den Datenschutzhinweis der Finanzverwaltung gelesen und zur Kenntnis genommen.
        </label>
        {feedback}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !read}
            onClick={onConfirm}
          >
            {busy ? 'Wird gespeichert…' : 'Kenntnisnahme bestätigen'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
