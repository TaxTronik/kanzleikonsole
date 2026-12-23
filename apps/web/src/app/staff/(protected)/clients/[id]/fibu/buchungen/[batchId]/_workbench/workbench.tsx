'use client';

// =============================================================================
// Buchungswerkbank eines Stapels (F6, ADR 0016)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-POST-FOUREYES-001,
// FIBU-POST-STEPUP-001, FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `_workbench/workbench.tsx`), zerlegt:
//   batch-header        Status, Fortschritt, Statuswechsel, Vier-Augen-Hinweis
//   work-item-list      Transaktionen mit Filter
//   booking-editor      Erfassung einer Transaktion (geführt/klassisch)
//   posting-components  Kontierungszeilen, Kontoauswahl
//   document-picker     Beleg zuordnen (Titel aus der Konsole)
//   entries-table       Journal des Stapels mit Löschen, Storno, Neubuchung
//   manual-entry-dialog Manuelle Buchung, Neubuchung nach Storno
//   correction-dialogs  Storno, Bestätigung einer Berichtigung
// Die Entwurfslogik (Quellstand `draft.ts`) kommt aus
// `@taxtronik/fibu-contract/anzeige` (`entwurf.ts`, im fibu-Repo getestet).
// Alle Schreibwege laufen über `_aktionen/buchen.ts`; nach jeder Änderung lädt
// die Seite ihre Serverdaten neu; ungespeicherte Eingaben der Maske bleiben
// dabei stehen, und wer sie verlässt, wird gefragt (FP-L1-N06). Nicht übernommen (wie im Quellstand):
// Massenbestätigung von Belegvorschlägen, Beleg-Upload und -Vorschau,
// Fremdwährungs- und PayPal-Hinweise, Stapel löschen.
// =============================================================================

import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  neubuchungNachStorno,
  tagImZeitraum,
  type BuchungSicht,
  type Buchungsmodus,
} from '@taxtronik/fibu-contract/anzeige';
import { confirmDialog } from '@/components/ui/modal';
import type { ActionResult } from '@/server/actions/types';
import {
  buchungLoeschenAction,
  stapelBefuellenAction,
  stapelEinreichenAction,
  stapelFestschreibenAction,
  stapelZurueckgebenAction,
} from '../../../_aktionen/buchen';
import type { FibuRechte } from '../../../_components/fibu-frame';
import { ActionFeedback } from '../../../_components/feedback';
import { useFibuAction } from '../../../_components/use-fibu-action';
import { BatchHeader } from './batch-header';
import { BookingEditor } from './booking-editor';
import { PeriodCorrectionDialog, ReversalDialog } from './correction-dialogs';
import { EntriesTable } from './entries-table';
import { ManualEntryDialog, type ManualPrefill } from './manual-entry-dialog';
import { AccountDatalist } from './posting-components';
import { stapelFehlerText } from './rueckmeldung';
import type { Belegtitel, Buchungskatalog, StapelDetail, Zuordnungen } from './typen';
import { WorkItemList } from './work-item-list';

function postedMessage(result: {
  readonly journalNumbers: number;
  readonly taxFactCount: number;
  readonly selfApproved: boolean;
}): string {
  const self = result.selfApproved ? ' Die Selbstfreigabe der Leitung ist protokolliert.' : '';
  return `Der Stapel ist festgeschrieben: ${result.journalNumbers} Journalnummer(n), ${result.taxFactCount} Steuerfakt(en).${self}`;
}

/**
 * Neubuchung nach Storno: Belegnummer und Text aus dem Storno ohne die
 * Kennzeichen, die fibu beim Storno setzt, dazu das Leistungsdatum des
 * Originals (`neubuchungNachStorno` aus @taxtronik/fibu-contract/anzeige;
 * Quellstand `correctionPrefill`).
 */
export function correctionPrefill(storno: BuchungSicht): ManualPrefill {
  const neu = neubuchungNachStorno(storno);
  return {
    header: {
      reference: neu.reference,
      postingDate: neu.postingDate,
      documentDate: neu.documentDate,
      ...(neu.serviceDate ? { serviceDate: neu.serviceDate } : {}),
      description: neu.description,
      ...(neu.paymentDate ? { euerRule: 'PAYMENT' as const, paymentDate: neu.paymentDate } : {}),
    },
    correctionOf: storno,
  };
}

/** Rückfrage, bevor ungespeicherte Eingaben der Buchungsmaske verloren gehen. */
async function discardAllowed(unsaved: boolean): Promise<boolean> {
  if (!unsaved) return true;
  return confirmDialog(
    'Ihre Eingaben zu dieser Transaktion sind noch nicht gespeichert. Ohne Speichern fortfahren?',
    {
      title: 'Eingaben nicht gespeichert',
      confirmLabel: 'Ohne Speichern fortfahren',
      danger: true,
    },
  );
}

function ModeSwitch({
  mode,
  onChange,
}: {
  mode: Buchungsmodus;
  onChange: (mode: Buchungsmodus) => void;
}) {
  return (
    <div role="group" aria-label="Buchungsmodus" className="flex gap-1">
      {(['GUIDED', 'CLASSIC'] as const).map((candidate) => (
        <button
          key={candidate}
          type="button"
          aria-pressed={mode === candidate}
          className={mode === candidate ? 'btn-primary' : 'btn-secondary'}
          onClick={() => onChange(candidate)}
        >
          {candidate === 'GUIDED' ? 'Geführt' : 'Klassisch'}
        </button>
      ))}
    </div>
  );
}

export function Workbench({
  clientId,
  detail,
  catalog,
  titel,
  zuordnungen,
  rechte,
  statusBadge,
  today,
  buchungenHref,
}: {
  clientId: string;
  detail: StapelDetail;
  catalog: Buchungskatalog;
  titel: Belegtitel;
  zuordnungen: Zuordnungen;
  rechte: FibuRechte;
  /** Statusabzeichen des Stapels, gerendert von der Seite. */
  statusBadge: ReactNode;
  /** Berliner Kalendertag des Servers (`berlinerKalendertag()`). */
  today: string;
  buchungenHref: string;
}) {
  const { batch, workItems, entries } = detail;
  const [selectedId, setSelectedId] = useState<string | null>(
    () => (workItems.find((item) => item.status === 'OPEN') ?? workItems[0])?.id ?? null,
  );
  const [mode, setMode] = useState<Buchungsmodus>('GUIDED');
  const [manual, setManual] = useState<ManualPrefill | null>(null);
  const [reversal, setReversal] = useState<BuchungSicht | null>(null);
  const [correction, setCorrection] = useState(false);
  const { run, busy, feedback } = useFibuAction();
  const unsaved = useRef(false);
  const onUnsavedChange = useCallback((value: boolean) => {
    unsaved.current = value;
  }, []);
  const selected = workItems.find((item) => item.id === selectedId) ?? null;
  const selectedEntry = selected?.entryId
    ? entries.find((entry) => entry.id === selected.entryId)
    : undefined;
  const ref = { batchId: batch.id, body: { expectedVersion: batch.version } };
  // Einreichen und Festschreiben nennen die Buchungen, an denen es liegt (FP-V2-N01).
  const failure = (result: ActionResult) => stapelFehlerText(result, entries);

  async function select(id: string) {
    if (id === selectedId || !(await discardAllowed(unsaved.current))) return;
    setSelectedId(id);
  }

  async function submit() {
    if (!(await discardAllowed(unsaved.current))) return;
    await run(() => stapelEinreichenAction(clientId, ref), {
      success: 'Der Stapel ist jetzt in Prüfung.',
      failure,
    });
  }

  async function post() {
    if (!(await discardAllowed(unsaved.current))) return;
    const confirmed = await confirmDialog(
      'Den Stapel endgültig festschreiben? Danach sind die Buchungen unveränderlich; Korrekturen nur noch über Storno. Es folgt eine erneute Anmeldung.',
      { title: 'Festschreiben', confirmLabel: 'Festschreiben' },
    );
    if (!confirmed) return;
    await run(() => stapelFestschreibenAction(clientId, ref), {
      stepUp: 'FIBU_BATCH_POST',
      success: (result) => (result.ok ? postedMessage(result) : ''),
      failure,
    });
  }

  async function removeEntry(entry: BuchungSicht) {
    const confirmed = await confirmDialog(`Buchung ${entry.reference} aus dem Stapel löschen?`, {
      title: 'Buchung löschen',
      confirmLabel: 'Löschen',
      danger: true,
    });
    if (!confirmed) return;
    await run(() => buchungLoeschenAction(clientId, { ...ref, entryId: entry.id }), {
      success: `Buchung ${entry.reference} gelöscht.`,
    });
  }

  return (
    <div className="space-y-4">
      <AccountDatalist catalog={catalog} />
      <BatchHeader
        detail={detail}
        rechte={rechte}
        statusBadge={statusBadge}
        busy={busy}
        handlers={{
          onSubmit: () => void submit(),
          onReturn: () =>
            void run(() => stapelZurueckgebenAction(clientId, ref), {
              success: 'Der Stapel ist wieder im Entwurf.',
            }),
          onPost: () => void post(),
          onPopulate: () =>
            void run(() => stapelBefuellenAction(clientId, ref), {
              success: (result) =>
                `${result.ok ? String(result.assignedWorkItems) : '0'} weitere Transaktionen übernommen.`,
            }),
          onManual: () => setManual({ header: {} }),
          onCorrection: () => setCorrection(true),
        }}
      />
      <ActionFeedback feedback={feedback} />
      {workItems.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <WorkItemList
            items={workItems}
            selectedId={selectedId}
            onSelect={(id) => void select(id)}
          />
          <div className="space-y-3">
            <ModeSwitch mode={mode} onChange={setMode} />
            {selected ? (
              <BookingEditor
                key={selected.id}
                clientId={clientId}
                detail={detail}
                titel={titel}
                item={selected}
                entry={selectedEntry}
                catalog={catalog}
                zuordnungen={zuordnungen}
                mode={mode}
                rechte={rechte}
                onReverse={setReversal}
                onUnsavedChange={onUnsavedChange}
              />
            ) : (
              <p className="card p-6 text-sm text-muted">Transaktion links auswählen.</p>
            )}
          </div>
        </div>
      ) : null}
      <EntriesTable
        entries={entries}
        posted={batch.status === 'POSTED'}
        actions={{
          canEdit: rechte.book,
          canReverse: rechte.book,
          onDelete: (entry) => void removeEntry(entry),
          onReverse: setReversal,
          onCorrect: (entry) => setManual(correctionPrefill(entry)),
        }}
      />
      {manual ? (
        <ManualEntryDialog
          clientId={clientId}
          businessUnitId={batch.businessUnitId}
          batchId={batch.id}
          period={{ from: batch.periodFrom, to: batch.periodTo }}
          defaultDate={tagImZeitraum(today, batch.periodFrom, batch.periodTo)}
          catalog={catalog}
          zuordnungen={zuordnungen}
          prefill={manual}
          onClose={() => setManual(null)}
        />
      ) : null}
      {reversal ? (
        <ReversalDialog
          clientId={clientId}
          batchId={batch.id}
          entry={reversal}
          buchungenHref={buchungenHref}
          onClose={() => setReversal(null)}
        />
      ) : null}
      {correction ? (
        <PeriodCorrectionDialog
          clientId={clientId}
          batchId={batch.id}
          batchVersion={batch.version}
          candidates={detail.periodCorrectionCandidates}
          onClose={() => setCorrection(false)}
        />
      ) : null}
    </div>
  );
}
