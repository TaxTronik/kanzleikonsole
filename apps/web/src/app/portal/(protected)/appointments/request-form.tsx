'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Plus, X, CalendarPlus, Trash2 } from 'lucide-react';
import { berlinYmd, berlinYmdAfterDays } from '@/lib/fmt';
import { useInstanzName } from '@/components/instanz-name';
import { ShownClientField } from '@/components/shown-client';
import {
  FieldError,
  FormErrorSummary,
  fieldErrorId,
  fieldErrorProps,
} from '@/components/form-errors';
import { createAppointmentRequestAction, type AppointmentRequestActionResult } from './actions';
import { useActionForm } from '@/components/action-form';

// react-datepicker samt date-fns-Locale und CSS erst laden, wenn das
// standardmäßig geschlossene Formular geöffnet wird (P-25); bis dahin ein
// gleich großes, gesperrtes Feld. Vorgeladen bei Hover/Fokus von „Anfragen".
const DateTimePicker = dynamic(
  () => import('@/components/datetime-picker').then((m) => m.DateTimePicker),
  {
    ssr: false,
    loading: () => (
      <input
        className="input text-sm w-full"
        disabled
        aria-busy="true"
        aria-label="Datum + Uhrzeit wird geladen"
      />
    ),
  },
);

function preloadDateTimePicker() {
  void import('@/components/datetime-picker');
}

interface StaffOption {
  id: string;
  fullName: string;
}

/** Ein Wunschtermin mit eigener Identität; der Feldname folgt aus der Position. */
interface WishSlot {
  id: number;
  /** Abstand des vorgeschlagenen Tages zu heute. */
  day: number;
}
const FIRST_SLOTS: WishSlot[] = [{ id: 0, day: 1 }];
const MAX_SLOTS = 3;

const nextSlot = (slots: WishSlot[]): WishSlot => ({
  id: Math.max(...slots.map((slot) => slot.id)) + 1,
  day: Math.max(...slots.map((slot) => slot.day)) + 1,
});

function withoutSlotErrors(errors: AppointmentRequestActionResult['fieldErrors']) {
  return (
    errors && Object.fromEntries(Object.entries(errors).filter(([name]) => !/^slot\d_/.test(name)))
  );
}

export function AppointmentRequestForm({ staffOptions }: { staffOptions: StaffOption[] }) {
  const instanzName = useInstanzName();
  const router = useRouter();
  const [slots, setSlots] = useState(FIRST_SLOTS);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const {
    state,
    pending: isPending,
    formProps,
  } = useActionForm<AppointmentRequestActionResult>(createAppointmentRequestAction, {
    onSuccess: () => {
      setOpen(false);
      setSlots(FIRST_SLOTS);
      setSent(true);
      router.refresh();
    },
  });
  // Meldungen zu Wunschterminen gelten für die Positionen beim Absenden. Nach dem
  // Entfernen eines Wunschs stünden sie sonst am falschen Termin.
  const [shiftedAfter, setShiftedAfter] = useState<AppointmentRequestActionResult | null>(null);
  const fieldErrors =
    state && state === shiftedAfter ? withoutSlotErrors(state.fieldErrors) : state?.fieldErrors;

  const now = new Date();
  // react-datepicker erwartet die Untergrenze als Kalendertag im lokalen Date-Objekt.
  const minDate = new Date(`${berlinYmd(now)}T00:00`);

  return (
    <div className="card overflow-hidden">
      <div className="px-6 py-4 border-b border-default flex items-center justify-between">
        <h2 className="text-sm font-medium text-primary flex items-center gap-2">
          <CalendarPlus className="h-4 w-4 text-disabled" />
          Neuen Termin anfragen
        </h2>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setSent(false);
              setOpen(true);
            }}
            onPointerEnter={preloadDateTimePicker}
            onFocus={preloadDateTimePicker}
            className="btn-primary text-xs inline-flex items-center gap-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Anfragen
          </button>
        )}
      </div>

      <div role="status">
        {sent && (
          <p className="px-6 py-4 text-sm text-emerald-700">
            Anfrage verschickt — {instanzName} meldet sich.
          </p>
        )}
      </div>

      {open && (
        <form {...formProps} className="p-5 space-y-4">
          <ShownClientField />
          <FormErrorSummary
            error={state?.error}
            fieldErrors={fieldErrors}
            fieldIds={{
              subject: 'appointment-request-subject',
              preferredStaffId: 'appointment-request-preferred-staff',
              notes: 'appointment-request-notes',
              ...Object.fromEntries(
                slots.flatMap((_, index) => [
                  [`slot${index}_starts`, `appointment-slot-${index}-starts`],
                  [`slot${index}_ends`, `appointment-slot-${index}-ends`],
                ]),
              ),
            }}
          />
          <div>
            <label className="label" htmlFor="appointment-request-subject">
              Anliegen / Betreff
            </label>
            <input
              id="appointment-request-subject"
              type="text"
              name="subject"
              required
              maxLength={200}
              className="input"
              placeholder='z. B. „Bilanzbesprechung", „Beratung Existenzgründung"'
              {...fieldErrorProps('subject', fieldErrors)}
            />
            <FieldError name="subject" errors={fieldErrors?.subject} />
          </div>

          <div>
            <label className="label" htmlFor="appointment-request-preferred-staff">
              Wunsch-Bearbeiter (optional)
            </label>
            <select
              id="appointment-request-preferred-staff"
              name="preferredStaffId"
              defaultValue=""
              className="input"
              {...fieldErrorProps('preferredStaffId', fieldErrors, {
                describedBy: 'appointment-request-preferred-staff-hint',
              })}
            >
              <option value="">— egal —</option>
              {staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </select>
            <p
              id="appointment-request-preferred-staff-hint"
              className="text-[11px] text-muted mt-1"
            >
              Ohne Auswahl entscheidet {instanzName}, wer den Termin übernimmt.
            </p>
            <FieldError name="preferredStaffId" errors={fieldErrors?.preferredStaffId} />
          </div>

          <fieldset className="space-y-3">
            <legend className="label">Wunschtermine (bis zu 3)</legend>
            {slots.map((slot, i) => (
              <div
                key={slot.id}
                className="rounded-md border border-default p-3 space-y-2 bg-gray-50/40 dark:bg-gray-900/30"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-secondary">Wunsch {i + 1}</span>
                  {slots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSlots((all) => all.filter(({ id }) => id !== slot.id));
                        setShiftedAfter(state);
                      }}
                      className="text-disabled hover:text-red-700 p-1"
                      title="Diesen Wunsch entfernen"
                      aria-label={`Wunsch ${i + 1} entfernen`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label
                      className="text-[11px] text-muted block mb-1"
                      htmlFor={`appointment-slot-${i}-starts`}
                    >
                      Beginn
                    </label>
                    <DateTimePicker
                      id={`appointment-slot-${i}-starts`}
                      name={`slot${i}_starts`}
                      defaultValue={`${berlinYmdAfterDays(now, slot.day)}T10:00`}
                      required
                      minDate={minDate}
                      ariaInvalid={Boolean(fieldErrors?.[`slot${i}_starts`]?.length)}
                      ariaDescribedBy={
                        fieldErrors?.[`slot${i}_starts`]?.length
                          ? fieldErrorId(`slot${i}_starts`)
                          : undefined
                      }
                    />
                    <FieldError
                      name={`slot${i}_starts`}
                      errors={fieldErrors?.[`slot${i}_starts`]}
                    />
                  </div>
                  <div>
                    <label
                      className="text-[11px] text-muted block mb-1"
                      htmlFor={`appointment-slot-${i}-ends`}
                    >
                      Ende
                    </label>
                    <DateTimePicker
                      id={`appointment-slot-${i}-ends`}
                      name={`slot${i}_ends`}
                      defaultValue={`${berlinYmdAfterDays(now, slot.day)}T11:00`}
                      required
                      minDate={minDate}
                      ariaInvalid={Boolean(fieldErrors?.[`slot${i}_ends`]?.length)}
                      ariaDescribedBy={
                        fieldErrors?.[`slot${i}_ends`]?.length
                          ? fieldErrorId(`slot${i}_ends`)
                          : undefined
                      }
                    />
                    <FieldError name={`slot${i}_ends`} errors={fieldErrors?.[`slot${i}_ends`]} />
                  </div>
                </div>
              </div>
            ))}
            {slots.length < MAX_SLOTS && (
              <button
                type="button"
                onClick={() => setSlots((all) => [...all, nextSlot(all)])}
                className="text-xs text-brand-700 inline-flex items-center gap-1"
              >
                <Plus className="h-3 w-3" />
                Weiteren Wunschtermin hinzufügen
              </button>
            )}
          </fieldset>

          <div>
            <label className="label" htmlFor="appointment-request-notes">
              Notiz (optional)
            </label>
            <textarea
              id="appointment-request-notes"
              name="notes"
              rows={3}
              maxLength={2000}
              className="input"
              placeholder="Worum geht es? Wer ist dabei? Online oder vor Ort?"
              {...fieldErrorProps('notes', fieldErrors)}
            />
            <FieldError name="notes" errors={fieldErrors?.notes} />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSlots(FIRST_SLOTS);
              }}
              className="btn-secondary text-sm inline-flex items-center gap-1"
            >
              <X className="h-3.5 w-3.5" />
              Abbrechen
            </button>
            <button type="submit" disabled={isPending} className="btn-primary text-sm">
              {isPending ? 'Sende…' : 'Anfrage senden'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
