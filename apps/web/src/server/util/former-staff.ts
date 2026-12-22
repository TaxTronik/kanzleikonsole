import type { TxClient } from '@taxtronik/db';

interface StaffOption {
  id: string;
  fullName: string;
}

/**
 * Namen gespeicherter Personen, die in der Auswahlliste fehlen, weil sie
 * deaktiviert sind. Ohne sie wirkt ein zugewiesener Vorgang wie ein
 * unzugewiesener. Stehen alle in der Auswahl, entfällt die Abfrage.
 */
export async function loadFormerStaffTx(
  tx: TxClient,
  referencedIds: ReadonlyArray<string | null>,
  options: ReadonlyArray<StaffOption>,
): Promise<StaffOption[]> {
  const selectable = new Set(options.map((staff) => staff.id));
  const missing = new Set(
    referencedIds.filter((id): id is string => id !== null && !selectable.has(id)),
  );
  if (missing.size === 0) return [];
  return tx.staffUser.findMany({
    where: { id: { in: [...missing] } },
    select: { id: true, fullName: true },
  });
}
