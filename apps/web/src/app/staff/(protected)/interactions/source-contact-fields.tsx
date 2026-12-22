'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { callAction } from '@/lib/call-action';
import { loadInteractionContactsAction } from './actions';

type ContactsState = {
  status: 'none' | 'loading' | 'loaded' | 'failed';
  contacts: Array<{ id: string; fullName: string }>;
  error?: string;
};

const NO_SOURCE: ContactsState = { status: 'none', contacts: [] };

function placeholder({ status, contacts }: ContactsState): string {
  if (status === 'none') return 'Zuerst oben wählen';
  if (status === 'loading') return 'Kontakte werden geladen…';
  if (status === 'loaded' && contacts.length === 0) return 'Kein aktiver Kontakt vorhanden';
  return 'Bitte wählen';
}

/**
 * Bescheid oder Workflow samt Kontakt. Erst die Wahl legt den Mandanten fest;
 * angeboten werden nur dessen aktive Kontakte.
 */
export function SourceContactFields({
  source,
  name,
  label,
  contactLabel,
  options,
}: {
  source: 'notice' | 'workflow';
  name: string;
  label: string;
  contactLabel: string;
  options: Array<{ id: string; label: string }>;
}) {
  const errorId = useId();
  const sourceSelect = useRef<HTMLSelectElement>(null);
  const request = useRef(0);
  const [state, setState] = useState(NO_SOURCE);

  // Nach dem Speichern setzt ActionForm die Felder zurück; die Kontakte gehören
  // dann zu keiner Auswahl mehr.
  useEffect(() => {
    const form = sourceSelect.current?.form;
    const clear = () => {
      request.current += 1;
      setState(NO_SOURCE);
    };
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  async function onSourceChange(id: string) {
    const current = ++request.current;
    if (!id) {
      setState(NO_SOURCE);
      return;
    }
    setState({ status: 'loading', contacts: [] });
    const result = await callAction(() => loadInteractionContactsAction(source, id));
    // Nur die Antwort zur zuletzt gewählten Quelle übernehmen.
    if (current !== request.current) return;
    setState(
      result.ok
        ? { status: 'loaded', contacts: result.contacts ?? [] }
        : {
            status: 'failed',
            contacts: [],
            error: result.error ?? 'Kontakte konnten nicht geladen werden.',
          },
    );
  }

  return (
    <>
      <label className="block">
        {label}
        <select
          ref={sourceSelect}
          className="input"
          required
          name={name}
          onChange={(event) => void onSourceChange(event.target.value)}
        >
          <option value="">Bitte wählen</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {contactLabel}
        <select
          className="input"
          required
          name="contactId"
          disabled={state.contacts.length === 0}
          aria-busy={state.status === 'loading'}
          aria-describedby={state.error ? errorId : undefined}
        >
          <option value="">{placeholder(state)}</option>
          {state.contacts.map((contact) => (
            <option key={contact.id} value={contact.id}>
              {contact.fullName}
            </option>
          ))}
        </select>
      </label>
      {state.error ? (
        <p id={errorId} role="alert" className="text-sm text-red-700 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
    </>
  );
}
