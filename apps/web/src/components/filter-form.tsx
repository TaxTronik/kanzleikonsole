'use client';

import { useEffect, useState, type ComponentProps } from 'react';

/**
 * Filterformular einer Liste (GET). Beim Wechsel der Suchparameter – „Reset“,
 * gespeicherte Ansicht, Tab – lässt Next die Seite montiert; React übernimmt neue
 * Vorgabewerte in Auswahlfeldern und Häkchen dann nicht. `werte` nennt die Werte,
 * aus denen die Felder ihre Vorgaben beziehen: Ändert sich einer, wird das
 * Formular neu aufgebaut und zeigt den Stand der Adresse.
 *
 * Absenden lädt das Dokument neu. „Zurück“ zeigt dann entweder ein neu geladenes
 * Dokument, in das der Browser frühere Eingaben einsetzt – das unterbleibt mit
 * `autocomplete="off"` –, oder die Seite aus seinem Speicher (`pageshow` mit
 * `persisted`) samt der Eingaben; dann wird das Formular neu aufgebaut.
 */
export function FilterForm({
  werte,
  ...props
}: { werte: unknown } & Omit<ComponentProps<'form'>, 'method' | 'key' | 'autoComplete'>) {
  const [ausSpeicher, setAusSpeicher] = useState(0);
  useEffect(() => {
    const beiAnzeige = (event: PageTransitionEvent) => {
      if (event.persisted) setAusSpeicher((n) => n + 1);
    };
    window.addEventListener('pageshow', beiAnzeige);
    return () => window.removeEventListener('pageshow', beiAnzeige);
  }, []);
  return (
    <form key={JSON.stringify([ausSpeicher, werte])} method="get" autoComplete="off" {...props} />
  );
}
