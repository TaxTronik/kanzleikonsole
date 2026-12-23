'use client';

import { useState, type ReactNode } from 'react';
import { GwgConflictSubject } from './conflict-notice';
import { ownToggle } from './details-toggle';

interface PersonIdentity {
  subjectKey: string;
  ownerId: string | null;
  representativeId: string | null;
}
type ShownPerson = PersonIdentity & { key: string };

function samePerson(left: PersonIdentity, right: PersonIdentity): boolean {
  return (
    left.subjectKey === right.subjectKey ||
    (left.ownerId !== null && left.ownerId === right.ownerId) ||
    (left.representativeId !== null && left.representativeId === right.representativeId)
  );
}

/** Bekannte Personen behalten ihren Schlüssel, neue erhalten einen noch freien. */
export function withStableKeys(
  persons: readonly PersonIdentity[],
  shown: readonly ShownPerson[],
): ShownPerson[] {
  const used = new Set<string>();
  const known = persons.map((person) => {
    const match = shown.find((entry) => !used.has(entry.key) && samePerson(entry, person));
    if (match) used.add(match.key);
    return match?.key;
  });
  return persons.map(({ subjectKey, ownerId, representativeId }, index) => {
    let key = known[index];
    if (key === undefined) {
      key = subjectKey;
      while (used.has(key)) key = `${key}+`;
      used.add(key);
    }
    return { subjectKey, ownerId, representativeId, key };
  });
}

/**
 * Bereich einer Person: Er öffnet sich, solange ihr Ausweis zu prüfen ist. Die Seite klappt
 * ihn nicht zu, denn darin kann noch eine Eingabe oder eine Meldung offen sein.
 */
export function PersonDetails({
  needsReview,
  children,
}: {
  needsReview: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(needsReview);
  const [reviewed, setReviewed] = useState(!needsReview);
  if (reviewed === needsReview) {
    setReviewed(!needsReview);
    if (needsReview) setOpen(true);
  }
  return (
    <details className="details-box" open={open} onToggle={ownToggle(open, setOpen)}>
      {children}
    </details>
  );
}

/**
 * Personenkarten, die beim Rollenwechsel stehen bleiben. Der Ausweisbezug einer Person
 * (`subjectKey`) nennt ihre Rolle und wechselt mit ihr; als Schlüssel baute er die ganze
 * Karte neu auf und verwarf offene Eingaben.
 */
export function PersonCards({
  persons,
}: {
  persons: ReadonlyArray<PersonIdentity & { name: string; card: ReactNode }>;
}) {
  const [shown, setShown] = useState(() => withStableKeys(persons, []));
  const [adopted, setAdopted] = useState(persons);
  let keyed = shown;
  if (adopted !== persons) {
    keyed = withStableKeys(persons, shown);
    setAdopted(persons);
    setShown(keyed);
  }
  return persons.map((person, index) => (
    <GwgConflictSubject key={keyed[index]!.key} name={person.name}>
      {person.card}
    </GwgConflictSubject>
  ));
}
