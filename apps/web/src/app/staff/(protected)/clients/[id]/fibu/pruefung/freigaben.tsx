// =============================================================================
// Liste der Prüferfreigaben eines Mandanten (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Quellstand (feat/fibu-modul @ 76ca3380, `AuditorGrantList` in
// _components/auditor-access.tsx). Die Freigaben liefert fibu
// (`prueferfreigabenLesen`, Zustand am Berliner Tag der Anfrage, Kalendertage
// des Erteilens und Widerrufs); E-Mail-Adresse, aktueller Name und
// Aktivstatus des Prüferkontos ergänzt die Konsole aus `staff_user`
// (`prueferkontenLesenTx`). Gibt es zur Prüfer-ID kein Prüferkonto (Anlage nach
// erteilter Freigabe gescheitert, server/fibu/prueferkonto.ts), zeigt die Liste
// das deutlich; niemand kann sich mit dieser ID anmelden. Ohne eigenen
// Zustand; der Widerruf ist eine Client-Komponente.
// =============================================================================

import type { FreigabenAntwortSchema } from '@taxtronik/fibu-contract';
import {
  FREIGABE_ZUSTAND,
  freigabeUmfangText,
  kalendertag,
  steuerbereichText,
  zustand,
} from '@taxtronik/fibu-contract/anzeige';
import type { z } from 'zod';
import { TonBadge } from '@/components/fibu/ton';
import type { PrueferkontoAnzeige } from '@/server/fibu/prueferkonto';
import { AuditorRevokeForm } from '../_components/auditor-access';

export type Freigabe = z.output<typeof FreigabenAntwortSchema>['grants'][number];

function Pruefer({
  freigabe,
  konto,
}: {
  freigabe: Freigabe;
  konto: PrueferkontoAnzeige | undefined;
}) {
  if (!konto) {
    return (
      <>
        {freigabe.pruefer.name || 'Prüfer'} <span className="badge-red">Prüferkonto fehlt</span>
      </>
    );
  }
  return (
    <>
      {konto.name} <span className="text-muted">({konto.email})</span>
      {konto.aktiv ? null : <span className="badge-gray ml-1">Konto deaktiviert</span>}
    </>
  );
}

export function AuditorGrantList({
  clientId,
  grants,
  konten,
}: {
  clientId: string;
  grants: readonly Freigabe[];
  /** Prüferkonten der Konsole je Prüfer-ID. */
  konten: ReadonlyMap<string, PrueferkontoAnzeige>;
}) {
  if (grants.length === 0) {
    return <p className="card p-4 text-sm text-muted">Noch kein Prüferzugang erteilt.</p>;
  }
  return (
    <ul className="space-y-3">
      {grants.map((grant) => (
        <li key={grant.id} className="card space-y-2 p-4 text-sm">
          <p className="font-medium text-primary">
            <Pruefer freigabe={grant} konto={konten.get(grant.pruefer.id.toLowerCase())} />{' '}
            <TonBadge zustand={zustand(FREIGABE_ZUSTAND, grant.state)} />
          </p>
          <p className="text-secondary">
            {freigabeUmfangText(grant)} · {steuerbereichText(grant.taxScopes)}
            {grant.includeInternalAuditCases ? ' · mit Prüfdossier' : ''}
          </p>
          <p className="text-secondary">
            Gültig {kalendertag(grant.validFrom)} bis {kalendertag(grant.validUntil)} · erteilt von{' '}
            {grant.grantedBy?.name || 'unbekannt'} am {kalendertag(grant.createdOn)}
          </p>
          <p className="text-muted">Grund: {grant.reason}</p>
          {grant.revokedAt ? (
            <p className="text-muted">
              Widerrufen am {kalendertag(grant.revokedOn)} von{' '}
              {grant.revokedBy?.name || 'unbekannt'}: {grant.revocationReason}
            </p>
          ) : (
            <AuditorRevokeForm clientId={clientId} grantId={grant.id} />
          )}
        </li>
      ))}
    </ul>
  );
}
