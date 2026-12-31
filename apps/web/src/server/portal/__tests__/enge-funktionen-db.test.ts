// Fachkatalog: ACCESS-TENANT-RLS-001, ACCESS-CLIENT-MODE-001, POA-SIGNING-CONFIRMATION-001,
// ACCESS-NOTIFICATION-RECIPIENT-001, PORTAL-INBOX-SUBMISSION-001, DOC-PORTAL-SHARING-001,
// TCMS-AKTEUR-001, TCMS-NACHWEIS-001, FIBU-NACHWEIS-001
//
// Was ein Kontakt von Personen, Einstellungen und Dokumenten der Kanzlei erfährt und welche
// Zeilen er sperrt, gegen PostgreSQL mit der App-Rolle. Die Probe nimmt ihm alle Rechte,
// die kein Portalweg braucht; übrig bleiben die Funktionen.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { openPortalFixture } from '@taxtronik/db/testing/gwg-fixture';
import { portalprobeAn, portalprobeAus } from '@taxtronik/db/testing/portalrechte';
import { prisma, prismaOwner as owner, withTenantContext, type TxClient } from '@taxtronik/db';
import { isModeTenantModuleEnabled } from '@taxtronik/db/tenant-modules';
import { readTenantSettingValue } from '@taxtronik/db/tenant-settings';
import { buildPoaSigningSnapshot } from '@/server/poa/signing-snapshot';
import { portalResponsibleStaffTx, portalStaffNamesTx, portalStaffOptionsTx } from '../staff';

type Person = 'admin' | 'betreuung' | 'steuer' | 'fachlich' | 'ehemals' | 'pruefer';
type Dokument = 'freigegeben' | 'intern' | 'vollmacht';

dbSuite('Enge Funktionen für das Portal', () => {
  const person = {} as Record<Person, string>;
  const dokument = {} as Record<Dokument, string>;
  let tenantId = '';
  let clientId = '';
  let contactId = '';
  let kollegin = '';
  let fremderKontakt = '';
  let fremdePerson = '';
  let poaId = '';

  const alsKontakt = <T>(work: (tx: TxClient) => Promise<T>, actorId = contactId) =>
    withTenantContext({ tenantId, actorId, actorType: 'CLIENT_CONTACT' }, work);
  const rufe = (sql: string, actorId = contactId) =>
    alsKontakt((tx) => tx.$queryRawUnsafe<Array<Record<string, unknown>>>(sql), actorId);

  beforeAll(async () => {
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_app');
    const kanzlei = async (name: string) =>
      (await owner.tenant.create({ data: { slug: `eng-${randomUUID()}`, name } })).id;
    const mitarbeiter = async (tenant: string, fullName: string, daten: object = {}) =>
      (
        await owner.staffUser.create({
          data: {
            tenantId: tenant,
            email: `${randomUUID()}@example.test`,
            fullName,
            passwordHash: 'geheim',
            roles: { create: { role: 'EMPLOYEE' } },
            ...daten,
          },
        })
      ).id;
    const mandant = async (tenant: string, verifiedBy: string) => {
      const { id } = await owner.client.create({
        data: { tenantId: tenant, kind: 'JURPERS', name: 'Beispiel GmbH' },
      });
      await openPortalFixture(owner, { tenantId: tenant, clientId: id, verifiedBy });
      return id;
    };
    const kontakt = async (tenant: string, client: string) =>
      (
        await owner.clientContact.create({
          data: {
            tenantId: tenant,
            clientId: client,
            fullName: 'Max Beispiel',
            email: `${randomUUID()}@example.test`,
          },
        })
      ).id;

    tenantId = await kanzlei('Kanzlei Beispiel');
    const leitung = { roles: { create: { role: 'ADMIN' } } };
    person.admin = await mitarbeiter(tenantId, 'Ada Probe', leitung);
    person.betreuung = await mitarbeiter(tenantId, 'Berta Probe');
    person.steuer = await mitarbeiter(tenantId, 'Clara Probe', { isProfessional: true });
    person.fachlich = await mitarbeiter(tenantId, 'Dora Probe');
    person.ehemals = await mitarbeiter(tenantId, 'Emma Probe', { active: false });
    person.pruefer = await mitarbeiter(tenantId, 'Frida Probe', {
      accountKind: 'FIBU_AUDITOR',
      roles: undefined,
    });
    clientId = await mandant(tenantId, person.admin);
    contactId = await kontakt(tenantId, clientId);
    kollegin = await kontakt(tenantId, clientId);
    for (const [staffId, role] of [
      [person.betreuung, 'HAUPTBEARBEITER'],
      [person.steuer, 'BERUFSTRAEGER'],
      [person.betreuung, 'BERUFSTRAEGER'],
      [person.ehemals, 'HAUPTBEARBEITER'],
      [person.fachlich, 'FACHLICH'],
    ] as const)
      await owner.clientResponsibility.create({ data: { tenantId, clientId, staffId, role } });
    await owner.tenantSetting.createMany({
      data: [
        { tenantId, key: 'branding', value: { displayName: 'Kanzlei Muster' } },
        { tenantId, key: 'modules', value: { poaMode: 'OFF' } },
        { tenantId, key: 'smtp', value: { password: 'geheim' } },
      ],
    });
    const neuesDokument = async (title: string, sharedWithClientAt: Date | null) =>
      await owner.document.create({
        data: {
          tenantId,
          clientId,
          title,
          classification: 'GENERAL',
          mimeType: 'application/pdf',
          sharedWithClientAt,
          versions: {
            create: {
              versionNo: 1,
              storageKey: `probe/${randomUUID()}`,
              storageBucket: 'quarantine',
              sha256: Buffer.alloc(32, 7),
              sizeBytes: 10n,
              createdById: person.admin,
            },
          },
        },
        include: { versions: true },
      });
    dokument.freigegeben = (await neuesDokument('Freigegeben', new Date())).id;
    dokument.intern = (await neuesDokument('Intern', null)).id;
    const vollmacht = await neuesDokument('Vollmacht', null);
    dokument.vollmacht = vollmacht.id;
    const inhalt = {
      subject: 'Vollmacht',
      scope: '',
      signerName: 'Max Beispiel',
      signerEmail: 'max.beispiel@example.test',
      validFrom: new Date('2026-01-01T00:00:00Z'),
      validUntil: null,
    };
    const { id: versionId, sha256 } = vollmacht.versions[0]!;
    poaId = (
      await owner.powerOfAttorney.create({
        data: {
          ...inhalt,
          tenantId,
          clientId,
          signerContactId: contactId,
          documentId: vollmacht.id,
          createdByStaff: person.admin,
        },
      })
    ).id;
    const versand = buildPoaSigningSnapshot({
      ...inhalt,
      document: { documentId: vollmacht.id, versionId, sha256 },
    });
    await owner.powerOfAttorney.update({
      where: { id: poaId },
      data: {
        status: 'SENT',
        signingContentSnapshot: versand.serialized,
        signingContentSha256: Uint8Array.from(versand.sha256),
        signingDocumentVersionId: versionId,
      },
    });

    const fremd = await kanzlei('Kanzlei Fremd');
    fremdePerson = await mitarbeiter(fremd, 'Gerda Probe', leitung);
    fremderKontakt = await kontakt(fremd, await mandant(fremd, fremdePerson));
    await portalprobeAn();
  });

  afterAll(async () => {
    await portalprobeAus();
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  const zugriff = (value: object | null) =>
    owner.tenantSetting.deleteMany({ where: { tenantId, key: 'access' } }).then(async () => {
      if (value) await owner.tenantSetting.create({ data: { tenantId, key: 'access', value } });
    });

  it('liest Personen, Rollen, Rechte, Zuständigkeiten und Einstellungen nie selbst', async () => {
    for (const tabelle of [
      'staff_user',
      'staff_role',
      'staff_permission',
      'client_responsibility',
      'tenant_setting',
      'form_template',
      'form_field',
    ])
      expect(await rufe(`SELECT count(*)::int AS n FROM ${tabelle}`), tabelle).toEqual([{ n: 0 }]);
  });

  it('nennt zu Kennungen nur Anzeigenamen der eigenen Kanzlei', async () => {
    const zeilen = await rufe(
      `SELECT * FROM app.portal_staff_names(ARRAY['${person.betreuung}', '${fremdePerson}']::uuid[])`,
    );
    // Genau diese Spalten: staff_user trägt auch Passwort-Hash und TOTP-Geheimnis.
    expect(zeilen).toEqual([{ staff_id: person.betreuung, full_name: 'Berta Probe' }]);
    // Auch Ausgeschiedene: Ihr Name steht an alten Vorgängen.
    const namen = await alsKontakt((tx) =>
      portalStaffNamesTx(tx, [person.ehemals, null, person.ehemals, fremdePerson]),
    );
    expect([...namen]).toEqual([[person.ehemals, 'Emma Probe']]);
    expect((await alsKontakt((tx) => portalStaffNamesTx(tx, []))).size).toBe(0);
  });

  it('bietet als Wunschperson aktive Personen mit Zugriff an, nie ein Prüferkonto', async () => {
    const auswahl = async () =>
      (await alsKontakt((tx) => portalStaffOptionsTx(tx))).map((p) => p.fullName);
    const alle = ['Ada Probe', 'Berta Probe', 'Clara Probe', 'Dora Probe'];
    // Eine fachliche Zuständigkeit allein öffnet den Mandanten nicht.
    const berechtigte = alle.slice(0, 3);
    try {
      expect(await auswahl()).toEqual(alle);
      await zugriff({ clientAccessMode: 'RESTRICTED' });
      expect(await auswahl()).toEqual(berechtigte);
      await zugriff(null);
      await owner.client.update({ where: { id: clientId }, data: { vertraulich: true } });
      expect(await auswahl()).toEqual(berechtigte);
    } finally {
      await zugriff(null);
      await owner.client.update({ where: { id: clientId }, data: { vertraulich: false } });
    }
  });

  it('nennt Hauptbearbeitung und Berufsträger, soweit aktiv und qualifiziert', async () => {
    const zustaendige = await alsKontakt((tx) => portalResponsibleStaffTx(tx));
    expect(zustaendige).toEqual([
      { role: 'HAUPTBEARBEITER', staff: { id: person.betreuung, fullName: 'Berta Probe' } },
      { role: 'BERUFSTRAEGER', staff: { id: person.steuer, fullName: 'Clara Probe' } },
    ]);
  });

  it('gibt nur die Einstellungen heraus, die das Portal braucht', async () => {
    const lies = (key: string) => alsKontakt((tx) => readTenantSettingValue(tx, tenantId, key));
    expect(await lies('branding')).toEqual({ displayName: 'Kanzlei Muster' });
    expect(await lies('portal.features')).toBeUndefined();
    expect(await alsKontakt((tx) => isModeTenantModuleEnabled(tx, tenantId, 'poa'))).toBe(false);
    for (const schluessel of [`'smtp'`, `'branding', 'smtp'`, `'access'`])
      await dbAbgewiesen(rufe(`SELECT * FROM app.portal_settings(ARRAY[${schluessel}])`), {
        sqlState: '42501',
        meldung: 'Einstellung ist im Portal nicht lesbar',
      });
    await dbAbgewiesen(lies('smtp'), { sqlState: '42501' });
  });

  it('nennt die Fassung zur Unterschrift nur dem Unterzeichner', async () => {
    const fassung = `SELECT document_id, encode(sha256, 'hex') AS hash
      FROM app.poa_signing_version('${poaId}'::uuid)`;
    expect(await rufe(fassung)).toEqual([
      { document_id: dokument.vollmacht, hash: '07'.repeat(32) },
    ]);
    expect(await rufe(fassung, kollegin)).toEqual([]);
    expect(await rufe(fassung, fremderKontakt)).toEqual([]);
    // Das Dokument selbst bleibt dem Unterzeichner verborgen.
    expect(await alsKontakt((tx) => tx.document.count({ where: { id: dokument.vollmacht } }))).toBe(
      0,
    );
  });

  it('sagt zu eigenen Dokumenten, ob sie eine Vollmacht sind', async () => {
    const istVollmacht = async (id: string) =>
      (await rufe(`SELECT app.portal_document_is_poa('${id}'::uuid) AS ja`))[0]!.ja;
    expect(await istVollmacht(dokument.vollmacht)).toBe(true);
    expect(await istVollmacht(dokument.freigegeben)).toBe(false);
  });

  /** Ob eine zweite Verbindung die Zeile ohne Warten ändern könnte, während `sperre` gilt. */
  async function gesperrt(sperre: string, tabelle: 'client' | 'document', id: string) {
    return alsKontakt(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT ${sperre}::text`);
      const frei = await owner.$queryRawUnsafe<unknown[]>(
        `SELECT id FROM ${tabelle} WHERE id = '${id}'::uuid FOR NO KEY UPDATE SKIP LOCKED`,
      );
      return frei.length === 0;
    });
  }

  it('sperrt Mandant und Dokument wirklich, obwohl der Kontakt sie nicht ändern darf', async () => {
    expect(await gesperrt('app.portal_lock_client()', 'client', clientId)).toBe(true);
    const sperre = (id: string) => `app.portal_lock_document('${id}'::uuid)`;
    expect(await gesperrt(sperre(dokument.freigegeben), 'document', dokument.freigegeben)).toBe(
      true,
    );
    // Die Sperre auf ein Dokument hält kein anderes fest.
    expect(await gesperrt(sperre(dokument.freigegeben), 'document', dokument.intern)).toBe(false);
    // Ohne Änderungsrecht liefert die Zeilensperre des Kontakts still keine Zeile.
    expect(
      await rufe(`SELECT id FROM document WHERE id = '${dokument.freigegeben}'::uuid FOR SHARE`),
    ).toEqual([]);
  });

  it('verweigert sich einem Kontakt, dessen Mandat endete, und einem deaktivierten', async () => {
    const aufrufe = [
      `* FROM app.portal_staff_names(ARRAY['${person.admin}']::uuid[])`,
      '* FROM app.portal_staff_options()',
      'app.portal_lock_client()::text',
      `app.portal_lock_document('${dokument.freigegeben}'::uuid)::text`,
      '* FROM app.portal_profiles()',
    ];
    const abgewiesen = async () => {
      for (const aufruf of aufrufe)
        await dbAbgewiesen(rufe(`SELECT ${aufruf}`), {
          sqlState: '42501',
          meldung: 'Kein aktiver Portalkontakt im Kontext',
        });
    };
    try {
      await owner.client.update({
        where: { id: clientId },
        data: { mandateEndedAt: new Date('2026-10-15T00:00:00Z') },
      });
      await abgewiesen();
      await owner.client.update({ where: { id: clientId }, data: { mandateEndedAt: null } });
      await owner.clientContact.update({ where: { id: contactId }, data: { active: false } });
      await abgewiesen();
      // Der Signaturlink bleibt gültig und braucht Modulschalter und Fassung.
      expect(await alsKontakt((tx) => isModeTenantModuleEnabled(tx, tenantId, 'poa'))).toBe(false);
      expect(await rufe(`SELECT id FROM app.poa_signing_version('${poaId}'::uuid)`)).toHaveLength(
        1,
      );
    } finally {
      await owner.client.update({ where: { id: clientId }, data: { mandateEndedAt: null } });
      await owner.clientContact.update({ where: { id: contactId }, data: { active: true } });
    }
  });

  it('nennt Empfänger nur zum eigenen Mandanten und keiner Person der Kanzlei', async () => {
    const zweiter = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Zweites Beispiel GmbH' },
    });
    const empfaenger = (id: string) =>
      `SELECT staff_id FROM app.client_event_recipients('${id}'::uuid)`;
    expect(await rufe(empfaenger(clientId))).not.toEqual([]);
    await dbAbgewiesen(rufe(empfaenger(zweiter.id)), {
      sqlState: '42501',
      meldung: 'Empfänger nur zum eigenen Mandanten',
    });
    await dbAbgewiesen(
      withTenantContext({ tenantId, actorId: person.admin, actorType: 'STAFF' }, (tx) =>
        tx.$queryRawUnsafe(empfaenger(clientId)),
      ),
      { sqlState: '42501', meldung: 'Kein aktiver Portalkontakt im Kontext' },
    );
  });

  // Die Owner-Rolle ruft auf, was die App-Rolle aufruft (owner-role-privileges.test.ts).
  it('lässt die Funktionen nur App- und Owner-Rolle aufrufen, Hilfsfunktionen niemanden', async () => {
    const rechte = await owner.$queryRaw<Array<{ name: string; rollen: string }>>`
      SELECT p.proname::text AS name,
             COALESCE(string_agg(CASE WHEN recht.grantee = 0 THEN 'PUBLIC'
                                      ELSE pg_get_userbyid(recht.grantee)::text END, ' '
                                 ORDER BY pg_get_userbyid(recht.grantee)::text)
                        FILTER (WHERE recht.grantee <> p.proowner), '') AS rollen
        FROM pg_proc p
       CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) recht
       WHERE p.pronamespace = 'app'::regnamespace
         AND (p.proname ~ '^portal_(eigener|profile|inbox_recipients|staff|responsible|settings|lock|document_is)'
              OR p.proname IN ('client_event_recipients', 'client_management_recipients',
                               'poa_signing_version', 'audit_chain_head'))
       GROUP BY p.oid, p.proname
       ORDER BY p.proname`;
    expect(rechte.filter((r) => r.rollen === '').map((r) => r.name)).toEqual([
      'client_management_recipients',
      'portal_eigener_mandant',
    ]);
    expect(new Set(rechte.map((r) => r.rollen))).toEqual(
      new Set(['', 'taxtronik_app taxtronik_owner']),
    );
    expect(rechte).toHaveLength(16);
  });
});
