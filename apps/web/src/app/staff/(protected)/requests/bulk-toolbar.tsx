'use client';

import { useState, useTransition, useEffect } from 'react';
import { CheckSquare, Square, X, Lock } from 'lucide-react';
import { bulkCloseRequestsAction, type BulkFailure } from './bulk-actions';
import { confirmDialog } from '@/components/ui/modal';
import { callAction } from '@/lib/call-action';

interface Props {
  // IDs aller Anforderungen auf der aktuellen Seite, die noch nicht
  // geschlossen sind (Server-seitig gefiltert)
  closableIds: string[];
}

/**
 * Bulk-Toolbar — überlagert die Tabelle. Wird angezeigt, sobald min. eine
 * Anforderung selektiert ist. Selektion läuft via Custom-Event auf
 * `data-bulk-select-id` Checkboxen, die in der Tabelle sind.
 */
export function BulkToolbar({ closableIds }: Props) {
  const [marked, setMarked] = useState<Set<string>>(new Set());
  // Geschlossen wird nur, was die Liste gerade zeigt: Verschwundene Zeilen fallen
  // aus der Auswahl. Beim Blättern und Filtern baut die Seite die Leiste neu auf.
  const selected = new Set(closableIds.filter((id) => marked.has(id)));
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<BulkFailure[]>([]);

  useEffect(() => {
    function onChange(e: Event) {
      const input = e.target as HTMLInputElement;
      if (!input.matches('[data-bulk-id]')) return;
      const id = input.dataset['bulkId']!;
      setMarked((s) => {
        const next = new Set(s);
        if (input.checked) next.add(id);
        else next.delete(id);
        return next;
      });
    }
    document.addEventListener('change', onChange);
    return () => document.removeEventListener('change', onChange);
  }, []);

  function selectAll() {
    setMarked(new Set(closableIds));
    document.querySelectorAll<HTMLInputElement>('[data-bulk-id]').forEach((el) => {
      if (closableIds.includes(el.dataset['bulkId']!)) el.checked = true;
    });
  }

  function clearSelection() {
    setMarked(new Set());
    document
      .querySelectorAll<HTMLInputElement>('[data-bulk-id]')
      .forEach((el) => (el.checked = false));
  }

  async function closeSelected() {
    setError(null);
    setFailures([]);
    if (selected.size === 0) return;
    if (
      !(await confirmDialog(
        `${selected.size} Anforderung${selected.size === 1 ? '' : 'en'} schließen?`,
        { title: 'Anforderungen schließen', confirmLabel: 'Schließen' },
      ))
    )
      return;
    // P-18: Die Bulk-Action revalidiert die Liste; ihre Antwort rendert die
    // Seite bereits neu — ein zusätzlicher Router-Refresh wäre ein zweiter Render.
    startTransition(async () => {
      const r = await callAction(() => bulkCloseRequestsAction({ ids: Array.from(selected) }));
      if (!r.ok) {
        setError(r.error ?? 'Fehler');
        // F-05: Teilerfolg — geschlossene Anforderungen verschwinden aus der
        // Liste, die nicht geschlossenen bleiben ausgewählt und werden benannt.
        if ('failed' in r && r.failed?.length) {
          setFailures(r.failed);
          const failedIds = new Set(r.failed.map((failure) => failure.id));
          setMarked(new Set(failedIds));
          document.querySelectorAll<HTMLInputElement>('[data-bulk-id]').forEach((el) => {
            el.checked = failedIds.has(el.dataset['bulkId']!);
          });
        }
        return;
      }
      clearSelection();
    });
  }

  // Eine Meldung bleibt sichtbar, auch wenn nichts mehr zu schließen ist.
  if (closableIds.length === 0 && !error) return null;

  return (
    <div className="sticky bottom-0 z-10 bg-surface border-t border-default px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        {selected.size > 0 ? (
          <>
            <CheckSquare className="h-4 w-4 text-brand-600" />
            <span className="font-medium text-primary">{selected.size} ausgewählt</span>
            <button
              type="button"
              onClick={clearSelection}
              className="text-muted hover:text-primary flex items-center gap-1 text-xs"
            >
              <X className="h-3 w-3" />
              Auswahl aufheben
            </button>
          </>
        ) : closableIds.length === 0 ? null : (
          <>
            <Square className="h-4 w-4 text-disabled" />
            <button
              type="button"
              onClick={selectAll}
              className="text-brand-700 hover:underline text-xs"
            >
              Alle {closableIds.length} schließbaren auswählen
            </button>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {error && (
          <span role="alert" className="text-xs text-red-700">
            {error}
          </span>
        )}
        {failures.length > 0 && (
          <details className="text-xs text-red-700">
            <summary className="cursor-pointer">
              {failures.length} nicht geschlossen — Details
            </summary>
            <ul className="mt-1 max-h-40 overflow-y-auto list-disc pl-4">
              {failures.map((failure) => (
                <li key={failure.id}>
                  {failure.title ?? failure.id}: {failure.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {closableIds.length > 0 && (
          <button
            type="button"
            onClick={closeSelected}
            disabled={selected.size === 0 || isPending}
            className="btn-primary text-xs py-1.5"
          >
            <Lock className="h-3.5 w-3.5" />
            {isPending ? 'Schließt…' : `${selected.size} schließen`}
          </button>
        )}
      </div>
    </div>
  );
}
