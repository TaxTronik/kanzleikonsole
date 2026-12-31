// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Lizenz ist an die älteste Kanzlei der Installation gebunden. Scheitert deren Abfrage,
// entfällt die Prüfung mit einem Logeintrag. Deshalb zählt hier auch, dass keiner entsteht.
import { randomUUID } from 'node:crypto';
import { exportSPKI, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

const h = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: h.warn, info: vi.fn() } }));

import { prismaOwner as owner } from '@taxtronik/db/owner-client';

dbSuite('Lizenzbindung an die Installation (PostgreSQL)', () => {
  const zweite = `lizenz-${randomUUID()}`;
  let aelteste = '';
  let privateKey: CryptoKey;

  /** Je Aufruf ein frisches Modul, weil es das Ergebnis eine Stunde behält. */
  const pruefen = async (tenantSlug: string) => {
    vi.resetModules();
    vi.stubEnv(
      'LICENSE_KEY',
      await new SignJWT({ kanzleiName: 'Kanzlei Beispiel' })
        .setProtectedHeader({ alg: 'EdDSA' })
        .setSubject(tenantSlug)
        .setExpirationTime('1h')
        .sign(privateKey),
    );
    return (await import('../state')).getLicenseInfo();
  };

  beforeAll(async () => {
    const paar = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    privateKey = paar.privateKey;
    vi.stubEnv('LICENSE_PUBLIC_KEY', await exportSPKI(paar.publicKey));
    await owner.tenant.create({ data: { slug: `lizenz-${randomUUID()}`, name: 'Kanzlei Probe' } });
    await owner.tenant.create({ data: { slug: zweite, name: 'Kanzlei Muster' } });
    aelteste = (
      await owner.tenant.findFirstOrThrow({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    ).slug;
  });
  beforeEach(() => h.warn.mockClear());
  afterEach(() => expect(h.warn).not.toHaveBeenCalled());
  afterAll(async () => {
    vi.unstubAllEnvs();
    await owner.$disconnect();
  });

  it('gilt für die älteste Kanzlei', async () => {
    await expect(pruefen(aelteste)).resolves.toMatchObject({
      status: 'VALID',
      tenantSlug: aelteste,
    });
  });

  it.each([
    ['einer jüngeren Kanzlei dieser Installation', zweite],
    ['einer fremden Installation', 'kanzlei-anderswo'],
  ])('weist die Lizenz %s ab', async (_fall, slug) => {
    await expect(pruefen(slug)).resolves.toMatchObject({
      status: 'INVALID',
      message: 'Lizenz gehört zu einer anderen Installation.',
      errorDetail: `sub=${slug}, install=${aelteste}`,
    });
  });
});
