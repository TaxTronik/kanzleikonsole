import { fmtDateShort, fmtDateTimeShort, fmtTimeShort } from '@/lib/fmt';
import type { WorkBasketItem, WorkBasketKind } from '@/server/work/basket';
import { WorkBasketRow } from '@/components/work-basket-row';
import type { CompletionAction } from '@/components/work/my-day-completion';

export const WORK_KIND_LABELS: Record<WorkBasketKind, string> = {
  workflow: 'Workflows',
  reminder: 'Wiedervorlagen',
  appointment: 'Termine',
  'phone-note': 'Telefonzettel',
  'portal-inbox': 'Mandantenpost',
};

const BUCKET_LABELS = {
  overdue: 'Überfällig',
  today: 'Heute',
  later: 'Später',
  undated: 'Ohne Termin',
} as const;

function timing(item: WorkBasketItem): string | null {
  if (item.kind === 'appointment' && item.startsAt && item.endsAt) {
    return `${fmtDateShort(item.startsAt)} · ${fmtTimeShort(item.startsAt)}–${fmtTimeShort(item.endsAt)}`;
  }
  if ((item.kind === 'workflow' || item.kind === 'reminder') && item.dueAt) {
    return `fällig ${fmtDateShort(item.dueAt)}`;
  }
  if (item.occurredAt) return `eingegangen ${fmtDateTimeShort(item.occurredAt)}`;
  return null;
}

/** Gemeinsame Zeile für Arbeitskorb und Dashboard, mit eigenständiger Erledigen-Aktion. */
export function WorkBasketItemRow({
  item,
  completeWorkflowItem,
  displayBucket = false,
}: {
  item: WorkBasketItem;
  /** Server-Action zum Erledigen einer Workflow-Aufgabe (`toggleItemDoneAction`). */
  completeWorkflowItem: CompletionAction;
  displayBucket?: boolean;
}) {
  const time = timing(item);
  return (
    <WorkBasketRow
      kind={item.kind}
      kindLabel={WORK_KIND_LABELS[item.kind]}
      title={item.title}
      context={item.context}
      href={item.href}
      timing={displayBucket ? [BUCKET_LABELS[item.bucket], time].filter(Boolean).join(' · ') : time}
      overdue={item.bucket === 'overdue'}
      sourceId={item.sourceId}
      completable={item.completable ?? false}
      completeWorkflowItem={completeWorkflowItem}
    />
  );
}
