'use server';

import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { assertClientAccessTx } from '@/server/auth/rbac';
import { withStaff, ActionError, type ActionResult } from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';
import { assertFormRevision } from '@/server/actions/form-revision';
import { customFieldState } from '@/server/actions/record-states';
import { betragOptional } from '@/server/actions/betrag-schema';
import { zahlformat } from '@/server/forms/zahlen-und-grenzen';
import { readOptions } from '@/lib/auswahl-optionen';
import { lockClientRowTx } from '@/server/clients/row-lock';

const REVALIDATE = '/staff/admin/custom-fields';

const FIELD_TYPES = [
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'MONEY',
  'DATE',
  'SELECT',
  'CHECKBOX',
  'URL',
] as const;

const KIND_VALUES = ['NATPERS', 'JURPERS', 'PERSGES'] as const;

const KEY_RE = /^[a-z][a-z0-9_]{1,49}$/;

const SaveSchema = z.object({
  id: z.string().uuid().nullable(),
  /** Stand, aus dem die Eingaben stammen (`formRevision`); nur beim Bearbeiten. */
  expectedRevision: z.string().optional(),
  key: z.string().regex(KEY_RE, 'Schlüssel: nur a-z, 0-9, _ (Start mit Buchstabe).'),
  label: z.string().min(1).max(120),
  type: z.enum(FIELD_TYPES),
  helpText: z.string().max(300).nullable(),
  appliesTo: z.array(z.enum(KIND_VALUES)),
  options: z.array(z.object({ value: z.string().min(1), label: z.string().min(1) })).nullable(),
  active: z.boolean(),
});

export async function saveFieldDefAction(input: z.infer<typeof SaveSchema>): Promise<ActionResult> {
  const parsed = SaveSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Validierungsfehler.' };
  const data = parsed.data;

  if (data.type === 'SELECT' && (!data.options || data.options.length === 0)) {
    return { ok: false, error: 'SELECT braucht mindestens eine Option.' };
  }

  return withStaff(
    async (tx, { tenantId, ctx }) => {
      if (data.id) {
        // UPDATE — Typ bleibt fest, key auch (vermeidet Daten-Drift)
        await tx.$queryRaw`SELECT id FROM client_custom_field_def WHERE id = ${data.id}::uuid FOR NO KEY UPDATE`;
        const before = await tx.clientCustomFieldDef.findUnique({
          where: { id: data.id },
          select: {
            label: true,
            type: true,
            helpText: true,
            appliesTo: true,
            options: true,
            active: true,
          },
        });
        if (!before) throw new ActionError('Feld nicht gefunden.');
        assertFormRevision(
          data.expectedRevision,
          customFieldState(before),
          'Die Angaben des Feldes',
        );
        await tx.clientCustomFieldDef.update({
          where: { id: data.id },
          data: {
            label: data.label,
            helpText: data.helpText,
            appliesTo: data.appliesTo,
            options: (data.options ?? null) as
              Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue,
            active: data.active,
          },
        });
        await audit(tx, ctx, {
          action: 'client_custom_field.update',
          resourceType: 'client_custom_field_def',
          resourceId: data.id,
          before,
          after: {
            label: data.label,
            helpText: data.helpText,
            appliesTo: data.appliesTo,
            options: data.options,
            active: data.active,
          },
        });
      } else {
        const dup = await tx.clientCustomFieldDef.findFirst({ where: { key: data.key } });
        if (dup) throw new ActionError('Schlüssel bereits vergeben.');
        const last = await tx.clientCustomFieldDef.findFirst({
          orderBy: { position: 'desc' },
          select: { position: true },
        });
        const created = await tx.clientCustomFieldDef.create({
          data: {
            tenantId,
            key: data.key,
            label: data.label,
            type: data.type,
            helpText: data.helpText,
            appliesTo: data.appliesTo,
            options: (data.options ?? null) as
              Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue,
            active: data.active,
            position: (last?.position ?? 0) + 10,
          },
        });
        await audit(tx, ctx, {
          action: 'client_custom_field.create',
          resourceType: 'client_custom_field_def',
          resourceId: created.id,
          after: {
            key: data.key,
            label: data.label,
            type: data.type,
            appliesTo: data.appliesTo,
            options: data.options,
          },
        });
      }
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}

export async function deleteFieldDefAction(input: { id: string }): Promise<ActionResult> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };

  return withStaff(
    async (tx, { ctx }) => {
      const def = await tx.clientCustomFieldDef.findUnique({ where: { id: parsed.data.id } });
      if (!def) throw new ActionError('Feld nicht gefunden.');
      await tx.clientCustomFieldDef.delete({ where: { id: parsed.data.id } });
      await audit(tx, ctx, {
        action: 'client_custom_field.delete',
        resourceType: 'client_custom_field_def',
        resourceId: parsed.data.id,
        before: { key: def.key, label: def.label, type: def.type },
      });
    },
    { requireAdmin: true, revalidate: REVALIDATE },
  );
}

// ---------------------------------------------------------------------------
// Werte speichern (vom Mandanten-Detail aus aufgerufen) — kein Admin-Zwang.
// ---------------------------------------------------------------------------

const SaveValuesSchema = z.object({
  clientId: z.string().uuid(),
  values: z.record(z.string(), z.unknown()),
  /** Gespeicherter Wert je gesendetem Feld, aus dem die Eingabe entstanden ist. */
  loaded: z.record(z.string(), z.unknown()),
});

/** Speichert die gesendeten Felder und gibt deren gespeicherte Werte zurück. */
export async function saveCustomFieldValuesAction(
  input: z.infer<typeof SaveValuesSchema>,
): Promise<ActionResult & { values?: Record<string, unknown> }> {
  const parsed = SaveValuesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
  const { clientId, values, loaded } = parsed.data;

  return withStaff(
    async (tx, { tenantId, staffId, session, ctx }) => {
      // Vertraulich-/RESTRICTED-Ventil: die Werte hängen am Mandanten-Detail,
      // die Action ist aber ohne Layout-Guard direkt aufrufbar.
      await assertClientAccessTx(tx, session, clientId);
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: { kind: true },
      });
      if (!client) throw new ActionError('Mandant nicht gefunden.');
      await lockClientRowTx(tx, clientId);

      const defs = await tx.clientCustomFieldDef.findMany({ where: { active: true } });
      const before = await tx.clientCustomFieldValue.findMany({ where: { clientId } });
      const beforeMap = new Map(before.map((b) => [b.fieldId, b.value]));

      // Q-3: Audit-Vorher und -Nachher konsequent nach def.key indizieren.
      // Vorher: before kam aus beforeMap (fieldId-keyed), after war ein
      // direkter Spiegel von `values` — der Auditor konnte sich nicht darauf
      // verlassen, dass keys gleich sind, und Audit-Trails waren mit UUIDs
      // statt menschenlesbaren Field-Keys gespickt. Jetzt: beide Seiten
      // nutzen def.key, gefiltert auf die Felder, die zur Client-Kind
      // tatsächlich gehören und im aktuellen Request berührt werden.
      const auditBefore: Record<string, unknown> = {};
      const auditAfter: Record<string, unknown> = {};

      const applicable = defs.filter(
        (def) => def.appliesTo.length === 0 || def.appliesTo.includes(client.kind),
      );
      // Ein inzwischen deaktiviertes Feld nicht still übergehen: Die Eingabe wäre
      // verloren, obwohl die Oberfläche „Gespeichert“ meldet.
      if (Object.keys(values).some((id) => !applicable.some((def) => def.id === id))) {
        throw new ActionError(
          'Die Custom-Felder wurden inzwischen geändert. Bitte die Seite neu laden.',
          'CONFLICT',
        );
      }

      const saved: Record<string, unknown> = {};
      for (const def of applicable) {
        if (!(def.id in values)) continue;
        const stored = beforeMap.get(def.id);
        const normalized = changedValue(def, values[def.id], loaded[def.id], stored);
        saved[def.id] = normalized === undefined ? stored : normalized;
        if (normalized === undefined) continue;
        await tx.clientCustomFieldValue.upsert({
          where: { clientId_fieldId: { clientId, fieldId: def.id } },
          create: {
            tenantId,
            clientId,
            fieldId: def.id,
            value: normalized as Prisma.InputJsonValue,
            updatedBy: staffId,
          },
          update: {
            value: normalized as Prisma.InputJsonValue,
            updatedBy: staffId,
          },
        });
        auditBefore[def.key] = stored ?? null;
        auditAfter[def.key] = normalized;
      }
      if (Object.keys(auditAfter).length > 0) {
        await audit(tx, ctx, {
          action: 'client_custom_field.values.update',
          resourceType: 'client',
          resourceId: clientId,
          before: auditBefore,
          after: auditAfter,
        });
      }
      return { values: saved };
    },
    { revalidate: [`/staff/clients/${clientId}`, `/staff/clients/${clientId}/edit`] },
  );
}

interface ValueDef {
  label: string;
  type: string;
  options: Prisma.JsonValue | null;
}

/**
 * Neuer Wert eines Feldes; `undefined`, wenn der gespeicherte stehen bleibt.
 * Hat eine andere Person das Feld seit dem Öffnen des Formulars geändert, wird
 * die Eingabe mit dem Feldnamen abgewiesen statt deren Wert zu überschreiben.
 */
function changedValue(
  def: ValueDef,
  raw: unknown,
  loaded: unknown,
  stored: Prisma.JsonValue | undefined,
): string | number | boolean | null | undefined {
  // Unveränderte Altwerte bleiben stehen, auch wenn sie heute nicht mehr
  // zulässig wären (z. B. nach dem Entfernen einer Auswahloption).
  if (stored !== undefined && raw === stored) return undefined;
  const current = JSON.stringify(loaded ?? null) === JSON.stringify(stored ?? null);
  // Ein nie beantwortetes Häkchen sendet das Formular auch unberührt als „Nein“.
  if (!current && def.type === 'CHECKBOX' && raw === false && (loaded ?? null) === null) {
    return undefined;
  }
  const normalized = normalizeValue(def.type, raw, def);
  if (normalized === stored) return undefined;
  if (!current) {
    throw new ActionError(
      `${def.label}: Der Wert wurde inzwischen geändert. Bitte die Seite neu laden und die eigene Änderung erneut eintragen.`,
      'CONFLICT',
    );
  }
  return normalized;
}

// Zahlen und Geldbeträge liest derselbe Parser wie das Eingabefeld. Eine unlesbare
// Eingabe weist er mit dem Feldnamen ab; früher leerte sie den Wert ohne Meldung.
function normalizeNumber(type: 'NUMBER' | 'MONEY', raw: unknown, label: string): number | null {
  const gelesen = betragOptional({ ...zahlformat(type), bezeichnung: label }).safeParse(raw);
  if (gelesen.success) return gelesen.data;
  const meldung = gelesen.error.issues[0]?.message ?? 'Bitte eine Zahl angeben.';
  throw new ActionError(meldung.startsWith(label) ? meldung : `${label}: ${meldung}`);
}

/** Nur http(s): javascript:/data: o. ä. würde in der Mandantenakte klickbar. */
function normalizeUrl(value: string): string | null {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url && ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
}

// Q-7: typsicheres Normalisieren je Field-Typ. Eine leere Eingabe leert das
// Feld; alles andere wird gespeichert oder mit dem Feldnamen abgewiesen.
function normalizeValue(
  type: string,
  raw: unknown,
  def: Pick<ValueDef, 'label' | 'options'>,
): string | number | boolean | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const text = String(raw).trim();
  switch (type) {
    case 'NUMBER':
    case 'MONEY':
      return normalizeNumber(type, raw, def.label);
    case 'CHECKBOX':
      return Boolean(raw);
    case 'DATE':
      // „YYYY-MM-DD“ aus <input type="date">, nur echte Kalendertage.
      if (z.iso.date().safeParse(text).success) return text;
      throw new ActionError(`${def.label}: Bitte ein gültiges Datum angeben.`);
    case 'SELECT':
      if (readOptions(def.options).some((option) => option.value === raw)) return String(raw);
      throw new ActionError(
        `${def.label}: Diese Auswahl steht nicht mehr zur Verfügung. Bitte neu wählen.`,
      );
    case 'URL': {
      const url = normalizeUrl(text);
      if (url) return url;
      throw new ActionError(
        `${def.label}: Bitte eine vollständige Adresse mit https:// oder http:// angeben.`,
      );
    }
    default:
      return String(raw);
  }
}
