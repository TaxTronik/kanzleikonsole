'use client';

import { useRef } from 'react';
import { X } from 'lucide-react';
import type { DiscardedEntry } from './discarded-input';
import { useUncovered } from './uncover';

/** Nennt eigene Eingaben, die ein fremder Stand ersetzt hat, und deckt sich dabei auf. */
export function DiscardedInputNotice({
  occasion,
  intro = 'Der gespeicherte Stand wurde inzwischen geändert und hat Ihre ungespeicherten Eingaben ersetzt. Bitte prüfen und bei Bedarf erneut eingeben:',
  entries,
  onDismiss,
}: {
  /** Wechselt nur mit einer Ersetzung: Danach darf man die Bereiche darum zuklappen. */
  occasion: unknown;
  intro?: string;
  entries: readonly DiscardedEntry[];
  onDismiss: () => void;
}) {
  const notice = useRef<HTMLDivElement>(null);
  useUncovered(notice, occasion);
  if (entries.length === 0) return null;
  return (
    <div
      ref={notice}
      className="alert-info-sm flex items-start justify-between gap-3"
      role="status"
    >
      <div className="min-w-0 space-y-1">
        <p>{intro}</p>
        <dl className="space-y-1">
          {entries.map(({ label, value }) => (
            <div key={label} className="break-words">
              <dt className="inline font-medium">{label}:</dt>{' '}
              <dd className="inline whitespace-pre-wrap">{value.trim() ? `„${value}“` : 'leer'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <button
        type="button"
        className="shrink-0 rounded p-0.5 text-current opacity-70 transition hover:opacity-100"
        onClick={onDismiss}
        aria-label="Hinweis auf ersetzte Eingaben schließen"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
