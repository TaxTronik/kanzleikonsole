// @vitest-environment jsdom
// Fachkatalog: WORKFLOW-DEPENDENCY-001, ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001
//
// Schritte gesperrter Mandanten, an denen eine Person hängt: Die Meldung bei einem
// Kreis, die Bereitschaftsanzeige und der Hinweis zu einer wieder geöffneten
// Vorleistung nennen sie mit Mandant und Ansprechpartnern (Entscheidung der Kanzlei),
// sonst nichts über sie; die Meldung beim Ändern des Jahres nennt keinen Namen.
// Echte Seite und Action gegen PostgreSQL (Rolle
// taxtronik_app); ersetzt sind Sitzung, next/cache, Router und Navigation.
import { randomUUID } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import { createInboxStaff, staffSessionOf } from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => h.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('../common', () => ({
  expansionPage: async () => {
    const { user } = h.session as { user: { tenantId: string; staffId: string } };
    return {
      session: h.session,
      ctx: { tenantId: user.tenantId, actorId: user.staffId, actorType: 'STAFF' },
    };
  },
  ExpansionNavigation: () => null,
}));

import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { resolveClientWarningRecipientsTx } from '@taxtronik/db/client-notification-recipients';
import {
  dependencyCycleErrorTx,
  describeWorkflowStepsTx,
  listDependenciesTx,
} from '@/server/mandate-expansion/dependencies';
import { readLatestNotificationsTx } from '@/server/notifications/latest';
import { assignWorkflowYearAction, changeDependencyAction } from '../actions';
import DependenciesPage from '../dependencies/page';

// Kreissuche, Bereitschaft und Namen gelten auch, wenn die Datenbank der Person gesperrte
// Mandanten, deren Schritte und jede Verbindung dorthin verbirgt.
dbSuite.each([
  ['alles sichtbar', false],
  ['Gesperrtes verborgen', true],
])('WORKFLOW-DEPENDENCY-001: gesperrte Schritte benennen, %s (PostgreSQL)', (_name, grenze) => {
  if (grenze)
    mandantengrenze('client', 'workflow_instance', 'workflow_item', 'workflow_dependency');

  let tenantId: string;
  let adminId: string;
  let bearbeiterinId: string;

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
  });
  beforeEach(async () => {
    ({ id: tenantId } = await owner.tenant.create({
      data: { slug: `kreis-${randomUUID()}`, name: 'Musterkanzlei' },
    }));
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { workflowDependencies: true } },
    });
    adminId = await person('Anna Muster', 'ADMIN');
    bearbeiterinId = await person('Erika Beispiel');
    h.session = staffSessionOf(tenantId, bearbeiterinId, 'EMPLOYEE');
  });
  afterEach(async () => {
    cleanup();
    const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
    await auditFixturesEntfernen([tenantId]);
  });
  afterAll(async () => {
    await Promise.all([prisma.$disconnect(), owner.$disconnect()]);
  });

  const person = (fullName: string, role: 'ADMIN' | 'PARTNER' | 'EMPLOYEE' = 'EMPLOYEE') =>
    createInboxStaff(owner, tenantId, { role, fullName });

  /** Mandant mit einem Schritt; `gesperrt` heißt vertraulich, also nur für Zuständige und Leitung. */
  async function schritt(
    name: string,
    title: string,
    angaben: { gesperrt?: boolean; zustaendig?: string[]; bearbeitet?: string } = {},
  ) {
    const { id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name, vertraulich: angaben.gesperrt ?? false },
    });
    for (const [i, staffId] of (angaben.zustaendig ?? []).entries())
      await owner.clientResponsibility.create({
        data: { tenantId, clientId, staffId, createdAt: new Date(Date.UTC(2026, 0, 1 + i)) },
      });
    const { items } = await owner.workflowInstance.create({
      data: {
        tenantId,
        clientId,
        name: 'Abschluss 2025',
        assessmentYear: 2025,
        startedByStaff: adminId,
        items: { create: { position: 1, title, assigneeStaffId: angaben.bearbeitet ?? null } },
      },
      include: { items: true },
    });
    return items[0]!.id;
  }
  /** Jeder Schritt hängt vom vorigen ab. */
  async function kette(...schritte: string[]) {
    for (const [i, successorItemId] of schritte.slice(1).entries())
      await owner.workflowDependency.create({
        data: { tenantId, predecessorItemId: schritte[i]!, successorItemId, createdBy: adminId },
      });
  }
  const alsPerson = <T,>(
    staffId: string,
    run: Parameters<typeof withTenantContext<T>>[1],
  ): Promise<T> => withTenantContext({ tenantId, actorId: staffId, actorType: 'STAFF' }, run);
  const seite = async () => render(await DependenciesPage({ searchParams: Promise.resolve({}) }));
  const verbindungen = () => owner.workflowDependency.count({ where: { tenantId } });

  /** Wählt beide Schritte auf der Seite aus, sendet und liefert die Fehlermeldung. */
  async function verbinden(vorleistung: string, abhaengig: string) {
    await seite();
    const knopf = screen.getByRole('button', { name: 'Abhängigkeit hinzufügen' });
    const formular = within(knopf.closest('form')!);
    fireEvent.change(formular.getByLabelText('Vorleistung'), { target: { value: vorleistung } });
    fireEvent.change(formular.getByLabelText('Abhängiger Schritt'), {
      target: { value: abhaengig },
    });
    await act(async () => void fireEvent.click(knopf));
    return waitFor(() => formular.getByRole('alert').textContent);
  }

  it('nennt den verborgenen Schritt und wen man fragen kann', async () => {
    const zustaendig = await person('Max Mustermann');
    const ausgeschieden = await person('Paul Probe');
    await owner.staffUser.update({ where: { id: ausgeschieden }, data: { active: false } });
    const ohneZugriff = await person('Otto Muster');
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
      gesperrt: true,
      zustaendig: [ausgeschieden, zustaendig],
      bearbeitet: ohneZugriff,
    });
    const unbeteiligt = await schritt('Probe Stiftung', 'Zuwendung', { gesperrt: true });
    await kette(a, c, b);
    await kette(c, unbeteiligt);

    const meldung = await verbinden(b, a);
    expect(meldung).toContain(
      'Die gewählte Vorleistung hängt selbst schon vom abhängigen Schritt ab, und zwar über Probe Holding GmbH · Abschluss 2025 · Beteiligungsertrag (Ansprechpartner: Max Mustermann).',
    );
    expect(meldung).not.toMatch(/Paul Probe|Otto Muster|Probe Stiftung/);
    expect(await verbindungen()).toBe(3);
  });

  it('nennt Admin und Partner, wenn niemand sonst die Akte öffnen darf', async () => {
    await person('Paula Muster', 'PARTNER');
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true });
    await kette(a, c, b);
    // Die Reihenfolge folgt der Kennung und ist hier beliebig.
    expect(await verbinden(b, a)).toMatch(
      /Beteiligungsertrag \(Ansprechpartner: (Anna Muster, Paula Muster|Paula Muster, Anna Muster)\)\./,
    );
  });

  it('nennt mehrere Schritte in der Reihenfolge, in der die Vorleistung von ihnen abhängt', async () => {
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true });
    const d = await schritt('Probe KG', 'Feststellung', { bearbeitet: bearbeiterinId });
    await kette(a, c, d, b);
    expect(await verbinden(b, a)).toMatch(
      /über Probe KG · Abschluss 2025 · Feststellung \(Ansprechpartner: Erika Beispiel\); Probe Holding GmbH · /,
    );
    expect(await verbindungen()).toBe(3);
  });

  it('sagt bei einer umgekehrten Verbindung, dass nichts dazwischenliegt', async () => {
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    await kette(a, b);
    expect(await verbinden(b, a)).toMatch(/hängt selbst schon vom abhängigen Schritt ab\.$/);
    expect(await verbindungen()).toBe(1);
  });

  it('nennt nichts, wenn einer der beiden gewählten Schritte gesperrt ist', async () => {
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true });
    const d = await schritt('Probe KG', 'Feststellung', { gesperrt: true });
    const senden = (from: string, to: string) => {
      const formular = new FormData();
      formular.set('from', from);
      formular.set('to', to);
      return changeDependencyAction(null, formular);
    };
    // Beide Wege schlössen einen Kreis über Probe KG; Probe Holding GmbH ist jeweils ein Ende.
    await kette(c, d, a);
    const abhaengigGesperrt = await senden(a, c);
    await owner.workflowDependency.deleteMany({ where: { tenantId } });
    await kette(a, d, c);
    const vorleistungGesperrt = await senden(c, a);
    for (const antwort of [abhaengigGesperrt, vorleistungGesperrt]) {
      expect(antwort).toMatchObject({ ok: false, error: expect.any(String) });
      expect(JSON.stringify(antwort)).not.toMatch(/Kreis|Probe|Feststellung|Muster/);
    }
  });

  it('nennt den kürzesten Weg und endet an einem Kreis, den es schon gibt', async () => {
    const [a, b, c, d, x] = [
      await schritt('Muster GmbH', 'Jahresabschluss'),
      await schritt('Probe Stiftung', 'Zuwendung', { gesperrt: true }),
      await schritt('Probe KG', 'Feststellung', { gesperrt: true }),
      await schritt('Beispiel GmbH', 'Steuererklärung'),
      await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true }),
    ];
    await kette(a, b, c, d);
    await kette(a, x, d);
    const suche = (von: string, nach: string) =>
      alsPerson(bearbeiterinId, (tx) => dependencyCycleErrorTx(tx, von, nach));
    expect(await suche(d, a)).toMatch(/über Probe Holding GmbH · [^;]+$/);
    expect(await suche(a, d)).toBeNull();

    const e = await schritt('Muster KG', 'Umlage');
    await ohneSchutztrigger((tx) =>
      tx.workflowDependency.create({
        data: { tenantId, predecessorItemId: d, successorItemId: a, createdBy: adminId },
      }),
    );
    expect(await suche(e, a)).toBeNull();
  });

  it('nimmt eine Verbindung ohne Kreis an', async () => {
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    const formular = new FormData();
    formular.set('from', a);
    formular.set('to', b);
    expect(await changeDependencyAction(null, formular)).toMatchObject({ ok: true });
    expect(await verbindungen()).toBe(1);
  });

  describe('Jahr eines verbundenen Vorgangs', () => {
    const ENTFERNEN =
      'Vor einer Änderung des Jahres alle Verbindungen dieses Workflows ausdrücklich entfernen.';
    const GESPERRT =
      ' Mindestens eine führt zu einem Schritt eines Mandanten, den Sie nicht öffnen dürfen. Partner oder Admin können sie sehen und entfernen.';
    const aendereJahr = async (schrittId: string) => {
      const { instance } = await owner.workflowItem.findUniqueOrThrow({
        where: { id: schrittId },
        include: { instance: true },
      });
      const formular = new FormData();
      formular.set('instanceId', instance.id);
      formular.set('year', '2024');
      formular.set('expectedYear', String(instance.assessmentYear));
      return assignWorkflowYearAction(null, formular);
    };

    it.each([
      ['abhängigen Schritt', 'ACTIVE', (eigener: string, c: string) => kette(eigener, c)],
      ['abhängigen Schritt', 'CANCELLED', (eigener: string, c: string) => kette(eigener, c)],
      ['vorausgesetzten Schritt', 'ACTIVE', (eigener: string, c: string) => kette(c, eigener)],
    ] as const)(
      'nennt den gesperrten %s nicht, und die Leitung kann die Verbindung entfernen (Vorgang dort %s)',
      async (_art, status, verbinde) => {
        const eigener = await schritt('Muster GmbH', 'Jahresabschluss');
        const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
          gesperrt: true,
          zustaendig: [await person('Max Mustermann')],
        });
        await verbinde(eigener, c);
        await owner.workflowInstance.updateMany({
          where: { items: { some: { id: c } } },
          data: { status },
        });
        expect(await aendereJahr(eigener)).toEqual({ ok: false, error: ENTFERNEN + GESPERRT });

        h.session = staffSessionOf(tenantId, adminId, 'ADMIN');
        expect((await seite()).container.textContent).toContain('Probe Holding GmbH');
        const entfernen = screen.getByRole('button', { name: 'Verbindung entfernen' });
        await act(async () => void fireEvent.click(entfernen));
        await waitFor(async () => expect(await verbindungen()).toBe(0));
        h.session = staffSessionOf(tenantId, bearbeiterinId, 'EMPLOYEE');
        expect(await aendereJahr(eigener)).toMatchObject({ ok: true });
      },
    );

    it.each([
      ['hängt', (eigener: string, c: string) => kette(c, eigener)],
      ['Von', (eigener: string, c: string) => kette(eigener, c)],
    ] as const)(
      'hält ein anonymisierter Mandant nicht für immer fest: Die Leitung entfernt die Verbindung (%s …)',
      async (richtung, verbinde) => {
        const eigener = await schritt('Muster GmbH', 'Jahresabschluss');
        const c = await schritt('Paul Probe', 'Beteiligungsertrag', { gesperrt: true });
        await verbinde(eigener, c);
        // Name und Titel bleiben hier stehen: Die Seite darf sie auch dann nicht zeigen.
        await owner.client.updateMany({
          where: { tenantId, name: 'Paul Probe' },
          data: { anonymizedAt: new Date(), allowActive: false },
        });
        expect(await aendereJahr(eigener)).toEqual({ ok: false, error: ENTFERNEN + GESPERRT });
        await seite();
        expect(screen.queryByRole('button', { name: 'Verbindung entfernen' })).toBeNull();
        cleanup();

        h.session = staffSessionOf(tenantId, adminId, 'ADMIN');
        const { container } = await seite();
        expect(container.textContent).not.toMatch(/Paul Probe|Beteiligungsertrag/);
        const entfernen = screen.getByRole('button', { name: 'Verbindung entfernen' });
        expect(entfernen.closest('div')!.textContent).toMatch(
          richtung === 'hängt'
            ? /^Muster GmbH · .* · Jahresabschluss hängt von einem Schritt eines anonymisierten Mandanten ab\./
            : /^Von Muster GmbH · .* · Jahresabschluss hängt ein Schritt eines anonymisierten Mandanten ab\./,
        );
        await act(async () => void fireEvent.click(entfernen));
        await waitFor(async () => expect(await verbindungen()).toBe(0));
        h.session = staffSessionOf(tenantId, bearbeiterinId, 'EMPLOYEE');
        expect(await aendereJahr(eigener)).toMatchObject({ ok: true });
      },
    );

    it('verweist nur an die Leitung, wenn eine Verbindung gesperrt ist', async () => {
      const eigener = await schritt('Muster GmbH', 'Jahresabschluss');
      const offen = await schritt('Beispiel GmbH', 'Steuererklärung');
      const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true });
      await kette(eigener, offen);
      expect(await aendereJahr(eigener)).toEqual({ ok: false, error: ENTFERNEN });
      await kette(eigener, c);
      // Verbirgt die Datenbank auch die Verbindung selbst, zählt sie erst, wenn keine andere bleibt.
      expect(await aendereJahr(eigener)).toEqual({
        ok: false,
        error: grenze ? ENTFERNEN : ENTFERNEN + GESPERRT,
      });
    });

    it('sagt zum Vorgang eines gesperrten Mandanten nichts', async () => {
      const eigener = await schritt('Muster GmbH', 'Jahresabschluss');
      const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', { gesperrt: true });
      const d = await schritt('Probe KG', 'Feststellung', { gesperrt: true });
      await kette(eigener, c, d);
      expect(JSON.stringify(await aendereJahr(c))).not.toMatch(/Verbindung|Probe|Muster/);
      const uebersicht = (await seite()).container.textContent;
      expect(uebersicht).toContain('Kein Schritt, den Sie öffnen dürfen, hängt von einer');
      expect(uebersicht).not.toContain('Probe');
      const { instanceId } = await owner.workflowItem.findUniqueOrThrow({ where: { id: c } });
      const verbunden = (actorId: string, actorType: 'STAFF' | 'CLIENT_CONTACT') =>
        withTenantContext(
          { tenantId, actorId, actorType },
          (tx) =>
            tx.$queryRaw`SELECT app.workflow_instance_linked(${instanceId}::uuid) AS verbunden`,
        );
      expect(await verbunden(bearbeiterinId, 'STAFF')).toEqual([{ verbunden: false }]);
      expect(await verbunden(adminId, 'STAFF')).toEqual([{ verbunden: true }]);
      expect(await verbunden(adminId, 'CLIENT_CONTACT')).toEqual([{ verbunden: false }]);
    });
  });

  it('nennt nur zugängliche Schritte und die unmittelbare Vorleistung eines solchen', async () => {
    const eigener = await schritt('Muster GmbH', 'Jahresabschluss');
    const vorleistung = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
      gesperrt: true,
    });
    const davor = await schritt('Probe Stiftung', 'Zuwendung', { gesperrt: true });
    const danach = await schritt('Probe KG', 'Feststellung', { gesperrt: true });
    const unverbunden = await schritt('Probe AG', 'Umlage', { gesperrt: true });
    await kette(davor, vorleistung, eigener, danach);
    const alle = [eigener, vorleistung, davor, danach, unverbunden];
    const genannt = async (staffId: string) => [
      ...(await alsPerson(staffId, (tx) => describeWorkflowStepsTx(tx, alle))).keys(),
    ];
    expect((await genannt(bearbeiterinId)).sort()).toEqual([eigener, vorleistung].sort());
    expect((await genannt(adminId)).sort()).toEqual([...alle].sort());
    // Verbindungen nur zu Schritten, die auf eine Vorleistung warten und zugänglich sind.
    expect(
      (await alsPerson(bearbeiterinId, listDependenciesTx)).map((d) => d.predecessorItemId),
    ).toEqual([vorleistung]);

    const VERBOTEN = { sqlState: '42501', meldung: 'WORKFLOW_DEPENDENCY_FORBIDDEN' };
    for (const [von, nach] of [
      [vorleistung, eigener],
      [eigener, danach],
    ] as const)
      await dbAbgewiesen(
        alsPerson(bearbeiterinId, (tx) => dependencyCycleErrorTx(tx, von, nach)),
        VERBOTEN,
      );
    // Im Portal nichts, auch nicht zum eigenen Mandanten.
    const imPortal = <T,>(run: Parameters<typeof withTenantContext<T>>[1]) =>
      withTenantContext({ tenantId, actorId: adminId, actorType: 'CLIENT_CONTACT' }, run);
    expect((await imPortal((tx) => describeWorkflowStepsTx(tx, alle))).size).toBe(0);
    expect(await imPortal(listDependenciesTx)).toEqual([]);
    await dbAbgewiesen(
      imPortal((tx) => dependencyCycleErrorTx(tx, eigener, danach)),
      VERBOTEN,
    );
    // Die Bausteine prüfen die Berechtigung nicht selbst.
    await dbAbgewiesen(
      alsPerson(
        adminId,
        (tx) => tx.$queryRaw`SELECT app.workflow_step_label_text(${eigener}::uuid)`,
      ),
      { sqlState: '42501' },
    );
  });

  it('nennt in der Bereitschaftsanzeige die gesperrte Vorleistung, nicht deren Stand', async () => {
    const zustaendig = await person('Max Mustermann');
    const a = await schritt('Muster GmbH', 'Jahresabschluss');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung');
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
      gesperrt: true,
      zustaendig: [zustaendig],
    });
    const davor = await schritt('Probe Stiftung', 'Zuwendung', { gesperrt: true });
    await kette(davor, c, b);
    await kette(a, b);
    await owner.workflowItem.update({ where: { id: c }, data: { doneAt: new Date() } });

    const { container } = await seite();
    const bereich = screen
      .getByText(/^Bereitschaft nicht feststellbar/)
      .closest<HTMLElement>('section')!;
    expect(within(bereich).getByText(/Probe Holding/).textContent).toBe(
      'Probe Holding GmbH · Abschluss 2025 · Beteiligungsertrag (Ansprechpartner: Max Mustermann) · nicht einsehbar',
    );
    // Lösen lässt sich nur die Verbindung zur zugänglichen Vorleistung.
    expect(within(bereich).getAllByRole('button', { name: 'Verbindung entfernen' })).toHaveLength(
      1,
    );
    expect(container.textContent).not.toMatch(/Probe Stiftung|· erledigt/);
    // Zur Auswahl steht der gesperrte Schritt nicht.
    expect(screen.queryByRole('option', { name: /Probe/ })).toBeNull();
  });

  // Name, Titel und Zuständige bleiben hier stehen: Keine Stelle darf sie danach zeigen.
  const anonymisieren = (name: string) =>
    owner.client.updateMany({
      where: { tenantId, name },
      data: { anonymizedAt: new Date(), allowActive: false },
    });
  const ANGABEN = /Paul Probe|Beteiligungsertrag|Max Mustermann|Ansprechpartner/;

  it.each(['EMPLOYEE', 'ADMIN'] as const)(
    'sagt zu einem anonymisierten Mandanten nur das, auch nicht den Ansprechpartner (%s)',
    async (rolle) => {
      const zustaendig = await person('Max Mustermann');
      const a = await schritt('Muster GmbH', 'Jahresabschluss');
      const b = await schritt('Beispiel GmbH', 'Steuererklärung', { bearbeitet: bearbeiterinId });
      const x = await schritt('Paul Probe', 'Beteiligungsertrag', {
        gesperrt: true,
        zustaendig: [zustaendig],
        bearbeitet: zustaendig,
      });
      await kette(a, x, b);
      await anonymisieren('Paul Probe');

      // Hinweis zur wieder geöffneten Vorleistung; er geht an die Bearbeiterin von b.
      for (const doneAt of [new Date(), null])
        await alsPerson(adminId, (tx) =>
          tx.workflowItem.update({ where: { id: x }, data: { doneAt } }),
        );
      const [hinweis] = await alsPerson(bearbeiterinId, (tx) =>
        readLatestNotificationsTx(tx, bearbeiterinId, 10),
      );
      expect(hinweis!.body).toBe(
        'Wieder geöffnet: Anonymisierter Mandant. Bitte die Bereitschaft der abhängigen Workflows erneut prüfen.',
      );

      h.session = staffSessionOf(tenantId, rolle === 'ADMIN' ? adminId : bearbeiterinId, rolle);
      // Meldung bei einem Kreis über ihn, auf derselben Seite wie die Bereitschaftsanzeige.
      expect(await verbinden(b, a)).toMatch(/und zwar über Anonymisierter Mandant\.$/);
      const zeilen = [...document.querySelectorAll('p')].map((p) => p.textContent!);
      expect(zeilen.filter((text) => text.endsWith('nicht einsehbar'))).toEqual([
        'Anonymisierter Mandant · nicht einsehbar',
      ]);
      expect(document.body.innerHTML).not.toMatch(ANGABEN);
      // Nur die Leitung darf die Akte öffnen und sieht die Verbindung auch von der anderen Seite.
      expect(screen.queryAllByRole('button', { name: 'Verbindung entfernen' })).toHaveLength(
        rolle === 'ADMIN' ? 2 : 0,
      );
    },
  );

  it('kommt mit zwei verbundenen anonymisierten Mandanten zurecht', async () => {
    const x = await schritt('Paul Probe', 'Beteiligungsertrag', { gesperrt: true });
    const y = await schritt('Otto Probe', 'Zuwendung');
    await kette(x, y, await schritt('Muster GmbH', 'Jahresabschluss'));
    for (const name of ['Paul Probe', 'Otto Probe']) await anonymisieren(name);
    h.session = staffSessionOf(tenantId, adminId, 'ADMIN');
    expect((await seite()).container.innerHTML).not.toMatch(/Otto Probe|Zuwendung|Ansprechpartner/);
    expect(document.body.innerHTML).not.toMatch(ANGABEN);
    // Lösen lässt sich die Verbindung zum eigenen Schritt, nicht die zwischen beiden.
    expect(screen.getAllByRole('button', { name: 'Verbindung entfernen' })).toHaveLength(1);
  });

  it('nennt im Hinweis die wieder geöffnete Vorleistung, nur für die adressierte Person', async () => {
    const zustaendig = await person('Max Mustermann');
    const unbeteiligt = await person('Otto Muster');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung', { bearbeitet: bearbeiterinId });
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
      gesperrt: true,
      zustaendig: [zustaendig],
    });
    await kette(c, b);
    for (const doneAt of [new Date(), null])
      await alsPerson(zustaendig, (tx) =>
        tx.workflowItem.update({ where: { id: c }, data: { doneAt } }),
      );

    const hinweise = (staffId: string) =>
      alsPerson(staffId, (tx) => readLatestNotificationsTx(tx, staffId, 10));
    expect(await hinweise(bearbeiterinId)).toMatchObject([
      {
        title: 'Workflow-Vorleistung erneut offen',
        body: 'Wieder geöffnet: Probe Holding GmbH · Abschluss 2025 · Beteiligungsertrag (Ansprechpartner: Max Mustermann). Bitte die Bereitschaft der abhängigen Workflows erneut prüfen.',
      },
    ]);
    for (const andere of [unbeteiligt, zustaendig, adminId])
      expect(await hinweise(andere)).toEqual([]);
  });

  it('nennt die Vorleistung nicht mehr, wenn der abhängige Vorgang abgebrochen ist', async () => {
    const zustaendig = await person('Max Mustermann');
    const b = await schritt('Beispiel GmbH', 'Steuererklärung', { bearbeitet: bearbeiterinId });
    const c = await schritt('Probe Holding GmbH', 'Beteiligungsertrag', {
      gesperrt: true,
      zustaendig: [zustaendig],
    });
    await kette(c, b);
    const status = (wert: 'ACTIVE' | 'CANCELLED') =>
      owner.workflowInstance.updateMany({
        where: { tenantId, client: { name: 'Beispiel GmbH' } },
        data: { status: wert },
      });
    const wiederOeffnen = async () => {
      for (const doneAt of [new Date(), null])
        await alsPerson(zustaendig, (tx) =>
          tx.workflowItem.update({ where: { id: c }, data: { doneAt } }),
        );
    };

    await status('CANCELLED');
    await wiederOeffnen();
    expect((await seite()).container.textContent).toContain('Vorleistung · nicht einsehbar');
    expect(document.body.textContent).not.toMatch(/Probe|Mustermann/);
    cleanup();
    const hinweise = () =>
      alsPerson(bearbeiterinId, (tx) => readLatestNotificationsTx(tx, bearbeiterinId, 10));
    expect((await hinweise()).map((hinweis) => hinweis.body)).toEqual([
      'Eine ausdrücklich verknüpfte Vorleistung wurde wieder geöffnet. Bitte die Bereitschaft der abhängigen Workflows erneut prüfen.',
    ]);

    // Wiederhergestellt wartet die Person wieder darauf. Ein zweiter, abgebrochener
    // Vorgang desselben Mandanten ändert daran nichts und erzeugt keinen zweiten Hinweis.
    await status('ACTIVE');
    const { clientId } = await owner.workflowInstance.findFirstOrThrow({
      where: { items: { some: { id: b } } },
    });
    const { items } = await owner.workflowInstance.create({
      data: {
        tenantId,
        clientId,
        name: 'Abgebrochener Vorgang',
        assessmentYear: 2025,
        startedByStaff: adminId,
        status: 'CANCELLED',
        items: { create: { position: 1, title: 'Entwurf', assigneeStaffId: bearbeiterinId } },
      },
      include: { items: true },
    });
    await kette(c, items[0]!.id);
    await wiederOeffnen();
    expect((await seite()).container.textContent).toContain('Probe Holding GmbH');
    const [neu, ...alt] = await hinweise();
    expect(neu!.body).toContain('Wieder geöffnet: Probe Holding GmbH');
    expect(alt).toHaveLength(1);
  });

  it('wählt die Ansprechpartner wie die übrigen Hinweise und liest nur die eigene Kanzlei', async () => {
    await person('Paula Muster', 'PARTNER');
    const [max, otto, paul] = [
      await person('Max Mustermann'),
      await person('Otto Muster'),
      await person('Paul Probe'),
    ];
    await owner.staffUser.update({ where: { id: paul }, data: { active: false } });
    const pruefer = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Petra Probe',
        passwordHash: 'synthetic',
        accountKind: 'FIBU_AUDITOR',
      },
    });
    const faelle = [
      { gesperrt: false, zustaendig: [max, otto], bearbeitet: otto },
      // Zuständige in der Reihenfolge ihrer Zuordnung, hier gegen die der Kennungen.
      { gesperrt: true, zustaendig: [max, otto].sort().reverse() },
      { gesperrt: false, bearbeitet: max },
      { gesperrt: false, zustaendig: [paul], bearbeitet: pruefer.id },
      { gesperrt: true, zustaendig: [max], bearbeitet: otto },
      { gesperrt: true, zustaendig: [paul], bearbeitet: otto },
      { gesperrt: true },
    ];
    for (const fall of faelle) {
      const id = await schritt('Probe KG', 'Feststellung', fall);
      const { instance } = await owner.workflowItem.findUniqueOrThrow({
        where: { id },
        include: { instance: true },
      });
      await alsPerson(adminId, async (tx) => {
        const ids = await resolveClientWarningRecipientsTx(tx, {
          tenantId,
          clientId: instance.clientId,
          staffIds: [fall.bearbeitet, ...(fall.zustaendig ?? [])].filter((s) => s !== undefined),
        });
        const personen = await tx.staffUser.findMany({ where: { id: { in: ids } } });
        const namen = ids.map((s) => personen.find((p) => p.id === s)!.fullName);
        expect(namen).not.toEqual([]);
        expect((await describeWorkflowStepsTx(tx, [id])).get(id)).toBe(
          `Probe KG · Abschluss 2025 · Feststellung (Ansprechpartner: ${namen.join(', ')})`,
        );
      });
    }

    const fremd = await schritt('Probe AG', 'Feststellung');
    const { id: andereKanzlei } = await owner.tenant.create({
      data: { slug: `kreis-${randomUUID()}`, name: 'Beispielkanzlei' },
    });
    const vonAussen = await withTenantContext(
      { tenantId: andereKanzlei, actorId: adminId, actorType: 'STAFF' },
      (tx) => describeWorkflowStepsTx(tx, [fremd]),
    );
    expect(vonAussen.size).toBe(0);
    await owner.tenant.delete({ where: { id: andereKanzlei } });
  });
});
