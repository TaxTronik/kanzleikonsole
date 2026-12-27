'use client';

import {
  AlertTriangle,
  Camera,
  Check,
  ChevronRight,
  Copy,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Inbox,
  Mail,
  RefreshCw,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import type { AssignmentList, InboundOverview, InboundSummary } from '@taxone/core';
import {
  addDays,
  dayInGermany,
  fmtDate,
  fmtEUR,
  fmtInboundAmount,
  timeInGermany,
  LIST_PAGE,
  type InboundFormat,
  type InboundState,
  type InboundStatus,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { AssignmentView } from './assignment-view';
import { BankFetch, BankQuestions, type BankListProp } from './bank-view';
import { Empty, ErrorNote, Segmented, UnitBadge } from './bits';
import { useTaxone } from './config';
import { bankSummary, uploadSummary, type UploadResult } from './inbound-upload';
import { inboundRestText } from './money-text';
import { PageIntro } from './onboarding';
import { useFileDrop, useInboundUploads } from './use-file-drop';

/** Was die Host-Anwendung über ihr Postfach weiß. `null`: Sie holt keines ab. */
export interface InboundMailbox {
  /** Die Adresse zum Weiterleiten; `null`, solange das Postfach nicht eingerichtet ist. */
  address: string | null;
  configured: boolean;
  /**
   * Zeitpunkt und Ergebnis des letzten Abrufs. Mit `ok` sagt `error`, dass der
   * Abruf unterwegs abbrach; `failed`: E-Mails, die nur als Hinweis bei den
   * Belegen stehen; `more`: Weitere E-Mails kommen beim nächsten Abruf.
   */
  last: { at: string; ok: boolean; error?: string; failed?: number; more?: boolean } | null;
}

/** Was nicht ganz abgeholt wurde, als Satz mit führendem Leerzeichen; sonst leer. */
function mailNotFetchedText(failed: number | undefined): string {
  if (!failed || failed <= 0) return '';
  return failed === 1
    ? ' Eine E-Mail ließ sich nicht abholen; sie steht als Hinweis bei den Belegen.'
    : ` ${failed} E-Mails ließen sich nicht abholen; sie stehen als Hinweis bei den Belegen.`;
}

const MAIL_MORE = ' Weitere E-Mails kommen beim nächsten Abruf.';

export const FORMAT_ICON: Record<InboundFormat, LucideIcon> = {
  einvoice: FileCheck2,
  pdf: FileText,
  image: ImageIcon,
  text: Mail,
};

export const FORMAT_LABEL: Record<InboundFormat, string> = {
  einvoice: 'E-Rechnung',
  pdf: 'PDF',
  image: 'Foto',
  text: 'E-Mail',
};

/**
 * Stand eines Belegs als Plakette. Was offen ist, aber nicht überwiesen werden
 * muss, heißt nicht „Zu bezahlen": Eine Lastschrift zieht der Lieferant ein,
 * eine Gutschrift (auch an den Betrieb) bringt Geld herein.
 */
export function InboundStatusBadge({
  status,
  overdue,
  directDebit = false,
  selfBilled = false,
  docType = 'credit',
  credit = false,
}: {
  status: InboundStatus;
  overdue: boolean;
  directDebit?: boolean;
  selfBilled?: boolean;
  /** Art des Belegs: Bei `selfBilled` ist 'invoice' die Korrektur zu einer Gutschrift an den Betrieb. */
  docType?: 'invoice' | 'credit';
  /** Gutschrift oder Korrektur mit negativem Betrag: Das Geld kommt herein. */
  credit?: boolean;
}) {
  if (status === 'paid') return <span className="badge-green">Bezahlt</span>;
  if (status === 'rejected') return <span className="badge-gray">Aussortiert</span>;
  if (overdue) return <span className="badge-red">Überfällig</span>;
  if (selfBilled) {
    return (
      <span className="badge-gray">
        {docType === 'credit' ? 'Gutschrift an Sie' : 'Korrektur einer Gutschrift an Sie'}
      </span>
    );
  }
  if (credit && status === 'checked') return <span className="badge-gray">Geld kommt noch</span>;
  if (directDebit) return <span className="badge-gray">Wird abgebucht</span>;
  return status === 'checked' ? (
    <span className="badge-yellow">Zu bezahlen</span>
  ) : (
    <span className="badge-brand">Neu</span>
  );
}

/**
 * `open`: alles, was noch nicht bezahlt ist. „Abgegeben" ist kein Stand, sondern
 * eine Sicht: was bei der betreuenden Stelle liegt.
 */
export type InboundTab = 'open' | 'paid' | 'rejected' | 'handed';
type Tab = InboundTab;

/** Der Reiter im Fachkern. */
const STATE: Record<Tab, InboundState> = {
  open: 'open',
  paid: 'paid',
  rejected: 'rejected',
  handed: 'handedOver',
};

/** Was die Seite für einen Reiter schon mitbringt: alles Offene, vom Rest die neuesten. */
const inTab = (item: InboundSummary, tab: Tab): boolean =>
  tab === 'handed'
    ? item.handedOver && item.status !== 'rejected'
    : tab === 'open'
      ? item.status === 'new' || item.status === 'checked'
      : item.status === tab;

/** So viele Belege hat ein Reiter insgesamt. */
export const inboundTabTotal = (
  { counts, handedOverCount }: Pick<InboundOverview, 'counts' | 'handedOverCount'>,
  tab: Tab,
): number =>
  tab === 'handed' ? handedOverCount : tab === 'open' ? counts.new + counts.checked : counts[tab];

/**
 * Die Belege eines Reiters: die der Seite und die nachgeladenen dahinter, jeder
 * einmal. Von jenen sind es nur die neuesten der Reihe nach (`total`-Zahl): Ein
 * abgegebener offener Beleg kommt mit dem Offenen, auch wenn er alt ist, und
 * stünde sonst vor jüngeren, die noch fehlen.
 */
export function inboundTabItems(
  overview: Pick<InboundOverview, 'items' | 'counts' | 'handedOverCount'>,
  tab: Tab,
  more: readonly InboundSummary[],
): InboundSummary[] {
  const here = overview.items.filter((item) => inTab(item, tab));
  const first = here.length < inboundTabTotal(overview, tab) ? here.slice(0, LIST_PAGE) : here;
  const known = new Set(first.map((item) => item.id));
  return [...first, ...more.filter((item) => !known.has(item.id))];
}

const EMPTY: Record<Tab, { title: string; text: string }> = {
  open: {
    title: 'Nichts Offenes',
    text: 'Werfen Sie einen Beleg hinein: fotografieren, hochladen oder die E-Mail weiterleiten.',
  },
  paid: { title: 'Noch nichts bezahlt', text: 'Bezahlte Rechnungen finden Sie hier wieder.' },
  rejected: { title: 'Nichts aussortiert', text: 'Hier landet, was keine Rechnung an Sie ist.' },
  handed: {
    title: 'Nichts abgegeben',
    text: 'Was Sie abgeben, steht hier, bis es erledigt ist.',
  },
};

/** Beschriftung eines Reiters; die Zahl steht nur dort, wo Platz ist (oben stehen die Kennzahlen). */
function tabLabel(text: string, count: number): ReactNode {
  return count > 0 ? (
    <>
      {text}
      <span className="hidden min-[430px]:inline"> ({count})</span>
    </>
  ) : (
    text
  );
}

/** „vor 3 Min.", „um 14:05 Uhr", „gestern um 23:10 Uhr", sonst das Datum; immer in deutscher Zeit. */
function fetchedText(at: string): string {
  const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) return `vor ${minutes} Min.`;
  const time = timeInGermany(at);
  const day = dayInGermany(at);
  const today = dayInGermany(new Date());
  if (day === today) return `um ${time} Uhr`;
  if (day === addDays(today, -1)) return `gestern um ${time} Uhr`;
  return `am ${fmtDate(day)}`;
}

function InboundRow({ item, overview }: { item: InboundSummary; overview: InboundOverview }) {
  const { paths } = useTaxone();
  const Icon = FORMAT_ICON[item.format];
  const unit = overview.businessUnits.find((entry) => entry.id === item.businessUnitId);
  const sub = [
    item.invoiceNumber,
    item.invoiceDate
      ? fmtDate(item.invoiceDate)
      : `eingegangen ${fmtDate(dayInGermany(item.receivedAt))}`,
    item.status !== 'paid' && item.dueDate ? `fällig ${fmtDate(item.dueDate)}` : '',
    item.handedOver ? 'abgegeben' : '',
  ].filter(Boolean);
  const sign = item.docType === 'credit' ? '−' : '';
  const currency = item.currency.trim().toUpperCase();
  const foreign = currency !== '' && currency !== 'EUR';
  return (
    <Link href={paths.inboundItem(item.id)} className="tx1-row">
      <span className="avatar" aria-hidden>
        <Icon className="h-4 w-4" />
      </span>
      <span className="tx1-row-body">
        <span className="tx1-row-text">
          <span className="tx1-row-title flex items-center gap-2">
            <span className="min-w-0">
              {item.supplierName ||
                // Eine E-Mail ohne Anhang erkennt man am Betreff, nicht an „nachricht.txt".
                (item.format === 'text'
                  ? item.mailSubject || 'E-Mail ohne Anhang'
                  : item.fileName) ||
                'Noch ohne Angaben'}
            </span>
            {item.warnings > 0 ? (
              <AlertTriangle
                className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                aria-label="Bitte genau ansehen"
              />
            ) : null}
          </span>
          <span className="tx1-row-sub block">{sub.join(' · ')}</span>
        </span>
        {overview.businessUnits.length > 1 ? (
          <span className="hidden sm:inline-flex">
            <UnitBadge unit={unit} />
          </span>
        ) : null}
        <span className="text-right">
          <span className="tx1-amount block">
            {item.grossCents !== null
              ? `${sign}${fmtInboundAmount(item.grossCents, item.currency)}`
              : '—'}
          </span>
          {/* Fremde Währung: darunter klein der eingetragene Betrag in Euro. */}
          {foreign && item.euroCents !== undefined ? (
            <span className="block text-xs text-muted">
              {/* Wie im Kern: Eine Korrekturrechnung mit negativem Betrag ist es auch in Euro. */}
              {`${sign}${fmtEUR(item.grossCents !== null && item.grossCents < 0 ? -Math.abs(item.euroCents) : item.euroCents)}`}
            </span>
          ) : null}
          {/* Mit Teilzahlungen vom Konto: was davon noch zu zahlen ist. */}
          {item.dueCents !== undefined ? (
            <span className="block text-xs text-muted">{inboundRestText(item)}</span>
          ) : null}
          <span className="mt-0.5 block">
            <InboundStatusBadge
              status={item.status}
              overdue={item.overdue}
              directDebit={item.directDebit && item.docType === 'invoice'}
              selfBilled={item.selfBilled}
              docType={item.docType}
              credit={
                item.docType === 'credit' || (item.grossCents !== null && item.grossCents < 0)
              }
            />
          </span>
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}

/**
 * Seite „Belege": ein Stapel für alles, was andere schicken. Oben die Wege
 * herein (weiterleiten, fotografieren, hochladen), dann der oberste Beleg mit
 * seiner Frage, darunter die Liste aller Belege zum Wiederfinden.
 */
export function InboundView({
  overview,
  assignment,
  bank = null,
  bankConnections = [],
  initialId = null,
  mailbox,
  actions: hostActions,
  notice = null,
  showHandedOver = false,
}: {
  overview: InboundOverview;
  /** Der Stapel: was auf Antworten wartet und was noch zu bezahlen ist. */
  assignment: AssignmentList;
  /** Fragen zum Kontoauszug; ohne Angabe zeigt die Seite keine. */
  bank?: BankListProp | null;
  /** Konten, deren Umsätze die Host-Anwendung direkt bei der Bank abrufen kann. */
  bankConnections?: readonly { id: string; label: string }[];
  /** Beleg, der oben liegen soll, etwa der gerade fotografierte. */
  initialId?: string | null;
  mailbox: InboundMailbox | null;
  actions: Pick<
    TaxoneActions,
    | 'answerBank'
    | 'undoBank'
    | 'startBankFetch'
    | 'continueBankFetch'
    | 'cancelBankFetch'
    | 'startBankFetchForm'
    | 'continueBankFetchForm'
    | 'fetchInboundMail'
    | 'assignInboundAccount'
    | 'saveAccount'
    | 'assignInboundUnit'
    | 'fillInboundBasics'
    | 'findInbound'
    | 'markInboundPaid'
    | 'checkInbound'
    | 'rejectInbound'
    | 'restoreInbound'
    | 'handOverInbound'
    | 'takeBackInbound'
    | 'setInboundDirectDebit'
    | 'setInboundEuroAmount'
  >;
  /** Meldung der Host-Anwendung, etwa nach dem Teilen vom Handy. */
  notice?: string | null;
  /** Gleich zeigen, was bei der betreuenden Stelle liegt. */
  showHandedOver?: boolean;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, advisorLabel, product } = useTaxone();
  const { counts } = overview;
  const [tab, showTab] = useState<Tab>(showHandedOver ? 'handed' : 'open');
  // Lange Listen zeichnet die Seite in Schritten; ein anderer Reiter beginnt wieder vorn.
  const [limit, setLimit] = useState(LIST_PAGE);
  // Nachgeladenes gehört zu genau diesem Stand der Seite und diesem Reiter.
  const [older, setOlder] = useState<{
    overview: InboundOverview;
    tab: Tab;
    items: InboundSummary[];
  } | null>(null);
  const [loadingMore, startMore] = useTransition();
  const setTab = (next: Tab) => {
    showTab(next);
    setLimit(LIST_PAGE);
  };
  // Ein Beleg, der gerade hier hereinkam, rückt auf dem Stapel nach oben.
  const [topId, setTopId] = useState<string | null>(initialId);
  const [message, setMessage] = useState<string | null>(notice);
  // Doppelt Hochgeladenes, dessen Beleg aussortiert ist: zum Zurückholen, nicht von selbst.
  const [setAside, setSetAside] = useState<NonNullable<UploadResult['setAside']>>([]);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [fetching, startFetch] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  // Die Seite bleibt beim Wechsel der Adresse stehen (etwa nach dem Foto über „+":
  // ?beleg=…, oder nach dem Teilen: ?geteilt=…). Was die Adresse neu sagt, gilt;
  // Antworten auf dem Stapel bleiben, wie sie sind.
  const [shownId, setShownId] = useState(initialId);
  if (shownId !== initialId) {
    setShownId(initialId);
    if (initialId) {
      setTopId(initialId);
      showTab('open');
      setLimit(LIST_PAGE);
    }
  }
  const [shownNotice, setShownNotice] = useState(notice);
  if (shownNotice !== notice) {
    setShownNotice(notice);
    setMessage(notice);
    setSetAside([]);
    if (notice) setError(null);
  }

  // Was während des Hochladens dazukommt, wartet und geht danach mit; die Meldung kommt am Ende.
  const uploads = useInboundUploads(paths.inboundUpload, (outcome) => {
    if (!outcome.ok) return setError(outcome.error);
    // Hineinwerfen genügt: kein Formular. Der neue Beleg liegt oben auf dem Stapel.
    setMessage(uploadSummary(outcome.data, product, outcome.lost));
    setSetAside(outcome.data.setAside ?? []);
    const fresh = outcome.data.created[0]?.id ?? null;
    setTopId(fresh);
    setTab('open');
    // Riss die Verbindung bei den letzten Dateien ab, bleibt die Meldung dazu stehen: Ein
    // Seitenwechsel oder Neuladen (siehe `refreshAfterAnswer`) scheiterte und nähme sie mit.
    if (outcome.lost) return;
    // Der jüngste Beleg liegt sonst ganz unten: Auf einem langen Stapel fehlte er auf der Seite.
    if (fresh && assignment.total + outcome.data.created.length > assignment.limit)
      router.replace(paths.pile(assignment.limit, fresh), { scroll: false });
    router.refresh();
  });
  const { uploading, waiting } = uploads;

  function upload(files: File[]) {
    if (files.length === 0) return;
    if (!uploading) {
      setError(null);
      setMessage(null);
      setSetAside([]);
    }
    uploads.upload(files);
  }

  // Die ganze Seite nimmt Dateien an, nicht nur die Fläche unten: Daneben öffnete der Browser sie sonst.
  const dragging = useFileDrop(upload);

  function fetchMail() {
    setError(null);
    setMessage(null);
    setSetAside([]);
    startFetch(async () => {
      const result = await actions.fetchInboundMail();
      if (!result.ok) return setError(result.error);
      const { created, mails, failed = 0, more = false } = result.data;
      // Eine nicht abholbare E-Mail steht als eigener Hinweis bei den Belegen und
      // zählt dort mit; als neue Rechnung zählt sie hier nicht.
      const fresh = Math.max(0, created - failed);
      const head =
        fresh > 0
          ? fresh === 1
            ? '1 neue Rechnung aus dem Postfach geholt.'
            : `${fresh} neue Rechnungen aus dem Postfach geholt.`
          : failed > 0
            ? ''
            : mails > 0
              ? 'Im Postfach lag nichts Neues, das eine Rechnung ist.'
              : 'Keine neue E-Mail im Postfach.';
      setMessage(`${head}${mailNotFetchedText(failed)}${more ? MAIL_MORE : ''}`.trim());
      // Die Seite lädt die Action selbst neu (siehe TaxoneActions).
      if (created > 0) setTab('open');
    });
  }

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ohne Zugriff auf die Zwischenablage bleibt die Adresse zum Abtippen stehen.
    }
  }

  const more = older?.overview === overview && older.tab === tab ? older.items : [];
  const items = inboundTabItems(overview, tab, more);
  const total = inboundTabTotal(overview, tab);

  /** Die nächsten Zeilen: aus dem, was die Seite mitbringt, sonst vom Server. */
  function showMore() {
    if (items.length >= Math.min(limit + LIST_PAGE, total)) return setLimit(limit + LIST_PAGE);
    setError(null);
    startMore(async () => {
      const result = await actions.findInbound({
        state: STATE[tab],
        businessUnitId: overview.businessUnitId,
        offset: items.length,
      });
      if (!result.ok) return setError(result.error);
      setOlder({ overview, tab, items: [...more, ...result.data.items] });
      setLimit(limit + LIST_PAGE);
    });
  }
  const openCount = counts.new + counts.checked;

  const bankBlock = bank ? (
    <BankQuestions list={bank} actions={actions} onThrowIn={() => fileInput.current?.click()} />
  ) : null;

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Belege</h1>
          <p className="tx1-lead">
            Ein Stapel für alles, was Sie reinwerfen: Rechnungen, Bons, Quittungen. {product} zeigt
            den obersten und fragt, was fehlt.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => cameraInput.current?.click()}
            disabled={uploading}
          >
            <Camera className="h-4 w-4" aria-hidden />
            Fotografieren
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            onClick={() => fileInput.current?.click()}
            disabled={uploading}
          >
            <Upload className="h-4 w-4" aria-hidden />
            {uploading ? 'Lädt hoch …' : 'Hochladen'}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept="application/pdf,application/xml,text/xml,text/csv,image/jpeg,image/png,image/webp,.pdf,.xml,.csv"
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <input
          ref={cameraInput}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
      </div>

      <PageIntro
        id="inbound"
        icon={Inbox}
        title="Ein Stapel für alle Belege"
        points={[
          'Weiterleiten, fotografieren oder hochladen: Jeder Beleg landet auf diesem Stapel.',
          `${product} zeigt den obersten Beleg und stellt eine Frage dazu. Tippen Sie auf die Antwort.`,
          `Zuletzt fragt ${product}, ob bezahlt ist, und an welchem Tag. Was noch nicht bezahlt ist, bleibt liegen.`,
          `Auch der Kontoauszug gehört hierher, hochgeladen oder hineingezogen, nicht weitergeleitet: die Umsätze als CSV oder CAMT aus dem Online-Banking. ${product} vermerkt dann selbst, was bezahlt ist.`,
          `Sie wissen etwas nicht? Geben Sie den Beleg mit einem Tipp an ${advisorLabel} ab.`,
        ]}
      />

      {message ? (
        <div role="status" className="alert-info mt-4 flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1">{message}</span>
          {/* Aussortiertes kommt nicht von selbst zurück; im Beleg steht „Zurückholen". */}
          {setAside.length === 1 ? (
            <Link href={paths.inboundItem(setAside[0]!.id)} className="btn-secondary">
              Beleg ansehen
            </Link>
          ) : setAside.length > 1 ? (
            <button type="button" className="btn-secondary" onClick={() => setTab('rejected')}>
              Aussortiertes ansehen
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}
      {waiting > 0 ? (
        <p role="status" className="alert-info mt-4">
          {waiting === 1 ? 'Eine weitere Datei kommt' : `${waiting} weitere Dateien kommen`} gleich
          dazu.
        </p>
      ) : null}

      {/* Wartet kein Beleg, stehen die Fragen zum Konto oben; sonst kommt erst der Beleg. */}
      {bankBlock && assignment.items.length === 0 ? bankBlock : null}
      <AssignmentView
        embedded
        list={assignment}
        initialId={topId}
        actions={actions}
        onThrowIn={() => fileInput.current?.click()}
      />
      {bankBlock && assignment.items.length > 0 ? bankBlock : null}

      {/* Die Wege herein stehen unter dem Stapel: Der Beleg, um den es geht, kommt zuerst. */}
      <section className={`card tx1-drop mt-8 p-4 sm:p-5 ${dragging ? 'is-dragging' : ''}`}>
        <div className="flex flex-wrap items-center gap-4">
          <span className="tx1-orb tx1-orb-ok" aria-hidden>
            <Mail className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <div className="min-w-[13rem] flex-1">
            {mailbox?.address ? (
              <>
                <p className="text-sm text-muted">Rechnungen einfach weiterleiten an</p>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="break-all text-[16px] font-bold text-primary">
                    {mailbox.address}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary !px-2 !py-1 text-xs"
                    onClick={() => void copyAddress(mailbox.address!)}
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {copied ? 'Kopiert' : 'Kopieren'}
                  </button>
                </p>
                <p className="mt-0.5 text-xs text-muted" suppressHydrationWarning>
                  {mailbox.last
                    ? mailbox.last.ok
                      ? `Zuletzt abgeholt ${fetchedText(mailbox.last.at)}.`
                      : (mailbox.last.error ?? 'Das Postfach konnte nicht abgerufen werden.')
                    : 'Noch nicht abgeholt.'}
                  {mailbox.last?.ok ? mailNotFetchedText(mailbox.last.failed) : ''}
                  {/* Mit `ok` heißt `error`: unterwegs abgebrochen, der Rest kommt beim nächsten Abruf. */}
                  {mailbox.last?.ok
                    ? mailbox.last.error
                      ? ` ${mailbox.last.error}`
                      : mailbox.last.more
                        ? MAIL_MORE
                        : ''
                    : ''}
                </p>
              </>
            ) : (
              <>
                <p className="text-[15px] font-semibold text-primary">
                  Rechnungen hierher ziehen, fotografieren oder hochladen
                </p>
                <p className="text-sm text-muted">
                  {mailbox
                    ? `Eine Adresse zum Weiterleiten per E-Mail ist noch nicht eingerichtet. Das erledigt ${advisorLabel}.`
                    : 'PDF, E-Rechnung (XML) oder ein Foto des Belegs (JPEG, PNG, WebP).'}
                </p>
              </>
            )}
          </div>
          {mailbox?.configured ? (
            <button
              type="button"
              className="btn-secondary tx1-btn-lg w-full sm:w-auto"
              onClick={fetchMail}
              disabled={fetching}
            >
              <RefreshCw className={`h-4 w-4 ${fetching ? 'animate-spin' : ''}`} aria-hidden />
              {fetching ? 'Holt ab …' : 'Jetzt abholen'}
            </button>
          ) : null}
        </div>
        <p className="mt-3 text-xs text-muted">
          Den Kontoauszug bitte hier hochladen oder hineinziehen, nicht per E-Mail weiterleiten: die
          Umsätze als CSV oder CAMT aus dem Online-Banking. {product} vermerkt dann selbst, was
          bezahlt ist, und fragt nur zum Rest.
        </p>
        <BankFetch
          connections={bankConnections}
          actions={actions}
          onDone={(summary) => {
            // Die Seite hat die Action schon neu geladen (siehe TaxoneActions).
            setError(null);
            setSetAside([]);
            setMessage(bankSummary(summary, product));
          }}
        />
      </section>

      {/* Über der ganzen Seite: Die Fläche hier ist beim Ziehen oft nicht zu sehen. */}
      {dragging ? (
        <div className="tx1-drop-page" aria-hidden>
          <p className="tx1-drop-page-label">
            {uploading
              ? 'Loslassen: Die Dateien kommen gleich dazu.'
              : 'Loslassen, um die Dateien abzulegen'}
          </p>
        </div>
      ) : null}

      <section className="card mt-4 overflow-hidden">
        <div className="card-header flex-wrap gap-3">
          <h2 className="tx1-section-title">
            {tab === 'rejected' ? 'Aussortiert' : tab === 'handed' ? 'Abgegeben' : 'Alle Belege'}
          </h2>
          {tab === 'rejected' || tab === 'handed' ? (
            <button type="button" className="btn-secondary" onClick={() => setTab('open')}>
              Zurück zu allen Belegen
            </button>
          ) : (
            <Segmented<Tab>
              label="Stand"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'open', label: tabLabel('Offen', openCount) },
                { value: 'paid', label: 'Bezahlt' },
              ]}
            />
          )}
        </div>
        {items.length === 0 ? (
          <Empty icon={Inbox} title={EMPTY[tab].title} text={EMPTY[tab].text} />
        ) : (
          <>
            <ul className="divide-y divide-border-subtle">
              {items.slice(0, limit).map((item) => (
                <li key={item.id}>
                  <InboundRow item={item} overview={overview} />
                </li>
              ))}
            </ul>
            {total > Math.min(limit, items.length) ? (
              <div className="border-t border-subtle p-3 text-center">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={showMore}
                  disabled={loadingMore}
                >
                  {loadingMore
                    ? 'Lädt …'
                    : `Weitere ${Math.min(LIST_PAGE, total - Math.min(limit, items.length))} zeigen`}
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      {tab !== 'handed' && overview.handedOverCount > 0 ? (
        <p className="mt-3 text-center">
          <button
            type="button"
            className="text-sm text-muted underline-offset-2 hover:text-primary hover:underline"
            onClick={() => setTab('handed')}
          >
            Abgegebenes ansehen ({overview.handedOverCount})
          </button>
        </p>
      ) : null}

      {/* Aussortiertes ist selten gefragt und steht deshalb nicht bei den Reitern. */}
      {tab !== 'rejected' && counts.rejected > 0 ? (
        <p className="mt-3 text-center">
          <button
            type="button"
            className="text-sm text-muted underline-offset-2 hover:text-primary hover:underline"
            onClick={() => setTab('rejected')}
          >
            Aussortiertes ansehen ({counts.rejected})
          </button>
        </p>
      ) : null}
    </div>
  );
}
