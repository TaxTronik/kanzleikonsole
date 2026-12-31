// Fachkatalog: ACCESS-CLIENT-MODE-001, REMINDER-TICKET-001
import type { Prisma } from '@prisma/client';
import { fall, formular, nenntDenMandanten, pruefeZugriff } from './pruefe';
import { GET as wiedervorlagen } from '@/app/api/staff/clients/[id]/reminders/route';
import {
  addReminderNoteAction,
  archiveReminderAction,
  cloneReminderAction,
  createReminderAction,
  markReminderDoneAction,
  reopenReminderAction,
  restoreReminderAction,
  setReminderAssigneesAction,
  setReminderPriorityAction,
  submitResearchResultAction,
} from '@/app/staff/(protected)/clients/[id]/reminders/actions';
import { anfrage, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const FAELLIG = '2027-02-01';

const wiedervorlage = (
  k: Kanzlei,
  daten: Partial<Prisma.ClientReminderUncheckedCreateInput> = {},
) =>
  k.owner.clientReminder.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      dueDate: new Date(FAELLIG),
      subject: `Rückfrage ${GEHEIM}`,
      createdByStaff: k.personen.zustaendig,
      assignees: { create: { staffId: k.personen.zustaendig } },
      ...daten,
    },
  });

const erledigt = (k: Kanzlei) => ({ doneAt: new Date(), doneByStaff: k.personen.zustaendig });
const archiviert = (k: Kanzlei) => ({
  ...erledigt(k),
  archivedAt: new Date(),
  archivedByStaff: k.personen.zustaendig,
});

/**
 * Steuern darf nur die anlegende Person. `fremd` hat die Wiedervorlage deshalb selbst
 * angelegt, bevor der Mandant vertraulich wurde; sonst wiese schon diese Regel ab.
 */
const selbstAngelegt =
  (stand: (k: Kanzlei) => Partial<Prisma.ClientReminderUncheckedCreateInput> = () => ({})) =>
  (k: Kanzlei) =>
    wiedervorlage(k, { ...stand(k), createdByStaff: k.personen.fremd });
const uebernommen = async (k: Kanzlei, { id }: { id: string }) => {
  await k.owner.clientReminder.update({
    where: { id },
    data: { createdByStaff: k.personen.zustaendig },
  });
};

const neueAufgabe = (k: Kanzlei, clientId: string, predecessorId: string) =>
  formular({
    clientId,
    predecessorId,
    dueDate: FAELLIG,
    subject: 'Unterlagen prüfen',
    notes: '',
    priority: 'NORMAL',
    assigneeStaffIds: [k.personen.zustaendig],
  });

pruefeZugriff('Wiedervorlagen', [
  fall(wiedervorlagen)({
    variante: 'clients/[id]/reminders',
    vorbereiten: (k) => wiedervorlage(k),
    angaben: (_k, _v, id) => [anfrage(`/api/staff/clients/${id}/reminders`), pfad({ id })],
    liest: nenntDenMandanten,
  }),
  fall(createReminderAction)({
    angaben: (k, _v, clientId) => [null, neueAufgabe(k, clientId, '')],
  }),
  fall(createReminderAction)({
    variante: 'interne Nachfrage zu einem Vorgänger',
    vorbereiten: (k) => wiedervorlage(k),
    angaben: (k, { id }) => [null, neueAufgabe(k, '', id)],
  }),
  fall(cloneReminderAction)({
    vorbereiten: (k) => wiedervorlage(k),
    angaben: (_k, { id }) => [{ id, alsNachfrage: true, dueDate: FAELLIG }],
  }),
  fall(addReminderNoteAction)({
    vorbereiten: (k) => wiedervorlage(k),
    angaben: (_k, { id }) => [{ id, body: 'Wann kommen die Unterlagen?' }],
  }),
  fall(setReminderAssigneesAction)({
    vorbereiten: selbstAngelegt(),
    vorGegenprobe: uebernommen,
    angaben: (k, { id }) => [
      { id, staffIds: [k.personen.leitung], loadedStaffIds: [k.personen.zustaendig] },
    ],
  }),
  fall(markReminderDoneAction)({
    vorbereiten: (k) => wiedervorlage(k, { createdByStaff: k.personen.leitung }),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(reopenReminderAction)({
    vorbereiten: (k) => wiedervorlage(k, erledigt(k)),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(setReminderPriorityAction)({
    vorbereiten: selbstAngelegt(),
    vorGegenprobe: uebernommen,
    angaben: (_k, { id }) => [{ id, priority: 'URGENT' }],
  }),
  fall(submitResearchResultAction)({
    vorbereiten: async (k) => {
      const { id: reminderId } = await wiedervorlage(k);
      const { id: analysisId } = await k.owner.riskAnalysis.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          title: `Sachverhalt ${GEHEIM}`,
          sourceText: 'Beispiel',
          textHash: 'a'.repeat(64),
          katalogVersion: '1',
          engineVersion: '1',
          createdById: k.personen.zustaendig,
        },
      });
      await k.owner.riskMarking.create({
        data: {
          tenantId: k.tenantId,
          analysisId,
          reminderId,
          start: 0,
          end: 8,
          matchedText: 'Beispiel',
          herkunft: 'BERATER',
          begriff: 'Beispiel',
          normAnker: [],
          verantwortlichId: k.personen.zustaendig,
        },
      });
      return { reminderId };
    },
    fremderMandant: true,
    angaben: (_k, { reminderId }, clientId) => [{ reminderId, clientId, body: 'Ergebnis.' }],
  }),
  fall(archiveReminderAction)({
    vorbereiten: selbstAngelegt(erledigt),
    vorGegenprobe: uebernommen,
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(restoreReminderAction)({
    vorbereiten: selbstAngelegt(archiviert),
    vorGegenprobe: uebernommen,
    angaben: (_k, { id }) => [{ id }],
  }),
]);

/**
 * Ohne Mandant entscheidet die Beteiligung. `fremd` hat die Aufgabe weder angelegt noch
 * zugewiesen bekommen; der Wortlaut belegt, dass schon das abweist und nicht erst die Regel,
 * wer steuern darf.
 */
const intern = {
  variante: 'interne Aufgabe',
  abweisung: /Diese interne Aufgabe gehört dir nicht/,
};
const interneAufgabe =
  (stand: (k: Kanzlei) => Partial<Prisma.ClientReminderUncheckedCreateInput> = () => ({})) =>
  (k: Kanzlei) =>
    wiedervorlage(k, { ...stand(k), clientId: null });

pruefeZugriff('Wiedervorlagen ohne Mandant', [
  fall(cloneReminderAction)({
    ...intern,
    vorbereiten: interneAufgabe(),
    angaben: (_k, { id }) => [{ id, alsNachfrage: true, dueDate: FAELLIG }],
  }),
  fall(addReminderNoteAction)({
    ...intern,
    vorbereiten: interneAufgabe(),
    angaben: (_k, { id }) => [{ id, body: 'Wann kommen die Unterlagen?' }],
  }),
  fall(setReminderAssigneesAction)({
    ...intern,
    vorbereiten: interneAufgabe(),
    angaben: (k, { id }) => [
      { id, staffIds: [k.personen.leitung], loadedStaffIds: [k.personen.zustaendig] },
    ],
  }),
  fall(markReminderDoneAction)({
    ...intern,
    vorbereiten: interneAufgabe(),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(reopenReminderAction)({
    ...intern,
    vorbereiten: interneAufgabe(erledigt),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(setReminderPriorityAction)({
    ...intern,
    vorbereiten: interneAufgabe(),
    angaben: (_k, { id }) => [{ id, priority: 'URGENT' }],
  }),
  fall(archiveReminderAction)({
    ...intern,
    vorbereiten: interneAufgabe(erledigt),
    angaben: (_k, { id }) => [{ id }],
  }),
  fall(restoreReminderAction)({
    ...intern,
    vorbereiten: interneAufgabe(archiviert),
    angaben: (_k, { id }) => [{ id }],
  }),
]);
