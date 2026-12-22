'use client';

import { useState } from 'react';
import type { TaxScheduleKind } from '@prisma/client';
import { ADVISED_KINDS, DAUERFRIST_KINDS, SCHEDULE_KINDS, SCHEDULE_LABELS } from '@taxtronik/tax';
import { saveScheduleConfigAction, type ActionResult } from './actions';
import { useActionForm } from '@/components/action-form';
import { FormRevision } from '@/components/form-revision';

export interface ScheduleConfigDto {
  kind: TaxScheduleKind;
  active: boolean;
  hasDauerfrist: boolean;
  advised: boolean;
  autoRequest: boolean;
  reminderDaysBefore: number;
  staffLeadDays: number;
}

/** Rückmeldung nach dem Speichern; eine vorgezogene Frist darf nicht unbemerkt bleiben. */
function gespeichertText({ umplanung }: ActionResult): string {
  if (!umplanung) return 'Konfiguration gespeichert. Termine sind aktualisiert.';
  const { umdatiert, nachgetragen, ueberfaellig } = umplanung;
  const anzahl = (n: number) => `${n} ${n === 1 ? 'Termin' : 'Termine'}`;
  const teile = [
    ...(umdatiert > 0 ? [`${anzahl(umdatiert)} umdatiert`] : []),
    ...(nachgetragen > 0 ? [`${anzahl(nachgetragen)} nachgetragen`] : []),
  ];
  return `Konfiguration gespeichert. ${teile.join(', ')}${
    ueberfaellig > 0 ? `, davon ${ueberfaellig} jetzt überfällig` : ''
  }.`;
}

export function TaxScheduleForm({
  clientId,
  configs,
  revision,
}: {
  clientId: string;
  configs: ScheduleConfigDto[];
  /** Stand der geladenen Angaben (server/actions/form-revision.ts). */
  revision: string;
}) {
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm(saveScheduleConfigAction, { afterSuccess: 'keep' });
  const byKind = new Map(configs.map((c) => [c.kind, c]));

  return (
    <form {...formProps} className="space-y-3" autoComplete="off">
      <FormRevision revision={revision} result={state} ownState />
      <input type="hidden" name="clientId" value={clientId} />
      {/* overflow-x-auto statt -hidden: die 7 Spalten sollen auf schmalen
          Viewports scrollen, nicht abgeschnitten werden. */}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-surface-raised border-b border-default">
              <th className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap">
                Aktiv
              </th>
              <th className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap">
                Termin
              </th>
              <th className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap">
                Dauerfrist
              </th>
              <th
                className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap"
                title="Beratene Jahreserklärung nach § 149 Abs. 3 AO, einschließlich der Übergangsfristen für 2019 bis 2024"
              >
                Beraten (§ 149 (3))
              </th>
              <th
                className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap"
                title="Automatische Unterlagen-Anforderung an den Mandanten (per Portal + E-Mail)"
              >
                Auto-Anforderung
              </th>
              <th
                className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap"
                title="So viele Tage vor der Fälligkeit wird die Anforderung an den Mandanten versendet."
              >
                Versand (Tage)
              </th>
              <th
                className="text-left px-3 py-3 text-xs font-medium text-muted uppercase whitespace-nowrap"
                title="So viele Tage vor dem Versand werden die Zuständigen intern vorgewarnt und können stoppen. 0 = ohne Vorwarnung sofort am Versandtag."
              >
                Vorwarnung (Tage)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {SCHEDULE_KINDS.map((kind) => (
              <ScheduleRow key={kind} kind={kind} cfg={byKind.get(kind)} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted">
        Die Jahresfristen gelten für kalenderjährige Regelfälle. Prüfen Sie Vorabanforderungen,
        individuelle Fristverlängerungen, abweichende land- und forstwirtschaftliche
        Wirtschaftsjahre und die Umsatzsteuer bei Beendigung der Tätigkeit gesondert.
      </p>

      <p className="text-xs text-muted">
        Ablauf der Auto-Anforderung: Die Zuständigen werden zuerst intern vorgewarnt
        (Benachrichtigung) und können den Versand stoppen — etwa wenn der Mandant schon in
        Papierform geliefert hat. Sonst geht die Anforderung automatisch per Portal + E-Mail an alle
        aktiven Ansprechpartner raus.
      </p>

      <p className="text-xs text-muted">
        Eine Änderung von Dauerfrist oder Beraten datiert die offenen Termine um; ist die neue Frist
        schon vorbei, werden sie überfällig. Laufende Vorwarnungen beginnen neu, Stopps bleiben.
        Bereits versandte Anforderungen erhalten die neue Fälligkeit, aber keine neue E-Mail.
      </p>

      {state?.error && (
        <div className="rounded-md bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">
          {state.error}
        </div>
      )}
      {state?.ok && (
        <div className="rounded-md bg-green-50 dark:bg-green-950/40 p-3 text-sm text-green-700 dark:text-green-300">
          {gespeichertText(state)}
        </div>
      )}

      <div className="flex justify-end">
        <button type="submit" className="btn-primary" disabled={isPending}>
          {isPending ? 'Speichert…' : 'Speichern'}
        </button>
      </div>
    </form>
  );
}

function ScheduleRow({ kind, cfg }: { kind: TaxScheduleKind; cfg: ScheduleConfigDto | undefined }) {
  // Zahlenfelder nur bedienbar, wenn die Auto-Anforderung an ist. Gesperrte
  // Felder werden nicht gesendet: Der Server behält dann die gespeicherten Tage,
  // bei einer neuen Terminart gelten 10 und 3.
  const [autoRequest, setAutoRequest] = useState(cfg?.autoRequest ?? true);

  return (
    <tr>
      <td className="px-3 py-3">
        <input
          type="checkbox"
          name={`active.${kind}`}
          defaultChecked={cfg?.active ?? false}
          className="rounded border-strong text-brand-600"
        />
      </td>
      <td className="px-3 py-3 font-medium text-primary whitespace-nowrap">
        {SCHEDULE_LABELS[kind]}
      </td>
      <td className="px-3 py-3">
        {DAUERFRIST_KINDS.has(kind) ? (
          <input
            type="checkbox"
            name={`dauerfrist.${kind}`}
            defaultChecked={cfg?.hasDauerfrist ?? false}
            className="rounded border-strong text-brand-600"
          />
        ) : (
          <span className="text-disabled">—</span>
        )}
      </td>
      <td className="px-3 py-3">
        {ADVISED_KINDS.has(kind) ? (
          <input
            type="checkbox"
            name={`advised.${kind}`}
            defaultChecked={cfg?.advised ?? false}
            className="rounded border-strong text-brand-600"
          />
        ) : (
          <span className="text-disabled">—</span>
        )}
      </td>
      <td className="px-3 py-3">
        <input
          type="checkbox"
          name={`autoRequest.${kind}`}
          checked={autoRequest}
          onChange={(e) => setAutoRequest(e.target.checked)}
          className="rounded border-strong text-brand-600"
        />
      </td>
      <td className="px-3 py-3">
        <input
          type="number"
          name={`reminder.${kind}`}
          defaultValue={cfg?.reminderDaysBefore ?? 10}
          min={1}
          max={90}
          disabled={!autoRequest}
          className="input w-20 text-center disabled:opacity-40"
        />
      </td>
      <td className="px-3 py-3">
        <input
          type="number"
          name={`lead.${kind}`}
          defaultValue={cfg?.staffLeadDays ?? 3}
          min={0}
          max={30}
          disabled={!autoRequest}
          title="0 = ohne Vorwarnung sofort am Versandtag"
          className="input w-20 text-center disabled:opacity-40"
        />
      </td>
    </tr>
  );
}
