// Fachkatalog: ACCESS-CLIENT-MODE-001
import type { AppointmentRequestStatus } from '@prisma/client';
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  acceptAppointmentRequestAction,
  cancelAppointmentAction,
  createAppointmentAction,
  rejectAppointmentRequestAction,
  updateAppointmentAction,
} from '@/app/staff/(protected)/calendar/actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

const BEGINN = '2027-02-01T10:00';
const ENDE = '2027-02-01T11:00';

const termin = (k: Kanzlei, clientId: string | null) =>
  k.owner.appointment.create({
    data: {
      tenantId: k.tenantId,
      clientId,
      ownerStaffId: k.personen.zustaendig,
      createdByStaff: k.personen.zustaendig,
      title: clientId ? `Besprechung ${GEHEIM}` : 'Besprechung',
      startsAt: new Date(`${BEGINN}:00+01:00`),
      endsAt: new Date(`${ENDE}:00+01:00`),
    },
  });

const terminanfrage = (k: Kanzlei, status: AppointmentRequestStatus = 'PENDING') =>
  k.owner.appointmentRequest.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      createdByContact: k.vertraulich.kontaktId,
      subject: `Jahresgespräch ${GEHEIM}`,
      proposedSlots: [{ startsAt: BEGINN, endsAt: ENDE }],
      status,
    },
  });

/** Ob über eine Anfrage entschieden ist, erfährt nur, wer auf den Mandanten zugreifen darf. */
const entschieden = {
  variante: 'bereits entschiedene Anfrage',
  vorbereiten: (k: Kanzlei) => terminanfrage(k, 'REJECTED'),
  vorGegenprobe: async (k: Kanzlei, { id }: { id: string }) => {
    await k.owner.appointmentRequest.update({ where: { id }, data: { status: 'PENDING' } });
  },
};

/** Bearbeiter ist immer `zustaendig`; dessen Zugriff prüfen die Actions gesondert. */
const maske = (k: Kanzlei, clientId: string, weitere: Record<string, string> = {}) =>
  formular({
    title: 'Neuer Titel',
    ownerStaffId: k.personen.zustaendig,
    clientId,
    kind: 'CLIENT_MEETING',
    startsAt: BEGINN,
    endsAt: ENDE,
    location: '',
    notes: '',
    ...weitere,
  });
const bearbeiten = (k: Kanzlei, { id, updatedAt }: { id: string; updatedAt: Date }, ziel: string) =>
  maske(k, ziel, { id, expectedUpdatedAt: updatedAt.toISOString(), status: 'CONFIRMED' });

pruefeZugriff('Termine', [
  fall(createAppointmentAction)({
    angaben: (k, _v, clientId) => [null, maske(k, clientId)],
  }),
  fall(updateAppointmentAction)({
    variante: 'Termin des Mandanten',
    vorbereiten: (k) => termin(k, k.vertraulich.id),
    fremderMandant: true,
    angaben: (k, v, clientId) => [null, bearbeiten(k, v, clientId)],
  }),
  fall(updateAppointmentAction)({
    variante: 'Termin ohne Mandant dem Mandanten zuordnen',
    vorbereiten: (k) => termin(k, null),
    angaben: (k, v, clientId) => [null, bearbeiten(k, v, clientId)],
  }),
  fall(cancelAppointmentAction)({
    vorbereiten: (k) => termin(k, k.vertraulich.id),
    angaben: (_k, { id, updatedAt }) => [
      { id, expectedUpdatedAt: updatedAt.toISOString(), notifyClient: true },
    ],
  }),
  ...[{ vorbereiten: (k: Kanzlei) => terminanfrage(k) }, entschieden].flatMap((stand) => [
    fall(acceptAppointmentRequestAction)({
      ...stand,
      angaben: (k, { id }) => [
        { requestId: id, slotIndex: 0, ownerStaffId: k.personen.zustaendig },
      ],
    }),
    fall(rejectAppointmentRequestAction)({
      ...stand,
      angaben: (_k, { id }) => [{ requestId: id, reason: 'Kein Termin frei.' }],
    }),
  ]),
]);
