import type { ReactNode } from 'react';

/** Kopf einer Karte mit Überschrift (h3) und optionalem Element rechts. */
export function KartenKopf({
  id,
  titel,
  children,
}: {
  id: string;
  titel: string;
  children?: ReactNode;
}) {
  return (
    <div className="card-header">
      <h3 id={id} className="text-sm font-semibold text-primary">
        {titel}
      </h3>
      {children}
    </div>
  );
}
