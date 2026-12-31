// =============================================================================
// Zuständigkeit und Personen der Kanzlei für einen Mandanten im Tax-CMS: eine
// Abfrage für Einrichtung, Profil, Beschreibung, Kontrollen, Maßnahmen, Triage
// und Portal (Vollprüfung 2026-12-21, N113; vorher je Bereich eine eigene mit
// verschiedenen Bedingungen). Formularwerte (`K:<uuid>`, `KANZLEI:<uuid>`)
// bildet der jeweilige Bereich.
//
//   Berufsträger:in   erste Zuordnung BERUFSTRAEGER (älteste zuerst, dann ID)
//                     einer aktiven, qualifizierten Person mit Rolle – dieselben
//                     Bedingungen wie `canStaffReviewGwgTx` (cli.bt).
//   Hauptbearbeitung  erste Zuordnung HAUPTBEARBEITER einer aktiven Person (wie
//                     cli.hb; Reihenfolge wie im Fristenkontrollbuch).
//   Kanzleipersonen   aktive Mitarbeiter des Tenants mit Zugriff auf den
//                     Mandanten (ACCESS-CLIENT-MODE-001), nie Prüferkonten (F6).
//
// Nur Vorbelegung, Auswahl und Anzeige, nie ein Recht: Jede gewählte Person
// prüft die Aktion erneut (server/tcms/personen.ts).
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { NUR_PERSONAL } from '@taxtronik/db/staff-client-access';
import { isContactTransaction } from '@taxtronik/db/transaction-actor';
import { filterStaffAccessClientTx } from '@/server/auth/rbac';
import { portalResponsibleStaffTx } from '@/server/portal/staff';
import { anzeigename } from './akteur';
import type { TcmsMandantBezug, TcmsNamensEintrag } from './personen';

export interface TcmsZustaendigePersonen {
  berufstraeger: TcmsNamensEintrag | null;
  hauptbearbeitung: TcmsNamensEintrag | null;
}

/** ID und Name wie in der Akteursbestätigung; null ohne verwertbaren Namen. */
export function namensEintrag(p: { id: string; fullName: string }): TcmsNamensEintrag | null {
  try {
    return { id: p.id.toLowerCase(), name: anzeigename(p.fullName) };
  } catch {
    // Leerer Name: wie bei der Akteursbestätigung keine Weitergabe.
    return null;
  }
}

/** Dieselben Bedingungen und dieselbe Reihenfolge wie `app.portal_responsible_staff`. */
function zuordnungenTx(tx: TxClient, { tenantId, mandantId }: TcmsMandantBezug) {
  return tx.clientResponsibility.findMany({
    where: {
      tenantId,
      clientId: mandantId,
      OR: [
        {
          role: 'BERUFSTRAEGER',
          staff: { tenantId, active: true, isProfessional: true, roles: { some: {} } },
        },
        { role: 'HAUPTBEARBEITER', staff: { tenantId, active: true } },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { staffId: 'asc' }],
    select: { role: true, staff: { select: { id: true, fullName: true } } },
  });
}

/** Zuständige des Mandanten; ohne verwertbaren Namen zählt die nächste Zuordnung. */
export async function zustaendigePersonenTx(
  tx: TxClient,
  bezug: TcmsMandantBezug,
): Promise<TcmsZustaendigePersonen> {
  const zuordnungen = isContactTransaction(tx)
    ? await portalResponsibleStaffTx(tx)
    : await zuordnungenTx(tx, bezug);
  const erste = (rolle: 'BERUFSTRAEGER' | 'HAUPTBEARBEITER') => {
    for (const z of zuordnungen) {
      const person = z.role === rolle ? namensEintrag(z.staff) : null;
      if (person) return person;
    }
    return null;
  };
  return { berufstraeger: erste('BERUFSTRAEGER'), hauptbearbeitung: erste('HAUPTBEARBEITER') };
}

/** Aktive Kanzleipersonen mit Zugriff auf den Mandanten, nach Name (de), dann ID. */
export async function kanzleiPersonenMitZugriffTx(
  tx: TxClient,
  { tenantId, mandantId }: TcmsMandantBezug,
): Promise<TcmsNamensEintrag[]> {
  const aktive = await tx.staffUser.findMany({
    where: { tenantId, active: true, ...NUR_PERSONAL },
    select: { id: true, fullName: true },
    orderBy: { id: 'asc' },
  });
  if (aktive.length === 0) return [];
  const erlaubt = await filterStaffAccessClientTx(
    tx,
    tenantId,
    aktive.map((s) => s.id.toLowerCase()),
    mandantId,
  );
  return aktive
    .flatMap((s) => namensEintrag(s) ?? [])
    .filter((p) => erlaubt.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'de') || a.id.localeCompare(b.id));
}
