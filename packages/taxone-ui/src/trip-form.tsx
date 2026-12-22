'use client';

import { MapPin, Navigation, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { TripEditorData, TripInput } from '@taxone/core';
import {
  addDays,
  distanceBetween,
  fmtDate,
  fmtEUR,
  fmtKm,
  fmtRate,
  kmInputValue,
  pairOf,
  parseKm,
  tripAmountCents,
  type Place,
  type PlaceDistance,
} from '@taxone/core/client';
import { useActions } from './action-call';
import type { TaxoneActions } from './actions';
import { Dialog, ErrorNote, Field, Segmented, Stage } from './bits';
import { useTaxone } from './config';
import { PlaceFields } from './travel-place';

type TripActions = Pick<TaxoneActions, 'saveTrip' | 'deleteTrip' | 'savePlace'> &
  Partial<Pick<TaxoneActions, 'lookupDistance'>>;

const WAYS = [
  { value: 'round', label: 'Hin und zurück' },
  { value: 'single', label: 'Nur eine Strecke' },
] as const;

/**
 * Eine Fahrt eintragen: wann, wohin, wofür. Die Entfernung kommt aus den
 * gespeicherten Orten; nur bei einem neuen Ortspaar fragt das Formular einmal
 * danach und merkt sie sich.
 */
export function TripFormView({
  data,
  actions: hostActions,
  endDriveDefault = false,
}: {
  data: TripEditorData;
  actions: TripActions;
  /**
   * Die Nutzerin kommt aus „Unterwegs" (statt „Angekommen" lieber von Hand):
   * „Laufende Fahrt damit beenden" ist dann vorausgewählt.
   */
  endDriveDefault?: boolean;
}) {
  const actions = useActions(hostActions);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const { trip, today } = data;
  const base = data.places.find((place) => place.isBase) ?? null;
  // Nur eine neue Fahrt kann die laufende („Losfahren") beenden.
  const drive = trip ? null : data.drive;

  // Vorausgewählt nur, wenn sie aus „Unterwegs" kommt; eine ältere Fahrt
  // nachzutragen lässt die laufende bestehen.
  const [endDrive, setEndDrive] = useState(!!drive && endDriveDefault);
  const [date, setDate] = useState(trip?.date ?? (endDrive && drive ? drive.date : today));
  const [fromId, setFromId] = useState(
    trip?.fromPlaceId ?? (endDrive ? drive?.from?.id : undefined) ?? base?.id ?? '',
  );
  const [toId, setToId] = useState(trip?.toPlaceId ?? '');
  const [way, setWay] = useState<'round' | 'single'>(trip && !trip.roundTrip ? 'single' : 'round');
  const [purpose, setPurpose] = useState(trip?.purpose ?? '');
  const [unitId, setUnitId] = useState(trip?.businessUnitId ?? data.defaultBusinessUnitId ?? '');
  // Entfernung von Hand: beim ersten Mal für ein Ortspaar oder nach „ändern".
  const [km, setKm] = useState('');
  const [editKm, setEditKm] = useState(false);
  const [remember, setRemember] = useState(false);
  const [lookedUp, setLookedUp] = useState(false);
  // Orte und Entfernungen, die in diesem Formular neu entstanden sind.
  const [added, setAdded] = useState<{ places: Place[]; distances: PlaceDistance[] }>({
    places: [],
    distances: [],
  });
  const [placeDialog, setPlaceDialog] = useState<'base' | 'destination' | null>(null);
  const [changeStart, setChangeStart] = useState(false);
  // „Löschen" fragt erst nach; gelöscht wird erst im Dialog.
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const places = useMemo(
    () => [
      ...data.places,
      ...added.places.filter((place) => !data.places.some((known) => known.id === place.id)),
    ],
    [data.places, added.places],
  );
  // Die gemerkten Entfernungen vom Server zuerst: distanceBetween nimmt den ersten Treffer, und
  // eine im Dialog vertippte Strecke soll eine gemerkte nicht verdecken.
  const distances = useMemo(() => [...data.distances, ...added.distances], [added, data.distances]);
  const from = places.find((place) => place.id === fromId) ?? null;
  const to = places.find((place) => place.id === toId) ?? null;
  const known = from && to ? distanceBetween(distances, from.id, to.id) : null;
  // Eine geänderte Fahrt behält ihre eigene Strecke, solange Start und Ziel bleiben.
  const own =
    trip && trip.fromPlaceId === fromId && trip.toPlaceId === toId ? trip.oneWayMeters : null;
  const manual = !!from && !!to && (editKm || (!known && !own));
  const oneWay = manual ? parseKm(km) : (own ?? known?.meters ?? null);
  const meters = oneWay ? (way === 'round' ? oneWay * 2 : oneWay) : null;
  const amount =
    meters && data.rateCentsPerKm ? tripAmountCents(meters, data.rateCentsPerKm) : null;

  function pick(nextFrom: string, nextTo: string) {
    setFromId(nextFrom);
    setToId(nextTo === nextFrom ? '' : nextTo);
    setKm('');
    setEditKm(false);
    setRemember(false);
    setLookedUp(false);
    setError(null);
  }

  /** „Laufende Fahrt damit beenden": Tag und Start der laufenden Fahrt übernehmen. */
  function toggleEndDrive(next: boolean) {
    setEndDrive(next);
    if (!next || !drive) return;
    setDate(drive.date);
    const start = drive.from;
    if (start && start.id !== fromId && places.some((place) => place.id === start.id)) {
      pick(start.id, toId);
    }
  }

  /** Ohne Ausgangsort: einen vorhandenen Ort dazu machen. */
  function makeBase(place: Place) {
    setError(null);
    startTransition(async () => {
      const result = await actions.savePlace({
        id: place.id,
        name: place.name,
        ...(place.address ? { address: place.address } : {}),
        isBase: true,
      });
      if (!result.ok) return setError(result.error);
      pick(result.data.id, toId);
      router.refresh();
    });
  }

  function lookup() {
    if (!actions.lookupDistance || !from || !to) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.lookupDistance!(from.id, to.id);
      if (!result.ok) return setError(result.error);
      setKm(kmInputValue(result.data.meters));
      setLookedUp(true);
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!from) return setError('Bitte zuerst den Ort wählen, an dem die Fahrt beginnt.');
    if (!to) return setError('Bitte das Ziel der Fahrt wählen.');
    if (manual && !oneWay) {
      return setError('Bitte die einfache Strecke in Kilometern angeben, zum Beispiel 12,4.');
    }
    const input: TripInput = {
      ...(trip ? { id: trip.id } : {}),
      date,
      ...(unitId ? { businessUnitId: unitId } : {}),
      fromPlaceId: from.id,
      toPlaceId: to.id,
      roundTrip: way === 'round',
      purpose,
      ...(oneWay && (manual || own)
        ? {
            oneWayMeters: oneWay,
            distanceSource: lookedUp ? ('lookup' as const) : ('manual' as const),
            rememberDistance: manual && remember,
          }
        : {}),
      ...(endDrive && drive ? { endDrive: true } : {}),
    };
    startTransition(async () => {
      const result = await actions.saveTrip(input);
      if (!result.ok) return setError(result.error);
      router.push(paths.travel);
      router.refresh();
    });
  }

  function remove() {
    if (!trip) return;
    setError(null);
    startTransition(async () => {
      const result = await actions.deleteTrip(trip.id);
      if (!result.ok) return setError(result.error);
      router.push(paths.travel);
      router.refresh();
    });
  }

  const destinations = places.filter((place) => place.id !== fromId);
  // Ohne Ausgangsort: vorhandene Orte zum Antippen (entfernte nicht).
  const startChoices = places.filter((place) => !place.archived);

  return (
    <div className="tx1-page tx1-page-narrow">
      <form onSubmit={submit}>
        <h1 className="tx1-h1">{trip ? 'Fahrt ändern' : 'Fahrt eintragen'}</h1>
        <p className="tx1-lead">Drei Angaben, dann ist die Fahrt notiert.</p>

        <div className="mt-6 space-y-4">
          {drive ? (
            <label className="card flex items-start gap-3 p-4 sm:p-5">
              <input
                type="checkbox"
                className="mt-1 shrink-0"
                checked={endDrive}
                onChange={(event) => toggleEndDrive(event.target.checked)}
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-primary">
                  Laufende Fahrt damit beenden
                </span>
                <span className="block text-sm text-muted">
                  Losgefahren {drive.date === today ? 'heute' : `am ${fmtDate(drive.date)}`}
                  {drive.from ? ` ab „${drive.from.name}"` : ''}. Ohne Haken bleibt sie offen, etwa
                  wenn Sie eine ältere Fahrt nachtragen.
                </span>
              </span>
            </label>
          ) : null}

          {/* 1 Wann ------------------------------------------------------------- */}
          <Stage num={1} title="Wann sind Sie gefahren?" state={date ? 'done' : 'active'}>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Tag der Fahrt">
                <input
                  className="input"
                  type="date"
                  value={date}
                  max={today}
                  onChange={(event) => setDate(event.target.value)}
                  required
                />
              </Field>
              <div className="tx1-chips pb-0.5">
                <button
                  type="button"
                  className="tx1-chip"
                  aria-pressed={date === today}
                  onClick={() => setDate(today)}
                >
                  Heute
                </button>
                <button
                  type="button"
                  className="tx1-chip"
                  aria-pressed={date === addDays(today, -1)}
                  onClick={() => setDate(addDays(today, -1))}
                >
                  Gestern
                </button>
              </div>
            </div>
          </Stage>

          {/* 2 Wohin ------------------------------------------------------------ */}
          <Stage
            num={2}
            title="Wohin sind Sie gefahren?"
            sub={
              from
                ? `Start: ${from.name}`
                : 'Zuerst den Ort festlegen, an dem Ihre Fahrten beginnen.'
            }
            state={from && to && oneWay ? 'done' : 'active'}
            action={
              from && places.length > 1 ? (
                <button
                  type="button"
                  className="tx1-btn-ghost"
                  onClick={() => setChangeStart(!changeStart)}
                >
                  Start ändern
                </button>
              ) : undefined
            }
          >
            {!from ? (
              <div className="space-y-4">
                {/* Orte gibt es schon, nur keinen Ausgangsort: antippen statt neu tippen. */}
                {startChoices.length > 0 ? (
                  <div>
                    <p id="tx1-trip-start-q" className="label">
                      Wo beginnt die Fahrt?
                    </p>
                    <div className="tx1-answers" role="group" aria-labelledby="tx1-trip-start-q">
                      {startChoices.map((place) => (
                        <button
                          key={place.id}
                          type="button"
                          className="tx1-answer"
                          disabled={pending}
                          onClick={() => makeBase(place)}
                        >
                          <MapPin className="h-5 w-5 shrink-0 text-brand-600" aria-hidden />
                          <span className="tx1-answer-title min-w-0 break-words">{place.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                <button
                  type="button"
                  className={
                    startChoices.length > 0 ? 'btn-secondary tx1-btn-lg' : 'btn-primary tx1-btn-lg'
                  }
                  onClick={() => setPlaceDialog('base')}
                >
                  {startChoices.length > 0 ? (
                    <Plus className="h-4 w-4" aria-hidden />
                  ) : (
                    <MapPin className="h-4 w-4" aria-hidden />
                  )}
                  {startChoices.length > 0 ? 'Neuer Ort' : 'Ausgangsort anlegen'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {changeStart ? (
                  <Field label="Die Fahrt beginnt in">
                    <select
                      className="input"
                      value={fromId}
                      onChange={(event) => {
                        pick(event.target.value, toId);
                        setChangeStart(false);
                      }}
                    >
                      {places.map((place) => (
                        <option key={place.id} value={place.id}>
                          {place.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}

                <div className="tx1-tiles">
                  {destinations.map((place) => {
                    const distance = distanceBetween(distances, from.id, place.id);
                    return (
                      <button
                        key={place.id}
                        type="button"
                        className={`tx1-tile ${place.id === toId ? 'is-selected' : ''}`}
                        aria-pressed={place.id === toId}
                        onClick={() => pick(fromId, place.id)}
                      >
                        <span className="tx1-tile-title">{place.name}</span>
                        <span className="tx1-tile-meta">{place.address || 'Ohne Anschrift'}</span>
                        <span className="tx1-tile-price">
                          {distance ? fmtKm(distance.meters) : 'Entfernung fehlt noch'}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    // „!“: .tx1-tile setzt den Rand (border: … solid) außerhalb jeder Ebene und schlüge border-dashed.
                    className="tx1-tile items-start !border-dashed"
                    onClick={() => setPlaceDialog('destination')}
                  >
                    <span className="tx1-tile-title flex items-center gap-2">
                      <Plus className="h-4 w-4 text-brand-600" aria-hidden />
                      Neuer Ort
                    </span>
                    <span className="tx1-tile-meta">Name und Entfernung eingeben</span>
                  </button>
                </div>

                {to ? (
                  <div className="space-y-3 border-t border-default pt-4">
                    <Segmented label="Fahrt" value={way} onChange={setWay} options={WAYS} />
                    {manual ? (
                      <div className="space-y-3">
                        <Field
                          label={`Wie weit ist es von „${from.name}" nach „${to.name}"?`}
                          hint={
                            known
                              ? `Gemerkt sind ${fmtKm(known.meters)}.`
                              : `Einfache Strecke in Kilometern. ${product} merkt sie sich für das nächste Mal.`
                          }
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              className="input max-w-32"
                              inputMode="decimal"
                              value={km}
                              onChange={(event) => {
                                setKm(event.target.value);
                                setLookedUp(false);
                              }}
                              autoComplete="off"
                              placeholder="12,4"
                            />
                            <span className="text-sm text-muted">km</span>
                            {data.lookupAvailable && actions.lookupDistance ? (
                              <button
                                type="button"
                                className="btn-secondary"
                                disabled={pending}
                                onClick={lookup}
                              >
                                <Navigation className="h-4 w-4" aria-hidden />
                                Entfernung ermitteln
                              </button>
                            ) : null}
                          </div>
                        </Field>
                        {known ? (
                          <label className="flex items-center gap-2 text-sm text-primary">
                            <input
                              type="checkbox"
                              checked={remember}
                              onChange={(event) => setRemember(event.target.checked)}
                            />
                            Diese Entfernung künftig für die Strecke verwenden
                          </label>
                        ) : null}
                      </div>
                    ) : (
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                        <span>
                          Einfache Strecke{' '}
                          <strong className="text-primary">{oneWay ? fmtKm(oneWay) : ''}</strong>
                        </span>
                        <button
                          type="button"
                          className="text-brand-700 hover:underline"
                          onClick={() => {
                            setKm(oneWay ? kmInputValue(oneWay) : '');
                            setEditKm(true);
                          }}
                        >
                          ändern
                        </button>
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </Stage>

          {/* 3 Wofür ------------------------------------------------------------ */}
          <Stage num={3} title="Wofür war die Fahrt?" state={purpose.trim() ? 'done' : 'open'}>
            <div className="space-y-3">
              <Field label="Anlass" hint="In eigenen Worten, zum Beispiel: Impfung der Esel.">
                <input
                  className="input"
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                  maxLength={200}
                  autoComplete="off"
                  required
                />
              </Field>
              {data.purposes.length > 0 ? (
                <div className="tx1-chips" role="group" aria-label="Zuletzt verwendet">
                  {data.purposes.map((entry) => (
                    <button
                      key={entry}
                      type="button"
                      className="tx1-chip"
                      aria-pressed={purpose === entry}
                      onClick={() => setPurpose(entry)}
                    >
                      {entry}
                    </button>
                  ))}
                </div>
              ) : null}
              {data.businessUnits.length > 1 ? (
                <Field label="Für welchen Betrieb?">
                  <select
                    className="input"
                    value={unitId}
                    onChange={(event) => setUnitId(event.target.value)}
                  >
                    {data.businessUnits.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
            </div>
          </Stage>
        </div>

        <div className="card mt-4 flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Gefahren</p>
            <p className="text-xl font-bold text-primary">{meters ? fmtKm(meters) : '–'}</p>
            <p className="text-sm text-muted">
              {amount !== null
                ? `${fmtEUR(amount)} bei ${fmtRate(data.rateCentsPerKm!)}`
                : data.rateCentsPerKm
                  ? 'Betrag folgt mit der Entfernung'
                  : 'Der Kilometersatz ist noch nicht festgelegt'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {trip ? (
              <button
                type="button"
                className="tx1-btn-ghost tx1-btn-danger"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setConfirmRemove(true);
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                Löschen
              </button>
            ) : null}
            <button
              type="button"
              className="btn-secondary tx1-btn-lg"
              onClick={() => router.push(paths.travel)}
            >
              Abbrechen
            </button>
            <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
              {pending ? 'Speichert …' : 'Fahrt speichern'}
            </button>
          </div>
        </div>
        <div className="mt-3">
          {/* Bei offener Rückfrage steht der Fehler im Dialog, nicht verdeckt dahinter. */}
          <ErrorNote message={confirmRemove ? null : error} />
        </div>
      </form>

      {trip ? (
        <Dialog open={confirmRemove} onClose={() => setConfirmRemove(false)} title="Fahrt löschen?">
          <p className="text-sm text-muted">
            {`Die Fahrt vom ${fmtDate(trip.date)} nach „${trip.to.name}" wird gelöscht. Das lässt sich nicht rückgängig machen.`}
          </p>
          <div className="mt-3">
            <ErrorNote message={error} />
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setConfirmRemove(false)}>
              Behalten
            </button>
            <button
              type="button"
              className="btn-danger-outline"
              disabled={pending}
              onClick={remove}
            >
              Löschen
            </button>
          </div>
        </Dialog>
      ) : null}

      {/* Außerhalb des Formulars: Der Dialog enthält ein eigenes. */}
      <Dialog
        open={placeDialog !== null}
        onClose={() => setPlaceDialog(null)}
        title={placeDialog === 'base' ? 'Wo beginnen Ihre Fahrten meistens?' : 'Neuer Ort'}
        dismissOnBackdrop={false}
      >
        {placeDialog !== null ? (
          <PlaceFields
            base={placeDialog === 'destination' ? base : null}
            asBase={placeDialog === 'base'}
            // Derselbe Name wie der Start meint den Start (der Kern nimmt den vorhandenen Ort):
            // Das Ziel würde still geleert. Das Formular sagt es stattdessen.
            otherName={placeDialog === 'destination' ? (from?.name ?? null) : null}
            sameMessage={
              places.length > 1
                ? 'Das ist schon der Start. Bitte einen anderen Ort nennen oder nach „Abbrechen" oben auf „Start ändern" tippen.'
                : 'Das ist schon der Start. Bitte einen anderen Ort nennen.'
            }
            savePlace={actions.savePlace}
            onCancel={() => setPlaceDialog(null)}
            onSaved={(place, metersFromBase) => {
              setAdded((current) => ({
                // Ein gleichnamiger vorhandener Ort kommt als derselbe zurück: nicht doppelt aufführen.
                places: [...current.places.filter((known) => known.id !== place.id), place],
                // Ein vorhandener Ort behält seine gemerkte Entfernung (savePlace): Die getippte
                // kommt nur dazu, wenn das Paar noch keine hat.
                distances:
                  base &&
                  metersFromBase &&
                  place.id !== base.id &&
                  !distanceBetween(distances, base.id, place.id)
                    ? [
                        {
                          placeIds: pairOf(base.id, place.id),
                          meters: metersFromBase,
                          source: 'manual',
                          updatedAt: '',
                        },
                        ...current.distances,
                      ]
                    : current.distances,
              }));
              if (placeDialog === 'base') pick(place.id, toId);
              else pick(fromId, place.id);
              setPlaceDialog(null);
              router.refresh();
            }}
          />
        ) : null}
      </Dialog>
    </div>
  );
}
