// Fachkatalog: DSGVO-CONSENT-SNAPSHOT-001, ACCESS-TENANT-RLS-001
// =============================================================================
// Im Portal widerruft ein Kontakt seine Einwilligung, er erteilt dort keine
// (settings/actions.ts, revokeOwnConsentAction). Ein übernommener Portalprozess trägt
// deshalb nur den Widerruf des Standes ein, den dieser Kontakt selbst abgegeben hat.
// Den Widerruf über die echte Action prüft einstellungen-db.test.ts der Webanwendung.
// =============================================================================
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  LEERE_EINWILLIGUNG as leer,
  portalwelt,
  WIDERRUFSVERMERK,
  type Portalwelt,
} from './angriff-portal-welt';

let welt: Portalwelt;

beforeAll(async () => {
  welt = await portalwelt();
  await welt.anmelden(welt.eigenes);
});
afterAll(() => welt.schliessen());

const HINWEIS = 'Datenschutzhinweise der Kanzlei Beispiel';
const wahl = (optionId: string, requiredSnapshot: boolean) => ({
  optionId,
  labelSnapshot: `Option ${optionId}`,
  descriptionSnapshot: null,
  section: 'OTHER',
  requiredSnapshot,
  recommendedSnapshot: false,
  serviceProviderSnapshot: null,
});
const PFLICHT = wahl('pflicht', true);
const erteilt = {
  ...leer,
  marketing: { ...leer.marketing, emailNewsletter: true, details: 'Mustertext' },
  optionSelections: [wahl('freiwillig', false), PFLICHT],
};
const widerrufen = { ...leer, optionSelections: [PFLICHT] };

interface Stand {
  consents: unknown;
  kontakt?: string | null;
  hinweis?: string;
  fassung?: number;
  widerruf?: boolean;
  notiz?: string;
  anzahl?: number;
}
const eintragen = (db: Portalwelt['admin'], quelle: string, stand: Stand) =>
  db.query(
    `INSERT INTO public.client_consent (tenant_id, client_id, notice_version, notice_snapshot,
            consents, source, signed_by_name, signed_by_contact, is_revocation, note)
     SELECT $1, $2, $3, $4, $5, $6, 'Max Beispiel', $7, $8, $9 FROM generate_series(1, $10)`,
    [
      welt.kanzlei,
      welt.eigenes.client,
      stand.fassung ?? 4,
      stand.hinweis ?? HINWEIS,
      JSON.stringify(stand.consents),
      quelle,
      stand.kontakt === undefined ? welt.eigenes.kontakt : stand.kontakt,
      stand.widerruf ?? true,
      stand.notiz ?? WIDERRUFSVERMERK,
      stand.anzahl ?? 1,
    ],
  );
const vorher = async (stand: Partial<Stand> = {}) => {
  await welt.admin.query('DELETE FROM public.client_consent WHERE client_id = $1', [
    welt.eigenes.client,
  ]);
  await eintragen(welt.admin, 'STAFF', { consents: erteilt, widerruf: false, ...stand });
};
const imPortal = (stand: Partial<Stand> = {}) =>
  eintragen(welt.portal, 'PORTAL', { consents: widerrufen, ...stand });
const ABGEWIESEN = { code: '42501' };

describe('Einwilligung aus dem Portalprozess', () => {
  beforeEach(() => vorher());

  it('nimmt den Widerruf des eigenen Standes an, aber nur einmal', async () => {
    await expect(imPortal({ anzahl: 2 })).rejects.toMatchObject(ABGEWIESEN);
    await expect(imPortal()).resolves.toMatchObject({ rowCount: 1 });
    await expect(imPortal()).rejects.toMatchObject(ABGEWIESEN);
  });

  it('nimmt den Widerruf eines Standes ohne Einzelauswahl an', async () => {
    await vorher({ consents: { marketing: { postal: true } } });
    await expect(imPortal({ consents: leer })).resolves.toMatchObject({ rowCount: 1 });
  });

  it.each<[string, Partial<Stand>]>([
    ['eine Erteilung', { consents: erteilt, widerruf: false }],
    ['eine Erteilung als Widerruf', { consents: erteilt }],
    [
      'eine neue Auswahl',
      { consents: { ...leer, optionSelections: [PFLICHT, wahl('neu', true)] } },
    ],
    [
      'eine geänderte Pflichtbestätigung',
      { consents: { ...leer, optionSelections: [{ ...PFLICHT, labelSnapshot: 'Erfunden' }] } },
    ],
    ['eine weggelassene Pflichtbestätigung', { consents: leer }],
    [
      'einen Empfänger',
      { consents: { ...widerrufen, thirdParties: [{ recipient: 'Beispiel GmbH' }] } },
    ],
    [
      'einen Freitext',
      { consents: { ...widerrufen, marketing: { ...leer.marketing, details: 'Erfunden' } } },
    ],
    ['einen erfundenen Hinweistext', { hinweis: 'Erfundener Hinweistext' }],
    ['eine andere Fassung', { fassung: 5 }],
    ['einen erfundenen Vermerk', { notiz: 'Neue Einwilligung liegt vor' }],
  ])('weist %s ab', async (_fall, stand) => {
    await expect(imPortal(stand)).rejects.toMatchObject(ABGEWIESEN);
  });

  it('weist den Widerruf eines Standes ab, den der Kontakt nicht abgegeben hat', async () => {
    await vorher({ kontakt: null });
    await expect(imPortal()).rejects.toMatchObject(ABGEWIESEN);
  });

  it('weist einen Eintrag ohne früheren Stand ab', async () => {
    await welt.admin.query('DELETE FROM public.client_consent WHERE client_id = $1', [
      welt.eigenes.client,
    ]);
    await expect(imPortal()).rejects.toMatchObject(ABGEWIESEN);
  });
});
