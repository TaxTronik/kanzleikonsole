// =============================================================================
// Gemeinsame Anzeige der fibu-Oberflächen (F6, ADR 0016): Seitenzustände und
// Zustandsabzeichen. Genutzt von Staff-, Prüfer- und Portalseiten.
//
// - FibuZustandHinweis: was eine Seite statt Daten zeigt, wenn fibu für die
//   Installation nicht eingerichtet ist (FIBU_DEPLOYMENT=disabled), der Zugriff
//   verweigert wurde oder der Dienst nicht erreichbar ist. Texte nur aus der
//   festen Tabelle in server/fibu/zustand.ts (nie Texte des Dienstes).
// - TonBadge: Zustand aus `@taxtronik/fibu-contract/anzeige` (Text und Ton,
//   eine Quelle im fibu-Repo) mit den Abzeichen der Konsole.
// =============================================================================

import type { Ton, Zustandstext } from '@taxtronik/fibu-contract/anzeige';
import {
  FIBU_NEU_ANMELDEN,
  FIBU_SEITEN_TEXTE,
  type FibuSeitenZustand,
} from '@/server/fibu/zustand';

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

/** Hinweis statt Daten (fester Text je Zustand, Anfrage-ID nur zur Rückverfolgung). */
export function FibuZustandHinweis({ zustand }: { zustand: FibuSeitenZustand }) {
  const texte = FIBU_SEITEN_TEXTE[zustand.art];
  const warnung = zustand.art === 'NICHT_ERREICHBAR' || zustand.art === 'ANFRAGE_UNGUELTIG';
  const requestId =
    zustand.art === 'NICHT_ERREICHBAR' || zustand.art === 'ANFRAGE_UNGUELTIG'
      ? zustand.requestId
      : null;
  return (
    <div
      className={warnung ? 'alert-warning leading-relaxed' : 'alert-info leading-relaxed'}
      role="status"
      data-fibu-zustand={zustand.art}
    >
      <p className="font-semibold">{texte.titel}</p>
      <p>{texte.text}</p>
      {zustand.art === 'KEIN_ZUGRIFF' && zustand.neuAnmelden ? <p>{FIBU_NEU_ANMELDEN}</p> : null}
      {requestId ? <p className="mt-1 text-xs text-muted">Anfrage-ID: {requestId}</p> : null}
    </div>
  );
}
