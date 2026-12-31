// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001, ACCESS-TENANT-RLS-001
//
// Widerruf der Einwilligung und Benachrichtigungsschalter gegen PostgreSQL als Portalprozess:
// die echte Seite und die echten Actions mit Sperre, Policies und Nachweis. Ersetzt sind Sitzung,
// Rate-Limit, Next-Cache, Logger und die Darstellungswahl.
import '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { emptyConsent } from '@/server/privacy/consent';
import { SHOWN_CLIENT_FIELD, SHOWN_CONTACT_FIELD } from '@/lib/shown-client';
import {
  alsKontakt,
  portalKontakte,
  VORGESPIELT,
  vorgespielt,
  type Portalkontakt,
} from '@/server/portal/__tests__/portal-kontakte';

const h = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => h.session }));
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/rate-limit', () => ({ checkPortalWriteLimit: async () => ({ ok: true }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/components/accessible-display', () => ({ AccessibleDisplaySettings: () => null }));

import { prisma, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { underPortalLayout } from '@/__tests__/portal-layout';
import { revokeOwnConsentAction, saveNotificationSettingAction } from '../actions';
import PortalSettingsPage from '../page';

const erteilt = () => {
  const consent = emptyConsent();
  consent.communication.emailTls = true;
  consent.marketing.emailNewsletter = true;
  return consent;
};

const erklaerung = (k: Portalkontakt) => ({
  tenantId: k.tenantId,
  clientId: k.clientId,
  noticeVersion: 1,
  noticeSnapshot: 'Hinweis im Beispiel',
  consents: erteilt(),
  source: 'PORTAL' as const,
  signedByName: 'Max Beispiel',
  signedByContact: k.contactId,
});

dbSuite('Einstellungen im Portal mit der Portalrolle', () => {
  let ich: Portalkontakt;
  let kollegin: Portalkontakt;
  let nachbar: Portalkontakt;

  const alsAngemeldet = (k: Portalkontakt) => {
    h.session = { user: { tenantId: k.tenantId, clientId: k.clientId, contactId: k.contactId } };
  };
  const formular = () => {
    const form = new FormData();
    form.set(SHOWN_CLIENT_FIELD, ich.clientId);
    form.set(SHOWN_CONTACT_FIELD, ich.contactId);
    return form;
  };
  const einwilligen = (k: Portalkontakt) => owner.clientConsent.create({ data: erklaerung(k) });
  const staende = (clientId: string) =>
    owner.clientConsent.findMany({ where: { clientId }, orderBy: { createdAt: 'asc' } });
  const nachweise = (tenantId: string, action: string) =>
    owner.auditLog.findMany({ where: { tenantId, action } });

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_portal');
  });

  beforeEach(async () => {
    ({ ich, kollegin, nachbar } = await portalKontakte());
    alsAngemeldet(ich);
  });

  it('zeigt die eigene Adresse und den Stand der Einwilligung', async () => {
    const { email } = await owner.clientContact.findUniqueOrThrow({ where: { id: ich.contactId } });
    const seite = async () => renderToStaticMarkup(await underPortalLayout(PortalSettingsPage()));
    const leer = await seite();
    expect(leer).toContain(email);
    expect(leer).toContain('keine aktive Datenschutz-Auswahl');

    await einwilligen(ich);
    expect(await seite()).toContain('Widerrufbare Auswahl zurückziehen');
  });

  it('widerruft den eigenen Stand mit Nachweis, auch bei gleichzeitigen Aufrufen nur einmal', async () => {
    await einwilligen(ich);
    expect(
      await Promise.all([1, 2, 3].map(() => revokeOwnConsentAction(null, formular()))),
    ).toEqual([{ ok: true }, { ok: true }, { ok: true }]);

    const [, widerruf, ...weitere] = await staende(ich.clientId);
    expect(weitere).toEqual([]);
    expect(widerruf).toMatchObject({
      isRevocation: true,
      source: 'PORTAL',
      signedByContact: ich.contactId,
      noticeSnapshot: 'Hinweis im Beispiel',
      consents: emptyConsent(),
    });
    expect(await nachweise(ich.tenantId, 'privacy.consent.revoke')).toMatchObject([
      { actorType: 'CLIENT_CONTACT', actorId: ich.contactId, resourceId: widerruf!.id },
    ]);
  });

  // Die Datenbank vergleicht den Widerruf mit dem bisherigen Stand (app.set_client_consent_time).
  it('widerruft einen Stand mit allen Angaben und lässt die Pflichtbestätigung stehen', async () => {
    const wahl = (optionId: string, section: string, requiredSnapshot: boolean) => ({
      ...{ optionId, section, requiredSnapshot, labelSnapshot: `Option ${optionId}` },
      serviceProviderSnapshot: { id: randomUUID(), name: 'Beispiel GmbH', category: 'IT' },
    });
    const pflicht = [wahl('p1', 'OTHER', true), wahl('p2', 'OTHER', true)];
    const consents = {
      communication: { emailTls: true, details: 'max@example.test' },
      thirdParties: [{ recipient: 'Beispiel GmbH' }],
      specialists: [{ entity: 'Muster GmbH' }],
      optionSelections: [
        pflicht[0]!,
        wahl('f', 'OTHER', false),
        wahl('m', 'MARKETING', true),
        pflicht[1]!,
      ],
    };
    await owner.clientConsent.create({ data: { ...erklaerung(ich), consents } });
    expect(await revokeOwnConsentAction(null, formular())).toEqual({ ok: true });
    const [, widerruf] = await staende(ich.clientId);
    expect(widerruf?.consents).toMatchObject({
      ...emptyConsent(),
      optionSelections: pflicht,
    });
  });

  it('widerruft nicht, was eine andere Person des Mandanten erklärt hat', async () => {
    await einwilligen(kollegin);
    expect(await revokeOwnConsentAction(null, formular())).toMatchObject({
      ok: false,
      error: expect.stringContaining('nicht Ihrem Portal-Kontakt zugeordnet'),
    });
    expect(await staende(ich.clientId)).toHaveLength(1);
    expect(await nachweise(ich.tenantId, 'privacy.consent.revoke')).toEqual([]);
  });

  it('schaltet nur die eigenen Benachrichtigungen um', async () => {
    expect(await saveNotificationSettingAction(null, formular())).toMatchObject({ ok: true });
    const schalter = async (k: Portalkontakt) =>
      (await owner.clientContact.findUniqueOrThrow({ where: { id: k.contactId } }))
        .notificationsEnabled;
    expect([await schalter(ich), await schalter(kollegin), await schalter(nachbar)]).toEqual([
      false,
      true,
      true,
    ]);
    expect(await nachweise(ich.tenantId, 'portal.notifications.toggle')).toMatchObject([
      { actorType: 'CLIENT_CONTACT', actorId: ich.contactId, resourceId: ich.contactId },
    ]);
  });

  it('nimmt keine Erklärung in fremdem Namen, für fremde Mandanten oder ohne Kontakt an', async () => {
    const erklaeren = (fuer: Portalkontakt) => (tx: TxClient) =>
      tx.clientConsent.create({ data: erklaerung(fuer), select: { id: true } });
    const verboten = { sqlState: '42501' };
    for (const fuer of [kollegin, nachbar])
      await dbAbgewiesen(() => alsKontakt(ich, erklaeren(fuer)), verboten);
    for (const actorType of VORGESPIELT)
      await dbAbgewiesen(() => vorgespielt(ich, actorType, erklaeren(ich)), verboten);
    expect(await staende(ich.clientId)).toEqual([]);
    expect(await staende(nachbar.clientId)).toEqual([]);

    const andere = await alsKontakt(ich, (tx) =>
      tx.clientContact.updateMany({
        where: { id: { in: [kollegin.contactId, nachbar.contactId] } },
        data: { notificationsEnabled: false },
      }),
    );
    expect(andere.count).toBe(0);
  });
});
