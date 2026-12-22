// =============================================================================
// Markierungs-Mutationen (tenant-scoped, RLS).
//
// Berater-Bearbeitung der vom Engine erkannten Stellen: Governance-Matrix,
// Status, Notiz, Verantwortlichkeit setzen; eigene (BERATER-)Markierungen
// anlegen; Markierungen löschen.
//
// Jede Mutation wird im SELBEN Tx in der TaxTronik-Hash-Chain (audit_log)
// verankert — die Bewertung schuldet der Berufsträger höchstpersönlich, also
// muss sie manipulationsevident protokolliert sein. Die Engine führt KEIN Audit.
// =============================================================================

import { withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import {
  requireWritableRiskAnalysisTx,
  requireWritableRiskMarkingTx,
} from '@taxtronik/db/risk-analysis';
import { resolveNotificationsTx } from '@taxtronik/db/notification';
import type { GovernanceTyp, RiskStufe, RiskWk } from '@taxtronik/risk-layer';
import { evidenceService } from '@/server/container';
import { ActionError } from '@/server/actions/action-error';
import { canOtherStaffAccessClientTx } from '@/server/auth/rbac';
import { notify } from '@/server/notifications/service';
import { subsumtionMarkingHref } from './links';

export type RiskStatus = 'OFFEN' | 'IN_PRUEFUNG' | 'KONTROLLIERT' | 'AKZEPTIERT';

/** Berater-editierbare Felder einer Markierung. `undefined` = unverändert. */
export interface UpdateMarkingInput {
  governanceTyp?: GovernanceTyp | null;
  schadensintensitaet?: RiskStufe | null;
  wahrscheinlichkeit?: RiskWk | null;
  kaskadenreichweite?: number | null;
  kontrolle?: string | null;
  status?: RiskStatus;
  notiz?: string | null;
  verantwortlichId?: string | null;
  farbe?: string | null;
  label?: string | null;
}

const DECISION_SELECT = {
  analysisId: true,
  begriff: true,
  governanceTyp: true,
  schadensintensitaet: true,
  wahrscheinlichkeit: true,
  kaskadenreichweite: true,
  kontrolle: true,
  status: true,
  notiz: true,
  verantwortlichId: true,
  farbe: true,
  label: true,
} as const;

/**
 * Verantwortliche:r muss aktiver Mitarbeiter DIESES Tenants sein (keine hängende
 * Zuweisung an fremde/ungültige Staff-IDs) und, wie bei der Delegation, den
 * Mandanten sehen dürfen.
 */
async function assertAssignableTx(
  tx: TxClient,
  tenantId: string,
  staffId: string,
  clientId: string | null | undefined,
): Promise<void> {
  const staff = await tx.staffUser.findFirst({
    where: { id: staffId, tenantId, active: true },
    select: { id: true },
  });
  if (!staff) throw new ActionError('Verantwortliche:r nicht gefunden oder inaktiv.');
  if (clientId && !(await canOtherStaffAccessClientTx(tx, tenantId, staffId, clientId))) {
    throw new ActionError('Verantwortliche:r hat keinen Zugriff auf diesen Mandanten.');
  }
}

const FIELD_LABELS: Record<keyof UpdateMarkingInput, string> = {
  governanceTyp: 'Governance',
  schadensintensitaet: 'Schadensintensität',
  wahrscheinlichkeit: 'Wahrscheinlichkeit',
  kaskadenreichweite: 'Kaskadenreichweite',
  kontrolle: 'Kontrolle / Maßnahme',
  status: 'Prüf-Status',
  notiz: 'Notiz',
  verantwortlichId: 'Verantwortlich',
  farbe: 'Farbe',
  label: 'Label / Kategorie',
};

const gleich = (a: unknown, b: unknown) => {
  const [x, y] = [a, b].map((v) => (typeof v === 'string' ? v.trim() || null : (v ?? null)));
  return x === y;
};

/**
 * Tatsächlich geänderte Felder. Das Formular sendet immer alle; ein unverändert
 * gesendetes Feld überschreibt nicht, was inzwischen eine andere Person eingetragen
 * hat. Haben beide dasselbe Feld geändert, wird das Speichern abgewiesen.
 */
function changedMarkingFields(
  fields: UpdateMarkingInput,
  loaded: Record<string, unknown>,
  stored: Record<keyof UpdateMarkingInput, unknown>,
): UpdateMarkingInput {
  const changed = Object.entries(fields).filter(([name, value]) => {
    const field = name as keyof UpdateMarkingInput;
    if (value === undefined || gleich(value, stored[field])) return false;
    if (field in loaded && gleich(value, loaded[field])) return false;
    if (gleich(loaded[field], stored[field])) return true;
    throw new ActionError(
      `${FIELD_LABELS[field]}: Der Wert wurde inzwischen geändert. Bitte die Seite neu laden und die eigene Änderung erneut eintragen.`,
      'CONFLICT',
    );
  });
  return Object.fromEntries(changed);
}

/** `loaded`: gespeicherte Werte, aus denen `sent` entstanden ist; ohne Angabe der aktuelle Stand. */
export async function updateMarking(
  ctx: TenantContext,
  markingId: string,
  sent: UpdateMarkingInput,
  loaded?: Record<string, unknown>,
): Promise<void> {
  await withTenantContext(ctx, async (tx) => {
    await requireWritableRiskMarkingTx(tx, ctx.tenantId, markingId);
    const before = await tx.riskMarking.findUnique({
      where: { id: markingId },
      select: { ...DECISION_SELECT, begriff: true, normAnker: true, analysisId: true },
    });
    if (!before) throw new ActionError('Markierung nicht gefunden.');
    const fields = changedMarkingFields(sent, loaded ?? before, before);
    const analysis = await tx.riskAnalysis.findUnique({
      where: { id: before.analysisId },
      select: { id: true, clientId: true },
    });
    // Geprüft wird nur eine Änderung: Nach dem Deaktivieren der Person ließe sich
    // die Bewertung sonst nicht mehr speichern.
    if (fields.verantwortlichId && fields.verantwortlichId !== before.verantwortlichId) {
      await assertAssignableTx(tx, ctx.tenantId, fields.verantwortlichId, analysis?.clientId);
    }
    await tx.riskMarking.update({ where: { id: markingId }, data: fields });

    const terminal = fields.status === 'KONTROLLIERT' || fields.status === 'AKZEPTIERT';
    const reassigned =
      fields.verantwortlichId !== undefined && fields.verantwortlichId !== before.verantwortlichId;
    if (terminal || reassigned) {
      await resolveNotificationsTx(tx, {
        tenantId: ctx.tenantId,
        resources: [{ resourceType: 'risk_marking', resourceId: markingId }],
        ...(terminal || !before.verantwortlichId ? {} : { staffIds: [before.verantwortlichId] }),
      });
    }

    // Zuweisung über das Feld „Verantwortlich" löste bisher NICHTS aus: keine
    // Wiedervorlage, keine Benachrichtigung. Der Empfänger erfuhr davon nur,
    // wenn er die Analyse zufällig selbst öffnete.
    const wechsel =
      fields.verantwortlichId &&
      fields.verantwortlichId !== before.verantwortlichId &&
      fields.verantwortlichId !== ctx.actorId &&
      !terminal;
    if (wechsel && analysis?.clientId) {
      await notify(tx, {
        tenantId: ctx.tenantId,
        staffId: fields.verantwortlichId!,
        kind: 'RISK_MARKING_ASSIGNED',
        title: `Recherche zugewiesen: ${before.begriff}`,
        body: before.normAnker.length > 0 ? `Normanker: ${before.normAnker.join(', ')}` : undefined,
        href: subsumtionMarkingHref(analysis.clientId, analysis.id, markingId),
        resourceType: 'risk_marking',
        resourceId: markingId,
      });
    }
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'risk.marking.decided',
      resourceType: 'risk_marking',
      resourceId: markingId,
      before,
      after: { ...before, ...fields },
    });
  });
}

export interface AddManualMarkingInput {
  analysisId: string;
  start: number;
  end: number;
  begriff: string;
  normAnker?: string[];
  farbe?: string | null;
  label?: string | null;
  notiz?: string | null;
}

export class InvalidMarkingRangeError extends ActionError {
  constructor() {
    super('Die Markierung liegt außerhalb des Sachverhalts.');
    this.name = 'InvalidMarkingRangeError';
  }
}

/** Legt eine berater-gesetzte Markierung an (Herkunft BERATER). */
export async function addManualMarking(
  ctx: TenantContext,
  input: AddManualMarkingInput,
): Promise<{ markingId: string }> {
  const marking = await withTenantContext(ctx, async (tx) => {
    await requireWritableRiskAnalysisTx(tx, ctx.tenantId, input.analysisId);
    // matchedText + Offsets NICHT vom Client übernehmen, sondern aus dem
    // gespeicherten Sachverhalt ableiten — die Markierung muss den analysierten
    // Text 1:1 abbilden (TCMS-/Audit-Treue), und die Offsets müssen im Text liegen.
    const analysis = await tx.riskAnalysis.findUnique({
      where: { id: input.analysisId },
      select: { sourceText: true },
    });
    if (!analysis) throw new ActionError('Analyse nicht gefunden.');
    const len = analysis.sourceText.length;
    if (!Number.isInteger(input.start) || !Number.isInteger(input.end))
      throw new InvalidMarkingRangeError();
    if (input.start < 0 || input.end > len || input.end <= input.start)
      throw new InvalidMarkingRangeError();
    const matchedText = analysis.sourceText.slice(input.start, input.end);

    const created = await tx.riskMarking.create({
      data: {
        tenantId: ctx.tenantId,
        analysisId: input.analysisId,
        start: input.start,
        end: input.end,
        matchedText,
        herkunft: 'BERATER',
        engineStatus: 'berater',
        begriff: input.begriff,
        normAnker: input.normAnker ?? [],
        farbe: input.farbe ?? null,
        label: input.label ?? null,
        notiz: input.notiz ?? null,
        status: 'OFFEN',
      },
      select: { id: true },
    });

    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'risk.marking.created',
      resourceType: 'risk_marking',
      resourceId: created.id,
      after: {
        analysisId: input.analysisId,
        herkunft: 'BERATER',
        begriff: input.begriff,
        matchedText,
        start: input.start,
        end: input.end,
        normAnker: input.normAnker ?? [],
      },
    });
    return created;
  });
  return { markingId: marking.id };
}

export async function deleteMarking(ctx: TenantContext, markingId: string): Promise<void> {
  await withTenantContext(ctx, async (tx) => {
    await requireWritableRiskMarkingTx(tx, ctx.tenantId, markingId);
    const before = await tx.riskMarking.findUnique({
      where: { id: markingId },
      select: { analysisId: true, herkunft: true, begriff: true, start: true, end: true },
    });
    if (!before) throw new ActionError('Markierung nicht gefunden.');
    await resolveNotificationsTx(tx, {
      tenantId: ctx.tenantId,
      resources: [{ resourceType: 'risk_marking', resourceId: markingId }],
    });
    await tx.riskMarking.delete({ where: { id: markingId } });
    await evidenceService.record(tx, {
      tenantId: ctx.tenantId,
      actorType: 'STAFF',
      actorId: ctx.actorId,
      action: 'risk.marking.deleted',
      resourceType: 'risk_marking',
      resourceId: markingId,
      before,
    });
  });
}
