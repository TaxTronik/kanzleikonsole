// Fachkatalog: AUDIT-HASH-CHAIN-001
import { describe, expect, it, vi } from 'vitest';
import { EvidenceService } from '../service';
import { LocalTimestampAdapter } from '../ports/timestamp';

const EINTRAG = {
  id: 42n,
  occurredAt: new Date('2026-07-15T12:00:00.000Z'),
  // So liefert Prisma bytea; `toString('hex')` geht erst mit einem Buffer.
  prevHash: new Uint8Array(32).fill(1),
  thisHash: new Uint8Array(32).fill(2),
};

describe('EvidenceService.record', () => {
  it('nennt der Datenbank nur das Ereignis; Zeit, Vorgänger und Hash kommen von ihr', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([EINTRAG]);
    const [queryRawUnsafe, executeRaw] = [vi.fn(), vi.fn()];
    const ergebnis = await new EvidenceService(new LocalTimestampAdapter()).record(
      { $queryRaw: queryRaw, $queryRawUnsafe: queryRawUnsafe, $executeRaw: executeRaw } as never,
      {
        tenantId: '11111111-1111-4111-8111-111111111111',
        actorType: 'STAFF',
        actorId: '22222222-2222-4222-8222-222222222222',
        action: 'invoice.update',
        resourceType: 'invoice',
        // Wie jsonb und die Prüfung: -0 wird 0, große Zahlen werden Text.
        before: { discount: -0, sizeBytes: 9007199254740993n },
      },
    );

    expect(ergebnis).toEqual({
      ...EINTRAG,
      prevHash: Buffer.alloc(32, 1),
      thisHash: Buffer.alloc(32, 2),
    });
    expect(queryRaw).toHaveBeenCalledOnce();
    expect(queryRawUnsafe).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
    const [sql, ...werte] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('FROM app.audit_record(');
    expect(werte).toEqual([
      '11111111-1111-4111-8111-111111111111',
      'STAFF',
      '22222222-2222-4222-8222-222222222222',
      'invoice.update',
      'invoice',
      null,
      '{"discount":0,"sizeBytes":"9007199254740993"}',
      null,
      null,
      null,
    ]);
  });
});
