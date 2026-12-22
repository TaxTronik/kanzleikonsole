// Fachkatalog: ACCESS-CLIENT-MODE-001
// Zwischenspeicher der Dokumentzahl: je Person und Sichtbarkeitsregel, zehn Minuten.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TxClient } from '@taxtronik/db';
import {
  DOCUMENT_COUNT_TTL_MS,
  resetDocumentCountCache,
  visibleDocumentCountTx,
} from '../document-count';

const JETZT = Date.UTC(2026, 11, 22, 8);
const REGEL = { OR: [{ vertraulich: false }] };
const count = vi.fn();
const tx = { document: { count } } as unknown as TxClient;

describe('visibleDocumentCountTx', () => {
  beforeEach(() => {
    resetDocumentCountCache();
    count.mockReset().mockResolvedValueOnce(10).mockResolvedValueOnce(20).mockResolvedValue(30);
  });

  it('zählt innerhalb von zehn Minuten nur einmal und danach neu', async () => {
    const person = { tenantId: 't', staffId: 'a', clientAccess: REGEL };
    expect(await visibleDocumentCountTx(tx, person, JETZT)).toBe(10);
    expect(await visibleDocumentCountTx(tx, person, JETZT + DOCUMENT_COUNT_TTL_MS - 1)).toBe(10);
    expect(count).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledWith({
      where: { deletedAt: null, OR: [{ clientId: null }, { client: REGEL }] },
    });
    expect(await visibleDocumentCountTx(tx, person, JETZT + DOCUMENT_COUNT_TTL_MS)).toBe(20);
    expect(count).toHaveBeenCalledTimes(2);
  });

  it('teilt die Zahl weder zwischen Personen, Kanzleien noch Sichtbarkeitsregeln', async () => {
    const person = { tenantId: 't', staffId: 'a', clientAccess: REGEL };
    await visibleDocumentCountTx(tx, person, JETZT);
    await visibleDocumentCountTx(tx, { ...person, staffId: 'b' }, JETZT);
    await visibleDocumentCountTx(tx, { ...person, tenantId: 'u' }, JETZT);
    await visibleDocumentCountTx(tx, { ...person, clientAccess: {} }, JETZT);
    expect(count).toHaveBeenCalledTimes(4);
    expect(count).toHaveBeenLastCalledWith({ where: { deletedAt: null } });
  });

  it('merkt sich nach einem Datenbankfehler nichts', async () => {
    count.mockReset().mockRejectedValueOnce(new Error('weg')).mockResolvedValue(7);
    const person = { tenantId: 't', staffId: 'a' };
    await expect(visibleDocumentCountTx(tx, person, JETZT)).rejects.toThrow('weg');
    expect(await visibleDocumentCountTx(tx, person, JETZT)).toBe(7);
  });
});
