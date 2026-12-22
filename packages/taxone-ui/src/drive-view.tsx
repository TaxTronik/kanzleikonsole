'use client';

import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Flag,
  Home,
  LoaderCircle,
  MapPin,
  Navigation,
  Pencil,
  Repeat,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { DriveArrival, DriveStatus } from '@taxone/core';
import {
  MAX_LEARN_ACCURACY_METERS,
  MAX_MATCH_ACCURACY_METERS,
  distanceBetween,
  fmtDate,
  fmtKm,
  parseKm,
  type GeoPoint,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { ErrorNote, useStepFocus } from './bits';
import { useTaxone } from './config';

/**
 * Der Standort in diesem Augenblick; `null`, wenn das Gerät keinen liefert, sie
 * ihn nicht freigibt oder er zu ungenau ist. Einen so groben Punkt übergeht der
 * Kern ohnehin; die Seite soll dann nicht behaupten, sie habe ihn sich gemerkt.
 */
function locate(): Promise<GeoPoint | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve(
          coords.accuracy > MAX_MATCH_ACCURACY_METERS
            ? null
            : {
                lat: coords.latitude,
                lon: coords.longitude,
                accuracy: Math.round(coords.accuracy),
              },
        ),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  });
}

/** „14:05 Uhr", an einem anderen Tag mit Datum davor. */
function clockWords(status: DriveStatus, today: string): string {
  const time = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(status.startedAt));
  return status.date === today
    ? `${time} Uhr`
    : `dem ${fmtDate(status.date).slice(0, 6)}, ${time} Uhr`;
}

/** Ein gespeicherter Ort oder der Name eines neuen. */
type Choice = { placeId: string; name: string } | { name: string };

type Question = 'to' | 'from' | 'distance' | 'unit' | 'purpose' | 'back';

/**
 * Seite „Unterwegs": zwei Tipps für eine Fahrt. „Losfahren" merkt sich den
 * Anfang, „Angekommen" fragt nur noch, was taxone nicht weiß, und trägt die
 * Fahrt ein. Ohne Standort geht es genauso; dann wählt sie die Orte selbst.
 */
export function DriveView({
  drive,
  today,
  actions: hostActions,
  arriveNow = false,
}: {
  drive: DriveStatus | null;
  today: string;
  actions: Pick<TaxoneActions, 'startDrive' | 'cancelDrive' | 'driveArrival' | 'completeDrive'>;
  /**
   * Aus „Angekommen" auf der Startseite oder bei den Fahrten: eine laufende Fahrt
   * gleich beenden und den Standort bestimmen, ohne zweiten Tipp. Eine vergessene
   * Fahrt übergeht das; ihr Ziel ist nicht der Standort von heute.
   */
  arriveNow?: boolean;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [locating, setLocating] = useState(false);
  const [position, setPosition] = useState<GeoPoint | null>(null);
  const [arrival, setArrival] = useState<DriveArrival | null>(null);
  const [from, setFrom] = useState<Choice | null>(null);
  const [to, setTo] = useState<Choice | null>(null);
  const [meters, setMeters] = useState<number | null>(null);
  const [unitId, setUnitId] = useState<string | null>(null);
  const [purpose, setPurpose] = useState('');
  const [purposeSet, setPurposeSet] = useState(false);
  const [started, setStarted] = useState<{ from: string | null; located: boolean } | null>(null);
  const [done, setDone] = useState<{
    from: string;
    to: string;
    meters: number;
    roundTrip: boolean;
  } | null>(null);
  // „Doch nicht gefahren" fragt erst nach; der zweite Tipp verwirft.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Nach dem Verwerfen: eine Meldung, wie es weitergeht. `stale`: die vergessene Fahrt.
  const [discarded, setDiscarded] = useState<'live' | 'stale' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const busy = locating || pending;

  const depart = () => {
    setError(null);
    setDiscarded(null);
    setLocating(true);
    void locate().then((point) => {
      setLocating(false);
      startTransition(async () => {
        const result = await actions.startDrive({ position: point });
        if (!result.ok) return setError(result.error);
        setStarted({ from: result.data.from?.name ?? null, located: !!point });
        router.refresh();
      });
    });
  };

  /** Holt, was der Kern über die Ankunft weiß, und startet die Fragen. */
  const ask = (point: GeoPoint | null) => {
    setPosition(point);
    setConfirmDiscard(false);
    setDiscarded(null);
    startTransition(async () => {
      const result = await actions.driveArrival({ position: point });
      if (!result.ok) return setError(result.error);
      const data = result.data;
      setArrival(data);
      setFrom(data.from ? { placeId: data.from.id, name: data.from.name } : null);
      setTo(data.to ? { placeId: data.to.id, name: data.to.name } : null);
      setUnitId(data.businessUnits.length > 1 ? null : (data.defaultBusinessUnitId ?? null));
    });
  };

  const arrive = () => {
    setError(null);
    setLocating(true);
    void locate().then((point) => {
      setLocating(false);
      ask(point);
    });
  };

  /** Eine vergessene Fahrt nachtragen: Wo sie jetzt ist, sagt nichts über das Ziel. */
  const arriveLate = () => {
    setError(null);
    ask(null);
  };

  const discard = () =>
    startTransition(async () => {
      setError(null);
      const stale = !!drive?.stale;
      const result = await actions.cancelDrive();
      if (!result.ok) return setError(result.error);
      setStarted(null);
      setConfirmDiscard(false);
      setDiscarded(stale ? 'stale' : 'live');
      router.refresh();
    });

  const reset = () => {
    setArrival(null);
    setFrom(null);
    setTo(null);
    setMeters(null);
    setPurpose('');
    setPurposeSet(false);
  };

  // Der Merker `?ankunft=1` gilt einmal: Die Sperre hält auch unter StrictMode, und
  // danach verschwindet er aus der Adresse, damit Neuladen oder Zurück nicht noch
  // einmal fragt und ein späteres „Losfahren" auf derselben Seite nicht gleich ankommt.
  const autoArrive = useRef(false);
  useEffect(() => {
    if (!arriveNow || autoArrive.current) return;
    autoArrive.current = true;
    // Ohne laufende Fahrt startet nichts; eine vergessene trägt sie über „Eintragen" nach.
    if (drive && !drive.stale) arrive();
    const url = new URL(window.location.href);
    url.searchParams.delete('ankunft');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    // `arrive` ändert sich mit jedem Rendern; die Sperre lässt ohnehin nur den ersten Lauf zu.
  }, [arriveNow, drive]);

  // Was bei der Ankunft noch fehlt; vor dem Fertig-Zweig, weil der Fokus-Hook daran hängt.
  const known =
    arrival && from && to && 'placeId' in from && 'placeId' in to
      ? distanceBetween(arrival.distances, from.placeId, to.placeId)
      : null;
  const question: Question | null = !arrival
    ? null
    : !to
      ? 'to'
      : !from
        ? 'from'
        : !known && meters === null
          ? 'distance'
          : arrival.businessUnits.length > 1 && !unitId
            ? 'unit'
            : !purposeSet
              ? 'purpose'
              : 'back';
  // Mit der Antwort verschwindet der Knopf; die nächste Frage bekommt den Fokus.
  // Start und Ziel zählen mit: „Start ändern" bei offener Frage nach dem Ziel ändert
  // die Frage nicht, nimmt aber den Knopf weg.
  const stepRef = useStepFocus<HTMLDivElement>(
    done
      ? 'fertig'
      : question
        ? `frage:${question}:${from ? 'start' : '-'}:${to ? 'ziel' : '-'}`
        : drive?.stale
          ? 'alt'
          : drive
            ? 'laufend'
            : 'start',
  );

  // ----- Fertig ---------------------------------------------------------------
  if (done) {
    return (
      <div className="tx1-page tx1-page-narrow">
        <h1 className="tx1-h1">Unterwegs</h1>
        <section ref={stepRef} className="tx1-ask mt-6" aria-label="Eingetragen">
          <div className="tx1-ask-body tx1-rise">
            <p className="tx1-ask-notice" role="status" data-step-focus="">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
              {`Eingetragen: ${done.from} nach ${done.to}, ${fmtKm(done.meters)}${done.roundTrip ? ' hin und zurück' : ''}.`}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href={paths.travel} className="btn-primary tx1-btn-lg">
                Zu den Fahrten
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <button
                type="button"
                className="btn-secondary tx1-btn-lg"
                onClick={() => {
                  setDone(null);
                  reset();
                }}
              >
                Noch eine Fahrt
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // ----- Angekommen: Was fehlt, fragt taxone einzeln -----------------------------
  if (arrival) {
    const taken = [from, to].flatMap((choice) =>
      choice && 'placeId' in choice ? [choice.placeId] : [],
    );
    /** Eine vergessene Fahrt: Sie ist längst woanders, also geht es ums Ziel, nicht ums Jetzt. */
    const late = !!arrival.drive?.stale;

    const finish = (roundTrip: boolean) =>
      startTransition(async () => {
        if (!from || !to) return;
        setError(null);
        const pick = (choice: Choice) =>
          'placeId' in choice ? { placeId: choice.placeId } : { name: choice.name };
        const result = await actions.completeDrive({
          from: pick(from),
          to: pick(to),
          position,
          roundTrip,
          purpose,
          ...(meters !== null && !known ? { oneWayMeters: meters } : {}),
          ...(unitId ? { businessUnitId: unitId } : {}),
        });
        if (!result.ok) return setError(result.error);
        setDone({ from: from.name, to: to.name, meters: result.data.meters, roundTrip });
        setStarted(null);
        router.refresh();
      });

    /** Eine Frage zurück: die zuletzt gegebene Antwort wieder öffnen; ganz vorn zurück zum Anfang. */
    const back = () => {
      if (purposeSet) return setPurposeSet(false);
      if (arrival.businessUnits.length > 1 && unitId) return setUnitId(null);
      if (meters !== null) return setMeters(null);
      if (from && !arrival.from) return setFrom(null);
      if (to && !arrival.to) return setTo(null);
      reset();
    };

    return (
      <div className="tx1-page tx1-page-narrow">
        <h1 className="tx1-h1">Angekommen</h1>
        <p className="tx1-lead">
          {from || to
            ? `${from?.name ?? 'Start offen'} nach ${to?.name ?? 'Ziel offen'}${
                known ? `, ${fmtKm(known.meters)}` : meters !== null ? `, ${fmtKm(meters)}` : ''
              }`
            : `${product} fragt nur, was es nicht weiß.`}
        </p>
        {/* Der Fokus-Block umfasst auch „Start ändern"/„Ziel ändern": Ihr Knopf verschwindet mit dem Tipp. */}
        <div ref={stepRef}>
          {/* Ein falsch erkannter Ort lässt sich ändern. Die Strecke gilt für das alte Ortspaar: weg damit. */}
          {from || to ? (
            <div className="mt-1 flex flex-wrap gap-x-4">
              {from ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setFrom(null);
                    setMeters(null);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Start ändern
                </button>
              ) : null}
              {to ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setTo(null);
                    setMeters(null);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Ziel ändern
                </button>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <div className="mt-4">
              <ErrorNote message={error} />
            </div>
          ) : null}
          <section className="tx1-ask mt-6" aria-label="Fahrt eintragen">
            <div key={question} className="tx1-ask-body tx1-rise">
              {question === 'to' || question === 'from' ? (
                <PlaceQuestion
                  title={
                    question === 'from'
                      ? 'Wo sind Sie losgefahren?'
                      : late
                        ? 'Wohin sind Sie gefahren?'
                        : 'Wo sind Sie jetzt?'
                  }
                  hint={
                    // Kein Hinweis, wenn sie einen erkannten Ort ändert: Erkannt war ja einer.
                    question === 'from' || late || arrival.to
                      ? null
                      : !position
                        ? 'Der Standort war nicht zu bestimmen. Wählen Sie den Ort selbst.'
                        : (position.accuracy ?? 0) > MAX_LEARN_ACCURACY_METERS
                          ? 'Der Standort war zu ungenau. Wählen Sie den Ort selbst.'
                          : // Kein festes Versprechen: Ein Ort mit schon gemerktem Standort lernt nichts dazu.
                            `Hier kennt ${product} noch keinen Ort. Ist er neu, erkennt ${product} ihn beim nächsten Mal.`
                  }
                  places={arrival.places.filter((place) => !taken.includes(place.id))}
                  otherName={question === 'to' ? (from?.name ?? null) : (to?.name ?? null)}
                  onPick={(choice) => (question === 'to' ? setTo(choice) : setFrom(choice))}
                />
              ) : null}

              {question === 'distance' ? (
                <DistanceQuestion straightMeters={arrival.straightMeters} onSubmit={setMeters} />
              ) : null}

              {question === 'unit' ? (
                <>
                  <h2 className="tx1-ask-q">Für welchen Betrieb war die Fahrt?</h2>
                  <div className="tx1-answers">
                    {arrival.businessUnits.map((unit) => (
                      <button
                        key={unit.id}
                        type="button"
                        className={`tx1-answer ${unit.id === arrival.defaultBusinessUnitId ? 'is-suggested' : ''}`}
                        onClick={() => setUnitId(unit.id)}
                      >
                        <span className="tx1-answer-title">{unit.name}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}

              {question === 'purpose' ? (
                <>
                  <h2 className="tx1-ask-q">Wofür war die Fahrt?</h2>
                  {arrival.purposes.length > 0 ? (
                    <div className="tx1-answers">
                      {arrival.purposes.map((entry) => (
                        <button
                          key={entry}
                          type="button"
                          className="tx1-answer"
                          onClick={() => {
                            setPurpose(entry);
                            setPurposeSet(true);
                          }}
                        >
                          <span className="tx1-answer-title min-w-0 break-words">{entry}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <form
                    className="mt-4 flex flex-wrap gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (purpose.trim()) setPurposeSet(true);
                    }}
                  >
                    <label htmlFor="tx1-drive-purpose" className="sr-only">
                      Anlass der Fahrt
                    </label>
                    <input
                      id="tx1-drive-purpose"
                      className="input tx1-ask-input min-w-[12rem] flex-1"
                      maxLength={200}
                      placeholder="z. B. Tierarzt, Futter holen"
                      value={purpose}
                      onChange={(event) => setPurpose(event.target.value)}
                    />
                    <button
                      type="submit"
                      className="btn-primary tx1-btn-lg"
                      disabled={!purpose.trim()}
                    >
                      Weiter
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </button>
                  </form>
                </>
              ) : null}

              {question === 'back' ? (
                <>
                  <h2 className="tx1-ask-q">Fahren Sie denselben Weg zurück?</h2>
                  <div className="tx1-answers">
                    <button
                      type="button"
                      className="tx1-answer"
                      disabled={pending}
                      onClick={() => finish(true)}
                    >
                      <Repeat className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">Ja, hin und zurück</span>
                        <span className="tx1-answer-sub block">
                          {product} trägt beide Strecken ein
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tx1-answer"
                      disabled={pending}
                      onClick={() => finish(false)}
                    >
                      <Flag className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                      <span>
                        <span className="tx1-answer-title block">Nein, nur diese Strecke</span>
                        <span className="tx1-answer-sub block">
                          Für den Rückweg tippen Sie wieder „Losfahren"
                        </span>
                      </span>
                    </button>
                  </div>
                </>
              ) : null}
            </div>
            <div className="tx1-ask-foot">
              <button type="button" className="tx1-ask-link" disabled={pending} onClick={back}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                Zurück
              </button>
              <Link
                href={arrival.drive ? `${paths.newTrip}?unterwegs=1` : paths.newTrip}
                className="tx1-ask-link"
              >
                Lieber von Hand eintragen
              </Link>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ----- Vor der Fahrt oder unterwegs ---------------------------------------------
  return (
    <div className="tx1-page tx1-page-narrow">
      <h1 className="tx1-h1">Unterwegs</h1>
      <p className="tx1-lead">
        Zwei Tipps für eine Fahrt: „Losfahren" und „Angekommen". {product} merkt sich nur diese
        beiden Punkte, keinen Weg dazwischen.
      </p>
      {error ? (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <section
        ref={stepRef}
        className="tx1-ask mt-6"
        aria-label={drive ? 'Laufende Fahrt' : 'Fahrt beginnen'}
      >
        <div className="tx1-ask-body tx1-rise">
          {drive?.stale ? (
            <>
              {/* Über zwölf Stunden unterwegs: wohl vergessen, „Angekommen" zu tippen. */}
              <h2 className="tx1-ask-q">{`Fahrt vom ${fmtDate(drive.date).slice(0, 6)} noch eintragen?`}</h2>
              {drive.from ? (
                <p className="mt-1 text-sm text-muted">{`Losgefahren bei „${drive.from.name}".`}</p>
              ) : null}
              <div className="tx1-answers">
                <button
                  type="button"
                  className="tx1-answer is-suggested"
                  disabled={busy}
                  onClick={arriveLate}
                >
                  <MapPin className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                  <span>
                    <span className="tx1-answer-title block">Eintragen</span>
                    <span className="tx1-answer-sub block">{product} fragt nach dem Ziel</span>
                  </span>
                </button>
                <button type="button" className="tx1-answer" disabled={busy} onClick={discard}>
                  <X className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                  <span>
                    <span className="tx1-answer-title block">Verwerfen</span>
                    <span className="tx1-answer-sub block">Doch nicht gefahren</span>
                  </span>
                </button>
              </div>
            </>
          ) : drive ? (
            <>
              <p className="tx1-question-meta">{`Unterwegs seit ${clockWords(drive, today)}`}</p>
              <h2 className="tx1-ask-q">
                {drive.from
                  ? `Sie sind bei „${drive.from.name}" losgefahren.`
                  : 'Sie sind losgefahren.'}
              </h2>
              {started && !started.from ? (
                <p className="mt-1 text-sm text-muted">
                  {started.located
                    ? `Den Startpunkt hat sich ${product} gemerkt. Wie der Ort heißt, fragt es bei der Ankunft.`
                    : `Der Standort war nicht zu bestimmen. Von wo Sie losgefahren sind, fragt ${product} bei der Ankunft.`}
                </p>
              ) : null}
              <div className="mt-4">
                <button
                  type="button"
                  className="btn-primary tx1-btn-lg w-full sm:w-auto"
                  disabled={busy}
                  onClick={arrive}
                >
                  {locating ? (
                    <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden />
                  ) : (
                    <MapPin className="h-5 w-5" aria-hidden />
                  )}
                  {locating ? 'Standort wird bestimmt …' : 'Angekommen'}
                </button>
              </div>
            </>
          ) : (
            <>
              {discarded ? (
                <p className="tx1-ask-notice mb-4" role="status">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                  {discarded === 'stale'
                    ? 'Fahrt verworfen. Sind Sie doch gefahren, tragen Sie die Fahrt von Hand ein.'
                    : 'Fahrt verworfen. Waren Sie doch unterwegs, tippen Sie bei der Ankunft „Ich bin schon da".'}
                </p>
              ) : null}
              <h2 className="tx1-ask-q">Fahren Sie jetzt los?</h2>
              <div className="tx1-answers">
                <button
                  type="button"
                  className="tx1-answer is-suggested"
                  disabled={busy}
                  onClick={depart}
                >
                  {locating ? (
                    <LoaderCircle
                      className="h-5 w-5 shrink-0 animate-spin text-brand-600"
                      aria-hidden
                    />
                  ) : (
                    <Navigation className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                  )}
                  <span>
                    <span className="tx1-answer-title block">
                      {locating ? 'Standort wird bestimmt …' : 'Losfahren'}
                    </span>
                    <span className="tx1-answer-sub block">
                      Bei der Ankunft tippen Sie „Angekommen"
                    </span>
                  </span>
                </button>
                <button type="button" className="tx1-answer" disabled={busy} onClick={arrive}>
                  <Check className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                  <span>
                    <span className="tx1-answer-title block">Ich bin schon da</span>
                    <span className="tx1-answer-sub block">
                      Vergessen zu tippen? {product} fragt nach dem Start
                    </span>
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
        <div className="tx1-ask-foot">
          {drive && !drive.stale && confirmDiscard ? (
            // Erst der zweite Tipp verwirft: Ein Fehltipp unterwegs soll den Anfang nicht kosten.
            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-1"
              role="group"
              aria-label="Fahrt verwerfen?"
            >
              <span className="text-sm font-semibold text-primary">
                {`Fahrt seit ${clockWords(drive, today)} verwerfen?`}
              </span>
              <button type="button" className="tx1-ask-link" disabled={busy} onClick={discard}>
                Ja, verwerfen
              </button>
              <button
                type="button"
                className="tx1-ask-link"
                autoFocus
                disabled={pending}
                onClick={() => setConfirmDiscard(false)}
              >
                Nein, weiterfahren
              </button>
            </div>
          ) : (
            <>
              {drive && !drive.stale ? (
                <button
                  type="button"
                  className="tx1-ask-link"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setConfirmDiscard(true);
                  }}
                >
                  Doch nicht gefahren: verwerfen
                </button>
              ) : null}
              <Link
                href={drive ? `${paths.newTrip}?unterwegs=1` : paths.newTrip}
                className="tx1-ask-link"
              >
                Fahrt von Hand eintragen
              </Link>
              <Link href={paths.travel} className="tx1-ask-link">
                Zu den Fahrten
              </Link>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** Vergleichsform eines Ortsnamens wie im Kern: ohne Groß/klein und doppelte Leerzeichen. */
const nameKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** „Wo sind Sie?": ein gespeicherter Ort oder ein neuer Name. */
function PlaceQuestion({
  title,
  hint,
  places,
  otherName,
  onPick,
}: {
  title: string;
  hint: string | null;
  places: readonly { id: string; name: string; isBase?: boolean }[];
  /** Der schon gewählte Ort am anderen Ende der Fahrt; derselbe Name wäre derselbe Ort. */
  otherName?: string | null;
  onPick(choice: Choice): void;
}) {
  const [name, setName] = useState('');
  const [same, setSame] = useState(false);
  const other = otherName ? nameKey(otherName) : null;
  const shown = other ? places.filter((place) => nameKey(place.name) !== other) : places;
  return (
    <>
      <h2 className="tx1-ask-q">{title}</h2>
      {hint ? <p className="mt-1 text-sm text-muted">{hint}</p> : null}
      {shown.length > 0 ? (
        <div className="tx1-answers">
          {shown.map((place) => (
            <button
              key={place.id}
              type="button"
              className="tx1-answer"
              onClick={() => onPick({ placeId: place.id, name: place.name })}
            >
              {place.isBase ? (
                <Home className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
              ) : (
                <MapPin className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
              )}
              <span className="tx1-answer-title min-w-0 break-words">{place.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          if (other && nameKey(name) === other) return setSame(true);
          onPick({ name: name.trim() });
        }}
      >
        <label htmlFor="tx1-drive-place" className="sr-only">
          Name eines neuen Orts
        </label>
        <input
          id="tx1-drive-place"
          className="input tx1-ask-input min-w-[12rem] flex-1"
          maxLength={120}
          placeholder="Neuer Ort, z. B. Tierarzt Dr. Beispiel"
          value={name}
          aria-describedby={same ? 'tx1-drive-place-same' : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setSame(false);
          }}
        />
        <button type="submit" className="btn-secondary tx1-btn-lg" disabled={!name.trim()}>
          Neuer Ort
        </button>
      </form>
      {same ? (
        <p id="tx1-drive-place-same" className="mt-2 text-sm text-muted" role="status">
          Start und Ziel sind derselbe Ort. Bitte einen anderen Ort nennen.
        </p>
      ) : null}
    </>
  );
}

/** Die einfache Strecke, einmal je Ortspaar. Die Luftlinie ist nur ein Anhalt. */
function DistanceQuestion({
  straightMeters,
  onSubmit,
}: {
  straightMeters: number | null;
  onSubmit(meters: number): void;
}) {
  const { product } = useTaxone();
  const [text, setText] = useState('');
  const meters = parseKm(text);
  return (
    <>
      <h2 className="tx1-ask-q">Wie weit war die einfache Strecke?</h2>
      <p className="mt-1 text-sm text-muted">
        {straightMeters
          ? `Luftlinie sind es etwa ${fmtKm(straightMeters)}; über die Straße ist es mehr. `
          : ''}
        Das fragt {product} für diese beiden Orte nur einmal.
      </p>
      <form
        className="mt-4 flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (meters) onSubmit(meters);
        }}
      >
        <label htmlFor="tx1-drive-km" className="sr-only">
          Kilometer
        </label>
        <input
          id="tx1-drive-km"
          className="input tx1-ask-input w-32"
          inputMode="decimal"
          placeholder="z. B. 9,4"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <span className="text-sm font-semibold text-secondary">km</span>
        <button type="submit" className="btn-primary tx1-btn-lg" disabled={!meters}>
          Weiter
          <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      </form>
    </>
  );
}
