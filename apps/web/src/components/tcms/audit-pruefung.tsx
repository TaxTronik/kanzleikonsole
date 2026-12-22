'use client';

// =============================================================================
// „Hashkette prüfen“ im Audit-Protokoll des Tax-CMS. Reicht das Zeitbudget für
// eine lange Kette nicht, bleibt die erreichte Stelle im Ergebnis stehen:
// „Prüfung fortsetzen“ macht dort weiter, „Von vorn prüfen“ beginnt neu.
// =============================================================================

import { RotateCcw, ShieldCheck } from 'lucide-react';
import type { AuditFortsetzung } from '@/server/tcms/audit';
import { TcmsErgebnisMeldung } from './ereignisse/aktionen';
import type { TcmsAktionsErgebnis, TcmsFormAktion } from './ergebnis';
import { useTcmsFormular } from './formular';

type Ergebnis = TcmsAktionsErgebnis & { fortsetzung?: AuditFortsetzung };

export function TcmsAuditPruefung({ aktion }: { aktion: TcmsFormAktion<Ergebnis> }) {
  const { ergebnis, laeuft, formular } = useTcmsFormular(aktion, { zuruecksetzen: false });
  const offen = ergebnis?.fortsetzung !== undefined;
  return (
    <form {...formular} className="inline-flex flex-col items-start gap-1">
      <div className="inline-flex flex-wrap gap-2">
        {offen ? (
          <button
            type="submit"
            name="absicht"
            value="fortsetzen"
            className="btn-primary"
            disabled={laeuft}
            aria-busy={laeuft}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Prüfung fortsetzen
          </button>
        ) : null}
        <button type="submit" className="btn-secondary" disabled={laeuft} aria-busy={laeuft}>
          {offen ? (
            <>
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Von vorn prüfen
            </>
          ) : (
            <>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />{' '}
              {laeuft ? 'Bitte warten …' : 'Hashkette prüfen'}
            </>
          )}
        </button>
      </div>
      <TcmsErgebnisMeldung ergebnis={ergebnis} />
    </form>
  );
}
