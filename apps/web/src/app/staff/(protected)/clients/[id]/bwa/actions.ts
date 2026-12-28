'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { withTenantContext } from '@taxtronik/db';
import { parseAddisonBwaCsv, parseAddisonBwaCompactCsv } from '@/server/bwa/addison-parser';
import { parseDatevBwaImThread } from '@/server/bwa/datev-thread';
import { speichereBwaPeriodenTx } from '@/server/bwa/import-perioden';
import { toActionError, assertClientAccessTx } from '@/server/auth/rbac';
import { pruefeCsvText } from '@/lib/csv-text';
import { XlsxReadError } from '@/lib/xlsx/read-xlsx';
import { readUploadFile } from '@/server/documents/upload-file';
import {
  staffAction,
  ActionError,
  parseFormData,
  type ActionResult,
} from '@/server/actions/staff-action';
import { audit } from '@/server/actions/audit';

export interface ImportResult {
  ok: boolean;
  error?: string;
  imported?: number;
  skipped?: number;
  warnings?: string[];
}

const ImportSchema = z.object({
  clientId: z.string().uuid(),
  fileName: z.string().min(1).max(255),
  csv: z.string(),
});

/**
 * Zugriffsrecht VOR dem Parsen pruefen.
 *
 * Beide Importe zerlegten die hochgeladene Datei zuerst und pruefte die
 * Mandanten-Berechtigung erst in der anschliessenden Transaktion. Ein
 * angemeldeter Mitarbeiter ohne Zugriff auf diesen Mandanten konnte den Server
 * damit trotzdem eine bis zu 20 MB grosse Datei auspacken und parsen lassen —
 * Arbeit auf fremde Anfrage, bevor irgendjemand gefragt hat, ob er darf.
 *
 * Liefert bei fehlendem Zugriff das fertige Fehlerergebnis, sonst null.
 */
async function denyIfNoClientAccess(
  ctx: Parameters<typeof withTenantContext>[0],
  session: Parameters<typeof assertClientAccessTx>[1],
  clientId: string,
): Promise<ImportResult | null> {
  try {
    await withTenantContext(ctx, async (tx) => {
      await assertClientAccessTx(tx, session, clientId);
    });
    return null;
  } catch (e) {
    return toActionError(e);
  }
}

export async function importAddisonCsvAction(input: {
  clientId: string;
  fileName: string;
  csv: string;
}): Promise<ImportResult> {
  return staffAction({
    guard: { module: 'bwa' },
    run: async ({ tenantId, staffId, ctx, session }) => {
      const parsed = ImportSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
      const { clientId, fileName } = parsed.data;
      const gelesen = pruefeCsvText(parsed.data.csv);
      if (!gelesen.ok) return gelesen;
      const csv = gelesen.text;

      const denied = await denyIfNoClientAccess(ctx, session, clientId);
      if (denied) return denied;

      // Auto-Detect: Langform (a*.csv) beginnt mit `Nummer;…`; Kompaktform (s*.csv)
      // beginnt mit einer Mandantennummer + Titel-Zeile.
      const firstLine = csv.split(/\r?\n/, 1)[0] ?? '';
      const isCompact = !/^\s*Nummer;/.test(firstLine);
      const result = isCompact ? parseAddisonBwaCompactCsv(csv) : parseAddisonBwaCsv(csv);
      if (result.periods.length === 0) {
        return {
          ok: false,
          error: 'Keine BWA-Perioden im CSV erkannt.',
          warnings: result.warnings,
        };
      }

      const gespeichert = await withTenantContext(ctx, async (tx) => {
        await assertClientAccessTx(tx, session, clientId);
        return speichereBwaPeriodenTx(
          tx,
          { tenantId, staffId, ctx },
          { clientId, source: 'ADDISON', fileName, periods: result.periods },
        );
      });

      revalidatePath(`/staff/clients/${clientId}/bwa`);
      return { ...gespeichert, warnings: result.warnings };
    },
  });
}

const DatevImportSchema = z.object({
  clientId: z.string().uuid(),
  fileName: z.string().min(1).max(255),
});

/**
 * F-09: Die XLSX kommt als `File` in `upload` (FormData-Feld `file`), nicht
 * mehr als base64-String im Action-Body; Grenze aus src/lib/upload-limits.mjs.
 */
export async function importDatevXlsxAction(
  input: { clientId: string },
  upload: FormData,
): Promise<ImportResult> {
  return staffAction({
    guard: { module: 'bwa' },
    run: async ({ tenantId, staffId, ctx, session }) => {
      const entry = upload?.get('file');
      const parsed = DatevImportSchema.safeParse({
        clientId: input?.clientId,
        fileName: entry instanceof File ? entry.name : undefined,
      });
      if (!parsed.success) return { ok: false, error: 'Validierungsfehler.' };
      const { clientId, fileName } = parsed.data;

      const file = await readUploadFile(upload, 'file', 'bwaXlsx', {
        missing: 'Bitte Datei auswählen.',
      });
      if (!file.ok) return { ok: false, error: file.error };
      const buffer = file.bytes;

      const denied = await denyIfNoClientAccess(ctx, session, clientId);
      if (denied) return denied;

      // Der Reader wirft bei defektem Container, fehlender Arbeitsmappe (z. B. eine
      // in .xlsx umbenannte .xls) oder gesprengtem Zellbudget. Ungeklammert kaeme
      // das als generischer Server-Action-Fehler an statt als lesbarer Hinweis.
      let result: Awaited<ReturnType<typeof parseDatevBwaImThread>>;
      try {
        result = await parseDatevBwaImThread(buffer);
      } catch (e) {
        return {
          ok: false,
          // F-03: nur die bewusst formulierten Lesefehler durchreichen; alles andere
          // ordnet toActionError ein (Original nur im Server-Log).
          error: `XLSX konnte nicht gelesen werden: ${e instanceof XlsxReadError ? e.message : toActionError(e).error}`,
        };
      }
      if (result.periods.length === 0) {
        return {
          ok: false,
          error: 'Keine BWA-Perioden im XLSX erkannt.',
          warnings: result.warnings,
        };
      }

      const gespeichert = await withTenantContext(ctx, async (tx) => {
        await assertClientAccessTx(tx, session, clientId);
        return speichereBwaPeriodenTx(
          tx,
          { tenantId, staffId, ctx },
          { clientId, source: 'DATEV', fileName, periods: result.periods },
        );
      });

      revalidatePath(`/staff/clients/${clientId}/bwa`);
      return { ...gespeichert, warnings: result.warnings };
    },
  });
}

const DeleteSchema = z.object({
  periodId: z.string().uuid(),
  clientId: z.string().uuid(),
});

export async function deleteBwaPeriodAction(
  _previous: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  return staffAction({
    guard: { module: 'bwa' },
    run: async ({ ctx, session }) => {
      const parsed = parseFormData(DeleteSchema, formData);
      if (!parsed.ok) return parsed;

      await withTenantContext(ctx, async (tx) => {
        await assertClientAccessTx(tx, session, parsed.data.clientId);
        const before = await tx.bwaPeriod.findFirst({
          where: { id: parsed.data.periodId, clientId: parsed.data.clientId },
        });
        if (!before) throw new ActionError('BWA-Zeitraum nicht gefunden.');
        await tx.bwaPeriod.delete({ where: { id: before.id } });
        await audit(tx, ctx, {
          action: 'bwa.delete',
          resourceType: 'bwa_period',
          resourceId: before.id,
          before: { periodKey: before.periodKey, source: before.source },
        });
      });

      revalidatePath(`/staff/clients/${parsed.data.clientId}/bwa`);
    },
  });
}
