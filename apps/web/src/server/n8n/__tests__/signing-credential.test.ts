import { describe, expect, it, vi } from 'vitest';
import type { N8nApiClient } from '../client';
import {
  ensureN8nSigningCredential,
  managedSigningCredentialName,
  syncN8nSigningCredential,
} from '../signing-credential';

const CONNECTION = '00000000-0000-4000-8000-0000000000c1';
const NAME = managedSigningCredentialName(CONNECTION);

function client(existing: Array<{ id: string; name: string; type: string }> = []) {
  return {
    listCredentials: vi.fn().mockResolvedValue(existing),
    createCredential: vi.fn(async (input: { name: string; type: string }) => ({
      id: 'neu',
      name: input.name,
      type: input.type,
    })),
    updateCredential: vi.fn(async (id: string, input: { name: string; type: string }) => ({
      id,
      name: input.name,
      type: input.type,
    })),
  };
}
const asClient = (fake: ReturnType<typeof client>) => fake as unknown as N8nApiClient;

describe('verwaltetes Signatur-Credential', () => {
  it('legt das Crypto-Credential mit dem Secret an, wenn es noch fehlt', async () => {
    const fake = client([{ id: 'x', name: 'Eigenes Crypto', type: 'crypto' }]);
    const result = await ensureN8nSigningCredential(asClient(fake), CONNECTION, 'geheim');

    expect(result).toEqual({
      binding: { id: 'neu', name: NAME, type: 'crypto' },
      outcome: 'created',
    });
    expect(fake.createCredential).toHaveBeenCalledWith({
      name: NAME,
      type: 'crypto',
      data: { hmacSecret: 'geheim' },
    });
    expect(fake.updateCredential).not.toHaveBeenCalled();
  });

  it('aktualisiert ein früher angelegtes Credential statt ein zweites anzulegen', async () => {
    const fake = client([{ id: 'alt', name: NAME, type: 'crypto' }]);
    const result = await ensureN8nSigningCredential(asClient(fake), CONNECTION, 'neu-geheim');

    expect(result.outcome).toBe('updated');
    expect(result.binding).toEqual({ id: 'alt', name: NAME, type: 'crypto' });
    expect(fake.updateCredential).toHaveBeenCalledWith('alt', {
      name: NAME,
      type: 'crypto',
      data: { hmacSecret: 'neu-geheim' },
    });
    expect(fake.createCredential).not.toHaveBeenCalled();
  });

  it('meldet fehlende Rechte als Hinweis, ohne das Secret preiszugeben', async () => {
    const fake = client();
    fake.listCredentials.mockRejectedValue(new Error('403 geheim'));
    const result = await ensureN8nSigningCredential(asClient(fake), CONNECTION, 'geheim');

    expect(result).toMatchObject({ binding: null, outcome: 'failed' });
    expect(result.warning).toContain('Crypto-Credential');
    expect(result.warning).not.toContain('geheim');
  });

  it('legt ohne Secret oder Verbindung nichts an', async () => {
    const fake = client();
    expect((await ensureN8nSigningCredential(asClient(fake), CONNECTION, '')).outcome).toBe(
      'skipped',
    );
    expect((await ensureN8nSigningCredential(asClient(fake), null, 'geheim')).outcome).toBe(
      'skipped',
    );
    expect(fake.listCredentials).not.toHaveBeenCalled();
  });

  it('zieht nach einem Secret-Wechsel nur das eigene Credential nach', async () => {
    const own = client([{ id: 'alt', name: NAME, type: 'crypto' }]);
    await expect(syncN8nSigningCredential(asClient(own), CONNECTION, 'neu')).resolves.toBe(
      'updated',
    );
    expect(own.updateCredential).toHaveBeenCalledWith('alt', {
      name: NAME,
      type: 'crypto',
      data: { hmacSecret: 'neu' },
    });

    const foreign = client([{ id: 'x', name: 'Eigenes Crypto', type: 'crypto' }]);
    await expect(syncN8nSigningCredential(asClient(foreign), CONNECTION, 'neu')).resolves.toBe(
      'absent',
    );
    expect(foreign.updateCredential).not.toHaveBeenCalled();
    expect(foreign.createCredential).not.toHaveBeenCalled();

    const broken = client([{ id: 'alt', name: NAME, type: 'crypto' }]);
    broken.updateCredential.mockRejectedValue(new Error('500'));
    await expect(syncN8nSigningCredential(asClient(broken), CONNECTION, 'neu')).resolves.toBe(
      'failed',
    );
  });
});
