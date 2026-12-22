'use client';

// =============================================================================
// Meldungen in Übermittlung und Meldeformular im Portal (TCMS-NACHWEIS-001):
// Bestätigt die Klärung die Meldung, die im Formular noch steht, beginnt das
// Formular leer mit neuem Idempotenzschlüssel (Vollprüfung 2026-12-21, N67).
// =============================================================================

import { useState, type ComponentProps } from 'react';
import { MeldungFormular } from './meldung-formular';
import { OffeneMeldungen } from './offene-meldungen';

export function Meldebereich({
  offene,
  klaeren,
  formular,
}: {
  offene: ComponentProps<typeof OffeneMeldungen>['vorgaenge'];
  klaeren: ComponentProps<typeof OffeneMeldungen>['aktion'];
  formular: Omit<ComponentProps<typeof MeldungFormular>, 'geklaert'>;
}) {
  const [geklaert, setGeklaert] = useState<readonly string[]>([]);
  return (
    <>
      <OffeneMeldungen vorgaenge={offene} aktion={klaeren} onGeklaert={setGeklaert} />
      <MeldungFormular {...formular} geklaert={geklaert} />
    </>
  );
}
