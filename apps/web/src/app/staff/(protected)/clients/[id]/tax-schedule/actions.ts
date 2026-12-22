'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import type { TaxScheduleConfig, TaxScheduleKind } from '@prisma/client';
import { materializeClientTaxDeadlines } from '@/server/tax-deadlines/materialize';
import {
  entferneOffeneTermineTx,
  KEINE_UMPLANUNG,
  planeOffeneTermineUmTx,
  sperreOffeneTermineTx,
  type UmplanungsErgebnis,
} from '@/server/tax-deadlines/umplanung';
import { enqueueTaxDeadlineMaterialize } from '@/server/jobs/tax-deadline-materialize-queue';
import { fireAndForget } from '@/server/util/fire-and-forget';
import { assertClientInTenant } from '@/server/db/assert-tenant';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { staffAction } from '@/server/actions/staff-action';
import { parseFormData } from '@/server/actions/form-data';
import { ADVISED_KINDS, DAUERFRIST_KINDS, lockTaxScheduleTx, SCHEDULE_KINDS } from '@taxtronik/tax';
import { audit } from '@/server/actions/audit';
import { assertFormRevision, formRevision } from '@/server/actions/form-revision';
import { taxScheduleState } from '@/server/actions/record-states';

/** Vorgabe ohne Angabe im Formular; wie die Schema-Defaults von `tax_schedule_config`. */
const REMINDER_DAYS_DEFAULT = 10;
const STAFF_LEAD_DAYS_DEFAULT = 3;

export interface ActionResult {
  ok: boolean;
  error?: string;
  savedAt?: string;
  /** Stand nach dem Speichern (`<FormRevision>`). */
  revision?: string;
  /** Was mit bestehenden Terminen geschah; fehlt, wenn keine Frist betroffen war. */
  umplanung?: Pick<UmplanungsErgebnis, 'umdatiert' | 'nachgetragen' | 'ueberfaellig'>;
}

/** Eingaben einer Terminart. */
interface ScheduleUpdate {
  kind: TaxScheduleKind;
  active: boolean;
  hasDauerfrist: boolean;
  advised: boolean;
  autoRequest: boolean;
  reminderDaysBefore: number;
  staffLeadDays: number;
}

interface SaveScope {
  tenantId: string;
  clientId: string;
  staffId: string;
  ctx: TenantContext;
  now: Date;
}

export async function saveScheduleConfigAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    guard: { module: 'taxNotices' },
    parse: () =>
      parseFormData(
        z.object({ clientId: z.string().uuid(), expectedRevision: z.string().nullable() }),
        formData,
        { absentAsNull: true, errorMessage: 'Ungültige Mandanten-ID.' },
      ),
    run: async ({ tenantId, staffId, ctx, session }, { clientId, expectedRevision }) => {
      const updates = SCHEDULE_KINDS.map((kind) => readScheduleUpdate(formData, kind));

      const { umplanung, revision } = await withTenantContext(ctx, async (tx) => {
        await assertClientAccessTx(tx, session, clientId);
        // R-2: clientId Tenant-Sanity vor allen taxScheduleConfig-Mutationen.
        await assertClientInTenant(tx, clientId);
        // Same order as candidate creation: schedule gate -> config/deadline -> audit.
        // Acquire before reading the old config or changing any future deadlines.
        await lockTaxScheduleTx(tx, tenantId);
        await sperreOffeneTermineTx(tx, clientId);
        const scope: SaveScope = { tenantId, clientId, staffId, ctx, now: new Date() };
        // Bestehende laden für Diff
        const existing = await tx.taxScheduleConfig.findMany({ where: { clientId } });
        // TAX-DEADLINE-AUTOREQUEST-001: Eine länger offene Seite darf Fristangaben, die
        // inzwischen jemand geändert hat, nicht zurücksetzen und Termine umdatieren.
        assertFormRevision(
          expectedRevision,
          taxScheduleState(existing),
          'Die Angaben zu den Steuerterminen',
        );
        const byKind = new Map(existing.map((c) => [c.kind, c]));

        const summe = { umdatiert: 0, nachgetragen: 0, ueberfaellig: 0 };
        for (const update of updates) {
          const old = byKind.get(update.kind);
          if (!update.active) {
            if (old?.active) await deactivateConfigTx(tx, scope, old);
            continue;
          }
          if (!old) {
            await createConfigTx(tx, scope, update);
            continue;
          }
          const ergebnis = await updateConfigTx(tx, scope, old, update);
          summe.umdatiert += ergebnis.umdatiert;
          summe.nachgetragen += ergebnis.nachgetragen;
          summe.ueberfaellig += ergebnis.ueberfaellig;
        }
        const saved = await tx.taxScheduleConfig.findMany({ where: { clientId } });
        return { umplanung: summe, revision: formRevision(taxScheduleState(saved)) };
      });

      // Direkt materialisieren, damit die neuen aktiven Termine sofort sichtbar sind.
      // P-14: nur DIESER Mandant; vorher lief hier der ganze Tenant (alle Configs,
      // Vorwarnungen, Anforderungen, OVERDUE) in einer 15-s-Web-Transaktion.
      await materializeClientTaxDeadlines(ctx, { clientId, systemStaffId: staffId });

      // TAX-DEADLINE-AUTOREQUEST-001: Vorwarnung, atomare Request-Anlage samt
      // QUEUED-Benachrichtigung und Versand macht ausschließlich der Worker. Bei
      // aktiver Automatik wird sein Lauf sofort angestoßen (idempotent über die
      // jobId), damit fällige Schritte nicht bis zum Tageslauf warten.
      if (updates.some((u) => u.active && u.autoRequest)) {
        fireAndForget(
          'tax-deadline materialize worker (tax-schedule save)',
          enqueueTaxDeadlineMaterialize(tenantId),
        );
      }

      revalidatePath(`/staff/clients/${clientId}/tax-schedule`);
      revalidatePath('/staff/tax-deadlines');
      return {
        savedAt: new Date().toISOString(),
        revision,
        ...(umplanung.umdatiert + umplanung.nachgetragen > 0 ? { umplanung } : {}),
      };
    },
  });
}

/**
 * Felder einer Terminart. Dauerfrist und „Beraten“ gelten nur für die fachlich
 * zulässigen Arten, auch bei einem veränderten Formular. Ist die Auto-Anforderung
 * aus, sind die Tagefelder gesperrt und fehlen in den Formulardaten.
 */
function readScheduleUpdate(formData: FormData, kind: TaxScheduleKind): ScheduleUpdate {
  return {
    kind,
    active: formData.get(`active.${kind}`) === 'on',
    hasDauerfrist: DAUERFRIST_KINDS.has(kind) && formData.get(`dauerfrist.${kind}`) === 'on',
    advised: ADVISED_KINDS.has(kind) && formData.get(`advised.${kind}`) === 'on',
    autoRequest: formData.get(`autoRequest.${kind}`) === 'on',
    reminderDaysBefore: clampInt(formData.get(`reminder.${kind}`), 1, 90, REMINDER_DAYS_DEFAULT),
    staffLeadDays: clampInt(formData.get(`lead.${kind}`), 0, 30, STAFF_LEAD_DAYS_DEFAULT),
  };
}

async function deactivateConfigTx(
  tx: TxClient,
  { tenantId, clientId, ctx, now }: SaveScope,
  old: TaxScheduleConfig,
): Promise<void> {
  const { entfernt, behalten } = await entferneOffeneTermineTx(tx, {
    tenantId,
    clientId,
    kind: old.kind,
    now,
  });
  await tx.taxScheduleConfig.update({ where: { id: old.id }, data: { active: false } });
  await audit(tx, ctx, {
    action: 'tax_schedule.deactivate',
    resourceType: 'tax_schedule_config',
    resourceId: old.id,
    before: { active: true },
    after: { active: false, removedDeadlines: entfernt, keptDeadlines: behalten },
  });
}

async function updateConfigTx(
  tx: TxClient,
  { tenantId, clientId, ctx, now }: SaveScope,
  old: TaxScheduleConfig,
  update: ScheduleUpdate,
): Promise<UmplanungsErgebnis> {
  const datesChanged = old.hasDauerfrist !== update.hasDauerfrist || old.advised !== update.advised;
  const { hasDauerfrist, advised, autoRequest } = update;
  const umplanung = datesChanged
    ? await planeOffeneTermineUmTx(tx, {
        tenantId,
        clientId,
        config: old,
        neu: { hasDauerfrist, advised },
        now,
      })
    : KEINE_UMPLANUNG;
  // Bei abgeschalteter Auto-Anforderung fehlen die Tage im Formular: gespeicherte
  // Werte behalten, damit ein Wiedereinschalten die alte Konfiguration vorfindet.
  const reminderDaysBefore = autoRequest ? update.reminderDaysBefore : old.reminderDaysBefore;
  const staffLeadDays = autoRequest ? update.staffLeadDays : old.staffLeadDays;
  const pipelineChanged =
    old.autoRequest !== autoRequest ||
    old.reminderDaysBefore !== reminderDaysBefore ||
    old.staffLeadDays !== staffLeadDays;
  const after = { hasDauerfrist, advised, autoRequest, reminderDaysBefore, staffLeadDays };
  await tx.taxScheduleConfig.update({ where: { id: old.id }, data: { active: true, ...after } });
  if (!datesChanged && !pipelineChanged) return umplanung;
  await audit(tx, ctx, {
    action: 'tax_schedule.update',
    resourceType: 'tax_schedule_config',
    resourceId: old.id,
    before: {
      hasDauerfrist: old.hasDauerfrist,
      advised: old.advised,
      autoRequest: old.autoRequest,
      reminderDaysBefore: old.reminderDaysBefore,
      staffLeadDays: old.staffLeadDays,
    },
    after: {
      ...after,
      rescheduledDeadlines: umplanung.umdatiert,
      addedDeadlines: umplanung.nachgetragen,
      overdueDeadlines: umplanung.ueberfaellig,
      // Zugleich Nachweis für eine Rücknahme (server/tax-deadlines/umplanung.ts).
      rescheduled: umplanung.eintraege,
    },
  });
  return umplanung;
}

async function createConfigTx(
  tx: TxClient,
  { tenantId, clientId, staffId, ctx }: SaveScope,
  update: ScheduleUpdate,
): Promise<void> {
  const { active: _active, ...werte } = update;
  const created = await tx.taxScheduleConfig.create({
    data: { tenantId, clientId, active: true, ...werte, createdByStaff: staffId },
  });
  await audit(tx, ctx, {
    action: 'tax_schedule.create',
    resourceType: 'tax_schedule_config',
    resourceId: created.id,
    after: werte,
  });
}

/** Ganze Zahl im Bereich; ohne Angabe (`Number('')` wäre 0) der Vorgabewert. */
function clampInt(
  v: FormDataEntryValue | null,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof v !== 'string' || v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
