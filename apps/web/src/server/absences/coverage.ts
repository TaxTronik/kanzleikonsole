// =============================================================================
// Abwesenheits-Vertretung: wer ist HEUTE abwesend, und welche offenen
// Mandantenvorgänge liegen bei deren Mandaten an?
//
// Orga-Hilfe, keine Überwachung: zeigt nur OFFENE Anforderungen der Mandanten
// abwesender Kolleg:innen, damit das Team sie übernehmen kann — keine
// Auswertung von Personen, keine Quoten/Zeiten.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { berlinTodayUtcMidnight } from '@/lib/fmt';
import { accessibleClientsWhereFor } from '@/server/auth/rbac';
import { clientAccessFilter } from '@/server/auth/client-access-filter';
import type { StaffSession } from '@/server/auth/staff';
import { loadTeamAbsencesTx } from './team';

export interface CoverageRequest {
  id: string;
  title: string;
  clientId: string;
  clientName: string;
  dueAt: Date | null;
}

export interface CoverageEntry {
  staffId: string;
  fullName: string;
  // iter87: 'absent' statt 'sick' — Krankheit und sonstige Abwesenheit werden
  // im Team bewusst nicht unterschieden (Persönlichkeitsrechte).
  kind: 'vacation' | 'absent';
  until: Date | null;
  requests: CoverageRequest[];
}

export async function loadAbsenceCoverage(
  tx: TxClient,
  session: StaffSession,
): Promise<CoverageEntry[]> {
  const selfId = session.user.staffId;
  // startDate/endDate sind @db.Date (UTC-Mitternacht). Gegen die aktuelle
  // Uhrzeit verglichen fiele der LETZTE Abwesenheitstag ab 00:00 UTC heraus —
  // daher auf den Berliner Tagesbeginn (UTC-Mitternacht) normalisieren.
  const today = berlinTodayUtcMidnight();

  // Nur aktive Konten, wie in beiden Kalendern: Eine offene Meldung endet mit dem
  // Ausscheiden nicht von selbst und stünde sonst dauerhaft in der Vertretung.
  // Die offenen Zuständigkeiten Ausgeschiedener zeigt die Benutzer-Verwaltung.
  const absences = await loadTeamAbsencesTx(tx, today, today);

  // Abwesende sammeln (Urlaub steht vorn und hat Vorrang bei Doppelnennung). Sich selbst
  // nicht anzeigen — die eigene Abwesenheit braucht keine Vertretungssicht.
  const absent = new Map<string, CoverageEntry>();
  for (const a of absences) {
    if (a.staffId === selfId || absent.has(a.staffId)) continue;
    absent.set(a.staffId, {
      staffId: a.staffId,
      fullName: a.fullName,
      kind: a.vacation ? 'vacation' : 'absent',
      until: a.endDate,
      requests: [],
    });
  }
  if (absent.size === 0) return [];

  const absentIds = [...absent.keys()];

  // Zuständigkeiten der Abwesenden → Mandanten, die sie betreuen.
  const responsibilities = await tx.clientResponsibility.findMany({
    where: { staffId: { in: absentIds }, role: { in: ['HAUPTBEARBEITER', 'BERUFSTRAEGER'] } },
    select: { staffId: true, clientId: true },
  });
  // clientId → Menge betreuender abwesender Staff
  const clientToStaff = new Map<string, Set<string>>();
  for (const r of responsibilities) {
    if (!clientToStaff.has(r.clientId)) clientToStaff.set(r.clientId, new Set());
    clientToStaff.get(r.clientId)!.add(r.staffId);
  }
  const clientIds = [...clientToStaff.keys()];
  if (clientIds.length === 0) return [...absent.values()];

  // Offene Anforderungen dieser Mandanten — nur soweit der Aufrufer den Mandanten
  // sehen darf (vertraulich-Flag / RESTRICTED). RLS trennt nur nach Tenant; ohne
  // den Filter stünden Titel, Fälligkeit und Mandantenname gesperrter Mandanten
  // in der Vertretungssicht.
  const clientAccess = await accessibleClientsWhereFor(tx, session);
  const requests = await tx.request.findMany({
    where: {
      clientId: { in: clientIds },
      status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] },
      ...clientAccessFilter(clientAccess),
    },
    select: {
      id: true,
      title: true,
      clientId: true,
      dueAt: true,
      client: { select: { name: true } },
    },
    // Ohne Grenze: Die Anzeige nennt die Zahl der offenen Anforderungen je Person.
    orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
  });

  for (const req of requests) {
    const coveringStaff = clientToStaff.get(req.clientId);
    if (!coveringStaff) continue;
    const entry: CoverageRequest = {
      id: req.id,
      title: req.title,
      clientId: req.clientId,
      clientName: req.client.name,
      dueAt: req.dueAt,
    };
    for (const sid of coveringStaff) {
      absent.get(sid)?.requests.push(entry);
    }
  }

  // Abwesende mit offenen Vorgängen zuerst.
  return [...absent.values()].sort((a, b) => b.requests.length - a.requests.length);
}
