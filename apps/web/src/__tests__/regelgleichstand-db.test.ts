// =============================================================================
// Dieselbe Regel in TypeScript und SQL: gemeinsame Fälle (Befund B4)
// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001,
// INV-LIFECYCLE-FREEZE-001, DSGVO-REQUEST-EVIDENCE-001, KNOWLEDGE-CONTEXT-001, MAIL-INBOX-001
//
// Beide Fassungen beurteilen jede Kombination in derselben Transaktion. Bekannte
// Abweichungen stehen beim Fall mit Befund; eine neue oder verschwundene ist rot.
// Weitere Paare: freigabe-gleichstand-db (GwG-Freigabe), fibu-document-reference
// (Klassifikationen), fibu-mandat-gleichstand-db (Worker), outbox-hint-db (Mail).
// =============================================================================

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { dbFehler } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { festschreibungsprobe } from '@taxtronik/db/testing/festschreibungsprobe';
import { inProbewelt, KONTEXT, uuid } from '@taxtronik/db/testing/probewelt';
import { resolveClientWarningRecipientsTx } from '@taxtronik/db/client-notification-recipients';
import {
  filterStaffAccessClientsTx,
  filterStaffAccessClientTx,
} from '@taxtronik/db/staff-client-access';
import type { StaffSession } from '@/server/auth/staff';

vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => null }));

import { STAFF_PERMISSION_VALUES } from '@/lib/staff-permissions';
import {
  accessibleClientsWhereFor,
  canAccessClientTx,
  hasStaffPermission,
} from '@/server/auth/rbac';
import { validateDsgvoStatusEvidence } from '@/server/dsgvo/workflow';
import { isValidInvoiceTransition } from '@/server/invoicing/number';
import { MAX_ARTICLE_LINKS } from '@/server/knowledge/article-links';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ROLLEN = ['EMPLOYEE', 'PARTNER', 'ADMIN'] as const;
const PERSON = uuid('vertraulich', 'staff_user');
const MANDANT = uuid('vertraulich', 'client');
const sortiert = (werte: readonly string[]) => [...werte].sort();
const je = <T, R>(werte: readonly T[], fn: (wert: T) => R[]): R[] => werte.flatMap(fn);

const sitzung = (tenantId: string, rolle: string, rechte: readonly string[]) =>
  ({
    user: { tenantId, staffId: PERSON, roles: [rolle], permissions: rechte },
  }) as unknown as StaffSession;

dbSuite('Gleichstand von TypeScript und SQL', () => {
  describe('Mandantenzugriff', () => {
    const FAELLE = je(['STAFF', 'FIBU_AUDITOR'], (konto) =>
      je([true, false], (aktiv) =>
        je(ROLLEN, (rolle) =>
          je([null, 'OPEN', 'RESTRICTED'], (modus) =>
            je([true, false], (vertraulich) =>
              [null, 'BERUFSTRAEGER', 'HAUPTBEARBEITER', 'VERTRETER'].map((zuordnung) => ({
                konto,
                aktiv,
                rolle,
                modus,
                vertraulich,
                zuordnung,
              })),
            ),
          ),
        ),
      ),
    );
    type Fall = (typeof FAELLE)[number];
    type Urteil = Record<
      'sql' | 'umfang' | 'menge' | 'einzeln' | 'liste' | 'sitzung' | 'filter',
      boolean
    >;
    /** Empfänger eines Hinweises; `gewuenscht` nennt die Person ausdrücklich. */
    type Hinweise = Record<'gewuenscht' | 'sql' | 'anwendung', string[]>;
    let urteile: Array<{ fall: Fall; urteil: Urteil; hinweise: Hinweise }>;

    beforeAll(async () => {
      urteile = await inProbewelt(async ({ tx, sql, als }) => {
        const [{ tenant_id: kanzlei }] = await tx.$queryRaw<[{ tenant_id: string }]>`
          SELECT tenant_id::text FROM client WHERE id = ${MANDANT}::uuid`;
        const ergebnis: typeof urteile = [];
        for (const fall of FAELLE) {
          await sql(`UPDATE staff_user SET account_kind = '${fall.konto}', active = ${fall.aktiv}
                      WHERE id = '${PERSON}'`);
          await sql(
            `UPDATE staff_role SET role = '${fall.rolle}' WHERE staff_user_id = '${PERSON}'`,
          );
          await sql(`UPDATE client SET vertraulich = ${fall.vertraulich} WHERE id = '${MANDANT}'`);
          await sql(`DELETE FROM tenant_setting WHERE tenant_id = '${kanzlei}'`);
          if (fall.modus) {
            await tx.tenantSetting.create({
              data: { tenantId: kanzlei, key: 'access', value: { clientAccessMode: fall.modus } },
            });
          }
          // Nur die Zuordnung dieser Person; die Probewelt kennt weitere am selben Mandanten.
          await sql(
            `UPDATE client_responsibility SET staff_id = '${
              fall.zuordnung ? PERSON : uuid('vertraulich', 'leitung')
            }', role = '${fall.zuordnung ?? 'HAUPTBEARBEITER'}'
              WHERE id = '${uuid('vertraulich', 'client_responsibility')}'`,
          );
          const wer = sitzung(kanzlei, fall.rolle, []);
          const urteil = await als('zustaendig', async (): Promise<Urteil> => {
            // `umfang` und `menge`: wie die Policies, je Anweisung statt je Mandant.
            const [datenbank] = await tx.$queryRaw<[Pick<Urteil, 'sql' | 'umfang' | 'menge'>]>`
              SELECT app.notification_staff_can_access_client(${kanzlei}::uuid, ${PERSON}::uuid,
                                                              ${MANDANT}::uuid) AS sql,
                     CASE app.client_scope()
                       WHEN 'ALL' THEN true
                       WHEN 'EXCEPT' THEN ${MANDANT}::uuid <> ALL (app.client_scope_list())
                       WHEN 'ONLY' THEN ${MANDANT}::uuid = ANY (app.client_scope_list())
                       ELSE false
                     END AS umfang,
                     CASE app.client_scope()
                       WHEN 'ALL' THEN true
                       WHEN 'EXCEPT' THEN ${MANDANT}::uuid <> ALL (app.client_scope_list())
                       WHEN 'ONLY' THEN ${MANDANT}::uuid IN (SELECT app.own_client_id_set())
                       ELSE false
                     END AS menge`;
            const liste = await filterStaffAccessClientsTx(
              tx,
              kanzlei,
              new Map([[MANDANT, [PERSON]]]),
            );
            return {
              ...datenbank,
              einzeln: (await filterStaffAccessClientTx(tx, kanzlei, [PERSON], MANDANT)).has(
                PERSON,
              ),
              liste: liste.get(MANDANT)!.has(PERSON),
              sitzung: await canAccessClientTx(tx, wer, MANDANT),
              filter:
                (await tx.client.count({
                  where: { AND: [{ id: MANDANT }, await accessibleClientsWhereFor(tx, wer)] },
                })) === 1,
            };
          });
          const hinweise = await als('system', async (): Promise<Hinweise> => {
            const empfaenger = async (gewuenscht: string | null) =>
              (
                await tx.$queryRaw<Array<{ id: string }>>`
                  SELECT staff_id::text AS id
                    FROM app.client_event_recipients(${MANDANT}::uuid, ${gewuenscht}::uuid)`
              ).map(({ id }) => id);
            const zustaendige = await tx.clientResponsibility.findMany({
              where: { clientId: MANDANT },
              select: { staffId: true },
            });
            return {
              gewuenscht: await empfaenger(PERSON),
              sql: await empfaenger(null),
              anwendung: await resolveClientWarningRecipientsTx(tx, {
                tenantId: kanzlei,
                clientId: MANDANT,
                staffIds: zustaendige.map(({ staffId }) => staffId),
              }),
            };
          });
          ergebnis.push({ fall, urteil, hinweise });
        }
        return ergebnis;
      });
    });

    it('die Fälle erlauben und verbieten', () => {
      const erlaubt = urteile.filter(({ urteil }) => urteil.einzeln).length;
      expect(erlaubt).toBeGreaterThan(20);
      expect(erlaubt).toBeLessThan(urteile.length / 2);
    });

    it('SQL, Umfang der Policies, Einzelprüfung und Liste urteilen gleich', () => {
      expect(
        urteile.filter(({ urteil: { sql, umfang, menge, liste, einzeln } }) =>
          [sql, umfang, menge, liste].some((andere) => andere !== einzeln),
        ),
      ).toEqual([]);
    });

    it('Prüferkonten und gesperrte Personen erreichen keinen Mandanten', () => {
      const ohneZugriff = urteile.filter(
        ({ fall }) => !fall.aktiv || fall.konto === 'FIBU_AUDITOR',
      );
      expect(
        ohneZugriff.filter(({ urteil }) => urteil.sql || urteil.umfang || urteil.einzeln),
      ).toEqual([]);
    });

    it('Hinweise aus Portal und Mailweg erreichen dieselben Personen wie die der Worker', () => {
      expect(
        urteile.filter(
          ({ urteil, hinweise }) => hinweise.gewuenscht.includes(PERSON) !== urteil.einzeln,
        ),
      ).toEqual([]);
      expect(
        urteile.filter(
          ({ hinweise }) => `${sortiert(hinweise.sql)}` !== `${sortiert(hinweise.anwendung)}`,
        ),
      ).toEqual([]);
      const mitPerson = urteile.filter(({ hinweise }) => hinweise.sql.includes(PERSON)).length;
      expect(mitPerson).toBeGreaterThan(0);
      expect(mitPerson).toBeLessThan(urteile.length);
    });

    it('die Prüfungen der Sitzung urteilen für aktive Personen gleich', () => {
      // Kontoart und Sperre prüft die Anmeldung, bevor eine Sitzung entsteht.
      const mitSitzung = urteile.filter(({ fall }) => fall.aktiv && fall.konto === 'STAFF');
      expect(
        mitSitzung.filter(
          ({ urteil }) => urteil.sitzung !== urteil.sql || urteil.filter !== urteil.sql,
        ),
      ).toEqual([]);
    });
  });

  it('ohne bestimmbaren Akteur ist der Umfang leer und nie unbestimmt', async () => {
    const [kanzlei, person] = KONTEXT.leitung;
    const kontakt = KONTEXT.kontakt[1];
    const leer = {
      umfang: null,
      liste: [],
      eigene: [],
      menge: [],
      sichtbareMails: [],
      sichtbareAnalysen: [],
      recht: false,
      mandant: null,
    };
    const umfang = await inProbewelt(async ({ tx }) => {
      const je = async (...[k, a, art]: [string, string, string]) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${k}, true),
          set_config('app.current_actor_id', ${a}, true),
          set_config('app.current_actor_type', ${art}, true)`;
        const [zeile] = await tx.$queryRaw<[typeof leer]>`
          SELECT app.client_scope() AS umfang, app.client_scope_list()::text[] AS liste,
                 app.own_client_ids()::text[] AS eigene,
                 ARRAY(SELECT app.own_client_id_set())::text[] AS menge,
                 ARRAY(SELECT app.visible_inbound_message_ids())::text[] AS "sichtbareMails",
                 ARRAY(SELECT app.visible_risk_analysis_ids())::text[] AS "sichtbareAnalysen",
                 app.staff_has_permission('PAYROLL_MANAGE') AS recht,
                 app.contact_client_id()::text AS mandant`;
        return zeile;
      };
      return {
        ohneKontext: await je('', '', ''),
        ohneAkteur: await je(kanzlei, '', 'STAFF'),
        ohneArt: await je(kanzlei, person, ''),
        unbekannteArt: await je(kanzlei, person, 'GAST'),
        fremdePerson: await je(KONTEXT.andereKanzlei[0], person, 'STAFF'),
        systemOhneKanzlei: await je('', '', 'SYSTEM'),
        kontaktAlsPerson: await je(kanzlei, kontakt, 'STAFF'),
        personAlsKontakt: await je(kanzlei, person, 'CLIENT_CONTACT'),
        kontakt: await je(kanzlei, kontakt, 'CLIENT_CONTACT'),
        system: await je(kanzlei, '', 'SYSTEM'),
      };
    });
    expect(umfang).toEqual({
      ...Object.fromEntries(Object.keys(umfang).map((wer) => [wer, leer])),
      kontakt: { ...leer, mandant: MANDANT },
      system: { ...leer, umfang: 'ALL' },
    });
  });

  it('Einzelrechte: hasStaffPermission und app.expansion_staff_permission', async () => {
    const abweichend = await inProbewelt(async ({ tx, sql, als }) => {
      const [{ tenant_id: kanzlei }] = await tx.$queryRaw<[{ tenant_id: string }]>`
        SELECT tenant_id::text FROM client WHERE id = ${MANDANT}::uuid`;
      const gefunden: unknown[] = [];
      for (const rolle of ROLLEN) {
        await sql(`UPDATE staff_role SET role = '${rolle}' WHERE staff_user_id = '${PERSON}'`);
        for (const recht of STAFF_PERMISSION_VALUES) {
          await sql(`DELETE FROM staff_permission WHERE staff_user_id = '${PERSON}'`);
          await sql(`INSERT INTO staff_permission (staff_user_id, permission)
                     VALUES ('${PERSON}', '${recht}')`);
          const zeilen = await als(
            'zustaendig',
            () =>
              tx.$queryRaw<
                Array<{ recht: (typeof STAFF_PERMISSION_VALUES)[number]; erlaubt: boolean }>
              >`
              SELECT r AS recht, app.expansion_staff_permission(${kanzlei}::uuid, ${PERSON}::uuid, r)
                     AS erlaubt FROM unnest(${[...STAFF_PERMISSION_VALUES]}::text[]) r`,
          );
          for (const zeile of zeilen) {
            const soll = hasStaffPermission(sitzung(kanzlei, rolle, [recht]), zeile.recht);
            if (soll !== zeile.erlaubt) gefunden.push({ rolle, vergeben: recht, ...zeile });
          }
        }
      }
      return gefunden;
    });
    expect(abweichend).toEqual([]);
  });

  describe('Statuswechsel', () => {
    const wechsel = async (tabelle: string, status: readonly string[], zustand = {}) => {
      const befunde = await festschreibungsprobe(
        Object.fromEntries(
          status.map((von) => [von, { tabelle, zustand: { ...zustand, status: von } }]),
        ),
      );
      return Object.fromEntries(
        status.map((von) => [von, sortiert(befunde[von]!.spalten['status']!.aenderbar)]),
      );
    };

    it('Rechnung: isValidInvoiceTransition und app.invoice_protect_update', async () => {
      const STATUS = ['DRAFT', 'SENT', 'PAID', 'OVERDUE', 'CANCELLED'] as const;
      expect(await wechsel('invoice', STATUS)).toEqual(
        Object.fromEntries(
          STATUS.map((von) => [
            von,
            sortiert(STATUS.filter((nach) => isValidInvoiceTransition(von, nach))),
          ]),
        ),
      );
    });

    it('DSGVO-Antrag: validateDsgvoStatusEvidence und app.protect_dsgvo_terminal_evidence', async () => {
      const STATUS = ['RECEIVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'] as const;
      const vollstaendig = {
        type: 'ACCESS',
        notes: 'Auskunft erteilt und versandt',
        responseSentAt: new Date('2026-02-02'),
        responseMethod: 'Brief',
        rejectionReason: 'Antrag offensichtlich unbegründet',
        rejectionNoticeComplete: true,
        hasResultArtifact: true,
        resultReviewed: true,
        resultReviewedOn: new Date('2026-02-01'),
      } as const;
      const anwendung = Object.fromEntries(
        STATUS.map((von) => [
          von,
          sortiert(
            STATUS.filter(
              (nach) =>
                nach !== von &&
                validateDsgvoStatusEvidence({ ...vollstaendig, from: von, to: nach }) === null,
            ),
          ),
        ]),
      );
      const datenbank = await wechsel('dsgvo_request', STATUS, {
        result_document_id: '@document',
        'document.deleted_at': null,
      });
      expect(datenbank).toEqual(anwendung);
    });
  });

  it('Leitfäden: MAX_ARTICLE_LINKS und app.check_wiki_context', async () => {
    const angenommen = await inProbewelt(async ({ tx, sql, als, mitTriggern }) => {
      await mitTriggern('request_template');
      const versuch = async (anzahl: number) => {
        await sql('SAVEPOINT versuch');
        try {
          return await als(
            'leitung',
            () =>
              tx.$executeRaw`
              UPDATE request_template
                 SET wiki_article_ids = array_fill(${uuid('vertraulich', 'kb_article')}::uuid,
                                                   ARRAY[${anzahl}::int])
               WHERE id = ${uuid('vertraulich', 'request_template')}::uuid`,
          );
        } catch (fehler) {
          return dbFehler(fehler);
        } finally {
          await sql('ROLLBACK TO SAVEPOINT versuch');
        }
      };
      return [await versuch(MAX_ARTICLE_LINKS), await versuch(MAX_ARTICLE_LINKS + 1)];
    });
    expect(angenommen).toEqual([
      1,
      expect.objectContaining({ meldung: expect.stringContaining('Too many knowledge links') }),
    ]);
  });
});
