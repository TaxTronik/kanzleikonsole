'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { createSubmissionAction } from '../../../forms/actions';
import { callAction } from '@/lib/call-action';

interface Template {
  id: string;
  name: string;
  fieldCount: number;
}

export function SendFormButton({
  clientId,
  templates,
}: {
  clientId: string;
  templates: Template[];
}) {
  const [open, setOpen] = useState(false);
  const [tplId, setTplId] = useState('');
  const [isPending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function submit() {
    setError(null);
    if (!tplId) {
      setError('Vorlage wählen.');
      return;
    }
    start(async () => {
      const r = await callAction(() => createSubmissionAction({ templateId: tplId, clientId }));
      if (!r.ok) {
        setError(r.error ?? 'Fehler.');
        return;
      }
      setOpen(false);
      setTplId('');
    });
  }

  if (templates.length === 0) {
    return (
      <Link href="/staff/forms" className="btn-secondary text-xs">
        Vorlagen anlegen →
      </Link>
    );
  }

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} className="btn-primary">
        <Plus className="h-4 w-4" /> Formular senden
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-80 z-20 rounded-lg shadow-lg border border-default bg-surface p-4 space-y-3">
          <select value={tplId} onChange={(e) => setTplId(e.target.value)} className="input">
            <option value="">— Vorlage wählen —</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.fieldCount} Felder)
              </option>
            ))}
          </select>
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-muted hover:underline"
            >
              Abbrechen
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={isPending}
              className="btn-primary text-xs"
            >
              {isPending ? 'Sendet…' : 'Senden'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
