'use client';

// =============================================================================
// Beschriftetes Eingabefeld mit Hinweis und Fehler am Feld
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// fibu nennt einen Fehler am Vertragsfeld (`code`), die Eingabeprüfung der Action am
// Pfad ihrer Eingabe (`body.code`). `useFeldfehler` führt beides zusammen, `Feld`
// zeigt die Meldung unter dem Feld und verbindet sie mit ihm (`aria-describedby`).
// Die Zusammenfassung zeigt weiterhin `ActionFeedback`.
// =============================================================================

import { useMemo, useState, type ReactNode } from 'react';
import { FieldError, fieldErrorProps, type FieldErrors } from '@/components/form-errors';
import type { ActionResult } from '@/server/actions/types';

export type { FieldErrors } from '@/components/form-errors';

/** Feldfehler einer Ablehnung mit dem Namen des Vertragsfelds. */
export function feldfehlerVon(result: ActionResult): FieldErrors {
  return Object.fromEntries(
    Object.entries(result.fieldErrors ?? {}).map(([pfad, meldungen]) => [
      pfad.replace(/^body\./, ''),
      meldungen,
    ]),
  );
}

export function useFeldfehler() {
  const [fehler, setFehler] = useState<FieldErrors>({});
  return useMemo(
    () => ({
      fehler,
      setzen: (next: FieldErrors) => setFehler(next),
      leeren: () => setFehler({}),
    }),
    [fehler],
  );
}

/** Eigenschaften, die das Eingabeelement mit Beschriftung und Meldung verbinden. */
export interface Feldbezug {
  readonly id: string;
  readonly name: string;
  readonly 'aria-invalid'?: true;
  readonly 'aria-describedby'?: string;
}

export function Feld({
  prefix,
  name,
  label,
  hinweis,
  fehler,
  className,
  children,
}: {
  /** Kennung des Formulars (`useId`). */
  prefix: string;
  /** Feld des Vertrags, unter dem fibu Fehler meldet. */
  name: string;
  label: string;
  hinweis?: ReactNode;
  fehler: FieldErrors;
  className?: string;
  children: (bezug: Feldbezug) => ReactNode;
}) {
  const id = `${prefix}-${name}`;
  const hinweisId = `${id}-hinweis`;
  return (
    <div className={className}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        name,
        ...fieldErrorProps(name, fehler, {
          prefix,
          ...(hinweis ? { describedBy: hinweisId } : {}),
        }),
      })}
      {hinweis ? (
        <p id={hinweisId} className="mt-1 text-xs text-muted">
          {hinweis}
        </p>
      ) : null}
      <FieldError name={name} errors={fehler[name] ?? []} prefix={prefix} />
    </div>
  );
}
