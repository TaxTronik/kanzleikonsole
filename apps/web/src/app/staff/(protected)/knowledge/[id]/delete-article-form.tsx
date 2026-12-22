'use client';

import { Trash2 } from 'lucide-react';
import { ActionForm } from '@/components/action-form';
import { confirmDialog, noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';
import { DOCUMENT_SCOPE_LABELS } from '@/lib/domain-labels';
import type { ArticleUsage } from '@/server/knowledge/article-links';
import { articleUsageAction, deleteArticleAction } from '../actions';

/** So viele Vorlagen nennt die Rückfrage namentlich. */
const NAMED_LIMIT = 5;

function named(names: string[]): string {
  const rest = names.length - NAMED_LIMIT;
  const shown = names.slice(0, NAMED_LIMIT).map((name) => `„${name}“`);
  return rest > 0 ? `${shown.join(', ')} und ${rest} weitere` : shown.join(', ');
}

/** KNOWLEDGE-CONTEXT-001: nennt vor dem Löschen, wo der Artikel als Leitfaden verknüpft ist. */
function DeletionMessage({
  title,
  attachments,
  usage,
}: {
  title: string;
  attachments: number;
  usage: ArticleUsage;
}) {
  const uses = [
    usage.workflowSteps.length > 0 && `Vorlagenschritte: ${named(usage.workflowSteps)}`,
    usage.requestTemplates.length > 0 && `Anforderungsvorlagen: ${named(usage.requestTemplates)}`,
    usage.openItems > 0 && `Offene Schritte laufender Workflows: ${usage.openItems}`,
    usage.openRequests > 0 && `Offene Anforderungen: ${usage.openRequests}`,
  ].filter((use) => use !== false);
  return (
    <>
      <p>„{title}“ wird endgültig gelöscht.</p>
      {attachments > 0 && (
        <p className="mt-3">
          Angehängte Dateien bleiben unter Dokumente im Bereich „{DOCUMENT_SCOPE_LABELS.INTERNAL}“
          erhalten.
        </p>
      )}
      {uses.length > 0 && (
        <>
          <p className="mt-3">
            Der Artikel ist als Leitfaden verknüpft. Diese Verknüpfungen werden entfernt:
          </p>
          <ul className="mt-1 list-disc pl-5">
            {uses.map((use) => (
              <li key={use}>{use}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function DeleteArticleForm({
  id,
  title,
  attachments,
}: {
  id: string;
  title: string;
  /** Anzahl der angehängten Dateien; ihre Dokumente überdauern den Artikel. */
  attachments: number;
}) {
  return (
    <ActionForm
      action={deleteArticleAction}
      errorDisplay="inline"
      beforeSubmit={async () => {
        const result = await callAction(() => articleUsageAction({ id }));
        if (!result.ok || !result.usage) {
          await noticeDialog(result.error ?? 'Aktion fehlgeschlagen.', {
            title: 'Artikel nicht gelöscht',
          });
          return false;
        }
        return confirmDialog(
          <DeletionMessage title={title} attachments={attachments} usage={result.usage} />,
          { title: 'Artikel löschen?', confirmLabel: 'Löschen', danger: true },
        );
      }}
    >
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        className="btn-secondary text-xs py-1.5 text-red-700 border-red-300 hover:bg-red-50"
      >
        <Trash2 className="h-3.5 w-3.5" />
        Löschen
      </button>
    </ActionForm>
  );
}
