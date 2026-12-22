// @vitest-environment jsdom
// Fachkatalog: AUDIT-HASH-CHAIN-001
//
// Kanzlei-Stammdaten, Erscheinungsbild, Briefkopf, rechtliche Links,
// Datenschutzangaben, SMTP-Zugang und n8n-Verbindung gegen PostgreSQL als Rolle
// taxtronik_app: echte Seiten, echte Formularwerte, echte Actions. Ein Formular,
// das vor der Änderung einer anderen Person geöffnet wurde, setzt deren Angaben
// nicht zurück. Ersetzt sind Sitzung, next/cache, Router und Logger.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@taxtronik/db';
import type { ActionResult } from '@/server/actions/types';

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
vi.mock('@/server/auth/staff-page', () => ({ requireStaffPage: async () => m.session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import AdminPrivacyPage from '../../privacy/page';
import { savePrivacyConfigAction } from '../../privacy/actions';
import BrandingSettingsPage from '../branding/page';
import {
  saveBrandingAction,
  saveLegalAction,
  saveLetterheadAction,
  saveSellerInfoAction,
} from '../branding-actions';
import MailSettingsPage from '../mail/page';
import { resetSmtpAction, saveSmtpAction } from '../mail-actions';
import { resetN8nAction, saveN8nAction } from '../n8n-actions';
import N8nSettingsPage from '../n8n/page';
import SellerSettingsPage from '../seller/page';

const enabled = process.env['DB_TESTS'] === '1';
if (!enabled && process.env['CI'] === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

type Speichern = (vorher: null, daten: FormData) => Promise<ActionResult & { revision?: string }>;
type Werte = Record<string, string>;

const VERALTET = { ok: false, errorCode: 'CONFLICT', error: expect.stringMatching(/neu laden/) };

/** Je Formular: Pflichtangaben, die fremde Änderung und die eigene aus der alten Seite. */
const FORMULARE: Array<{
  name: string;
  seite: () => Promise<ReactElement>;
  feld: string;
  speichern: Speichern;
  key: string;
  grundstand: Werte;
  fremd: Werte;
  eigen: Werte;
}> = [
  {
    name: 'Kanzlei-Stammdaten',
    seite: SellerSettingsPage,
    feld: 'iban',
    speichern: saveSellerInfoAction,
    key: 'invoicing.seller',
    grundstand: { name: 'Kanzlei Beispiel', countryIso: 'DE', city: 'Musterstadt' },
    fremd: { city: 'Beispielstadt' },
    eigen: { phone: '030 123456' },
  },
  {
    name: 'Erscheinungsbild',
    seite: BrandingSettingsPage,
    feld: 'displayName',
    speichern: saveBrandingAction,
    key: 'branding',
    grundstand: { displayName: 'Kanzlei Beispiel', accentColor: '#112233' },
    fremd: { accentColor: '#445566' },
    eigen: { subtitle: 'Mandantenportal' },
  },
  {
    name: 'Briefkopf',
    seite: BrandingSettingsPage,
    feld: 'footnote',
    speichern: saveLetterheadAction,
    key: 'branding.letterhead',
    grundstand: { organisationName: 'Kanzlei Beispiel' },
    fremd: { contactLine: 'Tel. 030 123456' },
    eigen: { footnote: 'Fußnote' },
  },
  {
    name: 'Rechtliche Links',
    seite: AdminPrivacyPage,
    feld: 'impressumUrl',
    speichern: saveLegalAction,
    key: 'legal',
    grundstand: { impressumUrl: 'https://kanzlei.example.test/impressum' },
    fremd: { privacyUrl: 'https://kanzlei.example.test/datenschutz' },
    eigen: { impressumUrl: 'https://kanzlei.example.test/impressum-neu' },
  },
  {
    name: 'Datenschutzangaben',
    seite: AdminPrivacyPage,
    feld: 'responsibleBody',
    speichern: savePrivacyConfigAction,
    key: 'privacy.notice',
    grundstand: { responsibleBody: 'Kanzlei Beispiel, Musterstadt' },
    fremd: { drittlandServices: 'Dienst Beispiel' },
    eigen: { privacyContact: 'datenschutz@example.test' },
  },
  {
    name: 'SMTP-Zugang',
    seite: MailSettingsPage,
    feld: 'host',
    speichern: saveSmtpAction,
    key: 'mail.smtp',
    grundstand: { host: 'smtp-alt.example.test', port: '587', from: 'kanzlei@example.test' },
    fremd: { host: 'smtp-neu.example.test' },
    eigen: { replyTo: 'antwort@example.test' },
  },
];

(enabled ? describe : describe.skip)('Veraltete Kanzlei-Einstellungen (PostgreSQL)', () => {
  let db!: typeof import('@taxtronik/db');
  let owner!: PrismaClient;
  let tenantId = '';

  beforeAll(async () => {
    db = await import('@taxtronik/db');
    owner = db.prismaOwner;
    tenantId = (
      await owner.tenant.create({
        data: { slug: `stammdaten-${randomUUID()}`, name: 'Kanzlei Beispiel' },
      })
    ).id;
    const { id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${randomUUID()}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'unused',
        roles: { create: { role: 'ADMIN' } },
      },
    });
    m.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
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

  /** Formularwerte, wie der Browser sie nach dem Öffnen der Seite absendet. */
  async function geoeffnet(seite: () => Promise<ReactElement>, feld: string) {
    const { container, unmount } = render(await seite());
    const daten = new FormData(
      container.querySelector<HTMLInputElement>(`[name="${feld}"]`)!.form!,
    );
    unmount();
    return daten;
  }

  function mit(daten: FormData, werte: Werte): FormData {
    for (const [name, wert] of Object.entries(werte)) daten.set(name, wert);
    return daten;
  }

  const einstellung = async (key: string) =>
    (await owner.tenantSetting.findUnique({ where: { tenantId_key: { tenantId, key } } }))?.value;

  // Vollprüfung 2026-12-21 (N85), Nebenstellen mit ganzem Datensatz.
  it.each(FORMULARE)(
    '$name: die alte Seite setzt eine fremde Änderung nicht zurück',
    async ({ seite, feld, speichern, key, grundstand, fremd, eigen }) => {
      expect(await speichern(null, mit(await geoeffnet(seite, feld), grundstand))).toMatchObject({
        ok: true,
      });

      const alt = mit(await geoeffnet(seite, feld), eigen);
      const neu = mit(await geoeffnet(seite, feld), fremd);
      const gespeichert = await speichern(null, neu);
      expect(gespeichert).toMatchObject({ ok: true });
      const stand = await einstellung(key);
      expect(stand).toMatchObject(fremd);

      expect(await speichern(null, alt)).toMatchObject(VERALTET);
      expect(await einstellung(key)).toEqual(stand);

      // Der zurückgegebene und der neu geladene Stand gelten beide weiter.
      neu.set('expectedRevision', gespeichert.revision!);
      expect(await speichern(null, neu)).toMatchObject({ ok: true });
      expect(await speichern(null, mit(await geoeffnet(seite, feld), eigen))).toMatchObject({
        ok: true,
      });
      expect(await einstellung(key)).toMatchObject({ ...fremd, ...eigen });
    },
  );

  it.each(FORMULARE)(
    '$name: von zwei gleichzeitigen ersten Speicherungen gelingt eine',
    async ({ seite, feld, speichern, key, grundstand, fremd }) => {
      await owner.tenantSetting.deleteMany({ where: { tenantId, key } });
      const { invalidateBrandingCache } = await import('@/server/settings/branding');
      invalidateBrandingCache();
      const eins = mit(await geoeffnet(seite, feld), grundstand);
      const zwei = mit(await geoeffnet(seite, feld), { ...grundstand, ...fremd });
      const ergebnisse = await Promise.all([speichern(null, eins), speichern(null, zwei)]);
      expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
      expect(ergebnisse.filter((ergebnis) => !ergebnis.ok)).toEqual([
        expect.objectContaining(VERALTET),
      ]);
    },
  );

  it('legt einen inzwischen zurückgesetzten SMTP-Zugang nicht aus der alten Seite wieder an', async () => {
    const zugang = { host: 'smtp.example.test', port: '587', from: 'kanzlei@example.test' };
    const seite = () => geoeffnet(MailSettingsPage, 'host');
    expect(await saveSmtpAction(null, mit(await seite(), zugang))).toMatchObject({ ok: true });
    const alt = await seite();
    expect(await resetSmtpAction()).toMatchObject({ ok: true });
    expect(await saveSmtpAction(null, alt)).toMatchObject(VERALTET);
    expect(await einstellung('mail.smtp')).toBeUndefined();
  });

  describe('n8n-Verbindung', () => {
    const seite = () => geoeffnet(N8nSettingsPage, 'uiBaseUrl');
    const grundstand = {
      name: 'Kanzlei n8n',
      kind: 'SELF_HOSTED',
      routingMode: 'EXPLICIT',
      uiBaseUrl: 'https://n8n.example.test',
      callbackBaseUrl: 'https://konsole.example.test',
      webhookBaseUrl: '',
      apiBaseUrl: '',
    };
    const verbindung = () => owner.n8nConnection.findUnique({ where: { tenantId } });

    it('setzt eine fremde Änderung nicht zurück', async () => {
      expect(await saveN8nAction(null, mit(await seite(), grundstand))).toMatchObject({ ok: true });
      const alt = mit(await seite(), { name: 'n8n alt' });
      const neu = mit(await seite(), { uiBaseUrl: 'https://n8n-neu.example.test' });
      const gespeichert = await saveN8nAction(null, neu);
      expect(gespeichert).toMatchObject({ ok: true });

      expect(await saveN8nAction(null, alt)).toMatchObject(VERALTET);
      expect(await verbindung()).toMatchObject({
        name: 'Kanzlei n8n',
        uiBaseUrl: 'https://n8n-neu.example.test',
      });

      neu.set('expectedRevision', gespeichert.revision!);
      expect(await saveN8nAction(null, neu)).toMatchObject({ ok: true });
      expect(await saveN8nAction(null, mit(await seite(), { name: 'n8n neu' }))).toMatchObject({
        ok: true,
      });
      expect(await verbindung()).toMatchObject({ name: 'n8n neu' });
    });

    it('entfernt ein inzwischen hinterlegtes Signatur-Secret nicht', async () => {
      // Beim ersten Speichern kam das Secret aus der Umgebung der Testinstanz.
      await owner.n8nConnection.update({
        where: { tenantId },
        data: { signingSecretEncrypted: null },
      });
      const alt = await seite();
      const neu = mit(await seite(), { hmacSecret: 'synthetisches-signatur-secret-0123456789' });
      expect(await saveN8nAction(null, neu)).toMatchObject({ ok: true });
      expect(await saveN8nAction(null, alt)).toMatchObject(VERALTET);
      expect((await verbindung())?.signingSecretEncrypted).toEqual(expect.any(String));
    });

    it('richtet eine inzwischen zurückgesetzte Integration nicht wieder ein', async () => {
      const alt = await seite();
      expect(await resetN8nAction()).toMatchObject({ ok: true });
      expect(await saveN8nAction(null, alt)).toMatchObject(VERALTET);
      expect(await verbindung()).toMatchObject({ routingMode: 'DISABLED', enabled: false });
    });

    it('lässt von zwei gleichzeitigen Speicherungen nur eine zu', async () => {
      const [eins, zwei] = [
        mit(await seite(), { ...grundstand, name: 'n8n eins' }),
        mit(await seite(), { ...grundstand, uiBaseUrl: 'https://n8n-zwei.example.test' }),
      ];
      const ergebnisse = await Promise.all([saveN8nAction(null, eins), saveN8nAction(null, zwei)]);
      expect(ergebnisse.filter((ergebnis) => ergebnis.ok)).toHaveLength(1);
    });
  });
});
