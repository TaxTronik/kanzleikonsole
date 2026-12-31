// Fachkatalog: ACCESS-CLIENT-MODE-001
import type { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadReports } from '../data';

// OPEN-Regel eines Nicht-Admins (Form wie accessibleClientsWhereFor).
const clientAccess = {
  OR: [{ vertraulich: false }, { responsibilities: { some: { staffId: 'staff-1' } } }],
};

type Row = { client_id: string; name: string; minutes: number };

/** Rang-Stapel der Stundenabfrage; alle anderen Raw-Abfragen liefern nichts. */
let batches: Row[][] = [];
const topQueryOffsets: unknown[] = [];
const visibleIds = new Set<string>();

const tx = {
  request: { groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) },
  timeEntry: { aggregate: vi.fn().mockResolvedValue({ _count: { _all: 0 } }) },
  client: {
    // Die Datenbank wertet die Sichtbarkeitsregel aus; das Double liefert die
    // danach verbleibenden Mandanten.
    findMany: vi.fn(async (args: { where: { AND?: [{ id: { in: string[] } }, unknown] } }) =>
      (args.where.AND?.[0].id.in ?? [...visibleIds])
        .filter((id) => visibleIds.has(id))
        .map((id) => ({ id, name: `Name ${id}` })),
    ),
  },
  $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (!strings.join('?').includes('time_entry')) return [];
    topQueryOffsets.push(values.at(-1));
    return batches.shift() ?? [];
  }),
};

const row = (id: string, minutes: number): Row => ({
  client_id: id,
  // Stand vor der Korrektur: das Raw-SQL lieferte den Namen ungefiltert mit.
  name: `Geheim ${id}`,
  minutes,
});

const load = (access: Prisma.ClientWhereInput) =>
  loadReports(tx as unknown as Prisma.TransactionClient, false, access);

describe('Auswertungen — Top-Mandanten nach Stunden', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    batches = [];
    topQueryOffsets.length = 0;
    visibleIds.clear();
  });

  it('nennt keine gesperrten Mandanten und nimmt Namen nur aus der gefilterten Abfrage', async () => {
    batches = [[row('vertraulich', 900), row('offen', 300)]];
    visibleIds.add('offen');

    const reports = await load(clientAccess);

    expect(tx.client.findMany).toHaveBeenCalledWith({
      where: { AND: [{ id: { in: ['vertraulich', 'offen'] } }, clientAccess] },
      select: { id: true, name: true },
    });
    expect(reports.topClientsByHours).toEqual([
      { client_id: 'offen', name: 'Name offen', minutes: 300 },
    ]);
    expect(JSON.stringify(reports)).not.toContain('Geheim');
  });

  it('füllt die Liste aus den nächsten Rängen auf, wenn vordere Ränge gesperrt sind', async () => {
    const first = Array.from({ length: 50 }, (_, i) => row(`m${i}`, 1000 - i));
    const second = Array.from({ length: 6 }, (_, i) => row(`n${i}`, 100 - i));
    batches = [first, second];
    for (const id of ['m48', 'm49', 'n0', 'n1', 'n2', 'n3']) visibleIds.add(id);

    const reports = await load(clientAccess);

    expect(topQueryOffsets).toEqual([0, 50]);
    expect(reports.topClientsByHours.map((c) => c.client_id)).toEqual([
      'm48',
      'm49',
      'n0',
      'n1',
      'n2',
    ]);
  });

  it('schränkt Admin/Partner nicht ein (Regel `{}`) und lädt nur einen Stapel', async () => {
    batches = [Array.from({ length: 50 }, (_, i) => row(`m${i}`, 1000 - i))];
    for (let i = 0; i < 50; i += 1) visibleIds.add(`m${i}`);

    const reports = await load({});

    expect(tx.client.findMany.mock.calls[0]![0].where.AND?.[1]).toEqual({});
    expect(topQueryOffsets).toEqual([0]);
    expect(reports.topClientsByHours.map((c) => c.client_id)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
      'm4',
    ]);
  });
});
