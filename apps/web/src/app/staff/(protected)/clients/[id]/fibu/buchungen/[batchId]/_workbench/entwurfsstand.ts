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
//
// Speichern dauert, und danach lädt die Seite neu. Was in dieser Zeit getippt wird, ist
// ungespeichert: Verglichen wird bis dahin mit dem gesendeten Entwurf. Den Stand mit der
// Version der Antwort hat die Person selbst gespeichert, er ist keine fremde Änderung.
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
  /** Zuletzt gespeicherter Entwurf, bis der Stand mit der Version seiner Antwort geladen ist. */
  readonly gesendet: { readonly text: string; readonly version: number } | null;
}

export interface Entwurfsstand {
  readonly entwurf: Vorgangsentwurf;
  readonly aendern: (teil: Partial<Vorgangsentwurf>) => void;
  /** Eingaben, die noch nicht gespeichert sind. */
  readonly geaendert: boolean;
  /** Die gespeicherte Buchung hat sich unter den eigenen Eingaben geändert. */
  readonly ueberholt: boolean;
  /** `gesendet` ist gespeichert (oder mit der Buchung gelöscht); `version` nennt die Antwort. */
  readonly gesichert: (gesendet: Vorgangsentwurf, version: number) => void;
  readonly verwerfen: () => void;
  readonly behalten: () => void;
}

export function useEntwurfsstand(
  gespeichert: Vorgangsentwurf,
  /** Stapelversion, zu der `gespeichert` gehört. */
  version: number,
  bearbeitbar: boolean,
): Entwurfsstand {
  const stand = entwurfText(gespeichert);
  const neu: Zustand = { entwurf: gespeichert, basis: stand, gesendet: null };
  const [zustand, setZustand] = useState<Zustand>(neu);
  const { entwurf, basis, gesendet } = zustand;
  const geaendert = entwurfText(entwurf) !== (gesendet?.text ?? basis);
  const wartet = gesendet !== null && version < gesendet.version;
  const geladen = gesendet !== null && !wartet;
  const folgt = !bearbeitbar || (!geaendert && !wartet);
  // Anpassung während des Renderns statt im Effekt: Die Maske zeigt nie einen
  // Moment lang den alten Stand.
  if (folgt && (basis !== stand || geaendert || geladen)) {
    setZustand(neu);
  } else if (geladen) {
    const eigener = version === gesendet.version || stand === gesendet.text;
    setZustand({ entwurf, basis: eigener ? stand : basis, gesendet: null });
  }

  useEffect(() => {
    if (!geaendert) return;
    const warnen = (ereignis: BeforeUnloadEvent) => ereignis.preventDefault();
    window.addEventListener('beforeunload', warnen);
    return () => window.removeEventListener('beforeunload', warnen);
  }, [geaendert]);

  return {
    entwurf,
    aendern: (teil) =>
      setZustand((bisher) => ({ ...bisher, entwurf: { ...bisher.entwurf, ...teil } })),
    geaendert,
    ueberholt: geaendert && !wartet && basis !== stand,
    gesichert: (entwurf, version) =>
      setZustand((bisher) => ({ ...bisher, gesendet: { text: entwurfText(entwurf), version } })),
    verwerfen: () => setZustand(neu),
    behalten: () => setZustand((bisher) => ({ ...bisher, basis: stand })),
  };
}
