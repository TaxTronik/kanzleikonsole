'use client';

import { ContactRound } from 'lucide-react';
import { useGwgIdentitySubjects } from './identity-subjects-context';
import type { SavedGwgPersonGeneral } from './owner-actions';
import { GeneralSummary, PersonSuggestions } from './person-general-form';
import { IdentityAssistedNote } from './identity-assisted-note';
import { RemoveDisclosedPersonForm } from './remove-disclosed-person-form';

/**
 * Allgemeine Angaben einer natürlichen Person als Mandant. Name und Anschrift stehen in
 * den Mandantendaten; Geburtsdatum, Geburtsort, Staatsangehörigkeit und PEP-Status kommen
 * mit der Selbstauskunft. Die erfassten Personen sind nicht mit dem Mandanten verknüpft
 * und stehen deshalb für sich, ohne Zuordnung über den Namen
 * (GWG-IDENTIFICATION-EVIDENCE-001). Nach einem Wechsel der Mandantenart kann auch die
 * Kanzlei sie erfasst haben; nur der Anteil im Wortlaut stammt immer aus der Selbstauskunft.
 * Wer nicht zum Mandanten gehört, lässt sich hier entfernen.
 */
export function NaturalClientGeneral({
  checkId,
  clientId,
  name,
  disclosed,
  disabled,
}: {
  checkId: string;
  clientId: string;
  name: string;
  disclosed: ReadonlyArray<{
    id: string;
    revision: string;
    ownershipPct: string | null;
    shareNote: string | null;
    assistedFields: string[];
    value: SavedGwgPersonGeneral;
  }>;
  disabled: boolean;
}) {
  const { personSuggestions, clearPersonSuggestions } = useGwgIdentitySubjects();
  const subjectKey = `client:${clientId}`;
  return (
    <details className="details-box">
      <summary>
        <ContactRound className="h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-semibold text-primary">
          Allgemeine Angaben
        </span>
        {disclosed.some((person) => person.value.isPep === true) && (
          <span className="badge badge-red">PEP</span>
        )}
      </summary>
      <div className="details-body space-y-4">
        {!disabled && (
          <PersonSuggestions
            suggestions={personSuggestions[subjectKey]}
            onDiscard={() => clearPersonSuggestions(subjectKey)}
          />
        )}
        <div>
          <p className="text-xs text-muted">Name</p>
          <p className="text-sm font-medium text-primary">{name}</p>
          <p className="mt-1 text-xs text-muted">
            Aus den Mandantendaten; Änderungen bitte dort vornehmen.
          </p>
        </div>
        {disclosed.length === 0 ? (
          <p className="text-xs text-muted">
            Geburtsdatum, Geburtsort, Staatsangehörigkeit und PEP-Status werden mit der
            Selbstauskunft erfasst; bisher liegen keine vor. Die Anschrift steht in den
            Mandantendaten.
          </p>
        ) : (
          <section className="space-y-3" aria-label="Erfasste Personenangaben">
            <p className="text-xs font-medium text-secondary">Erfasste Personenangaben</p>
            {disclosed.map((person) => (
              <div key={person.id} className="rounded-md border border-default p-3 space-y-2">
                <GeneralSummary value={person.value} />
                {person.shareNote ? (
                  <p className="text-xs text-muted">
                    Anteil laut Selbstauskunft: {person.shareNote}
                  </p>
                ) : (
                  person.ownershipPct && (
                    <p className="text-xs text-muted">Anteil: {person.ownershipPct}</p>
                  )
                )}
                <IdentityAssistedNote fields={person.assistedFields} />
                {!disabled && (
                  <RemoveDisclosedPersonForm
                    ownerId={person.id}
                    checkId={checkId}
                    clientId={clientId}
                    person={person.value}
                    revision={person.revision}
                  />
                )}
              </div>
            ))}
          </section>
        )}
      </div>
    </details>
  );
}
