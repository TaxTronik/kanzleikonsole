'use client';

import {
  ArrowLeft,
  Car,
  ChevronRight,
  Download,
  FolderOpen,
  FolderPlus,
  Inbox,
  LifeBuoy,
  Pencil,
  Receipt,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type {
  AccountSummary,
  AdvisorAccountInput,
  LedgerAccountView,
  LedgerOverview,
} from '@taxone/core';
import {
  TRAVEL_ACCOUNT,
  UNASSIGNED_ACCOUNT,
  fmtDate,
  fmtEUR,
  type Booking,
  type LedgerPeriod,
} from '@taxone/core/client';
import { useAction, useActions } from './action-call';
import type { ActionResult, TaxoneActions } from './actions';
import { Dialog, Empty, ErrorNote, Field } from './bits';
import { useTaxone } from './config';
import { PageIntro } from './onboarding';

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Anregungen für die ersten Konten; rein zum Sortieren, ohne steuerliche Bedeutung. */
const SUGGESTIONS = [
  'Futter und Einstreu',
  'Tierarzt und Hufpflege',
  'Fahrzeug und Maschinen',
  'Büro und Telefon',
  'Versicherungen und Beiträge',
  'Sonstiges',
];

type SaveAccount = (
  input: AdvisorAccountInput,
) => Promise<ActionResult<{ id: string; name: string }>>;

/**
 * Konto anlegen oder ändern. Die Nutzerin gibt nur den Namen; Kontonummer und
 * Hinweis sieht und pflegt die betreuende Stelle.
 */
export function AccountDialog({
  open,
  onClose,
  account = null,
  existing = [],
  advisor = false,
  save: hostSave,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  account?: Pick<AccountSummary, 'id' | 'name' | 'ledgerNumber' | 'note'> | null;
  /** Namen der vorhandenen Konten; Anregungen, die es schon gibt, entfallen. */
  existing?: readonly string[];
  advisor?: boolean;
  save: SaveAccount;
  onSaved: (account: { id: string; name: string }) => void;
}) {
  const save = useAction(hostSave);
  const [name, setName] = useState(account?.name ?? '');
  const [ledgerNumber, setLedgerNumber] = useState(account?.ledgerNumber ?? '');
  const [note, setNote] = useState(account?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const taken = new Set(existing.map((entry) => entry.toLowerCase()));
  const ideas = account ? [] : SUGGESTIONS.filter((idea) => !taken.has(idea.toLowerCase()));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setError(null);
    startTransition(async () => {
      const result = await save({
        ...(account ? { id: account.id } : {}),
        name,
        ...(advisor ? { ledgerNumber, note } : {}),
      });
      if (!result.ok) return setError(result.error);
      onSaved(result.data);
    });
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={account ? 'Konto ändern' : 'Neues Konto'}
      dismissOnBackdrop={false}
    >
      <form onSubmit={submit} className="space-y-3">
        <Field
          label="Name"
          hint={account ? undefined : 'So, wie Sie es nennen würden. Zum Beispiel „Futter".'}
        >
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            autoFocus
            required
          />
        </Field>
        {ideas.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {ideas.map((idea) => (
              <button key={idea} type="button" className="tx1-chip" onClick={() => setName(idea)}>
                {idea}
              </button>
            ))}
          </div>
        ) : null}
        {advisor ? (
          <>
            <Field
              label="Kontonummer der Buchhaltung"
              hint="Freiwillig. Erscheint in der Tabelle für die Übergabe."
            >
              <input
                className="input max-w-40"
                value={ledgerNumber}
                onChange={(event) => setLedgerNumber(event.target.value)}
                maxLength={12}
                inputMode="numeric"
              />
            </Field>
            <Field label="Hinweis für die Nutzerin" hint="Was gehört in dieses Konto?">
              <input
                className="input"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={300}
              />
            </Field>
          </>
        ) : null}
        <ErrorNote message={error} />
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn-primary" disabled={pending || !name.trim()}>
            {account ? 'Speichern' : 'Konto anlegen'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function PeriodSelect({
  period,
  periods,
  hrefOf,
}: {
  period: LedgerPeriod;
  periods: readonly LedgerPeriod[];
  hrefOf: (year: number) => string;
}) {
  const router = useRouter();
  const options = periods.some((entry) => entry.year === period.year)
    ? periods
    : [period, ...periods];
  if (options.length < 2) return <span className="badge-gray">{period.label}</span>;
  return (
    <select
      className="input !w-auto"
      aria-label="Zeitraum"
      value={period.year}
      onChange={(event) => router.push(hrefOf(Number(event.target.value)))}
    >
      {options.map((entry) => (
        <option key={entry.year} value={entry.year}>
          {entry.label}
        </option>
      ))}
    </select>
  );
}

const ACCOUNT_ICON = (account: AccountSummary): LucideIcon =>
  account.id === TRAVEL_ACCOUNT
    ? Car
    : account.id === UNASSIGNED_ACCOUNT
      ? Inbox
      : account.side === 'income'
        ? Receipt
        : FolderOpen;

function AccountRow({
  account,
  year,
  advisor,
}: {
  account: AccountSummary;
  year: number;
  advisor: boolean;
}) {
  const { paths } = useTaxone();
  const Icon = ACCOUNT_ICON(account);
  const sub = [
    account.count > 0 ? count(account.count, 'Buchung', 'Buchungen') : 'Noch nichts bezahlt',
    account.openCount > 0 ? `${fmtEUR(account.openCents)} offen` : '',
    account.archived ? 'entfernt' : '',
  ].filter(Boolean);
  return (
    <Link href={paths.account(account.id, year)} className="tx1-row">
      <span className="avatar" aria-hidden>
        <Icon className="h-4 w-4" />
      </span>
      <span className="tx1-row-body">
        <span className="tx1-row-text">
          <span className="tx1-row-title flex flex-wrap items-center gap-x-2">
            <span className="min-w-0">{account.name}</span>
            {advisor && account.ledgerNumber ? (
              <span className="badge-gray shrink-0">{account.ledgerNumber}</span>
            ) : null}
            {advisor && account.origin === 'user' && !account.ledgerNumber ? (
              <span className="badge-yellow shrink-0">ohne Kontonummer</span>
            ) : null}
          </span>
          <span className="tx1-row-sub block">{account.note ?? sub.join(' · ')}</span>
          {account.note ? <span className="tx1-row-sub block">{sub.join(' · ')}</span> : null}
        </span>
        <span className="tx1-amount shrink-0">{fmtEUR(account.paidCents)}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}

/**
 * Seite „Konten": was im Zeitraum hereinkam und hinausging, sortiert nach
 * Konten. Ausgaben sortiert die Nutzerin selbst; Einnahmen und Fahrten führt
 * taxone mit.
 */
export function LedgerView({
  overview,
  advisor = false,
  actions: hostActions,
}: {
  overview: LedgerOverview;
  /** Die betreuende Stelle sieht Kontonummern und pflegt jedes Konto. */
  advisor?: boolean;
  actions: Pick<TaxoneActions, 'saveAccount' | 'saveAdvisorAccount'>;
}) {
  const actions = useActions(hostActions);
  const { paths, product } = useTaxone();
  const [dialog, setDialog] = useState(false);
  const { period } = overview;
  // Ohne Konto zählt nur, wonach der Stapel fragt; Abgegebenes liegt bei der Betreuung.
  const waiting = overview.unassignedWaiting;
  const handedOver = overview.unassignedHandedOver;
  const mayCreate = advisor || !overview.lockAccounts;
  const own = overview.expense.filter((account) => account.origin !== 'system');
  // Bezahltes ohne Konto zählt in „Ausgaben" mit; darum steht es auch als Zeile darunter,
  // sonst ergäben die Zeilen nicht die Summe.
  const unassignedPaid =
    overview.unassigned && overview.unassigned.count > 0 ? overview.unassigned : null;

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Konten</h1>
          <p className="tx1-lead">Wofür Geld hereinkommt und wofür es hinausgeht.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodSelect period={period} periods={overview.periods} hrefOf={paths.accountsYear} />
          {mayCreate ? (
            <button
              type="button"
              className="btn-primary tx1-btn-lg"
              onClick={() => setDialog(true)}
            >
              <FolderPlus className="h-4 w-4" aria-hidden />
              Neues Konto
            </button>
          ) : null}
        </div>
      </div>

      <PageIntro
        id="accounts"
        icon={FolderOpen}
        title="Konten sind Ihre Ordner"
        points={[
          'Unter „Ausgaben" stehen die Konten, in die Sie Ihre Eingangsrechnungen sortieren.',
          `Einnahmen und Fahrten führt ${product} von selbst mit.`,
          'Gezählt wird, was bezahlt ist. Tippen Sie ein Konto an, um zu sehen, was darin liegt.',
        ]}
      />

      <div className="tx1-kpis mt-6">
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Einnahmen {period.label}</p>
          <p className="tx1-kpi-value">{fmtEUR(overview.incomeCents)}</p>
          <p className="tx1-kpi-sub">Bezahlte Rechnungen</p>
        </div>
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Ausgaben {period.label}</p>
          <p className="tx1-kpi-value">{fmtEUR(overview.expenseCents)}</p>
          <p className="tx1-kpi-sub">Bezahltes und Fahrten</p>
        </div>
        <div className="card tx1-kpi col-span-2 min-[900px]:col-span-1">
          <p className="tx1-kpi-label">Noch ohne Konto</p>
          <p className="tx1-kpi-value">{waiting}</p>
          <p className="tx1-kpi-sub">
            {waiting > 0
              ? 'Bitte einsortieren'
              : handedOver > 0
                ? advisor
                  ? 'Den Rest erledigen Sie'
                  : `Den Rest erledigt ${overview.advisorLabel}`
                : 'Alles einsortiert'}
          </p>
        </div>
      </div>

      {waiting > 0 ? (
        <Link href={paths.assignment} className="card mt-4 flex items-center gap-4 p-4 sm:p-5">
          <span className="tx1-orb tx1-orb-attention" aria-hidden>
            <TriangleAlert className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold text-primary">
              {count(waiting, 'Beleg liegt', 'Belege liegen')} noch in keinem Konto
            </span>
            <span className="block text-sm text-muted">Antippen und einsortieren.</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
        </Link>
      ) : handedOver > 0 ? (
        // Abgegebenes fragt der Stapel nicht mehr nach (TX1-EIN-011): ruhig, ohne Warnzeichen.
        <Link
          href={paths.inboundHandedOver}
          className="card mt-4 flex items-center gap-4 p-4 sm:p-5"
        >
          <span className="tx1-orb tx1-orb-ok" aria-hidden>
            <LifeBuoy className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold text-primary">
              {count(handedOver, 'abgegebener Beleg', 'abgegebene Belege')}
            </span>
            <span className="block text-sm text-muted">
              {/* Die betreuende Stelle liest hier über sich selbst. */}
              {advisor ? 'Darum kümmern Sie sich.' : `Darum kümmert sich ${overview.advisorLabel}.`}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
        </Link>
      ) : null}

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Ausgaben</h2>
          <span className="tx1-amount">{fmtEUR(overview.expenseCents)}</span>
        </div>
        {overview.expense.length === 0 ? (
          <Empty
            icon={FolderOpen}
            title="Noch kein Konto"
            text={
              mayCreate
                ? 'Legen Sie Konten an, wie Sie Ordner beschriften würden: Futter, Tierarzt, Büro. Danach sortieren Sie Ihre Eingangsrechnungen hinein.'
                : `Die Konten legt ${overview.advisorLabel} an.`
            }
            action={
              mayCreate ? (
                <button
                  type="button"
                  className="btn-primary tx1-btn-lg"
                  onClick={() => setDialog(true)}
                >
                  <FolderPlus className="h-4 w-4" aria-hidden />
                  Erstes Konto anlegen
                </button>
              ) : undefined
            }
          />
        ) : null}
        {overview.expense.length > 0 || unassignedPaid ? (
          <ul
            className={`divide-y divide-border-subtle${
              overview.expense.length === 0 ? ' border-t border-subtle' : ''
            }`}
          >
            {overview.expense.map((account) => (
              <li key={account.id}>
                <AccountRow account={account} year={period.year} advisor={advisor} />
              </li>
            ))}
            {unassignedPaid ? (
              <li key={unassignedPaid.id}>
                <AccountRow account={unassignedPaid} year={period.year} advisor={advisor} />
              </li>
            ) : null}
          </ul>
        ) : null}
      </section>

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Einnahmen</h2>
          <span className="tx1-amount">{fmtEUR(overview.incomeCents)}</span>
        </div>
        <ul className="divide-y divide-border-subtle">
          {overview.income.map((account) => (
            <li key={account.id}>
              <AccountRow account={account} year={period.year} advisor={advisor} />
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs text-muted">
          Gezählt wird, was in {product} erfasst und im Zeitraum {fmtDate(period.start)} bis{' '}
          {fmtDate(period.end)} bezahlt ist. Das ist Ihre Vorarbeit, keine Buchhaltung. Das Buchen
          übernimmt {overview.advisorLabel}.
        </p>
        <a href={paths.accountsExport(period.year)} className="btn-secondary">
          <Download className="h-4 w-4" aria-hidden />
          Als Tabelle ({period.label})
        </a>
      </div>

      {dialog ? (
        <AccountDialog
          open
          onClose={() => setDialog(false)}
          existing={own.map((account) => account.name)}
          advisor={advisor}
          save={advisor ? actions.saveAdvisorAccount : actions.saveAccount}
          onSaved={() => setDialog(false)}
        />
      ) : null}
    </div>
  );
}

// ----- Ein Konto ---------------------------------------------------------------

function BookingRow({
  booking,
  assign,
}: {
  booking: Booking;
  /** Auswahl „in ein Konto legen" (nur bei Rechnungen ohne Konto). */
  assign?: React.ReactNode;
}) {
  const { paths } = useTaxone();
  const href =
    booking.source === 'inbound'
      ? paths.inboundItem(booking.sourceId)
      : booking.source === 'invoice'
        ? paths.document(booking.sourceId)
        : paths.travelStatement(booking.sourceId);
  const day = booking.date ?? booking.documentDate;
  const text = (
    <>
      <span className="tx1-row-title block">{booking.text || 'Noch ohne Angaben'}</span>
      <span className="tx1-row-sub block">
        {[day ? fmtDate(day) : '', booking.reference].filter(Boolean).join(' · ')}
      </span>
    </>
  );
  const amount = (
    <span className="text-right">
      <span className="tx1-amount block">
        {booking.grossCents !== null ? fmtEUR(booking.grossCents) : (booking.foreignAmount ?? '—')}
      </span>
      {/* Fremde Währung: Gezählt wird der Betrag in Euro, darunter klein der laut Beleg. */}
      {booking.grossCents !== null && booking.foreignAmount ? (
        <span className="block text-xs text-muted">{booking.foreignAmount}</span>
      ) : null}
      {!booking.paid ? <span className="badge-yellow mt-0.5">offen</span> : null}
    </span>
  );
  if (assign) {
    return (
      <div className="tx1-row flex-wrap">
        <div className="tx1-row-body">
          <Link href={href} className="tx1-row-text hover:underline">
            {text}
          </Link>
          {amount}
        </div>
        <div className="w-full sm:w-56">{assign}</div>
      </div>
    );
  }
  return (
    <Link href={href} className="tx1-row">
      <span className="tx1-row-body">
        <span className="tx1-row-text">{text}</span>
        {amount}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </Link>
  );
}

/** Ein Konto mit seinen Buchungen: bezahlt im Zeitraum und noch offen. */
export function LedgerAccountDetail({
  view,
  advisor = false,
  actions: hostActions,
}: {
  view: LedgerAccountView;
  advisor?: boolean;
  actions: Pick<TaxoneActions, 'saveAccount' | 'saveAdvisorAccount' | 'assignInboundAccount'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const { account, period } = view;
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const own = account.origin !== 'system';
  const mayEdit = own && (advisor || view.editable);
  const unassigned = account.id === UNASSIGNED_ACCOUNT;
  const Icon = ACCOUNT_ICON(account);

  // Die Seite lädt jede Action selbst neu (siehe TaxoneActions); kein zweites Rendern.
  function assign(booking: Booking, accountId: string) {
    setError(null);
    startTransition(async () => {
      const result = await actions.assignInboundAccount(booking.sourceId, accountId || null);
      if (!result.ok) setError(result.error);
    });
  }

  function remove() {
    setError(null);
    startTransition(async () => {
      const save = advisor ? actions.saveAdvisorAccount : actions.saveAccount;
      const result = await save({ id: account.id, name: account.name, archived: true });
      if (!result.ok) return setError(result.error);
      router.push(paths.accountsYear(period.year));
    });
  }

  const assignSelect = (booking: Booking) =>
    unassigned && booking.source === 'inbound' ? (
      <select
        className="input"
        aria-label={`Konto für ${booking.text || 'diese Rechnung'}`}
        value=""
        disabled={pending || view.accounts.length === 0}
        onChange={(event) => assign(booking, event.target.value)}
      >
        <option value="">
          {view.accounts.length === 0 ? 'Noch kein Konto angelegt' : 'In ein Konto legen …'}
        </option>
        {view.accounts.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </select>
    ) : undefined;

  return (
    <div className="tx1-page tx1-page-narrow">
      <Link
        href={paths.accountsYear(period.year)}
        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Konten
      </Link>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span className="avatar" aria-hidden>
          <Icon className="h-4 w-4" />
        </span>
        <h1 className="tx1-h1 min-w-0 break-words">{account.name}</h1>
        {account.origin === 'user' ? <span className="badge-brand">Eigenes Konto</span> : null}
        {account.archived ? <span className="badge-gray">Entfernt</span> : null}
        {advisor && account.ledgerNumber ? (
          <span className="badge-gray">{account.ledgerNumber}</span>
        ) : null}
        <span className="ml-auto">
          <PeriodSelect
            period={period}
            periods={view.periods}
            hrefOf={(year) => paths.account(account.id, year)}
          />
        </span>
      </div>
      <p className="tx1-lead">
        {account.note ??
          (unassigned
            ? 'Eingangsrechnungen, die noch in keinem Konto liegen. Legen Sie jede in das passende Konto.'
            : account.id === TRAVEL_ACCOUNT
              ? `Ihre Fahrtkostenabrechnungen. ${product} führt dieses Konto selbst.`
              : account.side === 'income'
                ? `Bezahlte Rechnungen an Ihre Kunden. ${product} führt dieses Konto selbst.`
                : 'Eingangsrechnungen, die Sie hier einsortiert haben.')}
      </p>

      <div className="tx1-kpis mt-6 !grid-cols-2">
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Bezahlt {period.label}</p>
          <p className="tx1-kpi-value">{fmtEUR(account.paidCents)}</p>
          <p className="tx1-kpi-sub">{count(account.count, 'Buchung', 'Buchungen')}</p>
        </div>
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Noch offen</p>
          <p className="tx1-kpi-value">{fmtEUR(account.openCents)}</p>
          <p className="tx1-kpi-sub">{count(account.openCount, 'Rechnung', 'Rechnungen')}</p>
        </div>
      </div>

      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {view.open.length > 0 ? (
        <section className="card mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title">Noch nicht bezahlt</h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {view.open.map((booking) => (
              <li key={booking.key}>
                <BookingRow booking={booking} assign={assignSelect(booking)} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Bezahlt {period.label}</h2>
          {view.bookings.length > 0 ? (
            <span className="tx1-amount">{fmtEUR(account.paidCents)}</span>
          ) : null}
        </div>
        {view.bookings.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-muted">
            In diesem Zeitraum ist hier nichts bezahlt.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {view.bookings.map((booking) => (
              <li key={booking.key}>
                <BookingRow booking={booking} assign={assignSelect(booking)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {mayEdit && !account.archived ? (
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={() => setDialog('edit')}>
            <Pencil className="h-4 w-4" aria-hidden />
            {advisor ? 'Konto ändern' : 'Umbenennen'}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setDialog('remove')}>
            <Trash2 className="h-4 w-4" aria-hidden />
            Konto entfernen
          </button>
        </div>
      ) : own && !advisor && !account.archived ? (
        <p className="mt-6 text-xs text-muted">Dieses Konto pflegt: {view.advisorLabel}.</p>
      ) : null}

      {dialog === 'edit' ? (
        <AccountDialog
          open
          onClose={() => setDialog(null)}
          account={account}
          advisor={advisor}
          save={advisor ? actions.saveAdvisorAccount : actions.saveAccount}
          onSaved={() => setDialog(null)}
        />
      ) : null}

      <Dialog open={dialog === 'remove'} onClose={() => setDialog(null)} title="Konto entfernen?">
        <p className="text-sm text-muted">
          „{account.name}" lässt sich danach nicht mehr auswählen. Was schon darin liegt, bleibt
          dort und zählt weiter mit.
        </p>
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={() => setDialog(null)}>
            Abbrechen
          </button>
          <button type="button" className="btn-danger-outline" disabled={pending} onClick={remove}>
            Entfernen
          </button>
        </div>
      </Dialog>
    </div>
  );
}
