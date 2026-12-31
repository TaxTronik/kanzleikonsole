// =============================================================================
// Urlaub und Abwesenheiten (ABSENCE-CALENDAR-001): Anträge, Entscheidungen und
// Meldungen. Beide haben keinen Mandanten. Abwesenheiten bearbeitet nur die
// meldende Person; an Urlaubsanträge kommen auch Entscheidungsträger.
// =============================================================================

import type { Prisma } from '@prisma/client';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { berlinTodayUtcMidnight, fmtIsoDate } from '@/lib/fmt';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import {
  OHNE_MANDANT,
  type Aenderung,
  type Datensatzart,
  type Vorgang,
} from '@/server/actions/datensatz-aktion';
import type { StaffCtx } from '@/server/actions/staff-action';
import { isStaffAdmin } from '@/server/auth/rbac';
import { emitN8nEvent } from '@/server/n8n/emit';
import { notify, notifyMany } from '@/server/notifications/service';

const ANTRAG = { id: true, staffId: true, status: true } satisfies Prisma.VacationRequestSelect;
const MELDUNG = { kind: true, startDate: true, endDate: true } satisfies Prisma.AbsenceSelect;

type Antrag = Prisma.VacationRequestGetPayload<{ select: typeof ANTRAG }>;
type Meldung = Prisma.AbsenceGetPayload<{ select: typeof MELDUNG }>;

const GEMEINSAM = {
  modul: null,
  mandant: () => OHNE_MANDANT,
  seiten: ['/staff/absences'],
} satisfies Pick<Datensatzart<unknown>, 'modul' | 'mandant' | 'seiten'>;

export const URLAUBSANTRAG: Datensatzart<Antrag> = {
  ...GEMEINSAM,
  unbekannt: 'Urlaubsantrag nicht gefunden.',
  laden: (tx, { tenantId }, id) =>
    tx.vacationRequest.findFirst({ where: { id, tenantId }, select: ANTRAG }),
};

export const EIGENE_ABWESENHEIT: Datensatzart<Meldung> = {
  ...GEMEINSAM,
  unbekannt: 'Abwesenheitsmeldung nicht gefunden.',
  laden: (tx, { tenantId, staffId }, id) =>
    tx.absence.findFirst({ where: { id, tenantId, staffId }, select: MELDUNG }),
};

// iter87: Entscheidungsträger = ADMIN/PARTNER (implizit) + Inhaber des
// Einzelrechts ABSENCE_DECIDE — ohne die meldende Person selbst. Gezielte
// Adressierung statt Broadcast: andere Mitarbeiter sehen die Meldung nicht.
async function absenceDeciderIds(tx: TxClient, { tenantId, staffId }: StaffCtx): Promise<string[]> {
  const deciders = await tx.staffUser.findMany({
    where: {
      // Expliziter tenantId-Filter zusätzlich zur RLS (Defense in Depth, wie
      // die übrigen Tenant-gebundenen Queries) — schützt bei RLS-Drift.
      tenantId,
      active: true,
      id: { not: staffId },
      OR: [
        { roles: { some: { role: { in: ['ADMIN', 'PARTNER'] } } } },
        { permissions: { some: { permission: 'ABSENCE_DECIDE' } } },
      ],
    },
    select: { id: true },
  });
  return deciders.map((d) => d.id);
}

// Montag bis Freitag je Kalendertag, Feiertage zählen mit. Beide Grenzen sind
// UTC-Mitternachten: In Ortszeit gezählt läge der Zähler nach der
// Herbstumstellung eine Stunde hinter dem Enddatum, der letzte Tag fehlte.
function countWorkdays(start: Date, end: Date): number {
  let n = 0;
  const cur = new Date(start);
  while (cur <= end) {
    const day = cur.getUTCDay();
    if (day !== 0 && day !== 6) n++;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return n;
}

/** ISO-Daten ordnen sich als Text wie im Kalender. */
function pruefeZeitraum(startDate: string, endDate: string | null): void {
  if (endDate && endDate < startDate) {
    throw new ActionError('Enddatum muss nach Startdatum liegen.');
  }
}

async function loeseHinweiseTx(
  tx: TxClient,
  { tenantId }: StaffCtx,
  resourceType: 'vacation_request' | 'absence',
  resourceId: string,
): Promise<void> {
  await resolveNotificationsTx(tx, { tenantId, resources: [{ resourceType, resourceId }] });
}

export async function beantrageUrlaubTx(
  tx: TxClient,
  g: StaffCtx,
  data: { startDate: string; endDate: string; reason?: string | undefined },
): Promise<Aenderung> {
  const { tenantId, staffId } = g;
  pruefeZeitraum(data.startDate, data.endDate);
  const startDate = new Date(data.startDate);
  const endDate = new Date(data.endDate);
  const workdays = countWorkdays(startDate, endDate);
  const { id: requestId } = await tx.vacationRequest.create({
    data: { tenantId, staffId, startDate, endDate, workdays, reason: data.reason || null },
  });
  await notifyMany(tx, await absenceDeciderIds(tx, g), {
    tenantId,
    kind: 'VACATION_REQUESTED',
    title: `Urlaubsantrag: ${g.session.user.fullName}`,
    body: `${fmtIsoDate(data.startDate)} – ${fmtIsoDate(data.endDate)} (${workdays} Werktag${workdays === 1 ? '' : 'e'})`,
    href: '/staff/absences',
    resourceType: 'vacation_request',
    resourceId: requestId,
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'vacation.request',
      resourceType: 'vacation_request',
      resourceId: requestId,
      after: { startDate: data.startDate, endDate: data.endDate, workdays },
    }),
    danach: async () => {
      await emitN8nEvent(
        'staff.vacation_requested',
        { tenantId, requestId, staffId, workdays },
        { tenantId },
      );
    },
  };
}

export async function entscheideUrlaubTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Antrag>,
  { approve, note }: { approve: boolean; note: string },
): Promise<Aenderung> {
  const status = approve ? 'APPROVED' : 'REJECTED';
  // 4-Augen-Prinzip (N7): ein ADMIN/PARTNER darf seinen eigenen
  // Urlaubsantrag nicht selbst entscheiden — auch in kleinen Kanzleien
  // muss die Genehmigung von einer anderen Person kommen.
  if (satz.staffId === g.staffId) {
    throw new ActionError('Den eigenen Urlaubsantrag muss eine andere Person entscheiden.');
  }
  // Eine Entscheidung ist genau einmal aus PENDING heraus zulässig. Die
  // separate Rücknahme bleibt davon unberührt und darf einen Antrag auch nach
  // einer Genehmigung auf Wunsch des Mitarbeiters stornieren.
  // Dieselbe Entscheidung erneut (Doppelklick, veraltete Seite) bleibt ein No-op.
  if (satz.status === status) return { protokoll: { ohne: 'Schon so entschieden.' } };
  if (satz.status !== 'PENDING') throw new ActionError('Der Urlaubsantrag ist nicht mehr offen.');
  const { count } = await tx.vacationRequest.updateMany({
    where: { id, status: 'PENDING' },
    data: { status, decidedBy: g.staffId, decidedAt: new Date(), decisionNote: note || null },
  });
  if (count === 0) return { protokoll: { ohne: 'Parallel entschieden.' } };
  await loeseHinweiseTx(tx, g, 'vacation_request', id);
  await notify(tx, {
    tenantId: g.tenantId,
    staffId: satz.staffId,
    kind: 'VACATION_DECISION',
    title: approve ? 'Urlaubsantrag genehmigt' : 'Urlaubsantrag abgelehnt',
    body: note || null,
    href: '/staff/absences',
    resourceType: 'vacation_request',
    resourceId: id,
  });
  return {
    protokoll: await audit(tx, g, {
      action: approve ? 'vacation.approve' : 'vacation.reject',
      resourceType: 'vacation_request',
      resourceId: id,
      before: { status: satz.status },
      after: { status },
    }),
  };
}

export async function zieheUrlaubZurueckTx(
  tx: TxClient,
  { g, id, satz: { staffId, status } }: Vorgang<Antrag>,
): Promise<Aenderung> {
  // Zurückziehen dürfen die Person selbst und ADMIN/PARTNER; anderen bleibt der Antrag verborgen.
  if (staffId !== g.staffId && !isStaffAdmin(g.session)) {
    throw new ActionError(URLAUBSANTRAG.unbekannt);
  }
  if (status === 'CANCELLED') return { protokoll: { ohne: 'War schon zurückgezogen.' } };
  const { count } = await tx.vacationRequest.updateMany({
    where: { id, status },
    data: { status: 'CANCELLED' },
  });
  if (count === 0) return { protokoll: { ohne: 'Parallel geändert.' } };
  await loeseHinweiseTx(tx, g, 'vacation_request', id);
  return {
    protokoll: await audit(tx, g, {
      action: 'vacation.cancel',
      resourceType: 'vacation_request',
      resourceId: id,
      before: { status },
      after: { status: 'CANCELLED' },
    }),
  };
}

// iter87: eine Meldung je Abwesenheit (SICKNESS = krank, OTHER = Fortbildung/
// Sonderurlaub/…). Der Grund (notes) ist vertraulich: er erscheint NICHT im
// Audit-Payload und in keiner Kalender-/Teamansicht; sichtbar nur für die
// meldende Person und Entscheidungsträger.
export async function meldeAbwesenheitTx(
  tx: TxClient,
  g: StaffCtx,
  data: {
    kind: 'SICKNESS' | 'OTHER';
    startDate: string;
    endDate?: string | undefined;
    notes?: string | undefined;
  },
): Promise<Aenderung> {
  const { tenantId, staffId } = g;
  const { kind, startDate } = data;
  const endDate = data.endDate || null;
  pruefeZeitraum(startDate, endDate);
  const { id } = await tx.absence.create({
    data: {
      tenantId,
      staffId,
      kind,
      startDate: new Date(startDate),
      endDate: endDate ? new Date(endDate) : null,
      notes: data.notes || null,
    },
  });
  await notifyMany(tx, await absenceDeciderIds(tx, g), {
    tenantId,
    kind: 'ABSENCE_REPORTED',
    title: `${kind === 'SICKNESS' ? 'Krankmeldung' : 'Abwesenheitsmeldung'}: ${g.session.user.fullName}`,
    body: `${fmtIsoDate(startDate)} – ${fmtIsoDate(endDate) ?? 'offen'}`,
    href: '/staff/absences',
    resourceType: 'absence',
    resourceId: id,
  });
  return {
    protokoll: await audit(tx, g, {
      action: 'absence.report',
      resourceType: 'absence',
      resourceId: id,
      after: { kind, startDate, endDate },
    }),
  };
}

/** Beendet eine offene Meldung heute; sonst liefe sie im Kalender für immer weiter. */
export async function beendeAbwesenheitTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Meldung>,
): Promise<Aenderung> {
  if (satz.endDate) return { protokoll: { ohne: 'War schon beendet.' } };
  // Enddatum nie vor dem Beginn: Eine Meldung für die Zukunft, die sofort beendet
  // wird, verschwände sonst aus dem Kalender. Die Spalte ist @db.Date und nimmt den
  // UTC-Tag: „heute" ist der Berliner Kalendertag, sonst stünde kurz nach
  // Mitternacht der Vortag.
  const today = berlinTodayUtcMidnight();
  const endDate = today < satz.startDate ? satz.startDate : today;
  await tx.absence.update({ where: { id }, data: { endDate } });
  await loeseHinweiseTx(tx, g, 'absence', id);
  return {
    protokoll: await audit(tx, g, {
      action: 'absence.end',
      resourceType: 'absence',
      resourceId: id,
      after: { kind: satz.kind },
    }),
  };
}

/** Korrektur einer Fehleingabe. */
export async function loescheAbwesenheitTx(
  tx: TxClient,
  { g, id, satz }: Vorgang<Meldung>,
): Promise<Aenderung> {
  await loeseHinweiseTx(tx, g, 'absence', id);
  await tx.absence.delete({ where: { id } });
  return {
    protokoll: await audit(tx, g, {
      action: 'absence.delete',
      resourceType: 'absence',
      resourceId: id,
      before: { kind: satz.kind },
    }),
  };
}
