'use client';

import { Inbox, Mail } from 'lucide-react';

import { HANDOVER_STATUS_LABELS } from '@/lib/domain-labels';
import { fmtDateShort } from '@/lib/fmt';
import type { MailDeliverySummary } from '@/lib/mail-delivery-status';
import { MailDeliveryStatus } from '@/components/mail-delivery-status';
import { confirmDialog } from '@/components/ui/modal';

import { ClientStatusFlowCard, type ClientStatusFlowDefinition } from '../status-flow-card';
import { createHandoverAction, deleteHandoverAction, updateHandoverStatusAction } from './actions';
import { useActionForm } from '@/components/action-form';
import { FieldError, FormErrorSummary, fieldErrorProps } from '@/components/form-errors';

type HandoverStatus = 'RECEIVED' | 'IN_PROGRESS' | 'READY' | 'PICKED_UP';

interface Handover {
  id: string;
  label: string;
  contents: string | null;
  status: HandoverStatus;
  receivedAt: string;
  startedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  notifiedContactEmail: string | null;
  /** F-08: Zustellstatus der Abhol-Mail aus der Mail-Outbox. */
  mailDelivery?: MailDeliverySummary[];
}

const HANDOVER_FLOW = {
  terminalStatus: 'PICKED_UP',
  labels: HANDOVER_STATUS_LABELS,
  badgeClasses: {
    RECEIVED: 'badge-gray',
    IN_PROGRESS: 'badge-yellow',
    READY: 'badge-green',
    PICKED_UP: 'badge-gray',
  },
  next: {
    RECEIVED: 'IN_PROGRESS',
    IN_PROGRESS: 'READY',
    READY: 'PICKED_UP',
    PICKED_UP: null,
  },
  transitionLabels: {
    RECEIVED: 'Bearbeiten',
    IN_PROGRESS: 'Abholbereit melden',
    READY: 'Abgeholt',
    PICKED_UP: '',
  },
} satisfies ClientStatusFlowDefinition<HandoverStatus>;

export function HandoversBlock({ clientId, initial }: { clientId: string; initial: Handover[] }) {
  const { state, pending: isPending, formProps } = useActionForm(createHandoverAction);
  const fieldErrors = state?.fieldErrors;

  return (
    <ClientStatusFlowCard<HandoverStatus, Handover>
      title="Anlieferungen"
      icon={Inbox}
      items={initial}
      flow={HANDOVER_FLOW}
      emptyText="Keine offenen Anlieferungen."
      updateStatus={(id, status) => updateHandoverStatusAction({ id, status })}
      deleteItem={(id) => deleteHandoverAction({ id })}
      confirmDelete={() =>
        confirmDialog('Anlieferung löschen?', {
          title: 'Anlieferung löschen',
          confirmLabel: 'Löschen',
          danger: true,
        })
      }
      confirmTransition={(handover, next) =>
        next !== 'READY' ||
        confirmDialog(
          `„${handover.label}" als abholbereit melden? Der Mandant wird per E-Mail informiert.`,
          { title: 'Abholbereitschaft melden', confirmLabel: 'Melden' },
        )
      }
      renderCreateForm={(close) => (
        <form
          {...formProps}
          className="p-4 border-b border-default bg-gray-50/50 dark:bg-gray-900/30 space-y-2"
        >
          <input type="hidden" name="clientId" value={clientId} />
          <FormErrorSummary
            error={state?.error}
            fieldErrors={fieldErrors}
            fieldIds={{ label: 'handover-label', contents: 'handover-contents' }}
          />
          <div>
            <label className="label" htmlFor="handover-label">
              Bezeichnung
            </label>
            <input
              id="handover-label"
              type="text"
              name="label"
              placeholder='z. B. „ESt-Unterlagen 2024"'
              className="input text-sm"
              maxLength={200}
              required
              {...fieldErrorProps('label', fieldErrors, { prefix: 'handover' })}
            />
            <FieldError name="label" errors={fieldErrors?.label} prefix="handover" />
          </div>
          <div>
            <label className="label" htmlFor="handover-contents">
              Inhalt (optional)
            </label>
            <textarea
              id="handover-contents"
              name="contents"
              placeholder='z. B. „1× Ordner Belege, Kontoauszüge Q1–Q4, Spendenquittungen"'
              rows={2}
              maxLength={4000}
              className="input text-sm"
              {...fieldErrorProps('contents', fieldErrors, { prefix: 'handover' })}
            />
            <FieldError name="contents" errors={fieldErrors?.contents} prefix="handover" />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={close}
              disabled={isPending}
              className="btn-secondary text-xs"
            >
              Abbrechen
            </button>
            <button type="submit" disabled={isPending} className="btn-primary text-xs">
              {isPending ? 'Lege an…' : 'Anlegen'}
            </button>
          </div>
        </form>
      )}
      renderMeta={(handover) => (
        <p className="text-[11px] text-muted mt-1 flex flex-wrap gap-x-3">
          <span>eingegangen {fmtDateShort(new Date(handover.receivedAt))}</span>
          {handover.startedAt && (
            <span>bearbeitet seit {fmtDateShort(new Date(handover.startedAt))}</span>
          )}
          {handover.readyAt && (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Mail className="h-3 w-3" />
              abholbereit {fmtDateShort(new Date(handover.readyAt))}
              {handover.notifiedContactEmail && (
                <span className="text-disabled">· {handover.notifiedContactEmail}</span>
              )}
            </span>
          )}
          {handover.mailDelivery?.map((summary) => (
            <MailDeliveryStatus key={summary.purpose} summary={summary} />
          ))}
        </p>
      )}
      completedSummary={(count) => `${count} abgeholt`}
      renderCompletedMeta={(handover) =>
        handover.pickedUpAt ? (
          <span className="text-xs">{fmtDateShort(new Date(handover.pickedUpAt))}</span>
        ) : null
      }
    />
  );
}
