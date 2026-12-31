// Fachkatalog: ABSENCE-CALENDAR-001
//
// Abwesenheiten haben keinen Mandanten; geschützt ist die Meldung der anderen Person.
// `fremd` hat dieselben Einzelrechte wie `zustaendig`, auch das zum Entscheiden.
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  cancelVacationAction,
  decideVacationAction,
  deleteAbsenceAction,
  endAbsenceAction,
} from '@/app/staff/(protected)/absences/actions';
import { GEHEIM, type Kanzlei, type Person } from './kanzlei';

const meldung = (k: Kanzlei) =>
  k.owner.absence.create({
    data: {
      tenantId: k.tenantId,
      staffId: k.personen.zustaendig,
      kind: 'SICKNESS',
      startDate: new Date('2027-02-01'),
      notes: GEHEIM,
    },
  });

const antrag = (person: Person) => (k: Kanzlei) =>
  k.owner.vacationRequest.create({
    data: {
      tenantId: k.tenantId,
      staffId: k.personen[person],
      startDate: new Date('2027-02-01'),
      endDate: new Date('2027-02-05'),
      workdays: 5,
      reason: GEHEIM,
    },
  });

pruefeZugriff('Abwesenheiten', [
  fall(endAbsenceAction)({
    vorbereiten: meldung,
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(deleteAbsenceAction)({
    vorbereiten: meldung,
    angaben: (_k, { id }) => [null, formular({ id })],
  }),
  fall(cancelVacationAction)({
    vorbereiten: antrag('zustaendig'),
    abweisung: /Urlaubsantrag nicht gefunden/,
    angaben: (_k, { id }) => [null, formular({ requestId: id })],
  }),
  fall(decideVacationAction)({
    variante: 'eigener Antrag',
    vorbereiten: antrag('fremd'),
    abweisung: /muss eine andere Person entscheiden/,
    angaben: (_k, { id }) => [null, formular({ requestId: id, approve: '1' })],
  }),
]);
