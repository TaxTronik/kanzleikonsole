// =============================================================================
// Personal, Rechte, Einstellungen und Protokoll in der Datenbank
// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001,
// ACCESS-STAFF-PERMISSION-001, ABSENCE-CALENDAR-001, AUDIT-HASH-CHAIN-001
//
// Migrationen 20261229200000 bis 20261229200400. Wer eine Zeile überhaupt erreicht,
// misst schutzklassen.test.ts ohne Trigger. Hier steht, was vom Inhalt der Änderung
// abhängt: welche Spalte, welche Rolle, welche Einstellung, mit wirkenden Triggern.
// =============================================================================

import { describe, expect, it } from 'vitest';
import {
  feedUrl,
  inProbewelt,
  KONTEXT,
  LEITUNG,
  text,
  uuid,
  type Person,
  type Probewelt,
} from '../testing/probewelt';
import { VERSUCH } from '../testing/schutzprobe';

const KANZLEI = KONTEXT.leitung[0];
const konto = (person: Person) => KONTEXT[person][1];

/** Eigene Spalten, die jede Person an sich ändert (profile/actions.ts, dashboard/actions.ts). */
const EIGENE_SPALTEN = [
  'accessible_display',
  'accessible_display_contrast',
  'accessible_display_font_size',
  'accessible_display_reduce_motion',
  'accessible_display_spacing',
  'auth_revision',
  'dashboard_layout',
  'failed_login_count',
  'hardware_only_enabled_at',
  'last_login_at',
  'locked_until',
  'password_hash',
  'reminder_notify_mode',
  'tax_news_notify',
  'totp_backup_codes',
  'totp_enrolled_at',
  'totp_secret_enc',
  'totp_setup_started_at',
  'updated_at',
];

type Darf = (person: Person, befehl: string, vorher?: string) => Promise<boolean>;

/** Führt `lauf` in der Probewelt aus; `trigger` nennt Tabellen oder [Tabelle, Trigger]. */
const probe = (
  lauf: (darf: Darf, welt: Probewelt) => Promise<void>,
  ...trigger: Array<string | [tabelle: string, name: string]>
) =>
  inProbewelt(async (welt) => {
    await welt.sql(VERSUCH);
    for (const t of trigger)
      await (Array.isArray(t) ? welt.mitTriggern(...t) : welt.mitTriggern(t));
    const darf: Darf = async (person, befehl, vorher = '') => {
      const werte = [befehl, vorher, ...KONTEXT[person]].map(text).join(', ');
      const [zeile] = await welt.tx.$queryRawUnsafe<[{ ok: boolean }]>(
        `SELECT pg_temp.versuch(${werte}) AS ok`,
      );
      return zeile.ok;
    };
    await lauf(darf, welt);
  });

const rolleGeben = (person: Person, rolle: string) =>
  `INSERT INTO staff_role (staff_user_id, role) VALUES ('${konto(person)}', '${rolle}')`;
const rechtGeben = (person: Person, recht: string) =>
  `INSERT INTO staff_permission (staff_user_id, permission) VALUES ('${konto(person)}', '${recht}')`;
const kontoAendern = (person: Person, aenderung: string) =>
  `UPDATE staff_user SET ${aenderung} WHERE id = '${konto(person)}'`;
const einstellung = (schluessel: string, wert: string) =>
  `UPDATE tenant_setting SET ${wert} WHERE tenant_id = '${KANZLEI}' AND key = '${schluessel}'`;
/** Macht aus der Vertretung eine Person mit PARTNER, aus `fachlich` eine zweite. */
const PARTNER = `UPDATE staff_role SET role = 'PARTNER'
  WHERE staff_user_id IN ('${konto('vertretung')}', '${konto('fachlich')}')`;

describe('Rollen und Einzelrechte', () => {
  it('vergibt nur die Leitung, und nie an sich selbst', () =>
    probe(
      async (darf, { sql }) => {
        await sql(`DELETE FROM staff_permission WHERE staff_user_id IN
          ('${konto('leitung')}', '${konto('zustaendig')}', '${konto('ohneEinzelrecht')}')`);
        for (const person of ['zustaendig', 'gesperrt', 'pruefer', 'kontakt', 'system'] as const) {
          expect([person, await darf(person, rolleGeben('ohneEinzelrecht', 'PARTNER'))]).toEqual([
            person,
            false,
          ]);
          expect([
            person,
            await darf(person, rechtGeben('ohneEinzelrecht', 'ABSENCE_DECIDE')),
          ]).toEqual([person, false]);
        }
        expect(await darf('zustaendig', rolleGeben('zustaendig', 'ADMIN'))).toBe(false);
        expect(await darf('zustaendig', rechtGeben('zustaendig', 'PAYROLL_MANAGE'))).toBe(false);
        expect(await darf('leitung', rolleGeben('leitung', 'PARTNER'))).toBe(false);
        expect(await darf('leitung', rechtGeben('leitung', 'PAYROLL_MANAGE'))).toBe(false);

        expect(await darf('leitung', rolleGeben('ohneEinzelrecht', 'PARTNER'))).toBe(true);
        expect(await darf('leitung', rechtGeben('ohneEinzelrecht', 'PAYROLL_MANAGE'))).toBe(true);
      },
      'staff_role',
      'staff_permission',
    ));

  it('ADMIN vergibt nur ein ADMIN, nicht ein PARTNER', () =>
    probe(async (darf) => {
      expect(await darf('leitung', rolleGeben('ohneEinzelrecht', 'ADMIN'))).toBe(true);
      expect(await darf('vertretung', rolleGeben('ohneEinzelrecht', 'ADMIN'), PARTNER)).toBe(false);
      expect(await darf('vertretung', rolleGeben('ohneEinzelrecht', 'PARTNER'), PARTNER)).toBe(
        true,
      );
      const hochstufen = `UPDATE staff_role SET role = 'ADMIN'
        WHERE staff_user_id = '${konto('ohneEinzelrecht')}'`;
      expect(await darf('vertretung', hochstufen, PARTNER)).toBe(false);
    }, 'staff_role'));
});

describe('Konten', () => {
  it('am eigenen Konto ändert eine Person nur Zugangsdaten und Anzeige', () =>
    probe(
      async (darf, { tabellen }) => {
        const andererWert: Record<string, string> = {
          account_kind: `(CASE account_kind WHEN 'STAFF' THEN 'FIBU_AUDITOR' ELSE 'STAFF' END)::staff_account_kind`,
          reminder_notify_mode: `(SELECT max(m) FROM unnest(enum_range(NULL::reminder_notify_mode)) m)`,
        };
        const nachTyp: Record<string, (spalte: string) => string> = {
          bool: (s) => `NOT ${s}`,
          int4: (s) => `${s} + 1`,
          uuid: () => 'gen_random_uuid()',
          jsonb: () => `'[1]'`,
          timestamp: () => `'2001-01-01'`,
          timestamptz: () => `'2001-01-01'`,
        };
        const spalten = tabellen.get('staff_user')!;
        const erlaubt = async (person: Person) => {
          const liste: string[] = [];
          for (const { spalte, typ } of spalten) {
            const wert = andererWert[spalte] ?? nachTyp[typ]?.(spalte) ?? `'geaendert'`;
            if (await darf(person, kontoAendern(person, `${spalte} = ${wert}`))) liste.push(spalte);
          }
          return liste.sort();
        };
        expect(await erlaubt('zustaendig')).toEqual(EIGENE_SPALTEN);
        expect(await erlaubt('pruefer')).toEqual(EIGENE_SPALTEN);
      },
      ['staff_user', 'staff_user_column_guard'],
    ));

  it('ein gesperrtes Konto öffnet nur die Leitung', () =>
    probe(
      async (darf) => {
        const oeffnen = kontoAendern('gesperrt', 'active = true');
        for (const person of ['gesperrt', 'zustaendig', 'pruefer', 'kontakt', 'system'] as const) {
          expect([person, await darf(person, oeffnen)]).toEqual([person, false]);
        }
        expect(await darf('gesperrt', kontoAendern('gesperrt', `password_hash = 'neu'`))).toBe(
          false,
        );
        expect(await darf('leitung', oeffnen)).toBe(true);
      },
      ['staff_user', 'staff_user_column_guard'],
    ));

  it('Konten der Leitung ändert ein PARTNER nicht, Zugangsdaten nur ein ADMIN', () =>
    probe(
      async (darf) => {
        const kennwort = (person: Person) => kontoAendern(person, `password_hash = 'neu'`);
        const beruf = (person: Person) => kontoAendern(person, 'is_professional = true');
        expect(await darf('vertretung', beruf('leitung'), PARTNER)).toBe(false);
        expect(await darf('vertretung', kennwort('leitung'), PARTNER)).toBe(false);
        expect(await darf('vertretung', kennwort('fachlich'), PARTNER)).toBe(false);
        expect(await darf('vertretung', beruf('fachlich'), PARTNER)).toBe(true);
        expect(await darf('vertretung', kennwort('zustaendig'), PARTNER)).toBe(true);
        expect(await darf('leitung', kennwort('fachlich'), PARTNER)).toBe(true);
        // Auch ein zweiter ADMIN nicht: Das bleibt der Administrations-CLI.
        const zweiter = `UPDATE staff_role SET role = 'ADMIN' WHERE staff_user_id = '${konto('fachlich')}'`;
        expect(await darf('leitung', kennwort('fachlich'), zweiter)).toBe(false);
        expect(await darf('leitung', beruf('fachlich'), zweiter)).toBe(true);
      },
      ['staff_user', 'staff_user_column_guard'],
    ));

  it('ein Prüferkonto sieht nur sich selbst', () =>
    inProbewelt(async ({ als, tx }) => {
      const sichtbar = await als('pruefer', async () => ({
        konten: await tx.staffUser.findMany({ select: { id: true } }),
        rollen: await tx.staffRole.count(),
        einstellungen: await tx.tenantSetting.count(),
      }));
      expect(sichtbar).toEqual({ konten: [{ id: konto('pruefer') }], rollen: 0, einstellungen: 0 });
    }));
});

describe('Einstellungen', () => {
  it('den Zugriffsmodus ändert nur die Leitung, auch nicht durch Umbenennen', () =>
    probe(async (darf) => {
      const oeffnen = einstellung('access', `value = '{"clientAccessMode":"OPEN"}'`);
      const umbenennen = einstellung(
        'access',
        `key = 'tax-news.last-fetch-at.${konto('zustaendig')}'`,
      );
      for (const person of ['zustaendig', 'pruefer', 'gesperrt', 'kontakt'] as const) {
        expect([person, await darf(person, oeffnen)]).toEqual([person, false]);
      }
      expect(await darf('zustaendig', umbenennen)).toBe(false);
      expect(await darf('leitung', umbenennen)).toBe(false);
      expect(await darf('leitung', oeffnen)).toBe(true);
      expect(await darf('system', oeffnen)).toBe(true);
    }, 'tenant_setting'));
});

describe('Sperren zum Lesen', () => {
  // Diese Abläufe sperren Zeilen, die die Person nicht ändern darf: Leistet die Policy das
  // nicht, liefert FOR SHARE keine Zeile, und die Prüfung liefe ohne Fehler ins Leere.
  it.each([
    ['staff_user', 'server/gwg/professional-review.ts'],
    ['staff_role', 'server/gwg/professional-review.ts'],
    ['tenant_setting', 'server/gwg/screening-gate.ts'],
    ['document_type', 'server/documents/retag.ts'],
    ['kb_article', 'server/knowledge/article-links.ts'],
    ['form_template', 'app.freeze_submission_schema()'],
  ])('%s, gebraucht von %s', (tabelle) =>
    probe(async (darf) => {
      const sperren = `SELECT 1 FROM ${tabelle} FOR SHARE`;
      expect(await darf('zustaendig', sperren)).toBe(true);
      expect(await darf('kontakt', sperren)).toBe(false);
    }),
  );
});

describe('ABSENCE-CALENDAR-001: Urlaubsanträge', () => {
  const stelle = (person: Person, status: string) =>
    `INSERT INTO vacation_request (tenant_id, staff_id, start_date, end_date, workdays, status, updated_at)
     VALUES ('${KANZLEI}', '${konto(person)}', '2099-02-02', '2099-02-03', 2, '${status}', now())`;
  const setze = (person: Person, status: string) =>
    `UPDATE vacation_request SET status = '${status}' WHERE staff_id = '${konto(person)}'`;

  it('entscheidet eine andere Person mit ABSENCE_DECIDE', () =>
    probe(async (darf) => {
      expect(await darf('zustaendig', stelle('zustaendig', 'PENDING'))).toBe(true);
      expect(await darf('zustaendig', stelle('zustaendig', 'APPROVED'))).toBe(false);
      expect(await darf('zustaendig', stelle('leitung', 'PENDING'))).toBe(false);
      // Auch die Leitung entscheidet den eigenen Antrag nicht.
      for (const person of ['zustaendig', 'leitung'] as const) {
        const antrag = stelle(person, 'PENDING');
        expect(await darf(person, setze(person, 'APPROVED'), antrag)).toBe(false);
        expect(await darf(person, setze(person, 'CANCELLED'), antrag)).toBe(true);
      }
      expect(await darf('leitung', setze('zustaendig', 'APPROVED'))).toBe(true);
      expect(await darf('ohneEinzelrecht', setze('zustaendig', 'APPROVED'))).toBe(false);
    }));
});

describe('AUDIT-HASH-CHAIN-001: Protokoll', () => {
  const eintrag = (art: string, akteur: string) =>
    `SELECT id FROM app.audit_record('${KANZLEI}', '${art}', ${akteur ? `'${akteur}'` : 'NULL'},
       'probe', 'probe', NULL, NULL, NULL, NULL, NULL)`;

  it('legt jeder Akteur unter eigener Kennung an, der Systemprozess für andere', () =>
    probe(async (darf) => {
      for (const person of [
        'leitung',
        'zustaendig',
        'pruefer',
        'gesperrt',
        'kontakt',
        'kontaktGesperrt',
        'system',
      ] as const) {
        const [, akteur, art] = KONTEXT[person];
        expect([person, await darf(person, eintrag(art, akteur))]).toEqual([person, true]);
      }
      expect(await darf('system', eintrag('CLIENT_CONTACT', konto('kontakt')))).toBe(true);
      expect(await darf('kontakt', eintrag('STAFF', LEITUNG))).toBe(false);
      expect(await darf('kontakt', eintrag('CLIENT_CONTACT', konto('kontaktGesperrt')))).toBe(
        false,
      );
      expect(await darf('pruefer', eintrag('STAFF', LEITUNG))).toBe(false);
    }));

  it('liest das Personal ganz, jeder andere nur eigene Einträge', () =>
    inProbewelt(async ({ als, sql, tx }) => {
      await sql(eintrag('STAFF', LEITUNG));
      await sql(eintrag('CLIENT_CONTACT', konto('kontakt')));
      await sql(eintrag('STAFF', konto('pruefer')));
      const gesamt = await tx.auditLog.count({ where: { tenantId: KANZLEI } });
      const gelesen = async (person: Person) =>
        als(person, async () =>
          (await tx.auditLog.findMany({ select: { actorId: true } })).map((e) => e.actorId),
        );
      expect(await gelesen('ohneEinzelrecht')).toHaveLength(gesamt);
      expect(await gelesen('system')).toHaveLength(gesamt);
      expect(await gelesen('kontakt')).toEqual([konto('kontakt')]);
      expect(await gelesen('pruefer')).toEqual([konto('pruefer')]);
    }));
});

describe('Steuernachrichten', () => {
  const nachricht = (quelle: string) =>
    `INSERT INTO tax_news_item (source, guid, title, link)
     VALUES ('${quelle}', '${uuid('probe', 'nachricht')}', 'Probe', 'https://example.test/1')
     ON CONFLICT DO NOTHING RETURNING id`;

  it('legt eine Person nur aus dem eigenen aktiven Feed an', () =>
    probe(async (darf) => {
      const eigene = nachricht(feedUrl('vertraulich'));
      expect(await darf('zustaendig', eigene)).toBe(true);
      expect(await darf('zustaendig', eigene, 'UPDATE rss_feed SET active = false')).toBe(false);
      expect(await darf('leitung', eigene)).toBe(false);
      expect(await darf('system', eigene)).toBe(false);
      expect(await darf('zustaendig', nachricht(feedUrl('offen')))).toBe(false);
    }));
});
