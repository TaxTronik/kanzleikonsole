'use client';

import { FolderInput } from 'lucide-react';

import { berlinYmd, fmtDateShort } from '@/lib/fmt';
import { confirmDialog } from '@/components/ui/modal';

import { ClientStatusFlowCard, type ClientStatusFlowDefinition } from '../status-flow-card';
import { createBinderAction, deleteBinderAction, updateBinderStatusAction } from './actions';
import { useActionForm } from '@/components/action-form';
import { FieldError, FormErrorSummary, fieldErrorProps } from '@/components/form-errors';

type BinderStatus = 'PREPARED' | 'WITH_CLIENT' | 'RETURNED' | 'COMPLETED';

interface Binder {
  id: string;
  label: string;
  contents: string | null;
  status: BinderStatus;
  expectedReturnAt: string | null;
  sentAt: string | null;
  returnedAt: string | null;
}

const BINDER_FLOW = {
  terminalStatus: 'COMPLETED',
  labels: {
    PREPARED: 'Vorbereitet',
    WITH_CLIENT: 'Beim Mandanten',
    RETURNED: 'Zurück',
    COMPLETED: 'Abgeschlossen',
  },
  badgeClasses: {
    PREPARED: 'badge-gray',
    WITH_CLIENT: 'badge-yellow',
    RETURNED: 'badge-green',
    COMPLETED: 'badge-gray',
  },
  next: {
    PREPARED: 'WITH_CLIENT',
    WITH_CLIENT: 'RETURNED',
    RETURNED: 'COMPLETED',
    COMPLETED: null,
  },
  transitionLabels: {
    PREPARED: 'Ausgegeben',
    WITH_CLIENT: 'Zurückerhalten',
    RETURNED: 'Abgeschlossen',
    COMPLETED: '',
  },
} satisfies ClientStatusFlowDefinition<BinderStatus>;

export function BindersBlock({ clientId, initial }: { clientId: string; initial: Binder[] }) {
  const { state, pending: isPending, formProps } = useActionForm(createBinderAction);
  const fieldErrors = state?.fieldErrors;
  const todayYmd = berlinYmd(new Date());
  const isOverdue = (binder: Binder) =>
    binder.status === 'WITH_CLIENT' &&
    binder.expectedReturnAt !== null &&
    binder.expectedReturnAt.slice(0, 10) < todayYmd;

  return (
    <ClientStatusFlowCard<BinderStatus, Binder>
      title="Pendelordner"
      icon={FolderInput}
      items={initial}
      flow={BINDER_FLOW}
      emptyText="Keine aktiven Pendelordner."
      updateStatus={(id, status) => updateBinderStatusAction({ id, status })}
      deleteItem={(id) => deleteBinderAction({ id })}
      confirmDelete={() =>
        confirmDialog('Pendelordner löschen?', {
          title: 'Pendelordner löschen',
          confirmLabel: 'Löschen',
          danger: true,
        })
      }
      transitionTitle={(_binder, _next, label) => `Status: ${label}`}
      renderCreateForm={(close) => (
        <form
          {...formProps}
          className="p-4 border-b border-default bg-gray-50/50 dark:bg-gray-900/30 space-y-2"
        >
          <input type="hidden" name="clientId" value={clientId} />
          <FormErrorSummary
            error={state?.error}
            fieldErrors={fieldErrors}
            fieldIds={{
              label: 'binder-label',
              expectedReturnAt: 'binder-expectedReturnAt',
              contents: 'binder-contents',
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="binder-label">
                Bezeichnung
              </label>
              <input
                id="binder-label"
                type="text"
                name="label"
                placeholder='z. B. „Belege 2025 Q4"'
                className="input text-sm"
                maxLength={200}
                required
                {...fieldErrorProps('label', fieldErrors, { prefix: 'binder' })}
              />
              <FieldError name="label" errors={fieldErrors?.label} prefix="binder" />
            </div>
            <div>
              <label className="label" htmlFor="binder-expectedReturnAt">
                Erwartete Rückgabe
              </label>
              <input
                id="binder-expectedReturnAt"
                type="date"
                name="expectedReturnAt"
                className="input text-sm"
                min={berlinYmd(new Date())}
                {...fieldErrorProps('expectedReturnAt', fieldErrors, { prefix: 'binder' })}
              />
              <FieldError
                name="expectedReturnAt"
                errors={fieldErrors?.expectedReturnAt}
                prefix="binder"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="binder-contents">
              Inhalt (optional)
            </label>
            <textarea
              id="binder-contents"
              name="contents"
              placeholder='z. B. „2× DIN-A4-Ordner Rechnungen, 1× Kontoauszüge"'
              rows={2}
              maxLength={4000}
              className="input text-sm"
              {...fieldErrorProps('contents', fieldErrors, { prefix: 'binder' })}
            />
            <FieldError name="contents" errors={fieldErrors?.contents} prefix="binder" />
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
      renderStatusAdornment={(binder) =>
        isOverdue(binder) ? <span className="badge-red text-[10px]">überfällig</span> : null
      }
      renderMeta={(binder) => {
        const due = binder.expectedReturnAt ? new Date(binder.expectedReturnAt) : null;
        const overdue = isOverdue(binder);
        return (
          <p className="text-[11px] text-muted mt-1 flex flex-wrap gap-x-3">
            {binder.sentAt && <span>ausgegeben {fmtDateShort(new Date(binder.sentAt))}</span>}
            {due && (
              <span className={overdue ? 'text-red-700 font-medium' : ''}>
                erwartet {fmtDateShort(due)}
              </span>
            )}
            {binder.returnedAt && <span>zurück {fmtDateShort(new Date(binder.returnedAt))}</span>}
          </p>
        );
      }}
      completedSummary={(count) => `${count} abgeschlossen`}
      renderCompletedMeta={(binder) =>
        binder.returnedAt ? (
          <span className="text-xs">{fmtDateShort(new Date(binder.returnedAt))}</span>
        ) : null
      }
    />
  );
}
