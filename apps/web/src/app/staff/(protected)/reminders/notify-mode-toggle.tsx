'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, AtSign } from 'lucide-react';
import { setReminderNotifyModeAction } from '../clients/[id]/reminders/actions';
import { callAction } from '@/lib/call-action';

type Mode = 'ALL' | 'MENTIONS_ONLY';

/**
 * Persönlicher Schalter: alles hören oder nur gezielte @-Ansprachen.
 * Zuweisungen und Fälligkeiten kommen unabhängig davon immer durch.
 */
export function NotifyModeToggle({ initial }: { initial: Mode }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function setzen(next: Mode) {
    if (next === mode) return;
    const vorher = mode;
    setMode(next);
    setError(null);
    start(async () => {
      const r = await callAction(() => setReminderNotifyModeAction({ mode: next }));
      if (r.ok) {
        router.refresh();
        return;
      }
      setMode(vorher);
      setError(r.error ?? 'Die Einstellung wurde nicht gespeichert.');
    });
  }

  const knopf = (wert: Mode, label: string, Icon: typeof Bell, hint: string) => (
    <button
      type="button"
      onClick={() => setzen(wert)}
      disabled={pending}
      title={hint}
      className={mode === wert ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
    >
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  );

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      title="Gilt für Chat, Uploads und Nachfassen — Zuweisungen und Fälligkeiten kommen immer."
    >
      <span className="text-xs text-muted mr-1">Benachrichtigungen:</span>
      {knopf('ALL', 'Alles', Bell, 'Jede Aktivität an deinen Wiedervorlagen')}
      {knopf(
        'MENTIONS_ONLY',
        'Nur @-Erwähnungen',
        AtSign,
        'Vom laufenden Austausch nur noch gezielte Ansprachen — Zuweisungen und Fälligkeiten kommen weiterhin',
      )}
      {error ? (
        <p role="alert" className="w-full text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
