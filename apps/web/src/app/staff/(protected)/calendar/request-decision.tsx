'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, X, Calendar } from 'lucide-react';
import { acceptAppointmentRequestAction, rejectAppointmentRequestAction } from './actions';
import { fmtAppointmentSlot, fmtDateTimeShort } from '@/lib/fmt';
import type { Wunschtermin } from '@/lib/wunschtermine';
import { noticeDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

interface StaffOption {
  id: string;
  fullName: string;
}

export interface RequestRow {
  id: string;
  subject: string;
  notes: string | null;
  createdAt: string;
  clientName: string;
  contactName: string | null;
  preferredStaffId: string | null;
  /** Auf dem Server gelesen (`wunschtermine`): Der Browser bekommt weder Rohwert noch Prüfschema. */
  slots: readonly Wunschtermin[];
}

export function RequestDecision({
  request,
  staffOptions,
  currentStaffId,
}: {
  request: RequestRow;
  staffOptions: StaffOption[];
  currentStaffId: string;
}) {
  const router = useRouter();
  const [isMutating, startMut] = useTransition();
  const [mode, setMode] = useState<null | 'accept' | 'reject'>(null);
  const [slotIndex, setSlotIndex] = useState(0);
  // Eine deaktivierte Wunschperson fehlt in der Auswahl: Das Feld zeigte dann
  // die erste Person der Liste, gesendet würde weiter die deaktivierte.
  const preferredUnavailable =
    request.preferredStaffId !== null &&
    !staffOptions.some((staff) => staff.id === request.preferredStaffId);
  const [ownerStaffId, setOwnerStaffId] = useState(
    preferredUnavailable ? currentStaffId : (request.preferredStaffId ?? currentStaffId),
  );
  const [reason, setReason] = useState('');
  const { slots } = request;

  function accept() {
    startMut(async () => {
      const res = await callAction(() =>
        acceptAppointmentRequestAction({
          requestId: request.id,
          slotIndex,
          ownerStaffId,
        }),
      );
      if (!res.ok) {
        await noticeDialog(res.error ?? 'Akzeptieren fehlgeschlagen.', {
          title: 'Terminanfrage akzeptieren',
        });
        return;
      }
      router.refresh();
    });
  }

  function reject() {
    startMut(async () => {
      const res = await callAction(() =>
        rejectAppointmentRequestAction({
          requestId: request.id,
          reason: reason || undefined,
        }),
      );
      if (!res.ok) {
        await noticeDialog(res.error ?? 'Ablehnen fehlgeschlagen.', {
          title: 'Terminanfrage ablehnen',
        });
        return;
      }
      router.refresh();
    });
  }

  return (
    // Container-Query statt sm:: In der halben Cockpit-Karte quetschte die
    // Zeilenansicht den Anfragetext neben die Buttons, obwohl das Fenster breit ist.
    <li className="@container px-5 py-3">
      <div className="flex flex-col items-start justify-between gap-3 @lg:flex-row">
        <div className="min-w-0 flex-1 break-words">
          <p className="text-sm font-medium text-primary">{request.subject}</p>
          <p className="text-xs text-muted">
            {request.clientName}
            {request.contactName && ` · ${request.contactName}`}
            <span className="ml-2 text-disabled">
              {fmtDateTimeShort(new Date(request.createdAt))}
            </span>
          </p>
          {request.notes && (
            <p className="text-xs text-secondary dark:text-disabled mt-1 whitespace-pre-wrap line-clamp-3">
              {request.notes}
            </p>
          )}
          <ul className="mt-2 space-y-1">
            {slots.length === 0 && (
              <li className="text-xs text-secondary">Keine lesbaren Wunschtermine.</li>
            )}
            {slots.map((s, i) => (
              <li key={i} className="text-xs flex items-center gap-2">
                <Calendar className="h-3 w-3 shrink-0 text-disabled" />
                <span className="text-secondary">
                  {fmtAppointmentSlot(s.startsAt, fmtDateTimeShort)} –{' '}
                  {fmtAppointmentSlot(s.endsAt, fmtDateTimeShort)}
                </span>
              </li>
            ))}
          </ul>
        </div>
        {mode === null && (
          <div className="flex flex-wrap items-center gap-1 @lg:shrink-0">
            <button
              type="button"
              onClick={() => setMode('accept')}
              disabled={isMutating || slots.length === 0}
              className="btn-primary text-[11px] py-1 inline-flex items-center gap-1"
            >
              <Check className="h-3 w-3" />
              Annehmen
            </button>
            <button
              type="button"
              onClick={() => setMode('reject')}
              disabled={isMutating}
              className="btn-secondary text-[11px] py-1 inline-flex items-center gap-1"
            >
              <X className="h-3 w-3" />
              Ablehnen
            </button>
          </div>
        )}
      </div>

      {mode === 'accept' && (
        <div className="mt-3 p-3 rounded bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 space-y-2">
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
            <label className="min-w-0 text-xs">
              Wunschtermin
              <select
                value={slotIndex}
                onChange={(e) => setSlotIndex(Number(e.target.value))}
                className="input text-xs mt-1"
              >
                {slots.map((s, i) => (
                  <option key={i} value={i}>
                    {fmtAppointmentSlot(s.startsAt, fmtDateTimeShort)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-xs">
              Owner
              <select
                value={ownerStaffId}
                onChange={(e) => setOwnerStaffId(e.target.value)}
                className="input text-xs mt-1"
              >
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {preferredUnavailable && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Die gewünschte Person ist nicht mehr wählbar.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setMode(null)}
              className="btn-secondary text-[11px] py-1"
              disabled={isMutating}
            >
              Abbrechen
            </button>
            <button
              type="button"
              onClick={accept}
              disabled={isMutating}
              className="btn-primary text-[11px] py-1"
            >
              {isMutating ? 'Bestätige…' : 'Bestätigen'}
            </button>
          </div>
        </div>
      )}

      {mode === 'reject' && (
        <div className="mt-3 p-3 rounded bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 space-y-2">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Begründung (optional, wird dem Mandanten angezeigt)"
            rows={2}
            maxLength={500}
            className="input text-xs"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setMode(null)}
              className="btn-secondary text-[11px] py-1"
              disabled={isMutating}
            >
              Abbrechen
            </button>
            <button
              type="button"
              onClick={reject}
              disabled={isMutating}
              className="btn-primary text-[11px] py-1 bg-red-600 hover:bg-red-700"
            >
              {isMutating ? 'Lehne ab…' : 'Ablehnen'}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
