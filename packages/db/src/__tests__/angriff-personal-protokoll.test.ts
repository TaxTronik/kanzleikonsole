// =============================================================================
// Protokoll und Speicherjournal in der Hand von Personal ohne Mandantenzugriff
// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-CLIENT-MODE-001, DOC-UPLOAD-JOURNAL-001,
// TCMS-SAMPLE-PROOF-001
// =============================================================================

import { describe, expect, it } from 'vitest';
import { buildDsgvoContactExport } from '../dsgvo-contact-export';
import { angriff } from '../testing/angriff';
import { KONTEXT, text, uuid, type Person } from '../testing/probewelt';

const [KANZLEI, LEITUNG] = KONTEXT.leitung;
const fremd = (tabelle: string) => uuid('vertraulich', tabelle);
const eigen = (tabelle: string) => uuid('offen', tabelle);

const ereignis = (art: string, akteur: string | null, vorgang: string, nachher = {}) =>
  `SELECT id, occurred_at FROM app.audit_record(${text(KANZLEI)}, ${text(art)}, ${akteur ? text(akteur) : 'NULL'},
     'probe', 'document', ${text(vorgang)}, NULL, ${text(JSON.stringify(nachher))}, NULL, NULL)`;

describe('AUDIT-HASH-CHAIN-001: Protokoll', () => {
  it.each<[Person]>([['fremd'], ['fachlich']])(
    '%s schreibt kein Ereignis unter fremder Kennung',
    (person) =>
      angriff([], async ({ versuche }) => {
        const schreibt = async (art: string, akteur: string | null) =>
          (await versuche(person, ereignis(art, akteur, eigen('document')))).werte?.length === 1;
        expect(await schreibt('STAFF', KONTEXT[person][1])).toBe(true);
        expect({
          alsLeitung: await schreibt('STAFF', LEITUNG),
          alsKontakt: await schreibt('CLIENT_CONTACT', eigen('client_contact')),
          alsSystem: await schreibt('SYSTEM', null),
        }).toEqual({ alsLeitung: false, alsKontakt: false, alsSystem: false });
      }),
  );

  it.each<[Person]>([['fremd'], ['kontakt'], ['leitung'], ['system']])(
    '%s datiert kein Ereignis zurück oder voraus',
    (person) =>
      angriff([], async ({ versuche }) => {
        const [, akteur, art] = KONTEXT[person];
        const { werte } = await versuche(
          person,
          `SELECT abs(extract(epoch FROM clock_timestamp() - occurred_at)) < 5 AS jetzt
             FROM (${ereignis(art, akteur || null, fremd('document'))}) e`,
        );
        expect(werte).toEqual([{ jetzt: true }]);
        // Eine Zeit nennt nur, wer die Zeile selbst anlegt; das darf keine Anwendungsrolle.
        for (const zeit of ["- interval '30 seconds'", "- interval '1 day'", "+ interval '1 day'"])
          expect(
            await versuche(
              person,
              `INSERT INTO audit_log (occurred_at, tenant_id, actor_type, actor_id, action, resource_type, prev_hash, this_hash)
               VALUES (clock_timestamp() ${zeit}, ${text(KANZLEI)}, ${text(art)}, nullif(${text(akteur)}, '')::uuid,
                       'probe', 'document', '', '')`,
            ),
          ).toMatchObject({ zeilen: null, fehler: '42501' });
      }),
  );

  // Bekannte Grenze (AUDIT-HASH-CHAIN-001, Abweichungen): Ein Eintrag nennt seinen Mandanten
  // nicht in einer eigenen Spalte. Die Seiten filtert die Anwendung (server/audit/client-scope.ts).
  it('Personal liest in der Datenbank auch Ereignisse zu gesperrten Mandanten', () =>
    angriff(
      [
        ereignis('STAFF', LEITUNG, fremd('document'), {
          clientId: fremd('client'),
          email: 'kontakt@example.test',
        }),
      ],
      async ({ versuche }) => {
        const { werte } = await versuche(
          'fremd',
          `SELECT after FROM audit_log WHERE after ->> 'clientId' = ${text(fremd('client'))}`,
        );
        expect(werte).toHaveLength(1);
      },
    ));

  it('ein Ereignis zu einem fremden Dokument holt es nicht in die DSGVO-Auskunft', () =>
    angriff(
      [
        `UPDATE dsgvo_request SET subject_type = 'CLIENT_CONTACT', type = 'ACCESS', status = 'RECEIVED',
           subject_ref_id = ${text(eigen('client_contact'))} WHERE id = ${text(eigen('dsgvo_request'))}`,
      ],
      async ({ begehe, als, tx }) => {
        // Das Protokoll des Pakets nennt die Kennung aus dem Ereignis; hier zählt der Titel.
        const nenntDokument = async () => {
          const { exportData } = await als('system', () =>
            buildDsgvoContactExport(tx, {
              tenantId: KANZLEI,
              requestId: eigen('dsgvo_request'),
              contactId: eigen('client_contact'),
              exportedBy: LEITUNG,
              generatedAt: new Date(),
            }),
          );
          return JSON.stringify(exportData['interactions']).includes(fremd('document'));
        };
        expect(await nenntDokument()).toBe(false);
        await begehe(
          'system',
          ereignis('CLIENT_CONTACT', eigen('client_contact'), fremd('document')),
        );
        expect(await nenntDokument()).toBe(false);
      },
    ));
});

it('TCMS-SAMPLE-PROOF-001: Los-Ziehungen nennen nur der Leitung die Analysen gesperrter Mandanten', () =>
  angriff(
    [`UPDATE risk_los_ziehung SET rahmen = ${text(JSON.stringify([fremd('risk_analysis')]))}`],
    async ({ versuche }) => {
      const liest = async (person: Person) =>
        (await versuche(person, 'SELECT DISTINCT rahmen FROM risk_los_ziehung')).werte;
      expect(await liest('leitung')).toEqual([{ rahmen: [fremd('risk_analysis')] }]);
      expect(await liest('fremd')).toEqual([]);
    },
  ));

describe('DOC-UPLOAD-JOURNAL-001: Speicherjournal', () => {
  it('Lohnberechtigte lesen keine Speicherorte gesperrter Mandanten', () =>
    angriff(
      [
        `UPDATE storage_orphan SET storage_key = v.storage_key FROM document_version v
          WHERE v.id = ${text(fremd('document_version'))} AND storage_orphan.id = ${text(eigen('storage_orphan'))}`,
      ],
      async ({ versuche, tx }) => {
        const [{ ort }] = await tx.$queryRawUnsafe<[{ ort: string }]>(
          `SELECT storage_key AS ort FROM document_version WHERE id = ${text(fremd('document_version'))}`,
        );
        const { werte } = await versuche(
          'fremd',
          `SELECT id FROM storage_orphan WHERE storage_key = ${text(ort)}`,
        );
        expect(werte).toEqual([]);
      },
    ));

  it('Lohnberechtigte merken nur den Speicherort eines eigenen, offenen Uploads vor', () => {
    const upload = (tabelle: 'offen' | 'vertraulich') => uuid(tabelle, 'payroll_attachment');
    const vormerken = (
      id: string,
      anders: { source?: string; intent?: boolean; ort?: string } = {},
    ) =>
      `INSERT INTO storage_orphan (id, tenant_id, source, intent, storage_bucket, storage_key, sha256, size_bytes, immutable)
       SELECT gen_random_uuid(), tenant_id, ${text(anders.source ?? 'payroll-upload-discarded')}, ${anders.intent ?? true},
              storage_bucket, ${anders.ort ?? 'storage_key'}, sha256('Probe'::bytea), 1, false
         FROM payroll_attachment WHERE id = ${text(id)}`;
    return angriff(
      [
        `DELETE FROM storage_orphan`,
        `UPDATE payroll_attachment SET status = 'PENDING'`,
        `UPDATE payroll_attachment SET storage_key = 'tenants/' || tenant_id || '/probe/' || id`,
      ],
      async ({ versuche, sql }) => {
        expect(await versuche('fremd', vormerken(upload('offen')))).toMatchObject({ zeilen: 1 });
        expect(await versuche('fremd', vormerken(upload('vertraulich')))).toMatchObject({
          zeilen: 0,
        });
        const abgelehnt = [
          vormerken(upload('offen'), { source: 'probe' }),
          vormerken(upload('offen'), { intent: false }),
          vormerken(upload('offen'), { ort: `storage_key || '-anders'` }),
        ];
        for (const befehl of abgelehnt)
          expect(await versuche('fremd', befehl)).toMatchObject({ fehler: '42501' });
        await sql('SET LOCAL session_replication_role = replica');
        await sql(`UPDATE payroll_attachment SET status = 'ACCEPTED'`);
        expect(await versuche('fremd', vormerken(upload('offen')))).toMatchObject({
          fehler: '42501',
        });
      },
    );
  });
});
