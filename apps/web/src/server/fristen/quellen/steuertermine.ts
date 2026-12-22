// Fachkatalog: TAX-CONTROL-STATUS-001 — Quelle Steuertermine.

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { SCHEDULE_LABELS } from '@taxtronik/tax';
import { taxDeadlineErledigt } from '../eintrag';
import { type KontrollbuchQuelle, seitenAbfrage, verantwortung, zaehlwerte } from './typen';

const SELECT = {
  id: true,
  clientId: true,
  kind: true,
  period: true,
  dueDate: true,
  status: true,
  completedAt: true,
  completedByStaff: true,
  client: { select: { name: true } },
} satisfies Prisma.TaxDeadlineSelect;

type Row = Prisma.TaxDeadlineGetPayload<{ select: typeof SELECT }>;

function kontrollhinweis(d: Row, erledigt: boolean): string | null {
  if (d.status === 'SKIPPED') {
    return 'Übersprungen ohne strukturierten Grund und fachliche Freigabe.';
  }
  return d.status === 'DONE' && !erledigt ? 'Erledigungszeit oder handelnde Person fehlt.' : null;
}

/**
 * Gibt es Termine mit Abschlusszeit und Person, deren Status nicht „erledigt“
 * ist? Die Anwendung schreibt das nie (Altbestand, Import). Fehlen sie, genügt
 * für den offenen Zweig der fehlende Nachweis, und die Abfragen lesen den
 * Teilindex der offenen Zeilen statt der erledigten Vorjahre. Reines SQL, weil
 * Prisma Enumwerte so übergibt, dass kein Teilindex darauf greift.
 */
async function abschlussOhneStatus(tx: TxClient, horizont: Date): Promise<boolean> {
  const [zeile] = await tx.$queryRaw<Array<{ vorhanden: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM public."tax_deadline"
       WHERE "status" <> 'DONE' AND "completed_at" IS NOT NULL
         AND "completed_by_staff" IS NOT NULL AND "due_date" <= ${horizont}
    ) AS "vorhanden"`;
  return zeile?.vorhanden ?? true;
}

export const steuertermine: KontrollbuchQuelle<Row, Prisma.TaxDeadlineWhereInput, boolean> = {
  rang: 0,
  aktiv: (quellen) => quellen.taxNotices,
  vorab: (tx, k) => abschlussOhneStatus(tx, k.horizont),
  where(k, mitAbschlussOhneStatus) {
    const offen: Prisma.TaxDeadlineWhereInput = {
      dueDate: { lte: k.horizont },
      OR: [
        { completedAt: null },
        { completedByStaff: null },
        ...(mitAbschlussOhneStatus ? [{ status: { not: 'DONE' as const } }] : []),
      ],
    };
    const erledigt: Prisma.TaxDeadlineWhereInput = {
      status: 'DONE',
      completedAt: { not: null },
      completedByStaff: { not: null },
      dueDate: { gte: k.rueckschau, lte: k.horizont },
    };
    const fenster = k.nurOffene ? offen : { OR: [offen, erledigt] };
    return {
      fenster: { ...fenster, ...k.visibleClient },
      offen: { ...offen, ...k.visibleClient },
      offenVorbehalt: null,
      erledigt: k.nurOffene ? null : { ...erledigt, ...k.visibleClient },
      erledigtVorbehalt: null,
    };
  },
  query: (tx, where, seite) =>
    tx.taxDeadline.findMany({
      where,
      ...seitenAbfrage<Prisma.TaxDeadlineOrderByWithRelationInput>(
        seite,
        (richtung) => ({ dueDate: richtung }),
        { id: 'asc' },
      ),
      select: SELECT,
    }),
  count: (tx, where) => tx.taxDeadline.count({ where }),
  async zaehleOffene(tx, where, heute) {
    const gruppen = await tx.taxDeadline.groupBy({
      by: ['dueDate'],
      where,
      _count: { _all: true },
    });
    return zaehlwerte(
      gruppen.map((g) => ({ faellig: g.dueDate, anzahl: g._count._all })),
      heute,
    );
  },
  bezug: (d) => ({ clientId: d.clientId, staffIds: [d.completedByStaff] }),
  toEintrag(d, personen) {
    const verantwortlich = verantwortung(personen, d.clientId);
    const erledigt = taxDeadlineErledigt(d.status, d.completedAt, d.completedByStaff);
    return {
      quelle: 'STEUERTERMIN',
      kontrollart: 'OPERATIONAL_DUE_DATE',
      id: d.id,
      titel: `${SCHEDULE_LABELS[d.kind] ?? d.kind} ${d.period}`,
      clientId: d.clientId,
      clientName: d.client.name,
      faelligAm: d.dueDate,
      erledigt,
      kontrollzustand: erledigt ? 'CLOSED_FULFILLED' : 'OPEN',
      kontrollhinweis: kontrollhinweis(d, erledigt),
      erledigtAm: d.completedAt,
      erledigtVon: personen.name(d.completedByStaff),
      verantwortlich: verantwortlich.name,
      verantwortlichId: verantwortlich.id,
      href: `/staff/tax-deadlines/group?kind=${d.kind}&period=${encodeURIComponent(d.period)}&scope=all`,
    };
  },
};
