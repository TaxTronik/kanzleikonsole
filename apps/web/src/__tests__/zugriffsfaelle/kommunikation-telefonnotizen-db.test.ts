// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  createPhoneNoteAction,
  forwardPhoneNoteAction,
  markNoteReadAction,
  markPhoneNoteDoneAction,
  phoneNoteToReminderAction,
  undoPhoneNoteDoneAction,
} from '@/app/staff/(protected)/phone-notes/actions';
import { GEHEIM, type Kanzlei } from './kanzlei';

const ANRUF = { callerName: 'Max Mustermann', subject: 'Rückruf', body: 'Bittet um Rückruf.' };

const notiz = (k: Kanzlei, daten: { doneAt?: Date; doneByStaff?: string } = {}) =>
  k.owner.phoneNote.create({
    data: {
      ...ANRUF,
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      subject: `Rückruf ${GEHEIM}`,
      takenByStaff: k.personen.zustaendig,
      ...daten,
    },
  });

pruefeZugriff('Telefonnotizen', [
  fall(createPhoneNoteAction)({
    angaben: (k, _v, clientId) => [
      null,
      formular({ ...ANRUF, clientId, forwardToStaff: k.personen.leitung }),
    ],
  }),
  fall(markNoteReadAction)({
    vorbereiten: (k) => notiz(k),
    angaben: (_k, { id }) => [null, formular({ noteId: id })],
  }),
  fall(markPhoneNoteDoneAction)({
    vorbereiten: (k) => notiz(k),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(undoPhoneNoteDoneAction)({
    vorbereiten: (k) => notiz(k, { doneAt: new Date(), doneByStaff: k.personen.zustaendig }),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(forwardPhoneNoteAction)({
    vorbereiten: (k) => notiz(k),
    angaben: (k, { id }) => [{ id, toStaffId: k.personen.leitung }],
  }),
  fall(phoneNoteToReminderAction)({
    vorbereiten: (k) => notiz(k),
    angaben: (k, { id }) => [{ id, dueDate: '2027-01-15', assigneeStaffId: k.personen.zustaendig }],
  }),
  fall(phoneNoteToReminderAction)({
    variante: 'erledigte Notiz',
    vorbereiten: (k) => notiz(k, { doneAt: new Date(), doneByStaff: k.personen.zustaendig }),
    vorGegenprobe: async (k, { id }) => {
      await k.owner.phoneNote.update({
        where: { id },
        data: { doneAt: null, doneByStaff: null },
      });
    },
    angaben: (k, { id }) => [{ id, dueDate: '2027-01-15', assigneeStaffId: k.personen.zustaendig }],
  }),
]);
