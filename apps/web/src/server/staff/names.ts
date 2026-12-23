import type { TxClient } from '@taxtronik/db';

/** Namen zu Kennungen von Mitarbeitenden. Unbekannte Kennungen fehlen in der Zuordnung. */
export async function staffNamesTx(
  tx: TxClient,
  ids: ReadonlyArray<string | null>,
): Promise<Map<string, string>> {
  const staff = await tx.staffUser.findMany({
    where: { id: { in: [...new Set(ids.filter((id) => id !== null))] } },
    select: { id: true, fullName: true },
  });
  return new Map(staff.map((s) => [s.id, s.fullName]));
}
