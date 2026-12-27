'use client';

import { Home, MapPin, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { PlaceInput } from '@taxone/core';
import {
  distanceBetween,
  fmtKm,
  kmInputValue,
  parseKm,
  type Place,
  type PlaceDistance,
} from '@taxone/core/client';
import { useAction } from './action-call';
import type { TaxoneActions } from './actions';
import { Dialog, Empty, ErrorNote, Field } from './bits';
import { useTaxone } from './config';

/** Vergleichsform eines Namens wie im Kern (`textKey`): ohne Groß/klein und doppelte Leerzeichen. */
const nameKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Felder eines Orts. Für ein Ziel fragt das Formular zusätzlich nach der
 * einfachen Strecke vom Ausgangsort, damit sie bei jeder Fahrt schon dasteht.
 */
export function PlaceFields({
  place,
  base,
  knownMeters,
  asBase = false,
  otherName = null,
  sameMessage = 'Start und Ziel sind derselbe Ort. Bitte einen anderen Ort nennen.',
  savePlace: hostSavePlace,
  onSaved,
  onCancel,
  submitLabel = 'Ort speichern',
}: {
  place?: Place | null;
  /** Der Ausgangsort, zu dem die Entfernung erfragt wird. */
  base?: Place | null;
  knownMeters?: number | null;
  /** Der Ort wird als Ausgangsort gespeichert. */
  asBase?: boolean;
  /**
   * Der schon gewählte Ort am anderen Ende der Fahrt. Derselbe Name meint ihn
   * (der Kern nimmt den vorhandenen Ort): Das Formular sagt es, statt still zu speichern.
   */
  otherName?: string | null;
  /** Der Hinweis dazu, etwa mit dem Weg, den Start zu ändern. */
  sameMessage?: string;
  savePlace: TaxoneActions['savePlace'];
  onSaved: (place: Place, metersFromBase: number | null) => void;
  onCancel?: () => void;
  submitLabel?: string;
}) {
  const savePlace = useAction(hostSavePlace);
  const [name, setName] = useState(place?.name ?? '');
  const [address, setAddress] = useState(place?.address ?? '');
  const [km, setKm] = useState(knownMeters ? kmInputValue(knownMeters) : '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const isBase = asBase || !!place?.isBase;
  const askDistance = !isBase && !!base;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setError(null);
    if (otherName && nameKey(name) === nameKey(otherName)) return setError(sameMessage);
    const meters = askDistance && km.trim() ? parseKm(km) : null;
    if (askDistance && km.trim() && meters === null) {
      return setError('Bitte die Entfernung in Kilometern angeben, zum Beispiel 12,4.');
    }
    const input: PlaceInput = {
      ...(place ? { id: place.id } : {}),
      name,
      address,
      ...(asBase ? { isBase: true } : {}),
      ...(meters ? { metersFromBase: meters } : {}),
    };
    startTransition(async () => {
      const result = await savePlace(input);
      if (result.ok) onSaved(result.data, meters);
      else setError(result.error);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={isBase ? 'Wie nennen Sie den Ort?' : 'Name des Orts'}>
        <input
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="off"
          required
          placeholder={isBase ? 'z. B. Hof' : 'z. B. Tierarztpraxis Dr. Beispiel'}
        />
      </Field>
      <Field label="Anschrift (freiwillig)" hint="Steht später auf der Abrechnung.">
        <input
          className="input"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          autoComplete="off"
          placeholder="Straße und Hausnummer, PLZ Ort"
        />
      </Field>
      {base && askDistance ? (
        <Field
          label={`Wie weit ist es von „${base.name}" dorthin?`}
          hint="Einfache Strecke in Kilometern. Einmal eingeben, danach steht sie bei jeder Fahrt bereit."
        >
          <div className="flex items-center gap-2">
            <input
              className="input max-w-32"
              inputMode="decimal"
              value={km}
              onChange={(event) => setKm(event.target.value)}
              autoComplete="off"
              placeholder="12,4"
            />
            <span className="text-sm text-muted">km</span>
          </div>
        </Field>
      ) : null}
      <ErrorNote message={error} />
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {onCancel ? (
          <button type="button" className="btn-secondary tx1-btn-lg" onClick={onCancel}>
            Abbrechen
          </button>
        ) : null}
        <button type="submit" className="btn-primary tx1-btn-lg" disabled={pending}>
          {pending ? 'Speichert …' : submitLabel}
        </button>
      </div>
    </form>
  );
}

/** Seite „Orte": die gespeicherten Ziele mit ihrer Entfernung vom Ausgangsort. */
export function PlacesView({
  places,
  distances,
  savePlace: hostSavePlace,
}: {
  places: Place[];
  distances: PlaceDistance[];
  savePlace: TaxoneActions['savePlace'];
}) {
  const savePlace = useAction(hostSavePlace);
  const router = useRouter();
  const { paths, product } = useTaxone();
  const base = places.find((place) => place.isBase) ?? null;
  // `null`: kein Dialog. `'new'`: neuer Ort. Sonst der Ort, der bearbeitet wird.
  const [editing, setEditing] = useState<Place | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // „Ort entfernen" fragt erst nach; der zweite Tipp entfernt.
  const [removing, setRemoving] = useState(false);
  // Nach „Abbrechen" in der Rückfrage kommt der Fokus auf „Ort entfernen" zurück, statt auf die Seite zu fallen.
  const [removeCancelled, setRemoveCancelled] = useState(false);
  const [pending, startTransition] = useTransition();
  const current = editing && editing !== 'new' ? editing : null;
  const metersOf = (place: Place) =>
    base && place.id !== base.id
      ? (distanceBetween(distances, base.id, place.id)?.meters ?? null)
      : null;

  const close = () => {
    setEditing(null);
    setError(null);
    setRemoving(false);
    setRemoveCancelled(false);
  };
  const saved = () => {
    close();
    router.refresh();
  };

  function change(place: Place, patch: Pick<PlaceInput, 'isBase' | 'archived' | 'position'>) {
    setError(null);
    startTransition(async () => {
      const result = await savePlace({
        id: place.id,
        name: place.name,
        ...(place.address ? { address: place.address } : {}),
        ...patch,
      });
      if (result.ok) saved();
      else setError(result.error);
    });
  }

  return (
    <div className="tx1-page tx1-page-narrow">
      <Link href={paths.travel} className="text-sm text-brand-700 hover:underline">
        Zurück zu den Fahrten
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tx1-h1">Orte</h1>
          <p className="tx1-lead">Ziele, zu denen Sie öfter fahren, mit ihrer Entfernung.</p>
        </div>
        <button type="button" className="btn-primary tx1-btn-lg" onClick={() => setEditing('new')}>
          <Plus className="h-4 w-4" aria-hidden />
          Neuer Ort
        </button>
      </div>

      <div className="card mt-6 overflow-hidden">
        {places.length === 0 ? (
          <Empty
            icon={MapPin}
            title="Noch keine Orte"
            text="Legen Sie zuerst den Ort an, an dem Ihre Fahrten meistens beginnen."
          />
        ) : (
          <ul className="divide-y divide-border-subtle">
            {places.map((place) => {
              const meters = metersOf(place);
              return (
                <li key={place.id} className="tx1-row">
                  <span className="avatar" aria-hidden>
                    {place.isBase ? <Home className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
                  </span>
                  <span className="tx1-row-body">
                    <span className="tx1-row-text">
                      <span className="tx1-row-title block">{place.name}</span>
                      <span className="tx1-row-sub block">
                        {place.address || 'Ohne Anschrift'}
                        {place.position ? ' · Standort gemerkt' : ''}
                      </span>
                    </span>
                    {place.isBase ? (
                      <span className="badge-brand">Ausgangsort</span>
                    ) : (
                      <span className="tx1-amount">
                        {meters ? fmtKm(meters) : 'Entfernung fehlt'}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="icon-action"
                    aria-label={`${place.name} bearbeiten`}
                    onClick={() => setEditing(place)}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {base ? (
        <p className="mt-3 text-xs text-muted">
          Entfernungen gelten ab „{base.name}", einfache Strecke. Zwischen zwei anderen Orten fragt{' '}
          {product} beim Eintragen der ersten Fahrt nach.
        </p>
      ) : null}

      <Dialog
        open={editing !== null}
        onClose={close}
        title={current ? current.name : base ? 'Neuer Ort' : 'Ihr Ausgangsort'}
        dismissOnBackdrop={false}
      >
        {editing !== null ? (
          <div className="space-y-4">
            <PlaceFields
              key={current?.id ?? 'new'}
              place={current}
              base={base}
              knownMeters={current ? metersOf(current) : null}
              // Nur ein neuer Ort wird ohne Ausgangsort dazu. Beim Bearbeiten bleibt es, wie es ist;
              // festlegen geht mit „Als Ausgangsort festlegen".
              asBase={!base && !current}
              savePlace={savePlace}
              onSaved={saved}
              onCancel={close}
            />
            {current && !current.isBase && removing ? (
              <div
                className="space-y-3 border-t border-default pt-4"
                role="group"
                aria-label="Ort entfernen?"
              >
                <p className="text-sm text-muted">
                  „{current.name}" lässt sich danach für neue Fahrten nicht mehr auswählen.
                  Eingetragene Fahrten behalten den Ort.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  {/* Der angetippte Knopf „Ort entfernen" ist weg: Der Fokus kommt hierher, die Rückfrage wird angesagt. */}
                  <button
                    type="button"
                    className="btn-secondary"
                    autoFocus
                    onClick={() => {
                      setRemoving(false);
                      setRemoveCancelled(true);
                    }}
                  >
                    Abbrechen
                  </button>
                  <button
                    type="button"
                    className="btn-danger-outline"
                    disabled={pending}
                    onClick={() => change(current, { archived: true })}
                  >
                    Ja, entfernen
                  </button>
                </div>
              </div>
            ) : current && !current.isBase ? (
              <div className="flex flex-wrap gap-2 border-t border-default pt-4">
                <button
                  type="button"
                  className="tx1-btn-ghost"
                  disabled={pending}
                  onClick={() => change(current, { isBase: true })}
                >
                  <Home className="h-4 w-4" aria-hidden />
                  Als Ausgangsort festlegen
                </button>
                {current.position ? (
                  <button
                    type="button"
                    className="tx1-btn-ghost"
                    disabled={pending}
                    onClick={() => change(current, { position: null })}
                  >
                    <MapPin className="h-4 w-4" aria-hidden />
                    Standort vergessen
                  </button>
                ) : null}
                <button
                  type="button"
                  className="tx1-btn-ghost tx1-btn-danger"
                  disabled={pending}
                  autoFocus={removeCancelled}
                  onClick={() => setRemoving(true)}
                >
                  Ort entfernen
                </button>
              </div>
            ) : null}
            <ErrorNote message={error} />
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
