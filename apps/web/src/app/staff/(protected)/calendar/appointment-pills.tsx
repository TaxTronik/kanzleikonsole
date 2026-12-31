// =============================================================================
// Terminpillen eines Kalendertags (Review-Befund C1)
//
// Aktive Termine öffnen den Dialog zum Bearbeiten und Absagen. Abgesagte Termine
// verschwinden nicht mehr (früher: Löschen), sondern bleiben durchgestrichen und
// ohne Aktion sichtbar — hinter den aktiven, damit sie keine aktiven aus den
// Pillen eines Tages verdrängen.
// =============================================================================

import { berlinWallClock } from '@/lib/fmt';
import type { AppointmentClientMailOption } from '@/server/appointments/client-mail';
import type { AppointmentStaffOption } from './appointment-form-fields';
import { AppointmentPillList, type CancelledAppointment } from './appointment-pill-list';
import type { EditableAppointment } from './edit-appointment-dialog';

export interface CalendarAppointment {
  id: string;
  title: string;
  kind: EditableAppointment['kind'];
  status: EditableAppointment['status'] | 'CANCELLED';
  ownerStaffId: string;
  owner: { fullName: string };
  client: { id: string; name: string } | null;
  startsAt: Date;
  endsAt: Date;
  location: string | null;
  notes: string | null;
  fromRequestId: string | null;
  updatedAt: Date;
  /** Welle 15: Empfänger einer Mandanten-Mail bei Änderung oder Absage. */
  clientMail: AppointmentClientMailOption;
}

/** Stabil: innerhalb beider Gruppen bleibt die Startzeit-Reihenfolge erhalten. */
export function sortCancelledLast<T extends { status: string }>(appointments: readonly T[]): T[] {
  return [...appointments].sort(
    (a, b) => Number(a.status === 'CANCELLED') - Number(b.status === 'CANCELLED'),
  );
}

export function editableAppointment(
  appointment: CalendarAppointment,
  status: EditableAppointment['status'],
): EditableAppointment {
  return {
    id: appointment.id,
    updatedAt: appointment.updatedAt.toISOString(),
    title: appointment.title,
    kind: appointment.kind,
    status,
    ownerStaffId: appointment.ownerStaffId,
    ownerName: appointment.owner.fullName,
    client: appointment.client
      ? { id: appointment.client.id, name: appointment.client.name }
      : null,
    startsAt: berlinWallClock(appointment.startsAt),
    endsAt: berlinWallClock(appointment.endsAt),
    location: appointment.location,
    notes: appointment.notes,
    fromRequest: appointment.fromRequestId !== null,
    clientMail: appointment.clientMail,
  };
}

function cancelledAppointment(appointment: CalendarAppointment): CancelledAppointment {
  const { id, title, client } = appointment;
  return {
    id,
    title,
    status: 'CANCELLED',
    client: client && { name: client.name },
    startsAt: berlinWallClock(appointment.startsAt),
    endsAt: berlinWallClock(appointment.endsAt),
  };
}

export function AppointmentPills({
  appointments,
  staffOptions,
  limit,
  offset = 0,
}: {
  appointments: readonly CalendarAppointment[];
  staffOptions: readonly AppointmentStaffOption[];
  limit?: number;
  offset?: number;
}) {
  const shown = sortCancelledLast(appointments).slice(
    offset,
    limit === undefined ? undefined : offset + limit,
  );
  if (shown.length === 0) return null;
  return (
    <AppointmentPillList
      appointments={shown.map((appointment) =>
        appointment.status === 'CANCELLED'
          ? cancelledAppointment(appointment)
          : editableAppointment(appointment, appointment.status),
      )}
      staffOptions={staffOptions}
    />
  );
}
