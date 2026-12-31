// =============================================================================
// Eine Regel für gespeicherte Adressen in Datenbank und Anwendung
// Fachkatalog: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { istInterneAdresse } from '../interne-adresse';
import { mitAdminVerbindung } from '../testing/admin-verbindung';
import { KONTEXT, text, uuid } from '../testing/probewelt';
import { alsAngreifer } from './angriff-kontakt-welt';

const HOST = 'https://kanzlei.example.test';

const ERLAUBT = [
  '/staff',
  '/staff/',
  '/staff/calendar',
  '/staff?tab=1',
  "/staff/tax-deadlines/group?kind=UST&q=Muster%20(GmbH)..!~*'",
  '/staff/clients/1/subsumtion/2?view=recherche#kopf',
  '/staff/clients/1/tcms/kontrollen/K-1.2%20a',
  '/staff/suche?weiter=https%3A%2F%2Fandere.example&pfad=..%2F..',
];
const VERBOTEN = [
  '',
  'staff/calendar',
  '/staffel',
  '/portal/x',
  'https://anmeldung.example/staff/',
  '//anmeldung.example/staff',
  '/staff//anmeldung.example',
  '/staff/../portal/x',
  '/staff/./x',
  '/staff/..',
  '/staff/..?x',
  '/staff/%2e%2e/portal/x',
  '/staff/%2E./portal/x',
  '/staff/.%2e/portal/x',
  '/staff/%252e%252e/portal/x',
  '/staff/%2F%2Fanmeldung.example',
  '/staff/..%5cportal',
  '/staff/%5C%5Canmeldung.example',
  '/staff\\..\\portal',
  '/staff/x?y=\\',
  '/staff/.\n./portal',
  '/staff/.\t./portal',
  '/staff/\u0001x',
  '/staff/%00',
  '/staff/%0d%0aLocation:x',
  '/staff/x\n',
  '/staff/x y',
  ' /staff/calendar',
  'javascript:alert(1)//staff/',
];

/** Alle Pfade aus drei Teilen, die ein Browser verschieden liest. */
const TEILE = ['..', '.', '%2e%2e', '%2E.', '%252e%252e', '%2f', '%5c', '', '\t', '\n', '\\', 'x'];
const ZUSAMMENGESETZT = TEILE.flatMap((a) =>
  TEILE.flatMap((b) => TEILE.map((c) => `/staff/${a}/${b}/${c}`)),
);
const ALLE = [...ERLAUBT, ...VERBOTEN, ...ZUSAMMENGESETZT];

describe('interne Adresse', () => {
  it('nimmt Seiten der Oberfläche an und sonst nichts', () => {
    expect(ERLAUBT.filter((a) => !istInterneAdresse('staff', a))).toEqual([]);
    expect(VERBOTEN.filter((a) => istInterneAdresse('staff', a))).toEqual([]);
    expect([null, undefined, 7].filter((a) => istInterneAdresse('staff', a))).toEqual([]);
  });

  it('bleibt nach der Auflösung im Browser in der Oberfläche, auch zweimal dekodiert', () => {
    const angenommen = ALLE.filter((a) => istInterneAdresse('staff', a));
    expect(angenommen.length).toBeGreaterThan(ERLAUBT.length);
    for (const adresse of angenommen) {
      let pfad = adresse.split(/[?#]/, 1)[0]!;
      for (let runde = 0; runde < 3; runde++) {
        const { origin, pathname } = new URL(pfad, HOST);
        expect(origin, adresse).toBe(HOST);
        expect(pathname, adresse).toMatch(/^\/staff(\/|$)/);
        pfad = decodeURIComponent(pathname);
      }
    }
  });

  it('entscheidet in der Datenbank genauso', async () => {
    const zeilen = await mitAdminVerbindung(
      (admin) =>
        admin.$queryRaw<Array<{ adresse: string; staff: boolean; portal: boolean }>>`
        SELECT adresse, app.interne_adresse('staff', adresse) AS staff,
               app.interne_adresse('portal', replace(adresse, '/staff', '/portal')) AS portal
          FROM unnest(${ALLE}::text[]) adresse`,
    );
    expect(zeilen).toHaveLength(ALLE.length);
    expect(zeilen).toEqual(
      ALLE.map((adresse) => ({
        adresse,
        staff: istInterneAdresse('staff', adresse),
        portal: istInterneAdresse('portal', adresse.replaceAll('/staff', '/portal')),
      })),
    );
  });
});

describe('ACCESS-NOTIFICATION-RECIPIENT-001: gespeicherte Adressen', () => {
  it('nennen in Hinweis und Lesezeichen keine andere Oberfläche', () =>
    alsAngreifer(async ({ angriff }) => {
      const [kanzlei, ich] = KONTEXT.fremd;
      const befehle = {
        notification: (adresse: string) => `INSERT INTO notification
            (id, tenant_id, staff_id, client_id, kind, title, resource_type, resource_id, href)
          SELECT gen_random_uuid(), ${text(kanzlei)}, ${text(ich)}, id, 'REQUEST_RESPONDED', 'Probe',
                 'client', id::text, ${text(adresse)}
            FROM client WHERE id = ${text(uuid('offen', 'client'))}`,
        staff_bookmark: (adresse: string) => `INSERT INTO staff_bookmark
            (id, tenant_id, staff_id, resource_type, resource_id, label, href)
          VALUES (gen_random_uuid(), ${text(kanzlei)}, ${text(ich)}, 'probe', gen_random_uuid(),
                  'Probe', ${text(adresse)})`,
      };
      for (const [tabelle, befehl] of Object.entries(befehle)) {
        const versuch = (adresse: string) => angriff(KONTEXT.fremd, befehl(adresse), '', tabelle);
        expect(await versuch('/staff/calendar'), tabelle).toMatchObject({ zeilen: 1 });
        for (const adresse of ['/staff/%2e%2e/portal/x', '//anmeldung.example', 'javascript:x'])
          expect(await versuch(adresse), `${tabelle} ${adresse}`).toMatchObject({
            zeilen: 0,
            regel: `${tabelle}_href_check`,
          });
      }
    }));

  it.each([
    ['mail_outbox', 'staff_href', 'staff'],
    ['login_link_request', 'return_to', 'portal'],
  ])('%s.%s liegt in der eigenen Oberfläche', async (tabelle, spalte, bereich) => {
    const [{ bedingung }] = await mitAdminVerbindung((admin) =>
      admin.$queryRawUnsafe<[{ bedingung: string }]>(
        `SELECT pg_get_expr(conbin, conrelid) AS bedingung FROM pg_constraint
          WHERE conname = '${tabelle}_${spalte}_check'`,
      ),
    );
    expect(bedingung).toContain(`app.interne_adresse('${bereich}'::text, ${spalte})`);
  });
});
