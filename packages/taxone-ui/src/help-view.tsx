'use client';

import {
  CalendarCheck,
  CalendarClock,
  CalendarRange,
  Car,
  ChevronRight,
  FilePlus2,
  FolderOpen,
  Inbox,
  Landmark,
  ListChecks,
  MessagesSquare,
  Palette,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tags,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SetupStatus } from '@taxone/core';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote } from './bits';
import { useTaxone } from './config';
import { WelcomeTour } from './onboarding';
import type { TaxonePaths } from './paths';

interface Topic {
  icon: LucideIcon;
  title: string;
  steps: string[];
  link: [string, (paths: TaxonePaths) => string];
}

function topicsOf(
  advisorLabel: string,
  assistant: boolean,
  product: string,
  mailboxAddress: string | null,
): Topic[] {
  return [
    {
      icon: ReceiptText,
      title: 'Eine Rechnung schreiben',
      steps: [
        'Auf der Startseite „Rechnung schreiben" antippen.',
        'Den Kunden wählen oder neu anlegen.',
        'Die Leistung antippen und die Menge eintragen.',
        'Unter den Fragen sehen Sie die Rechnung, am großen Bildschirm rechts daneben. Passt alles, tippen Sie auf „Ausstellen".',
        'Die fertige Rechnung öffnen Sie als PDF und schicken sie Ihrem Kunden.',
      ],
      link: ['Rechnung schreiben', (paths) => paths.newInvoice],
    },
    {
      icon: FilePlus2,
      title: 'Ein Angebot schreiben und zur Rechnung machen',
      steps: [
        'Ein Angebot schreiben Sie wie eine Rechnung.',
        'Sagt der Kunde zu, öffnen Sie das Angebot und tippen auf „Angenommen: Rechnung schreiben".',
        'Die Rechnung steht dann als Entwurf bereit, mit allen Positionen.',
      ],
      link: ['Angebot schreiben', (paths) => paths.newOffer],
    },
    {
      icon: Undo2,
      title: 'Eine Rechnung war falsch',
      steps: [
        'Eine ausgestellte Rechnung lässt sich nicht ändern. Das ist Absicht.',
        'Öffnen Sie die Rechnung und tippen Sie auf „Rechnung stornieren". Es entsteht ein Stornobeleg.',
        'Danach tippen Sie auf „Richtige Rechnung schreiben". Der neue Entwurf hat dieselben Leistungen, Tage und Preise.',
      ],
      link: ['Zu den Rechnungen', (paths) => paths.invoices],
    },
    {
      icon: ShieldCheck,
      title: 'Geld ist eingegangen',
      steps: [
        'Öffnen Sie die Rechnung und tippen Sie auf „Geld ist da".',
        'Überfällige Rechnungen zeigt die Startseite von selbst.',
      ],
      link: ['Zu den Rechnungen', (paths) => paths.invoices],
    },
    {
      icon: Inbox,
      title: 'Belege reinwerfen',
      steps: [
        'Auf der Startseite tippen Sie bei „Beleg reinwerfen" auf „Foto machen" oder ziehen die Datei hinein.',
        // Weiterleiten nur mit eingerichtetem Postfach: Ohne Adresse wüsste sie nicht, wohin.
        ...(mailboxAddress
          ? [`E-Mails mit Rechnungen leiten Sie an ${mailboxAddress} weiter.`]
          : []),
        'Mehr müssen Sie nicht tun. Alles landet auf einem Stapel unter „Belege", nichts geht verloren.',
        `Was ${product} lesen kann, liest es selbst. Den Rest fragt es dort.`,
      ],
      link: ['Zu den Belegen', (paths) => paths.inbound],
    },
    {
      icon: FolderOpen,
      title: 'Die Fragen zu einem Beleg beantworten',
      steps: [
        'Die Startseite zeigt unter „Als Nächstes", wie viele Belege warten. Tippen Sie auf „Jetzt erledigen".',
        `${product} zeigt einen Beleg und stellt eine Frage: wofür er war, ob er bezahlt ist.`,
        'Tippen Sie auf die Antwort. Passt kein Konto, wählen Sie „Etwas anderes".',
        `Sie wissen es nicht? Tippen Sie auf „Weiß ich nicht: an ${advisorLabel} abgeben".`,
        'Unter „Konten" sehen Sie, was in jedem Konto liegt.',
      ],
      link: ['Zu den Belegen', (paths) => paths.assignment],
    },
    {
      icon: Landmark,
      title: 'Den Kontoauszug hineinwerfen',
      steps: [
        `Laden Sie im Online-Banking die Umsätze herunter: als CSV oder CAMT. Eine PDF oder ein Foto des Auszugs kann ${product} nicht lesen.`,
        'Werfen Sie die Datei bei „Belege" hinein, wie einen Beleg.',
        `Was eindeutig ist, ordnet ${product} selbst zu und vermerkt den Zahlungstag: Rechnungsnummer und Betrag stimmen, oder die Bankverbindung des Belegs.`,
        `Zum Rest stellt ${product} je Buchung eine Frage. Fehlt zu einer Abbuchung der Beleg, werfen Sie ihn einfach nach.`,
        `Wissen Sie etwas nicht, tippen Sie auf „${advisorLabel} fragen". Eine falsche Zuordnung nehmen Sie unter „Vom Konto zugeordnet" mit „Lösen" zurück. War das Lösen oder ein Nein ein Versehen, tippen Sie bei der Frage auf „Doch: …".`,
        `Steht dort „Konto abrufen", holt ${product} die Umsätze selbst bei der Bank: PIN eingeben und in der Banking-App freigeben.`,
      ],
      link: ['Zu den Belegen', (paths) => paths.inbound],
    },
    {
      icon: CalendarCheck,
      title: 'Die Tagesfrage beantworten',
      steps: [
        `Am Abend fragt ${product} auf der Startseite: „Hatten Sie heute Einheiten?"`,
        'War niemand da, tippen Sie auf „Nein". Damit ist der Tag erledigt.',
        `Sonst tippen Sie an, wer da war und was es war. ${product} legt je Kunde einen Rechnungsentwurf an.`,
        `Kommt an einem anderen Tag etwas dazu, sammelt ${product} es im selben Entwurf, bis Sie ihn ausstellen.`,
        'In den Einstellungen können Sie sich erinnern lassen oder die Frage abschalten.',
      ],
      link: ['Zur Tagesfrage', (paths) => paths.today],
    },
    {
      icon: Tags,
      title: 'Preise ändern',
      steps: [
        'Ihre Preise bestimmen Sie selbst. Unter „Leistungen" tippen Sie auf einen Preis und tragen den neuen ein.',
        'Der neue Preis gilt für alles, was Sie ab jetzt schreiben. Fertige Rechnungen und angefangene Entwürfe bleiben, wie sie sind.',
        'Soll nur eine Rechnung einen anderen Preis haben, ändern Sie ihn beim Schreiben direkt an der Leistung. Der Katalog bleibt dann, wie er ist.',
        'Wiederholt sich eine Rechnung jeden Monat, behält sie ihren eigenen Preis.',
        `Die Steuer einer Leistung ändern Sie nicht selbst. Das erledigt ${advisorLabel}.`,
      ],
      link: ['Zu den Leistungen', (paths) => paths.catalog],
    },
    {
      icon: CalendarRange,
      title: 'Einmal im Monat: der Monatslauf',
      steps: [
        'Schreiben Sie eine Rechnung jeden Monat gleich, etwa eine Pauschale? Öffnen Sie sie und tippen Sie auf „Jeden Monat so".',
        `Unter „Monatslauf" tippen Sie auf „vorbereiten". ${product} legt dann die Entwürfe des Monats an.`,
        'Dort stehen alle Entwürfe, auch die aus der Tagesfrage. Was fertig ist, ist angehakt; mit einem Tipp stellen Sie alle auf einmal aus.',
        'Ist der Versand eingerichtet, verschicken Sie die Rechnungen gleich dort per E-Mail. Sonst öffnen Sie die PDF und schicken sie selbst.',
        'Auf jeder Rechnung steht ein Code zum Scannen. Ihre Kunden bezahlen damit, ohne etwas abzutippen.',
      ],
      link: ['Zum Monatslauf', (paths) => paths.monthly()],
    },
    {
      icon: CalendarClock,
      title: 'Feste Termine eintragen',
      steps: [
        'Kommt jemand jede Woche am selben Tag? Unter „Heute" tippen Sie auf „Feste Termine" und tragen ein, wer wann kommt.',
        `An solchen Tagen fragt ${product} am Abend nur noch: „War alles wie geplant?" Ein Tipp auf „Ja, genau so" genügt.`,
        'War es anders, tippen Sie auf „Nein, es war anders" und ändern nur das.',
        'Ist alles ausgefallen, tippen Sie auf „Alles ausgefallen". Damit ist der Tag erledigt.',
        'Berechnet wird erst mit Ihrer Antwort. Ein fester Termin allein schreibt keine Rechnung.',
      ],
      link: ['Zu den festen Terminen', (paths) => paths.plan],
    },
    {
      icon: FolderOpen,
      title: 'Für einen Träger je Fall abrechnen',
      steps: [
        'Rechnen Sie mit einem Jugendamt oder einem anderen Träger je Fall ab? Dann legen Sie beim Kunden unter „Projekte" jeden Fall an.',
        'Die Bezeichnung steht so auf der Rechnung. Nehmen Sie die, die der Träger selbst verwendet, und tragen Sie das Aktenzeichen ein, wenn es eines gibt.',
        'Beim Schreiben der Rechnung wählen Sie unter dem Kunden das Projekt. Jede Rechnung gehört zu einem Projekt.',
        `In der Tagesfrage steht jedes Projekt einzeln zur Wahl. ${product} sammelt die Einheiten je Projekt in einem eigenen Entwurf.`,
        `Sind Stunden bewilligt, tragen Sie sie beim Projekt ein. ${product} zeigt dann, wie viele noch übrig sind, und warnt, bevor es zu viele werden.`,
        'Zur ausgestellten Rechnung gibt es den „Leistungsnachweis": die Einheiten Tag für Tag, zum Unterschreiben und Beilegen.',
        'Ist ein Fall beendet, schalten Sie beim Kunden „Abgeschlossen" ein. Er steht dann nicht mehr zur Wahl; die alten Rechnungen bleiben.',
      ],
      link: ['Zu den Kunden', (paths) => paths.customers],
    },
    {
      icon: MessagesSquare,
      title: 'Etwas fragen',
      // Ohne Assistent gehen Fragen direkt an die betreuende Stelle.
      steps: assistant
        ? [
            'Oben rechts tippen Sie auf „Fragen".',
            'Fragen Sie in Ihren Worten: „Was ist als Nächstes dran?" oder „Schreib eine Rechnung an Familie Beispiel".',
            `Eine Rechnung bereitet ${product} als Entwurf vor. Ausstellen tun Sie sie selbst.`,
            `Unter „Belege" tippen Sie unter dem Beleg auf „${product} fragen". ${product} weiß dann, um welchen Beleg es geht.`,
            `Fragen zur Steuer beantwortet ${advisorLabel}. ${product} gibt die Frage weiter; die Antwort steht dann unter „Fragen".`,
          ]
        : [
            'Oben rechts tippen Sie auf „Fragen".',
            'Schreiben Sie Ihre Frage in ein paar Worten auf und geben Sie sie ab.',
            `Es antwortet: ${advisorLabel}. Die Antwort steht dann unter „Fragen" und auf der Startseite.`,
          ],
      link: ['Zu den Fragen', (paths) => paths.questions],
    },
    {
      icon: Car,
      title: 'Fahrten eintragen und abrechnen',
      steps: [
        `Am einfachsten: Unter „Fahrten" tippen Sie vor der Abfahrt auf „Losfahren" und am Ziel auf „Angekommen". ${product} fragt nur, was es noch nicht weiß.`,
        'Oder Sie tippen auf „Fahrt eintragen": Ziel und Anlass.',
        'Die Entfernung geben Sie je Ziel nur einmal ein.',
        'Etwa einmal im Monat tippen Sie auf „Jetzt abrechnen". Es entsteht ein Beleg mit eigener Nummer.',
        `Den Kilometersatz legt ${advisorLabel} fest.`,
      ],
      link: ['Zu den Fahrten', (paths) => paths.travel],
    },
    {
      icon: Palette,
      title: 'Das Aussehen der Rechnungen ändern',
      steps: [
        'Unter Einstellungen, „Rechnungsdesign", wählen Sie Aufbau, Farbe und Logo.',
        'Die Vorschau zeigt jede Änderung sofort. Mit „Speichern" gilt sie für neue Rechnungen.',
      ],
      link: ['Zum Rechnungsdesign', (paths) => paths.design],
    },
    {
      icon: Smartphone,
      title: `${product} auf dem Handy`,
      steps: [
        `Öffnen Sie ${product} im Browser Ihres Handys und melden Sie sich an.`,
        `Unter Einstellungen steht, wie Sie ${product} als App auf den Startbildschirm legen.`,
        'Unten in der Mitte finden Sie „Neu": Rechnung, Angebot, Beleg fotografieren, Fahrt.',
      ],
      link: ['Zu den Einstellungen', (paths) => `${paths.settings}#app`],
    },
  ];
}

/**
 * Seite „Hilfe": die Einführung, der Stand der Einrichtung und kurze Anleitungen
 * zu allem, was man mit taxone tut.
 */
export function HelpView({
  status,
  mailboxAddress = null,
  restartable = true,
  actions: hostActions,
}: {
  status: SetupStatus;
  mailboxAddress?: string | null;
  /**
   * „Von vorn zeigen" anbieten. Einführung und Hinweise gelten der Nutzerin; für
   * die angemeldete Betreuung gibt die Host-Anwendung `false`.
   */
  restartable?: boolean;
  actions: Pick<TaxoneActions, 'markWelcomeSeen' | 'restartOnboarding'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, assistant, product } = useTaxone();
  const [tour, setTour] = useState(false);
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const topics = topicsOf(status.advisorLabel, assistant, product, mailboxAddress);

  const restore = () =>
    startTransition(async () => {
      setRestored(false);
      setError(null);
      // Von vorn heißt: Auch die Einführung öffnet sich gleich noch einmal.
      const result = await actions.restartOnboarding();
      if (!result.ok) return setError(result.error);
      setRestored(true);
      router.refresh();
    });

  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Hilfe</h1>
      <p className="tx1-lead">Kurze Anleitungen zu allem, was Sie mit {product} tun.</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          className="tx1-action tx1-action-primary text-left"
          onClick={() => setTour(true)}
        >
          <span className="tx1-action-icon">
            <Sparkles className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="tx1-action-title block">Einführung ansehen</span>
            <span className="tx1-action-sub block">Fünf Bilder, eine Minute.</span>
          </span>
        </button>
        <Link href={paths.setup} className="tx1-action">
          <span className="tx1-action-icon">
            <ListChecks className="h-6 w-6" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="tx1-action-title block text-primary">Einrichtung</span>
            <span className="tx1-action-sub block text-secondary">
              {status.userDone} von {status.userTotal} Schritten erledigt.
            </span>
          </span>
          <ChevronRight className="tx1-action-arrow h-5 w-5 text-muted" aria-hidden />
        </Link>
      </div>

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">So geht's</h2>
        </div>
        <div className="divide-y divide-border-subtle">
          {topics.map((topic) => (
            <details key={topic.title} className="tx1-help">
              <summary>
                <span className="avatar" aria-hidden>
                  <topic.icon className="h-4 w-4" />
                </span>
                <span className="tx1-row-title min-w-0 flex-1">{topic.title}</span>
                <ChevronRight
                  className="tx1-help-arrow h-4 w-4 shrink-0 text-disabled"
                  aria-hidden
                />
              </summary>
              <div className="tx1-help-body">
                <ol>
                  {topic.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <Link href={topic.link[1](paths)} className="btn-secondary mt-3">
                  {topic.link[0]}
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              </div>
            </details>
          ))}
        </div>
      </section>

      {/* Nur für die Nutzerin: Einführung und Hinweise gelten ihr, nicht der Betreuung. */}
      {restartable ? (
        <section className="card mt-6 flex flex-wrap items-center gap-4 p-4 sm:p-5">
          <div className="min-w-[13rem] flex-1">
            <h2 className="tx1-section-title">Alles noch einmal von vorn</h2>
            <p className="mt-1 text-sm text-muted">
              Zeigt die Einführung, die Erklärungen auf den einzelnen Seiten und die Karte „Erste
              Schritte" noch einmal. An Ihren Daten ändert das nichts.
            </p>
            {restored ? (
              <p role="status" className="alert-success-sm mt-3">
                Einführung und Hinweise sind wieder da.
              </p>
            ) : null}
            {error ? (
              <div className="mt-3">
                <ErrorNote message={error} />
              </div>
            ) : null}
          </div>
          <button type="button" className="btn-secondary" disabled={pending} onClick={restore}>
            <RotateCcw className="h-4 w-4" aria-hidden />
            Von vorn zeigen
          </button>
        </section>
      ) : null}

      <p className="mt-6 text-center text-sm text-muted">
        Ist etwas unklar oder fehlt eine Leistung? Dann hilft: {status.advisorLabel}.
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
