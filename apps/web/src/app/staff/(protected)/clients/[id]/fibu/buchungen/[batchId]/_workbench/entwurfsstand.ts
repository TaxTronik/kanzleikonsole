'use client';

// =============================================================================
// Entwurf der Buchungsmaske neben dem gespeicherten Stand (FP-L1-N06)
// Fachkatalog: FIBU-DIENST-001 (ungeprüfter Entwurf)
//
// Der Entwurf lebt, solange die Transaktion gewählt ist, auch über eine neue
// Stapelversion hinweg. Ohne eigene Eingaben folgt er dem gespeicherten Stand,
// nach dem Speichern ebenso. Hat inzwischen jemand dieselbe Buchung geändert,
// bleiben die eigenen Eingaben stehen und die Maske verlangt eine Entscheidung:
// Die neue Stapelversion ließe sonst fremde Änderungen ungesehen überschreiben.
// =============================================================================

import { useEffect, useState } from 'react';
import type { Vorgangsentwurf } from '@taxtronik/fibu-contract/anzeige';

/** Inhalt eines Entwurfs zum Vergleich: ohne React-Schlüssel und leere Pflichtangaben. */
function entwurfText({ components, invoiceFields, ...kopf }: Vorgangsentwurf): string {
  return JSON.stringify([
    kopf,
    components.map((komponente) => ({ ...komponente, key: '' })),
    Object.entries(invoiceFields)
      .filter(([, wert]) => wert !== '')
      .sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

interface Zustand {
  readonly entwurf: Vorgangsentwurf;
  /** Gespeicherter Stand, auf dem der Entwurf beruht. */
  readonly basis: string;
  /** Gespeichert oder gelöscht: Der nächste Stand des Dienstes gilt. */
  readonly gesichert: boolean;
}

export interface Entwurfsstand {
  readonly entwurf: Vorgangsentwurf;
  readonly aendern: (teil: Partial<Vorgangsentwurf>) => void;
  /** Eingaben, die noch nicht gespeichert sind. */
  readonly geaendert: boolean;
  /** Die gespeicherte Buchung hat sich unter den eigenen Eingaben geändert. */
  readonly ueberholt: boolean;
  readonly gesichert: () => void;
  readonly verwerfen: () => void;
  readonly behalten: () => void;
}

export function useEntwurfsstand(
  gespeichert: Vorgangsentwurf,
  bearbeitbar: boolean,
): Entwurfsstand {
  const stand = entwurfText(gespeichert);
  const neu: Zustand = { entwurf: gespeichert, basis: stand, gesichert: false };
  const [zustand, setZustand] = useState<Zustand>(neu);
  const geaendert = !zustand.gesichert && entwurfText(zustand.entwurf) !== zustand.basis;
  const veraltet = zustand.basis !== stand;
  const folgt = !geaendert || !bearbeitbar;
  // Anpassung während des Renderns statt im Effekt: Die Maske zeigt nie einen
  // Moment lang den alten Stand.
  if (folgt && (veraltet || geaendert)) setZustand(neu);

  useEffect(() => {
    if (!geaendert) return;
    const warnen = (ereignis: BeforeUnloadEvent) => ereignis.preventDefault();
    window.addEventListener('beforeunload', warnen);
    return () => window.removeEventListener('beforeunload', warnen);
  }, [geaendert]);

  return {
    entwurf: zustand.entwurf,
    aendern: (teil) =>
      setZustand((bisher) => ({
        ...bisher,
        entwurf: { ...bisher.entwurf, ...teil },
        gesichert: false,
      })),
    geaendert,
    ueberholt: geaendert && veraltet,
    gesichert: () => setZustand((bisher) => ({ ...bisher, gesichert: true })),
    verwerfen: () => setZustand(neu),
    behalten: () => setZustand((bisher) => ({ ...bisher, basis: stand })),
  };
}
