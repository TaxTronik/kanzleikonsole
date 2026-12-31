// Fachkatalog: TAX-CONTROL-STATUS-001, TAX-NOTICE-APPEAL-001 — Bescheide ohne
// jedes Fristdatum.
//
// Ist der Ausgangstag nur behauptet oder die Bekanntgabe sonst ungeklärt,
// entsteht weder eine Einspruchsfrist noch ein interner Risikotermin (den gibt
// es nur auf der Grundlage „nur Bescheiddatum“). Der Bescheid steht dann als
// offener Eintrag ohne Datum in der Kontrolle; ein Datum wird nicht geschätzt.
// Beendet ist der Fall wie eine Einspruchsfrist mit einer vollständig
// dokumentierten Bestandskraft-Disposition. Eine Einlegung allein genügt nicht:
// Ohne Fristende ist nicht prüfbar, ob sie rechtzeitig war.

import type { Prisma } from '@prisma/client';
import {
  bescheidTitel,
  type BescheidVorab,
  dispositionFehlt,
  ungeklaerteFristlageVorab,
} from './bescheid';
import { blockAbfrage, type KontrollbuchQuelle, verantwortung } from './typen';

const SELECT = {
  id: true,
  clientId: true,
  kind: true,
  period: true,
  client: { select: { name: true } },
} satisfies Prisma.TaxNoticeSelect;

type Row = Prisma.TaxNoticeGetPayload<{ select: typeof SELECT }>;

export const UNGEKLAERTE_FRISTLAGE_HINWEIS =
  'Fristlage ungeklärt, bitte prüfen. Es ist weder eine Einspruchsfrist noch ein interner Prüftermin gespeichert.';

export const ungeklaerteFristlage: KontrollbuchQuelle<
  Row,
  Prisma.TaxNoticeWhereInput,
  BescheidVorab
> = {
  rang: 6,
  ohneDatum: true,
  aktiv: (quellen) => quellen.taxNotices,
  vorab: (tx) => ungeklaerteFristlageVorab(tx),
  where(k, vorab) {
    // Ohne Datum gibt es kein Zeitfenster: immer sichtbar, solange offen.
    const offen = k.sichtbar<Prisma.TaxNoticeWhereInput>({
      appealDeadline: null,
      internalRiskDeadline: null,
      ...dispositionFehlt(vorab.ohneBegruendung),
    });
    return { fenster: offen, offen, offenVorbehalt: null, erledigt: null, erledigtVorbehalt: null };
  },
  query: (tx, where, seite) =>
    tx.taxNotice.findMany({
      where,
      ...(seite
        ? blockAbfrage<Prisma.TaxNoticeOrderByWithRelationInput>(seite.take, seite.nach ?? null, {
            id: 'asc',
          })
        : {}),
      select: SELECT,
    }),
  count: (tx, where) => tx.taxNotice.count({ where }),
  // Ein Eintrag ohne Datum ist nie überfällig, gehört aber zu jedem Abschluss.
  async zaehleOffene(tx, where) {
    const gesamt = await tx.taxNotice.count({ where });
    return { gesamt, vorStichtag: 0, bisStichtag: gesamt };
  },
  bezug: (n) => ({ clientId: n.clientId, staffIds: [] }),
  toEintrag(n, personen) {
    const verantwortlich = verantwortung(personen, n.clientId);
    return {
      quelle: 'EINSPRUCHSFRIST',
      kontrollart: 'UNRESOLVED_DEADLINE',
      artLabel: 'Fristlage ungeklärt',
      id: n.id,
      titel: bescheidTitel(n.kind, n.period),
      clientId: n.clientId,
      clientName: n.client.name,
      faelligAm: null,
      erledigt: false,
      kontrollzustand: 'OPEN',
      kontrollhinweis: UNGEKLAERTE_FRISTLAGE_HINWEIS,
      erledigtAm: null,
      erledigtVon: null,
      verantwortlich: verantwortlich.name,
      verantwortlichId: verantwortlich.id,
      href: `/staff/clients/${n.clientId}/notices`,
    };
  },
};
