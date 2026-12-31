'use client';

// Darstellung der Terminpillen. Sie bekommt je Termin nur seine Angaben statt fertiger
// Elemente: Ein voller Monat hat weit über tausend Termine, die meisten davon hinter
// „+n weitere“, und jedes Element ginge zusätzlich zum HTML an den Browser.

import { EditAppointmentDialog, type EditableAppointment } from './edit-appointment-dialog';
import type { AppointmentStaffOption } from './appointment-form-fields';

/** Abgesagt: nur, was die Pille zeigt. */
export type CancelledAppointment = Pick<
  EditableAppointment,
  'id' | 'title' | 'startsAt' | 'endsAt'
> & { status: 'CANCELLED'; client: { name: string } | null };

/** Uhrzeit aus der Berlin-Wanduhrzeit `YYYY-MM-DDTHH:MM`. */
const time = (wallClock: string) => wallClock.slice(11);

export function AppointmentPillList({
  appointments,
  staffOptions,
}: {
  appointments: readonly (EditableAppointment | CancelledAppointment)[];
  staffOptions: readonly AppointmentStaffOption[];
}) {
  return (
    <>
      {appointments.map((appointment) => {
        const start = time(appointment.startsAt);
        const label = `${start} – ${time(appointment.endsAt)}: ${appointment.title}${appointment.client ? ' · ' + appointment.client.name : ''}`;
        if (appointment.status === 'CANCELLED') {
          return (
            <span
              key={appointment.id}
              className="cal-pill cal-pill-cancelled"
              title={`Abgesagt — ${label}`}
            >
              <span className="font-medium">Abgesagt</span>
              <s>
                {' '}
                · {start}
                {appointment.client && ` · ${appointment.client.name}`} · {appointment.title}
              </s>
            </span>
          );
        }
        return (
          <EditAppointmentDialog
            key={appointment.id}
            appointment={appointment}
            staffOptions={staffOptions}
            label={`${label} — bearbeiten oder absagen`}
          >
            <span className="font-medium">{start}</span>
            {appointment.client && <span> · {appointment.client.name}</span>}
            <span className="opacity-70"> · {appointment.title}</span>
          </EditAppointmentDialog>
        );
      })}
    </>
  );
}
