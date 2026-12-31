// Fachkatalog: GWG-SELF-ONBOARDING-001, GWG-IDENTIFICATION-EVIDENCE-001,
// GWG-REPRESENTATIVE-AUTHORITY-001, GWG-REVERIFICATION-VALIDITY-001
// Die Datenbank prüft die Selbstauskunft selbst (`app.gwg_guest_submit`). Regeln, die auch die
// Kanzlei-Oberfläche oder die Vorprüfung anwendet, müssen beide gleich entscheiden.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { mitAdminVerbindung, ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import {
  distinctIdentityViews,
  fullIdentityViewport,
  identityViewports,
  IdentityViewportSchema,
  type IdentityViewport,
} from '@/lib/gwg/identity-viewport';
import { changedGwgFields } from '@/server/clients/master-data';
import { ensureGwgPersonFolderTx } from '@/server/gwg/document-folders';
import { isSamePersonName } from '@/server/gwg/identity-subject';

const VERSION = '6b1d0000-0000-4000-8000-000000000001';
const view = (values: Record<string, unknown> = {}) => ({
  ...fullIdentityViewport(VERSION, 'front'),
  ...values,
});

dbSuite('Selbstauskunft: Anwendung und Datenbank gleich (PostgreSQL)', () => {
  const mandant = { tenantId: '', clientId: '', inviteId: '' };
  // Die Hilfsfunktionen sind für jede Anmeldung der Anwendung zu; hier ruft sie der Verwalter.
  const frage = async <T>(sql: Prisma.Sql) => {
    const [row] = await mitAdminVerbindung((admin) => admin.$queryRaw<T[]>(sql));
    return row!;
  };

  beforeAll(async () => {
    const slug = `gwg-gleichstand-${randomUUID()}`;
    const tenant = await owner.tenant.create({ data: { slug, name: 'Musterkanzlei' } });
    const { id: tenantId } = tenant;
    const staff = await owner.staffUser.create({
      data: { tenantId, email: `${slug}@example.test`, fullName: 'Probe', passwordHash: '-' },
    });
    const client = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Beispiel GmbH' },
    });
    const invite = await owner.gwgOnboardingInvite.create({
      data: {
        tenantId,
        clientId: client.id,
        inviteEmail: 'mandant@example.test',
        inviteName: 'Mandant Muster',
        tokenHash: slug,
        boundClientRevision: 'a'.repeat(64),
        createdByStaff: staff.id,
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      },
    });
    Object.assign(mandant, { tenantId, clientId: client.id, inviteId: invite.id });
  });

  afterAll(async () => {
    await ohneSchutztrigger((tx) => tx.tenant.deleteMany({ where: { id: mandant.tenantId } }));
    await owner.$disconnect();
  });

  it.each([
    ['Anna Muster', '  anna   MUSTER '],
    ['Anna Muster', 'Anna\u00a0Muster'],
    ['Änne Müster', 'A\u0308nne MU\u0308STER'],
    ['Ｍax Muster', 'max muster'],
    ['Jörg Weißmuster', 'JÖRG WEISSMUSTER'],
    ['İnci Muster', 'inci muster'],
    ['Anna Muster', 'Anna-Muster'],
    ['Anna Muster', 'Max Muster'],
    ['Anna Muster', ''],
    ['', ' '],
  ])('Personenname: „%s“ und „%s“', async (left, right) => {
    const row = await frage<{ same: boolean }>(Prisma.sql`
      SELECT app.gwg_same_person_name(${left}, ${right}) AS same`);
    expect(row.same).toBe(isSamePersonName(left, right));
  });

  it.each<[string, unknown]>([
    ['ganze Seite', view()],
    ['Ausschnitt', view({ x: 0.1, y: 0.25, width: 0.9, height: 0.5, page: 100, rotation: 270 })],
    ['knapp am Rand', view({ x: 0.5, width: 0.500001 })],
    ['über den Rand', view({ x: 0.5, width: 0.50001 })],
    ['über den unteren Rand', view({ y: 0.6, height: 0.5 })],
    ['Seite 0', view({ page: 0 })],
    ['Seite 101', view({ page: 101 })],
    ['halbe Seite', view({ page: 1.5 })],
    ['ohne Breite', view({ width: 0 })],
    ['negativ', view({ x: -0.1 })],
    ['Höhe über 1', view({ height: 1.1 })],
    ['Drehung 45', view({ rotation: 45 })],
    ['andere Seite', view({ side: 'left' })],
    ['keine Kennung', view({ versionId: 'datei' })],
    ['Zahl als Text', view({ x: '0' })],
    ['Feld fehlt', view({ rotation: undefined })],
    ['fremdes Feld', view({ notes: 'x' })],
    ['Liste', [view()]],
    ['Text', 'front'],
    ['nichts', null],
  ])('Ausschnitt: %s', async (_, value) => {
    const parsed = IdentityViewportSchema.safeParse(value);
    const json = JSON.stringify(value);
    const list = JSON.stringify([value]);
    const row = await frage<{ one: unknown; stored: unknown }>(Prisma.sql`
      SELECT app.gwg_viewport(${json}::jsonb) AS one, app.gwg_viewports(${list}::jsonb) AS stored`);
    expect(row.one).toEqual(parsed.success ? parsed.data : null);
    expect(row.stored).toEqual(identityViewports([value]));
  });

  it.each<[string, Partial<IdentityViewport>]>([
    ['dieselbe Seite', {}],
    ['nur gedreht', { rotation: 90 }],
    ['andere Seite', { page: 2 }],
    ['anderer Ausschnitt', { y: 0.5, height: 0.5 }],
    ['andere Datei', { versionId: '6b1d0000-0000-4000-8000-000000000002', page: 2 }],
  ])('Vorder- und Rückseite aus einer Datei: %s', async (_, values) => {
    const front = fullIdentityViewport(VERSION, 'front');
    const back = { ...fullIdentityViewport(VERSION, 'back'), ...values };
    const row = await frage<{ distinct: boolean }>(Prisma.sql`
      SELECT app.gwg_distinct_views(${JSON.stringify(front)}::jsonb, ${JSON.stringify(back)}::jsonb)
             AS distinct`);
    expect(row.distinct).toBe(distinctIdentityViews(front, back));
  });

  const master = {
    name: 'Beispiel GmbH',
    street: 'Musterstraße 1',
    postalCode: '10115',
    city: 'Berlin',
    countryIso: 'DE',
  };
  it.each<[string, Partial<Record<keyof typeof master, string | null>>]>([
    ['nichts', {}],
    ['Leerraum am Rand', { name: ' Beispiel GmbH\t', street: '\u00a0Musterstraße 1\n' }],
    ['Leerraum im Text', { name: 'Beispiel  GmbH' }],
    ['Schreibweise des Landes', { countryIso: ' de ' }],
    ['Schreibweise des Orts', { city: 'berlin' }],
    ['alles', { name: 'A', street: 'B', postalCode: '1', city: 'C', countryIso: 'AT' }],
    ['leer und nicht gesetzt', { street: null, city: ' ' }],
  ])('geänderte Stammdaten: %s', async (_, values) => {
    const stored = { ...master, ...values };
    for (const [before, after] of [
      [stored, master],
      [master, stored],
      [stored, { ...stored, street: '', city: null }],
    ] as const) {
      const row = await frage<{ changed: string[] }>(Prisma.sql`
        SELECT app.gwg_changed_master_data(
          ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb) AS changed`);
      expect(row.changed).toEqual(changedGwgFields(before, after));
    }
  });

  it.each(['Erika Muster', ' Erika\t / \\ Muster ', 'Erika%Muster_1', '///', 'Muster '.repeat(28)])(
    'Ordner einer Person: „%s“',
    async (personName) => {
      const { tenantId, clientId, inviteId } = mandant;
      const root = await owner.documentFolder.create({
        data: { tenantId, clientId, name: `GwG ${randomUUID()}` },
      });
      const staffFolder = await owner.$transaction((tx) =>
        ensureGwgPersonFolderTx(tx, {
          tenantId,
          clientId,
          rootFolderId: root.id,
          personName,
          createdByStaff: null,
        }),
      );
      const guestFolder = async (name: string) => {
        const { id } = await frage<{ id: string }>(Prisma.sql`
        SELECT app.gwg_ensure_folder(einladung, ${root.id}::uuid, ${name})::text AS id
          FROM public.gwg_onboarding_invite einladung
         WHERE einladung.id = ${inviteId}::uuid`);
        return owner.documentFolder.findUniqueOrThrow({ where: { id } });
      };
      const found = await guestFolder(personName.toUpperCase());
      expect(found.id).toBe(staffFolder);
      // Legt der Gast ihn an, heißt er gleich.
      await owner.documentFolder.delete({ where: { id: staffFolder } });
      expect((await guestFolder(personName)).name).toBe(found.name);
    },
  );
});
