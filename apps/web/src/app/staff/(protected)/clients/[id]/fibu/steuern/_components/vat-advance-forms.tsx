'use client';

// =============================================================================
// Voranmeldung: Entwurf anfordern, als geprüft vermerken, lokal gegen ELSTER
// prüfen, Berichtigung anstoßen, Rückmeldung an fibu nachholen (F6)
// Fachkatalog: FIBU-USTVA-001, FIBU-ELSTER-USTVA-001, FIBU-POST-STEPUP-001,
// ELSTER-PRIVACY-NOTICE-001 (ungeprüfte Entwürfe)
//
// Schreibwege nur über die Server-Actions (`../../_aktionen/abgaben.ts`,
// `../../_aktionen/auswertungen.ts`, `@/server/elster/privacy-actions`);
// Rückmeldungen über `useFibuAction` und den Rückmeldungsspeicher des
// Rahmens, damit sie das Neuladen überstehen.
//
// Übermittlung an das Finanzamt: Der Knopf ist sichtbar, aber gesperrt. Eine
// Echtübermittlung sehen weder Vertrag noch Protokoll (CHECK in fibu und in
// der Konsole), ELSTER-Client oder eric-bridge vor (FIBU-ELSTER-USTVA-001);
// die Oberfläche bietet keinen Weg daran vorbei. Den Testversand mit
// Testmerker bietet sie wie der Quellstand nicht an (Portalzertifikat und PIN
// fehlen, offener Punkt); die Aktion kennt ihn.
// Quellstand: feat/fibu-modul @ 76ca3380 (`vat-advance-forms.tsx`).
// =============================================================================

import { useId, useState, type FormEvent } from 'react';
import { zeitpunktBerlin } from '@taxtronik/fibu-contract/anzeige';
import {
  ElsterPrivacyDialog,
  type ElsterPrivacyNoticeView,
} from '@/components/elster-privacy-dialog';
import { acknowledgeElsterPrivacyNoticeAction } from '@/server/elster/privacy-actions';
import {
  elsterRueckmeldungNachholenAction,
  elsterUebermittelnAction,
  pruefvermerkSetzenAction,
} from '../../_aktionen/abgaben';
import { abgabeAnfordernAction } from '../../_aktionen/auswertungen';
import { ActionFeedback } from '../../_components/feedback';
import { useFibuAction } from '../../_components/use-fibu-action';
import {
  elsterMeldung,
  RUECKMELDUNG_TEXT,
  vatReturnBlockers,
  type ElsterState,
  type VatReturnPanelPermissions,
  type VatReturnPanelSnapshot,
} from './vat-return-state';
import { abgabeBezeichnung, type ZeitraumOption } from './vorgaben';

export type { ElsterState } from './vat-return-state';

// ---------------------------------------------------------- Entwurf anfordern

export function VatAdvanceRequestForm({
  clientId,
  options,
  defaultValue,
}: {
  clientId: string;
  /** Zeiträume des Umsatzsteuerjahres und ggf. die Sondervorauszahlung (`vorgaben.ts`). */
  options: readonly ZeitraumOption[];
  /** Vorauswahl aus den Zeilen von `voranmeldungenLesen` (`vorgabeZeitraum`). */
  defaultValue: string;
}) {
  const id = useId();
  const { run, busy, feedback } = useFibuAction();
  const [selected, setSelected] = useState(
    options.some((option) => option.value === defaultValue)
      ? defaultValue
      : (options[0]?.value ?? ''),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const option = options.find((entry) => entry.value === selected);
    if (!option) return;
    await run(
      () =>
        abgabeAnfordernAction(clientId, { returnType: option.returnType, period: option.period }),
      { success: `Entwurf ${option.label} beauftragt; er erscheint nach dem Lauf in der Liste.` },
    );
  }

  if (options.length === 0) return null;
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event)}>
      <label className="label" htmlFor={`${id}-period`}>
        Zeitraum
        <select
          id={`${id}-period`}
          className="input mt-1"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn-primary" disabled={busy || selected === ''}>
        Entwurf berechnen
      </button>
      <div className="w-full">
        <ActionFeedback feedback={feedback} />
      </div>
    </form>
  );
}

// ------------------------------------------- Kenntnisnahme des Hinweises

function useElsterAcknowledgement(notice: ElsterPrivacyNoticeView | null) {
  const { run, busy, feedback } = useFibuAction();
  const [open, setOpen] = useState(false);
  async function acknowledge() {
    if (notice === null) return;
    await run(() => acknowledgeElsterPrivacyNoticeAction({ noticeSha256: notice.sha256 }), {
      success: 'Kenntnisnahme des Datenschutzhinweises gespeichert.',
      onSuccess: () => setOpen(false),
    });
  }
  return { open, setOpen, acknowledge, busy, feedback };
}

function PrivacyDialog({
  notice,
  ack,
}: {
  notice: ElsterPrivacyNoticeView | null;
  ack: ReturnType<typeof useElsterAcknowledgement>;
}) {
  return (
    <>
      <ActionFeedback feedback={ack.open ? null : ack.feedback} />
      {ack.open && notice ? (
        <ElsterPrivacyDialog
          notice={notice}
          busy={ack.busy}
          onConfirm={() => void ack.acknowledge()}
          onClose={() => ack.setOpen(false)}
          feedback={<ActionFeedback feedback={ack.feedback} />}
        />
      ) : null}
    </>
  );
}

/** Stand der ELSTER-Nutzung auf der Steuern-Seite, mit Dialog zur Kenntnisnahme. */
export function ElsterPrivacyPanel({ elster }: { elster: ElsterState }) {
  const ack = useElsterAcknowledgement(elster.notice);
  if (!elster.configured) {
    return (
      <p className="text-sm text-secondary">
        Die ELSTER-Bridge ist nicht konfiguriert; lokale Prüfung und Übermittlung sind nicht
        verfügbar.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {elster.notice === null ? (
        <p className="alert-error-sm" role="alert">
          {elster.problem}
        </p>
      ) : elster.acknowledgedAt ? (
        <p className="text-sm text-secondary">
          Datenschutzhinweis der Finanzverwaltung zur Kenntnis genommen am{' '}
          {zeitpunktBerlin(elster.acknowledgedAt)} (Fassung {elster.notice.sha256.slice(0, 12)}).
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-secondary">
            Vor der ersten Nutzung der ELSTER-Funktionen ist der Datenschutzhinweis der
            Finanzverwaltung zur Kenntnis zu nehmen.
          </p>
          <button
            type="button"
            className="btn-secondary"
            disabled={ack.busy}
            onClick={() => ack.setOpen(true)}
          >
            Datenschutzhinweis lesen
          </button>
        </div>
      )}
      <PrivacyDialog notice={elster.notice} ack={ack} />
    </div>
  );
}

// ------------------------------------------------------ Aktionen am Entwurf

interface PanelProps {
  readonly clientId: string;
  readonly snapshot: VatReturnPanelSnapshot;
  readonly label: string;
  readonly blocker: string | null;
}

function Blocker({ text }: { text: string | null }) {
  return text ? <p className="text-xs text-muted">{text}</p> : null;
}

function ReviewBlock({ clientId, snapshot, label, blocker }: PanelProps) {
  const review = useFibuAction({ slot: `vat-review:${snapshot.id}` });
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-primary"
        disabled={review.busy || blocker !== null}
        onClick={() =>
          void review.run(() => pruefvermerkSetzenAction(clientId, { abgabeId: snapshot.id }), {
            success: `${label}: als geprüft vermerkt. Der Entwurf ist jetzt unveränderlich.`,
          })
        }
      >
        Als geprüft vermerken
      </button>
      <Blocker text={blocker} />
      <ActionFeedback feedback={review.feedback} />
    </div>
  );
}

function ValidateBlock({
  clientId,
  snapshot,
  blocker,
  elster,
}: Omit<PanelProps, 'label'> & { readonly elster: ElsterState }) {
  const id = useId();
  const validate = useFibuAction({ slot: `vat-validate:${snapshot.id}` });
  const ack = useElsterAcknowledgement(elster.notice);
  const needsAcknowledgement = elster.notice !== null && elster.acknowledgedAt === null;

  function start() {
    if (needsAcknowledgement) {
      ack.setOpen(true);
      return;
    }
    void validate.run(
      () => elsterUebermittelnAction(clientId, { abgabeId: snapshot.id, mode: 'VALIDATE' }),
      {
        stepUp: 'FIBU_ELSTER_SUBMIT',
        success: (result) => (result.ok ? elsterMeldung(result) : ''),
      },
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary"
          disabled={validate.busy || ack.busy || blocker !== null}
          onClick={start}
        >
          Lokal gegen ELSTER prüfen
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled
          aria-describedby={`${id}-transmit-lock`}
        >
          An das Finanzamt übermitteln
        </button>
      </div>
      <Blocker text={blocker} />
      <p id={`${id}-transmit-lock`} className="text-xs text-muted">
        Übermittlung gesperrt: Eine Echtübermittlung sehen weder die Finanzbuchführung noch das
        Übermittlungsprotokoll, der ELSTER-Client oder die eric-bridge vor, bis die Kennzahlen
        fachlich freigegeben sind. Die lokale Prüfung sendet nichts an das Finanzamt.
      </p>
      {elster.configured && needsAcknowledgement ? (
        <p className="text-xs text-secondary">
          Vor der ersten Prüfung öffnet sich der Datenschutzhinweis der Finanzverwaltung zur
          Kenntnisnahme.
        </p>
      ) : null}
      <ActionFeedback feedback={validate.feedback} />
      <PrivacyDialog notice={elster.notice} ack={ack} />
    </div>
  );
}

function CorrectionBlock({ clientId, snapshot, label, blocker }: PanelProps) {
  const id = useId();
  const correction = useFibuAction({ slot: `vat-correction:${snapshot.id}` });
  const [confirmed, setConfirmed] = useState(false);
  const locked = snapshot.status === 'REVIEWED' || snapshot.status === 'SUBMITTED';

  function request() {
    void correction.run(
      () =>
        abgabeAnfordernAction(clientId, {
          returnType: snapshot.returnType,
          period: snapshot.period,
          ...(locked ? { forceRevision: true } : {}),
        }),
      {
        success: `${label}: neue Revision beauftragt; sie erscheint nach dem Lauf.`,
        onSuccess: () => setConfirmed(false),
      },
    );
  }

  return (
    <div className="space-y-2 border-t border-default pt-3">
      <h3 className="text-sm font-semibold text-primary">
        {locked ? 'Berichtigung anstoßen' : 'Entwurf neu berechnen'}
      </h3>
      <p className="text-xs text-secondary">
        {locked
          ? 'Der Entwurf ist geprüft oder abgegeben und bleibt unverändert. Eine neue Revision ist eine bestätigte Korrektur; nach einer Abgabe wird sie als berichtigte Anmeldung (Kz 10) erstellt.'
          : 'Eine neue Revision rechnet mit dem aktuellen Stand der festgeschriebenen Buchungen.'}
      </p>
      {locked ? (
        <label className="flex items-start gap-2 text-sm text-primary" htmlFor={`${id}-confirm`}>
          <input
            id={`${id}-confirm`}
            type="checkbox"
            className="mt-1"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          Ich bestätige die Korrektur des Zeitraums {label}.
        </label>
      ) : null}
      <button
        type="button"
        className="btn-secondary"
        disabled={correction.busy || blocker !== null || (locked && !confirmed)}
        onClick={request}
      >
        {locked ? 'Berichtigung beauftragen' : 'Neu berechnen'}
      </button>
      <Blocker text={blocker} />
      <ActionFeedback feedback={correction.feedback} />
    </div>
  );
}

export function VatReturnPanel({
  clientId,
  snapshot,
  permissions,
  elster,
}: {
  clientId: string;
  snapshot: VatReturnPanelSnapshot;
  permissions: VatReturnPanelPermissions;
  elster: ElsterState;
}) {
  const id = useId();
  const blockers = vatReturnBlockers(snapshot, permissions, elster);
  const label = abgabeBezeichnung(snapshot);
  return (
    <section className="card space-y-4 p-4" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-base font-semibold text-primary">
        Prüfen und ELSTER
      </h2>
      <ReviewBlock
        clientId={clientId}
        snapshot={snapshot}
        label={label}
        blocker={blockers.review}
      />
      <ValidateBlock
        clientId={clientId}
        snapshot={snapshot}
        blocker={blockers.validate}
        elster={elster}
      />
      <CorrectionBlock
        clientId={clientId}
        snapshot={snapshot}
        label={label}
        blocker={blockers.correction}
      />
    </section>
  );
}

// ------------------------------------------- Rückmeldung an fibu nachholen

/** Knopf im Übermittlungsprotokoll: Ergebnis ohne Rückmeldung an fibu erneut melden. */
export function ElsterRueckmeldungNachholen({
  clientId,
  uebermittlungId,
}: {
  clientId: string;
  uebermittlungId: string;
}) {
  const nachholen = useFibuAction({ slot: `elster-nachholen:${uebermittlungId}` });
  return (
    <div className="space-y-1">
      <button
        type="button"
        className="btn-secondary"
        disabled={nachholen.busy}
        onClick={() =>
          void nachholen.run(
            () => elsterRueckmeldungNachholenAction(clientId, { uebermittlungId }),
            {
              success: (result) =>
                result.ok ? RUECKMELDUNG_TEXT[result.rueckmeldung] : RUECKMELDUNG_TEXT.AUSSTEHEND,
            },
          )
        }
      >
        Rückmeldung nachholen
      </button>
      <ActionFeedback feedback={nachholen.feedback} />
    </div>
  );
}
