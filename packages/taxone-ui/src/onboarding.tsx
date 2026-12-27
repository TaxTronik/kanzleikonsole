'use client';

import {
  ArrowRight,
  Camera,
  Check,
  ChevronRight,
  FolderOpen,
  Inbox,
  ListChecks,
  Mail,
  PartyPopper,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import type { SetupStatus } from '@taxone/core';
import type { HintId, SetupStep } from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote } from './bits';
import { useTaxone } from './config';
import { keepTabInside, returnFocus } from './modal-focus';
import type { TaxonePaths } from './paths';

// ----- Hinweis auf einer Seite -------------------------------------------------

/**
 * „Kurz erklärt": ein Kasten oben auf einer Seite, der beim ersten Besuch sagt,
 * wofür sie da ist. „Verstanden" blendet ihn dauerhaft aus; über die Hilfe
 * kommen alle Hinweise zurück. Ohne Anbindung der Host-Anwendung erscheint er nicht.
 */
export function PageIntro({
  id,
  icon: Icon,
  title,
  points,
}: {
  id: HintId;
  icon: LucideIcon;
  title: string;
  points: readonly string[];
}) {
  const { hints } = useTaxone();
  const [closed, setClosed] = useState(false);
  if (!hints || closed || hints.dismissed.includes(id)) return null;
  return (
    <aside className="tx1-intro" aria-label="Kurz erklärt">
      <span className="tx1-intro-icon" aria-hidden>
        <Icon className="h-5 w-5" />
      </span>
      <div className="tx1-intro-text">
        <p className="tx1-intro-eyebrow">Kurz erklärt</p>
        <p className="tx1-intro-title">{title}</p>
        <ul className="tx1-intro-list">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="btn-secondary shrink-0"
        onClick={() => {
          setClosed(true);
          void hints.dismiss(id);
        }}
      >
        <Check className="h-4 w-4" aria-hidden />
        Verstanden
      </button>
    </aside>
  );
}

// ----- Einführung beim ersten Öffnen -------------------------------------------

interface Slide {
  title: string;
  text: string;
  scene: ReactNode;
}

function slidesOf(advisorLabel: string, mailboxAddress: string | null, product: string): Slide[] {
  // „Weiterleiten" nur mit eingerichtetem Postfach; ohne Adresse gäbe es kein Ziel dafür.
  const inboundTiles: ReadonlyArray<readonly [LucideIcon, string]> = [
    ...(mailboxAddress ? [[Mail, 'Weiterleiten'] as const] : []),
    [Camera, 'Fotografieren'],
    [Upload, 'Hochladen'],
  ];
  return [
    {
      title: 'Schön, dass Sie da sind',
      text: `${product} nimmt Ihnen den Papierkram ab: Rechnungen schreiben, Belege sammeln, Fahrten eintragen. In einer Minute zeigen wir Ihnen, wie.`,
      scene: (
        <div className="tx1-scene">
          <span className="tx1-scene-word">{product}</span>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {(
              [
                [ReceiptText, 'Rechnungen'],
                [Inbox, 'Belege'],
                [FolderOpen, 'Konten'],
              ] as const
            ).map(([Icon, label], index) => (
              <span
                key={label}
                className="tx1-scene-chip"
                style={{ animationDelay: `${index * 90}ms` }}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </span>
            ))}
          </div>
        </div>
      ),
    },
    {
      title: 'Eine Rechnung in drei Schritten',
      text: `Sie wählen den Kunden, die Leistung und die Menge. Preis und Steuer stehen schon bei der Leistung. Den Preis bestimmen Sie selbst, das Steuerliche regelt ${advisorLabel}.`,
      scene: (
        <div className="tx1-scene">
          <div className="flex flex-wrap items-center justify-center gap-2">
            {['Kunde', 'Leistung', 'Fertig'].map((label, index) => (
              <span key={label} className="flex items-center gap-2">
                <span className="tx1-scene-step" style={{ animationDelay: `${index * 120}ms` }}>
                  <span className="tx1-scene-num">{index + 1}</span>
                  {label}
                </span>
                {index < 2 ? <ArrowRight className="h-4 w-4 opacity-60" aria-hidden /> : null}
              </span>
            ))}
          </div>
          <div className="tx1-scene-paper mt-4" aria-hidden>
            <span className="w-2/5" />
            <span className="w-4/5" />
            <span className="w-3/5" />
            <span className="tx1-scene-total w-1/3" />
          </div>
        </div>
      ),
    },
    {
      title: 'Rechnungen, die Sie bekommen',
      text: mailboxAddress
        ? `Leiten Sie sie einfach an ${mailboxAddress} weiter, fotografieren Sie den Beleg oder laden Sie die Datei hoch. Alles landet auf einem Stapel unter „Belege".`
        : 'Fotografieren Sie den Beleg mit dem Handy oder laden Sie die Datei hoch. Alles landet auf einem Stapel unter „Belege", nichts geht mehr verloren.',
      scene: (
        <div className="tx1-scene">
          <div className="flex items-stretch justify-center gap-2.5">
            {inboundTiles.map(([Icon, label], index) => (
              <span
                key={label}
                className="tx1-scene-tile"
                style={{ animationDelay: `${index * 110}ms` }}
              >
                <Icon className="h-6 w-6" aria-hidden />
                <span>{label}</span>
              </span>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-center gap-2 text-sm font-semibold">
            <ArrowRight className="h-4 w-4 rotate-90" aria-hidden />
            <Inbox className="h-5 w-5" aria-hidden />
            Belege
          </div>
        </div>
      ),
    },
    {
      title: 'Ein Beleg, eine Frage',
      text: `Belege werfen Sie nur hinein. Unter „Belege" zeigt ${product} den obersten Beleg und fragt, wofür er war und ob er bezahlt ist. Sie tippen auf die Antwort; was Sie nicht wissen, geben Sie ab.`,
      scene: (
        <div className="tx1-scene">
          <div className="tx1-scene-card">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-bold">Landhandel</span>
              <span className="font-bold tabular-nums">267,65 €</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <span className="tx1-scene-pick is-picked">
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Futter
              </span>
              <span className="tx1-scene-pick">Tierarzt</span>
              <span className="tx1-scene-pick">Büro</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: `${product} passt mit auf`,
      text: `Unter „Alles in Ordnung?" sehen Sie jederzeit, ob etwas fehlt. Was steuerlich zu entscheiden ist, entscheidet ${advisorLabel}, nicht Sie.`,
      scene: (
        <div className="tx1-scene">
          <span className="tx1-scene-orb">
            <ShieldCheck className="h-9 w-9" strokeWidth={2.2} aria-hidden />
          </span>
          <p className="mt-3 text-center text-[15px] font-bold">Alles in Ordnung.</p>
        </div>
      ),
    },
  ];
}

/**
 * Die Einführung: fünf Bilder, was taxone tut. Erscheint beim ersten Öffnen von
 * selbst und lässt sich über Hilfe und Einrichtung wieder aufrufen.
 */
export function WelcomeTour({
  advisorLabel,
  mailboxAddress = null,
  onFinish,
  onClose,
}: {
  advisorLabel: string;
  mailboxAddress?: string | null;
  /** Merkt sich, dass die Einführung gesehen ist. */
  onFinish?: () => Promise<unknown>;
  onClose: () => void;
}) {
  const router = useRouter();
  const { paths, product } = useTaxone();
  const slides = slidesOf(advisorLabel, mailboxAddress, product);
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  // Wer die Einführung geöffnet hat (etwa „Einführung ansehen"), bekommt den Fokus danach
  // zurück. Gemerkt beim ersten Zeichnen, bevor „Weiter" (autoFocus) ihn nimmt.
  const [opener] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const last = index === slides.length - 1;
  const slide = slides[index]!;

  const finish = (target?: string) => {
    onClose();
    // Erst merken, dann weitergehen: Die Antwort des Servers lädt die Seite neu
    // und würde einen gleichzeitigen Seitenwechsel verschlucken.
    void Promise.resolve(onFinish?.())
      .catch(() => undefined)
      .then(() => {
        if (target) router.push(target);
      });
  };
  // Tastatur: Pfeile blättern, Escape überspringt, Tab bleibt in der Einführung.
  // Der Hintergrund rollt nicht mit.
  const keys = useRef({ finish, setIndex, count: slides.length });
  useEffect(() => {
    keys.current = { finish, setIndex, count: slides.length };
  });
  useEffect(() => {
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      const { finish: done, setIndex: go, count } = keys.current;
      if (event.key === 'Escape') done();
      if (event.key === 'ArrowRight') go((current) => Math.min(count - 1, current + 1));
      if (event.key === 'ArrowLeft') go((current) => Math.max(0, current - 1));
      keepTabInside(dialog.current, event);
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      returnFocus(opener);
    };
  }, [opener]);

  return (
    <div className="tx1-tour-backdrop">
      <div
        ref={dialog}
        className="tx1-tour"
        role="dialog"
        aria-modal="true"
        aria-label={`Einführung in ${product}`}
        tabIndex={-1}
      >
        <button type="button" className="tx1-tour-skip" onClick={() => finish()}>
          Überspringen
          <X className="h-4 w-4" aria-hidden />
        </button>

        {/* key: Jedes Bild blendet neu ein. */}
        <div key={index} className="tx1-tour-stage">
          {slide.scene}
        </div>

        <div className="tx1-tour-body" aria-live="polite">
          <p className="tx1-tour-count">
            {index + 1} von {slides.length}
          </p>
          <h2 className="tx1-tour-title">{slide.title}</h2>
          <p className="tx1-tour-text">{slide.text}</p>
        </div>

        <div className="tx1-tour-foot">
          <div className="tx1-tour-dots" role="tablist" aria-label="Bilder der Einführung">
            {slides.map((entry, position) => (
              <button
                key={entry.title}
                type="button"
                role="tab"
                aria-selected={position === index}
                aria-label={`Bild ${position + 1}: ${entry.title}`}
                onClick={() => setIndex(position)}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {index > 0 ? (
              <button type="button" className="btn-secondary" onClick={() => setIndex(index - 1)}>
                Zurück
              </button>
            ) : null}
            {last ? (
              <>
                <button type="button" className="btn-secondary" onClick={() => finish()}>
                  Erst umsehen
                </button>
                <button type="button" className="btn-primary" onClick={() => finish(paths.setup)}>
                  Einrichtung starten
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => setIndex(index + 1)}
                autoFocus
              >
                Weiter
                <ArrowRight className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ----- Einrichtung -------------------------------------------------------------

function hrefOf(step: SetupStep, paths: TaxonePaths): string | null {
  switch (step.target) {
    case 'settings':
      return paths.settings;
    case 'design':
      return paths.design;
    case 'install':
      return `${paths.settings}#app`;
    case 'newInvoice':
      return paths.newInvoice;
    case 'inbound':
      return paths.inbound;
    case 'assignment':
      return paths.assignment;
    case 'newTrip':
      return paths.newTrip;
    case 'advisor':
      return paths.advisor;
    case 'catalog':
      return paths.catalog;
    case 'accounts':
      return paths.accounts;
    default:
      return null;
  }
}

/** Fortschritt als Ring mit der Zahl in der Mitte. */
function Ring({ done, total }: { done: number; total: number }) {
  const radius = 20;
  const length = 2 * Math.PI * radius;
  const share = total > 0 ? done / total : 0;
  return (
    <span className="tx1-ring" role="img" aria-label={`${done} von ${total} erledigt`}>
      <svg viewBox="0 0 48 48" aria-hidden>
        <circle cx="24" cy="24" r={radius} className="tx1-ring-track" />
        <circle
          cx="24"
          cy="24"
          r={radius}
          className="tx1-ring-value"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - share)}
        />
      </svg>
      <span className="tx1-ring-text">
        {done}/{total}
      </span>
    </span>
  );
}

function StepRow({
  step,
  number,
  linked,
  onCheck,
  pending,
}: {
  step: SetupStep;
  number: number;
  /** Ob der Schritt für die Person, die gerade schaut, ein Link ist. */
  linked: boolean;
  onCheck?: (checked: boolean) => void;
  pending?: boolean;
}) {
  const { paths } = useTaxone();
  const href = linked ? hrefOf(step, paths) : null;
  const body = (
    <>
      <span className={`tx1-step-mark ${step.done ? 'is-done' : ''}`} aria-hidden>
        {step.done ? <Check className="h-4 w-4" strokeWidth={3} /> : number}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`tx1-row-title block ${step.done ? 'tx1-step-done' : ''}`}>
          {step.title}
        </span>
        <span className="tx1-row-sub block">{step.text}</span>
        {step.detail ? (
          <span className="tx1-row-sub mt-0.5 block font-semibold">{step.detail}</span>
        ) : null}
      </span>
    </>
  );
  return (
    <li className="flex flex-wrap items-center gap-x-2 pr-3">
      {href ? (
        <Link href={href} className="tx1-row min-w-0 flex-1 basis-56">
          {body}
          {!step.manual ? (
            <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
          ) : null}
        </Link>
      ) : (
        <div className="tx1-row min-w-0 flex-1 basis-56">{body}</div>
      )}
      {step.manual && onCheck ? (
        <button
          type="button"
          className="btn-secondary my-2 ml-auto shrink-0"
          disabled={pending}
          aria-pressed={step.done}
          onClick={() => onCheck(!step.done)}
        >
          {step.done ? 'Doch nicht' : 'Erledigt'}
        </button>
      ) : null}
    </li>
  );
}

type SetupActions = Pick<TaxoneActions, 'setSetupStepChecked' | 'setChecklistHidden'>;

/** Karte „Erste Schritte" auf der Startseite: Fortschritt und die nächsten offenen Schritte. */
export function SetupCard({
  status,
  actions: hostActions,
}: {
  status: SetupStatus;
  actions: SetupActions;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (status.hidden) return null;
  const steps = status.steps.filter((step) => step.audience === 'user');
  const open = steps.filter((step) => !step.done);
  const hide = () =>
    startTransition(async () => {
      setError(null);
      const result = await actions.setChecklistHidden(true);
      if (!result.ok) return setError(result.error);
      router.refresh();
    });
  const errorNote = error ? (
    <div className="w-full">
      <ErrorNote message={error} />
    </div>
  ) : null;

  if (open.length === 0) {
    return (
      <section className="card tx1-rise tx1-rise-2 mt-4 flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <span className="tx1-orb tx1-orb-ok" aria-hidden>
          <PartyPopper className="h-6 w-6" strokeWidth={2.2} />
        </span>
        <div className="min-w-[11rem] flex-1">
          <p className="text-[16px] font-bold text-primary">Alles eingerichtet</p>
          <p className="text-sm text-muted">
            Sie kennen jetzt alle Wege. Die Hilfe finden Sie oben am Fragezeichen.
          </p>
        </div>
        <button type="button" className="btn-secondary" disabled={pending} onClick={hide}>
          Ausblenden
        </button>
        {errorNote}
      </section>
    );
  }
  return (
    <section className="card tx1-rise tx1-rise-2 mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <Ring done={status.userDone} total={status.userTotal} />
        <div className="min-w-[11rem] flex-1">
          <p className="text-[16px] font-bold text-primary">Ihre ersten Schritte</p>
          <p className="text-sm text-muted">
            {status.userDone === 0
              ? `In ein paar Minuten ist ${product} für Sie eingerichtet.`
              : `${status.userDone} von ${status.userTotal} erledigt. Weiter so.`}
          </p>
        </div>
        <button
          type="button"
          className="text-sm text-muted underline-offset-2 enabled:hover:text-primary enabled:hover:underline disabled:opacity-60"
          disabled={pending}
          onClick={hide}
        >
          Ausblenden
        </button>
        {errorNote}
      </div>
      <ul className="divide-y divide-border-subtle border-t border-default">
        {open.slice(0, 3).map((step) => (
          <StepRow key={step.id} step={step} number={steps.indexOf(step) + 1} linked />
        ))}
      </ul>
      <Link
        href={paths.setup}
        className="tx1-row justify-center border-t border-default text-sm font-semibold text-brand-700"
      >
        <ListChecks className="h-4 w-4" aria-hidden />
        Alle Schritte ansehen
      </Link>
    </section>
  );
}

/**
 * Seite „Einrichtung": alle Schritte mit ihrem Stand. Die Nutzerin sieht ihre
 * eigenen als Links und die der betreuenden Stelle zur Kenntnis; die betreuende
 * Stelle erreicht ihre Schritte von hier.
 */
export function SetupView({
  status,
  extra = [],
  advisor = false,
  mailboxAddress = null,
  actions: hostActions,
}: {
  status: SetupStatus;
  /** Schritte der Host-Anwendung, etwa Anmeldung und Postfach. */
  extra?: readonly SetupStep[];
  advisor?: boolean;
  mailboxAddress?: string | null;
  actions: SetupActions & Pick<TaxoneActions, 'markWelcomeSeen'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [tour, setTour] = useState(false);
  const [pending, startTransition] = useTransition();
  // Die Meldung steht in der Gruppe des Schritts, bei dem der Knopf gedrückt wurde.
  const [error, setError] = useState<{ stepId: string; message: string } | null>(null);
  const own = status.steps.filter((step) => step.audience === 'user');
  const theirs = [...status.steps.filter((step) => step.audience === 'advisor'), ...extra];
  const check = (step: SetupStep) => (checked: boolean) =>
    startTransition(async () => {
      setError(null);
      const result = await actions.setSetupStepChecked(step.id, checked);
      if (!result.ok) return setError({ stepId: step.id, message: result.error });
      router.refresh();
    });
  const groups: Array<[string, string, SetupStep[]]> = [
    [
      'Einmal einrichten',
      'Das machen Sie nur am Anfang.',
      own.filter((step) => step.group === 'setup'),
    ],
    [
      'Zum ersten Mal ausprobieren',
      'Jeder Weg einmal, dann sitzt er.',
      own.filter((step) => step.group === 'try'),
    ],
  ];
  const share = status.userTotal > 0 ? status.userDone / status.userTotal : 0;

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Einrichtung</h1>
      <p className="tx1-lead">
        {status.userDone === status.userTotal
          ? 'Alles erledigt. Sie können jeden Schritt jederzeit wieder aufrufen.'
          : `Schritt für Schritt. Was erledigt ist, hakt ${product} von selbst ab.`}
      </p>

      <div className="card mt-6 flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <Ring done={status.userDone} total={status.userTotal} />
        <div className="min-w-[11rem] flex-1">
          <p className="text-[16px] font-bold text-primary">
            {status.userDone} von {status.userTotal} Schritten erledigt
          </p>
          <div className="tx1-bar mt-2" aria-hidden>
            <span style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
        </div>
        <button type="button" className="btn-secondary" onClick={() => setTour(true)}>
          <Sparkles className="h-4 w-4" aria-hidden />
          Einführung ansehen
        </button>
      </div>

      {groups.map(([title, text, steps]) => (
        <section key={title} className="card mt-6 overflow-hidden">
          <div className="card-header">
            <div>
              <h2 className="tx1-section-title">{title}</h2>
              <p className="text-xs text-muted">{text}</p>
            </div>
            <span className="badge-gray">
              {steps.filter((step) => step.done).length}/{steps.length}
            </span>
          </div>
          <ul className="divide-y divide-border-subtle">
            {steps.map((step) => (
              <StepRow
                key={step.id}
                step={step}
                number={own.indexOf(step) + 1}
                linked
                pending={pending}
                {...(step.manual ? { onCheck: check(step) } : {})}
              />
            ))}
          </ul>
          {error && steps.some((step) => step.id === error.stepId) ? (
            <div className="border-t border-default p-4">
              <ErrorNote message={error.message} />
            </div>
          ) : null}
        </section>
      ))}

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="tx1-section-title">Das erledigt: {status.advisorLabel}</h2>
            <p className="text-xs text-muted">
              {advisor
                ? 'Diese Schritte liegen bei Ihnen.'
                : 'Darum müssen Sie sich nicht kümmern. Hier sehen Sie nur den Stand.'}
            </p>
          </div>
          <span className="badge-gray">
            {theirs.filter((step) => step.done).length}/{theirs.length}
          </span>
        </div>
        <ul className="divide-y divide-border-subtle">
          {theirs.map((step, index) => (
            <StepRow key={step.id} step={step} number={index + 1} linked={advisor} />
          ))}
        </ul>
      </section>

      <p className="mt-6 text-center text-sm text-muted">
        Fragen zur Bedienung?{' '}
        <Link href={paths.help} className="font-semibold text-brand-700 hover:underline">
          Zur Hilfe
        </Link>
      </p>

      {tour ? (
        <WelcomeTour
          advisorLabel={status.advisorLabel}
          mailboxAddress={mailboxAddress}
          onFinish={actions.markWelcomeSeen}
          onClose={() => setTour(false)}
        />
      ) : null}
    </div>
  );
}

/** Stand der Einrichtung für die betreuende Stelle, oben in ihrem Bereich. */
export function AdvisorSetup({
  status,
  extra = [],
}: {
  status: SetupStatus;
  extra?: readonly SetupStep[];
}) {
  const steps = [...status.steps.filter((step) => step.audience === 'advisor'), ...extra];
  const done = steps.filter((step) => step.done).length;
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
        <Ring done={done} total={steps.length} />
        <div className="min-w-[11rem] flex-1">
          <h2 className="tx1-section-title">Einrichtung dieses Bestands</h2>
          <p className="text-sm text-muted">
            {done === steps.length
              ? 'Alles vorbereitet. Die Nutzerin kann loslegen.'
              : 'Was noch fehlt, bevor die Nutzerin loslegen kann.'}
            {` Schritte der Nutzerin: ${status.userDone} von ${status.userTotal} erledigt.`}
          </p>
        </div>
      </div>
      <ul className="divide-y divide-border-subtle border-t border-default">
        {steps.map((step, index) => (
          <StepRow key={step.id} step={step} number={index + 1} linked />
        ))}
      </ul>
    </section>
  );
}
