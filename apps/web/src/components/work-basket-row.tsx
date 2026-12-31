'use client';

// Darstellung einer Arbeitskorbzeile. Als Client-Komponente gehen je Zeile nur ihre Texte an den
// Browser; aus der Server-Komponente gingen Klassen, Gliederung und Symbol zusätzlich zum HTML mit.

import Link from 'next/link';
import { CalendarClock, CalendarDays, Inbox, Phone } from 'lucide-react';
import type { WorkBasketKind } from '@/server/work/basket';
import { MyDayToggle } from '@/components/work/my-day-toggle';
import type { CompletionAction } from '@/components/work/my-day-completion';

const ICONS = {
  reminder: CalendarClock,
  appointment: CalendarDays,
  'phone-note': Phone,
  'portal-inbox': Inbox,
} as const;

export interface WorkBasketRowProps {
  kind: WorkBasketKind;
  kindLabel: string;
  title: string;
  context: string;
  href: string;
  /** Fertig formatierte Zeitangabe, je nach Ansicht mit Dringlichkeit; leer = keine Zeile. */
  timing: string | null;
  overdue: boolean;
  sourceId: string;
  completable: boolean;
  completeWorkflowItem: CompletionAction;
}

export function WorkBasketRow({
  kind,
  kindLabel,
  title,
  context,
  href,
  timing,
  overdue,
  sourceId,
  completable,
  completeWorkflowItem,
}: WorkBasketRowProps) {
  const Icon = kind === 'workflow' ? null : ICONS[kind];
  return (
    <li className="work-basket-row flex items-start transition-colors">
      {!Icon && (
        <div className="shrink-0 py-3 pl-5">
          <MyDayToggle id={sourceId} completable={completable} complete={completeWorkflowItem} />
        </div>
      )}
      <Link
        href={href}
        className={`flex min-w-0 flex-1 items-start gap-3 py-3 pr-5 ${Icon ? 'pl-5' : 'pl-3'}`}
      >
        {Icon && (
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center text-muted">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <p className="min-w-0 flex-[1_1_12rem] break-words text-sm font-medium text-primary">
              {title}
            </p>
            <span className="text-[10px] text-muted">{kindLabel}</span>
          </div>
          {context && <p className="truncate text-xs text-muted">{context}</p>}
          {timing && (
            <p className={overdue ? 'text-xs font-medium text-red-700' : 'text-xs text-muted'}>
              {timing}
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}
