import type { ComponentProps } from 'react';

/**
 * Filterformular einer Liste (GET). Beim Wechsel der Suchparameter – „Reset“,
 * gespeicherte Ansicht, Tab, Zurück – lässt Next die Seite montiert; React
 * übernimmt neue Vorgabewerte in Auswahlfeldern und Häkchen dann nicht. `werte`
 * nennt die Werte, aus denen die Felder ihre Vorgaben beziehen: Ändert sich
 * einer, wird das Formular neu aufgebaut und zeigt den Stand der Adresse.
 */
export function FilterForm({
  werte,
  ...props
}: { werte: unknown } & Omit<ComponentProps<'form'>, 'method' | 'key'>) {
  return <form key={JSON.stringify(werte)} method="get" {...props} />;
}
