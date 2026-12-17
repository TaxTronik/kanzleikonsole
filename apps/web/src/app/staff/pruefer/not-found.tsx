// =============================================================================
// Prüferansicht: keine nutzbare Freigabe (F6, ADR 0016)
//
// `fibuPrueferSeite(freigabeId)` antwortet mit 404, wenn die Freigabe nicht
// (mehr) unter den eigenen, nutzbaren Freigaben ist: widerrufen, abgelaufen,
// fremd, Mandant anonymisiert oder unbekannt. Der Hinweis verrät nicht, welcher
// Fall vorliegt. Quellstand: `AuditorNoAccess` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';

export default function FibuPrueferNichtGefunden() {
  return (
    <div className="space-y-3">
      <h1 className="page-title">Kein Zugang</h1>
      <p className="alert-warning leading-relaxed" role="status">
        Diese Freigabe ist nicht oder nicht mehr gültig. Wenden Sie sich an die Stelle, die den
        Prüferzugang erteilt hat.
      </p>
      <Link className="back-link" href="/staff/pruefer">
        ← Freigaben
      </Link>
    </div>
  );
}
