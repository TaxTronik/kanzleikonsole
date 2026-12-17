// =============================================================================
// Prüferansicht: eigene, nutzbare Freigaben (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Welche Freigaben gelten, entscheidet fibu (`prueferFreigabenLesen`);
// abgelaufene und widerrufene erscheinen nicht. Die Konsole zeigt davon nur
// Freigaben für Mandanten, die im Tenant existieren und nicht anonymisiert sind
// (`fibuPrueferFreigaben`), und ergänzt den Namen des Mandanten aus ihren
// eigenen Daten. Quellstand: `pruefer/page.tsx` (feat/fibu-modul @ 76ca3380).
// =============================================================================

import Link from 'next/link';
import { kalendertag, steuerbereichText } from '@taxtronik/fibu-contract/anzeige';
import { fibuPrueferFreigaben, fibuPrueferSeite } from '@/server/fibu/seite';
import { FibuZustandHinweis } from '@/components/fibu/zustand';
import { prueferHref } from './_components/pruefer-frame';
import { mandantenNamen } from './_lib/seite';

function Kopf() {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">
        Prüferzugang · nur lesend
      </p>
      <h1 className="page-title">Freigaben</h1>
      <p className="mt-1 text-sm text-secondary">
        Unmittelbarer Datenzugriff auf die Finanzbuchführung im freigegebenen Umfang.
      </p>
    </div>
  );
}

export default async function FibuPrueferFreigabenPage() {
  const seite = await fibuPrueferSeite();
  if (!seite.ok) {
    return (
      <div className="space-y-6">
        <Kopf />
        <FibuZustandHinweis zustand={seite.zustand} />
      </div>
    );
  }
  const gelesen = await fibuPrueferFreigaben(seite);
  if (!gelesen.ok) {
    return (
      <div className="space-y-6">
        <Kopf />
        <FibuZustandHinweis zustand={gelesen.zustand} />
      </div>
    );
  }
  const namen = await mandantenNamen(
    seite,
    gelesen.daten.map((freigabe) => freigabe.mandantId),
  );
  // Nur Freigaben mit Namen aus der Konsole (Mandant im Tenant, nicht anonymisiert).
  const freigaben = gelesen.daten.filter((freigabe) => namen.has(freigabe.mandantId.toLowerCase()));
  return (
    <div className="space-y-6">
      <Kopf />
      {freigaben.length === 0 ? (
        <p className="alert-info" role="status">
          Zurzeit gilt keine Freigabe für Ihr Konto.
        </p>
      ) : (
        <ul className="space-y-3">
          {freigaben.map((freigabe) => (
            <li key={freigabe.id} className="card p-4">
              <Link
                className="font-semibold text-primary underline-offset-2 hover:underline"
                href={prueferHref(freigabe.id)}
              >
                {namen.get(freigabe.mandantId.toLowerCase())}
              </Link>
              <p className="text-sm text-secondary">
                {steuerbereichText(freigabe.taxScopes)} · gültig {kalendertag(freigabe.validFrom)}{' '}
                bis {kalendertag(freigabe.validUntil)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
