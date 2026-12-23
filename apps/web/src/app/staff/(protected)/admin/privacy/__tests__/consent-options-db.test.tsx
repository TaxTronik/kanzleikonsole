// @vitest-environment jsdom
// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001
//
// Einwilligungskatalog auf der Seite Datenschutz, echte Seite und Actions gegen
// PostgreSQL (Rolle taxtronik_app). Die Felder liegen im State des Formulars und
// folgen keinem Neuaufbau der Seite. Der mitgesendete Stand darf es auch nicht:
// Sonst ersetzt ein länger offenes Formular den Katalog einer anderen Person,
// ohne dass die Action den Konflikt erkennt.
import { randomUUID } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertLoopbackDatabase,
  createInboxStaff,
  staffSessionOf,
} from '@/server/inbox/__tests__/inbox-db-fixture';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { prisma, prismaOwner as owner } from '@taxtronik/db';
import { defaultConsentOptionsCatalog, type ConsentOptionsCatalog } from '@/server/privacy/consent';
import AdminPrivacyPage from '../page';
import { saveConsentOptionsAction } from '../actions';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}
if (enabled) assertLoopbackDatabase('DB_TESTS');

const KEY = 'privacy.consent_options';

(enabled ? describe : describe.skip)('Einwilligungskatalog (PostgreSQL)', () => {
  let tenantId = '';
  let adminId = '';
  let andereId = '';

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(role?.name).toBe('taxtronik_app');
    tenantId = (
      await owner.tenant.create({
        data: { slug: `einwilligung-${randomUUID()}`, name: 'Musterkanzlei' },
      })
    ).id;
    adminId = await createInboxStaff(owner, tenantId, { role: 'ADMIN' });
    andereId = await createInboxStaff(owner, tenantId, {
      role: 'PARTNER',
      fullName: 'Erika Beispiel',
    });
  });
  beforeEach(async () => {
    await owner.tenantSetting.deleteMany({ where: { tenantId, key: KEY } });
    h.session = staffSessionOf(tenantId, adminId, 'ADMIN');
  });
  afterEach(cleanup);

  const gespeichert = () =>
    owner.tenantSetting.findUnique({
      where: { tenantId_key: { tenantId, key: KEY } },
    });
  const option = async (label: string) => {
    const { options } = (await gespeichert())!.value as unknown as ConsentOptionsCatalog;
    return options.find((eintrag) => eintrag.label === label);
  };

  /** Eine zweite Person speichert den Katalog in einem eigenen Browser. */
  async function andereSpeichert(neu: string): Promise<void> {
    const stand = await gespeichert();
    const katalog = (stand?.value as unknown as ConsentOptionsCatalog | undefined) ?? {
      ...defaultConsentOptionsCatalog(),
    };
    const daten = new FormData();
    daten.set('expectedRevision', stand?.updatedAt.toISOString() ?? 'missing');
    daten.set(
      'catalogJson',
      JSON.stringify({
        ...katalog,
        options: [
          ...katalog.options,
          {
            id: randomUUID(),
            builtin: false,
            section: 'OTHER',
            label: neu,
            description: null,
            active: true,
            required: true,
            recommended: false,
            sortOrder: 5000,
            serviceProviderId: null,
          },
        ],
      }),
    );
    const eigene = h.session;
    h.session = staffSessionOf(tenantId, andereId, 'PARTNER');
    expect(await saveConsentOptionsAction(null, daten)).toMatchObject({ ok: true });
    h.session = eigene;
  }

  const formular = () =>
    within(screen.getByRole('button', { name: 'Eigene Option anlegen' }).closest('form')!);
  const eigeneOption = (label: string) => {
    fireEvent.click(formular().getByRole('button', { name: 'Eigene Option anlegen' }));
    fireEvent.change(formular().getAllByLabelText('Bezeichnung der Einwilligung').at(-1)!, {
      target: { value: label },
    });
  };
  const speichern = () =>
    fireEvent.click(formular().getByRole('button', { name: 'Optionen speichern' }));

  it('überschreibt nach einem Neuaufbau der Seite keine Änderung einer anderen Person', async () => {
    const { rerender } = render(await AdminPrivacyPage());
    await andereSpeichert('Erfasst von der zweiten Person');
    // Etwa das Speichern der Hinweise darüber baut die Seite mit dem neuen Stand auf.
    rerender(await AdminPrivacyPage());
    eigeneOption('Eigene Angabe');
    speichern();

    expect(await formular().findByText(/zwischenzeitlich geändert/)).toBeTruthy();
    expect(await option('Eigene Angabe')).toBeUndefined();
    expect(await option('Erfasst von der zweiten Person')).toMatchObject({
      active: true,
      required: true,
    });
  });

  it('speichert mehrmals nacheinander, auch bevor die Seite neu geladen ist', async () => {
    const { rerender } = render(await AdminPrivacyPage());
    eigeneOption('Erste');
    speichern();
    await waitFor(async () => expect(await gespeichert()).not.toBeNull());
    expect(await formular().findByText('Einwilligungsoptionen wurden gespeichert.')).toBeTruthy();
    eigeneOption('Zweite');
    speichern();
    await waitFor(async () => expect(await option('Zweite')).toMatchObject({ active: true }));

    rerender(await AdminPrivacyPage());
    eigeneOption('Dritte');
    speichern();
    await waitFor(async () => expect(await option('Dritte')).toMatchObject({ active: true }));
    expect(await option('Erste')).toMatchObject({ active: true });
  });
});
