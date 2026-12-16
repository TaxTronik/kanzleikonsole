'use client';

// =============================================================================
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Kontoabfrage
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001 (ungeprüfter Entwurf)
//
// Öffnet den gemeinsamen Dialog (components/elster-privacy-dialog.tsx) und
// führt die Rückmeldung selbst. Nach der Bestätigung lädt die Seite neu und
// zeigt das Abfrageformular.
// =============================================================================

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  ElsterPrivacyDialog,
  type ElsterPrivacyNoticeView,
} from '@/components/elster-privacy-dialog';
import { acknowledgeElsterPrivacyNoticeAction } from '@/server/elster/privacy-actions';

export function ElsterPrivacyAcknowledgement({ notice }: { notice: ElsterPrivacyNoticeView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);

  async function acknowledge() {
    setBusy(true);
    setError(null);
    try {
      const result = await acknowledgeElsterPrivacyNoticeAction({ noticeSha256: notice.sha256 });
      if (!result.ok) {
        setError(result.error ?? 'Die Kenntnisnahme wurde nicht gespeichert.');
        return;
      }
      setOpen(false);
      startTransition(() => router.refresh());
    } catch {
      setError('Die Kenntnisnahme wurde nicht gespeichert. Bitte erneut versuchen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-2 rounded-md border border-default p-4 text-sm">
      <p className="text-secondary">
        Vor der ersten Nutzung der ELSTER-Funktionen ist der Datenschutzhinweis der Finanzverwaltung
        zur Kenntnis zu nehmen.
      </p>
      <button
        type="button"
        className="btn-secondary"
        disabled={busy || pending}
        onClick={() => setOpen(true)}
      >
        Datenschutzhinweis lesen
      </button>
      {open ? (
        <ElsterPrivacyDialog
          notice={notice}
          busy={busy}
          onConfirm={() => void acknowledge()}
          onClose={() => setOpen(false)}
          feedback={
            error ? (
              <p className="alert-error-sm" role="alert">
                {error}
              </p>
            ) : null
          }
        />
      ) : null}
    </div>
  );
}
