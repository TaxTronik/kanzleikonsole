'use client';
import { useState } from 'react';
import { useActionForm } from '@/components/action-form';
import { changePersonLinkAction } from './actions';
import type { VisiblePersonLink } from '@/server/gwg/control-list-model';
type Person = { id: string; name: string; clientName: string };
export function PersonLinkForm({
  people,
  links,
}: {
  people: Person[];
  links: VisiblePersonLink[];
}) {
  const { state, pending, formProps } = useActionForm(changePersonLinkAction);
  // Bis zu 10.000 Personen in zwei Feldern: Die Optionen entstehen erst beim Aufklappen.
  const [opened, setOpened] = useState(false);
  const names = new Map(
    people.map((person) => [person.id, `${person.name} — ${person.clientName}`]),
  );
  return (
    <details
      className="card p-5"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="cursor-pointer font-medium text-primary">
        Personen ausdrücklich verknüpfen oder Verbindung lösen
      </summary>
      <p className="mt-3 text-sm text-muted">
        Bestätigen Sie nur bekannte Personenidentität. Angaben, Ausweise und GwG-Freigaben bleiben
        je Mandat getrennt. Gleiche Namen werden nicht automatisch verbunden.
      </p>
      <form {...formProps} className="mt-4 space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          {(['left', 'right'] as const).map((key, index) => (
            <div className="min-w-0" key={key}>
              <label className="label" htmlFor={`person-link-${key}`}>
                Person {index + 1}
              </label>
              <select
                id={`person-link-${key}`}
                name={key}
                className="input"
                defaultValue=""
                required
              >
                <option value="" disabled>
                  Person und Mandant wählen
                </option>
                {opened &&
                  people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {names.get(person.id)}
                    </option>
                  ))}
              </select>
            </div>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            name="confirmed"
            type="checkbox"
            className="h-4 w-4 shrink-0 rounded border-strong"
            required
          />
          Ich bestätige: Die ausgewählten Einträge gehören zu derselben Person.
        </label>
        <button className="btn-primary" disabled={pending || people.length < 2}>
          {pending ? 'Speichert…' : 'Verknüpfen'}
        </button>
      </form>
      {state && !state.ok && (
        <p role="alert" className="alert-error-sm mt-3">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p role="status" className="text-sm text-secondary mt-3">
          Die Verknüpfung wurde gespeichert.
        </p>
      )}
      {links.length > 0 && (
        <ul className="mt-4 space-y-3 border-t border-subtle pt-4">
          {links.map((link) => (
            <li key={link.id} className="text-sm">
              <RemoveLink
                link={link}
                label={`${names.get(link.fromAnchorId)} ↔ ${names.get(link.toAnchorId)}`}
              />
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
function RemoveLink({ link, label }: { link: VisiblePersonLink; label: string }) {
  const { state, pending, formProps } = useActionForm(changePersonLinkAction);
  return (
    <form {...formProps} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="left" value={link.fromAnchorId} />
      <input type="hidden" name="right" value={link.toAnchorId} />
      <input type="hidden" name="remove" value="true" />
      <span className="flex-1">{label}</span>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="confirmed"
          className="h-4 w-4 shrink-0 rounded border-strong"
          required
        />
        Verbindung lösen
      </label>
      <button className="btn-secondary text-xs" disabled={pending}>
        {pending ? 'Speichert…' : 'Bestätigen'}
      </button>
      {state && !state.ok && (
        <span role="alert" className="alert-error-sm">
          {state.error}
        </span>
      )}
    </form>
  );
}
