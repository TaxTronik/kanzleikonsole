'use client';

import {
  ArrowLeft,
  Banknote,
  Clock3,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Landmark,
  LifeBuoy,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { InboundInput, InboundView } from '@taxone/core';
import {
  dayInGermany,
  fmtDate,
  fmtInboundAmount,
  inboundBeingRead,
  inboundCanHandOver,
  inboundForeign,
  isIsoDate,
  parseEuro,
  type InboundFileInfo,
  type InboundSupplement,
  type IsoDate,
} from '@taxone/core/client';
import { refreshAfterAnswer, useActions } from './action-call';
import type { ActionResult, TaxoneActions } from './actions';
import { useAssistantFocus } from './assistant';
import { Dialog, ErrorNote, Field, FindingRow, LevelIcon, Segmented, UnitBadge } from './bits';
import { useTaxone } from './config';
import { FORMAT_ICON, FORMAT_LABEL, InboundStatusBadge } from './inbound-view';
import {
  editInboundForm,
  euroInput,
  followInbound,
  inboundFormSaved,
  openInboundForm,
  type InboundFields,
} from './inbound-form';
import { AccountDialog } from './ledger-view';
import { partPaidText, transferText } from './money-text';
import { useReadingPoll } from './reading-poll';

/** Wert der Auswahl „Neues Konto …". */
const NEW_ACCOUNT = '__neu';

const isImage = (file: InboundFileInfo) => ['jpeg', 'png', 'webp'].includes(file.type);

function fileSize(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="shrink-0 text-sm text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm font-medium text-primary">
        {children}
      </dd>
    </div>
  );
}

/**
 * Eine Eingangsrechnung: links die Rechnung selbst, rechts die Angaben dazu und
 * die Schritte „Geprüft" und „Bezahlt". Bei einer E-Rechnung stehen die Angaben
 * fest; sonst trägt die Nutzerin sie ein.
 */
export function InboundDetail({
  view,
  actions: hostActions,
  canDelete = false,
}: {
  view: InboundView & {
    /**
     * Buchungstag der Buchung vom Konto, die diesem Beleg zugeordnet ist. Fehlt er,
     * zeigt die Seite die Zahlung ohne Hinweis auf den Kontoauszug.
     */
    bankBookingDate?: IsoDate | null;
  };
  actions: Pick<
    TaxoneActions,
    | 'saveInbound'
    | 'checkInbound'
    | 'uncheckInbound'
    | 'markInboundPaid'
    | 'unmarkInboundPaid'
    | 'rejectInbound'
    | 'restoreInbound'
    | 'deleteInbound'
    | 'saveAccount'
    | 'assignInboundAccount'
    | 'handOverInbound'
    | 'takeBackInbound'
    | 'setInboundDirectDebit'
    | 'setInboundEuroAmount'
  >;
  /** Endgültig löschen darf nur die betreuende Stelle. */
  canDelete?: boolean;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, advisorLabel, product } = useTaxone();
  const { invoice, businessUnits } = view;
  /** Betrag in der Währung des Belegs: „107,00 €", bei fremder Währung „500,00 USD". */
  const money = (cents: number) => fmtInboundAmount(cents, invoice.currency);
  const foreign = inboundForeign(invoice);
  // Nach Teilzahlungen vom Konto ist nur noch der Rest zu überweisen (TX1-BNK-001).
  const transfer = transferText(invoice);
  const partPaid = partPaidText(invoice);
  /** Tag der Buchung vom Konto, die den bezahlten Beleg trägt; sonst `null`. */
  const bankDay = invoice.status === 'paid' ? (view.bankBookingDate ?? null) : null;
  // Der Assistent soll wissen, um welchen Beleg es gerade geht.
  useAssistantFocus({
    kind: 'inbound',
    id: invoice.id,
    label: [
      invoice.supplierName || invoice.files[0]?.fileName || 'Beleg ohne Angaben',
      invoice.grossCents === null ? null : money(invoice.grossCents),
    ]
      .filter(Boolean)
      .join(', '),
  });
  const open = invoice.status === 'new' || invoice.status === 'checked';
  const editable = open && !invoice.extracted;
  /**
   * Was in einer E-Rechnung fehlt oder nicht lesbar war, lässt sich nachtragen
   * (Lieferant, Datum, Betrag); was nachgetragen ist, bleibt änderbar.
   */
  const supplementable = (field: InboundSupplement, missing: boolean) =>
    open && invoice.extracted && (missing || (invoice.supplemented ?? []).includes(field));
  const fillName = supplementable('supplierName', !invoice.supplierName.trim());
  const fillDate = supplementable('invoiceDate', invoice.invoiceDate === null);
  const fillGross = supplementable('grossCents', invoice.grossCents === null);
  // Eine Gutschrift an den Betrieb ist keine Ausgabe und gehört in kein Konto; liegt
  // sie doch in einem, bleibt die Wahl, damit sie sich herausnehmen lässt.
  const needsAccount = !invoice.selfBilled || !!invoice.accountId;

  // Die Felder, zu jedem gespeicherten Stand passend: Kommt ein neuer, etwa vom Lesedienst,
  // füllt er, was noch niemand selbst eingetragen hat (TX1-EIN-009).
  const [form, setForm] = useState(() => openInboundForm(invoice));
  const { unitId, supplierName, invoiceNumber, invoiceDate, dueDate } = form.fields;
  const { docType, gross, vat, iban, note } = form.fields;
  // Ohne eigenes Konto steht bei einem offenen Beleg der Vorschlag aus der letzten Rechnung
  // des Lieferanten da; er gilt mit dem nächsten Schritt, nur nicht mit „Weiß ich nicht:
  // abgeben". Bei einem bezahlten stünde er nur zum Schein da: Dort ist er ein eigener
  // Knopf unter der Auswahl.
  const presetAccount =
    invoice.accountId ?? (open && !invoice.selfBilled ? view.suggestedAccountId : null) ?? '';
  const [accountId, setAccountId] = useState(presetAccount);
  // Eine eigene Wahl bleibt; sonst folgt auch das Konto dem neuen Stand (Vorschlag nach dem Lesen).
  const [accountChosen, setAccountChosen] = useState(false);
  /**
   * Im Feld steht noch der Vorschlag, gewählt hat sie ihn nicht: Eine Wahl gilt sofort
   * (`assignAccount`) und steht danach am Beleg.
   */
  const onlySuggested =
    open && !invoice.accountId && !!accountId && accountId === view.suggestedAccountId;
  const [accounts, setAccounts] = useState(view.accounts);
  // Bei fremder Währung: der Betrag in Euro laut Kontoauszug.
  const [euro, setEuro] = useState(euroInput(invoice.euroCents ?? null));
  const [paidAt, setPaidAt] = useState(view.today);
  const [dialog, setDialog] = useState<'pay' | 'delete' | 'account' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  // Der Beleg, wie die Felder ihn kennen.
  const [followed, setFollowed] = useState(invoice);
  if (followed.updatedAt !== invoice.updatedAt) {
    setFollowed(invoice);
    setForm(followInbound(form, invoice));
    if (!accountChosen) setAccountId(presetAccount);
    if (euro === euroInput(followed.euroCents)) setEuro(euroInput(invoice.euroCents));
  }
  // Geänderte Angaben, die noch nicht gespeichert sind: nur ein Hinweis bei den Knöpfen,
  // keine Sperre beim Verlassen.
  const dirty = form.touched.length > 0;

  // Wird der Beleg noch gelesen, lädt die Seite neu, sobald es fertig ist.
  const [tooLong, setTooLong] = useState(false);
  const reading = inboundBeingRead(invoice);
  useReadingPoll(reading && !tooLong ? paths.inboundStatus(invoice.id) : null, () =>
    setTooLong(true),
  );

  /** Jede Änderung an den Angaben nimmt „Gespeichert." zurück. */
  const change = (patch: Partial<InboundFields>) => {
    setForm((current) => editInboundForm(current, patch));
    setSaved(false);
  };

  /**
   * Was im Feld „Betrag in Euro" steht: Cent, `null` für leer, `undefined`, wenn es
   * nicht lesbar ist. Weicht es vom gespeicherten ab, ist es noch nicht gespeichert.
   */
  const euroCents = ((): number | null | undefined => {
    if (!euro.trim()) return null;
    const cents = parseEuro(euro);
    return cents === null || cents < 0 ? undefined : cents;
  })();
  const euroDirty =
    foreign && invoice.status !== 'rejected' && euroCents !== (invoice.euroCents ?? null);

  const files = invoice.files;
  const preview =
    files.find((file) => file.type === 'pdf') ??
    files.find(isImage) ??
    files.find((file) => file.type === 'text') ??
    null;
  const Icon = FORMAT_ICON[invoice.format];
  const unit = businessUnits.find((entry) => entry.id === invoice.businessUnitId);

  /**
   * Die Eingabe für den Fachkern; `null` und eine Meldung, wenn ein Betrag nicht lesbar ist.
   * `suggestion: false` lässt ein nur vorgeschlagenes Konto weg: Wer abgibt, weiß es nicht.
   */
  function input({ suggestion = true }: { suggestion?: boolean } = {}): InboundInput | null {
    const amount = (text: string, label: string): number | null | undefined => {
      if (!text.trim()) return null;
      const cents = parseEuro(text);
      if (cents === null || cents < 0) {
        setError(`${label}: Bitte in Euro eingeben, zum Beispiel 119,00.`);
        return undefined;
      }
      return cents;
    };
    // Bei einer E-Rechnung zählen nur nachgetragene Beträge; die übrigen stehen in der XML
    // und können negativ sein (Korrekturrechnung), was das Feld nicht annimmt.
    const grossCents = !invoice.extracted || fillGross ? amount(gross, 'Betrag') : null;
    if (grossCents === undefined) return null;
    const vatCents = !invoice.extracted ? amount(vat, 'Umsatzsteuer') : null;
    if (vatCents === undefined) return null;
    return {
      id: invoice.id,
      baseUpdatedAt: form.base,
      businessUnitId: unitId || null,
      // Ohne Kontowahl (Gutschrift an den Betrieb) bleibt es ohne Konto; ohne den Vorschlag
      // bleibt das Konto, wie es am Beleg steht.
      ...(needsAccount && (suggestion || !onlySuggested) ? { accountId: accountId || null } : {}),
      supplierName,
      invoiceNumber,
      invoiceDate: invoiceDate || null,
      dueDate: dueDate || null,
      docType,
      grossCents,
      vatCents,
      iban,
      note,
    };
  }

  /**
   * Führt Schritte nacheinander aus und hält beim ersten Fehler an. Die Seite
   * lädt jede Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
   */
  function run(steps: Array<() => Promise<ActionResult>>, after?: () => void) {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      for (const step of steps) {
        const result = await step();
        if (!result.ok) return setError(result.error);
      }
      setDialog(null);
      after?.();
    });
  }

  /** Speichert die Felder. Weist der Fachkern sie ab, bringt die Seite den Stand, an dem es lag. */
  const saveStep = (data: InboundInput) => async (): Promise<ActionResult> => {
    const sent = form.fields;
    const result = await actions.saveInbound(data);
    if (result.ok) setForm((current) => inboundFormSaved(current, sent));
    else refreshAfterAnswer(router, result);
    return result;
  };

  /**
   * Bei fremder Währung ein geänderter Betrag in Euro als eigener Schritt; leer, wenn
   * nichts zu tun ist. `null` mit Meldung, wenn er nicht lesbar ist. Er kommt nach dem
   * Bezahlen: Mit ihm gleicht taxone mit dem Konto ab und vermerkte sonst die Zahlung
   * schon selbst, sodass „bezahlt" danach scheiterte.
   */
  function euroSteps(): Array<() => Promise<ActionResult>> | null {
    if (!euroDirty) return [];
    if (euroCents === undefined) {
      setSaved(false);
      setError('Betrag in Euro: Bitte so eingeben, zum Beispiel 119,00.');
      return null;
    }
    const cents = euroCents;
    return [() => actions.setInboundEuroAmount(invoice.id, cents)];
  }

  /**
   * Vor „Geprüft" und „Bezahlt" erst den Stand der Felder speichern, den Betrag in Euro danach.
   * `suggestion: false` beim Abgeben: Ein nur vorgeschlagenes Konto kommt nicht an den Beleg.
   */
  function withSave(
    next: () => Promise<ActionResult>,
    after?: () => void,
    options?: { suggestion?: boolean },
  ) {
    const euroAfter = euroSteps();
    if (!euroAfter) return;
    if (!open) return run([next, ...euroAfter], after);
    const data = input(options);
    if (!data) return;
    run([saveStep(data), next, ...euroAfter], after);
  }

  function save() {
    const euroAfter = euroSteps();
    if (!euroAfter) return;
    const data = input();
    if (!data) return;
    run([saveStep(data), ...euroAfter], () => setSaved(true));
  }

  /** Betrag in Euro zu fremder Währung; ein leeres Feld nimmt ihn zurück. Geht auch nach der Zahlung. */
  function saveEuro() {
    if (euroCents === undefined) {
      setSaved(false);
      return setError('Betrag in Euro: Bitte so eingeben, zum Beispiel 119,00.');
    }
    const cents = euroCents;
    // „Gespeichert." zeigt die Seite nur, wenn sonst nichts offen ist (siehe unten).
    run([() => actions.setInboundEuroAmount(invoice.id, cents)], () => setSaved(true));
  }

  /** Konto wählen. */
  function chooseAccount(value: string) {
    if (value === NEW_ACCOUNT) return setDialog('account');
    assignAccount(value);
  }

  /**
   * Die Kontowahl gilt sofort, wie auf dem Stapel und in den Konten; auch wer danach
   * zurückgeht, hat sie. Geht es schief, steht wieder das vorige Konto da.
   */
  function assignAccount(value: string) {
    const before = accountId;
    setAccountId(value);
    setAccountChosen(true);
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await actions.assignInboundAccount(invoice.id, value || null);
      if (result.ok) return;
      setAccountId(before);
      setAccountChosen(accountChosen);
      setError(result.error);
    });
  }

  // Die Action hat schon neu geladen; die Liste kommt frisch.
  const backToList = () => router.push(paths.inbound);

  /**
   * Gutschrift oder Korrekturrechnung mit negativem Betrag: Das Geld kommt herein,
   * also „Geld ist angekommen" statt „Ist bezahlt". Folgt der Wahl „Art" im Feld.
   */
  const credit = docType === 'credit' || (invoice.grossCents !== null && invoice.grossCents < 0);
  // Lastschrift: nur bei einer Rechnung, nie bei einer Gutschrift.
  const debit =
    !!invoice.directDebit && invoice.docType === 'invoice' && !invoice.selfBilled && !credit;
  const canDebit =
    open &&
    !invoice.directDebit &&
    invoice.docType === 'invoice' &&
    docType === 'invoice' &&
    !invoice.selfBilled &&
    !credit;
  /**
   * „Bar oder mit Karte" zahlt am Tag des Belegs (wie „Ja, gleich bezahlt" auf dem
   * Stapel): nur beim ersten Mal und mit dem Datum, das gerade im Feld steht. Wer
   * schon „Noch nicht bezahlt" gesagt hat, zahlt später; dort steht heute vorn.
   */
  const cashDay =
    invoice.status === 'new' &&
    !debit &&
    !credit &&
    isIsoDate(invoiceDate) &&
    invoiceDate <= view.today
      ? invoiceDate
      : null;
  // Der Vorschlag für einen bezahlten Beleg ohne Konto, solange sie noch nichts gewählt hat.
  const suggested =
    invoice.status === 'paid' && needsAccount && !invoice.accountId && !accountId
      ? accounts.find((account) => account.id === view.suggestedAccountId)
      : undefined;
  const debitButton = (
    <button
      type="button"
      className="btn-secondary tx1-btn-lg"
      disabled={pending}
      onClick={() => withSave(() => actions.setInboundDirectDebit(invoice.id))}
    >
      <Landmark className="h-4 w-4" aria-hidden />
      Wird abgebucht
    </button>
  );

  return (
    <div className="tx1-page">
      <Link
        href={paths.inbound}
        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Belege
      </Link>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="tx1-h1 min-w-0 break-words">
          {invoice.supplierName ||
            (invoice.format === 'text' ? 'E-Mail ohne Anhang' : 'Neue Rechnung')}
        </h1>
        {/* Eine offene Gutschrift an den Betrieb ist nicht „zu bezahlen"; das sagt die Plakette daneben. */}
        {invoice.selfBilled && open ? null : (
          <InboundStatusBadge
            status={invoice.status}
            overdue={view.overdue}
            directDebit={debit}
            credit={credit}
          />
        )}
        <span className="badge-gray inline-flex items-center gap-1">
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {invoice.selfBilled
            ? invoice.docType === 'credit'
              ? 'Gutschrift an Sie'
              : 'Korrektur einer Gutschrift an Sie'
            : invoice.docType === 'credit'
              ? 'Gutschrift'
              : FORMAT_LABEL[invoice.format]}
        </span>
        {businessUnits.length > 1 ? <UnitBadge unit={unit} /> : null}
      </div>
      <p className="tx1-lead">
        {invoice.source === 'mail' && invoice.mail
          ? `Weitergeleitet von ${invoice.mail.from || 'unbekannt'} am ${fmtDate(dayInGermany(invoice.receivedAt))}${
              invoice.mail.subject ? ` · „${invoice.mail.subject}"` : ''
            }`
          : `Hochgeladen am ${fmtDate(dayInGermany(invoice.receivedAt))}`}
      </p>

      {invoice.handedOver ? (
        <div className="alert-info mt-4 flex flex-wrap items-center gap-3" role="status">
          <span className="min-w-0 flex-1">
            Abgegeben am {fmtDate(dayInGermany(invoice.handedOver.at))}: Um diesen Beleg kümmert
            sich {advisorLabel}. {product} fragt auf dem Stapel nicht mehr danach.
          </span>
          <button
            type="button"
            className="btn-secondary"
            disabled={pending}
            onClick={() => run([() => actions.takeBackInbound(invoice.id)])}
          >
            Zurückholen
          </button>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
        {/* Die Rechnung selbst ------------------------------------------------ */}
        <section className="min-w-0">
          {preview?.type === 'pdf' ? (
            <>
              <iframe
                // Ohne die Seitenleiste der PDF-Anzeige bleibt mehr Platz für die Rechnung.
                src={`${paths.inboundFile(invoice.id, preview.id)}#navpanes=0&view=FitH`}
                title="Die Rechnung"
                className="card hidden h-[78vh] w-full md:block"
              />
              {/* Am Handy zeigt der Browser PDFs nicht eingebettet an. */}
              <a
                href={paths.inboundFile(invoice.id, preview.id)}
                target="_blank"
                rel="noreferrer"
                className="btn-primary tx1-btn-lg w-full md:hidden"
              >
                <ExternalLink className="h-4 w-4" aria-hidden />
                Rechnung ansehen
              </a>
            </>
          ) : preview && isImage(preview) ? (
            <a
              href={paths.inboundFile(invoice.id, preview.id)}
              target="_blank"
              rel="noreferrer"
              className="card block overflow-hidden"
              title="In voller Größe öffnen"
            >
              <img
                src={paths.inboundFile(invoice.id, preview.id)}
                alt="Foto der Rechnung"
                className="max-h-[78vh] w-full object-contain"
              />
            </a>
          ) : preview ? (
            // Ohne `card`: Deren Fläche wird im Modus „Modern" dunkel, die Schrift der E-Mail bleibt schwarz.
            <iframe
              src={paths.inboundFile(invoice.id, preview.id)}
              title="Text der E-Mail"
              className="tx1-mailframe h-[50vh] w-full"
            />
          ) : (
            <div className="card p-5 text-sm text-muted">
              Diese E-Rechnung besteht nur aus Daten und hat kein Bild. Was darin steht, sehen Sie
              bei den Angaben.
            </div>
          )}

          <div className="card mt-4 overflow-hidden">
            <div className="card-header">
              <h2 className="tx1-section-title">{files.length === 1 ? 'Datei' : 'Dateien'}</h2>
            </div>
            <ul className="divide-y divide-border-subtle">
              {files.map((file) => (
                <li key={file.id} className="tx1-row-body px-[18px] py-3">
                  <span className="tx1-row-text">
                    <span className="block text-sm font-medium text-primary">{file.fileName}</span>
                    <span className="block text-xs text-muted">
                      {file.role === 'attachment' ? 'Anlage · ' : ''}
                      {fileSize(file.size)}
                    </span>
                  </span>
                  <span className="flex gap-3">
                    <a
                      href={paths.inboundFile(invoice.id, file.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary"
                      aria-label={`${file.fileName} öffnen`}
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden />
                      <span className="hidden sm:inline">Öffnen</span>
                    </a>
                    <a
                      href={paths.inboundFile(invoice.id, file.id, true)}
                      className="btn-secondary"
                      aria-label={`${file.fileName} sichern`}
                    >
                      <Download className="h-4 w-4" aria-hidden />
                      <span className="hidden sm:inline">Sichern</span>
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Angaben und Schritte ----------------------------------------------- */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          {view.findings.length > 0 ? (
            <div className="card px-4 py-1">
              {view.findings.map((finding) =>
                // Ein doppelter Beleg nennt den anderen: zum Vergleichen gleich daneben.
                finding.refId && finding.ruleId.startsWith('TX1-EIN-002') ? (
                  <div key={`${finding.ruleId}${finding.refId}`} className="tx1-check">
                    <LevelIcon level={finding.level} />
                    <div className="min-w-0 flex-1">
                      <p className="tx1-check-text">{finding.message}</p>
                      {finding.hint ? <p className="tx1-check-hint">{finding.hint}</p> : null}
                      <Link href={paths.inboundItem(finding.refId)} className="tx1-ask-link">
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        Anderen Beleg ansehen
                      </Link>
                    </div>
                  </div>
                ) : (
                  <FindingRow key={`${finding.ruleId}${finding.refId ?? ''}`} finding={finding} />
                ),
              )}
            </div>
          ) : null}

          <div className="card p-4 sm:p-5">
            <h2 className="tx1-section-title">Angaben zur Rechnung</h2>

            {invoice.extracted ? (
              <>
                <p className="mb-2 mt-1 text-xs text-muted">
                  {fillName || fillDate || fillGross
                    ? 'Aus der E-Rechnung gelesen. Was darin fehlt, tragen Sie unten ein; der Rest steht fest.'
                    : 'Aus der E-Rechnung gelesen. Diese Angaben stehen fest.'}
                </p>
                <dl className="divide-y divide-border-subtle">
                  {!fillName ? <Row label="Von">{invoice.supplierName || '—'}</Row> : null}
                  <Row label="Rechnungsnummer">{invoice.invoiceNumber || '—'}</Row>
                  {!fillDate ? (
                    <Row label="Datum">
                      {invoice.invoiceDate ? fmtDate(invoice.invoiceDate) : '—'}
                    </Row>
                  ) : null}
                  {invoice.dueDate ? <Row label="Fällig am">{fmtDate(invoice.dueDate)}</Row> : null}
                  {invoice.netCents !== null ? (
                    <Row label="Netto">{money(invoice.netCents)}</Row>
                  ) : null}
                  {(invoice.vatGroups ?? []).map((group) => (
                    <Row
                      key={`${group.category}-${group.ratePercent}`}
                      label={`Umsatzsteuer ${String(group.ratePercent).replace('.', ',')} %`}
                    >
                      {money(group.vatCents)}
                    </Row>
                  ))}
                  {!fillGross ? (
                    <Row
                      label={invoice.docType === 'credit' ? 'Gutschrift über' : 'Rechnungsbetrag'}
                    >
                      <span className="text-[15px] font-bold">
                        {invoice.grossCents !== null ? money(invoice.grossCents) : '—'}
                      </span>
                    </Row>
                  ) : null}
                  {invoice.payableCents !== undefined ? (
                    <Row
                      label={
                        credit
                          ? invoice.selfBilled
                            ? 'Geld an Sie'
                            : 'Kommt zurück'
                          : 'Noch zu zahlen'
                      }
                    >
                      {credit ? money(invoice.payableCents) : transfer}
                    </Row>
                  ) : null}
                  {invoice.currency !== 'EUR' ? (
                    <Row label="Währung">{invoice.currency}</Row>
                  ) : null}
                  {invoice.iban ? <Row label="IBAN">{invoice.iban}</Row> : null}
                </dl>
              </>
            ) : reading ? (
              <p className="alert-info-sm mb-2 mt-1" role="status">
                {tooLong
                  ? 'Das Lesen dauert länger als sonst. Tragen Sie die Angaben selbst ein, oder laden Sie die Seite später neu.'
                  : `${product} liest den Beleg gerade. Was es findet, steht gleich hier. Was Sie selbst eintragen, bleibt stehen.`}
              </p>
            ) : invoice.machineRead ? (
              <p className="mb-2 mt-1 text-xs text-muted">
                Von {product} gelesen. Bitte kurz mit dem Beleg vergleichen; die Angaben lassen sich
                ändern.
              </p>
            ) : null}

            <div className="mt-3 space-y-3">
              {businessUnits.length > 1 ? (
                <Field label="Für welchen Betrieb?">
                  <select
                    className="input"
                    value={unitId}
                    disabled={!open}
                    onChange={(event) => change({ unitId: event.target.value })}
                  >
                    <option value="">Bitte wählen</option>
                    {businessUnits.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}

              {invoice.status !== 'rejected' && needsAccount ? (
                <Field
                  label="In welches Konto?"
                  hint={
                    open && !invoice.accountId && accountId && accountId === view.suggestedAccountId
                      ? 'Vorschlag: wie bei der letzten Rechnung dieses Lieferanten.'
                      : accounts.find((account) => account.id === accountId)?.note
                  }
                >
                  <select
                    className="input"
                    value={accountId}
                    disabled={pending}
                    onChange={(event) => chooseAccount(event.target.value)}
                  >
                    <option value="">Noch kein Konto</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.name}
                      </option>
                    ))}
                    {!view.lockAccounts ? (
                      <option value={NEW_ACCOUNT}>＋ Neues Konto …</option>
                    ) : null}
                  </select>
                </Field>
              ) : null}
              {/* Bezahlt, aber ohne Konto: Der Vorschlag gilt erst mit einem Tipp darauf. */}
              {suggested ? (
                <button
                  type="button"
                  className="tx1-answer is-suggested w-full"
                  disabled={pending}
                  onClick={() => assignAccount(suggested.id)}
                >
                  <FolderOpen className="h-5 w-5 shrink-0" aria-hidden />
                  <span className="min-w-0">
                    <span className="tx1-answer-title">In „{suggested.name}" legen</span>
                    <span className="tx1-answer-sub">Wie beim letzten Mal</span>
                  </span>
                </button>
              ) : null}

              {!invoice.extracted ? (
                <>
                  <Field label="Von wem ist die Rechnung?">
                    <input
                      className="input"
                      value={supplierName}
                      disabled={!editable}
                      onChange={(event) => change({ supplierName: event.target.value })}
                      placeholder="z. B. Tierarztpraxis Beispiel"
                      maxLength={200}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Betrag">
                      <input
                        className="input"
                        inputMode="decimal"
                        value={gross}
                        disabled={!editable}
                        onChange={(event) => change({ gross: event.target.value })}
                        placeholder="0,00"
                      />
                    </Field>
                    <Field label="darin Umsatzsteuer" hint="Freiwillig">
                      <input
                        className="input"
                        inputMode="decimal"
                        value={vat}
                        disabled={!editable}
                        onChange={(event) => change({ vat: event.target.value })}
                        placeholder="0,00"
                      />
                    </Field>
                    <Field label="Rechnungsdatum">
                      <input
                        className="input"
                        type="date"
                        value={invoiceDate}
                        max={view.today}
                        disabled={!editable}
                        onChange={(event) => change({ invoiceDate: event.target.value })}
                      />
                    </Field>
                    <Field label="Fällig am">
                      <input
                        className="input"
                        type="date"
                        value={dueDate}
                        disabled={!editable}
                        onChange={(event) => change({ dueDate: event.target.value })}
                      />
                    </Field>
                  </div>
                  <Field label="Rechnungsnummer" hint="Freiwillig, etwa bei einem Kassenbon">
                    <input
                      className="input"
                      value={invoiceNumber}
                      disabled={!editable}
                      onChange={(event) => change({ invoiceNumber: event.target.value })}
                      maxLength={80}
                    />
                  </Field>
                  <Field label="IBAN des Empfängers" hint="Freiwillig">
                    <input
                      className="input"
                      value={iban}
                      disabled={!editable}
                      onChange={(event) => change({ iban: event.target.value })}
                      maxLength={42}
                      autoCapitalize="characters"
                    />
                  </Field>
                  {editable ? (
                    <Segmented
                      label="Art"
                      value={docType}
                      onChange={(value) => change({ docType: value })}
                      options={[
                        { value: 'invoice', label: 'Rechnung' },
                        { value: 'credit', label: 'Gutschrift' },
                      ]}
                    />
                  ) : null}
                </>
              ) : (
                <>
                  {/* Was in der E-Rechnung fehlt, wird nachgetragen; der Rest kommt aus der XML. */}
                  {fillName ? (
                    <Field label="Von wem ist die Rechnung?" hint="Steht nicht in der E-Rechnung">
                      <input
                        className="input"
                        value={supplierName}
                        onChange={(event) => change({ supplierName: event.target.value })}
                        maxLength={200}
                      />
                    </Field>
                  ) : null}
                  {fillDate || fillGross ? (
                    <div className="grid grid-cols-2 gap-3">
                      {fillGross ? (
                        <Field
                          label={
                            foreign
                              ? `Betrag in ${invoice.currency.trim().toUpperCase()}`
                              : 'Betrag'
                          }
                          hint="Steht nicht in der E-Rechnung"
                        >
                          <input
                            className="input"
                            inputMode="decimal"
                            value={gross}
                            onChange={(event) => change({ gross: event.target.value })}
                            placeholder="0,00"
                          />
                        </Field>
                      ) : null}
                      {fillDate ? (
                        <Field label="Rechnungsdatum" hint="Steht nicht in der E-Rechnung">
                          <input
                            className="input"
                            type="date"
                            value={invoiceDate}
                            max={view.today}
                            onChange={(event) => change({ invoiceDate: event.target.value })}
                          />
                        </Field>
                      ) : null}
                    </div>
                  ) : null}
                  {!invoice.dueDate && open ? (
                    <Field label="Fällig am" hint="Steht nicht in der E-Rechnung">
                      <input
                        className="input"
                        type="date"
                        value={dueDate}
                        onChange={(event) => change({ dueDate: event.target.value })}
                      />
                    </Field>
                  ) : null}
                </>
              )}

              {/* Fremde Währung: Erst der Betrag in Euro zählt; er steht auf dem Kontoauszug, auch nach der Zahlung. */}
              {foreign && invoice.status !== 'rejected' ? (
                <div>
                  <div className="flex items-end gap-2">
                    <Field label="Betrag in Euro (laut Kontoauszug)" className="min-w-0 flex-1">
                      <input
                        className="input"
                        inputMode="decimal"
                        value={euro}
                        disabled={pending}
                        onChange={(event) => {
                          setEuro(event.target.value);
                          setSaved(false);
                        }}
                        placeholder="0,00"
                      />
                    </Field>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={pending}
                      onClick={saveEuro}
                    >
                      Speichern
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Erst damit zählt der Beleg in Summen und Konten.
                  </p>
                </div>
              ) : null}

              <Field label="Notiz" hint="Wofür war das? Hilft später beim Zuordnen.">
                <textarea
                  className="input min-h-[4.5rem]"
                  value={note}
                  disabled={!open}
                  onChange={(event) => change({ note: event.target.value })}
                  maxLength={1000}
                />
              </Field>
            </div>

            {invoice.status === 'paid' && invoice.paidAt ? (
              <p className="alert-success-sm mt-4">
                {/* Stammt die Zahlung vom Kontoauszug, steht das dabei: Zurücknehmen löst dann auch die Buchung. */}
                {bankDay === invoice.paidAt
                  ? `${credit ? 'Geld kam laut Kontoauszug am' : 'Bezahlt laut Kontoauszug vom'} ${fmtDate(bankDay)}.`
                  : `${credit ? 'Geld kam am' : 'Bezahlt am'} ${fmtDate(invoice.paidAt)}.${
                      bankDay
                        ? ` Auf dem Kontoauszug steht die Buchung vom ${fmtDate(bankDay)}.`
                        : ''
                    }`}
              </p>
            ) : null}
            {/* „Gespeichert." verdeckt nie, was noch offen ist, etwa nach „Speichern" beim Betrag in Euro. */}
            {(dirty && open) || euroDirty ? (
              <p className="mt-4 text-xs text-muted">Noch nicht gespeichert.</p>
            ) : saved ? (
              <p role="status" className="alert-success-sm mt-4">
                Gespeichert.
              </p>
            ) : null}
            <div className="mt-3">
              <ErrorNote message={error} />
            </div>

            {/* Lastschrift: Sie überweist nichts; zurücknehmen geht jederzeit, solange offen. */}
            {open && debit ? (
              <div className="alert-info-sm mt-4 flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  Wird per Lastschrift abgebucht
                  {invoice.dueDate ? `, am ${fmtDate(invoice.dueDate)}` : ''}.
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={pending}
                  onClick={() => run([() => actions.setInboundDirectDebit(invoice.id, false)])}
                >
                  Doch selbst überweisen
                </button>
              </div>
            ) : null}

            {partPaid ? <p className="alert-info-sm mt-4">{partPaid}</p> : null}

            {/* Die Schritte, je nach Stand ---------------------------------- */}
            <div className="mt-4 grid gap-2">
              {invoice.status === 'new' ? (
                <>
                  <button
                    type="button"
                    className="btn-primary tx1-btn-lg"
                    disabled={pending}
                    onClick={() => setDialog('pay')}
                  >
                    <Banknote className="h-4 w-4" aria-hidden />
                    {debit ? 'Ist abgebucht' : credit ? 'Geld ist angekommen' : 'Ist bezahlt'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary tx1-btn-lg"
                    disabled={pending}
                    onClick={() => withSave(() => actions.checkInbound(invoice.id))}
                  >
                    <Clock3 className="h-4 w-4" aria-hidden />
                    {debit
                      ? 'Noch nicht abgebucht'
                      : credit
                        ? 'Geld kommt noch'
                        : 'Noch nicht bezahlt'}
                  </button>
                  {canDebit ? debitButton : null}
                  <button
                    type="button"
                    className="btn-secondary tx1-btn-lg"
                    disabled={pending}
                    onClick={save}
                  >
                    Nur speichern
                  </button>
                </>
              ) : null}

              {invoice.status === 'checked' ? (
                <>
                  <button
                    type="button"
                    className="btn-primary tx1-btn-lg"
                    disabled={pending}
                    onClick={() => setDialog('pay')}
                  >
                    <Banknote className="h-4 w-4" aria-hidden />
                    {debit ? 'Ist abgebucht' : credit ? 'Geld ist angekommen' : 'Ist bezahlt'}
                  </button>
                  {canDebit ? debitButton : null}
                  <button
                    type="button"
                    className="btn-secondary tx1-btn-lg"
                    disabled={pending}
                    onClick={save}
                  >
                    Änderungen speichern
                  </button>
                </>
              ) : null}

              {invoice.status === 'paid' ? (
                <>
                  <button
                    type="button"
                    className="btn-secondary tx1-btn-lg"
                    disabled={pending}
                    onClick={() => run([() => actions.unmarkInboundPaid(invoice.id)])}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden />
                    {credit ? 'Geldeingang zurücknehmen' : 'Zahlung zurücknehmen'}
                  </button>
                  {bankDay ? (
                    <p className="text-xs text-muted">
                      Die Buchung vom Konto steht danach wieder als Frage da.
                    </p>
                  ) : null}
                </>
              ) : null}

              {/* Auch „bezahlt, aber ohne Konto" lässt sich abgeben; Abgegebenes holt das Banner oben zurück. */}
              {inboundCanHandOver(invoice) ? (
                <button
                  type="button"
                  className="btn-secondary tx1-btn-lg"
                  disabled={pending}
                  // Wie auf dem Stapel: Abgeben ordnet nichts zu, auch nicht den Vorschlag.
                  onClick={() =>
                    withSave(() => actions.handOverInbound(invoice.id), backToList, {
                      suggestion: false,
                    })
                  }
                >
                  <LifeBuoy className="h-4 w-4" aria-hidden />
                  Weiß ich nicht: an {advisorLabel} abgeben
                </button>
              ) : null}

              {open ? (
                <button
                  type="button"
                  className="btn-secondary tx1-btn-lg"
                  disabled={pending}
                  onClick={() => run([() => actions.rejectInbound(invoice.id)], backToList)}
                >
                  <XCircle className="h-4 w-4" aria-hidden />
                  Aussortieren, gehört nicht hierher
                </button>
              ) : null}

              {invoice.status === 'rejected' ? (
                <>
                  <button
                    type="button"
                    className="btn-primary tx1-btn-lg"
                    disabled={pending}
                    onClick={() => run([() => actions.restoreInbound(invoice.id)])}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden />
                    Zurückholen
                  </button>
                  {canDelete ? (
                    <button
                      type="button"
                      className="btn-secondary tx1-btn-lg !text-red-700 dark:!text-red-300"
                      disabled={pending}
                      onClick={() => setDialog('delete')}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Endgültig löschen
                    </button>
                  ) : (
                    <p className="text-xs text-muted">
                      Aussortiertes bleibt gespeichert. Endgültig löschen kann es {advisorLabel}.
                    </p>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </aside>
      </div>

      {dialog === 'account' ? (
        <AccountDialog
          open
          onClose={() => setDialog(null)}
          existing={accounts.map((account) => account.name)}
          save={actions.saveAccount}
          onSaved={(created) => {
            setAccounts((current) => [
              ...current,
              { ...created, origin: 'user', sortOrder: current.length + 1, createdAt: '' },
            ]);
            setDialog(null);
            assignAccount(created.id);
          }}
        />
      ) : null}

      <Dialog
        open={dialog === 'pay'}
        onClose={() => setDialog(null)}
        title={
          debit
            ? 'Wann wurde abgebucht?'
            : credit
              ? 'An welchem Tag kam das Geld?'
              : cashDay
                ? 'Wie wurde bezahlt?'
                : 'Wann wurde bezahlt?'
        }
      >
        {/* Wie „Ja, gleich bezahlt" auf dem Stapel: ein Tipp, und der Tag des Belegs gilt. */}
        {cashDay ? (
          <>
            <button
              type="button"
              className="tx1-answer w-full"
              disabled={pending}
              onClick={() => withSave(() => actions.markInboundPaid(invoice.id, cashDay))}
            >
              <Banknote className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="tx1-answer-title">Bar oder mit Karte</span>
                <span className="tx1-answer-sub">Am {fmtDate(cashDay)}, dem Tag des Belegs</span>
              </span>
            </button>
            <p className="mb-2 mt-5 text-sm font-semibold text-primary">Oder überwiesen:</p>
          </>
        ) : null}
        <Field
          label={
            debit
              ? 'Tag der Abbuchung'
              : credit
                ? 'Tag des Geldeingangs'
                : cashDay
                  ? 'Tag der Überweisung'
                  : 'Tag der Zahlung'
          }
          hint={
            debit || credit || cashDay
              ? 'Der Tag auf dem Kontoauszug.'
              : 'Bar oder mit Karte: der Tag des Belegs. Überwiesen: der Tag auf dem Kontoauszug.'
          }
        >
          <input
            className="input"
            type="date"
            value={paidAt}
            max={view.today}
            onChange={(event) => setPaidAt(event.target.value)}
          />
        </Field>
        {/* Bei einer Gutschrift überweist sie nichts; die IBAN darin ist nicht ihr Ziel. */}
        {invoice.iban && !debit && !credit ? (
          <p className="mt-3 text-sm text-muted">
            Überwiesen an <strong className="text-primary">{invoice.iban}</strong>
            {transfer ? (
              <>
                {' '}
                über <strong className="text-primary">{transfer}</strong>
              </>
            ) : null}
            ?
          </p>
        ) : null}
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setDialog(null)}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={pending || !paidAt}
            onClick={() => withSave(() => actions.markInboundPaid(invoice.id, paidAt))}
          >
            {credit ? 'Geldeingang vermerken' : 'Als bezahlt vermerken'}
          </button>
        </div>
      </Dialog>

      <Dialog open={dialog === 'delete'} onClose={() => setDialog(null)} title="Endgültig löschen?">
        <p className="text-sm text-muted">
          Der Beleg und seine {files.length === 1 ? 'Datei' : 'Dateien'} werden gelöscht. Das lässt
          sich nicht rückgängig machen. Im Protokoll bleibt vermerkt, dass gelöscht wurde.
        </p>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setDialog(null)}>
            Abbrechen
          </button>
          <button
            type="button"
            className="btn-danger-outline"
            disabled={pending}
            onClick={() => run([() => actions.deleteInbound(invoice.id)], backToList)}
          >
            Löschen
          </button>
        </div>
      </Dialog>
    </div>
  );
}
