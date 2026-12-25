// @vitest-environment jsdom
// Eigene Mandantenfelder gegen PostgreSQL (Rolle taxtronik_app): echte Seite,
// echter Klick auf „Speichern“ und echte Action. Ersetzt sind Sitzung,
// next/cache, Router und Logger. Vollprüfung 2026-12-21 (M93): Unzulässige
// Eingaben werden abgewiesen statt geleert, unberührte Altwerte bleiben stehen und
// Änderungen anderer Personen werden nicht überschrieben.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';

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

import { saveCustomFieldValuesAction } from '../../../../admin/custom-fields/actions';
import { CustomFieldsCockpitCard } from '../../cockpit-cards';
import ClientEditPage from '../page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const OPTIONEN = [
  { value: 'klein', label: 'Klein' },
  { value: 'gross', label: 'Groß' },
];

(enabled ? describe : describe.skip)('Eigene Mandantenfelder (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';
  let clientId = '';
  const feldId: Record<string, string> = {};

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `felder-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    const staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'unused',
          roles: { create: [{ role: 'ADMIN' }] },
        },
      })
    ).id;
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    for (const [key, type, label] of [
      ['notiz', 'TEXT', 'Notiz'],
      ['akte', 'URL', 'Aktenlink'],
      ['groesse', 'SELECT', 'Größe'],
      ['stichtag', 'DATE', 'Stichtag'],
      ['newsletter', 'CHECKBOX', 'Rundschreiben'],
    ] as const) {
      feldId[key] = (
        await owner.clientCustomFieldDef.create({
          data: { tenantId, key, type, label, ...(type === 'SELECT' ? { options: OPTIONEN } : {}) },
        })
      ).id;
    }
  });

  beforeEach(async () => {
    await owner.clientCustomFieldDef.update({
      where: { id: feldId['groesse']! },
      data: { options: OPTIONEN, active: true },
    });
    clientId = (
      await owner.client.create({
        data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH', allowActive: false },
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

  const gespeichert = async () => {
    const werte = await owner.clientCustomFieldValue.findMany({ where: { clientId } });
    return Object.fromEntries(
      Object.entries(feldId).map(([key, id]) => [
        key,
        werte.find((wert) => wert.fieldId === id)?.value,
      ]),
    );
  };
  const ereignisse = () =>
    owner.auditLog.findMany({
      where: { tenantId, resourceId: clientId, action: 'client_custom_field.values.update' },
      orderBy: { id: 'asc' },
      select: { before: true, after: true },
    });
  const hinterlegen = (werte: Record<string, unknown>) =>
    owner.clientCustomFieldValue.createMany({
      data: Object.entries(werte).map(([key, value]) => ({
        tenantId,
        clientId,
        fieldId: feldId[key]!,
        value: value as string,
      })),
    });
  async function oeffnen() {
    render(await ClientEditPage({ params: Promise.resolve({ id: clientId }) }));
  }
  const eingeben = (label: string, wert: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value: wert } });
  const speichern = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Custom-Felder speichern' }));

  it('weist einen Link ohne https:// mit dem Feldnamen ab und behält die Eingabe', async () => {
    await oeffnen();
    eingeben('Aktenlink', 'www.example.de');
    eingeben('Notiz', 'a');
    speichern();
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Aktenlink: .*https:\/\//);
    expect(screen.queryByText(/^Gespeichert/)).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Aktenlink').value).toBe('www.example.de');
    expect(await gespeichert()).toMatchObject({ akte: undefined, notiz: undefined });

    eingeben('Aktenlink', 'https://www.example.de/akte');
    speichern();
    await screen.findByText(/^Gespeichert/);
    expect(await gespeichert()).toMatchObject({ akte: 'https://www.example.de/akte', notiz: 'a' });
  });

  it('lässt eine Auswahl stehen, deren Option inzwischen fehlt', async () => {
    await hinterlegen({ groesse: 'gross', notiz: 'a' });
    await owner.clientCustomFieldDef.update({
      where: { id: feldId['groesse']! },
      data: { options: [OPTIONEN[0]!, { value: 'gro', label: 'Groß' }] },
    });
    await oeffnen();
    const auswahl = screen.getByLabelText<HTMLSelectElement>('Größe');
    expect(auswahl.selectedOptions[0]!.textContent).toMatch(/^gross .*nicht mehr/);
    eingeben('Notiz', 'b');
    speichern();
    await screen.findByText(/^Gespeichert/);
    expect(await gespeichert()).toMatchObject({ groesse: 'gross', notiz: 'b' });
    // Im Protokoll steht nur, was geändert wurde (das Häkchen erstmals als „Nein“).
    expect(await ereignisse()).toEqual([
      { before: { notiz: 'a', newsletter: null }, after: { notiz: 'b', newsletter: false } },
    ]);

    eingeben('Größe', 'gro');
    speichern();
    await waitFor(async () => expect(await gespeichert()).toMatchObject({ groesse: 'gro' }));
    eingeben('Größe', '');
    speichern();
    await waitFor(async () => expect(await gespeichert()).toMatchObject({ groesse: null }));
  });

  it('überschreibt ein inzwischen geändertes Feld nicht und nennt es', async () => {
    await hinterlegen({ notiz: 'a', akte: 'https://www.example.de/alt' });
    await oeffnen();
    expect(await direkt({ notiz: 'von anderer Person' })).toMatchObject({ ok: true });

    eingeben('Notiz', 'b');
    eingeben('Aktenlink', 'https://www.example.de/neu');
    speichern();
    expect((await screen.findByRole('alert')).textContent).toMatch(/^Notiz: .*neu laden/);
    expect(await gespeichert()).toMatchObject({
      notiz: 'von anderer Person',
      akte: 'https://www.example.de/alt',
    });

    // Ein anderes Feld derselben Karte bleibt speicherbar.
    eingeben('Notiz', 'a');
    speichern();
    await screen.findByText(/^Gespeichert/);
    expect(await gespeichert()).toMatchObject({
      notiz: 'von anderer Person',
      akte: 'https://www.example.de/neu',
    });
  });

  it('macht ein inzwischen gesetztes Häkchen nicht rückgängig', async () => {
    await oeffnen();
    expect(await direkt({ newsletter: true })).toMatchObject({ ok: true });
    eingeben('Notiz', 'b');
    speichern();
    await screen.findByText(/^Gespeichert/);
    expect(await gespeichert()).toMatchObject({ notiz: 'b', newsletter: true });
    expect(screen.getByLabelText<HTMLInputElement>('Rundschreiben').checked).toBe(true);

    // Danach gilt der gespeicherte Stand: Das Häkchen lässt sich wieder entfernen.
    fireEvent.click(screen.getByLabelText('Rundschreiben'));
    speichern();
    await waitFor(async () => expect(await gespeichert()).toMatchObject({ newsletter: false }));
  });

  it('lässt von zwei gleichzeitigen Änderungen desselben Feldes nur eine zu', async () => {
    // Beide öffnen denselben Stand; läse jeder Aufruf selbst, könnte der erste schon fertig sein.
    const stand = await gespeichert();
    const ergebnisse = await Promise.all([
      direkt({ notiz: 'eins' }, stand),
      direkt({ notiz: 'zwei' }, stand),
    ]);
    expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
    expect(await ereignisse()).toHaveLength(1);
  });

  it('zeigt in der Mandantenakte die Bezeichnung der Auswahl', async () => {
    await hinterlegen({ groesse: 'gross' });
    const [defs, values] = await Promise.all([
      owner.clientCustomFieldDef.findMany({ where: { id: feldId['groesse']! } }),
      owner.clientCustomFieldValue.findMany({ where: { clientId } }),
    ]);
    render(<CustomFieldsCockpitCard defs={defs} values={values} />);
    expect(screen.getByRole('definition').textContent).toBe('Groß');
  });

  /** Speichert ohne Oberfläche, ausgehend vom gerade gespeicherten oder dem genannten Stand. */
  const direkt = async (werte: Record<string, unknown>, geladen?: Record<string, unknown>) => {
    const stand = geladen ?? (await gespeichert());
    const jeFeld = (wertVon: (key: string) => unknown) =>
      Object.fromEntries(Object.keys(werte).map((key) => [feldId[key]!, wertVon(key)]));
    return saveCustomFieldValuesAction({
      clientId,
      values: jeFeld((key) => werte[key]),
      loaded: jeFeld((key) => stand[key] ?? null),
    });
  };

  it.each([
    ['groesse', 'riesig', /^Größe: /],
    ['stichtag', 'morgen', /^Stichtag: /],
    ['stichtag', '2026-02-30', /^Stichtag: /],
    ['akte', 'javascript:alert(1)', /^Aktenlink: /],
  ])('weist für %s den Wert „%s“ ab und ändert nichts', async (key, wert, meldung) => {
    await hinterlegen({ notiz: 'a' });
    expect(await direkt({ notiz: 'b', [key]: wert })).toMatchObject({
      ok: false,
      error: expect.stringMatching(meldung),
    });
    expect(await gespeichert()).toMatchObject({ notiz: 'a', [key]: undefined });
    expect(await ereignisse()).toEqual([]);
  });

  it('nimmt einen unveränderten Altwert an, ohne ihn zu ändern oder zu protokollieren', async () => {
    await hinterlegen({ groesse: 'riesig', akte: 'www.example.de', notiz: 'a' });
    expect(await direkt({ groesse: 'riesig', akte: 'www.example.de', notiz: 'b' })).toMatchObject({
      ok: true,
    });
    expect(await gespeichert()).toMatchObject({
      groesse: 'riesig',
      akte: 'www.example.de',
      notiz: 'b',
    });
    expect(await ereignisse()).toEqual([{ before: { notiz: 'a' }, after: { notiz: 'b' } }]);
  });

  it('meldet ein Feld, das inzwischen deaktiviert wurde, statt die Eingabe zu verwerfen', async () => {
    await owner.clientCustomFieldDef.update({
      where: { id: feldId['groesse']! },
      data: { active: false },
    });
    expect(await direkt({ notiz: 'b', groesse: 'klein' })).toMatchObject({
      ok: false,
      errorCode: 'CONFLICT',
      error: expect.stringMatching(/neu laden/),
    });
    expect(await gespeichert()).toMatchObject({ notiz: undefined, groesse: undefined });
  });
});
