'use client';

import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  LifeBuoy,
  Repeat,
  RotateCcw,
  Send,
  Undo2,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useRef, useState, useTransition } from 'react';
import type { DocumentView } from '@taxone/core';
import {
  DOCUMENT_TITLE,
  earlyPaymentQuestion,
  fmtDate,
  fmtDateLong,
  fmtEUR,
  paidLongBeforeInvoice,
  todayInGermany,
  xrechnungSellerGaps,
} from '@taxone/core/client';
import type { ActionFailure, ActionResult, TaxoneActions } from './actions';
import { Dialog, ErrorNote, Field, StatusBadge } from './bits';
import { useTaxone } from './config';
import { PaperPreview, type PaperData } from './paper-preview';

/** Die Rückfrage zu einem Zahlungstag weit vor dem Rechnungsdatum (TX1-EIN-012). */
const EARLY_RULE = 'TX1-EIN-012-FRUEH';

type DetailActions = Pick<
  TaxoneActions,
  | 'markPaid'
  // Pflicht: Ohne sie ließe sich ein bestätigter früher Zahlungstag nie vermerken (TX1-EIN-012).
  | 'markPaidEarly'
  | 'markUnpaid'
  | 'cancelInvoice'
  | 'setOfferStatus'
  | 'convertOffer'
  | 'duplicate'
  // „Weiß nicht" zum Geld einer stornierten Rechnung (TX1-STO-001).
  | 'askAdvisor'
> &
  // Monatslauf und Versand bietet die Ansicht nur an, wenn die Host-Anwendung sie mitgibt.
  Partial<Pick<TaxoneActions, 'sendDocument' | 'saveSeriesFromDocument'>> &
  // „Richtige Rechnung schreiben", „Zurückgezahlt am …" und „Gehört das Geld zu …?" nach
  // einem Storno (TX1-STO-001), ebenso nur mit der Host-Anwendung.
  Partial<Pick<TaxoneActions, 'correctCancelled' | 'markRefunded' | 'assignPayment'>>;

export function DocumentDetail({
  view,
  isNew = false,
  mailReady = false,
  actions,
}: {
  view: DocumentView;
  isNew?: boolean;
  /** Die Host-Anwendung kann E-Mails verschicken. */
  mailReady?: boolean;
  actions: DetailActions;
}) {
  const router = useRouter();
  const { paths, product, advisorLabel } = useTaxone();
  const { document: doc, totals } = view;
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  // Die Adresse des letzten gelungenen Versands; am selben Tag ändert sich sonst nichts Sichtbares.
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // „Geld ist da": gefragt wird der Tag des Geldeingangs; `null` heißt, das Fenster ist zu.
  const [paidAt, setPaidAt] = useState<string | null>(null);
  // Liegt der Tag weit vor dem Rechnungsdatum, fragt der Dialog einmal nach (TX1-EIN-012).
  const [confirmEarly, setConfirmEarly] = useState(false);
  const paidAtField = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState('');
  // „Noch nicht" zur Frage nach dem Geld der stornierten Rechnung: nur hier ausgeblendet.
  const [earlierHidden, setEarlierHidden] = useState(false);
  // „Zurückgezahlt am …": der Tag der Rückzahlung; `null` heißt, das Fenster ist zu.
  const [refundedAt, setRefundedAt] = useState<string | null>(null);
  // „Weiß nicht" ist abgeschickt: Die Frage liegt bei der Betreuung.
  const [moneyAsked, setMoneyAsked] = useState(false);
  // „Es kam kein Geld": Erst der zweite Tipp nimmt den Zahlungstag zurück; auf der Seite geht das nicht zurück.
  const [noMoneyConfirm, setNoMoneyConfirm] = useState(false);
  // Nach „Abbrechen" bekommt „Es kam kein Geld" den Fokus zurück, statt ihn ins Leere fallen zu lassen.
  const [noMoneyCancelled, setNoMoneyCancelled] = useState(false);
  // „Trotzdem neu schreiben?" zu „Noch einmal so", wenn das Geld schon einer anderen Rechnung gehört.
  const [copyOpen, setCopyOpen] = useState(false);
  const noun = DOCUMENT_TITLE[doc.kind];
  const buyer = doc.customerSnapshot ?? view.customer;
  const email = doc.customerSnapshot?.email?.trim() ?? '';
  // TX1-STO-001: stornierte Rechnung oder ihr Stornobeleg; von hier aus wird neu geschrieben.
  const cancelledSide = doc.kind === 'cancellation' || doc.status === 'cancelled';
  const replacedBy = view.replacedBy ?? null;
  const earlier =
    !earlierHidden && doc.kind === 'invoice' && doc.status === 'open' ? view.earlierPayment : null;
  // TX1-STO-001: Geld zu dieser stornierten Rechnung, das keine Rechnung trägt.
  const stornoMoney =
    doc.kind === 'invoice' && doc.status === 'cancelled' && !doc.refundedAt
      ? (view.unclaimedPayment ?? null)
      : null;
  // Eine jüngere Rechnung desselben Kunden kann das Geld schon tragen, von Hand geschrieben.
  const candidates = stornoMoney && actions.assignPayment ? (view.paymentCandidates ?? []) : [];
  const refunded =
    doc.kind === 'invoice' && doc.status === 'cancelled' ? (doc.refundedAt ?? null) : null;
  // Stornierte Rechnungen, deren Geld zu dieser gehört („Gehört zu …" dort). Ist es dort als
  // zurückgezahlt vermerkt (`refundedAt`, etwa nach „Zurückgebucht"), gehört es nicht mehr
  // hierher, und nach „Doch noch nicht bezahlt" fragt dort nichts mehr danach.
  const paymentFrom = doc.kind === 'invoice' ? (view.paymentFrom ?? []) : [];
  const paymentKept = paymentFrom.filter((entry) => !entry.refundedAt);
  const paymentKeptNoun = paymentKept.length > 1 ? 'Rechnungen' : 'Rechnung';
  const paymentBack = paymentFrom.flatMap((entry) =>
    entry.refundedAt ? [{ id: entry.id, number: entry.number, refundedAt: entry.refundedAt }] : [],
  );
  // „Noch einmal so" an einer stornierten Rechnung schreibt sie neu (TX1-STO-001). Gehört ihr Geld
  // schon zu einer anderen, berechnete die Neuschrift dieselbe Leistung zweimal: erst nachfragen.
  const copyAsks = doc.kind === 'invoice' && doc.status === 'cancelled' && !!view.paymentTo;
  const paymentToName = view.paymentTo?.number
    ? `Rechnung ${view.paymentTo.number}`
    : 'einer anderen Rechnung';
  // Die XRechnung entsteht aus dem eingefrorenen Stand; was damals fehlte, fehlt ihr (TX1-ERE-004).
  const xrechnungGaps = doc.sellerSnapshot
    ? xrechnungSellerGaps(doc.sellerSnapshot).map((gap) => gap.label)
    : [];
  const xrechnungMissing =
    xrechnungGaps.length > 1
      ? `${xrechnungGaps.slice(0, -1).join(', ')} und ${xrechnungGaps.at(-1)}`
      : xrechnungGaps[0];
  const xrechnungNote = xrechnungMissing
    ? `Ohne ${xrechnungMissing}. Nimmt die Behörde sie so nicht an, stornieren und neu ausstellen.`
    : doc.customerSnapshot?.buyerReference?.trim()
      ? 'Reines XML mit Leitweg-ID.'
      : 'Ohne Leitweg-ID. Ein späterer Eintrag beim Kunden ändert diese Rechnung nicht.';

  /** `failed`: nimmt eine Ablehnung selbst in die Hand; `true` heißt, es gibt keine Fehlermeldung. */
  function run<T>(
    work: () => Promise<ActionResult<T>>,
    then?: (data: T) => void,
    failed?: (failure: ActionFailure) => boolean,
  ) {
    setError(null);
    startTransition(async () => {
      // Bricht die Verbindung ab, ist offen, ob der Server es noch erledigt hat.
      const result = await work().catch(() => null);
      if (!result) {
        return setError(
          'Die Verbindung ist abgebrochen. Bitte laden Sie die Seite neu und sehen Sie nach, ob es geklappt hat.',
        );
      }
      if (!result.ok) {
        if (failed?.(result)) return;
        return setError(result.error);
      }
      // Mit Nutzlast liefert die Action `data`; ohne ruft niemand `then` damit auf.
      if (then) then(result.data as T);
      else router.refresh();
    });
  }

  function closePaid() {
    setPaidAt(null);
    setConfirmEarly(false);
  }

  function submitPaid() {
    if (!paidAt) return;
    // Weit vor dem Rechnungsdatum ist der Tag oft vertippt: erst nachfragen.
    // Das Geld der stornierten Rechnung, die diese ersetzt, braucht das nicht.
    if (paidLongBeforeInvoice(paidAt, doc.issueDate) && view.earlierPayment?.paidAt !== paidAt) {
      setError(null);
      setConfirmEarly(true);
      return;
    }
    run(
      () => actions.markPaid(doc.id, paidAt),
      closePaid,
      // Fragt der Kern selbst nach, kommt dieselbe Rückfrage statt einer Fehlermeldung.
      (failure) => {
        if (!failure.findings?.some((finding) => finding.ruleId === EARLY_RULE)) return false;
        setConfirmEarly(true);
        return true;
      },
    );
  }

  const paper: PaperData = {
    kind: doc.kind,
    number: doc.number,
    seller: doc.sellerSnapshot ?? {
      name: '',
      street: '',
      postalCode: '',
      city: '',
      countryIso: 'DE',
    },
    buyer: buyer ?? null,
    issueDate: doc.issueDate,
    serviceDate: doc.serviceDate,
    servicePeriod: doc.servicePeriod,
    dueDate: doc.dueDate,
    validUntil: doc.validUntil,
    priceMode: doc.priceMode,
    lines: doc.lines,
    totals,
    ...(doc.notes ? { notes: doc.notes } : {}),
    ...(doc.project ? { project: doc.project } : {}),
  };

  const facts: Array<[string, string]> = [
    [doc.kind === 'offer' ? 'Angebotsdatum' : 'Rechnungsdatum', fmtDateLong(doc.issueDate)],
  ];
  if (doc.kind !== 'offer') {
    facts.push([
      'Leistung',
      doc.servicePeriod
        ? `${fmtDate(doc.servicePeriod.start)} bis ${fmtDate(doc.servicePeriod.end)}`
        : fmtDateLong(doc.serviceDate ?? doc.issueDate),
    ]);
  }
  if (doc.project) {
    facts.push([
      'Projekt',
      doc.project.reference
        ? `${doc.project.label} · Aktenzeichen ${doc.project.reference}`
        : doc.project.label,
    ]);
  }
  if (doc.kind === 'invoice' && doc.dueDate) facts.push(['Fällig am', fmtDateLong(doc.dueDate)]);
  // Hat der Kontoauszug die Zahlung vermerkt, sagt die Seite das (der Tag ist derselbe).
  if (doc.paidAt && view.bankBookingDate === doc.paidAt) {
    facts.push(['Bezahlt', `laut Kontoauszug vom ${fmtDate(view.bankBookingDate)}`]);
  } else if (doc.paidAt) {
    facts.push(['Bezahlt am', fmtDateLong(doc.paidAt)]);
  }
  if (doc.sentAt) {
    facts.push([
      'Verschickt',
      `${fmtDate(todayInGermany(new Date(doc.sentAt)))}${doc.sentTo ? ` an ${doc.sentTo}` : ''}`,
    ]);
  }
  if (doc.validUntil) facts.push(['Gültig bis', fmtDateLong(doc.validUntil)]);
  if (doc.cancellationReason) facts.push(['Grund', doc.cancellationReason]);

  const dialogOpen = cancelOpen || sendOpen || copyOpen || paidAt !== null || refundedAt !== null;
  // Ein Dialog beginnt ohne die Meldung einer früheren Aktion.
  function openDialog(open: () => void) {
    setError(null);
    open();
  }

  // „Noch einmal so"; die Kopie behält die Art: aus einem Angebot wird wieder ein Angebot.
  function copy() {
    run(
      () => actions.duplicate(doc.id),
      (data) => {
        setCopyOpen(false);
        router.push(paths.editDocument(data.id, doc.kind));
      },
    );
  }

  return (
    <div className="tx1-page">
      <Link href={doc.kind === 'offer' ? paths.offers : paths.invoices} className="back-link">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {doc.kind === 'offer' ? 'Alle Angebote' : 'Alle Rechnungen'}
      </Link>

      {isNew ? (
        <div className="card tx1-rise mb-6 flex items-center gap-4 p-5">
          <span className="tx1-orb tx1-orb-ok tx1-pop-in" aria-hidden>
            <Check className="h-7 w-7" strokeWidth={2.6} />
          </span>
          <div>
            <p className="text-lg font-bold text-primary">
              {noun} {doc.number} ist fertig.
            </p>
            <p className="text-sm text-muted">
              {doc.kind === 'invoice'
                ? 'Schicken Sie die PDF an Ihren Kunden. Die E-Rechnung steckt schon darin.'
                : doc.kind === 'cancellation'
                  ? 'Haben Sie die Rechnung schon verschickt? Dann schicken Sie auch den Stornobeleg.'
                  : 'Schicken Sie die PDF an Ihren Kunden.'}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          {earlier ? (
            <div className="alert-info">
              <p>
                <strong>Schon bezahlt?</strong> Für die stornierte Rechnung {earlier.number} sind am{' '}
                {fmtDate(earlier.paidAt)} {fmtEUR(earlier.grossCents)} eingegangen. Gehört das Geld
                zu dieser Rechnung?
                {earlier.grossCents !== totals.grossCents
                  ? ` Diese Rechnung lautet auf ${fmtEUR(totals.grossCents)}.`
                  : ''}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={pending}
                  onClick={() => run(() => actions.markPaid(doc.id, earlier.paidAt))}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden />
                  {`Ja, am ${fmtDate(earlier.paidAt)}`}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pending}
                  onClick={() => setEarlierHidden(true)}
                >
                  Noch nicht
                </button>
              </div>
            </div>
          ) : null}

          {/* TX1-STO-001: Geld zur stornierten Rechnung, das keine Rechnung trägt. */}
          {stornoMoney ? (
            <div className="alert-info">
              <p>
                <strong>Was ist mit dem Geld?</strong>{' '}
                {`${fmtEUR(stornoMoney.grossCents)} kamen am ${fmtDate(stornoMoney.paidAt)}. Die Rechnung ist storniert.`}
              </p>
              {moneyAsked ? (
                <p className="mt-2" role="status">
                  {`Gefragt. ${advisorLabel} sieht sich das an.`}
                </p>
              ) : null}
              {candidates.length > 0 ? (
                <p className="mt-2">
                  {candidates.length === 1
                    ? `Gehört das Geld zu Rechnung ${candidates[0]!.number ?? ''}?`
                    : 'Gehört das Geld zu einer dieser Rechnungen?'}
                </p>
              ) : null}
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {candidates.map((candidate, index) => (
                  <button
                    key={candidate.id}
                    type="button"
                    className={index === 0 ? 'btn-primary' : 'btn-secondary'}
                    disabled={pending}
                    onClick={() => run(() => actions.assignPayment!(doc.id, candidate.id))}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    {`Ja, zu ${candidate.number ?? ''} (${fmtEUR(candidate.grossCents)}, ${candidate.status === 'paid' ? 'bezahlt' : 'offen'})`}
                  </button>
                ))}
                {actions.correctCancelled ? (
                  <button
                    type="button"
                    className={candidates.length > 0 ? 'btn-secondary' : 'btn-primary'}
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => actions.correctCancelled!(doc.id),
                        (data) => router.push(paths.editDocument(data.id)),
                      )
                    }
                  >
                    <FilePlus2 className="h-4 w-4" aria-hidden />
                    Richtige Rechnung schreiben
                  </button>
                ) : null}
                {actions.markRefunded ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pending}
                    onClick={() => openDialog(() => setRefundedAt(todayInGermany()))}
                  >
                    <Undo2 className="h-4 w-4" aria-hidden />
                    Zurückgezahlt am …
                  </button>
                ) : null}
                {/* Mit einer Buchung vom Kontoauszug kam das Geld; dann lehnt der Kern ab. */}
                {view.bankBookingDate || noMoneyConfirm ? null : (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={pending}
                    autoFocus={noMoneyCancelled}
                    onClick={() => {
                      setError(null);
                      setNoMoneyCancelled(false);
                      setNoMoneyConfirm(true);
                    }}
                  >
                    <XCircle className="h-4 w-4" aria-hidden />
                    Es kam kein Geld
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pending || moneyAsked}
                  onClick={() =>
                    run(
                      () =>
                        actions.askAdvisor({
                          text: `Das Geld vom ${fmtDate(stornoMoney.paidAt)} über ${fmtEUR(stornoMoney.grossCents)} zur stornierten Rechnung${doc.number ? ` ${doc.number}` : ''}: Was ist damit?`,
                          refId: doc.id,
                        }),
                      () => setMoneyAsked(true),
                    )
                  }
                >
                  <LifeBuoy className="h-4 w-4" aria-hidden />
                  Weiß nicht
                </button>
              </div>
              {noMoneyConfirm && !view.bankBookingDate ? (
                <>
                  <p className="mt-3" role="alert">
                    {`Der Zahlungstag ${fmtDate(stornoMoney.paidAt)} fällt weg. Die Rechnung bleibt storniert.`}
                  </p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={pending}
                      onClick={() => run(() => actions.markUnpaid(doc.id))}
                    >
                      Ja, es kam kein Geld
                    </button>
                    {/* Der angetippte Knopf „Es kam kein Geld" ist weg: Der Fokus kommt hierher, nicht auf
                        „Ja", denn der Schritt lässt sich auf der Seite nicht zurücknehmen. */}
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={pending}
                      autoFocus
                      onClick={() => {
                        setNoMoneyConfirm(false);
                        setNoMoneyCancelled(true);
                      }}
                    >
                      Abbrechen
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          ) : refunded ? (
            <div className="alert-info-sm flex flex-wrap items-center justify-between gap-2">
              <span>{`Zurückgezahlt am ${fmtDate(refunded)}.`}</span>
              {actions.markRefunded ? (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pending}
                  onClick={() => run(() => actions.markRefunded!(doc.id, null))}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  Zurücknehmen
                </button>
              ) : null}
            </div>
          ) : view.paymentTo && doc.kind === 'invoice' && doc.status === 'cancelled' ? (
            <div className="alert-info-sm flex flex-wrap items-center justify-between gap-2">
              <span>
                Das Geld gehört zu{' '}
                <Link href={paths.document(view.paymentTo.id)} className="font-semibold underline">
                  Rechnung {view.paymentTo.number}
                </Link>
                .
                {/* Nur wenn der Kern sie dabei wieder öffnet (paymentToReopens): Erst die Zuordnung hat sie bezahlt, sie ist noch bezahlt und hat keine Buchung vom Konto. */}
                {view.paymentToReopens && actions.assignPayment
                  ? ' Nach „Zurücknehmen" ist sie wieder offen.'
                  : null}
              </span>
              {actions.assignPayment ? (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pending}
                  onClick={() => run(() => actions.assignPayment!(doc.id, null))}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  Zurücknehmen
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="card p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="eyebrow">{noun}</p>
                <h1 className="tx1-h1">{doc.number}</h1>
                <p className="tx1-lead truncate">{buyer?.name}</p>
              </div>
              <div className="text-right">
                <StatusBadge kind={doc.kind} status={doc.status} overdue={view.overdue} />
                <p className="mt-2 text-2xl font-bold tabular-nums text-primary">
                  {fmtEUR(totals.grossCents)}
                </p>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-default pt-4 sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="eyebrow">{label}</dt>
                  <dd className="text-sm font-medium text-primary">{value}</dd>
                </div>
              ))}
            </dl>

            {view.obligation ? (
              <p className="alert-info-sm mt-4">{view.obligation.reason}</p>
            ) : null}
            {view.cancelledBy ? (
              <p className="alert-warning mt-4">
                Diese Rechnung wurde storniert.{' '}
                <Link
                  href={paths.document(view.cancelledBy.id)}
                  className="font-semibold underline"
                >
                  Stornobeleg {view.cancelledBy.number} ansehen
                </Link>
              </p>
            ) : null}
            {view.cancels ? (
              <p className="alert-info-sm mt-4">
                Dieser Beleg storniert die{' '}
                <Link href={paths.document(view.cancels.id)} className="font-semibold underline">
                  Rechnung {view.cancels.number}
                </Link>
                .
              </p>
            ) : null}
            {view.replaces ? (
              <p className="alert-info-sm mt-4">
                Diese Rechnung ersetzt die stornierte{' '}
                <Link href={paths.document(view.replaces.id)} className="font-semibold underline">
                  Rechnung {view.replaces.number}
                </Link>
                .
              </p>
            ) : null}
            {paymentKept.length > 0 ? (
              <p className="alert-info-sm mt-4">
                {`Das Geld der stornierten ${paymentKeptNoun} `}
                {paymentKept.map((entry, index) => (
                  <Fragment key={entry.id}>
                    {index > 0 ? ', ' : null}
                    <Link href={paths.document(entry.id)} className="font-semibold underline">
                      {entry.number}
                    </Link>
                  </Fragment>
                ))}
                {' gehört zu dieser Rechnung.'}
              </p>
            ) : null}
            {/* Zurückgezahlt: Dieses Geld trägt die Rechnung nicht mehr; ob sie anders bezahlt ist, weiß nur die Nutzerin. */}
            {paymentBack.length > 0 ? (
              <p className="alert-info-sm mt-4">
                {paymentBack.map((entry, index) => (
                  <Fragment key={entry.id}>
                    {index > 0 ? ' ' : null}
                    {'Das Geld der stornierten Rechnung '}
                    <Link href={paths.document(entry.id)} className="font-semibold underline">
                      {entry.number}
                    </Link>
                    {` wurde am ${fmtDate(entry.refundedAt)} zurückgezahlt.`}
                  </Fragment>
                ))}
                {doc.status === 'paid'
                  ? ' Stimmt die Zahlung hier nicht mehr: „Doch noch nicht bezahlt".'
                  : null}
              </p>
            ) : null}
          </div>

          {/* Bei offenem Dialog steht die Meldung im Dialog, nicht verdeckt dahinter. */}
          {dialogOpen ? null : <ErrorNote message={error} />}

          {/* Hauptaktionen ---------------------------------------------------- */}
          <div className="grid gap-2 sm:grid-cols-2">
            {cancelledSide && replacedBy ? (
              <Link
                href={
                  replacedBy.status === 'draft'
                    ? paths.editDocument(replacedBy.id)
                    : paths.document(replacedBy.id)
                }
                className={`${replacedBy.status === 'draft' ? 'btn-primary' : 'btn-secondary'} tx1-btn-lg`}
              >
                <ArrowRight className="h-4 w-4" aria-hidden />
                {replacedBy.status === 'draft' ? 'Neuen Entwurf öffnen' : 'Neue Rechnung ansehen'}
              </Link>
            ) : cancelledSide && view.paymentTo ? (
              // Das Geld trägt schon eine andere Rechnung („Ja, zu …"): Eine Neuschrift berechnete
              // dieselbe Leistung ein zweites Mal. Wer doch neu schreiben will, nimmt den Vermerk oben
              // zurück oder bestätigt die Rückfrage zu „Noch einmal so". Ist das Geld zurückgezahlt,
              // gehört es ihr nicht mehr; ihre Seite sagt das. Der Stornobeleg kennt den Vermerk
              // „Zurückgezahlt" der stornierten Rechnung nicht (`refunded` nur dort): Seine Zeile
              // stimmt in beiden Fällen.
              <Link
                href={paths.document(view.paymentTo.id)}
                className="btn-secondary tx1-btn-lg flex-col gap-0.5 text-center"
              >
                <span className="flex items-center gap-2">
                  <ArrowRight className="h-4 w-4" aria-hidden />
                  {view.paymentTo.number
                    ? `Rechnung ${view.paymentTo.number} ansehen`
                    : 'Rechnung ansehen'}
                </span>
                <span className="text-xs font-normal">
                  {doc.kind === 'cancellation'
                    ? 'Dort steht, was mit dem Geld ist.'
                    : refunded
                      ? 'Dort war das Geld vermerkt.'
                      : 'Das Geld gehört zu ihr.'}
                </span>
              </Link>
            ) : cancelledSide && actions.correctCancelled && !stornoMoney ? (
              // Mit offenem Geld steht der Knopf oben in der Frage dazu, nicht doppelt.
              <button
                type="button"
                className="btn-primary tx1-btn-lg flex-col gap-0.5 text-center"
                disabled={pending}
                onClick={() =>
                  run(
                    () => actions.correctCancelled!(doc.id),
                    (data) => router.push(paths.editDocument(data.id)),
                  )
                }
              >
                <span className="flex items-center gap-2">
                  <FilePlus2 className="h-4 w-4" aria-hidden />
                  Richtige Rechnung schreiben
                </span>
                <span className="text-xs font-normal">
                  Neuer Entwurf mit denselben Leistungen, Tagen und Preisen.
                </span>
              </button>
            ) : null}

            {view.hasPdf ? (
              <a
                href={paths.file(doc.id, 'pdf')}
                target="_blank"
                rel="noreferrer"
                className="btn-primary tx1-btn-lg"
              >
                <FileText className="h-4 w-4" aria-hidden />
                PDF öffnen
              </a>
            ) : null}

            {doc.kind === 'invoice' && doc.status === 'open' ? (
              <button
                type="button"
                className="btn-secondary tx1-btn-lg"
                disabled={pending}
                onClick={() => openDialog(() => setPaidAt(todayInGermany()))}
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
                Geld ist da
              </button>
            ) : null}

            {doc.kind === 'offer' && (doc.status === 'open' || doc.status === 'accepted') ? (
              // Die Rechnung, wie sie jetzt gilt (nach Storno die neue); fehlt sie, wieder umwandeln.
              view.invoice ? (
                <Link href={paths.document(view.invoice.id)} className="btn-secondary tx1-btn-lg">
                  Zur Rechnung
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn-secondary tx1-btn-lg"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => actions.convertOffer(doc.id),
                      (data) => router.push(paths.editDocument(data.id)),
                    )
                  }
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
                  Angenommen: Rechnung schreiben
                </button>
              )
            ) : null}
          </div>

          {notice ? (
            <p className="tx1-ask-notice" role="status">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{notice}</span>
              <Link href={paths.monthly()} className="tx1-ask-link shrink-0">
                Zum Monatslauf
              </Link>
            </p>
          ) : null}
          {sentTo ? (
            <p className="tx1-ask-notice" role="status">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 break-words">{`Verschickt an ${sentTo}.`}</span>
            </p>
          ) : null}

          {/* Weitere Aktionen ------------------------------------------------- */}
          <div className="card divide-y divide-border-subtle overflow-hidden">
            {view.hasXml ? (
              <a href={paths.file(doc.id, 'xml')} className="tx1-row">
                <FileCode2 className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">E-Rechnung als XML laden</span>
                  <span className="tx1-row-sub block">
                    Dieselbe Datei steckt bereits in der PDF.
                  </span>
                </span>
                <Download className="h-4 w-4 text-disabled" aria-hidden />
              </a>
            ) : null}
            {view.hasXml && buyer && 'kind' in buyer && buyer.kind === 'public' ? (
              <a href={paths.file(doc.id, 'xrechnung')} className="tx1-row">
                <FileCode2 className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">XRechnung für die Behörde laden</span>
                  <span className="tx1-row-sub block">{xrechnungNote}</span>
                </span>
                <Download className="h-4 w-4 text-disabled" aria-hidden />
              </a>
            ) : null}
            {view.hasRecord ? (
              <a
                href={paths.file(doc.id, 'nachweis')}
                target="_blank"
                rel="noreferrer"
                className="tx1-row"
              >
                <ClipboardList className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">Leistungsnachweis öffnen</span>
                  <span className="tx1-row-sub block">
                    Die Einheiten Tag für Tag, zum Unterschreiben und Beilegen.
                  </span>
                </span>
                <Download className="h-4 w-4 text-disabled" aria-hidden />
              </a>
            ) : null}
            {mailReady && actions.sendDocument ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending || !email}
                onClick={() =>
                  openDialog(() => {
                    setSentTo(null);
                    setSendOpen(true);
                  })
                }
              >
                <Send className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">
                    {doc.sentAt ? 'Noch einmal per E-Mail verschicken' : 'Per E-Mail verschicken'}
                  </span>
                  <span className="tx1-row-sub block break-all">
                    {email
                      ? `Als PDF an ${email}`
                      : 'Beim Ausstellen fehlte die E-Mail-Adresse des Kunden. Öffnen Sie die PDF und schicken Sie sie selbst.'}
                  </span>
                </span>
              </button>
            ) : null}
            {doc.kind === 'invoice' && actions.saveSeriesFromDocument ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => {
                  setNotice(null);
                  run(
                    () => actions.saveSeriesFromDocument!(doc.id),
                    () =>
                      setNotice(
                        `Gemerkt. ${product} legt diese Rechnung ab jetzt jeden Monat als Entwurf an. Ausstellen können Sie sie im Monatslauf.`,
                      ),
                  );
                }}
              >
                <Repeat className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">Jeden Monat so</span>
                  <span className="tx1-row-sub block">
                    {product} bereitet diese Rechnung jeden Monat vor, etwa eine Pauschale.
                  </span>
                </span>
              </button>
            ) : null}
            {doc.kind !== 'cancellation' ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => (copyAsks ? openDialog(() => setCopyOpen(true)) : copy())}
              >
                <Copy className="h-4 w-4 text-muted" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title block">Noch einmal so</span>
                  <span className="tx1-row-sub block">
                    Neuer Entwurf mit demselben Kunden und denselben Leistungen.
                  </span>
                </span>
              </button>
            ) : null}
            {doc.kind === 'invoice' && doc.status === 'paid' ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => run(() => actions.markUnpaid(doc.id))}
              >
                <RotateCcw className="h-4 w-4 text-muted" aria-hidden />
                {/* Zurückgezahltes Geld fragt der Kern nicht wieder ab (`unclaimedPayments`). */}
                {view.bankBookingDate || paymentKept.length > 0 ? (
                  <span className="flex-1">
                    <span className="tx1-row-title block">Doch noch nicht bezahlt</span>
                    {view.bankBookingDate ? (
                      <span className="tx1-row-sub block">
                        Die Buchung vom Konto steht danach wieder als Frage da.
                      </span>
                    ) : null}
                    {paymentKept.length > 0 ? (
                      <span className="tx1-row-sub block">
                        {`Das Geld der stornierten ${paymentKeptNoun} ${paymentKept
                          .map((entry) => entry.number)
                          .join(', ')} steht danach dort wieder als Frage da.`}
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span className="tx1-row-title flex-1">Doch noch nicht bezahlt</span>
                )}
              </button>
            ) : null}
            {doc.kind === 'offer' && doc.status === 'open' ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => run(() => actions.setOfferStatus(doc.id, 'declined'))}
              >
                <XCircle className="h-4 w-4 text-muted" aria-hidden />
                <span className="tx1-row-title flex-1">Kunde hat abgelehnt</span>
              </button>
            ) : null}
            {doc.kind === 'offer' && doc.status === 'declined' ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => run(() => actions.setOfferStatus(doc.id, 'open'))}
              >
                <RotateCcw className="h-4 w-4 text-muted" aria-hidden />
                <span className="tx1-row-title flex-1">Wieder als offen führen</span>
              </button>
            ) : null}
            {doc.kind === 'invoice' && (doc.status === 'open' || doc.status === 'paid') ? (
              <button
                type="button"
                className="tx1-row w-full text-left"
                disabled={pending}
                onClick={() => openDialog(() => setCancelOpen(true))}
              >
                <Ban className="tx1-btn-danger h-4 w-4" aria-hidden />
                <span className="flex-1">
                  <span className="tx1-row-title tx1-btn-danger block">Rechnung stornieren</span>
                  <span className="tx1-row-sub block">
                    Wenn etwas falsch ist. Danach schreiben Sie eine neue.
                  </span>
                </span>
              </button>
            ) : null}
          </div>
        </div>

        <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <PaperPreview
            data={paper}
            stamp={
              doc.status === 'cancelled'
                ? 'Storniert'
                : doc.status === 'paid'
                  ? 'Bezahlt'
                  : undefined
            }
            design={doc.design ?? null}
            logoUrl={doc.design?.logo ? paths.logo(doc.design.logo.sha256) : null}
          />
        </aside>
      </div>

      <Dialog
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        title={`${noun} per E-Mail verschicken?`}
      >
        <p className="break-all text-sm text-secondary">{`${doc.number} geht als PDF an ${email}.`}</p>
        {/* Der Dialog bleibt offen, bis der Versand durch ist; ein Fehler steht hier, nicht verdeckt. */}
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setSendOpen(false)}
          >
            Noch nicht
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={pending}
            onClick={() =>
              run(
                () => actions.sendDocument!(doc.id),
                () => {
                  setSendOpen(false);
                  setSentTo(email);
                  // Mit `then` lädt run() nicht selbst neu; „Verschickt" oben soll stimmen.
                  router.refresh();
                },
              )
            }
          >
            {pending ? 'Wird verschickt …' : 'Ja, verschicken'}
          </button>
        </div>
      </Dialog>

      <Dialog open={paidAt !== null} onClose={closePaid} title="Wann kam das Geld?">
        <Field
          label="Tag des Geldeingangs"
          hint="Bar: der Tag der Zahlung. Überwiesen: der Tag auf dem Kontoauszug."
        >
          <input
            ref={paidAtField}
            className="input"
            type="date"
            value={paidAt ?? ''}
            max={todayInGermany()}
            onChange={(event) => {
              setPaidAt(event.target.value);
              setConfirmEarly(false);
            }}
          />
        </Field>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        {confirmEarly && paidAt ? (
          <>
            <p className="mt-3 text-sm text-secondary" role="alert">
              {earlyPaymentQuestion(paidAt, doc.issueDate)}
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setConfirmEarly(false);
                  paidAtField.current?.focus();
                }}
              >
                Tag ändern
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={pending}
                onClick={() => run(() => actions.markPaidEarly(doc.id, paidAt), closePaid)}
              >
                Ja, stimmt
              </button>
            </div>
          </>
        ) : (
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={closePaid}>
              Abbrechen
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={pending || !paidAt}
              onClick={submitPaid}
            >
              Als bezahlt vermerken
            </button>
          </div>
        )}
      </Dialog>

      <Dialog
        open={refundedAt !== null}
        onClose={() => setRefundedAt(null)}
        title="Wann ging das Geld zurück?"
      >
        <Field label="Tag der Rückzahlung" hint="Überwiesen: der Tag auf dem Kontoauszug.">
          <input
            className="input"
            type="date"
            value={refundedAt ?? ''}
            min={stornoMoney?.paidAt}
            max={todayInGermany()}
            onChange={(event) => setRefundedAt(event.target.value)}
          />
        </Field>
        {/* Was der Kern ablehnt (vor dem Geldeingang, in der Zukunft), steht hier. */}
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setRefundedAt(null)}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !refundedAt}
            onClick={() => {
              if (refundedAt && actions.markRefunded) {
                run(
                  () => actions.markRefunded!(doc.id, refundedAt),
                  () => setRefundedAt(null),
                );
              }
            }}
          >
            Als zurückgezahlt vermerken
          </button>
        </div>
      </Dialog>

      <Dialog open={copyOpen} onClose={() => setCopyOpen(false)} title="Trotzdem neu schreiben?">
        <p className="text-sm text-secondary">
          {refunded
            ? `Das Geld dieser Rechnung war bei ${paymentToName} vermerkt.`
            : `Das Geld dieser Rechnung gehört schon zu ${paymentToName}.`}
          {' Eine neue Rechnung berechnete dieselbe Leistung ein zweites Mal.'}
        </p>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setCopyOpen(false)}
          >
            Nicht neu schreiben
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={pending}
            onClick={copy}
          >
            Trotzdem neu schreiben
          </button>
        </div>
      </Dialog>

      <Dialog open={cancelOpen} onClose={() => setCancelOpen(false)} title="Rechnung stornieren?">
        <p className="text-sm text-secondary">
          Die Rechnung {doc.number} bleibt gespeichert und wird durch einen Stornobeleg aufgehoben.
          Das lässt sich nicht rückgängig machen.
        </p>
        {doc.status === 'paid' && doc.paidAt ? (
          <p className="mt-2 text-sm text-secondary">
            {`Das Geld vom ${fmtDate(doc.paidAt)} bleibt hier vermerkt. Schreiben Sie die Rechnung neu, fragt ${product}, ob es zur neuen gehört.`}
          </p>
        ) : null}
        <Field label="Warum? (ein paar Worte)" className="mt-4">
          <input
            className="input"
            value={reason}
            maxLength={200}
            placeholder="z. B. falscher Betrag"
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setCancelOpen(false)}
          >
            Nicht stornieren
          </button>
          <button
            type="button"
            className="btn-danger-outline tx1-btn-lg"
            disabled={pending}
            onClick={() =>
              run(
                () => actions.cancelInvoice(doc.id, reason),
                (data) => {
                  setCancelOpen(false);
                  // Wie nach dem Ausstellen: Die Belegseite erinnert daran, den Stornobeleg zu verschicken.
                  router.push(`${paths.document(data.id)}?neu=1`);
                  router.refresh();
                },
                // Ist sie anderswo schon storniert, zeigt die Seite dahinter danach den Stand von jetzt.
                () => {
                  router.refresh();
                  return false;
                },
              )
            }
          >
            {pending ? 'Wird storniert …' : 'Ja, stornieren'}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
