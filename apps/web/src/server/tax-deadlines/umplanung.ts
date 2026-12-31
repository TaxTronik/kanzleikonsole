// =============================================================================
// Umplanung offener Steuertermine beim Speichern des Terminplans.
//
// Fachkatalog: TAX-DEADLINE-AUTOREQUEST-001, TAX-CONTROL-STATUS-001,
//              TAX-DEADLINE-ANNUAL-001
//
// Dauerfristverlängerung und „Beraten“ verschieben die Fälligkeit. Offene
// Termine werden dabei umdatiert, nie gelöscht: Die Materialisierung legt
// Termine mit vergangener Fälligkeit nicht an (Schutz bei unterjähriger
// Übernahme), ein gelöschter Termin mit bereits verstrichener neuer Frist käme
// also nicht zurück. Er bleibt stehen und wird überfällig.
//
// Unverändert bleiben erledigte und übersprungene Termine sowie versäumte
// Fristen. Einzige Ausnahme: Termine, die erst eine frühere Umplanung überfällig
// gemacht hat (Nachweis im Audit-Eintrag `tax_schedule.update`), folgen einer
// Rücknahme der Umstellung.
// =============================================================================

import { z } from 'zod';
import type { Prisma, TaxDeadlineStatus, TaxScheduleKind } from '@prisma/client';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import {
  autoRequestText,
  berlinTodayUtcMidnight,
  dueDateForPeriod,
  endOfDueDay,
  generateDeadlines,
  leseKanzleiRegion,
  type KanzleiRegion,
} from '@taxtronik/tax';

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Offen und noch nicht versäumt; OVERDUE ist ein eigenes, geschütztes Signal. */
const PLANBARE_STATUS: TaxDeadlineStatus[] = ['PLANNED', 'REMINDED', 'IN_PROGRESS'];
/** Längster Abstand zwischen Ablauf der Periode und (beratener) Fälligkeit, großzügig. */
const NACHTRAG_HORIZONT_TAGE = 800;

export interface Fristregel {
  hasDauerfrist: boolean;
  advised: boolean;
}

/** Eine Zeile im Audit-Eintrag; `from` fehlt nie, auch nicht bei nachgetragenen Terminen. */
const umplanungsEintrag = z.object({
  period: z.string(),
  from: z.string(),
  to: z.string(),
  overdue: z.boolean(),
});
const auditNachweis = z.object({ rescheduled: z.array(umplanungsEintrag) });
export type UmplanungsEintrag = z.infer<typeof umplanungsEintrag>;

export interface UmplanungsErgebnis {
  /** Bestehende Termine mit neuer Fälligkeit. */
  umdatiert: number;
  /** Termine, die es ohne die Umstellung erst später gegeben hätte. */
  nachgetragen: number;
  /** Davon mit bereits verstrichener neuer Frist. */
  ueberfaellig: number;
  eintraege: UmplanungsEintrag[];
}

export const KEINE_UMPLANUNG: UmplanungsErgebnis = {
  umdatiert: 0,
  nachgetragen: 0,
  ueberfaellig: 0,
  eintraege: [],
};

const alsTag = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Sperrt die offenen Termine des Mandanten und ihre Anforderungen vor dem ersten
 * Audit-Eintrag. Der Worker sperrt einen Termin und schreibt danach ins Audit;
 * dieselbe Reihenfolge hier vermeidet eine gegenseitige Blockade.
 */
export async function sperreOffeneTermineTx(tx: Tx, clientId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM tax_deadline
     WHERE client_id = ${clientId}::uuid AND status NOT IN ('DONE', 'SKIPPED')
     ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`
    SELECT r.id FROM request r
      JOIN tax_deadline d ON d.request_id = r.id
     WHERE d.client_id = ${clientId}::uuid AND d.status NOT IN ('DONE', 'SKIPPED')
     ORDER BY r.id FOR UPDATE OF r`;
}

interface UmplanungsAuftrag {
  tenantId: string;
  clientId: string;
  config: { id: string; kind: TaxScheduleKind; active: boolean; createdAt: Date } & Fristregel;
  neu: Fristregel;
  now: Date;
}

const offenerTermin = {
  id: true,
  period: true,
  dueDate: true,
  status: true,
  requestId: true,
  request: { select: { status: true, title: true, description: true } },
} satisfies Prisma.TaxDeadlineSelect;
type OffenerTermin = Prisma.TaxDeadlineGetPayload<{ select: typeof offenerTermin }>;

/** Datiert die offenen Termine einer Art auf die neue Fristregel um. */
export async function planeOffeneTermineUmTx(
  tx: Tx,
  auftrag: UmplanungsAuftrag,
): Promise<UmplanungsErgebnis> {
  const { tenantId, clientId, config, neu, now } = auftrag;
  const heute = berlinTodayUtcMidnight(now);
  const kanzlei = await leseKanzleiRegion(tx, tenantId);
  const neueFrist = (period: string) => frist(config.kind, period, neu, kanzlei);

  const termine = await tx.taxDeadline.findMany({
    where: {
      tenantId,
      clientId,
      kind: config.kind,
      OR: [{ status: { in: PLANBARE_STATUS }, dueDate: { gte: heute } }, { status: 'OVERDUE' }],
    },
    orderBy: { dueDate: 'asc' },
    select: offenerTermin,
  });
  const ruecknehmbar = await durchUmplanungUeberfaellig(
    tx,
    tenantId,
    config.id,
    termine.filter((t) => t.status === 'OVERDUE'),
  );

  const eintraege: UmplanungsEintrag[] = [];
  for (const termin of termine) {
    const faellig = neueFrist(termin.period);
    // Unbekannte Periode oder gleiche Frist: nichts zu tun.
    if (!faellig || faellig.getTime() === termin.dueDate.getTime()) continue;
    if (termin.status === 'OVERDUE' && !ruecknehmbar.has(termin.id)) continue;
    await datiereUmTx(tx, tenantId, config.kind, termin, faellig, heute);
    eintraege.push(eintrag(termin.period, termin.dueDate, faellig, heute));
  }

  const nachtraege = config.active ? await trageNachTx(tx, auftrag, kanzlei, heute) : [];
  const alle = [...eintraege, ...nachtraege];
  return {
    umdatiert: eintraege.length,
    nachgetragen: nachtraege.length,
    ueberfaellig: alle.filter((e) => e.overdue).length,
    eintraege: alle,
  };
}

function frist(
  kind: TaxScheduleKind,
  period: string,
  regel: Fristregel,
  kanzlei: KanzleiRegion,
): Date | null {
  return dueDateForPeriod(
    kind,
    period,
    regel.hasDauerfrist,
    kanzlei.region,
    regel.advised,
    kanzlei.assumptionHoliday,
  );
}

function eintrag(period: string, bisher: Date, neu: Date, heute: Date): UmplanungsEintrag {
  return {
    period,
    from: alsTag(bisher),
    to: alsTag(neu),
    overdue: neu.getTime() < heute.getTime(),
  };
}

async function datiereUmTx(
  tx: Tx,
  tenantId: string,
  kind: TaxScheduleKind,
  termin: OffenerTermin,
  faellig: Date,
  heute: Date,
): Promise<void> {
  await tx.taxDeadline.update({
    where: { id: termin.id },
    data: {
      dueDate: faellig,
      status: statusNachUmplanung(termin, faellig, heute),
      // Eine Vorwarnung nennt das alte Versanddatum; sie beginnt neu. Ein
      // manueller Stopp bleibt: Die Unterlagen liegen weiterhin vor.
      ...(termin.requestId === null ? { staffNotifiedAt: null } : {}),
    },
  });
  if (termin.requestId === null) {
    await resolveNotificationsTx(tx, {
      tenantId,
      resources: [{ resourceType: 'tax_deadline', resourceId: termin.id }],
    });
    return;
  }
  // Dieselbe Anforderung läuft weiter; Mandant und Kanzlei sehen eine Frist.
  if (!termin.request || !['OPEN', 'IN_PROGRESS', 'RESPONDED'].includes(termin.request.status)) {
    return;
  }
  const bisher = autoRequestText(kind, termin.period, termin.dueDate);
  const neu = autoRequestText(kind, termin.period, faellig);
  await tx.request.update({
    where: { id: termin.requestId },
    data: {
      dueAt: faellig,
      ...(termin.request.title === bisher.title ? { title: neu.title } : {}),
      ...(termin.request.description === bisher.description
        ? { description: neu.description }
        : {}),
    },
  });
}

function statusNachUmplanung(termin: OffenerTermin, faellig: Date, heute: Date): TaxDeadlineStatus {
  if (faellig.getTime() < heute.getTime()) return 'OVERDUE';
  if (termin.status !== 'OVERDUE') return termin.status;
  return termin.requestId === null ? 'PLANNED' : 'REMINDED';
}

/** Termine, deren aktuelle Fälligkeit und Überfälligkeit aus einer Umplanung stammen. */
async function durchUmplanungUeberfaellig(
  tx: Tx,
  tenantId: string,
  configId: string,
  ueberfaellige: OffenerTermin[],
): Promise<Set<string>> {
  const gefunden = new Set<string>();
  if (ueberfaellige.length === 0) return gefunden;
  const audits = await tx.auditLog.findMany({
    where: {
      tenantId,
      // Ein Kontakt wählt Aktion und Inhalt seiner Einträge frei.
      actorType: 'STAFF',
      action: 'tax_schedule.update',
      resourceType: 'tax_schedule_config',
      resourceId: configId,
    },
    orderBy: { id: 'desc' },
    select: { after: true },
  });
  // Je Periode zählt nur die jüngste Umplanung.
  const juengste = new Map<string, UmplanungsEintrag>();
  for (const { after } of audits) {
    const nachweis = auditNachweis.safeParse(after);
    if (!nachweis.success) continue;
    for (const e of nachweis.data.rescheduled) {
      if (!juengste.has(e.period)) juengste.set(e.period, e);
    }
  }
  for (const termin of ueberfaellige) {
    const e = juengste.get(termin.period);
    if (e?.overdue && e.to === alsTag(termin.dueDate)) gefunden.add(termin.id);
  }
  return gefunden;
}

/**
 * Perioden, deren bisherige Frist noch bevorstand und deren neue Frist schon
 * vorbei ist, waren unter Umständen noch nicht angelegt (90-Tage-Vorschau). Sie
 * entstehen als überfällige Termine, sofern die Art bei Ablauf der neuen Frist
 * bereits geführt wurde: genau die Termine, die es mit der richtigen Einstellung
 * von Anfang an gegeben hätte. Ältere Perioden gehören dem Vorgänger.
 */
async function trageNachTx(
  tx: Tx,
  { tenantId, clientId, config, neu }: UmplanungsAuftrag,
  kanzlei: KanzleiRegion,
  heute: Date,
): Promise<UmplanungsEintrag[]> {
  const mandant = await tx.client.findFirst({
    where: { id: clientId, tenantId, allowActive: true, mandateEndedAt: null, anonymizedAt: null },
    select: { id: true },
  });
  if (!mandant) return [];
  const bevorstehend = generateDeadlines(
    config.kind,
    heute,
    new Date(heute.getTime() + NACHTRAG_HORIZONT_TAGE * DAY_MS),
    config.hasDauerfrist,
    kanzlei.region,
    config.advised,
    kanzlei.assumptionHoliday,
  );
  const eintraege: UmplanungsEintrag[] = [];
  for (const { period, dueDate: bisher } of bevorstehend) {
    const faellig = frist(config.kind, period, neu, kanzlei);
    if (!faellig || faellig.getTime() >= heute.getTime()) continue;
    if (endOfDueDay(faellig).getTime() < config.createdAt.getTime()) continue;
    const { count } = await tx.taxDeadline.createMany({
      data: [
        {
          tenantId,
          clientId,
          configId: config.id,
          kind: config.kind,
          period,
          dueDate: faellig,
          status: 'OVERDUE',
        },
      ],
      skipDuplicates: true,
    });
    if (count === 1) eintraege.push(eintrag(period, bisher, faellig, heute));
  }
  return eintraege;
}

export interface Bereinigung {
  entfernt: number;
  /** Von Hand gestoppte Termine: Die Unterlagen liegen vor, die Bearbeitung läuft. */
  behalten: number;
}

/**
 * Deaktivieren einer Terminart: Offene Termine ab heute verschwinden samt
 * Mandantenanforderung und Hinweisen. Stehen bleiben erledigte, versäumte und
 * laufende Termine sowie solche mit manuellem Stopp der Auto-Anforderung.
 */
export async function entferneOffeneTermineTx(
  tx: Tx,
  { tenantId, clientId, kind, now }: UmplanungsLoeschung,
): Promise<Bereinigung> {
  const offene = await tx.taxDeadline.findMany({
    where: {
      tenantId,
      clientId,
      kind,
      status: { in: ['PLANNED', 'REMINDED'] },
      dueDate: { gte: berlinTodayUtcMidnight(now) },
    },
    select: { id: true, requestId: true, autoRequestSuppressedAt: true },
  });
  const zuEntfernen = offene.filter((d) => d.autoRequestSuppressedAt === null);
  const behalten = offene.length - zuEntfernen.length;
  if (zuEntfernen.length === 0) return { entfernt: 0, behalten };
  const requestIds = zuEntfernen.flatMap((d) => (d.requestId === null ? [] : [d.requestId]));
  if (requestIds.length > 0) {
    await tx.request.updateMany({
      where: { id: { in: requestIds }, status: { in: ['OPEN', 'IN_PROGRESS', 'RESPONDED'] } },
      data: { status: 'CANCELLED' },
    });
  }
  await resolveNotificationsTx(tx, {
    tenantId,
    resources: [
      ...zuEntfernen.map((d) => ({ resourceType: 'tax_deadline', resourceId: d.id })),
      ...requestIds.map((id) => ({ resourceType: 'request', resourceId: id })),
    ],
  });
  await tx.taxDeadline.deleteMany({ where: { id: { in: zuEntfernen.map((d) => d.id) } } });
  return { entfernt: zuEntfernen.length, behalten };
}

interface UmplanungsLoeschung {
  tenantId: string;
  clientId: string;
  kind: TaxScheduleKind;
  now: Date;
}
