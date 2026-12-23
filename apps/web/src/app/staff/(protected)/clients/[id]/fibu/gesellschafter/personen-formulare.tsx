'use client';

// =============================================================================
// Gesellschafter bzw. Inhaber erfassen, berichtigen und austragen (C1, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001, FIBU-DIENST-001 (Konsole); im Dienst FIBU-EUER-001
// (ungeprüfte Entwürfe)
//
// Berichtigen geht nur, solange keine Buchung die Person nennt; der Austritt ist
// einmalig und nicht umkehrbar. Beides prüft fibu, die Seite bietet nur an, was
// noch möglich ist. Den Beginn gibt die Kanzlei an: Eine Vorgabe wäre geraten, und
// Buchungen vor diesem Tag lehnt fibu ab.
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { kalendertag } from '@taxtronik/fibu-contract/anzeige';
import { confirmDialog, Modal } from '@/components/ui/modal';
import type { ActionResult } from '@/server/actions/types';
import {
  gesellschafterAendernAction,
  gesellschafterAnlegenAction,
  gesellschafterAustragenAction,
} from '../_aktionen/gesellschafter';
import { ActionFeedback } from '../_components/feedback';
import { Feld, feldfehlerVon, useFeldfehler, type FieldErrors } from '../_components/feld';
import { useFibuAction } from '../_components/use-fibu-action';
import {
  austrittFehlerText,
  KUERZEL_VERGEBEN,
  kuerzelVergeben,
  personFehlerText,
} from './personen';

/** Eine Person der Liste, wie fibu sie nennt. */
export interface Person {
  readonly id: string;
  readonly code: string;
  readonly displayName: string;
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly inUse: boolean;
}

type Angaben = Pick<Person, 'code' | 'displayName' | 'validFrom'>;

function angabenAus(form: FormData): Angaben {
  const wert = (name: string) => String(form.get(name) ?? '').trim();
  return {
    code: wert('code'),
    displayName: wert('displayName'),
    validFrom: wert('validFrom'),
  };
}

/** Fehler am Feld; ein vergebenes Kürzel meldet fibu als Konflikt ohne Feld. */
const personFeldfehler = (result: ActionResult): FieldErrors =>
  kuerzelVergeben(result) ? { code: [KUERZEL_VERGEBEN] } : feldfehlerVon(result);

function PersonFelder({
  prefix,
  vorgabe,
  fehler,
}: {
  prefix: string;
  vorgabe: Partial<Angaben>;
  fehler: FieldErrors;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_12rem]">
      <Feld prefix={prefix} name="code" label="Kürzel" fehler={fehler}>
        {(bezug) => (
          <input
            {...bezug}
            className="input mt-1 font-mono"
            required
            maxLength={40}
            defaultValue={vorgabe.code}
          />
        )}
      </Feld>
      <Feld prefix={prefix} name="displayName" label="Name" fehler={fehler}>
        {(bezug) => (
          <input
            {...bezug}
            className="input mt-1"
            required
            minLength={2}
            maxLength={200}
            autoComplete="off"
            defaultValue={vorgabe.displayName}
          />
        )}
      </Feld>
      <Feld
        prefix={prefix}
        name="validFrom"
        label="Beteiligt ab"
        hinweis="Erster Tag als Gesellschafter oder Inhaber. Buchungen davor sind nicht möglich."
        fehler={fehler}
      >
        {(bezug) => (
          <input
            {...bezug}
            type="date"
            className="input mt-1"
            required
            defaultValue={vorgabe.validFrom}
          />
        )}
      </Feld>
    </div>
  );
}

/** Neue Person; `kuerzel` ist die Vorgabe des nächsten freien Kürzels. */
export function PersonAnlegenForm({ clientId, kuerzel }: { clientId: string; kuerzel: string }) {
  const prefix = useId();
  const { run, busy, feedback } = useFibuAction({ slot: 'fibu-person-neu' });
  const { fehler, setzen, leeren } = useFeldfehler();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    leeren();
    const angaben = angabenAus(new FormData(event.currentTarget));
    await run(() => gesellschafterAnlegenAction(clientId, angaben), {
      success: `${angaben.displayName} ist erfasst und steht bei Buchungen auf Privatkonten zur Auswahl.`,
      failure: personFehlerText,
      onFailure: (result) => setzen(personFeldfehler(result)),
    });
  }

  return (
    <form className="card space-y-3 p-4" onSubmit={(event) => void submit(event)}>
      <h2 className="text-base font-semibold text-primary">Person erfassen</h2>
      <PersonFelder prefix={prefix} vorgabe={{ code: kuerzel }} fehler={fehler} />
      <ActionFeedback feedback={feedback} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? 'Speichert…' : 'Person erfassen'}
      </button>
    </form>
  );
}

function BerichtigenDialog({
  clientId,
  person,
  onClose,
}: {
  clientId: string;
  person: Person;
  onClose: () => void;
}) {
  const prefix = useId();
  const { run, busy, feedback } = useFibuAction();
  const { fehler, setzen, leeren } = useFeldfehler();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    leeren();
    const body = angabenAus(new FormData(event.currentTarget));
    await run(() => gesellschafterAendernAction(clientId, { gesellschafterId: person.id, body }), {
      success: `Die Angaben zu ${body.displayName} sind berichtigt.`,
      failure: personFehlerText,
      onFailure: (result) => setzen(personFeldfehler(result)),
      onSuccess: onClose,
    });
  }

  return (
    <Modal title="Angaben berichtigen" onClose={onClose} maxWidth="max-w-2xl" closeDisabled={busy}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">Angaben berichtigen</h2>
        <p className="text-sm text-secondary">
          Das geht nur, solange keine Buchung die Person nennt. Danach stehen Kürzel, Name und
          Beginn fest.
        </p>
        <PersonFelder prefix={prefix} vorgabe={person} fehler={fehler} />
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? 'Speichert…' : 'Speichern'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AustrittDialog({
  clientId,
  person,
  onClose,
}: {
  clientId: string;
  person: Person;
  onClose: () => void;
}) {
  const prefix = useId();
  const { run, busy, feedback } = useFibuAction();
  const { fehler, setzen, leeren } = useFeldfehler();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validTo = String(new FormData(event.currentTarget).get('validTo') ?? '');
    const confirmed = await confirmDialog(
      `Austritt von ${person.displayName} zum ${kalendertag(validTo)} eintragen? Das lässt sich nicht zurücknehmen.`,
      { title: 'Austritt eintragen', confirmLabel: 'Austritt eintragen', danger: true },
    );
    if (!confirmed) return;
    leeren();
    await run(
      () =>
        gesellschafterAustragenAction(clientId, {
          gesellschafterId: person.id,
          body: { validTo },
        }),
      {
        success: `Der Austritt von ${person.displayName} zum ${kalendertag(validTo)} ist eingetragen.`,
        failure: austrittFehlerText,
        onFailure: (result) => setzen(feldfehlerVon(result)),
        onSuccess: onClose,
      },
    );
  }

  return (
    <Modal title="Austritt eintragen" onClose={onClose} maxWidth="max-w-lg" closeDisabled={busy}>
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-primary">Austritt eintragen</h2>
        <p className="text-sm text-secondary">
          {person.code} {person.displayName}, beteiligt ab {kalendertag(person.validFrom)}
        </p>
        <p className="alert-warning" role="note">
          Der Austritt lässt sich nur einmal eintragen und nicht zurücknehmen. Danach sind für diese
          Person nur noch Buchungen bis zu diesem Tag möglich.
        </p>
        <Feld
          prefix={prefix}
          name="validTo"
          label="Letzter Tag der Beteiligung"
          hinweis="Nicht vor der letzten Buchung, die die Person nennt."
          fehler={fehler}
        >
          {(bezug) => (
            <input {...bezug} type="date" className="input mt-1" required min={person.validFrom} />
          )}
        </Feld>
        <ActionFeedback feedback={feedback} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn-danger-outline" disabled={busy}>
            {busy ? 'Speichert…' : 'Austritt eintragen'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Was mit einer Person noch möglich ist: Berichtigen vor der ersten Buchung, einmal der Austritt. */
export function PersonAktionen({ clientId, person }: { clientId: string; person: Person }) {
  const [offen, setOffen] = useState<'berichtigen' | 'austritt' | null>(null);
  if (person.validTo !== null) return null;
  const schliessen = () => setOffen(null);
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {person.inUse ? null : (
        <button
          type="button"
          className="btn-secondary"
          aria-label={`Angaben zu ${person.displayName} berichtigen`}
          onClick={() => setOffen('berichtigen')}
        >
          Berichtigen
        </button>
      )}
      <button
        type="button"
        className="btn-secondary"
        aria-label={`Austritt von ${person.displayName} eintragen`}
        onClick={() => setOffen('austritt')}
      >
        Austritt
      </button>
      {offen === 'berichtigen' ? (
        <BerichtigenDialog clientId={clientId} person={person} onClose={schliessen} />
      ) : null}
      {offen === 'austritt' ? (
        <AustrittDialog clientId={clientId} person={person} onClose={schliessen} />
      ) : null}
    </div>
  );
}
