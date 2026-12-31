// Fachkatalog: ACCESS-TENANT-RLS-001
// Ein bcrypt-Hash aus der Zeit vor argon2id wird beim nächsten Passwortschritt
// ersetzt. Gegen echtes PostgreSQL (Trigger auf staff_user, Prüfkette) und mit den
// echten Verfahren im Passwort-Pool; ersetzt ist nur das Limit in Redis.
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { isOutdatedPasswordHash } from '@taxtronik/crypto/password-hash';

const pool = vi.hoisted(() => ({ verglichen: [] as string[] }));
vi.mock('../password-hash-pool', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../password-hash-pool')>();
  return {
    ...echt,
    comparePasswordHash: (password: string, hash: string) => {
      pool.verglichen.push(hash.split('$')[1]!);
      return echt.comparePasswordHash(password, hash);
    },
  };
});
vi.mock('@/server/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/rate-limit')>()),
  checkStaffPasswordAccountLimit: async () => ({ ok: true }),
}));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { authenticateStaffPassword } from '../staff-login';

const PASSWORT = 'Probe-Passwort-2026!';
const BCRYPT = bcrypt.hashSync(PASSWORT, 12);

dbSuite('Passwort-Hash: Erneuerung beim Anmelden', () => {
  let owner!: PrismaClient;
  let tenantId = '';
  let slug = '';

  async function konto(
    daten: { passwordHash?: string; accountKind?: 'FIBU_AUDITOR'; active?: boolean } = {},
  ) {
    return owner.staffUser.create({
      data: {
        tenantId,
        email: `hash-${randomUUID()}@example.test`,
        fullName: 'Person Probe',
        passwordHash: BCRYPT,
        authRevision: 4,
        ...daten,
      },
    });
  }
  const laden = (id: string) => owner.staffUser.findUniqueOrThrow({ where: { id } });
  const anmelden = (email: string, password = PASSWORT) =>
    authenticateStaffPassword({ email, password, tenantSlug: slug, ip: '203.0.113.9' });
  const eintraege = (resourceId: string) =>
    owner.auditLog.findMany({
      where: { tenantId, resourceId, action: 'auth.password_hash.renew' },
    });

  beforeAll(async () => {
    ({ prismaOwner: owner } = await import('@taxtronik/db/owner-client'));
    slug = `hash-${randomUUID()}`;
    tenantId = (await owner.tenant.create({ data: { slug, name: 'Kanzlei Probe' } })).id;
  });
  beforeEach(async () => {
    pool.verglichen.length = 0;
    // Jeder Fall bestimmt selbst, ob es noch alte Hashes gibt.
    await owner.staffUser.updateMany({
      where: { passwordHash: { startsWith: '$2' } },
      data: { active: false },
    });
  });

  it.each([
    ['Konto der Kanzlei', {}],
    ['Prüferkonto', { accountKind: 'FIBU_AUDITOR' as const }],
  ])('%s: neuer Hash, gleiche Revision, ein Prüfeintrag, Ticket passt', async (_art, daten) => {
    const vorher = await konto(daten);

    const schritt = await anmelden(vorher.email);

    const nachher = await laden(vorher.id);
    expect(isOutdatedPasswordHash(nachher.passwordHash)).toBe(false);
    expect(nachher.authRevision).toBe(4);
    // An den Hash im Ergebnis wird das Anmeldeticket gebunden.
    expect(schritt).toMatchObject({ ok: true, account: { passwordHash: nachher.passwordHash } });
    expect(await eintraege(vorher.id)).toHaveLength(1);
    expect(pool.verglichen).toEqual(['argon2id', '2b']);

    // Dasselbe Passwort gilt weiter; ohne alten Hash genügt ein Vergleich.
    pool.verglichen.length = 0;
    await expect(anmelden(vorher.email)).resolves.toMatchObject({ ok: true });
    await expect(anmelden(vorher.email, 'falsch')).resolves.toEqual({ ok: false });
    expect(pool.verglichen).toEqual(['argon2id', 'argon2id']);
    expect((await laden(vorher.id)).passwordHash).toBe(nachher.passwordHash);
    expect(await eintraege(vorher.id)).toHaveLength(1);
  });

  it('falsches Passwort und deaktiviertes Konto erneuern nichts', async () => {
    const aktiv = await konto();
    const inaktiv = await konto({ active: false });
    await expect(anmelden(aktiv.email, 'falsch')).resolves.toEqual({ ok: false });
    await expect(anmelden(inaktiv.email)).resolves.toEqual({ ok: false });
    expect((await laden(aktiv.id)).passwordHash).toBe(BCRYPT);
    expect((await laden(inaktiv.id)).passwordHash).toBe(BCRYPT);
    // Ein deaktiviertes Konto hält den zweiten Vergleich nicht am Leben.
    await owner.staffUser.update({ where: { id: aktiv.id }, data: { active: false } });
    pool.verglichen.length = 0;
    await anmelden(inaktiv.email);
    expect(pool.verglichen).toEqual(['argon2id']);
  });

  // „ß“ zählt zwei Byte: 36 davon füllen aus, was bcrypt auswertet.
  it('über 72 Byte: ein Tippfehler am Ende ersetzt das richtige Passwort nicht', async () => {
    const lang = `${'ß'.repeat(36)}-Ende`;
    const { id, email } = await konto({ passwordHash: bcrypt.hashSync(lang, 4) });
    await expect(anmelden(email, `${'ß'.repeat(36)}-Emde`)).resolves.toMatchObject({ ok: true });
    await expect(anmelden(email, lang)).resolves.toMatchObject({ ok: true });
    expect(isOutdatedPasswordHash((await laden(id)).passwordHash)).toBe(true);

    const genau = await konto({ passwordHash: bcrypt.hashSync('ß'.repeat(36), 4) });
    await expect(anmelden(genau.email, 'ß'.repeat(36))).resolves.toMatchObject({ ok: true });
    expect(isOutdatedPasswordHash((await laden(genau.id)).passwordHash)).toBe(false);
  });

  it('zwei gleichzeitige Anmeldungen: beide gelten für den einen gespeicherten Hash', async () => {
    const vorher = await konto();
    const schritte = await Promise.all([anmelden(vorher.email), anmelden(vorher.email)]);
    const { passwordHash } = await laden(vorher.id);
    expect(isOutdatedPasswordHash(passwordHash)).toBe(false);
    for (const schritt of schritte) {
      expect(schritt).toMatchObject({ ok: true, account: { passwordHash } });
    }
    expect(await eintraege(vorher.id)).toHaveLength(1);
  });
});
