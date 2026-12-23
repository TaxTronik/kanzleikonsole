// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Zeiterfassung gegen PostgreSQL mit der App-Rolle, nachdem der Mandant eines
// laufenden Timers für die erfassende Person gesperrt wurde: Beenden bleibt
// möglich, alles andere am gesperrten Mandanten nicht.
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

const m = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => m.session,
  fibuAuditorAuth: async () => null,
}));

import { deleteTimeEntryAction, startTimerAction, stopTimerAction } from '../actions';
import TimeTrackingPage from '../page';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const GESPERRT = 'Kein Zugriff auf diesen Mandanten.';

(enabled ? describe : describe.skip)('Laufender Timer auf gesperrtem Mandanten', () => {
  let owner!: PrismaClient;
  let app!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  let kollegeId = '';

  const form = (values: Record<string, string> = {}) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.append(key, value);
    return data;
  };
  const eintraege = () =>
    owner.timeEntry.findMany({ where: { tenantId, staffId }, orderBy: { createdAt: 'asc' } });
  const seite = async () => renderToStaticMarkup(await TimeTrackingPage());
  const zugriffsmodus = (clientAccessMode: 'OPEN' | 'RESTRICTED') =>
    owner.tenantSetting.upsert({
      where: { tenantId_key: { tenantId, key: 'access' } },
      create: { tenantId, key: 'access', value: { clientAccessMode } },
      update: { value: { clientAccessMode } },
    });

  beforeAll(async () => {
    ({ prismaOwner: owner, prisma: app } = await import('@taxtronik/db'));
    const suffix = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `zeit-${suffix}`, name: 'Kanzlei Beispiel' } })
    ).id;
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { timeTracking: true } },
    });
    const person = async (name: string) =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `${name}-${suffix}@example.test`,
            fullName: `Person ${name}`,
            passwordHash: 'x',
            roles: { create: { role: 'EMPLOYEE' } },
          },
        })
      ).id;
    staffId = await person('Mitarbeit');
    kollegeId = await person('Kollegium');
    m.session = {
      user: {
        id: staffId,
        staffId,
        tenantId,
        email: 'mitarbeit@example.test',
        name: 'Person Mitarbeit',
        fullName: 'Person Mitarbeit',
        roles: ['EMPLOYEE'],
        permissions: [],
        accountKind: 'STAFF',
      },
    };
    clientId = (
      await owner.client.create({ data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' } })
    ).id;
  });

  afterAll(async () => {
    await Promise.all([owner?.$disconnect(), app?.$disconnect()]);
  });

  beforeEach(async () => {
    await owner.timeEntry.deleteMany({ where: { tenantId } });
    await zugriffsmodus('OPEN');
    await owner.client.update({ where: { id: clientId }, data: { vertraulich: false } });
    expect(
      await startTimerAction(null, form({ description: 'Sachverhalt prüfen', clientId })),
    ).toMatchObject({ ok: true });
    await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
  });

  // Auf jedem Weg, auf dem der Zugriff während des Laufs entfallen kann.
  it.each([
    [
      'Wechsel in den eingeschränkten Zugriffsmodus',
      async () => {
        await zugriffsmodus('RESTRICTED');
      },
    ],
    [
      'Wegfall der eigenen Zuständigkeit',
      async () => {
        await zugriffsmodus('RESTRICTED');
        await owner.clientResponsibility.create({
          data: { tenantId, clientId, staffId, role: 'HAUPTBEARBEITER' },
        });
        expect(await seite()).toContain('Max Beispiel GmbH');
        await owner.clientResponsibility.deleteMany({ where: { clientId } });
      },
    ],
  ])('läuft nach dem %s nicht weiter', async (_name, sperren) => {
    await owner.client.update({ where: { id: clientId }, data: { vertraulich: false } });
    await sperren();
    const html = await seite();
    expect(html).toContain('Gesperrter Mandant');
    expect(html).not.toContain('Max Beispiel GmbH');

    expect(await startTimerAction(null, form({ description: 'Intern' }))).toMatchObject({
      ok: true,
    });
    expect((await eintraege()).map((eintrag) => eintrag.endedAt !== null)).toEqual([true, false]);
    expect(await stopTimerAction(null, form())).toMatchObject({ ok: true });
    expect((await eintraege()).every((eintrag) => eintrag.endedAt !== null)).toBe(true);
    expect(await startTimerAction(null, form({ description: 'Weiter', clientId }))).toMatchObject({
      ok: false,
      error: GESPERRT,
    });
  });

  it('zeigt den Eintrag neutral mit Stopp-Knopf statt „Neuer Timer“', async () => {
    const html = await seite();
    expect(html).toContain('Läuft gerade');
    expect(html).toContain('Gesperrter Mandant');
    expect(html).toContain('Stoppen');
    expect(html).not.toContain('Neuer Timer');
    // Name und Beschreibung des gesperrten Mandats bleiben verborgen.
    expect(html).not.toContain('Max Beispiel GmbH');
    expect(html).not.toContain('Sachverhalt prüfen');
  });

  it('beendet den eigenen Eintrag und ändert daran nur die Endzeit', async () => {
    const [vorher] = await eintraege();
    expect(await stopTimerAction(null, form())).toMatchObject({ ok: true });
    const [nachher] = await eintraege();
    expect(nachher!.endedAt).toBeInstanceOf(Date);
    expect({ ...nachher, endedAt: null, updatedAt: null }).toEqual({
      ...vorher,
      updatedAt: null,
    });
    expect(await seite()).toContain('Neuer Timer');
    expect(
      await owner.auditLog.count({
        where: { tenantId, action: 'time_entry.stop', resourceId: vorher!.id },
      }),
    ).toBe(1);
  });

  it('startet einen neuen Timer ohne Mandant und beendet dabei den alten', async () => {
    expect(await startTimerAction(null, form({ description: 'Intern' }))).toMatchObject({
      ok: true,
    });
    const [alt, neu, ...weitere] = await eintraege();
    expect(alt!.endedAt).toBeInstanceOf(Date);
    expect(neu).toMatchObject({ description: 'Intern', clientId: null, endedAt: null });
    expect(weitere).toEqual([]);
  });

  it('lässt auf dem gesperrten Mandanten keinen neuen Timer zu und beendet dann auch nichts', async () => {
    expect(
      await startTimerAction(null, form({ description: 'Weiter prüfen', clientId })),
    ).toMatchObject({ ok: false, error: GESPERRT });
    const zeilen = await eintraege();
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]!.endedAt).toBeNull();
  });

  it('lässt den Eintrag des gesperrten Mandanten weiterhin nicht löschen', async () => {
    const [eintrag] = await eintraege();
    await stopTimerAction(null, form());
    expect(await deleteTimeEntryAction(null, form({ id: eintrag!.id }))).toMatchObject({
      ok: false,
      error: GESPERRT,
    });
    expect(await eintraege()).toHaveLength(1);
  });

  it('beendet nie den laufenden Eintrag einer anderen Person', async () => {
    const fremd = await owner.timeEntry.create({
      data: {
        tenantId,
        staffId: kollegeId,
        clientId,
        description: 'Fremder Eintrag',
        startedAt: new Date(),
      },
    });
    await stopTimerAction(null, form());
    await startTimerAction(null, form({ description: 'Intern' }));
    expect(
      (await owner.timeEntry.findUniqueOrThrow({ where: { id: fremd.id } })).endedAt,
    ).toBeNull();
  });

  it.each([
    ['ohne laufenden Eintrag', false],
    ['beim Wechsel von einem laufenden Eintrag', true],
  ])('startet bei gleichzeitigen Aufrufen %s nur einen Timer', async (_name, laeuft) => {
    if (!laeuft) await stopTimerAction(null, form());
    const vorher = (await eintraege()).length;

    const ergebnisse = await Promise.all(
      ['Erster', 'Zweiter', 'Dritter'].map((description) =>
        startTimerAction(null, form({ description })),
      ),
    );

    // Ein nacheinander ausgeführter Start wechselt regulär; ein überholter wird
    // gemeldet. Nie laufen zwei Einträge zugleich, und jeder Erfolg hat seinen Eintrag.
    const abgelehnt = ergebnisse.filter((ergebnis) => !ergebnis.ok);
    for (const ergebnis of abgelehnt) {
      expect(ergebnis).toEqual({
        ok: false,
        error: 'Es läuft bereits ein Timer. Bitte die Seite neu laden.',
      });
    }
    const nachher = await eintraege();
    expect(nachher).toHaveLength(vorher + ergebnisse.length - abgelehnt.length);
    expect(nachher.filter((eintrag) => eintrag.endedAt === null)).toHaveLength(1);
  });

  it('meldet einen Start, den ein gleichzeitiger überholt hat', async () => {
    await stopTimerAction(null, form());
    const vorher = await eintraege();
    let freigeben = () => {};
    const frei = new Promise<void>((resolve) => {
      freigeben = resolve;
    });
    // Der andere Start hat seinen Eintrag angelegt, aber noch nicht festgeschrieben.
    let angelegt = () => {};
    const bereit = new Promise<void>((resolve) => {
      angelegt = resolve;
    });
    const anderer = owner.$transaction(async (tx) => {
      await tx.timeEntry.create({
        data: { tenantId, staffId, description: 'Anderer Tab', startedAt: new Date() },
      });
      angelegt();
      await frei;
    });
    await bereit;
    const start = startTimerAction(null, form({ description: 'Zu spät' }));
    for (let versuch = 0; versuch < 400; versuch++) {
      const [zeile] = await owner.$queryRaw<Array<{ wartet: boolean }>>`
        SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity
           WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
        ) AS wartet`;
      if (zeile?.wartet) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    freigeben();
    await anderer;

    expect(await start).toEqual({
      ok: false,
      error: 'Es läuft bereits ein Timer. Bitte die Seite neu laden.',
    });
    const nachher = await eintraege();
    expect(nachher).toHaveLength(vorher.length + 1);
    expect(nachher.at(-1)).toMatchObject({ description: 'Anderer Tab', endedAt: null });
  });
});
