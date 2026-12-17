'use client';

import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileText,
  FolderPlus,
  Landmark,
  LifeBuoy,
  ListChecks,
  LoaderCircle,
  Mail,
  MessagesSquare,
  Pencil,
  Sparkles,
  Undo2,
  Upload,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import type { AssignmentItem, AssignmentList, InboundBasics } from '@taxone/core';
import {
  addDays,
  dayInGermany,
  fmtDate,
  fmtEUR,
  fmtInboundAmount,
  inboundDroppedNote,
  isIsoDate,
  parseEuro,
  type LedgerAccount,
} from '@taxone/core/client';
import type { ActionFailure, TaxoneActions } from './actions';
import { openAssistant, useAssistantFocus } from './assistant';
import { Empty, ErrorNote, UnitBadge, useStepFocus } from './bits';
import { useTaxone } from './config';
import { AccountDialog } from './ledger-view';
import { PageIntro } from './onboarding';

/** `paid`: zum ersten Mal gefragt. `pay`: liegt schon als „noch zu bezahlen" auf dem Stapel. */
type Question = 'mail' | 'data' | 'unit' | 'account' | 'paid' | 'pay';

/** Die eine Frage, die zu einem Beleg als Nächstes offen ist; `null`, wenn er fertig ist. */
function questionOf(item: AssignmentItem): Question | null {
  if (item.mailOnly) return 'mail';
  if (item.needsData) return 'data';
  if (item.needsUnit) return 'unit';
  // Eine Gutschrift an den Betrieb ist keine Ausgabe und braucht kein Konto.
  if (!item.accountId && !item.selfBilled) return 'account';
  if (item.status === 'new') return 'paid';
  if (item.status === 'checked') return 'pay';
  return null;
}

const nameOf = (item: AssignmentItem) =>
  item.supplierName || item.mailSubject || item.fileName || 'Beleg ohne Angaben';

/** Betrag in der Währung des Belegs; bei fremder Währung mit dem eingetragenen Betrag in Euro dahinter. */
function amountOf(item: AssignmentItem): string {
  if (item.grossCents === null) return '';
  const amount = fmtInboundAmount(item.grossCents, item.currency ?? 'EUR');
  return item.euroCents !== undefined ? `${amount} (${fmtEUR(item.euroCents)})` : amount;
}

/** Gutschrift oder Korrekturrechnung mit negativem Betrag: Das Geld kommt herein. */
const creditOf = (item: AssignmentItem) =>
  item.docType === 'credit' || (item.grossCents !== null && item.grossCents < 0);

/**
 * Ob taxone den Beleg noch liest, ohne die Seite neu zu laden. `null`, wenn die
 * Host-Anwendung es nicht sagen kann (keine solche Adresse, abgemeldet, kein Netz).
 */
async function stillReading(url: string): Promise<boolean | null> {
  try {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
    const body = (await response.json()) as { reading?: unknown };
    return typeof body.reading === 'boolean' ? body.reading : null;
  } catch {
    return null;
  }
}

/** Warnungen zu einem doppelten Beleg nennen den anderen (TX1-EIN-002). */
const twinOf = (warning: AssignmentItem['warnings'][number]) =>
  warning.ruleId.startsWith('TX1-EIN-002') && warning.refId ? warning.refId : null;

type Outcome = { ok: true } | ActionFailure;

interface Notice {
  text: string;
  undo?: () => void;
}

/**
 * Oben auf dem Stapel: ein Beleg, eine Frage. Gezeigt wird der Beleg selbst und
 * daneben genau die Frage, die ihm fehlt, mit großen Knöpfen als Antwort. Erst
 * kommt, wozu Antworten fehlen, dann, was noch zu bezahlen ist. Was die Nutzerin
 * nicht weiß, gibt sie mit einem Tipp ab.
 */
export function AssignmentView({
  list,
  actions,
  initialId = null,
  embedded = false,
  onThrowIn,
}: {
  list: AssignmentList;
  /** Teil der Seite „Belege": ohne eigenen Seitenkopf. */
  embedded?: boolean;
  /** Beleg, der zuerst dran ist, etwa der gerade fotografierte. */
  initialId?: string | null;
  /** Öffnet die Dateiauswahl der Seite, etwa für einen Kontoauszug aus einer E-Mail. */
  onThrowIn?: () => void;
  actions: Pick<
    TaxoneActions,
    | 'assignInboundAccount'
    | 'saveAccount'
    | 'assignInboundUnit'
    | 'fillInboundBasics'
    | 'markInboundPaid'
    | 'checkInbound'
    | 'rejectInbound'
    | 'restoreInbound'
    | 'handOverInbound'
    | 'takeBackInbound'
    | 'setInboundDirectDebit'
    | 'setInboundEuroAmount'
  >;
}) {
  const router = useRouter();
  const { paths, assistant, product } = useTaxone();
  const [accounts, setAccounts] = useState<LedgerAccount[]>(list.accounts);
  // Antworten gelten sofort: Die nächste Frage erscheint, ohne auf den Server zu warten.
  const [patches, setPatches] = useState<Record<string, Partial<AssignmentItem>>>({});
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [later, setLater] = useState<readonly string[]>([]);
  // „Noch nicht bezahlt": für diesen Besuch erledigt; beim nächsten Mal liegt der Beleg wieder da.
  const [parked, setParked] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(initialId);
  const [editing, setEditing] = useState<string | null>(null);
  // Belege, bei denen sie nicht auf das Lesen warten will oder das Warten zu lange dauert.
  const [noWait, setNoWait] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Neu laden, während taxone liest: Erst wenn die Seite da ist, wird wieder gefragt.
  const [refreshing, startRefresh] = useTransition();
  const [pollTick, setPollTick] = useState(0);
  const polls = useRef({ id: '', count: 0 });

  // Ein Stapel: erst, wozu Antworten fehlen, dann, was noch zu bezahlen ist.
  const open = [...list.items, ...list.toPay]
    .filter((item) => !gone.has(item.id) && !parked.has(item.id))
    .map((item): AssignmentItem => ({ ...item, ...patches[item.id] }))
    .filter((item) => questionOf(item) !== null || editing === item.id);
  // „Später" rückt einen Beleg ans Ende; sonst bleibt die Reihenfolge nach Datum.
  const items = [
    ...open.filter((item) => !later.includes(item.id)),
    ...later.flatMap((id) => open.filter((item) => item.id === id)),
  ];
  const active = items.find((item) => item.id === activeId) ?? items[0];
  // Solange taxone den Beleg liest, wartet die Frage einen Augenblick.
  const readingId =
    active && active.reading && editing !== active.id && !noWait.has(active.id) ? active.id : null;
  const question: Question | 'reading' | null = !active
    ? null
    : readingId
      ? 'reading'
      : editing === active.id
        ? 'data'
        : questionOf(active);
  // Mit der Antwort verschwindet der Knopf; die nächste Frage bekommt den Fokus. Der Block
  // ist die ganze Ansicht: Auch nach einer Zeile unter „Danach" oder nach „Rückgängig" in
  // der Meldung geht der Fokus auf die Frage, die jetzt oben liegt.
  const stepRef = useStepFocus<HTMLDivElement>(
    active && question ? `${active.id}:${question}` : 'leer',
  );

  // Ein Beleg, der gerade hereinkam, rückt nach oben.
  useEffect(() => {
    if (initialId) setActiveId(initialId);
  }, [initialId]);

  /** „Noch nicht bezahlt": Der Beleg bleibt liegen und kommt beim nächsten Mal wieder. */
  function notYet(item: AssignmentItem) {
    setError(null);
    setEditing(null);
    setActiveId(null);
    setParked((current) => new Set(current).add(item.id));
    setNotice({
      text: creditOf(item)
        ? `Geld kommt noch: ${nameOf(item)}. Der Beleg bleibt liegen, bis es da ist.`
        : item.directDebit
          ? `Noch nicht abgebucht: ${nameOf(item)}. Der Beleg bleibt liegen, bis abgebucht ist.`
          : `Noch nicht bezahlt: ${nameOf(item)}. Der Beleg bleibt liegen, bis er bezahlt ist.`,
    });
    if (item.status !== 'new') return;
    // Die Seite lädt die Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
    startTransition(async () => {
      const result = await actions.checkInbound(item.id);
      if (!result.ok) {
        setParked((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
        setNotice(null);
        setError(result.error);
      }
    });
  }

  /**
   * „Wird abgebucht": Der Lieferant zieht den Betrag ein. Der Beleg gilt als
   * geprüft und bleibt liegen wie bei „Noch nicht bezahlt"; gefragt wird später,
   * ob abgebucht ist.
   */
  function willDebit(item: AssignmentItem) {
    setError(null);
    setEditing(null);
    setActiveId(null);
    const previous = patches[item.id];
    setPatches((current) => ({
      ...current,
      [item.id]: { ...current[item.id], status: 'checked', directDebit: true },
    }));
    setParked((current) => new Set(current).add(item.id));
    setNotice({
      text: `Wird abgebucht: ${nameOf(item)}. Sie überweisen nichts; ${product} fragt später, ob abgebucht ist.`,
    });
    startTransition(async () => {
      const result = await actions.setInboundDirectDebit(item.id);
      if (!result.ok) {
        setPatches((current) => ({ ...current, [item.id]: previous ?? {} }));
        setParked((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
        setNotice(null);
        setError(result.error);
      }
    });
  }

  /**
   * „Ja, bezahlt": erst der Vermerk, bei fremder Währung danach der Betrag in Euro,
   * falls genannt. Mit dem Betrag gleicht taxone mit dem Konto ab und hängt eine
   * passende Abbuchung an den bezahlten Beleg. Andersherum vermerkte schon der
   * Abgleich die Zahlung, und „bezahlt" scheiterte danach mit einer Meldung.
   */
  function paid(item: AssignmentItem, paidAt: string, euroCents?: number) {
    answer(
      item,
      {
        status: 'paid',
        ...(euroCents !== undefined
          ? { euroCents: (item.grossCents !== null && item.grossCents < 0 ? -1 : 1) * euroCents }
          : {}),
      },
      async () => {
        const result = await actions.markInboundPaid(item.id, paidAt);
        if (!result.ok || euroCents === undefined) return result;
        const euro = await actions.setInboundEuroAmount(item.id, euroCents);
        return euro.ok
          ? euro
          : {
              ...euro,
              error: `Als bezahlt vermerkt; der Betrag in Euro fehlt noch. ${euro.error}`,
            };
      },
    );
  }

  // Der Assistent soll wissen, um welchen Beleg es gerade geht.
  useAssistantFocus(
    active
      ? {
          kind: 'inbound',
          id: active.id,
          label: `${nameOf(active)}${active.grossCents === null ? '' : `, ${amountOf(active)}`}`,
        }
      : null,
  );

  // Solange taxone liest: alle paar Sekunden kurz nachfragen und erst neu laden,
  // wenn es fertig ist. Nachgefragt wird erst wieder, wenn die Seite da ist, und
  // nicht, solange das Fenster im Hintergrund liegt.
  const statusUrl = readingId ? paths.inboundStatus(readingId) : null;
  useEffect(() => {
    if (!readingId || !statusUrl || refreshing) return;
    if (polls.current.id !== readingId) polls.current = { id: readingId, count: 0 };
    let stopped = false;
    const timer = setTimeout(() => {
      if (document.hidden) return setPollTick((tick) => tick + 1);
      polls.current.count += 1;
      // Dauert es zu lange, fragt taxone lieber, statt weiter warten zu lassen.
      if (polls.current.count > 14) return setNoWait((current) => new Set(current).add(readingId));
      void stillReading(statusUrl).then((reading) => {
        if (stopped) return;
        if (reading) setPollTick((tick) => tick + 1);
        // Fertig, oder die Host-Anwendung kann es nicht sagen: Dann bringt die Seite den Stand.
        else startRefresh(() => router.refresh());
      });
    }, 2500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [readingId, statusUrl, refreshing, pollTick, router]);

  function answer(
    item: AssignmentItem,
    patch: Partial<AssignmentItem>,
    call: () => Promise<Outcome>,
  ) {
    setError(null);
    const previous = patches[item.id];
    setPatches((current) => ({ ...current, [item.id]: { ...current[item.id], ...patch } }));
    setEditing(null);
    const finished = questionOf({ ...item, ...patch }) === null;
    setNotice(finished ? { text: `Erledigt: ${nameOf({ ...item, ...patch })}` } : null);
    if (finished) setActiveId(null);
    // Die Seite lädt die Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
    startTransition(async () => {
      const result = await call();
      if (!result.ok) {
        setPatches((current) => ({ ...current, [item.id]: previous ?? {} }));
        setNotice(null);
        setError(result.error);
      }
    });
  }

  /** Aussortieren oder abgeben: Der Beleg verschwindet, lässt sich aber gleich zurückholen. */
  function putAside(item: AssignmentItem, how: 'reject' | 'handOver') {
    setError(null);
    setEditing(null);
    setActiveId(null);
    setGone((current) => new Set(current).add(item.id));
    const back = () =>
      setGone((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    startTransition(async () => {
      const result =
        how === 'reject'
          ? await actions.rejectInbound(item.id)
          : await actions.handOverInbound(item.id);
      if (!result.ok) {
        back();
        setError(result.error);
        return;
      }
      setNotice({
        text:
          how === 'reject'
            ? 'Aussortiert. Die Datei bleibt bei den Belegen erhalten.'
            : `Abgegeben. ${list.advisorLabel} kümmert sich darum.`,
        undo: () => {
          setNotice(null);
          startTransition(async () => {
            const undone =
              how === 'reject'
                ? await actions.restoreInbound(item.id)
                : await actions.takeBackInbound(item.id);
            if (!undone.ok) return setError(undone.error);
            back();
            setActiveId(item.id);
          });
        },
      });
    });
  }

  const waiting = items.length;
  // Der Beleg selbst, groß genug zum Lesen: ein Foto als Bild, eine PDF im Rahmen.
  const fileUrl = active?.preview ? paths.inboundFile(active.id, active.preview.fileId) : null;
  const viewer =
    active?.preview && fileUrl ? (
      <div className="tx1-pile-doc">
        {active.preview.kind === 'image' ? (
          <a href={fileUrl} target="_blank" rel="noreferrer" title="In voller Größe ansehen">
            <img src={fileUrl} alt="Foto des Belegs" />
          </a>
        ) : (
          <>
            {/* Am Handy zeigen Browser eine PDF nicht im Rahmen; dort steht der Knopf. */}
            <iframe src={`${fileUrl}#view=FitH&toolbar=0`} title="Der Beleg als PDF" />
            <a
              href={fileUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary tx1-btn-lg tx1-pile-open"
            >
              <FileText className="h-4 w-4" aria-hidden />
              Beleg ansehen (PDF)
            </a>
          </>
        )}
      </div>
    ) : null;
  return (
    <div ref={stepRef} className={embedded ? 'mt-6' : 'tx1-page'}>
      {embedded ? (
        <h2 className="tx1-section-title">
          {waiting === 0 ? 'Oben auf dem Stapel' : `Oben auf dem Stapel (${waiting} offen)`}
        </h2>
      ) : (
        <>
          <h1 className="tx1-h1">Belege</h1>
          <p className="tx1-lead">
            {waiting === 0
              ? `Hier fragt ${product} nach, was zu einem Beleg noch fehlt.`
              : `${waiting === 1 ? 'Ein Beleg wartet' : `${waiting} Belege warten`} auf Sie. Der älteste kommt zuerst, je Beleg ein paar Tipps.`}
          </p>
        </>
      )}

      {/* Der Bereich steht immer da; so sagen Bildschirmleser auch die erste Meldung sicher an. */}
      <div role="status">
        {notice ? (
          <p className="tx1-ask-notice mt-4">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-[12rem] flex-1">{notice.text}</span>
            {notice.undo ? (
              <button
                type="button"
                className="tx1-ask-link"
                disabled={pending}
                onClick={notice.undo}
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden />
                Rückgängig
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {!active || !question ? (
        <section className={`card ${embedded ? 'mt-3' : 'mt-6'}`}>
          <Empty
            icon={CheckCircle2}
            title="Der Stapel ist leer"
            text={
              parked.size > 0
                ? 'Was noch nicht bezahlt ist, steht unten in der Liste und liegt beim nächsten Mal wieder oben.'
                : list.handedOverCount > 0
                  ? `${list.handedOverCount === 1 ? 'Einen Beleg' : `${list.handedOverCount} Belege`} haben Sie abgegeben; darum kümmert sich ${list.advisorLabel}. Neue Belege erscheinen hier von selbst.`
                  : 'Im Moment fehlt zu keinem Beleg etwas. Neue Belege erscheinen hier von selbst.'
            }
            {...(embedded
              ? {}
              : {
                  action: (
                    <Link href={paths.inbound} className="btn-secondary tx1-btn-lg">
                      Zu allen Belegen
                    </Link>
                  ),
                })}
          />
        </section>
      ) : (
        <section
          className={`tx1-ask ${embedded ? 'mt-3' : 'mt-6'} ${viewer ? 'tx1-pile' : ''}`}
          aria-label={`Beleg: ${nameOf(active)}`}
        >
          {viewer}
          <div className="min-w-0">
            <DocHead
              item={active}
              list={list}
              account={accounts.find((account) => account.id === active.accountId)}
              fileUrl={fileUrl}
              thumb={!viewer}
              onEdit={
                question !== 'data' &&
                question !== 'mail' &&
                question !== 'reading' &&
                active.format !== 'einvoice' &&
                active.status !== 'paid'
                  ? () => setEditing(active.id)
                  : null
              }
            />

            <div key={`${active.id}:${question}`} className="tx1-ask-body tx1-rise">
              {/* Warnungen stehen über der Frage; keine sperrt eine Antwort. */}
              {active.warnings.length > 0 ? (
                <div className="mb-5 grid gap-2">
                  {active.warnings.map((warning) => {
                    const twin = twinOf(warning);
                    return (
                      <div
                        key={`${warning.ruleId}${warning.refId ?? ''}`}
                        className="alert-warning"
                      >
                        <p className="flex items-start gap-2 font-semibold">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                          <span className="min-w-0">{warning.message}</span>
                        </p>
                        {warning.hint ? <p className="mt-1 pl-6">{warning.hint}</p> : null}
                        {twin ? (
                          <div className="mt-2 pl-6">
                            <Link
                              href={paths.inboundItem(twin)}
                              className="inline-flex min-h-[32px] items-center gap-1.5 font-semibold underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                              Anderen Beleg ansehen
                            </Link>
                            {/* Ein bezahlter Beleg lässt sich nicht aussortieren; dann gehört der andere weg.
                              Ist auch der bezahlt, öffnet erst „Zahlung zurücknehmen" dort das Aussortieren. */}
                            {active.status === 'paid' ? (
                              <p className="mt-1">
                                {creditOf(active)
                                  ? 'Hier ist das Geld schon angekommen. Ist der andere doppelt, sortieren Sie ihn dort aus. Ist auch dort das Geld schon angekommen, nehmen Sie dort zuerst den Geldeingang zurück.'
                                  : 'Diesen haben Sie schon bezahlt. Ist der andere doppelt, sortieren Sie ihn dort aus. Ist auch er schon bezahlt, nehmen Sie dort zuerst die Zahlung zurück.'}
                              </p>
                            ) : (
                              <div className="tx1-answers !mt-2">
                                <Answer
                                  icon={XCircle}
                                  title="Ist doppelt: diesen aussortieren"
                                  sub="Der andere bleibt"
                                  disabled={pending}
                                  onClick={() => putAside(active, 'reject')}
                                />
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {question === 'reading' ? (
                <div className="tx1-reading" role="status">
                  <LoaderCircle
                    className="h-7 w-7 shrink-0 animate-spin text-brand-600"
                    aria-hidden
                  />
                  <div className="min-w-[12rem] flex-1">
                    <h2 className="tx1-ask-q">{product} liest den Beleg gerade …</h2>
                    <p className="mt-1 text-sm text-muted">
                      Das dauert ein paar Sekunden. Der Beleg ist sicher angekommen; Sie müssen
                      nicht warten.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setNoWait((current) => new Set(current).add(active.id))}
                  >
                    Selbst eintragen
                  </button>
                </div>
              ) : null}

              {question === 'mail' ? (
                <MailQuestion
                  item={active}
                  advisorLabel={list.advisorLabel}
                  disabled={pending}
                  onThrowIn={onThrowIn}
                  onInvoice={() => {
                    setError(null);
                    setEditing(active.id);
                  }}
                  onHandOver={() => putAside(active, 'handOver')}
                  onReject={() => putAside(active, 'reject')}
                />
              ) : null}

              {question === 'data' ? (
                <DataQuestion
                  key={active.id}
                  item={active}
                  all={editing === active.id}
                  suppliers={list.suppliers}
                  today={list.today}
                  disabled={pending}
                  onCancel={editing === active.id ? () => setEditing(null) : null}
                  onSubmit={(basics) =>
                    answer(
                      active,
                      {
                        supplierName: basics.supplierName,
                        invoiceDate: basics.invoiceDate,
                        grossCents: (active.docType === 'credit' ? -1 : 1) * basics.grossCents,
                        needsData: false,
                        // Eine E-Mail, zu der jetzt etwas eingetragen ist, ist ein Beleg wie jeder andere.
                        mailOnly: false,
                      },
                      () => actions.fillInboundBasics(active.id, basics),
                    )
                  }
                />
              ) : null}

              {question === 'unit' ? (
                <>
                  <h2 className="tx1-ask-q">Für welchen Betrieb war das?</h2>
                  <div className="tx1-answers">
                    {list.businessUnits.map((unit) => (
                      <Answer
                        key={unit.id}
                        title={unit.name}
                        disabled={pending}
                        onClick={() =>
                          answer(active, { businessUnitId: unit.id, needsUnit: false }, () =>
                            actions.assignInboundUnit(active.id, unit.id),
                          )
                        }
                      />
                    ))}
                  </div>
                </>
              ) : null}

              {question === 'account' ? (
                <>
                  <h2 className="tx1-ask-q">Wofür war das?</h2>
                  {accounts.length === 0 && list.lockAccounts ? (
                    <p className="mt-2 text-sm text-muted">
                      Die Konten legt {list.advisorLabel} an. Geben Sie den Beleg solange ab.
                    </p>
                  ) : null}
                  <div className="tx1-answers">
                    {[
                      // Der Vorschlag steht vorn; die übrigen Konten folgen in ihrer Reihenfolge.
                      ...accounts.filter((account) => account.id === active.suggestedAccountId),
                      ...accounts.filter((account) => account.id !== active.suggestedAccountId),
                    ].map((account) => {
                      const suggested = account.id === active.suggestedAccountId;
                      return (
                        <Answer
                          key={account.id}
                          icon={suggested ? Sparkles : undefined}
                          title={account.name}
                          sub={suggested ? 'Wie beim letzten Mal' : account.note}
                          suggested={suggested}
                          disabled={pending}
                          onClick={() =>
                            answer(active, { accountId: account.id }, () =>
                              actions.assignInboundAccount(active.id, account.id),
                            )
                          }
                        />
                      );
                    })}
                    {!list.lockAccounts ? (
                      <Answer
                        icon={FolderPlus}
                        title="Etwas anderes"
                        sub="Neues Konto anlegen"
                        dashed
                        disabled={pending}
                        onClick={() => setCreating(true)}
                      />
                    ) : null}
                  </div>
                </>
              ) : null}

              {question === 'paid' || question === 'pay' ? (
                <PaidQuestion
                  key={active.id}
                  item={active}
                  today={list.today}
                  again={question === 'pay'}
                  disabled={pending}
                  onPaid={(paidAt, euroCents) => paid(active, paidAt, euroCents)}
                  onDebit={() => willDebit(active)}
                  onOpen={() => notYet(active)}
                />
              ) : null}
            </div>

            <div className="tx1-ask-foot">
              {assistant ? (
                <button type="button" className="tx1-ask-link" onClick={() => openAssistant()}>
                  <MessagesSquare className="h-3.5 w-3.5" aria-hidden />
                  {product} fragen
                </button>
              ) : null}
              {question !== 'mail' ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() => putAside(active, 'handOver')}
                >
                  <LifeBuoy className="h-3.5 w-3.5" aria-hidden />
                  Weiß ich nicht: an {list.advisorLabel} abgeben
                </button>
              ) : null}
              {question !== 'mail' && active.status !== 'paid' ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() => putAside(active, 'reject')}
                >
                  Gehört nicht zu mir
                </button>
              ) : null}
              {items.length > 1 ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() => {
                    setLater((current) => [...current.filter((id) => id !== active.id), active.id]);
                    setActiveId(null);
                    setEditing(null);
                    setNotice(null);
                  }}
                >
                  <Clock3 className="h-3.5 w-3.5" aria-hidden />
                  Später
                </button>
              ) : null}
              <Link href={paths.inboundItem(active.id)} className="tx1-ask-link sm:ml-auto">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                Alle Angaben
              </Link>
            </div>
          </div>
        </section>
      )}

      {active && items.length > 1 ? (
        <section className="mt-8">
          <h2 className="tx1-section-title">Danach</h2>
          <ul className="card mt-2 divide-y divide-border-default overflow-hidden">
            {items
              .filter((item) => item.id !== active.id)
              .map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="tx1-queue-row"
                    onClick={() => {
                      setActiveId(item.id);
                      setEditing(null);
                      setNotice(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <span className="w-20 shrink-0 text-xs font-semibold tabular-nums text-muted">
                      {fmtDate(item.invoiceDate ?? dayInGermany(item.receivedAt))}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">
                      {nameOf(item)}
                    </span>
                    <span className="tx1-amount shrink-0 text-sm">{amountOf(item)}</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {creating && active ? (
        <AccountDialog
          open
          onClose={() => setCreating(false)}
          existing={accounts.map((account) => account.name)}
          save={actions.saveAccount}
          onSaved={(created) => {
            setAccounts((current) => [
              ...current,
              { ...created, origin: 'user', sortOrder: current.length + 1, createdAt: '' },
            ]);
            setCreating(false);
            // Das neue Konto war für diesen Beleg gedacht: gleich hineinlegen.
            answer(active, { accountId: created.id }, () =>
              actions.assignInboundAccount(active.id, created.id),
            );
          }}
        />
      ) : null}
    </div>
  );
}

// ----- Bausteine --------------------------------------------------------------

/** Große Antwort zum Antippen. */
function Answer({
  title,
  sub,
  icon: Icon,
  suggested = false,
  dashed = false,
  disabled,
  onClick,
}: {
  title: string;
  sub?: string | undefined;
  icon?: LucideIcon | undefined;
  suggested?: boolean;
  dashed?: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`tx1-answer${suggested ? ' is-suggested' : ''}${dashed ? ' is-dashed' : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      {Icon ? <Icon className="h-5 w-5 shrink-0" aria-hidden /> : null}
      <span className="min-w-0">
        <span className="tx1-answer-title">{title}</span>
        {sub ? <span className="tx1-answer-sub">{sub}</span> : null}
      </span>
    </button>
  );
}

/** Was taxone über den Beleg schon weiß, mit Bild zum Wiedererkennen. */
function DocHead({
  item,
  list,
  account,
  fileUrl,
  thumb = true,
  onEdit,
}: {
  item: AssignmentItem;
  list: AssignmentList;
  account: LedgerAccount | undefined;
  fileUrl: string | null;
  /** Kleines Vorschaubild zeigen; entfällt, wenn der Beleg daneben groß zu sehen ist. */
  thumb?: boolean;
  onEdit: (() => void) | null;
}) {
  const { product } = useTaxone();
  const unit = list.businessUnits.find((entry) => entry.id === item.businessUnitId);
  const known = !!item.supplierName || item.grossCents !== null;
  let picture: ReactNode = (
    <span className="tx1-ask-thumb" aria-hidden>
      {item.format === 'text' ? <Mail className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
    </span>
  );
  if (fileUrl && item.preview) {
    picture = (
      <a
        href={fileUrl}
        target="_blank"
        rel="noreferrer"
        className="tx1-ask-thumb"
        title="Beleg in voller Größe ansehen"
      >
        {item.preview.kind === 'image' ? (
          <img src={fileUrl} alt="Foto des Belegs" />
        ) : (
          <>
            <FileText className="h-6 w-6" aria-hidden />
            <span className="text-[10px] font-bold">PDF</span>
          </>
        )}
      </a>
    );
  }
  return (
    <header className="tx1-ask-doc">
      {thumb ? picture : null}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {item.invoiceDate
            ? fmtDate(item.invoiceDate)
            : `Eingegangen am ${fmtDate(dayInGermany(item.receivedAt))}`}
          {item.selfBilled
            ? item.docType === 'credit'
              ? ' · Gutschrift an Sie'
              : ' · Korrektur einer Gutschrift an Sie'
            : item.docType === 'credit'
              ? ' · Gutschrift'
              : ''}
        </p>
        <p className="mt-0.5 break-words text-[17px] font-bold leading-snug text-primary">
          {item.supplierName ||
            (item.format === 'text' ? item.mailSubject || 'E-Mail ohne Betreff' : 'Neuer Beleg')}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          {list.businessUnits.length > 1 && unit ? <UnitBadge unit={unit} /> : null}
          {account ? <span className="tx1-ask-tag">Konto: {account.name}</span> : null}
          {item.machineRead && known ? (
            <span className="tx1-ask-tag">
              <Sparkles className="h-3 w-3" aria-hidden />
              von {product} gelesen
            </span>
          ) : null}
          {onEdit && known ? (
            <button type="button" className="tx1-ask-link" onClick={onEdit}>
              <Pencil className="h-3 w-3" aria-hidden />
              Stimmt nicht? Ändern
            </button>
          ) : null}
        </div>
      </div>
      {item.grossCents !== null ? (
        <div className="shrink-0 text-right">
          <p className="tx1-amount text-[19px]">
            {fmtInboundAmount(item.grossCents, item.currency ?? 'EUR')}
          </p>
          {/* Bei fremder Währung: der eingetragene Betrag in Euro, klein darunter. */}
          {item.euroCents !== undefined ? (
            <p className="text-xs font-semibold text-muted">{fmtEUR(item.euroCents)}</p>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

type DataStep = 'who' | 'amount' | 'date';

/**
 * Was taxone nicht lesen konnte, in einzelnen Fragen: von wem, wie viel, von
 * wann. Gefragt wird nur, was fehlt; beim Ändern alle drei.
 */
function DataQuestion({
  item,
  all,
  suppliers,
  today,
  disabled,
  onCancel,
  onSubmit,
}: {
  item: AssignmentItem;
  all: boolean;
  suppliers: string[];
  today: string;
  disabled: boolean;
  onCancel: (() => void) | null;
  onSubmit: (basics: InboundBasics) => void;
}) {
  const [steps] = useState<DataStep[]>(() =>
    (['who', 'amount', 'date'] as const).filter(
      (step) =>
        all ||
        (step === 'who'
          ? !item.supplierName.trim()
          : step === 'amount'
            ? item.grossCents === null
            : !item.invoiceDate),
    ),
  );
  const [index, setIndex] = useState(0);
  const [who, setWho] = useState(item.supplierName);
  const [amount, setAmount] = useState(
    item.grossCents === null ? '' : (Math.abs(item.grossCents) / 100).toFixed(2).replace('.', ','),
  );
  const [date, setDate] = useState<string>(item.invoiceDate ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const step = steps[index] ?? 'who';
  const yesterday = addDays(today, -1);
  // Jeder Schritt baut das Formular neu auf; ohne Feld mit autoFocus bekommt die Frage den Fokus.
  const box = useStepFocus<HTMLFormElement>(step);

  function next(given: { who?: string; date?: string } = {}) {
    const name = (given.who ?? who).trim();
    const day = given.date ?? date;
    const cents = parseEuro(amount);
    if (step === 'who' && !name) return setProblem('Bitte eintragen, von wem der Beleg ist.');
    if (step === 'amount' && (cents === null || cents < 0)) {
      return setProblem('Bitte den Betrag eintragen, zum Beispiel 42,80.');
    }
    if (step === 'date' && (!isIsoDate(day) || day > today)) {
      return setProblem('Bitte einen Tag bis heute wählen.');
    }
    setProblem(null);
    if (given.who !== undefined) setWho(given.who);
    if (given.date !== undefined) setDate(given.date);
    if (index < steps.length - 1) return setIndex(index + 1);
    if (!name || cents === null || !isIsoDate(day)) return setProblem('Da fehlt noch eine Angabe.');
    onSubmit({ supplierName: name, grossCents: cents, invoiceDate: day });
  }

  const last = index === steps.length - 1;
  return (
    <form
      key={step}
      ref={box}
      className="tx1-rise"
      onSubmit={(event) => {
        event.preventDefault();
        next();
      }}
    >
      {steps.length > 1 ? (
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          Frage {index + 1} von {steps.length}
        </p>
      ) : null}

      {step === 'who' ? (
        <>
          <h2 className="tx1-ask-q">
            <label htmlFor="tx1-ask-who">Von wem ist der Beleg?</label>
          </h2>
          {suppliers.length > 0 ? (
            <div className="tx1-chips mt-3">
              {suppliers.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="tx1-chip"
                  disabled={disabled}
                  onClick={() => next({ who: name })}
                >
                  {name}
                </button>
              ))}
            </div>
          ) : null}
          <input
            id="tx1-ask-who"
            className="input tx1-ask-input mt-3"
            value={who}
            onChange={(event) => setWho(event.target.value)}
            placeholder="Geschäft oder Firma"
            maxLength={200}
            autoComplete="off"
            autoFocus={suppliers.length === 0}
          />
        </>
      ) : null}

      {step === 'amount' ? (
        <>
          <h2 className="tx1-ask-q">
            <label htmlFor="tx1-ask-amount">Wie viel steht drauf?</label>
          </h2>
          <p className="mt-1 text-sm text-muted">Der Endbetrag, meist ganz unten auf dem Beleg.</p>
          <div className="relative mt-3 max-w-56">
            <input
              id="tx1-ask-amount"
              className="input tx1-ask-input pr-10 text-right tabular-nums"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              inputMode="decimal"
              placeholder="0,00"
              autoComplete="off"
              autoFocus
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-muted">
              €
            </span>
          </div>
        </>
      ) : null}

      {step === 'date' ? (
        <>
          <h2 className="tx1-ask-q">Von wann ist der Beleg?</h2>
          <div className="tx1-answers">
            <Answer
              title="Heute"
              sub={fmtDate(today)}
              disabled={disabled}
              onClick={() => next({ date: today })}
            />
            <Answer
              title="Gestern"
              sub={fmtDate(yesterday)}
              disabled={disabled}
              onClick={() => next({ date: yesterday })}
            />
          </div>
          <label className="mt-4 block">
            <span className="label">Oder ein anderer Tag</span>
            <input
              type="date"
              className="input tx1-ask-input max-w-56"
              value={date}
              max={today}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        </>
      ) : null}

      {problem ? (
        <div className="mt-3">
          <ErrorNote message={problem} />
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {step !== 'date' || date ? (
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={disabled}>
            {last ? 'Fertig' : 'Weiter'}
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
        {index > 0 ? (
          <button
            type="button"
            className="tx1-btn-ghost"
            onClick={() => {
              setProblem(null);
              setIndex(index - 1);
            }}
          >
            Zurück
          </button>
        ) : onCancel ? (
          <button type="button" className="tx1-btn-ghost" onClick={onCancel}>
            Abbrechen
          </button>
        ) : null}
      </div>
    </form>
  );
}

/**
 * „Schon bezahlt?": ein Tipp für den häufigen Fall, das Datum nur bei
 * Überweisung. Bei einer Lastschrift heißt die Frage „Schon abgebucht?", bei
 * fremder Währung folgt noch der Betrag in Euro, der sich überspringen lässt.
 */
function PaidQuestion({
  item,
  today,
  again,
  disabled,
  onPaid,
  onDebit,
  onOpen,
}: {
  item: AssignmentItem;
  today: string;
  /** Der Beleg liegt schon als „noch zu bezahlen" da; gefragt wird, ob er es inzwischen ist. */
  again: boolean;
  disabled: boolean;
  /** `euroCents`: bei fremder Währung der Betrag in Euro, ohne Vorzeichen; fehlt, wenn sie ihn nicht weiß. */
  onPaid: (paidAt: string, euroCents?: number) => void;
  /** „Wird abgebucht": Der Lieferant zieht den Betrag per Lastschrift ein. */
  onDebit: () => void;
  onOpen: () => void;
}) {
  // Auch eine Korrekturrechnung mit negativem Betrag bringt Geld herein.
  const credit = creditOf(item);
  const debit = item.directDebit && !credit;
  const askEuro = !!item.currency && item.euroCents === undefined;
  const [asking, setAsking] = useState(false);
  const [date, setDate] = useState(today);
  // Bei fremder Währung: der Tag der Zahlung, solange noch der Betrag in Euro gefragt ist.
  const [paidOn, setPaidOn] = useState<string | null>(null);
  const [euro, setEuro] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const valid = isIsoDate(date) && date <= today;
  // Teilschritte innerhalb der Frage: Mit dem Knopf verschwindet der Fokus, die neue Frage bekommt ihn.
  const box = useStepFocus<HTMLDivElement>(paidOn ? 'euro' : asking ? 'tag' : 'frage');
  const wrap = (step: ReactNode) => <div ref={box}>{step}</div>;

  const done = (day: string) => (askEuro ? setPaidOn(day) : onPaid(day));

  if (paidOn) {
    return wrap(
      <form
        className="tx1-rise"
        onSubmit={(event) => {
          event.preventDefault();
          const cents = parseEuro(euro);
          if (cents === null || cents <= 0) {
            return setProblem('Bitte den Betrag in Euro eintragen, zum Beispiel 42,80.');
          }
          setProblem(null);
          onPaid(paidOn, cents);
        }}
      >
        <h2 className="tx1-ask-q">
          <label htmlFor="tx1-ask-euro">
            {credit ? 'Wie viel Euro kamen an?' : 'Wie viel Euro wurden abgebucht?'}
          </label>
        </h2>
        <p className="mt-1 text-sm text-muted">
          {item.grossCents !== null
            ? `Der Beleg lautet auf ${fmtInboundAmount(Math.abs(item.grossCents), item.currency ?? 'EUR')}. `
            : ''}
          Der Betrag in Euro steht auf dem Kontoauszug. Erst damit zählt der Beleg in Summen und
          Konten.
        </p>
        <div className="relative mt-3 max-w-56">
          <input
            id="tx1-ask-euro"
            className="input tx1-ask-input pr-10 text-right tabular-nums"
            value={euro}
            onChange={(event) => setEuro(event.target.value)}
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            autoFocus
          />
          <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-muted">
            €
          </span>
        </div>
        {problem ? (
          <div className="mt-3">
            <ErrorNote message={problem} />
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={disabled}>
            Fertig
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            disabled={disabled}
            onClick={() => onPaid(paidOn)}
          >
            Weiß ich noch nicht
          </button>
          <button
            type="button"
            className="tx1-btn-ghost"
            onClick={() => {
              setProblem(null);
              setPaidOn(null);
            }}
          >
            Zurück
          </button>
        </div>
      </form>,
    );
  }

  if (asking) {
    return wrap(
      <form
        className="tx1-rise"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) done(date);
        }}
      >
        <h2 className="tx1-ask-q">
          <label htmlFor="tx1-ask-paid">
            {credit
              ? 'An welchem Tag kam das Geld?'
              : debit
                ? 'An welchem Tag wurde abgebucht?'
                : 'An welchem Tag haben Sie bezahlt?'}
          </label>
        </h2>
        <p className="mt-1 text-sm text-muted">
          Ungefähr reicht nicht: Der Tag steht auf dem Kontoauszug.
        </p>
        <input
          id="tx1-ask-paid"
          type="date"
          className="input tx1-ask-input mt-3 max-w-56"
          value={date}
          max={today}
          onChange={(event) => setDate(event.target.value)}
        />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="submit" className="btn-primary tx1-btn-lg" disabled={disabled || !valid}>
            Fertig
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tx1-btn-ghost" onClick={() => setAsking(false)}>
            Zurück
          </button>
        </div>
      </form>,
    );
  }

  return wrap(
    <>
      <h2 className="tx1-ask-q">
        {credit
          ? again
            ? 'Ist das Geld inzwischen angekommen?'
            : 'Ist das Geld schon angekommen?'
          : debit
            ? again
              ? 'Ist der Betrag inzwischen abgebucht?'
              : 'Ist der Betrag schon abgebucht?'
            : again
              ? 'Ist das inzwischen bezahlt?'
              : 'Ist das schon bezahlt?'}
      </h2>
      {item.dueDate && debit ? (
        <p
          className={`mt-1 text-sm ${item.debitDue ? 'font-semibold text-primary' : 'text-muted'}`}
        >
          {item.debitDue
            ? `Sollte am ${fmtDate(item.dueDate)} abgebucht sein. Ein Blick auf den Kontoauszug genügt.`
            : `Wird am ${fmtDate(item.dueDate)} abgebucht.`}
        </p>
      ) : item.dueDate && !credit ? (
        <p
          className={`mt-1 text-sm ${item.overdue ? 'font-semibold text-red-700 dark:text-red-300' : 'text-muted'}`}
        >
          {item.overdue
            ? `War fällig am ${fmtDate(item.dueDate)}.`
            : `Fällig am ${fmtDate(item.dueDate)}.`}
        </p>
      ) : null}
      <div className="tx1-answers">
        {credit ? (
          <Answer
            icon={Banknote}
            title="Ja, ist angekommen"
            sub="Tag des Geldeingangs angeben"
            disabled={disabled}
            onClick={() => setAsking(true)}
          />
        ) : debit ? (
          <Answer
            icon={Banknote}
            title="Ja, abgebucht"
            sub="Tag der Abbuchung angeben"
            disabled={disabled}
            onClick={() => setAsking(true)}
          />
        ) : (
          <>
            {again ? (
              <Answer
                icon={Banknote}
                title="Ja, heute bezahlt"
                sub={`Am ${fmtDate(today)}`}
                disabled={disabled}
                onClick={() => done(today)}
              />
            ) : (
              <Answer
                icon={Banknote}
                title="Ja, gleich bezahlt"
                sub={`Bar oder mit Karte${item.invoiceDate ? `, am ${fmtDate(item.invoiceDate)}` : ''}`}
                disabled={disabled}
                onClick={() =>
                  done(item.invoiceDate && item.invoiceDate <= today ? item.invoiceDate : today)
                }
              />
            )}
            <Answer
              icon={CalendarClock}
              title="Ja, an einem anderen Tag"
              sub="Tag der Zahlung angeben"
              disabled={disabled}
              onClick={() => setAsking(true)}
            />
            {/* Auch beim zweiten Mal: Wer erst jetzt sieht, dass abgebucht wird, überweist sonst doppelt. */}
            {!item.selfBilled ? (
              <Answer
                icon={Landmark}
                title="Wird abgebucht"
                sub="Per Lastschrift, Sie überweisen nichts"
                disabled={disabled}
                onClick={onDebit}
              />
            ) : null}
          </>
        )}
        <Answer
          icon={Clock3}
          title={credit || debit ? 'Noch nicht' : 'Noch nicht bezahlt'}
          sub="Bleibt auf dem Stapel liegen"
          disabled={disabled}
          onClick={onOpen}
        />
      </div>
    </>,
  );
}

/**
 * Eine E-Mail ohne Beleg: Was soll damit geschehen? Hingen Anhänge daran, die
 * kein Beleg geworden sind, sagt die Frage, welche und warum (TX1-EIN-008). Ein
 * Kontoauszug darunter wird nicht übernommen; ihn lädt sie selbst hoch.
 */
function MailQuestion({
  item,
  advisorLabel,
  disabled,
  onThrowIn,
  onInvoice,
  onHandOver,
  onReject,
}: {
  item: AssignmentItem;
  advisorLabel: string;
  disabled: boolean;
  onThrowIn: (() => void) | undefined;
  /** „Ist eine Rechnung": Die Angaben trägt sie selbst ein. */
  onInvoice: () => void;
  onHandOver: () => void;
  onReject: () => void;
}) {
  const { paths } = useTaxone();
  const note = inboundDroppedNote(item.dropped);
  const bank = (item.dropped ?? []).some((file) => file.reason === 'bank');
  return (
    <>
      <h2 className="tx1-ask-q">
        {!note
          ? 'Diese E-Mail kam ohne Beleg. Was soll damit geschehen?'
          : // Ein Eintrag „zu viele" steht für `count` Anhänge: gezählt wird nach Dateien.
            (item.dropped ?? []).reduce((sum, file) => sum + Math.max(1, file.count ?? 1), 0) > 1
            ? 'Anhänge dieser E-Mail ließen sich nicht ablegen.'
            : 'Ein Anhang dieser E-Mail ließ sich nicht ablegen.'}
      </h2>
      {note ? (
        <p className="mt-1 text-sm text-muted">
          {note.message} {note.hint}
        </p>
      ) : null}
      <div className="tx1-answers">
        {bank && onThrowIn ? (
          <Answer
            icon={Upload}
            title="Kontoauszug hochladen"
            sub="Aus E-Mails wird keiner übernommen"
            suggested
            disabled={disabled}
            onClick={onThrowIn}
          />
        ) : bank ? (
          <Link href={paths.inbound} className="tx1-answer is-suggested">
            <Upload className="h-5 w-5 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="tx1-answer-title">Kontoauszug hochladen</span>
              <span className="tx1-answer-sub">Aus E-Mails wird keiner übernommen</span>
            </span>
          </Link>
        ) : null}
        <Answer
          icon={Pencil}
          title="Ist eine Rechnung"
          sub="Selbst eintragen"
          disabled={disabled}
          onClick={onInvoice}
        />
        <Answer
          icon={LifeBuoy}
          title={`An ${advisorLabel} abgeben`}
          sub="Wenn Sie nicht sicher sind"
          disabled={disabled}
          onClick={onHandOver}
        />
        <Answer
          icon={Mail}
          title="Brauche ich nicht"
          sub="Kommt zum Aussortierten"
          disabled={disabled}
          onClick={onReject}
        />
      </div>
    </>
  );
}
