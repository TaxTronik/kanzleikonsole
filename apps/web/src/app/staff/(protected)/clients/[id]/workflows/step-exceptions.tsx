'use client';

// Bewusste Ausnahmen an einem Schritt mit Außenwirkung: Abschluss ohne
// Ausführung (mit Begründung) und erneuter Versand bei unklarem Ausgang.
// Die Server-Actions prüfen Stand, Zugriff und Audit selbst.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCw, SkipForward } from 'lucide-react';
import { ConfirmModal, InputModal } from '@/components/ui/modal';
import { MAIL_RESEND_UNCERTAIN_HINT } from '@/lib/mail-delivery-status';
import { completeItemWithoutExecutionAction, executeItemAction } from './actions';

export function CompleteWithoutExecutionButton({
  itemId,
  itemTitle,
}: {
  itemId: string;
  itemTitle: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-disabled hover:text-brand-700 dark:hover:text-brand-300 p-1"
        title="Ohne Ausführung erledigen"
        aria-label="Ohne Ausführung erledigen"
      >
        <SkipForward className="h-3.5 w-3.5" />
      </button>
      {open && (
        <InputModal
          title="Ohne Ausführung erledigen"
          message={`„${itemTitle}“ wird abgeschlossen, ohne dass etwas gesendet oder ausgelöst wird. Die Begründung steht im Verlauf und im Audit-Log.`}
          inputLabel="Begründung (mind. 3 Zeichen)"
          maxLength={2000}
          confirmLabel="Erledigen"
          busyLabel="Erledigt…"
          onClose={() => setOpen(false)}
          onSubmit={async (reason) => {
            const result = await completeItemWithoutExecutionAction({ id: itemId, reason });
            if (result.ok) router.refresh();
            return result;
          }}
        />
      )}
    </>
  );
}

export function ResendUncertainButton({ itemId }: { itemId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-secondary text-xs inline-flex items-center gap-1"
        title={MAIL_RESEND_UNCERTAIN_HINT}
      >
        <RotateCw className="h-3 w-3" />
        Erneut senden
      </button>
      {open && (
        <ConfirmModal
          title="Mail erneut senden?"
          message={MAIL_RESEND_UNCERTAIN_HINT}
          confirmLabel="Trotzdem erneut senden"
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            const result = await executeItemAction({ id: itemId, resendUncertain: true });
            router.refresh();
            return result;
          }}
        />
      )}
    </>
  );
}
