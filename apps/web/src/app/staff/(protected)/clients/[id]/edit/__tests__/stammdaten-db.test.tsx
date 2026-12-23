// @vitest-environment jsdom
// Fachkatalog: GWG-REVERIFICATION-VALIDITY-001, ACCESS-CLIENT-MODE-001
//
// Stammdaten bearbeiten gegen PostgreSQL als Rolle taxtronik_app: echte Seite,
// echte Formularwerte und echte Actions. Ersetzt sind Sitzung, next/cache,
// Router und Logger.
//
// Ein Formular, das vor der Änderung einer anderen Person geöffnet wurde, darf
// deren Stand nicht zurücksetzen: weder die Vertraulich-Markierung noch
// Zuständigkeiten oder GwG-relevante Angaben.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type { StaffSession } from '@/server/auth/staff';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const m = vi.hoisted(() => {
  // jsdom bringt ein eigenes Uint8Array mit; Prisma prüft Bytes gegen das von Node.
  globalThis.Uint8Array = Object.getPrototypeOf(Buffer) as Uint8ArrayConstructor;
  return { session: null as unknown };
});

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => m.session }));
vi.mock('@/server/auth/client-page-access', () => ({
  requireClientPageAccess: async () => m.session,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { canAccessClient } from '@/server/auth/rbac';
import { CLIENT_TEXT_LIMITS as LIMITS } from '@/lib/text-limits';
import { saveAdminFieldsAction, saveGwgFieldsAction, setResponsibilitiesAction } from '../actions';
import ClientEditPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const VERALTET = { ok: false, errorCode: 'CONFLICT', error: expect.stringMatching(/neu laden/) };

(enabled ? describe : describe.skip)('Stammdaten bearbeiten (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  let adminId = '';
  let otherAdminId = '';
  let staffId = '';

  const session = (id: string, roles: string[]) =>
    ({ user: { tenantId, staffId: id, roles, permissions: [] } }) as unknown as StaffSession;

  const staff = async (roles: Array<'ADMIN' | 'EMPLOYEE'>, isProfessional = false) =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          isProfessional,
          roles: { create: roles.map((role) => ({ role })) },
        },
      })
    ).id;

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `stammdaten-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    adminId = await staff(['ADMIN'], true);
    otherAdminId = await staff(['ADMIN'], true);
    staffId = await staff(['EMPLOYEE']);
    await owner.tenantSetting.create({
      data: { tenantId, key: 'access', value: { clientAccessMode: 'OPEN' } },
    });
  });

  beforeEach(async () => {
    m.session = session(adminId, ['ADMIN']);
    clientId = (
      await owner.client.create({
        data: {
          tenantId,
          kind: 'JURPERS',
          name: 'Max Beispiel GmbH',
          internalNotes: 'alt',
          allowActive: false,
          responsibilities: { create: { tenantId, staffId: adminId, role: 'BERUFSTRAEGER' } },
        },
      })
    ).id;
  });

  afterEach(cleanup);

  afterAll(async () => {
    if (!db) return;
    if (tenantId) {
      const { auditFixturesEntfernen } = await import('@taxtronik/db/testing/audit-aufraeumen');
      await auditFixturesEntfernen([tenantId]);
    }
    await Promise.all([db.prisma.$disconnect(), owner.$disconnect()]);
  });

  /** Werte einer Karte, wie der Browser sie nach dem Öffnen der Seite absendet. */
  async function geoeffnet(ueberschrift: RegExp, werte: Record<string, string> = {}) {
    const { unmount } = render(await ClientEditPage({ params: Promise.resolve({ id: clientId }) }));
    const daten = new FormData(
      screen.getByRole('heading', { name: ueberschrift }).closest('form')!,
    );
    unmount();
    for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
    return daten;
  }

  const gespeichert = () =>
    owner.client.findUniqueOrThrow({
      where: { id: clientId },
      include: { responsibilities: true },
    });
  const ereignisse = (action: string) =>
    owner.auditLog.count({ where: { tenantId, resourceId: clientId, action } });

  // Vollprüfung 2026-12-21 (M9).
  it('hebt mit einem veralteten Formular weder die Vertraulichkeit noch die Notiz auf', async () => {
    const zugriff = () => canAccessClient(session(staffId, ['EMPLOYEE']), clientId);
    expect(await zugriff()).toBe(true);
    const alt = await geoeffnet(/^Verwaltung/, { priority: 'A' });

    m.session = session(otherAdminId, ['ADMIN']);
    const neu = await geoeffnet(/^Verwaltung/, { vertraulich: 'on', internalNotes: 'alt und neu' });
    expect(await saveAdminFieldsAction(null, neu)).toMatchObject({ ok: true });
    expect(await zugriff()).toBe(false);

    m.session = session(adminId, ['ADMIN']);
    expect(await saveAdminFieldsAction(null, alt)).toMatchObject(VERALTET);
    expect(await zugriff()).toBe(false);
    expect(await gespeichert()).toMatchObject({
      vertraulich: true,
      internalNotes: 'alt und neu',
      priority: null,
    });
    expect(await ereignisse('client.update.administrative')).toBe(1);

    // Mit dem neu geladenen Stand gelingt dieselbe Änderung und lässt den Rest stehen.
    const frisch = await geoeffnet(/^Verwaltung/, { priority: 'A' });
    expect(await saveAdminFieldsAction(null, frisch)).toMatchObject({ ok: true });
    expect(await gespeichert()).toMatchObject({
      vertraulich: true,
      internalNotes: 'alt und neu',
      priority: 'A',
    });
  });

  it('lässt von zwei gleichzeitigen Speicherungen desselben Standes nur eine zu', async () => {
    const [eins, zwei] = [
      await geoeffnet(/^Verwaltung/, { vertraulich: 'on' }),
      await geoeffnet(/^Verwaltung/, { priority: 'B' }),
    ];
    const ergebnisse = await Promise.all([
      saveAdminFieldsAction(null, eins),
      saveAdminFieldsAction(null, zwei),
    ]);
    expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
    expect(await ereignisse('client.update.administrative')).toBe(1);
  });

  it('nimmt mit dem zurückgegebenen Stand auch das nächste Speichern an', async () => {
    const daten = await geoeffnet(/^Verwaltung/, { priority: 'A' });
    const erste = await saveAdminFieldsAction(null, daten);
    expect(erste).toMatchObject({ ok: true, revision: expect.stringMatching(/^[0-9a-f]{64}$/) });
    daten.set('expectedRevision', erste.revision!);
    daten.set('priority', 'C');
    expect(await saveAdminFieldsAction(null, daten)).toMatchObject({ ok: true });
    expect((await gespeichert()).priority).toBe('C');
  });

  // Vollprüfung 2026-12-21 (M105): wie bei der Anlage, am betroffenen Feld.
  it.each([
    ['datevNo', 'DATEV-Nr. ist bereits vergeben.'],
    ['addisonNo', 'Addison-Nr. ist bereits vergeben.'],
  ])('meldet eine vergebene Mandantennummer am Feld %s', async (feld, meldung) => {
    const nummer = randomUUID().slice(0, 8);
    await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Probe GmbH', [feld]: nummer },
    });
    const daten = await geoeffnet(/^Verwaltung/, { [feld]: nummer, priority: 'A' });
    expect(await saveAdminFieldsAction(null, daten)).toMatchObject({
      ok: false,
      fieldErrors: { [feld]: [meldung] },
    });
    expect(await gespeichert()).toMatchObject({ [feld]: null, priority: null });
  });

  it('macht eine inzwischen geänderte Zuständigkeit nicht rückgängig', async () => {
    const alt = await geoeffnet(/^Zuständigkeit/);
    alt.append('hauptbearbeiterIds', staffId);

    m.session = session(otherAdminId, ['ADMIN']);
    const neu = await geoeffnet(/^Zuständigkeit/);
    neu.set('berufstraegerIds', otherAdminId);
    expect(await setResponsibilitiesAction(null, neu)).toMatchObject({ ok: true });

    m.session = session(adminId, ['ADMIN']);
    expect(await setResponsibilitiesAction(null, alt)).toMatchObject(VERALTET);
    expect((await gespeichert()).responsibilities.map((row) => [row.staffId, row.role])).toEqual([
      [otherAdminId, 'BERUFSTRAEGER'],
    ]);
    expect(await ereignisse('client.responsibilities.update')).toBe(1);
  });

  it('überschreibt eine inzwischen geänderte Anschrift nicht und setzt keine Prüfung zurück', async () => {
    const alt = await geoeffnet(/^GwG-relevante/);
    const neu = await geoeffnet(/^GwG-relevante/, { street: 'Marktplatz 1' });
    expect(await saveGwgFieldsAction(null, neu)).toMatchObject({ ok: true });
    await pruefungAbschliessen();

    expect(await saveGwgFieldsAction(null, alt)).toMatchObject(VERALTET);
    expect(await gespeichert()).toMatchObject({ street: 'Marktplatz 1', allowActive: true });
  });

  // Zusatz zur Vollprüfung 2026-12-21: Hinweis und Meldung nannten den Status IN_REVIEW.
  it('nennt nach einer neuen Anschrift den Entwurf, den die Speicherung öffnet', async () => {
    await pruefungAbschliessen();
    render(await ClientEditPage({ params: Promise.resolve({ id: clientId }) }));
    const karte = within(
      screen.getByRole('heading', { name: /^GwG-relevante/ }).closest<HTMLElement>('form')!,
    );
    expect(karte.getByText(/öffnen sie als Entwurf neu/)).toBeTruthy();
    fireEvent.change(karte.getByLabelText('Straße'), { target: { value: 'Marktplatz 1' } });
    fireEvent.click(karte.getByRole('button', { name: 'GwG-Stammdaten speichern' }));
    await karte.findByText(/ist die GwG-Prüfung jetzt ein Entwurf/);
    expect(document.body.textContent).not.toMatch(/IN_REVIEW/);
    expect((await gespeichert()).allowActive).toBe(false);
    const pruefungen = await owner.gwgCheck.findMany({
      where: { clientId },
      orderBy: { createdAt: 'asc' },
    });
    expect(pruefungen.map((pruefung) => pruefung.status)).toEqual(['EXPIRED', 'DRAFT']);
  });

  // Zusatz zur Vollprüfung 2026-12-21: Die Kopie der Vertretungen scheiterte an der
  // Datenbankregel „nur bei Rechtsträgern“, und die Umstellung war dauerhaft unmöglich.
  it.each(['VERIFIED', 'REJECTED', 'EXPIRED'] as const)(
    'GWG-REPRESENTATIVE-AUTHORITY-001: stellt nach einer Prüfung mit Status %s auf eine natürliche Person um',
    async (status) => {
      const { id: vorherId } = await pruefungAbschliessen();
      if (status !== 'VERIFIED') {
        await owner.client.update({ where: { id: clientId }, data: { allowActive: false } });
        await owner.gwgCheck.update({ where: { id: vorherId }, data: { status } });
      }
      const daten = await geoeffnet(/^GwG-relevante/, { kind: 'NATPERS', name: 'Max Beispiel' });
      expect(await saveGwgFieldsAction(null, daten)).toMatchObject({ ok: true });
      expect(await gespeichert()).toMatchObject({ kind: 'NATPERS', allowActive: false });

      const [vorher, neu] = await owner.gwgCheck.findMany({
        where: { clientId },
        orderBy: { createdAt: 'asc' },
        include: { representatives: true, idDocuments: true },
      });
      expect(vorher).toMatchObject({
        id: vorherId,
        representatives: [{ fullName: 'Test-Vertretung' }],
      });
      expect(neu).toMatchObject({
        status: 'DRAFT',
        predecessorCheckId: vorherId,
        representativeNames: [],
        representatives: [],
        // Der Ausweis bleibt als nicht zugeordneter Nachweis zur Prüfung stehen.
        idDocuments: [
          { ownerName: 'Test-Vertretung', representativeSubjectId: null, verifiedAt: null },
        ],
      });
    },
  );

  // Zusatz zur Vollprüfung 2026-12-21: Das Formular baut sich mit dem gespeicherten
  // Stand neu auf; die Meldung muss das überstehen.
  it('zeigt die Speichermeldung der Steuerdaten auch nach dem Neuladen der Seite', async () => {
    const seite = () => ClientEditPage({ params: Promise.resolve({ id: clientId }) });
    const { rerender } = render(await seite());
    fireEvent.change(screen.getByLabelText('USt-ID'), { target: { value: 'DE123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Steuerdaten speichern' }));
    await screen.findByText('Steuerliche Stammdaten gespeichert.');
    rerender(await seite());
    expect(screen.getByLabelText<HTMLInputElement>('USt-ID').value).toBe('DE123456789');
    expect(screen.getByText('Steuerliche Stammdaten gespeichert.')).toBeTruthy();
  });

  // Zusatz zur Vollprüfung 2026-12-21: Feld und Action kennen dieselbe Höchstlänge.
  it.each([
    [
      /^Verwaltung/,
      saveAdminFieldsAction,
      ['datevNo', 'addisonNo', 'invoiceEmail', 'internalNotes'],
    ],
    [/^GwG-relevante/, saveGwgFieldsAction, ['name', 'street', 'postalCode', 'city', 'countryIso']],
  ] as const)(
    'begrenzt die Eingaben der Karte %s wie die Action',
    async (karte, action, felder) => {
      render(await ClientEditPage({ params: Promise.resolve({ id: clientId }) }));
      const form = screen.getByRole('heading', { name: karte }).closest('form')!;
      const laenge = (name: string) =>
        (form.elements.namedItem(name) as HTMLInputElement).maxLength;
      for (const name of felder) expect([name, laenge(name)]).toEqual([name, LIMITS[name]]);

      const daten = new FormData(form);
      for (const name of felder) daten.set(name, 'x'.repeat(LIMITS[name] + 1));
      const zuLang = await action(null, daten);
      expect(Object.keys(zuLang.fieldErrors ?? {}).sort()).toEqual([...felder].sort());

      for (const name of felder) daten.set(name, 'x'.repeat(LIMITS[name]));
      if (daten.has('invoiceEmail')) daten.set('invoiceEmail', 'rechnung@example.test');
      if (daten.has('countryIso')) daten.set('countryIso', 'AT');
      expect(await action(null, daten)).toMatchObject({ ok: true });
    },
  );

  /** Mandant mit abgeschlossener GwG-Prüfung und Freigabe. */
  async function pruefungAbschliessen() {
    const pruefung = await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: adminId,
      registerNumber: `HRB-${randomUUID()}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    return pruefung;
  }
});
