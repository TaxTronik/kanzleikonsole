// Fachkatalog: GWG-CONTROL-EXPORT-001, GWG-PERSON-LINKS-001, ACCESS-CLIENT-MODE-001
//
// Eine Seite der Kontrollliste und der Export gegen PostgreSQL (App-Rolle):
// gleiche Zeilen und Gruppennummern. Dass eine Seite nur ihre eigenen Ausweise
// liest, prüft control-list.test.ts. Läuft nur mit DB_TESTS=1.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StaffSession } from '@/server/auth/staff';

vi.mock('@/server/auth/staff', () => ({ staffAuth: vi.fn() }));

import { loadGwgControlListTx, loadGwgControlPageTx } from '../control-list';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const MANDANTEN = 60;
const alle = { query: '', state: 'ALL' as const, clientId: '' };

(enabled ? describe : describe.skip)('GwG-Kontrollliste gegen PostgreSQL', () => {
  let db: typeof import('@taxtronik/db');
  let tenantId = '';
  let session: StaffSession;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    const owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({ data: { slug: `kontrolle-${randomUUID()}`, name: 'Kontrolle' } })
    ).id;
    const staff = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'unused',
        roles: { create: { role: 'EMPLOYEE' } },
      },
    });
    session = {
      user: { tenantId, staffId: staff.id, roles: ['EMPLOYEE'], permissions: [] },
    } as unknown as StaffSession;

    // Der letzte Mandant ist vertraulich und für Anna Muster gesperrt.
    const mandanten = Array.from({ length: MANDANTEN + 1 }, (_, i) => ({
      id: randomUUID(),
      name: `Beispiel ${String(i).padStart(2, '0')} GmbH`,
      vertraulich: i === MANDANTEN,
      check: randomUUID(),
      person: randomUUID(),
      anker: randomUUID(),
      nummer: `L${i}`,
    }));
    await owner.client.createMany({
      data: mandanten.map(({ id, name, vertraulich }) => ({
        id,
        tenantId,
        kind: 'JURPERS' as const,
        name,
        vertraulich,
      })),
    });
    await owner.gwgCheck.createMany({
      data: mandanten.map((m) => ({ id: m.check, tenantId, clientId: m.id })),
    });
    await owner.gwgPersonAnchor.createMany({
      data: mandanten.map((m) => ({ id: m.anker, tenantId, clientId: m.id })),
    });
    await owner.gwgRepresentative.createMany({
      data: mandanten.map((m) => ({
        id: m.person,
        gwgCheckId: m.check,
        fullName: 'Max Beispiel',
        position: 0,
        personAnchorId: m.anker,
      })),
    });
    await owner.gwgIdDocument.createMany({
      data: mandanten.map((m) => ({
        gwgCheckId: m.check,
        type: 'PERSONALAUSWEIS' as const,
        ownerName: 'Max Beispiel',
        number: m.nummer,
        representativeSubjectId: m.person,
      })),
    });
    const paar = (a: number, b: number) => {
      const [fromAnchorId, toAnchorId] = [mandanten[a]!.anker, mandanten[b]!.anker].sort();
      return {
        tenantId,
        fromAnchorId: fromAnchorId!,
        toAnchorId: toAnchorId!,
        createdBy: staff.id,
      };
    };
    // Erste mit letzter Seite verbunden; der gesperrte Mandant verbindet nichts.
    await owner.gwgPersonLink.createMany({
      data: [paar(2, 58), paar(10, MANDANTEN), paar(20, MANDANTEN)],
    });
  });

  afterAll(async () => {
    await db?.prisma.$disconnect();
    await db?.prismaOwner.$disconnect();
  });

  const lies = <T>(run: (tx: Parameters<typeof loadGwgControlListTx>[0]) => Promise<T>) =>
    db.withTenantContext({ tenantId, actorId: session.user.staffId, actorType: 'STAFF' }, run, {
      isolationLevel: 'RepeatableRead',
    });

  it('zeigt auf den Seiten dieselben Zeilen und Gruppen wie im Export', async () => {
    const [liste, eins, zwei] = await lies(async (tx) => [
      await loadGwgControlListTx(tx, session, alle),
      await loadGwgControlPageTx(tx, session, alle, 1),
      await loadGwgControlPageTx(tx, session, alle, 2),
    ]);
    expect(liste.rows.map((row) => row.number)).toEqual(
      Array.from({ length: MANDANTEN }, (_, i) => `L${i}`),
    );
    expect([eins.groupCount, eins.rowCount, eins.groups.size, zwei.groups.size]).toEqual([
      59, 60, 50, 9,
    ]);
    const seiten = [eins, zwei].flatMap((seite) => [...seite.groups.values()].flat());
    const sortiert = [...seiten].sort((a, b) => a.clientName.localeCompare(b.clientName));
    expect(sortiert).toEqual(liste.rows);
    const verbunden = [...eins.groups.values()].filter((rows) => rows.length > 1);
    expect(verbunden.map((rows) => rows.map((row) => row.number))).toEqual([['L2', 'L58']]);
  });
});
