// Fachkatalog: GWG-SELF-ONBOARDING-001
// Der Stand, an den eine Einladung gebunden ist, steht als Hash in offenen Einladungen. Die
// festen Werte stammen aus der früheren Berechnung in der Anwendung: Weicht die Datenbank davon
// ab, verfallen ausgestellte Links, oder ein geänderter Stand gilt weiter.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { ohneSchutztrigger } from '@taxtronik/db/testing/admin-verbindung';
import { dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';

const id = (gruppe: string, nummer: number) =>
  `6b1d0000-0000-4000-8${gruppe}-${String(nummer).padStart(12, '0')}`;
const TENANT = id('000', 1);
const STAFF = id('000', 2);
const CLIENT = id('000', 3);
const BARE_CLIENT = id('000', 4);
const CHECK = id('000', 5);
const BARE_CHECK = id('000', 6);

const remove = () =>
  ohneSchutztrigger(async (tx) => {
    await tx.gwgIdDocument.deleteMany({ where: { check: { client: { tenantId: TENANT } } } });
    await tx.documentVersion.deleteMany({ where: { document: { tenantId: TENANT } } });
    await tx.document.deleteMany({ where: { tenantId: TENANT } });
    await tx.tenant.deleteMany({ where: { id: TENANT } });
  });

dbSuite('Stand einer GwG-Einladung (PostgreSQL)', () => {
  beforeAll(async () => {
    await remove();
    await ohneSchutztrigger(async (tx) => {
      await tx.tenant.create({
        data: { id: TENANT, slug: 'gwg-einladung-bindung', name: 'Musterkanzlei' },
      });
      await tx.staffUser.create({
        data: {
          id: STAFF,
          tenantId: TENANT,
          email: 'erika.beispiel@example.test',
          fullName: 'Erika Beispiel',
          passwordHash: 'synthetic',
        },
      });
      await tx.client.createMany({
        data: [
          {
            id: CLIENT,
            tenantId: TENANT,
            kind: 'JURPERS',
            name: 'Muster & Söhne "Probe" GmbH',
            street: 'Musterstraße 1\nHinterhaus',
            postalCode: '10115',
            city: 'Berlin',
            countryIso: 'DE',
          },
          { id: BARE_CLIENT, tenantId: TENANT, kind: 'NATPERS', name: 'Anna Muster' },
        ],
      });
      await tx.gwgCheck.createMany({
        data: [
          { id: BARE_CHECK, tenantId: TENANT, clientId: BARE_CLIENT },
          {
            id: CHECK,
            tenantId: TENANT,
            clientId: CLIENT,
            changeScope: 'ROUTINE',
            riskLevel: 'MEDIUM',
            riskScore: 7,
            // Schlüssel in Groß- und Kleinschreibung, mit Umlaut und Unterstrich; Zahlen in den
            // Schreibweisen von JavaScript.
            riskAnswers: {
              b: true,
              B: false,
              a_2: null,
              a10: 'Ja',
              a2: 'Nein\t"\\/\u2028\u0007é',
              ärger: [],
              Zahl: 1.5,
              klein: 1e-7,
              gross: 1.25e21,
              null_wert: 0,
              grenze: 0.000001,
              'mit-strich': { z: [1, { y: 2, x: 3 }], a: {} },
            },
            riskBreakdown: [
              { label: 'Land', points: 3 },
              { points: -4.25, label: 'Branche' },
            ],
            notes: 'Vermerk der Kanzlei\r\nzweite Zeile 😀',
            legalForm: 'GmbH',
            registerNumber: 'HRB 1234',
            registerAuthority: 'Amtsgericht Musterstadt',
            representativeNames: ['Max Muster', 'Anna Muster'],
            ownershipStructureNotes: 'Direkt',
            reviewSubmittedAt: new Date('2026-07-16T10:11:12.345Z'),
            reviewSubmittedBy: STAFF,
          },
        ],
      });
      await tx.gwgBeneficialOwner.createMany({
        data: [
          {
            id: id('001', 2),
            gwgCheckId: CHECK,
            fullName: 'Max Muster',
            ownershipPct: '33.30',
            notes: 'Anteil: 33,3 %',
          },
          {
            id: id('001', 1),
            gwgCheckId: CHECK,
            fullName: 'Anna Muster',
            birthDate: new Date('1980-02-03T00:00:00.000Z'),
            birthPlace: 'Berlin',
            residence: 'Musterstraße 1, 10115 Berlin, DE',
            nationality: 'deutsch',
            ownershipPct: '50.00',
            isPep: true,
          },
        ],
      });
      await tx.gwgRepresentative.createMany({
        data: [
          { id: id('002', 1), gwgCheckId: CHECK, fullName: 'Max Muster', position: 1 },
          {
            id: id('002', 3),
            gwgCheckId: CHECK,
            fullName: 'Anna Muster',
            position: 0,
            linkedBeneficialOwnerId: id('001', 1),
            birthDate: new Date('1980-02-03T00:00:00.000Z'),
            birthPlace: 'Berlin',
            residence: 'Musterstraße 1, 10115 Berlin, DE',
            nationality: 'deutsch',
            isPep: true,
          },
          {
            id: id('002', 2),
            gwgCheckId: CHECK,
            fullName: 'Erika Beispiel',
            position: 2,
            isPep: false,
          },
        ],
      });
      for (const nummer of [1, 2]) {
        await tx.document.create({
          data: {
            id: id('003', nummer),
            tenantId: TENANT,
            clientId: CLIENT,
            title: `ausweis-${nummer}.png`,
            classification: 'GWG_EVIDENCE',
            mimeType: 'image/png',
            deletedAt: nummer === 2 ? new Date('2026-07-17T08:00:00.000Z') : null,
            versions: {
              create: [1, 2].slice(0, nummer).map((versionNo) => ({
                id: id('004', nummer * 10 + versionNo),
                versionNo,
                storageBucket: 'gwg',
                storageKey: `tenants/${TENANT}/gwg/2026/07/${id('004', nummer * 10 + versionNo)}.bin`,
                sha256: Buffer.alloc(32, nummer * 10 + versionNo),
                sizeBytes: 123n,
                createdById: STAFF,
              })),
            },
          },
        });
      }
      const confirmed = new Date('2026-07-16T10:11:12.300Z');
      await tx.gwgIdDocument.createMany({
        data: [
          {
            id: id('005', 3),
            gwgCheckId: CHECK,
            documentSetId: id('006', 2),
            type: 'REISEPASS',
            ownerName: 'Max Muster',
            supersededAt: new Date('2026-07-16T12:00:00.000Z'),
            supersededByDocumentSetId: id('006', 1),
          },
          {
            id: id('005', 1),
            gwgCheckId: CHECK,
            documentSetId: id('006', 1),
            documentId: id('003', 1),
            type: 'PERSONALAUSWEIS',
            ownerName: 'Anna Muster',
            number: 'L01X00T47',
            issuedBy: 'Stadt Berlin',
            issueDate: new Date('2024-01-15T00:00:00.000Z'),
            expiryDate: new Date('2034-01-14T00:00:00.000Z'),
            verifiedAt: confirmed,
            identityAssignmentConfirmedAt: confirmed,
            identityAssignmentConfirmedBy: STAFF,
            beneficialOwnerSubjectId: id('001', 1),
            notes: 'Vorderseite',
            viewports: [
              {
                side: 'front',
                versionId: id('004', 11),
                page: 1,
                x: 0,
                y: 0.125,
                width: 1,
                height: 0.8333333333333334,
                rotation: 90,
              },
            ],
          },
          {
            id: id('005', 2),
            gwgCheckId: CHECK,
            documentSetId: id('006', 3),
            documentId: id('003', 2),
            type: 'GESELLSCHAFTSVERTRAG',
            ownerName: 'Muster & Söhne "Probe" GmbH',
          },
        ],
      });
    });
  });

  afterAll(async () => {
    await remove();
    await owner.$disconnect();
  });

  const revision = async (checkId = CHECK, version = 'v3') =>
    (
      await owner.$queryRaw<Array<{ wert: string | null }>>`
        SELECT app.gwg_invite_check_revision(${checkId}::uuid, ${version}) AS wert`
    )[0]!.wert;

  it('GWG-SELF-ONBOARDING-001: rechnet wie die Fassungen, die in offenen Einladungen stehen', async () => {
    const [werte] = await owner.$queryRaw<unknown[]>`
      SELECT app.gwg_invite_check_revision(${CHECK}::uuid) AS v3,
             app.gwg_invite_check_revision(${CHECK}::uuid, 'v2') AS v2,
             app.gwg_invite_check_revision(${BARE_CHECK}::uuid) AS "bareV3",
             app.gwg_invite_client_revision(${CLIENT}::uuid) AS client,
             app.gwg_invite_client_revision(${BARE_CLIENT}::uuid) AS "bareClient"`;
    expect(werte).toEqual({
      v3: '1aad5307d706049241d9ac30ba48aea124de160ed749b3d1503bb620c9205da1',
      v2: '65a4e63596ff7b14844ae2f161a3028cc7eb3b27a85274baa2139db70aa3170a',
      bareV3: '291e6c5a9f92d20b13735b386c8f76203a87b6ae8fb19a9563644c26e1fc5183',
      client: '9507e3def15cc07a481032baed010872c0b698e4738452a6e89083ce5b276ab6',
      bareClient: 'bf0297eb408e384d6d5cbb103fe5a553f12f6b55472da13440496f0a9286d589',
    });
  });

  it('kennt weder unbekannte Fassungen noch fehlende Zeilen', async () => {
    await dbAbgewiesen(revision(CHECK, 'v4'), {
      sqlState: '22023',
      meldung: 'Unbekannte Fassung des Einladungsstands',
    });
    expect(await revision(id('00f', 1))).toBeNull();
    const [leer] = await owner.$queryRaw<Array<{ wert: string | null }>>`
      SELECT app.gwg_invite_client_revision(NULL) AS wert`;
    expect(leer!.wert).toBeNull();
  });

  // Ändert eine Zeile, rechnet neu und nimmt die Änderung zurück.
  async function revisionNach(sql: string): Promise<{ v2: string; v3: string }> {
    const ZURUECK = new Error('zurück');
    let werte: { v2: string; v3: string } | undefined;
    await ohneSchutztrigger(async (tx) => {
      expect(await tx.$executeRawUnsafe(sql)).toBe(1);
      [werte] = await tx.$queryRaw<Array<{ v2: string; v3: string }>>`
        SELECT app.gwg_invite_check_revision(${CHECK}::uuid, 'v2') AS v2,
               app.gwg_invite_check_revision(${CHECK}::uuid) AS v3`;
      throw ZURUECK;
    }).catch((error: unknown) => {
      if (error !== ZURUECK) throw error;
    });
    return werte!;
  }

  const ERSTER_NACHWEIS = `WHERE id = '${id('005', 1)}'`;
  it.each([
    ['Mandant', `UPDATE client SET country_iso = 'FR' WHERE id = '${CLIENT}'`],
    ['Vermerk', `UPDATE gwg_check SET notes = 'anders' WHERE id = '${CHECK}'`],
    ['Ausschnitt', `UPDATE gwg_id_document SET viewports = NULL ${ERSTER_NACHWEIS}`],
    [
      'Bestätigung',
      `UPDATE gwg_id_document SET identity_assignment_confirmed_at = now() ${ERSTER_NACHWEIS}`,
    ],
    ['Fassung', `UPDATE document_version SET version_no = 3 WHERE id = '${id('004', 11)}'`],
    ['Dateiinhalt', `UPDATE document_version SET sha256 = '\\x00' WHERE id = '${id('004', 11)}'`],
    ['Person', `UPDATE gwg_beneficial_owner SET ownership_pct = 49 WHERE id = '${id('001', 1)}'`],
    ['Vertretung', `UPDATE gwg_representative SET full_name = 'X' WHERE id = '${id('002', 1)}'`],
  ])('GWG-SELF-ONBOARDING-001: eine Änderung (%s) entwertet beide Fassungen', async (_, sql) => {
    const nachher = await revisionNach(sql);
    expect(nachher.v2).not.toBe(await revision(CHECK, 'v2'));
    expect(nachher.v3).not.toBe(await revision());
  });

  it.each([
    [
      'Angaben einer Vertretung',
      `UPDATE gwg_representative SET birth_place = 'Potsdam' WHERE id = '${id('002', 1)}'`,
    ],
    [
      'Ablösung eines Nachweises',
      `UPDATE gwg_id_document SET superseded_at = now() ${ERSTER_NACHWEIS}`,
    ],
  ])('GWG-SELF-ONBOARDING-001: erst seit v3 zählen: %s', async (_, sql) => {
    const nachher = await revisionNach(sql);
    expect(nachher.v2).toBe(await revision(CHECK, 'v2'));
    expect(nachher.v3).not.toBe(await revision());
  });

  it.each([
    [
      'Virenprüfung derselben Datei',
      `UPDATE document_version SET scan_status = 'CLEAN', scan_completed_at = now(), storage_version_id = 'v'
        WHERE id = '${id('004', 11)}'`,
    ],
    ['Steuerangaben', `UPDATE client SET vat_id = 'DE999999999' WHERE id = '${CLIENT}'`],
  ])('GWG-SELF-ONBOARDING-001: nicht zum Stand gehören: %s', async (_, sql) => {
    expect(await revisionNach(sql)).toEqual({
      v2: await revision(CHECK, 'v2'),
      v3: await revision(),
    });
  });
});
