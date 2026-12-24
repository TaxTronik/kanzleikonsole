'use client';

// =============================================================================
// Storno und Bestätigung einer Berichtigung (buchungStornierenAction,
// berichtigungBestaetigenAction, F6)
// Fachkatalog: FIBU-POST-IMMUTABLE-001, FIBU-PERIOD-LOCK-001,
// FIBU-POST-STEPUP-001, FIBU-UNIT-001 (ungeprüfte Entwürfe)
//
// Quellstand (feat/fibu-modul @ 76ca3380): `booking-correction-dialogs.tsx`.
// Storno: Begründung (mindestens zehn Zeichen) und optional ein Buchungsdatum;
// ohne Datum bucht fibu am Berliner Kalendertag, nicht am UTC-Tag. Die
// Gegenbuchung entsteht in einem eigenen, prüfpflichtigen Korrekturstapel.
// Berichtigung: Die Leitung bestätigt die betroffenen Zeiträume mit Begründung
// (mindestens 20 Zeichen); danach kann der Stapel festgeschrieben werden.
// Beide verlangen die erneute Anmeldung (FIBU_REVERSAL,
// FIBU_PERIOD_CORRECTION); Grenzen und Rechte prüft fibu.
// =============================================================================

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { kalendertag, type BuchungSicht } from '@taxtronik/fibu-contract/anzeige';
import { Modal } from '@/components/ui/modal';
import { berichtigungBestaetigenAction, buchungStornierenAction } from '../../../_aktionen/buchen';
import { ActionFeedback } from '../../../_components/feedback';
import { useFibuAction } from '../../../_components/use-fibu-action';
import { berichtigungszeitraum } from './rueckmeldung';

/** Begründung; die Mindestlänge steht am Feld, der Browser prüft sie beim Absenden. */
function ReasonField({
  id,
  minLength,
  maxLength,
  value,
  onChange,
}: {
  id: string;
  minLength: number;
  maxLength: number;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        Begründung
      </label>
      <textarea
        id={id}
        className="input mt-1"
        required
        minLength={minLength}
        maxLength={maxLength}
        rows={3}
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
        Mindestens {minLength} Zeichen.
      </p>
    </div>
  );
}

export function ReversalDialog({
  clientId,
  batchId,
  entry,
  buchungenHref,
  onClose,
}: {
  clientId: string;
  batchId: string;
  entry: BuchungSicht;
  buchungenHref: string;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [postingDate, setPostingDate] = useState('');
  const [correctionBatchId, setCorrectionBatchId] = useState<string | null>(null);
  const { run, busy, feedback } = useFibuAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        buchungStornierenAction(clientId, {
          batchId,
          entryId: entry.id,
          body: { reason: reason.trim(), ...(postingDate ? { postingDate } : {}) },
        }),
      {
        stepUp: 'FIBU_REVERSAL',
        success: 'Storno erstellt. Die Gegenbuchung liegt in einem eigenen Korrekturstapel.',
        onSuccess: (result) => {
          if (result.ok) setCorrectionBatchId(result.batchId);
        },
      },
    );
  }

  return (
    <Modal title="Buchung stornieren" onClose={onClose} maxWidth="max-w-lg" closeDisabled={busy}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">Buchung stornieren</h2>
        <p className="text-sm text-secondary">
          {entry.reference} vom {kalendertag(entry.postingDate)}: {entry.description}
        </p>
        {correctionBatchId ? (
          <p className="text-sm text-secondary">
            <Link
              className="underline"
              href={`${buchungenHref}/${encodeURIComponent(correctionBatchId)}`}
            >
              Korrekturstapel öffnen
            </Link>{' '}
            und dort die richtige Neubuchung erfassen.
          </p>
        ) : (
          <>
            <ReasonField
              id="fibu-reversal-reason"
              minLength={10}
              maxLength={500}
              value={reason}
              onChange={setReason}
            />
            <label className="label" htmlFor="fibu-reversal-date">
              Buchungsdatum des Stornos (optional)
              <input
                id="fibu-reversal-date"
                type="date"
                className="input mt-1"
                value={postingDate}
                onChange={(event) => setPostingDate(event.target.value)}
              />
              <span className="mt-1 block text-xs text-muted">
                Leer: heutiger Tag (Berliner Zeit). Das Wirtschaftsjahr des Tages muss angelegt und
                offen sein.
              </span>
            </label>
          </>
        )}
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            {correctionBatchId ? 'Schließen' : 'Abbrechen'}
          </button>
          {correctionBatchId ? null : (
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Storniert…' : 'Stornieren (erneute Anmeldung)'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

export function PeriodCorrectionDialog({
  clientId,
  batchId,
  batchVersion,
  candidates,
  onConfirmed,
  onClose,
}: {
  clientId: string;
  batchId: string;
  batchVersion: number;
  candidates: readonly string[];
  /** Bestätigt; fibu nimmt nur eine Bestätigung an, die alle Zeiträume nennt. */
  onConfirmed: (keys: readonly string[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<readonly string[]>(candidates);
  const [reason, setReason] = useState('');
  const { run, busy, feedback } = useFibuAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      () =>
        berichtigungBestaetigenAction(clientId, {
          batchId,
          body: { batchVersion, conflictKeys: [...selected], reason: reason.trim() },
        }),
      {
        stepUp: 'FIBU_PERIOD_CORRECTION',
        success:
          selected.length === candidates.length
            ? 'Berichtigung bestätigt. Der Stapel kann jetzt festgeschrieben werden.'
            : 'Berichtigung für die gewählten Zeiträume bestätigt. Zum Festschreiben muss eine Bestätigung alle betroffenen Zeiträume nennen.',
        onSuccess: () => {
          onConfirmed(selected);
          onClose();
        },
      },
    );
  }

  return (
    <Modal
      title="Berichtigung bestätigen"
      onClose={onClose}
      maxWidth="max-w-lg"
      closeDisabled={busy}
    >
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">Berichtigung bestätigen</h2>
        <p className="text-sm text-secondary">
          Die Buchungen betreffen Zeiträume, deren Erklärung bereits geprüft oder abgegeben ist. Die
          Bestätigung wird protokolliert; die Berichtigung der Erklärung bleibt eigene Aufgabe.
        </p>
        <fieldset className="space-y-1">
          <legend className="text-sm font-semibold text-primary">Betroffene Zeiträume</legend>
          {candidates.map((candidate) => (
            <label key={candidate} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selected.includes(candidate)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, candidate]
                      : selected.filter((entry) => entry !== candidate),
                  )
                }
              />
              <span>{berichtigungszeitraum(candidate)}</span>
            </label>
          ))}
        </fieldset>
        <ReasonField
          id="fibu-correction-reason"
          minLength={20}
          maxLength={2000}
          value={reason}
          onChange={setReason}
        />
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn-primary" disabled={busy || selected.length === 0}>
            {busy ? 'Bestätigt…' : 'Bestätigen (erneute Anmeldung)'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
