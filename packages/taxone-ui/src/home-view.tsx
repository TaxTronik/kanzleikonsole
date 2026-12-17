'use client';

import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  BellRing,
  CalendarCheck,
  CalendarRange,
  Car,
  Check,
  ChevronRight,
  FilePlus2,
  Inbox,
  Landmark,
  ListChecks,
  MapPin,
  MessagesSquare,
  PenLine,
  ReceiptText,
  X,
} from 'lucide-react';
import Link from 'next/link';
import type { NextStep, Overview, SetupStatus } from '@taxone/core';
import { fmtEUR } from '@taxone/core/client';
import type { TaxoneActions } from './actions';
import { AskBar } from './assistant';
import { useTaxone } from './config';
import { DocumentRow } from './document-list';
import { SetupCard } from './onboarding';
import { ThrowIn } from './throw-in';

const ORB_ICON = { ok: Check, attention: AlertTriangle, problem: X } as const;

const STEP_ICON = {
  drive: MapPin,
  today: CalendarCheck,
  sort: ListChecks,
  bank: Landmark,
  month: CalendarRange,
  pay: Banknote,
  remind: BellRing,
  draft: PenLine,
  travel: Car,
  none: Check,
} as const;

/** „Als Nächstes": der eine Schritt, den taxone gerade für den wichtigsten hält. */
function NextStepCard({ step }: { step: NextStep }) {
  const { paths } = useTaxone();
  const Icon = STEP_ICON[step.kind];
  const href =
    step.target === 'assignment'
      ? paths.assignment
      : step.target === 'drive'
        ? // „Angekommen" landet gleich bei der Ankunft; beim Nachtragen übergeht die Seite den Merker.
          paths.driveArrive
        : step.target === 'monthly'
          ? paths.monthly()
          : step.target === 'travel'
            ? paths.travel
            : step.target && step.refId
              ? paths[step.target](step.refId)
              : null;
  return (
    <section
      className={`tx1-next tx1-rise mt-5 ${step.kind === 'none' ? 'is-calm' : ''}`}
      aria-label="Als Nächstes"
    >
      <span className="tx1-next-icon" aria-hidden>
        <Icon className="h-6 w-6" strokeWidth={2.2} />
      </span>
      <div className="min-w-[13rem] flex-1">
        <p className="tx1-next-eyebrow">{step.kind === 'none' ? 'Im Moment' : 'Als Nächstes'}</p>
        <h2 className="tx1-next-title">{step.title}</h2>
        <p className="tx1-next-text">{step.text}</p>
      </div>
      {href && step.action ? (
        <Link href={href} className="tx1-next-go w-full sm:w-auto">
          {step.action}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      ) : null}
    </section>
  );
}

/**
 * Startseite: zuerst der eine nächste Schritt, dann das Hineinwerfen, dann die
 * beiden Dinge, die die Nutzerin selbst anfängt, und der Stand auf einen Blick.
 */
export function HomeView({
  overview,
  greeting,
  setup = null,
  setupActions,
}: {
  overview: Overview;
  greeting: string;
  /** Stand der Einrichtung für die Karte „Erste Schritte"; ohne Angabe erscheint sie nicht. */
  setup?: SetupStatus | null;
  setupActions?: Pick<TaxoneActions, 'setSetupStepChecked' | 'setChecklistHidden'>;
}) {
  const { paths } = useTaxone();
  const { settings, health } = overview;
  const OrbIcon = ORB_ICON[health.status];
  const attention = health.findings.filter(
    (finding) => finding.level === 'error' || finding.level === 'warning',
  );
  const passed = health.findings.filter((finding) => finding.level === 'ok').length;
  // Nichts zu klären, aber etwas wartet auf ihre Antwort: das nennt die Karte statt „bestanden".
  const waiting = health.findings.find((finding) => health.waitingRuleIds.includes(finding.ruleId));
  const shareLabel = overview.openInvoices.find((doc) => doc.unitShare)?.unitShare?.label;
  const calm = overview.nextStep.kind === 'none';
  // Belege in fremder Währung ohne Betrag in Euro zählen in `toPayCents` nicht mit. Sie werden eigens
  // genannt, statt mit 0,00 € in der Summe zu verschwinden (wie TX1-PRF-015).
  const toPayForeign = overview.inbound.toPayForeignCount;
  const toPayCounted = overview.inbound.toPayCount - toPayForeign;
  const toPaySum =
    toPayCounted <= 0
      ? toPayForeign === 1
        ? 'In fremder Währung'
        : 'Alle in fremder Währung'
      : `Zusammen ${fmtEUR(overview.inbound.toPayCents)}${
          toPayForeign > 0
            ? `, dazu ${toPayForeign === 1 ? 'eine' : toPayForeign} in fremder Währung`
            : ''
        }`;

  return (
    <div className="tx1-page">
      <div className="tx1-rise">
        <h1 className="tx1-h1">
          {greeting}
          {settings.greetingName ? `, ${settings.greetingName}` : ''}
        </h1>
      </div>

      <NextStepCard step={overview.nextStep} />
      {/* Eine Antwort auf eine abgegebene Frage ist eine Nachricht für sie und steht deshalb oben. */}
      {overview.questions.unseenCount > 0 ? (
        <Link
          href={paths.questions}
          className="card tx1-rise mt-4 flex items-center gap-4 p-4 sm:p-5"
        >
          <span className="tx1-orb tx1-orb-ok" aria-hidden>
            <MessagesSquare className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold text-primary">
              {overview.questions.unseenCount === 1
                ? 'Ihre Frage ist beantwortet'
                : `${overview.questions.unseenCount} Fragen sind beantwortet`}
            </span>
            <span className="block truncate text-sm text-muted">
              Antippen, um die Antwort zu lesen.
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
        </Link>
      ) : null}
      <ThrowIn className="tx1-rise tx1-rise-1 mt-4" />
      <AskBar className="tx1-rise tx1-rise-1 mt-3" />

      <div className="tx1-actions tx1-rise tx1-rise-1 mt-4">
        {/* Hervorgehoben ist immer nur eines: der nächste Schritt oder, ohne ihn, die Rechnung. */}
        <Link href={paths.newInvoice} className={`tx1-action ${calm ? 'tx1-action-primary' : ''}`}>
          <span className="tx1-action-icon">
            <ReceiptText className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className={`tx1-action-title block ${calm ? '' : 'text-primary'}`}>
              Rechnung schreiben
            </span>
            <span className={`tx1-action-sub block ${calm ? '' : 'text-secondary'}`}>
              Kunde, Leistung, fertig.
            </span>
          </span>
          <ArrowRight
            className={`tx1-action-arrow h-5 w-5 ${calm ? '' : 'text-muted'}`}
            aria-hidden
          />
        </Link>
        <Link href={paths.newOffer} className="tx1-action">
          <span className="tx1-action-icon">
            <FilePlus2 className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="tx1-action-title block text-primary">Angebot schreiben</span>
            <span className="tx1-action-sub block text-secondary">
              Wird später mit einem Klick zur Rechnung.
            </span>
          </span>
          <ArrowRight className="tx1-action-arrow h-5 w-5 text-muted" aria-hidden />
        </Link>
      </div>

      {setup && setupActions ? <SetupCard status={setup} actions={setupActions} /> : null}

      {/* Gesamtprüfung ------------------------------------------------------- */}
      <Link
        href={paths.health}
        className="card tx1-rise tx1-rise-2 mt-4 flex items-center gap-4 p-4 sm:p-5"
      >
        <span className={`tx1-orb tx1-orb-${health.status}`} aria-hidden>
          <OrbIcon className="h-6 w-6" strokeWidth={2.4} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-bold text-primary">{health.headline}</span>
          <span className="block truncate text-sm text-muted">
            {attention[0]?.message ??
              waiting?.message ??
              `${passed} ${passed === 1 ? 'Prüfung' : 'Prüfungen'} bestanden. Antippen für Einzelheiten.`}
          </span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
      </Link>

      {/* Eingang: nur, wenn etwas zu bezahlen ist; Neues steht oben als nächster Schritt. */}
      {overview.inbound.toPayCount > 0 ? (
        <Link
          href={paths.inbound}
          className="card tx1-rise tx1-rise-2 mt-4 flex items-center gap-4 p-4 sm:p-5"
        >
          <span
            className={`tx1-orb ${overview.inbound.overdueCount > 0 ? 'tx1-orb-attention' : 'tx1-orb-ok'}`}
            aria-hidden
          >
            <Inbox className="h-6 w-6" strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold text-primary">
              {overview.inbound.toPayCount === 1
                ? '1 Rechnung zu bezahlen'
                : `${overview.inbound.toPayCount} Rechnungen zu bezahlen`}
            </span>
            <span className="block truncate text-sm text-muted">
              {`${toPaySum}${
                overview.inbound.overdueCount > 0
                  ? `, davon ${overview.inbound.overdueCount} überfällig`
                  : ''
              }`}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-disabled" aria-hidden />
        </Link>
      ) : null}

      <div className="tx1-kpis tx1-rise tx1-rise-3 mt-4">
        <Link href={paths.invoices} className="card tx1-kpi">
          <p className="tx1-kpi-label">Noch offen</p>
          <p className="tx1-kpi-value">{fmtEUR(overview.openInvoiceCents)}</p>
          <p className="tx1-kpi-sub">
            {/* In der Ansicht eines Betriebs zählt bei gemischten Rechnungen nur sein Anteil. */}
            {`${overview.openInvoices.length === 1 ? '1 Rechnung' : `${overview.openInvoices.length} Rechnungen`}${
              shareLabel ? `, Anteil ${shareLabel}` : ''
            }`}
          </p>
        </Link>
        <Link href={paths.invoices} className="card tx1-kpi">
          <p className="tx1-kpi-label">Überfällig</p>
          <p
            className={`tx1-kpi-value ${overview.overdueCount > 0 ? '!text-red-700 dark:!text-red-300' : ''}`}
          >
            {overview.overdueCount}
          </p>
          <p className="tx1-kpi-sub">
            {overview.overdueCount === 0 ? 'Alles im Zeitplan' : 'Bitte nachfassen'}
          </p>
        </Link>
        <div className="card tx1-kpi col-span-2 min-[900px]:col-span-1">
          <p className="tx1-kpi-label">Dieses Jahr bezahlt</p>
          <p className="tx1-kpi-value">{fmtEUR(overview.paidThisYearCents)}</p>
          <p className="tx1-kpi-sub">Eingegangene Rechnungsbeträge</p>
        </div>
      </div>

      {overview.drafts.length > 0 ? (
        <section className="card tx1-rise tx1-rise-4 mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title flex items-center gap-2">
              <PenLine className="h-4 w-4 text-brand-600" aria-hidden />
              Angefangen
            </h2>
            <span className="badge-yellow">{overview.drafts.length}</span>
          </div>
          <ul className="divide-y divide-border-subtle">
            {overview.drafts.slice(0, 4).map((doc) => (
              <li key={doc.id}>
                <DocumentRow doc={doc} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card tx1-rise tx1-rise-4 mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Offene Rechnungen</h2>
          <Link href={paths.invoices} className="text-sm text-brand-700 hover:underline">
            Alle anzeigen
          </Link>
        </div>
        {overview.openInvoices.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-muted">
            Keine offene Rechnung. Alles bezahlt.
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {overview.openInvoices.slice(0, 5).map((doc) => (
              <li key={doc.id}>
                <DocumentRow doc={doc} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {overview.openOffers.length > 0 ? (
        <section className="card mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title">Offene Angebote</h2>
            <Link href={paths.offers} className="text-sm text-brand-700 hover:underline">
              Alle anzeigen
            </Link>
          </div>
          <ul className="divide-y divide-border-subtle">
            {overview.openOffers.slice(0, 4).map((doc) => (
              <li key={doc.id}>
                <DocumentRow doc={doc} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
