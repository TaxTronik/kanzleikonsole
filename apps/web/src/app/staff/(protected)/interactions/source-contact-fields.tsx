'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ClientCombobox, type ClientComboboxValue } from '@/components/ui/client-combobox';
import { callAction } from '@/lib/call-action';
import type { ClientPickerFilter } from '@/lib/client-picker';
import { loadInteractionSourcesAction } from './actions';

type ChoiceState = {
  status: 'none' | 'loading' | 'loaded' | 'failed';
  sources: Array<{ id: string; label: string }>;
  contacts: Array<{ id: string; fullName: string }>;
  error?: string;
};

const NO_CLIENT: ChoiceState = { status: 'none', sources: [], contacts: [] };

const CLIENT_FILTERS: Record<'notice' | 'workflow', ClientPickerFilter[]> = {
  notice: ['reviewedNotice'],
  workflow: ['feedbackWorkflow'],
};

function placeholder(status: ChoiceState['status'], count: number, empty: string): string {
  if (status === 'none') return 'Zuerst Mandant wählen';
  if (status === 'loading') return 'Wird geladen…';
  if (status === 'loaded' && count === 0) return empty;
  return 'Bitte wählen';
}

/**
 * Mandant über die Serversuche, danach sein Bescheid oder Workflow samt Kontakt.
 * Angeboten werden alle Vorgänge und nur die aktiven Kontakte dieses Mandanten.
 */
export function SourceContactFields({
  source,
  name,
  label,
  contactLabel,
}: {
  source: 'notice' | 'workflow';
  name: string;
  label: string;
  contactLabel: string;
}) {
  const clientFieldId = useId();
  const errorId = useId();
  const sourceSelect = useRef<HTMLSelectElement>(null);
  const request = useRef(0);
  const [client, setClient] = useState<ClientComboboxValue | null>(null);
  const [state, setState] = useState(NO_CLIENT);

  // Nach dem Speichern setzt ActionForm die Felder zurück; Vorgänge und Kontakte
  // gehören dann zu keiner Auswahl mehr.
  useEffect(() => {
    const form = sourceSelect.current?.form;
    const clear = () => {
      request.current += 1;
      setClient(null);
      setState(NO_CLIENT);
    };
    form?.addEventListener('reset', clear);
    return () => form?.removeEventListener('reset', clear);
  }, []);

  async function onClientChange(next: ClientComboboxValue | null) {
    const current = ++request.current;
    setClient(next);
    if (!next) {
      setState(NO_CLIENT);
      return;
    }
    setState({ ...NO_CLIENT, status: 'loading' });
    const result = await callAction(() => loadInteractionSourcesAction(source, next.id));
    // Nur die Antwort zum zuletzt gewählten Mandanten übernehmen.
    if (current !== request.current) return;
    setState(
      result.ok && result.choice
        ? { status: 'loaded', ...result.choice }
        : {
            ...NO_CLIENT,
            status: 'failed',
            error: (!result.ok && result.error) || 'Auswahl konnte nicht geladen werden.',
          },
    );
  }

  return (
    <>
      <div>
        <label htmlFor={clientFieldId} className="block">
          Mandant
        </label>
        <ClientCombobox
          id={clientFieldId}
          filters={CLIENT_FILTERS[source]}
          value={client}
          onChange={(next) => void onClientChange(next)}
          required
        />
      </div>
      <label className="block">
        {label}
        <select
          key={`source-${client?.id ?? ''}`}
          ref={sourceSelect}
          className="input"
          required
          name={name}
          disabled={state.sources.length === 0}
          aria-busy={state.status === 'loading'}
          aria-describedby={state.error ? errorId : undefined}
        >
          <option value="">
            {placeholder(state.status, state.sources.length, 'Kein passender Vorgang vorhanden')}
          </option>
          {state.sources.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {contactLabel}
        <select
          key={`contact-${client?.id ?? ''}`}
          className="input"
          required
          name="contactId"
          disabled={state.contacts.length === 0}
          aria-busy={state.status === 'loading'}
          aria-describedby={state.error ? errorId : undefined}
        >
          <option value="">
            {placeholder(state.status, state.contacts.length, 'Kein aktiver Kontakt vorhanden')}
          </option>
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
