// =============================================================================
// Zustandsabzeichen der fibu-Oberflächen (F6), ohne Server-Abhängigkeit: auch
// in Client-Komponenten nutzbar. Text und Ton kommen aus
// `@taxtronik/fibu-contract/anzeige` (eine Quelle im fibu-Repo); hier nur die
// Abbildung auf die Abzeichen der Konsole.
// =============================================================================

import type { Ton, Zustandstext } from '@taxtronik/fibu-contract/anzeige';

const ABZEICHEN: Readonly<Record<Ton, string>> = {
  neutral: 'badge-gray',
  hinweis: 'badge-yellow',
  ok: 'badge-green',
  fehler: 'badge-red',
};

/** CSS-Klasse des Abzeichens zu einem Ton. */
export function abzeichenKlasse(ton: Ton): string {
  return ABZEICHEN[ton];
}

export function TonBadge({ zustand }: { zustand: Zustandstext }) {
  return <span className={abzeichenKlasse(zustand.ton)}>{zustand.text}</span>;
}
