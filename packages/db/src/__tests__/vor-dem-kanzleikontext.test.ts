// =============================================================================
// Funktionen vor dem Kanzleikontext: Anmeldung, Anmeldeseite, Rückruf, Lizenz
// Fachkatalog: ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001
//
// Sie lesen mit Rechten ihres Eigentümers, bevor die Kanzlei feststeht. Geprüft
// wird, was ein Aufrufer mit der App-Rolle daraus höchstens erfährt: zu genau
// einem Schlüssel eine Zeile, keine Muster, keine Liste, keine Geheimnisse.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma as app } from '../client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { PrismaClient } from '../prisma-client';
import {
  EMPTY_CONTEXT_TENANT_ID,
  withEmptyContext,
  withSystemContext,
  withTenantContext,
  type TxClient,
} from '../tenant-context';
import { dbAbgewiesen } from '../testing/db-fehler';

const owner = new PrismaClient({
  adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
});

type Zeile = Record<string, unknown>;

/** Je Funktion ein gültiger Aufruf; `leer`: nur ohne Kanzlei und Person im Kontext. */
const FUNKTIONEN = [
  { signatur: 'app.tenant_id_for_slug(text)', leer: true },
  { signatur: 'app.staff_login_account(text,text)', leer: true },
  { signatur: 'app.staff_bcrypt_in_use()', leer: true },
  { signatur: 'app.staff_webauthn_login_lookup(text)', leer: true },
  { signatur: 'app.login_page_settings(text)', leer: true },
  { signatur: 'app.installation_tenant_slug()', leer: true },
  { signatur: 'app.n8n_callback_connection(uuid)', leer: true },
  { signatur: 'app.is_only_tenant()', leer: false },
  { signatur: 'app.fido_mds_claim_policy(bigint,text)', leer: false },
  { signatur: 'app.fido_mds_state()', leer: false },
  { signatur: 'app.fido_mds_entries(bigint,text[])', leer: false },
] as const;

describe('Funktionen vor dem Kanzleikontext', () => {
  const lauf = randomUUID().slice(0, 8);
  const slug = `vor-${lauf}-a`;
  const andererSlug = `vor-${lauf}-b`;
  const email = `Person_${lauf}@example.test`;
  const schluessel = `probe-schluessel-${lauf}`;
  const keyId = randomUUID();
  let kanzlei = '';
  let andere = '';
  let leitung = '';
  let mitarbeiter = '';
  let pruefer = '';
  let inaktiv = '';

  const leer = (sql: string, ...werte: unknown[]) =>
    withEmptyContext((tx) => tx.$queryRawUnsafe<Zeile[]>(sql, ...werte));
  const konto = (p_slug: unknown, p_email: unknown) =>
    leer('SELECT * FROM app.staff_login_account($1::text, $2::text)', p_slug, p_email);

  beforeAll(async () => {
    const [rolle] = await app.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_app');
    const neueKanzlei = async (name: string, kennung: string) =>
      (await owner.tenant.create({ data: { slug: kennung, name } })).id;
    const person = async (tenantId: string, adresse: string, daten: object = {}) =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: adresse,
            fullName: 'Person Probe',
            passwordHash: '$argon2id$probe',
            ...daten,
          },
        })
      ).id;
    kanzlei = await neueKanzlei('Kanzlei Beispiel', slug);
    andere = await neueKanzlei('Kanzlei Muster', andererSlug);
    const rolleVon = (role: 'ADMIN' | 'EMPLOYEE') => ({ roles: { create: { role } } });
    leitung = await person(kanzlei, `leitung-${lauf}@example.test`, rolleVon('ADMIN'));
    mitarbeiter = await person(kanzlei, email, { ...rolleVon('EMPLOYEE'), authRevision: 3 });
    // Dieselbe Adresse in der anderen Kanzlei: Der Name der Kanzlei entscheidet.
    await person(andere, email, rolleVon('EMPLOYEE'));
    pruefer = await person(kanzlei, `pruefer-${lauf}@example.test`, {
      accountKind: 'FIBU_AUDITOR',
    });
    inaktiv = await person(kanzlei, `inaktiv-${lauf}@example.test`, { active: false });
    await owner.staffWebAuthnCredential.create({
      data: {
        tenantId: kanzlei,
        staffUserId: inaktiv,
        credentialId: schluessel,
        publicKey: new Uint8Array([1]),
        signCount: 0n,
        webauthnUserId: Buffer.from(inaktiv).toString('base64url'),
        transports: ['usb'],
        deviceType: 'singleDevice',
        attestationVerifiedAt: new Date(),
        attestationFormat: 'packed',
        label: 'Probe',
      },
    });
    await owner.tenantSetting.createMany({
      data: [
        { tenantId: kanzlei, key: 'branding', value: { displayName: 'Beispiel' } },
        { tenantId: kanzlei, key: 'legal', value: { imprintUrl: 'https://example.test/i' } },
        { tenantId: kanzlei, key: 'smtp', value: { password: 'geheim' } },
      ],
    });
    await owner.n8nConnection.create({
      data: {
        tenantId: kanzlei,
        name: 'Probe',
        callbackKeyId: keyId,
        callbackTokenHash: 'f'.repeat(64),
        callbackScopes: ['requests:read'],
        signingSecretEncrypted: 'enc:v2:geheim',
      },
    });
  });
  afterAll(() => Promise.all([owner.$disconnect(), app.$disconnect()]));

  it('führen App- und Eigentümerrolle aus, das Portal nur seine Anmeldeseite; der Baustein gehört niemandem', async () => {
    const rechte = await owner.$queryRaw<Array<{ name: string; rechte: string[] | null }>>`
      SELECT p.oid::regprocedure::text AS name,
             ARRAY(SELECT COALESCE(r.rolname, 'PUBLIC')::text
                     FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                     LEFT JOIN pg_roles r ON r.oid = a.grantee
                    WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner
                    ORDER BY 1) AS rechte
        FROM pg_proc p
       WHERE p.oid::regprocedure::text = ANY (${[
         'app.assert_empty_context()',
         ...FUNKTIONEN.map(({ signatur }) => signatur),
       ]})`;
    expect(rechte.map(({ name }) => name).sort()).toEqual(
      ['app.assert_empty_context()', ...FUNKTIONEN.map(({ signatur }) => signatur)].sort(),
    );
    for (const { name, rechte: rollen } of rechte) {
      const eigentuemer = await owner.$queryRaw<Array<{ name: string }>>`
        SELECT pg_get_userbyid(proowner)::text AS name FROM pg_proc
         WHERE oid = ${name}::regprocedure`;
      expect(rollen, name).toEqual(
        name === 'app.assert_empty_context()'
          ? []
          : [
              'taxtronik_app',
              'taxtronik_owner',
              ...(name === 'app.login_page_settings(text)' ? ['taxtronik_portal'] : []),
            ].filter((r) => r !== eigentuemer[0]?.name),
      );
    }
  });

  it.each(FUNKTIONEN.filter(({ leer: nurLeer }) => nurLeer).map(({ signatur }) => signatur))(
    '%s weist jeden anderen Kontext ab, auch den fehlenden',
    async (signatur) => {
      const argumente = signatur
        .slice(signatur.indexOf('(') + 1, -1)
        .split(',')
        .filter(Boolean)
        .map((typ) => `NULL::${typ}`);
      const sql = `SELECT * FROM ${signatur.slice(0, signatur.indexOf('('))}(${argumente.join(', ')})`;
      const rufe = (tx: Pick<TxClient, '$queryRawUnsafe'>) => tx.$queryRawUnsafe(sql);
      const verweigert = { sqlState: '42501', meldung: 'Nur ohne Kanzlei und Person im Kontext' };
      for (const actorId of [leitung, mitarbeiter, pruefer])
        await dbAbgewiesen(
          withTenantContext({ tenantId: kanzlei, actorId, actorType: 'STAFF' }, rufe),
          verweigert,
        );
      await dbAbgewiesen(withSystemContext(kanzlei, rufe), verweigert);
      // Person ohne Kanzlei und ein vergessener Kontext gelten nicht als leer.
      await dbAbgewiesen(
        withTenantContext(
          { tenantId: EMPTY_CONTEXT_TENANT_ID, actorId: mitarbeiter, actorType: 'STAFF' },
          rufe,
        ),
        verweigert,
      );
      await dbAbgewiesen(rufe(app), { sqlState: '42501' });
      await expect(withEmptyContext(rufe)).resolves.toBeDefined();
    },
  );

  it('der leere Kontext sieht unter RLS weder Kanzleien noch Konten', async () => {
    const zeilen = await withEmptyContext(async (tx) => [
      await tx.staffUser.count(),
      await tx.staffWebAuthnCredential.count(),
      await tx.tenantSetting.count(),
      await tx.n8nConnection.count(),
      await tx.tenant.count(),
    ]);
    expect(zeilen).toEqual([0, 0, 0, 0, 0]);
  });

  describe('Konto zur Anmeldung', () => {
    it('liefert genau ein Konto der genannten Kanzlei, Adresse ohne Groß und Klein', async () => {
      const [zeile, ...weitere] = await konto(slug, email.toLowerCase());
      expect(weitere).toEqual([]);
      expect(zeile).toEqual({
        id: mitarbeiter,
        tenant_id: kanzlei,
        email,
        password_hash: '$argon2id$probe',
        active: true,
        locked_until: null,
        hardware_only_enabled_at: null,
        auth_revision: 3,
      });
      expect((await konto(andererSlug, email))[0]).toMatchObject({ tenant_id: andere });
    });

    it.each([
      ['unbekannte Kanzlei', () => [`${slug}-x`, email]],
      ['unbekannte Adresse', () => [slug, `niemand-${lauf}@example.test`]],
      ['Konto einer anderen Kanzlei', () => [andererSlug, `leitung-${lauf}@example.test`]],
      ['Muster statt Adresse', () => [slug, '%']],
      // Der Unterstrich der Adresse ist ein Zeichen, kein Platzhalter.
      ['Platzhalter in der Adresse', () => [slug, email.replace('Person', 'P_rson')]],
      ['Muster statt Kanzlei', () => [`vor-${lauf}-_`, email]],
      ['Kanzleiname in anderer Schreibung', () => [slug.toUpperCase(), email]],
      ['leere Werte', () => ['', '']],
      ['NULL als Kanzlei', () => [null, email]],
      ['NULL als Adresse', () => [slug, null]],
      ['beides NULL', () => [null, null]],
    ])('%s: keine Zeile', async (_fall, werte) => {
      const [p_slug, p_email] = werte();
      expect(await konto(p_slug, p_email)).toEqual([]);
    });

    it('liefert auch gesperrte Konten, damit jede Ablehnung denselben Weg nimmt', async () => {
      expect(await konto(slug, `inaktiv-${lauf}@example.test`)).toMatchObject([
        { id: inaktiv, active: false },
      ]);
      expect(await konto(slug, `pruefer-${lauf}@example.test`)).toMatchObject([{ id: pruefer }]);
    });
  });

  it('nennt alte Passwort-Hashes nur als Ja oder Nein, ohne abgeschaltete Konten', async () => {
    const [vorhanden] = await owner.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM staff_user
       WHERE active AND hardware_only_enabled_at IS NULL AND password_hash LIKE '$2%'`;
    const inUse = () => leer('SELECT app.staff_bcrypt_in_use() AS "inUse"');
    expect(await inUse()).toEqual([{ inUse: vorhanden!.n > 0n }]);
    await owner.staffUser.updateMany({
      where: { passwordHash: { startsWith: '$2' } },
      data: { passwordHash: '$argon2id$probe' },
    });
    expect(await inUse()).toEqual([{ inUse: false }]);
    const alt = '$2b$12$probe';
    await owner.staffUser.update({ where: { id: inaktiv }, data: { passwordHash: alt } });
    expect(await inUse()).toEqual([{ inUse: false }]);
    // Prüferkonten melden sich mit Passwort an und zählen mit.
    await owner.staffUser.update({ where: { id: pruefer }, data: { passwordHash: alt } });
    expect(await inUse()).toEqual([{ inUse: true }]);
    // Zwei echte Schlüssel verlangt nur der Trigger, nicht die Funktion.
    await owner.$transaction([
      owner.$executeRaw`SET LOCAL session_replication_role = replica`,
      owner.staffUser.update({
        where: { id: pruefer },
        data: { hardwareOnlyEnabledAt: new Date() },
      }),
    ]);
    expect(await inUse()).toEqual([{ inUse: false }]);
  });

  it('nennt zu einer Schlüsselkennung nur Kanzlei und Konto, auch zu einem inaktiven', async () => {
    const suche = (id: string | null) =>
      leer('SELECT * FROM app.staff_webauthn_login_lookup($1::text)', id);
    expect(await suche(schluessel)).toEqual([{ tenant_id: kanzlei, staff_user_id: inaktiv }]);
    for (const id of ['%', schluessel.toUpperCase(), schluessel.slice(0, -1), '', null])
      expect(await suche(id)).toEqual([]);
  });

  it('Anmeldeseite: Name, Branding und Pflichtlinks, keine andere Einstellung', async () => {
    const seite = (name: string | null) =>
      leer('SELECT * FROM app.login_page_settings($1::text)', name);
    expect(await seite(slug)).toEqual([
      {
        tenant_name: 'Kanzlei Beispiel',
        branding: { displayName: 'Beispiel' },
        legal: { imprintUrl: 'https://example.test/i' },
      },
    ]);
    expect(await seite(andererSlug)).toEqual([
      { tenant_name: 'Kanzlei Muster', branding: null, legal: null },
    ]);
    for (const name of [`${slug}-x`, 'vor-%', '', null]) expect(await seite(name)).toEqual([]);
  });

  it('Rückruf von n8n: Verbindung nur zur genauen Kennung, ohne Signaturgeheimnis', async () => {
    const suche = (id: string | null) =>
      leer('SELECT * FROM app.n8n_callback_connection($1::uuid)', id);
    const [zeile] = await suche(keyId);
    expect(zeile).toEqual({
      id: expect.any(String),
      tenant_id: kanzlei,
      enabled: true,
      callback_token_hash: 'f'.repeat(64),
      callback_scopes: ['requests:read'],
    });
    expect(await suche(randomUUID())).toEqual([]);
    expect(await suche(null)).toEqual([]);
  });

  it('Lizenz: Name der ältesten Kanzlei, Zeitgleichheit entscheidet die Kennung', async () => {
    const [aelteste] = await owner.tenant.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 1,
    });
    expect(await leer('SELECT app.installation_tenant_slug() AS slug')).toEqual([
      { slug: aelteste!.slug },
    ]);
    const frueh = new Date('2001-01-01T00:00:00Z');
    for (const id of [kanzlei, andere])
      await owner.tenant.update({ where: { id }, data: { createdAt: frueh } });
    expect(await leer('SELECT app.installation_tenant_slug() AS slug')).toEqual([
      { slug: kanzlei < andere ? slug : andererSlug },
    ]);
  });

  it('einzige Kanzlei: nur die Leitung erfährt es, und nur, wenn es stimmt', async () => {
    const einzige = async (tenantId: string, actorId: string | null) => {
      const [zeile] = await withTenantContext(
        { tenantId, actorId, actorType: 'STAFF' },
        (tx) => tx.$queryRaw<Array<{ only: boolean }>>`SELECT app.is_only_tenant() AS only`,
      );
      return zeile!.only;
    };
    expect(await einzige(kanzlei, leitung)).toBe(false);
    const zurueck = new Error('zurück');
    // Nur in dieser Transaktion ist die Kanzlei allein.
    await expect(
      owner.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await tx.$executeRaw`DELETE FROM tenant WHERE id <> ${kanzlei}::uuid`;
        await tx.$executeRaw`SET LOCAL session_replication_role = origin`;
        await tx.$executeRaw`SET LOCAL ROLE taxtronik_app`;
        const als = async (tenantId: string, actorId: string, actorType: string) => {
          await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
            set_config('app.current_actor_id', ${actorId}, true),
            set_config('app.current_actor_type', ${actorType}, true)`;
          const [zeile] = await tx.$queryRaw<Array<{ only: boolean }>>`
            SELECT app.is_only_tenant() AS only`;
          return zeile!.only;
        };
        expect(await als(kanzlei, leitung, 'STAFF')).toBe(true);
        expect(await als(kanzlei, mitarbeiter, 'STAFF')).toBe(false);
        expect(await als(kanzlei, pruefer, 'STAFF')).toBe(false);
        expect(await als(kanzlei, inaktiv, 'STAFF')).toBe(false);
        // Eine erfundene Kanzlei ist nicht die einzige.
        expect(await als(andere, '', 'SYSTEM')).toBe(false);
        expect(await als(EMPTY_CONTEXT_TENANT_ID, '', 'STAFF')).toBe(false);
        throw zurueck;
      }),
    ).rejects.toBe(zurueck);
  });
});
