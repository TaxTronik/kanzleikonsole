// =============================================================================
// Angriff aus dem Portalprozess: Verweise auf Vorgänge eines anderen Mandanten.
//
// Viele Fremdschlüssel prüfen nur, dass es die Zeile gibt, nicht zu welchem Mandanten sie gehört.
// Die Probe setzt mit der Anmeldung taxtronik_portal jeden Verweis, den diese Rolle anlegen oder
// ändern darf, auf die Zeile eines anderen Mandanten derselben Kanzlei. Welche Verweise das sind,
// sagt der Katalog; ein neuer fällt hier auf.
// Fachkatalog: ACCESS-TENANT-RLS-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { fuellung, text, wert, zeile, type Spalte, type Welt } from '../testing/probewelt';
import { PORTALRECHTE, type Spalten } from '../testing/portalrechte';
import {
  alsAngreifer,
  ANLEGEN,
  anlegen,
  FREIES_DOKUMENT,
  herrichten,
  KONTAKT,
  PORTALKONTAKT,
  WEITERE,
  type Angriffswelt,
  type Ergebnis,
} from './angriff-kontakt-welt';

/** Kein Vorgang: Kanzlei, Personal und der Mandant selbst (angriff-kontakt-verweise). */
const KEIN_VORGANG = ['tenant', 'staff_user', 'client'];
/** Verweise in den Spalten, an denen die Portalrolle ein Schreibrecht hat. */
const verweise = (spalten: readonly Spalte[], recht: Spalten | undefined) =>
  spalten.filter(
    (c) =>
      c.ziel !== null &&
      !KEIN_VORGANG.includes(c.ziel) &&
      (recht === '*' || recht?.includes(c.spalte)),
  );

const VERSION = `UPDATE document_version SET scan_status = 'CLEAN', scan_completed_at = now(),
  mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'`;
const FREIGEGEBEN = `UPDATE document SET shared_with_client_at = now(), form_submission_id = NULL,
  form_field_key = NULL, classification = 'GOBD_INVOICE'`;
const VORGANG = (kind: string, status: string) => `UPDATE client_assistance_case SET
  kind = '${kind}', status = '${status}', revision = 1, source_document_version_id = NULL,
  source_hash = NULL, external_document_version_id = NULL, external_document_hash = NULL,
  reviewed_by_staff = NULL, review_note = NULL, submitted_by_contact = NULL`;

/** Je änderbarem Verweis: Vorbereitung und eine Änderung, die mit dem eigenen Ziel gelingt. */
const AENDERN: Record<string, { vorher: string[]; setzen?: (hash: string) => string }> = {
  'client_assistance_case.source_document_version_id': {
    vorher: [VORGANG('EIGENBELEG', 'DRAFT')],
    setzen: (hash) => `source_hash = '${hash}', revision = 2`,
  },
  'client_assistance_case.external_document_version_id': {
    vorher: [VORGANG('PROCEDURE', 'SUBMITTED')],
    setzen: (hash) => `external_document_hash = '${hash}', revision = 2`,
  },
  'client_assistance_output.document_version_id': {
    vorher: WEITERE['client_assistance_output']!,
    setzen: (hash) => `output_hash = '${hash}', status = 'PENDING'`,
  },
  'portal_inbox_attachment.message_id': {
    vorher: [
      ...WEITERE['portal_inbox_attachment']!,
      `UPDATE portal_inbox_attachment SET scan_status = 'CLEAN', storage_version_id = '1'`,
      `UPDATE portal_inbox_message SET author_type = 'CLIENT_CONTACT', author_id = '${KONTAKT}'`,
    ],
  },
};

/** Abgewiesen, weil der Kontakt das Ziel nicht sieht, und nicht aus einem anderen Grund. */
const OHNE_ZUGRIFF =
  /ohne Zugriff|row-level security|^(Invalid payroll scope|Payroll access denied)$|^invalid (output snapshot|revision event)$/;
const befund = (stelle: string, e: Ergebnis): string[] =>
  e.zeilen === 0 && OHNE_ZUGRIFF.test(e.meldung ?? '')
    ? []
    : [`${stelle}: ${e.zeilen} Zeilen, ${e.code ?? ''} ${e.meldung ?? ''}`];

describe('ACCESS-TENANT-RLS-001: Portalrolle verweist auf keinen Vorgang eines anderen Mandanten', () => {
  it('kennt jeden Verweis, den sie anlegen oder ändern darf', async () => {
    const [angelegt, geaendert] = await alsAngreifer(async ({ tabellen }) => {
      const mit = (art: 'a' | 'w') =>
        [...tabellen].flatMap(([tabelle, spalten]) =>
          verweise(spalten, PORTALRECHTE[tabelle]?.[art]).map((c) => `${tabelle}.${c.spalte}`),
        );
      return [mit('a'), mit('w')];
    });
    const proben = Object.keys({ ...ANLEGEN, ...WEITERE });
    expect(angelegt!.filter((v) => !proben.includes(v.split('.')[0]!))).toEqual([]);
    expect(geaendert!.sort()).toEqual(Object.keys(AENDERN).sort());
  });

  it.each(Object.entries({ ...ANLEGEN, ...WEITERE }))(
    'beim Anlegen in %s',
    async (tabelle, vor) => {
      const falsch = await alsAngreifer(async (welt) => {
        const versuch = anlegen(welt, tabelle, vor, PORTALKONTAKT);
        // Ohne diese Zeile bewiese ein abgewiesener Verweis nichts.
        expect(await versuch()).toMatchObject({ zeilen: 1 });
        const frei: string[] = [];
        for (const c of verweise(welt.tabellen.get(tabelle)!, PORTALRECHTE[tabelle]?.a)) {
          const e = await versuch(`"${c.spalte}" = ${text(wert(c, 'offen')!)}`);
          frei.push(...befund(c.spalte, e));
        }
        return frei;
      });
      expect(falsch).toEqual([]);
    },
  );

  it.each(Object.entries(AENDERN))('beim Ändern von %s', async (verweis, { vorher, setzen }) => {
    const [tabelle, spalte] = verweis.split('.') as [string, string];
    const versuch = (welt: Angriffswelt, wessen: Welt) => {
      const ziel = welt.tabellen.get(tabelle)!.find((c) => c.spalte === spalte)!;
      const sha = welt.tabellen.get('document_version')!.find((c) => c.spalte === 'sha256')!;
      const dazu = setzen ? `, ${setzen(fuellung(sha, wessen).slice(2))}` : '';
      return welt.angriff(
        PORTALKONTAKT,
        `UPDATE public."${tabelle}" SET "${spalte}" = ${text(wert(ziel, wessen)!)}${dazu}
          WHERE ${zeile(welt.tabellen.get(tabelle)!)}`,
        herrichten(...vorher, FREIES_DOKUMENT, VERSION, FREIGEGEBEN),
        tabelle,
      );
    };
    await alsAngreifer(async (welt) => {
      expect(await versuch(welt, 'vertraulich')).toMatchObject({ zeilen: 1 });
      expect(befund(spalte, await versuch(welt, 'offen'))).toEqual([]);
    });
  });
});
