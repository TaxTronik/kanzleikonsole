'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { GwgClientKind } from '@/server/gwg/shown-client-kind';

const ShownClientKindContext = createContext<GwgClientKind | undefined>(undefined);

/** Mandantenart, mit der die Seite geladen ist. */
export function GwgShownClientKind({
  kind,
  children,
}: {
  kind: GwgClientKind;
  children: ReactNode;
}) {
  return <ShownClientKindContext.Provider value={kind}>{children}</ShownClientKindContext.Provider>;
}

/** Der Server weist eine Änderung ohne diese Angabe ab; ohne Rahmen fiele das erst dort auf. */
export function useShownClientKind(): GwgClientKind {
  const kind = useContext(ShownClientKindContext);
  if (!kind) throw new Error('Formulare der GwG-Prüfung brauchen GwgShownClientKind.');
  return kind;
}

/**
 * Prüfung, Mandant und gezeigte Mandantenart als versteckte Felder. Jedes Formular der Seite,
 * das etwas ändert, sendet sie: Der Server weist es ab, wenn der Mandant inzwischen eine
 * andere Mandantenart hat (server/gwg/shown-client-kind.ts).
 */
export function GwgCheckFields({ checkId, clientId }: { checkId: string; clientId: string }) {
  return (
    <>
      <input type="hidden" name="checkId" value={checkId} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="shownClientKind" value={useShownClientKind()} />
    </>
  );
}
