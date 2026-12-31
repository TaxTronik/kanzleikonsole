// =============================================================================
// Fachkatalog: ACCESS-INTERNAL-DOCUMENT-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Vertrauliche Dokumente ohne Mandant gegen PostgreSQL mit der App-Rolle: Lesen,
// Ändern, Quittieren und Kennzeichnen nur für aktive Admins und Partner der Kanzlei
// und das System. Ohne Kennzeichen bleibt ein Kanzleidokument für alle Personen der
// Kanzlei sichtbar.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import type { TxClient } from '../tenant-context';
import { dbAbgewiesen } from '../testing/db-fehler';

const hasDatabase = Boolean(process.env['DATABASE_URL'] && process.env['DATABASE_APP_URL']);
if (process.env['CI'] === 'true' && !hasDatabase) {
  throw new Error('Vertrauliche Kanzleidokumente brauchen DATABASE_URL und DATABASE_APP_URL.');
}

const verbindung = (url: string | undefined) =>
  new PrismaClient({ adapter: createPostgresAdapter(optionalDatabaseUrl(url)) });
const owner = verbindung(process.env['DATABASE_URL']);
const app = verbindung(process.env['DATABASE_APP_URL']);

afterAll(async () => {
  await Promise.all([owner.$disconnect(), app.$disconnect()]);
});

const LEITUNG = ['admin', 'partner'];
const UEBRIGE = ['mitarbeit', 'alleRechte'];
const OHNE_ZUGANG = ['inaktiv', 'andereKanzlei'];

describe.skipIf(!hasDatabase)('Vertrauliche Dokumente ohne Mandant', () => {
  let tenantId!: string;
  let vertraulich!: string;
  let offen!: string;
  const person: Record<string, string> = {};

  const als = <T>(
    actorId: string | null,
    actorType: string | null,
    fn: (tx: TxClient) => Promise<T>,
  ): Promise<T> =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_tenant_id', ${tenantId}, true),
               set_config('app.current_actor_id', ${actorId ?? ''}, true),
               set_config('app.current_actor_type', ${actorType ?? ''}, true)
      `;
      return fn(tx);
    });
  const angaben = (kennzeichen: boolean) => ({
    tenantId,
    title: 'Protokoll',
    classification: 'STAFF_PRIVATE' as const,
    mimeType: 'application/pdf',
    vertraulich: kennzeichen,
  });
  const dokument = async (kennzeichen: boolean) => {
    const { id } = await owner.document.create({
      data: {
        ...angaben(kennzeichen),
        versions: {
          create: {
            versionNo: 1,
            storageBucket: 'general',
            storageKey: `tenants/${tenantId}/none/${randomUUID()}`,
            sha256: Buffer.alloc(32, 1),
            sizeBytes: 1n,
            immutable: false,
            scanStatus: 'CLEAN',
            scanCompletedAt: new Date(),
            createdById: person['admin']!,
          },
        },
      },
      select: { id: true },
    });
    return id;
  };
  const sichtbar = (actorId: string | null, actorType: string | null) =>
    als(actorId, actorType, async (tx) => {
      const ids = { in: [vertraulich, offen] };
      const dokumente = await tx.document.findMany({ where: { id: ids }, select: { id: true } });
      const versionen = await tx.documentVersion.findMany({ where: { documentId: ids } });
      const namen = (liste: string[]) =>
        liste.map((id) => (id === vertraulich ? 'vertraulich' : 'offen')).sort();
      // Die Dateiversionen folgen dem Dokument.
      expect(namen(versionen.map((v) => v.documentId))).toEqual(namen(dokumente.map((d) => d.id)));
      return namen(dokumente.map((d) => d.id));
    });
  const kennzeichnen = (name: string, id: string, wert: boolean) =>
    als(person[name]!, 'STAFF', (tx) =>
      tx.document.updateMany({ where: { id }, data: { vertraulich: wert } }),
    );

  beforeAll(async () => {
    const kanzlei = async () =>
      (
        await owner.tenant.create({
          data: { slug: `intern-${randomUUID()}`, name: 'Kanzlei Beispiel' },
        })
      ).id;
    tenantId = await kanzlei();
    const andere = await kanzlei();
    const anlegen = async (
      name: string,
      role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE',
      { active = true, tenant = tenantId } = {},
    ) => {
      person[name] = (
        await owner.staffUser.create({
          data: {
            tenantId: tenant,
            email: `${name}-${randomUUID()}@example.test`,
            fullName: 'Max Beispiel',
            passwordHash: 'x',
            active,
            roles: { create: { role } },
          },
        })
      ).id;
    };
    await anlegen('admin', 'ADMIN');
    await anlegen('partner', 'PARTNER');
    await anlegen('mitarbeit', 'EMPLOYEE');
    await anlegen('alleRechte', 'EMPLOYEE');
    await anlegen('inaktiv', 'ADMIN', { active: false });
    await anlegen('andereKanzlei', 'ADMIN', { tenant: andere });
    // Einzelrechte ersetzen die Rolle nicht.
    await owner.$executeRaw`
      INSERT INTO staff_permission (staff_user_id, permission)
      SELECT ${person['alleRechte']}::uuid, unnest(enum_range(NULL::staff_permission_name))`;
  });
  beforeEach(async () => {
    [vertraulich, offen] = [await dokument(true), await dokument(false)];
  });

  it('zeigt sie Admin, Partner und dem System', async () => {
    for (const name of LEITUNG) {
      expect(await sichtbar(person[name]!, 'STAFF'), name).toEqual(['offen', 'vertraulich']);
    }
    expect(await sichtbar(null, 'SYSTEM')).toEqual(['offen', 'vertraulich']);
  });

  it('verbirgt sie vor allen übrigen, auch mit sämtlichen Einzelrechten', async () => {
    for (const name of UEBRIGE) {
      expect(await sichtbar(person[name]!, 'STAFF'), name).toEqual(['offen']);
    }
    // Kanzleidokumente sehen nur aktive Mitarbeitende der Kanzlei.
    for (const name of OHNE_ZUGANG) {
      expect(await sichtbar(person[name]!, 'STAFF'), name).toEqual([]);
    }
    expect(await sichtbar(null, 'STAFF')).toEqual([]);
    expect(await sichtbar(person['admin']!, 'CLIENT_CONTACT')).toEqual([]);
    expect(await sichtbar(null, null)).toEqual([]);
  });

  it('lässt nur Admin und Partner quittieren, kennzeichnen und vertraulich anlegen', async () => {
    const quittieren = (name: string) =>
      als(person[name]!, 'STAFF', (tx) =>
        tx.document.updateMany({
          where: { id: vertraulich },
          data: { acknowledgedAt: new Date(), acknowledgedByStaff: person[name]! },
        }),
      );
    const anlegen = (name: string) =>
      als(person[name]!, 'STAFF', (tx) =>
        tx.document.create({ data: angaben(true), select: { id: true } }),
      );
    for (const name of UEBRIGE) {
      expect((await quittieren(name)).count, name).toBe(0);
      expect((await kennzeichnen(name, vertraulich, false)).count, name).toBe(0);
      await dbAbgewiesen(kennzeichnen(name, offen, true), { sqlState: '42501' });
      await dbAbgewiesen(anlegen(name), { sqlState: '42501' });
    }
    for (const name of OHNE_ZUGANG) {
      expect((await quittieren(name)).count, name).toBe(0);
      expect((await kennzeichnen(name, offen, true)).count, name).toBe(0);
      await dbAbgewiesen(anlegen(name), { sqlState: '42501' });
    }
    for (const name of LEITUNG) {
      expect((await quittieren(name)).count, name).toBe(1);
      expect((await kennzeichnen(name, offen, true)).count, name).toBe(1);
      expect(await sichtbar(person['mitarbeit']!, 'STAFF'), name).toEqual([]);
      expect((await kennzeichnen(name, offen, false)).count, name).toBe(1);
      expect(await sichtbar(person['mitarbeit']!, 'STAFF'), name).toEqual(['offen']);
      await expect(anlegen(name), name).resolves.toEqual({ id: expect.any(String) });
    }
  });

  it('lässt das Kennzeichen am Mandanten und am Anhang eines Vorgangs nicht zu', async () => {
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
      select: { id: true },
    });
    const { id: reminderId } = await owner.clientReminder.create({
      data: {
        tenantId,
        dueDate: new Date('2027-01-15'),
        subject: 'Interne Aufgabe',
        createdByStaff: person['mitarbeit']!,
      },
      select: { id: true },
    });
    const bezuege = [
      { clientId },
      { reminderId },
      { workflowItemId: randomUUID() },
      { analysisId: randomUUID() },
    ];
    for (const bezug of bezuege) {
      await dbAbgewiesen(owner.document.update({ where: { id: vertraulich }, data: bezug }), {
        sqlState: '23514',
        meldung: 'document_vertraulich_only_internal',
      });
    }
  });

  it('zeigt den Hinweis auf ein solches Dokument nur Admin und Partner', async () => {
    const hinweis = async (name: string, documentId: string) =>
      (
        await owner.notification.create({
          data: {
            tenantId,
            staffId: person[name]!,
            kind: 'CLIENT_REMINDER_ATTACHMENT',
            title: 'Neue Datei',
            body: 'Protokoll',
            resourceType: 'document',
            resourceId: documentId,
          },
          select: { id: true },
        })
      ).id;
    for (const name of ['mitarbeit', ...LEITUNG]) {
      const [geheim, lesbar] = [await hinweis(name, vertraulich), await hinweis(name, offen)];
      const gelesen = await als(person[name]!, 'STAFF', (tx) =>
        tx.notification.findMany({
          where: { id: { in: [geheim, lesbar] } },
          select: { id: true },
        }),
      );
      const erwartet = name === 'mitarbeit' ? [lesbar] : [geheim, lesbar];
      expect(gelesen.map(({ id }) => id).sort(), name).toEqual(erwartet.sort());
    }
  });

  it('führt die Rollenprüfung nur für die vorgesehenen Rollen aus', async () => {
    const [rechte] = await owner.$queryRaw<Array<{ app: boolean; oeffentlich: boolean }>>`
      SELECT has_function_privilege('taxtronik_app', p.oid, 'EXECUTE') AS app,
             EXISTS (
               SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
                WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
             ) AS oeffentlich
        FROM pg_proc p
       WHERE p.oid = 'app.confidential_document_access(uuid)'::regprocedure`;
    expect(rechte).toEqual({ app: true, oeffentlich: false });
  });
});
