import type { IdentitySetChanges, InvalidatedIdentitySet } from './_action-helpers';

/** Aktiver Ausweissatz und sein Stand. */
export interface IdentitySetState {
  documentSetId: string;
  revision: string;
}

/** Aktive Ausweissätze eines Seitenstands. */
export interface IdentitySetPage {
  /** Uhr des Servers, bevor er die Daten gelesen hat. */
  loadedAt: number;
  sets: readonly IdentitySetState[];
}

/** Letzte eigene Änderung an einem Ausweissatz. */
export interface OwnIdentitySet {
  revision: string;
  /** Uhr des Servers nach dem Speichern. */
  savedAt: number;
  /** Letzte eigene Änderung an den Dateien des Satzes. */
  filesSavedAt: number | null;
  /** Person oder Dateien wurden geändert; die Angaben sind danach erneut zu bestätigen. */
  reconfirm: boolean;
}

/**
 * Eigene Änderungen, die der gezeigte Seitenstand noch nicht enthalten muss.
 *
 * Es entscheidet der Zeitpunkt: Eine Seite, die nach dem Speichern geladen wurde, enthält die
 * Änderung und gilt, wie sie ist. Vorher geladen ist sie überholt, und es gilt der eigene Stand.
 * Der Inhalt allein entscheidet das nicht, denn jeder frühere Stand kann wiederkehren: Jemand
 * löst die eben ergänzte Datei wieder oder stellt die alte Nummer her.
 */
export interface OwnIdentitySets {
  page: IdentitySetPage;
  changes: Readonly<Record<string, OwnIdentitySet>>;
}

export function noOwnIdentitySets(page: IdentitySetPage): OwnIdentitySets {
  return { page, changes: {} };
}

/**
 * Die Seite wurde vor dem eigenen Speichern geladen und kann es noch nicht zeigen. Der
 * Seitenstand derselben Millisekunde zählt dazu: Zeigt er doch schon mehr, weist der Server
 * die nächste Aktion ab, und die Seite lädt neu. `null`: nichts Eigenes gespeichert.
 */
export function pageMissesSave({ loadedAt }: { loadedAt: number }, savedAt: number | null) {
  return savedAt !== null && savedAt >= loadedAt;
}

/** Die eigene Änderung, sofern sie der gezeigte Stand ist. */
function shownChange(
  page: IdentitySetPage,
  set: IdentitySetState,
  change: OwnIdentitySet | undefined,
): OwnIdentitySet | undefined {
  const pending = change !== undefined && pageMissesSave(page, change.savedAt);
  return pending || change?.revision === set.revision ? change : undefined;
}

/** Eigene Änderungen, die den gezeigten Stand ausmachen. */
export function shownOwnIdentitySets({
  page,
  changes,
}: OwnIdentitySets): Record<string, OwnIdentitySet> {
  return Object.fromEntries(
    page.sets.flatMap((set) => {
      const change = shownChange(page, set, changes[set.documentSetId]);
      return change ? [[set.documentSetId, change]] : [];
    }),
  );
}

/** Stand je Ausweissatz einschließlich der eigenen Änderungen. */
export function shownIdentitySetRevisions(own: OwnIdentitySets): Record<string, string> {
  const shown = shownOwnIdentitySets(own);
  return Object.fromEntries(
    own.page.sets.map(({ documentSetId, revision }) => [
      documentSetId,
      shown[documentSetId]?.revision ?? revision,
    ]),
  );
}

/** Sätze, deren Dateien die Seite nach einer eigenen Änderung noch nicht zeigt. */
export function outdatedIdentitySetFiles(own: OwnIdentitySets): ReadonlySet<string> {
  const { page } = own;
  const shown = shownOwnIdentitySets(own);
  return new Set(
    page.sets.flatMap(({ documentSetId, revision }) => {
      const change = shown[documentSetId];
      return pageMissesSave(page, change?.filesSavedAt ?? null) && change?.revision !== revision
        ? [documentSetId]
        : [];
    }),
  );
}

/** Die Angaben eines Satzes sind gespeichert oder bestätigt. */
export function recordOwnIdentitySet(
  own: OwnIdentitySets,
  { documentSetId, revision }: IdentitySetState,
  savedAt: number,
): OwnIdentitySets {
  const filesSavedAt = own.changes[documentSetId]?.filesSavedAt ?? null;
  const change = { revision, savedAt, filesSavedAt, reconfirm: false };
  return { ...own, changes: { ...own.changes, [documentSetId]: change } };
}

/**
 * Eigene Änderungen an Personen und Dateien. Einen fremden Stand, auf dem sie aufsetzen, hat
 * die Seite nicht gezeigt; er zählt auch danach nicht als gezeigt.
 */
export function recordOwnInvalidations(
  own: OwnIdentitySets,
  { savedAt = 0, invalidatedIdentitySets = [] }: IdentitySetChanges,
): OwnIdentitySets {
  const shown = shownIdentitySetRevisions(own);
  const changed = (set: InvalidatedIdentitySet): OwnIdentitySet => ({
    revision: set.revision,
    savedAt,
    filesSavedAt: set.filesChanged
      ? savedAt
      : (own.changes[set.documentSetId]?.filesSavedAt ?? null),
    reconfirm: true,
  });
  return {
    ...own,
    changes: {
      ...own.changes,
      ...Object.fromEntries(
        invalidatedIdentitySets
          .filter((set) => shown[set.documentSetId] === set.previousRevision)
          .map((set) => [set.documentSetId, changed(set)]),
      ),
    },
  };
}

/** Die Seite ist neu geladen: Es bleiben nur eigene Änderungen, die weiter gezeigt werden. */
export function adoptIdentitySetPage(own: OwnIdentitySets, page: IdentitySetPage): OwnIdentitySets {
  return { page, changes: shownOwnIdentitySets({ page, changes: own.changes }) };
}
