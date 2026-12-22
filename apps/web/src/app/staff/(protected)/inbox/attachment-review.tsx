'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { FormErrorSummary } from '@/components/form-errors';
import type { ActionResult } from '@/server/actions/types';
import type { BegunInboxAcceptance } from '@/server/inbox/types';
import { acceptInboxAttachmentAction, rejectInboxAttachmentAction } from './actions';
import { callAction } from '@/lib/call-action';

function NewAssignment({
  defaultTitle,
  documentTypes,
}: {
  defaultTitle: string;
  documentTypes: Array<{ id: string; name: string }>;
}) {
  return (
    <>
      <label className="text-sm">
        <span className="label">Dokumenttitel</span>
        <input
          className="input w-full"
          name="title"
          defaultValue={defaultTitle}
          required
          maxLength={160}
        />
      </label>
      <label className="text-sm">
        <span className="label">Aktiver Dokumenttyp</span>
        <select className="input w-full" name="documentTypeId" required defaultValue="">
          <option value="">Auswählen</option>
          {documentTypes.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

/** Begonnene Übernahme: beide Angaben sichtbar, aber nicht änderbar. */
function BegunAssignment({ begun }: { begun: BegunInboxAcceptance }) {
  return (
    <>
      <p className="text-sm text-secondary sm:col-span-3">
        Die Übernahme wurde begonnen und noch nicht abgeschlossen. Titel und Dokumenttyp stehen
        fest.
      </p>
      <label className="text-sm">
        <span className="label">Dokumenttitel</span>
        <input className="input w-full" name="title" value={begun.title} readOnly />
      </label>
      <label className="text-sm">
        <span className="label">Dokumenttyp</span>
        <input className="input w-full" value={begun.documentTypeName} readOnly />
      </label>
      <input type="hidden" name="documentTypeId" value={begun.documentTypeId} />
    </>
  );
}

export function InboxAttachmentReview({
  attachmentId,
  defaultTitle,
  begun,
  documentTypes,
}: {
  attachmentId: string;
  defaultTitle: string;
  /** Unterbrochene Übernahme: Titel und Typ stehen fest, nur Fortsetzen oder Ablehnen. */
  begun: BegunInboxAcceptance | null;
  documentTypes: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [state, setState] = useState<ActionResult>({ ok: true });
  const [busy, setBusy] = useState(false);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await callAction(() =>
        acceptInboxAttachmentAction(new FormData(event.currentTarget)),
      );
      setState(result);
      // Nach einem Abbruch liefert die Seite die nun festgelegte Zuordnung.
      if (result.ok || result.pendingDocumentId) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await callAction(() =>
        rejectInboxAttachmentAction(new FormData(event.currentTarget)),
      );
      setState(result);
      if (result.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3 border-t border-subtle pt-3">
      <FormErrorSummary
        error={state.ok ? undefined : state.error}
        fieldErrors={state.fieldErrors}
      />
      <form
        onSubmit={accept}
        className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,1fr)_auto] sm:items-end"
      >
        <input type="hidden" name="attachmentId" value={attachmentId} />
        {begun ? (
          <BegunAssignment begun={begun} />
        ) : (
          <NewAssignment defaultTitle={defaultTitle} documentTypes={documentTypes} />
        )}
        <button className="btn-primary" disabled={busy}>
          {begun ? 'Übernahme fortsetzen' : 'Übernehmen'}
        </button>
      </form>
      <form onSubmit={reject} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="attachmentId" value={attachmentId} />
        <label className="text-sm">
          <span className="label">Neutraler Ablehnungsgrund</span>
          <select className="input" name="reason" defaultValue="NOT_REQUIRED">
            <option value="NOT_REQUIRED">Nicht zur Übernahme vorgesehen</option>
            <option value="DUPLICATE">Bereits vorhanden</option>
            <option value="UNSUPPORTED">Nicht als Kanzleidokument übernehmbar</option>
            <option value="OTHER">Sonstiger neutraler Grund</option>
          </select>
        </label>
        <button className="btn-secondary" disabled={busy}>
          Ablehnen
        </button>
      </form>
      <p className="text-xs text-muted">
        Keine automatische OCR, Indexierung, Frist-, Workflow- oder Anforderungsänderung.
      </p>
    </div>
  );
}
