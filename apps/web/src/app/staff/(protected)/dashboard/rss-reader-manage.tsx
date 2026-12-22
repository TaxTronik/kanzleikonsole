'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Settings, Plus, Trash2, RefreshCw, Rss } from 'lucide-react';
import {
  addRssFeedAction,
  toggleRssFeedAction,
  deleteRssFeedAction,
  resetRssFeedDefaultsAction,
  type ActionResult,
} from './rss-feed-actions';
import { Modal, confirmDialog } from '@/components/ui/modal';
import { useActionForm } from '@/components/action-form';
import { callAction } from '@/lib/call-action';

export interface FeedRow {
  id: string;
  name: string;
  url: string;
  color: string | null;
  active: boolean;
}

const COLOR_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Standard' },
  { value: 'blue', label: 'Blau' },
  { value: 'purple', label: 'Lila' },
  { value: 'green', label: 'Grün' },
  { value: 'amber', label: 'Bernstein' },
  { value: 'pink', label: 'Pink' },
  { value: 'slate', label: 'Grau' },
];

export function RssReaderManage({ feeds }: { feeds: FeedRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { state, pending: isPending, formProps } = useActionForm(addRssFeedAction);
  const [isMutating, startMut] = useTransition();
  const [mutationError, setMutationError] = useState<string | null>(null);

  function mutate(call: () => Promise<ActionResult>) {
    setMutationError(null);
    startMut(async () => {
      const result = await callAction(call);
      if (result.ok) router.refresh();
      else setMutationError(result.error ?? 'Die Feedliste wurde nicht geändert.');
    });
  }

  function toggle(id: string, active: boolean) {
    mutate(() => toggleRssFeedAction({ id, active }));
  }

  async function remove(id: string) {
    if (
      !(await confirmDialog('Feed aus deinem Reader entfernen?', {
        title: 'Feed entfernen',
        confirmLabel: 'Entfernen',
        danger: true,
      }))
    )
      return;
    mutate(() => deleteRssFeedAction({ id }));
  }

  function resetDefaults() {
    mutate(() => resetRssFeedDefaultsAction());
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="text-disabled hover:text-primary p-1"
        aria-label="Feeds verwalten"
        title="Feeds verwalten"
      >
        <Settings className="h-4 w-4" />
      </button>

      {open && (
        <Modal
          title="Feeds verwalten"
          onClose={() => setOpen(false)}
          panelClassName="card w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:p-6 space-y-3"
        >
          <h2 className="pr-8 text-lg font-semibold">Feeds verwalten</h2>
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-primary inline-flex items-center gap-2">
              <Rss className="h-4 w-4 text-disabled" />
              Deine Feeds ({feeds.length})
            </p>
            <button
              type="button"
              onClick={resetDefaults}
              disabled={isMutating}
              className="text-[11px] text-muted hover:text-brand-700 inline-flex items-center gap-1"
              title="BMF + BFH wieder hinzufügen"
            >
              <RefreshCw className="h-3 w-3" />
              Standardfeeds laden
            </button>
          </div>

          {mutationError && (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {mutationError}
            </p>
          )}

          {feeds.length === 0 ? (
            <p className="text-xs text-disabled py-2 text-center">Noch keine Feeds.</p>
          ) : (
            <ul className="divide-y divide-border-subtle max-h-60 overflow-y-auto scrollbar-thin -mx-1">
              {feeds.map((f) => (
                <li key={f.id} className="px-1 py-2 flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`Feed ${f.name} aktiv`}
                    checked={f.active}
                    onChange={(e) => toggle(f.id, e.target.checked)}
                    disabled={isMutating}
                    className="h-4 w-4 rounded border-strong text-brand-600 focus:ring-focus"
                    title={f.active ? 'Deaktivieren' : 'Aktivieren'}
                  />
                  <div className="flex-1 min-w-0">
                    <p
                      className={
                        'text-sm truncate ' +
                        (f.active ? 'text-primary' : 'text-disabled line-through')
                      }
                    >
                      {f.name}
                    </p>
                    <p className="text-[10px] text-disabled truncate">{f.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => remove(f.id)}
                    disabled={isMutating}
                    className="text-disabled hover:text-red-700 p-1 shrink-0"
                    aria-label={`${f.name} entfernen`}
                    title="Entfernen"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form {...formProps} className="pt-2 border-t border-subtle space-y-2">
            <p className="text-xs font-medium text-secondary">Neuen Feed hinzufügen</p>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                name="name"
                aria-label="Name des Feeds"
                placeholder="Name (z. B. FG Köln)"
                maxLength={80}
                required
                className="input text-xs col-span-2"
              />
              <select name="color" aria-label="Farbe des Feeds" className="input text-xs">
                {COLOR_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="url"
              name="url"
              aria-label="RSS-Feed-URL"
              placeholder="https://… RSS-Feed-URL"
              maxLength={500}
              required
              className="input text-xs"
            />
            {state && !state.ok && <p className="text-[11px] text-red-700">{state.error}</p>}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isPending}
                className="btn-primary text-xs inline-flex items-center gap-1"
              >
                <Plus className="h-3 w-3" />
                {isPending ? 'Lege an…' : 'Hinzufügen'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
