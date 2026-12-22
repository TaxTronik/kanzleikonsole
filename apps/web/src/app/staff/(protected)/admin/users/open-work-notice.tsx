import Link from 'next/link';
import type { OpenWorkGroup } from '@/server/staff/open-work';

/**
 * Der Dienst führt Zuständige nur je Mandant und beantwortet keine Abfrage je
 * Person. Ohne diesen Satz läse sich die Übersicht als vollständig.
 */
export function TaxCmsWorkHint() {
  return (
    <p className="border-b border-default p-4 text-sm text-muted">
      Zuständigkeiten im Tax-CMS stehen nicht in dieser Übersicht. Deaktivierte Personen können dort
      weiter für Kontrollen, Maßnahmen oder Folgeaufgaben eingetragen sein. Bitte je Mandant im{' '}
      <Link className="inline-flex min-h-6 items-center underline" href="/staff/tcms">
        Tax-CMS
      </Link>{' '}
      prüfen.
    </p>
  );
}

/** Was deaktivierten Konten noch zugewiesen ist und wo es umverteilt wird. */
export function OpenWorkNotice({
  people,
}: {
  people: Array<{ id: string; fullName: string; groups: OpenWorkGroup[] }>;
}) {
  if (people.length === 0) return null;
  return (
    <section
      role="alert"
      aria-label="Offene Vorgänge deaktivierter Konten"
      className="border-b border-default p-4 text-sm text-amber-700"
    >
      <p>
        {people.length === 1
          ? 'Einem deaktivierten Konto sind noch offene Vorgänge zugewiesen.'
          : `${people.length} deaktivierten Konten sind noch offene Vorgänge zugewiesen.`}{' '}
        Bitte umverteilen.
      </p>
      {people.map((person) => (
        <details key={person.id} className="mt-2" open={people.length === 1}>
          <summary className="min-h-6 cursor-pointer py-1">
            {person.fullName}: {person.groups.map((group) => group.title).join(', ')}
          </summary>
          {person.groups.map((group) => (
            <div key={group.kind} className="mt-2 pl-4">
              <p className="text-xs">
                {group.title} – umverteilen {group.place}
              </p>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    <Link
                      className="inline-flex min-h-6 items-center py-1 underline"
                      href={item.href}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
              {group.total > group.items.length && (
                <p className="text-xs">und {group.total - group.items.length} weitere</p>
              )}
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}
