// Speichern gelesener BWA-Perioden: EIN Weg für Addison und DATEV.
//
// Fachkatalog: BWA-IMPORT-MAPPING-001. Vorhandene Perioden (gleicher Schlüssel)
// bleiben unverändert; jede neue Periode schreibt ein Audit-Ereignis.

import type { TxClient } from '@taxtronik/db';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import type { StaffCtx } from '@/server/actions/staff-action';
import type { ParsedBwaPeriod } from './addison-parser';

function pruefePositionsnummern({ label, positions }: ParsedBwaPeriod): void {
  const gesehen = new Set<number>();
  for (const { number } of positions) {
    if (gesehen.has(number)) {
      throw new ActionError(
        `Position ${number} kommt in ${label} mehrfach vor. Es wurde nichts importiert. Bitte die Datei prüfen.`,
      );
    }
    gesehen.add(number);
  }
}

export async function speichereBwaPeriodenTx(
  tx: TxClient,
  { tenantId, staffId, ctx }: Pick<StaffCtx, 'tenantId' | 'staffId' | 'ctx'>,
  input: {
    clientId: string;
    source: 'ADDISON' | 'DATEV';
    fileName: string;
    periods: ParsedBwaPeriod[];
  },
): Promise<{ imported: number; skipped: number }> {
  const { clientId, source, fileName, periods } = input;
  const client = await tx.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) throw new ActionError('Mandant nicht gefunden.');

  let imported = 0;
  let skipped = 0;

  for (const period of periods) {
    const existing = await tx.bwaPeriod.findFirst({
      where: { tenantId, clientId, periodKey: period.periodKey },
      select: { id: true },
    });
    if (existing) {
      skipped++;
      continue;
    }
    pruefePositionsnummern(period);
    const { id } = await tx.bwaPeriod.create({
      data: {
        tenantId,
        clientId,
        periodType: period.type,
        periodKey: period.periodKey,
        fromDate: period.fromDate,
        toDate: period.toDate,
        source,
        sourceRef: fileName,
        importedById: staffId,
        positions: {
          create: period.positions.map(({ number, label, amount, sharePct }) => ({
            number,
            label,
            amount,
            sharePct,
          })),
        },
      },
    });
    await audit(tx, ctx, {
      action: 'bwa.import',
      resourceType: 'bwa_period',
      resourceId: id,
      after: {
        clientId,
        periodKey: period.periodKey,
        source,
        fileName,
        positionCount: period.positions.length,
      },
    });
    imported++;
  }
  return { imported, skipped };
}
