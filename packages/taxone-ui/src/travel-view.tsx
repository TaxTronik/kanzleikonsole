'use client';

import { Car, ChevronRight, FileText, MapPin, Navigation, Plus, Route } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { TravelOverview, TravelStatementView, TripView } from '@taxone/core';
import { fmtDate, fmtEUR, fmtKm, fmtRate, type Place } from '@taxone/core/client';
import { refreshAfterAnswer, useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Dialog, Empty, ErrorNote, Pager, fmtCount } from './bits';
import { useTaxone } from './config';
import { PageIntro } from './onboarding';
import { PlaceFields } from './travel-place';

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** „12.01.2027 bis 20.01.2027", bei einem einzigen Tag nur dieser. */
const periodText = (period: { start: string; end: string }) =>
  period.start === period.end
    ? fmtDate(period.start)
    : `${fmtDate(period.start)} bis ${fmtDate(period.end)}`;

function TripRow({ trip }: { trip: TripView }) {
  const { paths } = useTaxone();
  const body = (
    <>
      <span className="avatar" aria-hidden>
        <Car className="h-4 w-4" />
      </span>
      <span className="tx1-row-body">
        <span className="tx1-row-text">
          <span className="tx1-row-title block">{trip.to.name}</span>
          <span className="tx1-row-sub block">
            {fmtDate(trip.date)} · {trip.purpose}
          </span>
        </span>
        <span className="text-right">
          <span className="tx1-amount block">
            {trip.amountCents !== null ? fmtEUR(trip.amountCents) : fmtKm(trip.meters)}
          </span>
          <span className="tx1-row-sub block">
            {trip.amountCents !== null ? `${fmtKm(trip.meters)} · ` : ''}
            {trip.roundTrip ? 'hin und zurück' : 'eine Strecke'}
          </span>
        </span>
        {trip.statementNumber ? (
          <span className="badge-gray hidden sm:inline-flex">{trip.statementNumber}</span>
        ) : (
          <span className="badge-yellow hidden sm:inline-flex">offen</span>
        )}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
    </>
  );
  // Offene Fahrten lassen sich ändern; abgerechnete führen zu ihrer Abrechnung.
  return (
    <Link
      href={trip.statementId ? paths.travelStatement(trip.statementId) : paths.trip(trip.id)}
      className="tx1-row"
    >
      {body}
    </Link>
  );
}

/**
 * Seite „Fahrten": eintragen, den offenen Stand sehen und mit einem Tipp
 * abrechnen. Die Abrechnung ist ein Beleg mit eigener Nummer.
 */
export function TravelView({
  overview,
  actions: hostActions,
}: {
  overview: TravelOverview;
  actions: Pick<TaxoneActions, 'issueTravelStatement' | 'savePlace'>;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { open, settle, year, tripPage, statementPage, rateCentsPerKm: rate } = overview;
  const base = overview.places.find((place) => place.isBase) ?? null;
  // „Abgerechnet werden alle Betriebe: Hof 1 Fahrt, Tiere 2 Fahrten."
  const settleUnits = settle.groups
    .map((group) => {
      const unit = overview.businessUnits.find((entry) => entry.id === group.businessUnitId);
      return `${unit?.shortName ?? group.name} ${count(group.trips, 'Fahrt', 'Fahrten')}`;
    })
    .join(', ');

  function issue() {
    setError(null);
    startTransition(async () => {
      // Eingefroren wird nur, was sie gesehen hat; sind es inzwischen andere
      // Fahrten, lehnt der Kern ab und die Zahlen kommen frisch.
      const result = await actions.issueTravelStatement({
        expectedTrips: settle.trips,
        expectedFingerprint: settle.fingerprint,
      });
      if (!result.ok) {
        setError(result.error);
        refreshAfterAnswer(router, result);
        return;
      }
      setConfirm(false);
      router.push(paths.travelStatement(result.data.id));
      router.refresh();
    });
  }

  /** Einen vorhandenen Ort zum Ausgangsort machen. */
  function makeBase(place: Place) {
    setBaseError(null);
    startTransition(async () => {
      const result = await actions.savePlace({
        id: place.id,
        name: place.name,
        ...(place.address ? { address: place.address } : {}),
        isBase: true,
      });
      if (!result.ok) return setBaseError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="tx1-page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Fahrten</h1>
          <p className="tx1-lead">Betriebliche Fahrten eintragen und einmal im Monat abrechnen.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={paths.places} className="btn-secondary tx1-btn-lg">
            <MapPin className="h-4 w-4" aria-hidden />
            Orte
          </Link>
          <Link href={paths.newTrip} className="btn-secondary tx1-btn-lg">
            <Plus className="h-4 w-4" aria-hidden />
            Fahrt eintragen
          </Link>
          {/* Zwei Tipps statt eines Formulars; unterwegs führt der Knopf gleich zur Ankunft. */}
          <Link
            href={overview.drive && !overview.drive.stale ? paths.driveArrive : paths.drive}
            className="btn-primary tx1-btn-lg"
          >
            <Navigation className="h-4 w-4" aria-hidden />
            {overview.drive ? 'Angekommen?' : 'Losfahren'}
          </Link>
        </div>
      </div>

      <PageIntro
        id="travel"
        icon={Car}
        title="Fahrten für Ihren Betrieb"
        points={[
          'Tragen Sie jede Fahrt am besten am selben Tag ein: Ziel und Anlass.',
          'Die Entfernung zu einem Ziel geben Sie nur beim ersten Mal ein.',
          'Etwa einmal im Monat tippen Sie auf „Jetzt abrechnen". Daraus wird ein Beleg für Ihre Unterlagen.',
        ]}
      />

      {!base ? (
        <section className="card mt-6 p-5 sm:p-6">
          <h2 className="tx1-section-title">Wo beginnen Ihre Fahrten meistens?</h2>
          <p className="mb-4 mt-1 text-sm text-muted">
            {overview.places.length > 0
              ? 'Tippen Sie einen Ihrer Orte an oder legen Sie einen neuen an.'
              : 'Einmal anlegen.'}{' '}
            Von hier aus merkt sich {product} die Entfernung zu jedem Ziel.
          </p>
          {overview.places.length > 0 ? (
            <div className="mb-5">
              <div className="tx1-answers" role="group" aria-label="Vorhandene Orte">
                {overview.places.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="tx1-answer"
                    disabled={pending}
                    onClick={() => makeBase(place)}
                  >
                    <MapPin className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                    <span className="min-w-0">
                      <span className="tx1-answer-title block break-words">{place.name}</span>
                      {place.address ? (
                        <span className="tx1-answer-sub block break-words">{place.address}</span>
                      ) : null}
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <ErrorNote message={baseError} />
              </div>
            </div>
          ) : null}
          <PlaceFields
            asBase
            savePlace={actions.savePlace}
            onSaved={() => router.refresh()}
            submitLabel="Ausgangsort speichern"
          />
        </section>
      ) : null}

      <div className="tx1-kpis mt-6">
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Noch nicht abgerechnet</p>
          <p className="tx1-kpi-value">
            {open.amountCents !== null ? fmtEUR(open.amountCents) : fmtKm(open.meters)}
          </p>
          <p className="tx1-kpi-sub">
            {count(open.trips, 'Fahrt', 'Fahrten')}
            {open.amountCents !== null ? ` · ${fmtKm(open.meters)}` : ''}
          </p>
        </div>
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Dieses Jahr gefahren</p>
          <p className="tx1-kpi-value">{fmtKm(year.meters)}</p>
          <p className="tx1-kpi-sub">
            {year.amountCents !== null
              ? fmtEUR(year.amountCents)
              : count(year.trips, 'Fahrt', 'Fahrten')}
          </p>
        </div>
        <div className="card tx1-kpi col-span-2 min-[900px]:col-span-1">
          <p className="tx1-kpi-label">Kilometersatz</p>
          <p className="tx1-kpi-value">{rate ? fmtRate(rate) : 'offen'}</p>
          <p className="tx1-kpi-sub">
            {rate
              ? `${overview.advisorLabel} hat ihn festgelegt`
              : `Das erledigt ${overview.advisorLabel}`}
          </p>
        </div>
      </div>

      {/* Abgerechnet wird über alle Betriebe, auch wenn die Übersicht nur einen zeigt. */}
      {settle.trips > 0 ? (
        <section className="card mt-4 flex flex-wrap items-center gap-4 p-4 sm:p-5">
          <span className="tx1-orb tx1-orb-ok" aria-hidden>
            <Route className="h-6 w-6" strokeWidth={2.2} />
          </span>
          {/* Mindestbreite: Am Handy rückt der Knopf in die nächste Zeile. */}
          <div className="min-w-[11rem] flex-1">
            <p className="text-[16px] font-bold text-primary">
              {count(settle.trips, 'Fahrt wartet', 'Fahrten warten')} auf die Abrechnung
            </p>
            <p className="text-sm text-muted">
              {settle.otherUnitTrips > 0
                ? `Davon ${settle.otherUnitTrips === 1 ? '1 aus einem anderen Betrieb' : `${settle.otherUnitTrips} aus anderen Betrieben`}. `
                : ''}
              {rate
                ? 'Mit dem Abrechnen entsteht ein Beleg mit eigener Nummer für Ihre Unterlagen.'
                : `Ohne Kilometersatz lässt sich noch nicht abrechnen. Das erledigt ${overview.advisorLabel}.`}
            </p>
          </div>
          <button
            type="button"
            className="btn-primary tx1-btn-lg w-full sm:w-auto"
            disabled={!rate}
            onClick={() => setConfirm(true)}
          >
            Jetzt abrechnen
          </button>
        </section>
      ) : null}

      <section className="card mt-6 overflow-hidden">
        <div className="card-header">
          <h2 className="tx1-section-title">Ihre Fahrten</h2>
          {tripPage.total > 0 ? (
            <span className="badge-gray">{fmtCount(tripPage.total)}</span>
          ) : null}
        </div>
        {overview.trips.length === 0 ? (
          <Empty
            icon={Car}
            title="Noch keine Fahrt eingetragen"
            text="Tragen Sie eine Fahrt am besten gleich am selben Tag ein. Das dauert wenige Sekunden."
            action={
              <Link href={paths.newTrip} className="btn-primary tx1-btn-lg">
                <Plus className="h-4 w-4" aria-hidden />
                Erste Fahrt eintragen
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {overview.trips.map((trip) => (
              <li key={trip.id}>
                <TripRow trip={trip} />
              </li>
            ))}
          </ul>
        )}
        <Pager
          info={tripPage}
          label="Fahrten"
          to={{
            href: (page) => paths.travelPages({ page, statementPage: statementPage.page }),
          }}
        />
      </section>

      {overview.statements.length > 0 ? (
        <section id="abrechnungen" className="card mt-6 overflow-hidden">
          <div className="card-header">
            <h2 className="tx1-section-title">Abrechnungen</h2>
          </div>
          <ul className="divide-y divide-border-subtle">
            {overview.statements.map((statement) => (
              <li key={statement.id}>
                <Link href={paths.travelStatement(statement.id)} className="tx1-row">
                  <span className="avatar" aria-hidden>
                    <FileText className="h-4 w-4" />
                  </span>
                  <span className="tx1-row-body">
                    <span className="tx1-row-text">
                      <span className="tx1-row-title block">{statement.number}</span>
                      <span className="tx1-row-sub block">
                        {periodText(statement.period)} ·{' '}
                        {count(statement.trips, 'Fahrt', 'Fahrten')}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="tx1-amount block">{fmtEUR(statement.amountCents)}</span>
                      <span className="tx1-row-sub block">{fmtKm(statement.meters)}</span>
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-disabled" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <Pager
            info={statementPage}
            label="Abrechnungen"
            to={{
              href: (page) =>
                `${paths.travelPages({ page: tripPage.page, statementPage: page })}#abrechnungen`,
            }}
          />
        </section>
      ) : null}

      <Dialog open={confirm} onClose={() => setConfirm(false)} title="Fahrten jetzt abrechnen?">
        <p className="text-sm text-muted">
          {count(settle.trips, 'Fahrt', 'Fahrten')} mit zusammen{' '}
          <strong className="text-primary">{fmtKm(settle.meters)}</strong>
          {settle.amountCents !== null ? (
            <>
              {' '}
              ergeben <strong className="text-primary">{fmtEUR(settle.amountCents)}</strong>
            </>
          ) : null}
          . Die Abrechnung bekommt eine Nummer. Danach lassen sich diese Fahrten nicht mehr ändern.
        </p>
        {settle.otherUnitTrips > 0 ? (
          <p className="mt-2 text-sm text-muted">
            Abgerechnet werden alle Betriebe: {settleUnits}.
          </p>
        ) : null}
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn-secondary tx1-btn-lg"
            onClick={() => setConfirm(false)}
          >
            Noch nicht
          </button>
          <button
            type="button"
            className="btn-primary tx1-btn-lg"
            disabled={pending || settle.trips === 0}
            onClick={issue}
          >
            {pending ? 'Rechnet ab …' : 'Ja, abrechnen'}
          </button>
        </div>
      </Dialog>
    </div>
  );
}

/** Eine ausgestellte Fahrtkostenabrechnung mit ihren Fahrten und der PDF. */
export function TravelStatementDetail({ view }: { view: TravelStatementView }) {
  const { paths } = useTaxone();
  const { statement } = view;
  const several = statement.groups.length > 1;
  return (
    <div className="tx1-page tx1-page-narrow">
      <Link href={paths.travel} className="text-sm text-brand-700 hover:underline">
        Zurück zu den Fahrten
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Fahrtkostenabrechnung</p>
          <h1 className="tx1-h1">{statement.number}</h1>
          <p className="tx1-lead">
            Abgerechnet am {fmtDate(statement.issueDate)} · {fmtRate(statement.rateCentsPerKm)}
          </p>
        </div>
        {view.hasPdf ? (
          <a
            href={paths.file(statement.id, 'pdf')}
            target="_blank"
            rel="noreferrer"
            className="btn-primary tx1-btn-lg"
          >
            <FileText className="h-4 w-4" aria-hidden />
            PDF öffnen
          </a>
        ) : null}
      </div>

      <div className="tx1-kpis mt-6">
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Fahrtkosten</p>
          <p className="tx1-kpi-value">{fmtEUR(statement.amountCents)}</p>
          <p className="tx1-kpi-sub">{count(statement.trips.length, 'Fahrt', 'Fahrten')}</p>
        </div>
        <div className="card tx1-kpi">
          <p className="tx1-kpi-label">Gefahren</p>
          <p className="tx1-kpi-value">{fmtKm(statement.meters)}</p>
          <p className="tx1-kpi-sub">{periodText(statement.period)}</p>
        </div>
      </div>

      {statement.groups.map((group) => (
        <section key={group.businessUnitId} className="card mt-4 overflow-hidden">
          {several ? (
            <div className="card-header">
              <h2 className="tx1-section-title">{group.name}</h2>
              <span className="tx1-amount">
                {fmtKm(group.meters)} · {fmtEUR(group.amountCents)}
              </span>
            </div>
          ) : null}
          <ul className="divide-y divide-border-subtle">
            {statement.trips
              .filter((trip) => trip.businessUnitId === group.businessUnitId)
              .map((trip) => (
                <li key={trip.id} className="tx1-row">
                  <span className="tx1-row-body">
                    <span className="tx1-row-text">
                      <span className="tx1-row-title block">
                        {trip.from.name} – {trip.to.name}
                      </span>
                      <span className="tx1-row-sub block">
                        {fmtDate(trip.date)} · {trip.purpose}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="tx1-amount block">{fmtEUR(trip.amountCents)}</span>
                      <span className="tx1-row-sub block">
                        {fmtKm(trip.meters)} · {trip.roundTrip ? 'hin und zurück' : 'eine Strecke'}
                      </span>
                    </span>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <p className="mt-3 text-xs text-muted">
        Diese Abrechnung ist unveränderlich gespeichert. Geben Sie die PDF mit Ihren übrigen
        Unterlagen weiter.
      </p>
    </div>
  );
}
