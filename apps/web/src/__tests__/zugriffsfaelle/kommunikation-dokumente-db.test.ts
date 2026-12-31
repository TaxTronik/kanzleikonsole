// Fachkatalog: ACCESS-CLIENT-MODE-001, DOC-PORTAL-SHARING-001
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { fall, pruefeZugriff } from './pruefe';
import {
  restoreDocumentAction,
  retagDocumentsAction,
  setDocumentShareAction,
  setDocumentsShareAction,
  softDeleteDocumentsAction,
} from '@/app/staff/(protected)/documents/actions';
import {
  createFolderAction,
  deleteFolderAction,
  moveDocumentItemsAction,
  renameFolderAction,
  setDocumentFolderAction,
} from '@/app/staff/(protected)/documents/folder-actions';
import { dokument } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const ordner = (k: Kanzlei) =>
  k.owner.documentFolder.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      name: `Ordner ${GEHEIM} ${randomUUID()}`,
      createdByStaff: k.personen.zustaendig,
    },
  });
const geloescht = (k: Kanzlei, daten: { gwgDestroyedAt?: Date } = {}) =>
  dokument(k, { deletedAt: new Date(), deletedByStaff: k.personen.zustaendig, ...daten });
const dokumentUndOrdner = async (k: Kanzlei) => ({
  documentId: (await dokument(k)).id,
  folderId: (await ordner(k)).id,
});
/** Ziel ist immer der Ordner des vertraulichen Mandanten, die Quelle wechselt mit dem Mandanten. */
const zielOrdner = async (k: Kanzlei) => {
  const { id: offenerOrdner } = await k.owner.documentFolder.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.offen.id,
      name: `Ordner ${randomUUID()}`,
      createdByStaff: k.personen.zustaendig,
    },
  });
  const { id: offenesDokument } = await dokument(k, { clientId: k.offen.id, title: 'Beleg' });
  const { documentId, folderId } = await dokumentUndOrdner(k);
  return {
    ziel: folderId,
    quelle: {
      [k.vertraulich.id]: { documentId, folderId: (await ordner(k)).id },
      [k.offen.id]: { documentId: offenesDokument, folderId: offenerOrdner },
    },
  };
};

/** Sammelaktion: Der einzige Eintrag der Auswahl ist wegen des Mandanten abgelehnt. */
const abgelehntMit =
  (meldung: RegExp) =>
  (antwort: unknown): void =>
    expect(antwort).toEqual({
      ok: false,
      done: 0,
      rejected: [{ id: expect.any(String), error: expect.stringMatching(meldung) }],
    });
const abgelehnt = abgelehntMit(/^Kein Zugriff auf diesen Mandanten\.$/);

pruefeZugriff('Dokumente und Ordner', [
  fall(softDeleteDocumentsAction)({
    vorbereiten: (k) => dokument(k),
    abweisung: abgelehnt,
    angaben: (_k, { id }) => [{ documentIds: [id], reason: 'Doppelt abgelegt' }],
  }),
  fall(restoreDocumentAction)({
    vorbereiten: (k) => geloescht(k),
    angaben: (_k, { id }) => [{ documentId: id }],
  }),
  fall(restoreDocumentAction)({
    variante: 'vernichteter GwG-Beleg',
    vorbereiten: async (k) => ({
      beleg: await geloescht(k, { gwgDestroyedAt: new Date() }),
      // Der vernichtete Beleg bleibt für alle gesperrt; die Gegenprobe nimmt ein anderes Dokument.
      ersatz: await geloescht(k),
    }),
    vorGegenprobe: async (_k, v) => {
      v.beleg = v.ersatz;
    },
    angaben: (_k, { beleg }) => [{ documentId: beleg.id }],
  }),
  fall(retagDocumentsAction)({
    vorbereiten: async (k) => {
      const { id: documentTypeId } = await k.owner.documentType.create({
        data: { tenantId: k.tenantId, name: 'Schriftverkehr', tier: 'NONE' },
      });
      return { documentId: (await dokument(k)).id, documentTypeId };
    },
    abweisung: abgelehnt,
    angaben: (_k, { documentId, documentTypeId }) => [
      { documentIds: [documentId], documentTypeId },
    ],
  }),
  fall(setDocumentShareAction)({
    vorbereiten: (k) => dokument(k),
    angaben: (_k, { id }) => [{ documentId: id, share: true }],
  }),
  fall(setDocumentsShareAction)({
    vorbereiten: (k) => dokument(k),
    abweisung: abgelehnt,
    angaben: (_k, { id }) => [{ documentIds: [id], share: true }],
  }),
  fall(createFolderAction)({
    variante: 'oberste Ebene',
    angaben: (_k, _v, clientId) => [{ clientId, parentId: null, name: 'Belege' }],
  }),
  fall(createFolderAction)({
    variante: 'Unterordner',
    vorbereiten: ordner,
    fremderMandant: true,
    angaben: (_k, { id }, clientId) => [{ clientId, parentId: id, name: 'Belege' }],
  }),
  fall(renameFolderAction)({
    vorbereiten: ordner,
    angaben: (_k, { id }) => [{ folderId: id, name: 'Umbenannt' }],
  }),
  fall(deleteFolderAction)({
    vorbereiten: ordner,
    angaben: (_k, { id }) => [{ folderId: id }],
  }),
  fall(setDocumentFolderAction)({
    vorbereiten: dokumentUndOrdner,
    angaben: (_k, v) => [v],
  }),
  fall(setDocumentFolderAction)({
    variante: 'fremder Zielordner',
    vorbereiten: zielOrdner,
    fremderMandant: true,
    abweisung: /Kein Zugriff auf diesen Mandanten|Ordner gehört zu einem anderen Mandanten/,
    angaben: (_k, { quelle, ziel }, clientId) => [
      { documentId: quelle[clientId]!.documentId, folderId: ziel },
    ],
  }),
  fall(moveDocumentItemsAction)({
    variante: 'Dokument',
    vorbereiten: zielOrdner,
    fremderMandant: true,
    abweisung: abgelehntMit(
      /Kein Zugriff auf diesen Mandanten|Ordner gehört zu einem anderen Mandanten/,
    ),
    angaben: (_k, { quelle, ziel }, clientId) => [
      { documentIds: [quelle[clientId]!.documentId], folderIds: [], targetFolderId: ziel },
    ],
  }),
  fall(moveDocumentItemsAction)({
    variante: 'Ordner',
    vorbereiten: zielOrdner,
    fremderMandant: true,
    abweisung: abgelehntMit(
      /Kein Zugriff auf diesen Mandanten|Verschieben über Mandanten-\/Bereichsgrenzen nicht erlaubt/,
    ),
    angaben: (_k, { quelle, ziel }, clientId) => [
      { documentIds: [], folderIds: [quelle[clientId]!.folderId], targetFolderId: ziel },
    ],
  }),
]);
