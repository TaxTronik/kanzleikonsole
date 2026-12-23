// =============================================================================
// GwG: Ausweissätze, deren Stand eine Personenmutation geändert hat (vormals
// Helfer der GwG-Actions, Review-Befund K-03).
// =============================================================================

import { z } from 'zod';
import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import { isSamePersonName } from './identity-subject';
import { gwgIdentityDocumentSetRevision } from './revisions';

export interface InvalidatedIdentitySet {
  documentSetId: string;
  /** Stand vor der Änderung; nur wer ihn anzeigt, darf auf `revision` aufsetzen. */
  previousRevision: string;
  revision: string;
  /** Eine Datei kam hinzu oder entfiel; bis zum Neuladen zeigt die Seite andere Dateien. */
  filesChanged?: true;
}

/** Nur ein bestätigter Ausweis verliert etwas; ein unbestätigter zählt im Protokoll nicht. */
export const CONFIRMED_IDENTITY_DOCUMENT = {
  OR: [
    { verifiedAt: { not: null } },
    { identityAssignmentConfirmedAt: { not: null } },
    { identityAssignmentConfirmedBy: { not: null } },
  ],
};

/**
 * Entbestätigt die aktiven Ausweise einer Person in allen ihren Rollen und liefert die
 * Anzahl der bisher bestätigten Dateien für das Protokoll. Vor dem Ändern der Person
 * aufrufen: Danach haben die Trigger der Datenbank (`gwg_*_identity_assignment_invalidate`)
 * die Bestätigungen schon zurückgenommen, und die Anzahl wäre 0.
 */
export async function invalidatePersonIdentityDocumentsTx(
  tx: TxClient,
  checkId: string,
  person: { ownerIds?: string[]; representativeIds?: string[] },
): Promise<number> {
  const { ownerIds = [], representativeIds = [] } = person;
  const { count } = await tx.gwgIdDocument.updateMany({
    where: {
      gwgCheckId: checkId,
      supersededAt: null,
      OR: [
        { beneficialOwnerSubjectId: { in: ownerIds } },
        { representativeSubjectId: { in: representativeIds } },
      ],
      AND: CONFIRMED_IDENTITY_DOCUMENT,
    },
    data: {
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      verifiedAt: null,
    },
  });
  return count;
}

/**
 * Entbestätigt nach neuen Angaben zu einer natürlichen Person als Mandant ihren aktuellen
 * Ausweis. Ein abgelöster behält die Bestätigung, solange der Mandant noch so heißt wie auf
 * dem Ausweis; `clientName` ist der neue Name.
 */
export async function invalidateClientIdentityDocumentsTx(
  tx: TxClient,
  checkId: string,
  clientName: string,
): Promise<void> {
  const confirmed = await tx.gwgIdDocument.findMany({
    where: {
      gwgCheckId: checkId,
      naturalClientSubjectId: { not: null },
      ...CONFIRMED_IDENTITY_DOCUMENT,
    },
    select: { id: true, ownerName: true, supersededAt: true },
  });
  const outdated = confirmed.filter(
    (entry) => !entry.supersededAt || !isSamePersonName(entry.ownerName, clientName),
  );
  if (outdated.length === 0) return;
  await tx.gwgIdDocument.updateMany({
    where: { id: { in: outdated.map((entry) => entry.id) }, gwgCheckId: checkId },
    data: {
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      verifiedAt: null,
    },
  });
}

/**
 * Löst die aktiven Ausweise von einer entfallenden Rolle und nimmt ihre Bestätigung zurück;
 * liefert die Anzahl der bisher bestätigten Dateien. Beides steht in einem UPDATE, damit
 * kein Zwischenstand ohne Person bestätigt ist.
 */
export async function detachPersonIdentityDocumentsTx(
  tx: TxClient,
  checkId: string,
  person: { ownerIds: string[] } | { representativeIds: string[] },
): Promise<number> {
  const affected = {
    gwgCheckId: checkId,
    supersededAt: null,
    ...('ownerIds' in person
      ? { beneficialOwnerSubjectId: { in: person.ownerIds } }
      : { representativeSubjectId: { in: person.representativeIds } }),
  };
  const confirmed = await tx.gwgIdDocument.count({
    where: { ...affected, ...CONFIRMED_IDENTITY_DOCUMENT },
  });
  await tx.gwgIdDocument.updateMany({
    where: affected,
    data: {
      ...('ownerIds' in person
        ? { beneficialOwnerSubjectId: null }
        : { representativeSubjectId: null }),
      identityAssignmentConfirmedAt: null,
      identityAssignmentConfirmedBy: null,
      verifiedAt: null,
    },
  });
  return confirmed;
}

/** CAS-Stand je aktivem Nachweissatz der Prüfung. */
export async function activeIdentitySetRevisionsTx(
  tx: TxClient,
  checkId: string,
): Promise<ReadonlyMap<string, string>> {
  const documents = await tx.gwgIdDocument.findMany({
    where: { gwgCheckId: checkId, supersededAt: null },
    select: {
      id: true,
      gwgCheckId: true,
      documentSetId: true,
      documentId: true,
      // Teil der Satz-Revision (gwgIdentityDocumentSetRevision): ohne viewports
      // wich die zurückgegebene Revision von der CAS-Prüfung beim Speichern ab.
      viewports: true,
      type: true,
      ownerName: true,
      number: true,
      issuedBy: true,
      issueDate: true,
      expiryDate: true,
      verifiedAt: true,
      naturalClientSubjectId: true,
      beneficialOwnerSubjectId: true,
      representativeSubjectId: true,
      identityAssignmentConfirmedAt: true,
      identityAssignmentConfirmedBy: true,
    },
  });
  const sets = new Map<string, typeof documents>();
  for (const document of documents) {
    sets.set(document.documentSetId, [...(sets.get(document.documentSetId) ?? []), document]);
  }
  return new Map(
    [...sets].map(([documentSetId, entries]) => [
      documentSetId,
      gwgIdentityDocumentSetRevision(entries),
    ]),
  );
}

/**
 * Alter und neuer Stand nach einer Aktion an den Dateien eines Satzes: Damit setzt die nächste
 * eigene Aktion auf, noch bevor die Seite neu geladen ist. Ohne verbliebene Datei gibt es keinen.
 * Den gezeigten Stand hat `assertShownIdentitySetsTx` vor der Änderung geprüft.
 */
export async function changedIdentitySetFilesTx(
  tx: TxClient,
  checkId: string,
  documentSetId: string,
  shown: ShownIdentitySets,
): Promise<InvalidatedIdentitySet[]> {
  const sets = await invalidatedIdentitySetsTx(
    tx,
    checkId,
    new Map([[documentSetId, shown[documentSetId]!]]),
  );
  return sets.map((set) => ({ ...set, filesChanged: true }));
}

/**
 * Liefert nach einer Personenmutation die tatsächlich geänderten Ausweissätze mit altem
 * und neuem Stand. Damit kann das UI die serverseitige Entbestätigung sofort abbilden
 * und beim nächsten Speichern die korrekte CAS-Revision mitsenden, ohne einen kompletten
 * Seiten-Reload zu erzwingen. `before` stammt aus derselben Transaktion vor der Mutation.
 */
export async function invalidatedIdentitySetsTx(
  tx: TxClient,
  checkId: string,
  before: ReadonlyMap<string, string>,
): Promise<InvalidatedIdentitySet[]> {
  if (before.size === 0) return [];
  const after = await activeIdentitySetRevisionsTx(tx, checkId);
  return [...before].flatMap(([documentSetId, previousRevision]) => {
    const revision = after.get(documentSetId);
    return revision === undefined || revision === previousRevision
      ? []
      : [{ documentSetId, previousRevision, revision }];
  });
}

/** Aktive Ausweissätze, die der Browser zeigt: Satz-ID → Stand. Fehlt die Angabe, zeigt er keinen. */
export const ShownIdentitySetsSchema = z.preprocess(
  (value, ctx) => {
    if (typeof value !== 'string' || value === '') return {};
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Ungültiger Stand der Ausweise.' });
      return z.NEVER;
    }
  },
  z.record(z.string().uuid(), z.string().max(50_000)),
);

export type ShownIdentitySets = z.infer<typeof ShownIdentitySetsSchema>;

/**
 * Ablösen, Ergänzen und Lösen betreffen nur Ausweissätze in dem Stand, den der Browser zeigt.
 * Hat jemand einen davon inzwischen zugeordnet, geändert oder bestätigt, wird abgewiesen
 * (GWG-IDENTIFICATION-EVIDENCE-001).
 */
export async function assertShownIdentitySetsTx(
  tx: TxClient,
  checkId: string,
  affectedSetIds: Iterable<string>,
  shown: ShownIdentitySets,
): Promise<void> {
  const current = await activeIdentitySetRevisionsTx(tx, checkId);
  for (const documentSetId of affectedSetIds) {
    if (shown[documentSetId] === current.get(documentSetId)) continue;
    throw new ActionError(
      'Ein betroffener Ausweis wurde geändert, seit die Seite ihn geladen hat. Es wurde nichts gespeichert; der aktuelle Stand wird nachgeladen.',
      'CONFLICT',
    );
  }
}
