// =============================================================================
// DSGVO Art. 17 / Art. 5 Abs. 1 lit. e — Mandanten-Anonymisierung nach
// Mandatsende und Ablauf ALLER Aufbewahrungsfristen.
//
// Personenbezogene Stammdaten natürlicher Personen (client.kind = NATPERS)
// dürfen nicht unbegrenzt aufbewahrt werden. Solange gesetzliche Fristen
// laufen, hat die Aufbewahrungspflicht Vorrang (Art. 17 Abs. 3 lit. b):
//   - Handakten/§ 66 StBerG: 10 Jahre ab Schluss des Mandatsende-Jahres
//   - GwG § 8 Abs. 4: 5 Jahre ab Schluss des Kalenderjahres des Mandatsendes
// Die LÄNGSTE Frist gewinnt → 10 Jahre ab Jahresende des Mandatsendes. Danach
// folgt die manuelle Prüfung weiterer Aufbewahrungs- und Beweisgründe.
//
// Diese Datei liefert die reine Fristlogik + die Such-Query für die
// Review-Queue (/staff/admin/dsgvo-retention); die eigentliche Anonymisierung
// bestätigt der Berufsträger — kein stilles Auto-Anonymisieren von Mandanten.
// Fristmechanik analog server/gwg/retention.ts (Jahresende-Rundung).
// =============================================================================

import {
  dueRetentionAnchorCutoff,
  retentionAfterBerlinYear,
} from '@taxtronik/config/retention-calendar';
import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { countsBy, idsOf } from '@/server/db/counts-by';
import { GWG_RETENTION_YEARS } from '@/server/gwg/retention';
import {
  CLIENT_RESIDUE_WHERE,
  POA_PERSONAL_DATA_PRESENT_WHERE,
} from '@/server/dsgvo/anonymize-client-data';

/** Handakten nach § 66 Abs. 1 StBerG: zehn Jahre ab Mandatsende-Jahresende. */
export const HAND_FILE_RETENTION_YEARS = 10;

/**
 * Wartefrist bis zur Mandanten-Anonymisierung: die längste der gesetzlichen
 * Aufbewahrungsfristen (§ 66 StBerG 10 J. > GwG-Regelfrist 5 J.).
 */
export const CLIENT_ANONYMIZATION_YEARS = Math.max(HAND_FILE_RETENTION_YEARS, GWG_RETENTION_YEARS);

/**
 * Stichtag, ab dem die Stammdaten eines beendeten Mandats anonymisierbar sind.
 * Frist beginnt am Jahresende des Mandatsende-Jahres + 10 Jahre → fällig ab dem
 * 1. Januar des Jahres danach (analog gwgDeletionDeadline).
 * mandateEnd 2026-03-15 → Frist 2026-12-31 … 2036-12-31 → fällig ab 2037-01-01.
 */
export function clientAnonymizationDeadline(mandateEndedAt: Date): Date {
  return retentionAfterBerlinYear(mandateEndedAt, CLIENT_ANONYMIZATION_YEARS);
}

/** True, wenn die Stammdaten des Mandats (zum Zeitpunkt `now`) anonymisierungsreif sind. */
export function isClientAnonymizationDue(
  mandateEndedAt: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!mandateEndedAt) return false;
  return now.getTime() >= clientAnonymizationDeadline(mandateEndedAt).getTime();
}

export interface ClientAnonymizationItem {
  clientId: string;
  clientName: string;
  mandateEndedAt: Date;
  anonymizationDeadline: Date;
  /** Verknüpfte Kontakte — werden mit-anonymisiert. */
  contacts: number;
  /** Noch nicht vernichtete GwG-Belege + -Aufzeichnungen des Mandanten — die
   *  Anonymisierung ist erst zulässig, wenn die GwG-Queue abgearbeitet ist. */
  openGwgItems: number;
}

export interface AnonymizedClientResidueItem {
  clientId: string;
  mandateEndedAt: Date;
  anonymizedAt: Date;
}

export interface PoaSignerAnonymizationItem {
  clientId: string;
  clientName: string;
  clientKind: 'JURPERS' | 'PERSGES';
  mandateEndedAt: Date;
  anonymizationDeadline: Date;
  poas: number;
}

/**
 * Liefert die natürlichen Personen (NATPERS), deren Anonymisierungsfrist
 * abgelaufen ist und die noch nicht anonymisiert wurden (Review-Queue).
 * SQL-Vorfilter über das Jahr, exakte Prüfung via isClientAnonymizationDue.
 * `tx` wird übergeben → kein Modul-Level-DB-Import (testbar).
 */
/**
 * Datenbankfilter der Anonymisierungs-Queue. Mandatsende vor dem 1.1. des
 * Jahres (now − 10) ist genau isClientAnonymizationDue: Fälligkeit ab dem
 * 1.1. des elften Folgejahres des Mandatsende-Jahres.
 */
export function dueClientAnonymizationsWhere(now: Date = new Date()): Prisma.ClientWhereInput {
  const cutoff = dueRetentionAnchorCutoff(now, CLIENT_ANONYMIZATION_YEARS);
  return { kind: 'NATPERS', anonymizedAt: null, mandateEndedAt: { lt: cutoff } };
}

/** P-21: Anzahl für die Admin-Kachel per COUNT statt Laden aller Mandanten. */
export async function countDueClientAnonymizations(
  tx: TxClient,
  now: Date = new Date(),
): Promise<number> {
  return tx.client.count({ where: dueClientAnonymizationsWhere(now) });
}

export async function findDueClientAnonymizations(
  tx: TxClient,
  now: Date = new Date(),
): Promise<ClientAnonymizationItem[]> {
  // Exakter Filter (dueClientAnonymizationsWhere); isClientAnonymizationDue
  // unten bleibt als Absicherung derselben Jahresende-Rundung.
  const clients = await tx.client.findMany({
    where: dueClientAnonymizationsWhere(now),
    select: {
      id: true,
      name: true,
      mandateEndedAt: true,
    },
    orderBy: { mandateEndedAt: 'asc' },
  });
  const clientId = { in: idsOf(clients) };
  const [contacts, documents, gwgChecks] = await Promise.all([
    tx.clientContact.groupBy({
      by: ['clientId'],
      where: { clientId },
      _count: { _all: true },
    }),
    tx.document.groupBy({
      by: ['clientId'],
      where: { clientId, classification: 'GWG_EVIDENCE', deletedAt: null },
      _count: { _all: true },
    }),
    tx.gwgCheck.groupBy({
      by: ['clientId'],
      where: { clientId, destroyedAt: null },
      _count: { _all: true },
    }),
  ]);
  const contactCount = countsBy(contacts, 'clientId');
  const evidenceCount = countsBy(documents, 'clientId');
  const checkCount = countsBy(gwgChecks, 'clientId');

  const out: ClientAnonymizationItem[] = [];
  for (const c of clients) {
    if (!c.mandateEndedAt || !isClientAnonymizationDue(c.mandateEndedAt, now)) continue;
    out.push({
      clientId: c.id,
      clientName: c.name,
      mandateEndedAt: c.mandateEndedAt,
      anonymizationDeadline: clientAnonymizationDeadline(c.mandateEndedAt),
      contacts: contactCount(c.id),
      openGwgItems: evidenceCount(c.id) + checkCount(c.id),
    });
  }
  return out;
}

/**
 * Bestand: bereits anonymisierte Mandate, in deren Nebentabellen noch Angaben
 * stehen, weil die Feldliste beim damaligen Lauf kleiner war oder weil danach noch
 * etwas eintraf, etwa ein verspätetes Rechercheergebnis.
 */
function anonymizedClientsWithResiduesWhere(now: Date): Prisma.ClientWhereInput {
  const cutoff = dueRetentionAnchorCutoff(now, CLIENT_ANONYMIZATION_YEARS);
  return {
    kind: 'NATPERS',
    anonymizedAt: { not: null },
    mandateEndedAt: { lt: cutoff },
    AND: [CLIENT_RESIDUE_WHERE],
  };
}

export async function countAnonymizedClientsWithResidues(
  tx: TxClient,
  now: Date = new Date(),
): Promise<number> {
  return tx.client.count({ where: anonymizedClientsWithResiduesWhere(now) });
}

export async function findAnonymizedClientsWithResidues(
  tx: TxClient,
  now: Date = new Date(),
): Promise<AnonymizedClientResidueItem[]> {
  const clients = await tx.client.findMany({
    where: anonymizedClientsWithResiduesWhere(now),
    select: { id: true, mandateEndedAt: true, anonymizedAt: true },
    orderBy: { anonymizedAt: 'asc' },
  });
  return clients.flatMap(({ id, mandateEndedAt, anonymizedAt }) =>
    mandateEndedAt && anonymizedAt ? [{ clientId: id, mandateEndedAt, anonymizedAt }] : [],
  );
}

/**
 * Eigener Retentionpfad für natürliche Unterzeichner von juristischen Personen
 * und Personengesellschaften. Die Gesellschaft bleibt als Mandant erhalten;
 * nur die personenbezogenen PoA-Snapshots/-Metadaten werden nach derselben
 * längsten Zehnjahresfrist zur manuellen Redaktion angeboten.
 */
export async function findDuePoaSignerAnonymizations(
  tx: TxClient,
  now: Date = new Date(),
): Promise<PoaSignerAnonymizationItem[]> {
  const cutoff = dueRetentionAnchorCutoff(now, CLIENT_ANONYMIZATION_YEARS);
  const clients = await tx.client.findMany({
    where: {
      kind: { in: ['JURPERS', 'PERSGES'] },
      mandateEndedAt: { lt: cutoff },
      poas: { some: POA_PERSONAL_DATA_PRESENT_WHERE },
    },
    select: {
      id: true,
      name: true,
      kind: true,
      mandateEndedAt: true,
    },
    orderBy: { mandateEndedAt: 'asc' },
  });
  const poas = await tx.powerOfAttorney.groupBy({
    by: ['clientId'],
    where: { AND: [{ clientId: { in: idsOf(clients) } }, POA_PERSONAL_DATA_PRESENT_WHERE] },
    _count: { _all: true },
  });
  const poaCount = countsBy(poas, 'clientId');

  const out: PoaSignerAnonymizationItem[] = [];
  for (const c of clients) {
    if (
      !c.mandateEndedAt ||
      !isClientAnonymizationDue(c.mandateEndedAt, now) ||
      (c.kind !== 'JURPERS' && c.kind !== 'PERSGES')
    ) {
      continue;
    }
    out.push({
      clientId: c.id,
      clientName: c.name,
      clientKind: c.kind,
      mandateEndedAt: c.mandateEndedAt,
      anonymizationDeadline: clientAnonymizationDeadline(c.mandateEndedAt),
      poas: poaCount(c.id),
    });
  }
  return out;
}
