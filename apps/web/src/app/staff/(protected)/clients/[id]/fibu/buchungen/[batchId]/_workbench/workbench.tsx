'use client';

// =============================================================================
// Buchungswerkbank eines Stapels (F6, ADR 0016)
// Fachkatalog: FIBU-POST-BALANCE-001, FIBU-POST-FOUREYES-001,
// FIBU-POST-STEPUP-001, FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001
// (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `_workbench/workbench.tsx`), zerlegt:
//   batch-header        Status, Fortschritt, Statuswechsel, Vier-Augen-Hinweis
//   free-in-period      Transaktionen ohne Stapel, Nachtragsstapel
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
// dabei stehen, und wer sie verlässt, wird gefragt (FP-L1-N06). Scheitert das
// Festschreiben an einer nötigen Berichtigung, öffnet sich deren Bestätigung mit den
// Zeiträumen der Ablehnung (FP-A2-04). Nicht übernommen (wie im Quellstand):
// Massenbestätigung von Belegvorschlägen, Beleg-Upload und -Vorschau,
// Fremdwährungs- und PayPal-Hinweise.
// =============================================================================

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  tagImZeitraum,
  type BuchungSicht,
  type Buchungsmodus,
} from '@taxtronik/fibu-contract/anzeige';
import { confirmDialog } from '@/components/ui/modal';
import type { ActionResult } from '@/server/actions/types';
import {
  buchungLoeschenAction,
  stapelAnlegenAction,
  stapelBefuellenAction,
  stapelEinreichenAction,
  stapelFestschreibenAction,
  stapelLoeschenAction,
  stapelZurueckgebenAction,
} from '../../../_aktionen/buchen';
import type { FibuRechte } from '../../../_components/fibu-frame';
import { ActionFeedback } from '../../../_components/feedback';
import { transaktionen } from '../../../_components/free-transactions';
import { ohneSpeichernFortfahren } from '../../../_components/ungespeichert';
import { useFibuAction } from '../../../_components/use-fibu-action';
import { anlageFehlerText, befuellungsMeldung, nichtAllesUebernommen } from '../../befuellung';
import { BatchHeader } from './batch-header';
import { BookingEditor } from './booking-editor';
import { PeriodCorrectionDialog, ReversalDialog } from './correction-dialogs';
import { correctionPrefill, type ManualPrefill } from './correction-prefill';
import { EntriesTable } from './entries-table';
import { FreeInPeriod } from './free-in-period';
import { ManualEntryDialog } from './manual-entry-dialog';
import { AccountDatalist } from './posting-components';
import {
  festgeschriebenMeldung,
  festschreibFehlerText,
  loeschFehlerText,
  stapelFehlerText,
  stapelLoeschFehlerText,
  stornosOhneNeubuchung,
} from './rueckmeldung';
import type { Belegtitel, Buchungskatalog, StapelDetail, Zuordnungen } from './typen';
import { WorkItemList } from './work-item-list';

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
  /** Zeiträume, deren Berichtigung gerade bestätigt wird. */
  const [correction, setCorrection] = useState<readonly string[] | null>(null);
  /** Eigene Bestätigung; der Stapel nennt sie nicht, fibu nimmt sie nur für diese Version an. */
  const [confirmed, setConfirmed] = useState<{ version: number; keys: readonly string[] }>();
  const router = useRouter();
  const { run, busy, feedback } = useFibuAction();
  const unsaved = useRef(false);
  const onUnsavedChange = useCallback((value: boolean) => {
    unsaved.current = value;
  }, []);
  // Eine zurückgestellte Transaktion ist nach dem Neuladen weg: weiter mit der nächsten.
  const selected =
    workItems.find((item) => item.id === selectedId) ??
    workItems.find((item) => item.status === 'OPEN') ??
    workItems[0] ??
    null;
  // Die Ersatzwahl gilt wie eine eigene: Sonst spränge die Maske weiter, sobald diese
  // Transaktion gebucht ist, und verwürfe Eingaben ohne Rückfrage.
  if (selected !== null && selected.id !== selectedId) setSelectedId(selected.id);
  const selectedEntry = selected?.entryId
    ? entries.find((entry) => entry.id === selected.entryId)
    : undefined;
  // Eigene Antworten nennen die neue Stapelversion schon vor dem Neuladen. Mit der alten
  // scheiterte der nächste Schritt in dieser Zeit als fremde Änderung.
  const [answered, setAnswered] = useState(batch.version);
  const version = Math.max(batch.version, answered);
  const onVersion = (next: number) => setAnswered((current) => Math.max(current, next));
  const adopt = (result: { readonly ok: boolean; readonly version?: number }) => {
    if (result.version !== undefined) onVersion(result.version);
  };
  const correctionConfirmed =
    confirmed?.version === version &&
    detail.periodCorrectionCandidates.every((key) => confirmed.keys.includes(key));
  const ref = { batchId: batch.id, body: { expectedVersion: version } };

  /** Vor jedem Schritt, der die Maske wechselt oder den Stapel abschließt. */
  const discardAllowed = async () => !unsaved.current || (await ohneSpeichernFortfahren());

  async function select(id: string) {
    if (id === selected?.id || !(await discardAllowed())) return;
    setSelectedId(id);
  }

  async function submit() {
    if (!(await discardAllowed())) return;
    await run(() => stapelEinreichenAction(clientId, ref), {
      success: 'Der Stapel ist jetzt in Prüfung.',
      // Einreichen und Festschreiben nennen die Buchungen, an denen es liegt (FP-V2-N01).
      failure: (result: ActionResult) => stapelFehlerText(result, entries),
      onSuccess: adopt,
    });
  }

  async function post() {
    if (!(await discardAllowed())) return;
    const uncorrected = stornosOhneNeubuchung(entries);
    const confirmed = await confirmDialog(
      [
        'Den Stapel endgültig festschreiben? Danach sind die Buchungen unveränderlich; Korrekturen nur noch über Storno.',
        ...(uncorrected.length > 0
          ? [`Zum Storno ${uncorrected.join(', ')} steht hier keine Neubuchung.`]
          : []),
        'Es folgt eine erneute Anmeldung.',
      ].join(' '),
      { title: 'Festschreiben', confirmLabel: 'Festschreiben' },
    );
    if (!confirmed) return;
    await run(() => stapelFestschreibenAction(clientId, ref), {
      stepUp: 'FIBU_BATCH_POST',
      success: (result) => (result.ok ? festgeschriebenMeldung(clientId, result) : ''),
      failure: (result: ActionResult) => festschreibFehlerText(result, entries),
      onSuccess: adopt,
      onFailure: ({ conflictKeys = [] }) => {
        if (conflictKeys.length > 0 && rechte.lead) setCorrection(conflictKeys);
      },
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
      failure: (result: ActionResult) => loeschFehlerText(result, entry, entries),
      onSuccess: adopt,
    });
  }

  async function removeBatch() {
    const transit = entries.length > 0;
    const confirmed = await confirmDialog(
      [
        `Den Entwurf „${batch.label}“ löschen?`,
        ...(workItems.length > 0
          ? [
              'Seine Transaktionen sind danach wieder frei und lassen sich in einen neuen Stapel übernehmen.',
            ]
          : []),
        ...(transit
          ? [
              'Die Systembuchungen seiner Geldtransits fallen mit weg, auch das Gegenstück in anderen Entwürfen.',
            ]
          : []),
      ].join(' '),
      { title: 'Stapel löschen', confirmLabel: 'Stapel löschen', danger: true },
    );
    if (!confirmed) return;
    await run(() => stapelLoeschenAction(clientId, ref), {
      success: 'Stapel gelöscht.',
      failure: stapelLoeschFehlerText,
      onSuccess: () => router.replace(`${buchungenHref}?geloescht=1`),
      // Die Seite des gelöschten Stapels gibt es nicht mehr.
      refresh: false,
    });
  }

  async function populate(includeUnassigned = false) {
    const body = { ...ref.body, ...(includeUnassigned ? { includeUnassigned } : {}) };
    await run(() => stapelBefuellenAction(clientId, { batchId: batch.id, body }), {
      onSuccess: adopt,
      success: (result) => {
        if (!result.ok) return '';
        const { assignedWorkItems: count } = result;
        return befuellungsMeldung(
          count === 1
            ? '1 weitere Transaktion übernommen.'
            : `${count === 0 ? 'Keine weiteren' : `${String(count)} weitere`} Transaktionen übernommen.`,
          result,
        );
      },
    });
  }

  async function populateUnassigned() {
    const count = detail.freeTransactions?.withoutBusinessUnit ?? 0;
    const confirmed = await confirmDialog(
      `${transaktionen(count)} ${count === 1 ? 'nennt' : 'nennen'} keinen Betrieb. ${count === 1 ? 'Sie gehört' : 'Sie gehören'} danach zu „${batch.businessUnitName}“. Übernehmen?`,
      { title: 'Transaktionen ohne Betrieb', confirmLabel: 'Übernehmen' },
    );
    if (confirmed) await populate(true);
  }

  /** Nachtragsstapel desselben Betriebs und Zeitraums (FP-S2-N02). */
  async function supplement() {
    const target = (batchId: string) => `${buchungenHref}/${encodeURIComponent(batchId)}`;
    await run(
      () =>
        stapelAnlegenAction(clientId, {
          businessUnitId: batch.businessUnitId,
          fiscalYear: batch.fiscalYear,
          label: (batch.label.startsWith('Nachtrag')
            ? batch.label
            : `Nachtrag: ${batch.label}`
          ).slice(0, 160),
          periodFrom: batch.periodFrom,
          periodTo: batch.periodTo,
          autoPopulate: true,
        }),
      {
        success: (result) =>
          result.ok
            ? {
                ...befuellungsMeldung(
                  `Nachtragsstapel angelegt; ${transaktionen(result.assignedWorkItems)} übernommen.`,
                  result,
                ),
                links: [{ label: 'Nachtragsstapel öffnen', href: target(result.batchId) }],
              }
            : '',
        failure: anlageFehlerText,
        refresh: false,
        onSuccess: (result) => {
          if (!result.ok) return;
          if (nichtAllesUebernommen(result)) router.refresh();
          else router.push(target(result.batchId));
        },
      },
    );
  }

  return (
    <div className="space-y-4">
      <AccountDatalist catalog={catalog} />
      <BatchHeader
        detail={detail}
        rechte={rechte}
        statusBadge={statusBadge}
        correctionConfirmed={correctionConfirmed}
        busy={busy}
        handlers={{
          onSubmit: () => void submit(),
          onReturn: () =>
            void run(() => stapelZurueckgebenAction(clientId, ref), {
              success: 'Der Stapel ist wieder im Entwurf.',
              onSuccess: adopt,
            }),
          onPost: () => void post(),
          onPopulate: () => void populate(),
          onManual: () => setManual({ header: {} }),
          onCorrection: () => setCorrection(detail.periodCorrectionCandidates),
          onDelete: () => void removeBatch(),
        }}
      />
      <ActionFeedback feedback={feedback} />
      <FreeInPeriod
        clientId={clientId}
        detail={detail}
        canBook={rechte.book}
        busy={busy}
        handlers={{
          onSupplement: () => void supplement(),
          onUnassigned: () => void populateUnassigned(),
        }}
      />
      {workItems.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <WorkItemList
            items={workItems}
            selectedId={selected?.id ?? null}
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
                buchungenHref={buchungenHref}
                version={version}
                onReverse={setReversal}
                onVersion={onVersion}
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
        taxRules={catalog.taxRules}
        actions={{
          canEdit: rechte.book,
          canReverse: rechte.book,
          onDelete: (entry) => void removeEntry(entry),
          onReverse: setReversal,
          onCorrect: (entry) => setManual(correctionPrefill(entry, catalog)),
        }}
      />
      {manual ? (
        <ManualEntryDialog
          clientId={clientId}
          detail={detail}
          titel={titel}
          defaultDate={tagImZeitraum(today, batch.periodFrom, batch.periodTo)}
          catalog={catalog}
          zuordnungen={zuordnungen}
          prefill={manual}
          onRecorded={(recorded) => {
            // Ohne erwartete Version gebucht: Ein größerer Sprung enthielte fremde Änderungen.
            if (recorded.batchId === batch.id && recorded.version === version + 1) {
              onVersion(recorded.version);
            }
          }}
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
          batchVersion={version}
          candidates={correction}
          onConfirmed={(keys) => setConfirmed({ version, keys })}
          onClose={() => setCorrection(null)}
        />
      ) : null}
    </div>
  );
}
