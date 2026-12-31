'use server';

import { z } from 'zod';
import { redirect } from 'next/navigation';
import type { TxClient } from '@taxtronik/db';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import { enqueueTaxDeadlineMaterialize } from '@/server/jobs/tax-deadline-materialize-queue';
import { assertClientAccessTx } from '@/server/auth/rbac';
import type { StaffSession } from '@/server/auth/staff';
import { formList, parseFormData } from '@/server/actions/form-data';
import {
  staffAction,
  withStaffModule,
  ActionError,
  type ActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';

const withTaxNoticesStaff = withStaffModule('taxNotices');
const BLOCKING_AUTO_REQUEST_STATUSES = ['OPEN', 'IN_PROGRESS'] as const;

function hasBlockingAutoRequest(request: { status: string } | null): boolean {
  return request?.status === 'OPEN' || request?.status === 'IN_PROGRESS';
}

const INVALID_ID_MESSAGE = 'Ungültige Termin-ID.';
const NO_SELECTION: ActionResult = { ok: false, error: 'Bitte mindestens einen Termin auswählen.' };

/** Ein Termin (`id`) bzw. die Mehrfachauswahl (`ids`) aus dem Formular. */
function selectedId(formData: FormData) {
  return parseFormData(z.object({ id: z.string().uuid() }), formData, {
    absentAsNull: true,
    errorMessage: INVALID_ID_MESSAGE,
  });
}

function selectedIds(formData: FormData) {
  return parseFormData(z.object({ ids: formList(z.array(z.string().uuid())) }), formData, {
    repeatable: ['ids'],
    absentAsNull: true,
    errorMessage: INVALID_ID_MESSAGE,
  });
}

function noBlockingAutoRequestWhere() {
  return {
    OR: [
      { requestId: null },
      { request: { status: { notIn: [...BLOCKING_AUTO_REQUEST_STATUSES] } } },
    ],
  };
}

/**
 * Wartet auf eine laufende Änderung der Termine (Tageslauf, Umplanung). Ohne die
 * Sperre läse das Erledigen den alten Status, verlöre danach den Abgleich und
 * meldete Erfolg, obwohl der Termin offen bleibt.
 */
async function sperreTermineTx(tx: TxClient, ids: string[]): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM tax_deadline WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
}

/**
 * Vertraulich-/RESTRICTED-Ventil für alle ausgewählten Termine, unabhängig von
 * ihrem Stand. Prüfte die Sammelaktion nur die noch offenen, verriete ihr Erfolg,
 * dass ein Termin eines gesperrten Mandanten schon erledigt ist. Ein nicht gefundener
 * Termin lehnt die ganze Auswahl ab: Er kann einem gesperrten Mandanten gehören, und
 * die Aktion meldete sonst Erfolg für einen Termin, den sie nicht angefasst hat.
 */
async function assertTerminZugriffTx(
  tx: TxClient,
  session: StaffSession,
  ids: string[],
): Promise<void> {
  const termine = await tx.taxDeadline.findMany({
    where: { id: { in: ids } },
    select: { clientId: true },
  });
  const mandanten = new Set(termine.map((termin) => termin.clientId));
  for (const clientId of mandanten) await assertClientAccessTx(tx, session, clientId);
  if (termine.length !== new Set(ids).size) {
    throw new ActionError(
      ids.length === 1
        ? 'Termin nicht gefunden.'
        : 'Nicht alle ausgewählten Termine wurden gefunden. Bitte die Seite neu laden.',
    );
  }
}

export async function markDeadlineDoneAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsedId = selectedId(formData);
  if (!parsedId.ok) return parsedId;
  const { id } = parsedId.data;

  return withTaxNoticesStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      await sperreTermineTx(tx, [id]);
      const before = await tx.taxDeadline.findUnique({
        where: { id },
        select: { status: true, clientId: true, request: { select: { status: true } } },
      });
      if (!before) throw new ActionError('Termin nicht gefunden.');
      await assertClientAccessTx(tx, session, before.clientId);
      if (before.status === 'DONE' || before.status === 'SKIPPED') return;
      if (hasBlockingAutoRequest(before.request)) {
        // TAX-DEADLINE-AUTOREQUEST-001 / TAX-CONTROL-STATUS-001: Ein DONE-
        // Termin darf nicht neben einer weiterhin offenen Mandantenanforderung
        // und deren Versandvormerkung stehen. Die Anforderung muss bewusst im
        // Request-Modul abgeschlossen werden; diese Action erfindet keinen
        // fachlichen Abschluss.
        throw new ActionError(
          'Die offene Mandantenanforderung muss vor dem Erledigen abgeschlossen werden.',
        );
      }
      // Atomarer Claim: nur offene Termine schließen (idempotent, kein
      // doppelter Audit-Eintrag bei parallelem Klick). Der Request-Guard im
      // selben UPDATE schließt auch ein paralleles Wiederöffnen fail-closed aus.
      const res = await tx.taxDeadline.updateMany({
        where: { id, status: before.status, ...noBlockingAutoRequestWhere() },
        data: { status: 'DONE', completedAt: new Date(), completedByStaff: staffId },
      });
      if (res.count === 0) {
        throw new ActionError(
          'Der Termin wurde zwischenzeitlich geändert. Bitte die Seite neu laden.',
        );
      }
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: [{ resourceType: 'tax_deadline', resourceId: id }],
      });
      await audit(tx, ctx, {
        action: 'tax_deadline.complete',
        resourceType: 'tax_deadline',
        resourceId: id,
        before: { status: before.status },
        after: { status: 'DONE' },
      });
    },
    { revalidate: '/staff/tax-deadlines' },
  );
}

export async function markDeadlinesDoneAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsedIds = selectedIds(formData);
  if (!parsedIds.ok) return parsedIds;
  const { ids } = parsedIds.data;
  if (ids.length === 0) return NO_SELECTION;

  return withTaxNoticesStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      await sperreTermineTx(tx, ids);
      await assertTerminZugriffTx(tx, session, ids);
      // Nur offene Termine schließen — bereits erledigte/übersprungene nicht
      // anfassen (kein doppelter Audit-Eintrag, idempotent bei Mehrfachklick).
      const toClose = await tx.taxDeadline.findMany({
        where: { id: { in: ids }, status: { notIn: ['DONE', 'SKIPPED'] } },
        select: { id: true, status: true, request: { select: { status: true } } },
      });
      if (toClose.length === 0) return;
      if (toClose.some((deadline) => hasBlockingAutoRequest(deadline.request))) {
        throw new ActionError(
          'Mindestens eine offene Mandantenanforderung muss vor dem Erledigen abgeschlossen werden.',
        );
      }

      // Pro Zeile exakter Status-/Request-CAS. Prisma updateMany liefert nur
      // einen Count; mit einem Sammelupdate wäre bei Teilgewinn unbekannt,
      // welche IDs tatsächlich DONE wurden. Nur gewonnene IDs dürfen danach
      // Notification-Auflösung und Audit erhalten.
      const completedAt = new Date();
      const claimed: typeof toClose = [];
      for (const deadline of toClose) {
        const changed = await tx.taxDeadline.updateMany({
          where: { id: deadline.id, status: deadline.status, ...noBlockingAutoRequestWhere() },
          data: { status: 'DONE', completedAt, completedByStaff: staffId },
        });
        if (changed.count === 1) claimed.push(deadline);
      }
      if (claimed.length === 0) return;
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: claimed.map((deadline) => ({
          resourceType: 'tax_deadline',
          resourceId: deadline.id,
        })),
      });
      for (const t of claimed) {
        await audit(tx, ctx, {
          action: 'tax_deadline.complete',
          resourceType: 'tax_deadline',
          resourceId: t.id,
          before: { status: t.status },
          after: { status: 'DONE' },
        });
      }
    },
    { revalidate: '/staff/tax-deadlines' },
  );
}

// Auto-Anforderung stoppen — nur solange sie noch NICHT versendet ist
// (requestId null) und der Termin noch offen (PLANNED). Ein gestoppter
// Termin läuft regulär weiter (OVERDUE/DONE), nur der automatische Versand
// unterbleibt; der Stopp ist über unsuppressAutoRequestAction aufhebbar.
async function suppressDeadlines(ids: string[]): Promise<ActionResult> {
  if (ids.length === 0) return NO_SELECTION;
  return withTaxNoticesStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      await assertTerminZugriffTx(tx, session, ids);
      const toSuppress = await tx.taxDeadline.findMany({
        where: {
          id: { in: ids },
          status: 'PLANNED',
          requestId: null,
          autoRequestSuppressedAt: null,
        },
        select: { id: true, kind: true, period: true },
      });
      if (toSuppress.length === 0) return;
      // Guard pro Zeile erneut anwenden (Race gegen den Materialize-Lauf:
      // dessen Tx-Re-Check respektiert einen gesetzten Stopp, umgekehrt darf
      // ein inzwischen versendeter Termin nicht nachträglich gestoppt werden).
      // Nur tatsächlich gewonnene IDs erhalten Notification-Auflösung/Audit.
      const suppressedAt = new Date();
      const claimed: typeof toSuppress = [];
      for (const deadline of toSuppress) {
        const changed = await tx.taxDeadline.updateMany({
          where: {
            id: deadline.id,
            status: 'PLANNED',
            requestId: null,
            autoRequestSuppressedAt: null,
          },
          data: { autoRequestSuppressedAt: suppressedAt, autoRequestSuppressedByStaff: staffId },
        });
        if (changed.count === 1) claimed.push(deadline);
      }
      if (claimed.length === 0) return;
      await resolveNotificationsTx(tx, {
        tenantId,
        resources: claimed.map((deadline) => ({
          resourceType: 'tax_deadline',
          resourceId: deadline.id,
        })),
      });
      for (const t of claimed) {
        await audit(tx, ctx, {
          action: 'tax_deadline.request_suppressed',
          resourceType: 'tax_deadline',
          resourceId: t.id,
          after: { kind: t.kind, period: t.period },
        });
      }
    },
    { revalidate: '/staff/tax-deadlines' },
  );
}

export async function suppressAutoRequestAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsedId = selectedId(formData);
  if (!parsedId.ok) return parsedId;
  return suppressDeadlines([parsedId.data.id]);
}

export async function suppressDeadlinesAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsedIds = selectedIds(formData);
  if (!parsedIds.ok) return parsedIds;
  return suppressDeadlines(parsedIds.data.ids);
}

export async function unsuppressAutoRequestAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const parsedId = selectedId(formData);
  if (!parsedId.ok) return parsedId;
  const { id } = parsedId.data;
  return withTaxNoticesStaff(
    async (tx, { session, ctx }) => {
      const before = await tx.taxDeadline.findUnique({
        where: { id },
        select: {
          clientId: true,
          kind: true,
          period: true,
          autoRequestSuppressedAt: true,
          autoRequestSuppressedByStaff: true,
        },
      });
      if (!before) throw new ActionError('Termin nicht gefunden.');
      await assertClientAccessTx(tx, session, before.clientId);
      // Bereits aufgehoben: idempotent, wie bisher kein zweites Audit.
      if (before.autoRequestSuppressedAt === null) return;
      const changed = await tx.taxDeadline.updateMany({
        // Exakter Snapshot-CAS: Ein paralleles Entsperren und erneutes Stoppen
        // darf durch diesen stale Aufruf nicht wieder aufgehoben werden.
        where: {
          id,
          autoRequestSuppressedAt: before.autoRequestSuppressedAt,
          autoRequestSuppressedByStaff: before.autoRequestSuppressedByStaff,
        },
        data: { autoRequestSuppressedAt: null, autoRequestSuppressedByStaff: null },
      });
      if (changed.count !== 1) return;
      await audit(tx, ctx, {
        action: 'tax_deadline.request_unsuppressed',
        resourceType: 'tax_deadline',
        resourceId: id,
        after: { kind: before.kind, period: before.period },
      });
    },
    { revalidate: '/staff/tax-deadlines' },
  );
}

export async function rematerializeAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  // P-4: tenant-weite Materialisierung gehört nicht in eine interaktive
  // 15-s-Server-Action-Tx (P2028 bei vielen Mandanten) → BullMQ-Job; der
  // Worker (tax-deadline-materialize) übernimmt nur diesen Tenant.
  const result = await staffAction({
    guard: { module: 'taxNotices' },
    run: async (g) => {
      await enqueueTaxDeadlineMaterialize(g.tenantId);
    },
  });
  if (!result.ok) return result;

  // UI-Feedback „Berechnung angestoßen" + aktuelle Ansicht beibehalten.
  const qs = new URLSearchParams({ queued: '1' });
  const view = formData.get('view');
  if (view === 'month' || view === 'list') qs.set('view', view);
  const scope = formData.get('scope');
  if (scope === 'mine' || scope === 'all') qs.set('scope', scope);
  const q = formData.get('q');
  if (typeof q === 'string' && q) qs.set('q', q.slice(0, 120));
  redirect(`/staff/tax-deadlines?${qs.toString()}`);
}
