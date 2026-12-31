// Fachkatalog: FIBU-ELSTER-USTVA-001
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// F6 (ADR 0016 Punkt 5): ELSTER-Übermittlung der Konsole (server/fibu/elster.ts)
// gegen PostgreSQL unter der App-Rolle (RLS) mit dem echten Audit-Weg
// (EvidenceService) und dem echten Übermittlungsprotokoll
// (packages/db/src/elster-uebermittlung.ts, Migration 20261216190200). fibu
// und die eric-bridge sind Attrappen; der Datenschutzhinweis ist gemockt (eigene
// Suite in packages/db). Geprüft:
//   - Vorbereitung liest Steuerverbindung, Kanzlei- und Mandantendaten unter
//     RLS der handelnden Person; ohne Mandantenzugriff keine Steuernummer.
//   - Momentaufnahme, Ergebnis und Rückmeldung je mit Prüfeintrag; keine
//     Steuernummer im Prüfeintrag und nichts davon an fibu.
//   - Testversand: Testmerker im Protokoll, Transferkennung bei TRANSMITTED.
//   - fibu nicht erreichbar: Ergebnis ohne Rückmeldung, später nachgeholt.
//   - Zugriff während der Übermittlung entzogen: Ergebnis mit Transferkennung und
//     Rückmeldung stehen trotzdem im Protokoll, erfasst von der handelnden Person.
//   - Steuerverbindung zwischen Vorbereitung und Momentaufnahme archiviert:
//     der Guard der Datenbank weist ab, keine Bridge, fibu erhält FAILED.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { TxClient } from '@taxtronik/db';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import type { UstvaAngaben, UstvaModus, UstvaResponse } from '@taxtronik/elster';
import { FibuNichtVerfuegbar } from '@taxtronik/fibu-client';
import type { Endpunkt } from '@taxtronik/fibu-contract';

vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/elster/privacy-notice', () => ({
  requireElsterPrivacyAcknowledgementTx: async () => undefined,
}));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));

import { ActionError } from '@/server/actions/action-error';
import type { FibuDienst } from '../aktion';
import {
  ELSTER_TEXTE,
  elsterProtokollDeps,
  elsterRueckmeldungNachholen,
  elsterUebermitteln,
  elsterVorbereitenTx,
  offeneRueckmeldungTx,
  type ElsterAblaufDeps,
  type ElsterProtokollZeile,
  elsterProtokollTx,
} from '../elster';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const STEUERNUMMER = '9198011310010';
const TESTMERKER = '700000004';
const SHA = 'c'.repeat(64);
/** 31.12.2026 23:30 UTC = 01.01.2027 in Berlin. */
const SILVESTER_ABEND = new Date('2026-12-31T23:30:00.000Z');

dbSuite('ELSTER-Übermittlung der Konsole gegen PostgreSQL (F6)', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  let tenantId = '';
  let personId = '';
  let ohneZugriffId = '';
  let mandantId = '';
  let registrierungId = '';
  let audit: ElsterAblaufDeps['audit'];
  let offeneTx = 0;

  function inTx<T>(
    staffId: string,
    arbeit: (tx: TxClient) => Promise<T>,
    actorType: 'STAFF' | 'SYSTEM' = 'STAFF',
  ): Promise<T> {
    return app.$transaction(
      async (tx) => {
        offeneTx += 1;
        try {
          await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
            set_config('app.current_actor_id', ${staffId}, true),
            set_config('app.current_actor_type', ${actorType}, true)`;
          return await arbeit(tx as unknown as TxClient);
        } finally {
          offeneTx -= 1;
        }
      },
      { timeout: 50_000, maxWait: 10_000 },
    );
  }

  const kontext = (staffId: string) => ({
    ctx: { tenantId, actorId: staffId, actorType: 'STAFF' as const },
    staffId,
    tenantId,
    mandantId,
  });

  interface Attrappe {
    dienst: FibuDienst;
    aufrufe: Array<{ name: string; eingabe: unknown }>;
  }

  /** fibu-Attrappe: Antworten je Endpunkt der Reihe nach. */
  function fibu(antworten: Record<string, Array<() => unknown>>): Attrappe {
    const aufrufe: Attrappe['aufrufe'] = [];
    const dienst = {
      rufe: async (endpunkt: Endpunkt, eingabe?: unknown) => {
        aufrufe.push({ name: endpunkt.name, eingabe });
        const naechste = antworten[endpunkt.name]?.shift();
        if (!naechste) throw new Error(`keine Antwort für ${endpunkt.name}`);
        return { daten: await naechste(), requestId: 'r', status: 200 };
      },
    } as unknown as FibuDienst;
    return { dienst, aufrufe };
  }

  function eroeffnet(vorgangId: string, abgabeId: string) {
    return () => ({
      vorgangId,
      snapshotId: abgabeId,
      returnType: 'VAT_ADVANCE',
      period: '2026-12',
      kennzahlen: { Kz81: '1000', Kz83: '190.00' },
      payloadSha256: SHA,
      hinweise: [],
    });
  }

  const bridgeAufrufe: Array<{ angaben: UstvaAngaben; modus: UstvaModus; inTx: boolean }> = [];
  function bridge(antwort: Partial<UstvaResponse> = {}): ElsterAblaufDeps['bridge'] {
    return {
      ustva: async (angaben, modus) => {
        bridgeAufrufe.push({ angaben, modus, inTx: offeneTx > 0 });
        return {
          ok: true,
          returnCode: 0,
          errorText: null,
          result: '<Erfolg/>',
          serverantwort: null,
          meldungen: [],
          modus: modus.art,
          datenartVersion: 'UStVA_2026',
          nutzdatenTicket: 'TT2027ABC',
          ...antwort,
        };
      },
    };
  }

  function deps(staffId: string, dienst: FibuDienst, b = bridge()): ElsterAblaufDeps {
    return {
      dienst,
      inTx: (arbeit) => inTx(staffId, arbeit),
      vermerkInTx: (arbeit) => inTx(staffId, arbeit, 'SYSTEM'),
      audit,
      bridge: b,
      jetzt: () => SILVESTER_ABEND,
    };
  }

  async function protokoll(staffId: string, abgabeId: string): Promise<ElsterProtokollZeile[]> {
    return inTx(staffId, (tx) =>
      elsterProtokollTx(tx, { tenantId, mandantId, fibuSnapshotId: abgabeId }),
    );
  }

  async function pruefeintraege(uebermittlungId: string) {
    return owner.auditLog.findMany({
      where: { tenantId, resourceType: 'elster_uebermittlung', resourceId: uebermittlungId },
      orderBy: { id: 'asc' },
      select: { action: true, actorId: true, actorType: true, after: true },
    });
  }

  beforeAll(async () => {
    const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
    const evidence = new EvidenceService(new LocalTimestampAdapter());
    audit = (tx, eintrag) => evidence.record(tx as never, eintrag);

    const seed = randomUUID();
    tenantId = (
      await owner.tenant.create({ data: { slug: `fibu-elster-${seed}`, name: 'Beispiel GmbH' } })
    ).id;
    const person = async (name: string, rolle: 'ADMIN' | 'EMPLOYEE') =>
      (
        await owner.staffUser.create({
          data: {
            tenantId,
            email: `fibu-elster-${rolle.toLowerCase()}-${seed}@example.test`,
            fullName: name,
            passwordHash: 'synthetic',
            roles: { create: { role: rolle } },
          },
        })
      ).id;
    personId = await person('Anna Muster', 'ADMIN');
    ohneZugriffId = await person('Max Mustermann', 'EMPLOYEE');
    mandantId = (
      await owner.client.create({
        data: {
          tenantId,
          kind: 'JURPERS',
          name: 'Erika Beispiel',
          street: 'Beispielstraße 2',
          postalCode: '54321',
          city: 'Musterdorf',
          vertraulich: true,
        },
      })
    ).id;
    registrierungId = (
      await owner.clientTaxRegistration.create({
        data: {
          tenantId,
          clientId: mandantId,
          label: 'Umsatzsteuer',
          stateCode: 'BY',
          numberElster: STEUERNUMMER,
          taxOfficeCode: '9198',
          isPrimary: true,
        },
      })
    ).id;
    await owner.tenantSetting.create({
      data: {
        tenantId,
        key: 'invoicing.seller',
        value: {
          name: 'Beispiel GmbH',
          street: 'Musterweg 1',
          postalCode: '12345',
          city: 'Musterstadt',
          countryIso: 'DE',
          email: 'kanzlei@example.test',
        },
      },
    });
  });

  // Tenants bleiben wie in den übrigen Suiten bestehen (Audit-Kette und
  // Protokoll hängen ohne Kaskade aneinander).
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('Vorbereitung unter RLS: Steuerverbindung, Datenlieferant, Unternehmer; ohne Zugriff keine', async () => {
    const v = await inTx(personId, (tx) => elsterVorbereitenTx(tx, kontext(personId)));
    expect(v).toMatchObject({
      steuerverbindung: { id: registrierungId, steuernummer: STEUERNUMMER },
      datenLieferant: { name: 'Beispiel GmbH', strasse: 'Musterweg 1', plz: '12345' },
      unternehmer: { bezeichnung: 'Erika Beispiel', plz: '54321', ort: 'Musterdorf' },
    });
    // Vertraulicher Mandant, Person ohne Zuständigkeit: RLS zeigt keine Steuerverbindung.
    await anwendungAbgewiesen(
      inTx(ohneZugriffId, (tx) => elsterVorbereitenTx(tx, kontext(ohneZugriffId))),
      { klasse: ActionError, meldung: ELSTER_TEXTE.keineSteuernummer },
    );
  });

  it('lokale Prüfung: Momentaufnahme, Ergebnis und Rückmeldung je mit Prüfeintrag', async () => {
    const abgabeId = randomUUID();
    const vorgangId = randomUUID();
    const attrappe = fibu({
      elsterVorgangEroeffnen: [eroeffnet(vorgangId, abgabeId)],
      elsterErgebnisMelden: [
        () => ({ vorgangId, status: 'VALIDATED', snapshotStatus: 'REVIEWED' }),
      ],
    });
    const v = await inTx(personId, (tx) => elsterVorbereitenTx(tx, kontext(personId)));
    const ergebnis = await elsterUebermitteln(
      deps(personId, attrappe.dienst),
      { abgabeId, mode: 'VALIDATE' },
      v,
    );
    expect(ergebnis).toMatchObject({ status: 'VALIDATED', rueckmeldung: 'ANGENOMMEN' });
    expect(bridgeAufrufe.at(-1)).toMatchObject({
      inTx: false,
      angaben: { steuernummer: STEUERNUMMER, erstellungsdatum: '20270101' },
    });

    const zeile = await owner.elsterUebermittlung.findUniqueOrThrow({
      where: { id: ergebnis.uebermittlungId },
      include: { ereignisse: { orderBy: { erfasstAm: 'asc' } } },
    });
    expect(zeile).toMatchObject({
      clientId: mandantId,
      taxRegistrationId: registrierungId,
      taxNumberSnapshot: STEUERNUMMER,
      testmerker: null,
      mode: 'VALIDATE',
      fibuVorgangId: vorgangId,
      fibuAbgabeId: abgabeId,
      fibuSnapshotId: abgabeId,
      zeitraum: '2026-12',
      payloadSha256: SHA,
      requestedBy: personId,
    });
    expect(zeile.ereignisse.map((e) => [e.art, e.status, e.erfasstVon])).toEqual([
      ['ERGEBNIS', 'VALIDATED', personId],
      ['FIBU_GEMELDET', 'ANGENOMMEN', personId],
    ]);
    const eintraege = await pruefeintraege(ergebnis.uebermittlungId);
    expect(eintraege.map((e) => e.action)).toEqual([
      'elster.uebermittlung.anlegen',
      'elster.uebermittlung.ergebnis',
      'elster.uebermittlung.fibu_gemeldet',
    ]);
    expect(JSON.stringify(eintraege)).not.toContain(STEUERNUMMER);
    expect(JSON.stringify(attrappe.aufrufe)).not.toContain(STEUERNUMMER);
    expect(await protokoll(personId, abgabeId)).toEqual([
      expect.objectContaining({
        id: ergebnis.uebermittlungId,
        mode: 'VALIDATE',
        ergebnis: expect.objectContaining({ status: 'VALIDATED', returnCode: 0 }),
        rueckmeldung: expect.objectContaining({ status: 'ANGENOMMEN' }),
      }),
    ]);
  });

  it('Testversand: Testmerker im Protokoll, Transferkennung bei TRANSMITTED, nichts davon an fibu', async () => {
    const abgabeId = randomUUID();
    const vorgangId = randomUUID();
    const attrappe = fibu({
      elsterVorgangEroeffnen: [eroeffnet(vorgangId, abgabeId)],
      elsterErgebnisMelden: [
        () => ({ vorgangId, status: 'TRANSMITTED', snapshotStatus: 'REVIEWED' }),
      ],
    });
    const v = await inTx(personId, (tx) => elsterVorbereitenTx(tx, kontext(personId)));
    const ergebnis = await elsterUebermitteln(
      deps(personId, attrappe.dienst),
      { abgabeId, mode: 'TEST', testmerker: TESTMERKER, pin: 'geheim-1234' },
      v,
    );
    expect(ergebnis).toMatchObject({ status: 'TRANSMITTED', rueckmeldung: 'ANGENOMMEN' });
    const zeile = await owner.elsterUebermittlung.findUniqueOrThrow({
      where: { id: ergebnis.uebermittlungId },
      include: { ereignisse: { where: { art: 'ERGEBNIS' } } },
    });
    expect(zeile.testmerker).toBe(TESTMERKER);
    expect(zeile.ereignisse[0]).toMatchObject({
      status: 'TRANSMITTED',
      transferKennung: 'TT2027ABC',
    });
    for (const geheim of [STEUERNUMMER, TESTMERKER, 'geheim-1234']) {
      expect(JSON.stringify(attrappe.aufrufe)).not.toContain(geheim);
    }
    expect(JSON.stringify(await pruefeintraege(ergebnis.uebermittlungId))).not.toContain(
      'geheim-1234',
    );
  });

  it('fibu nicht erreichbar: Ergebnis ohne Rückmeldung, danach nachgeholt', async () => {
    const abgabeId = randomUUID();
    const vorgangId = randomUUID();
    const ausfall = () => {
      throw new FibuNichtVerfuegbar('TRANSPORT');
    };
    const attrappe = fibu({
      elsterVorgangEroeffnen: [eroeffnet(vorgangId, abgabeId)],
      elsterErgebnisMelden: [ausfall, ausfall],
    });
    const v = await inTx(personId, (tx) => elsterVorbereitenTx(tx, kontext(personId)));
    const ergebnis = await elsterUebermitteln(
      deps(personId, attrappe.dienst),
      { abgabeId, mode: 'VALIDATE' },
      v,
    );
    expect(ergebnis.rueckmeldung).toBe('AUSSTEHEND');
    expect((await protokoll(personId, abgabeId))[0]).toMatchObject({ rueckmeldung: null });

    // Nachholen: Das Protokoll hält das Ergebnis; fibu kennt den Vorgang noch offen.
    const offen = await inTx(personId, (tx) =>
      offeneRueckmeldungTx(tx, kontext(personId), ergebnis.uebermittlungId),
    );
    const nachher = fibu({
      abgabeLesen: [() => ({ elster: [{ id: vorgangId, status: 'REQUESTED' }] })],
      elsterErgebnisMelden: [
        () => ({ vorgangId, status: 'VALIDATED', snapshotStatus: 'REVIEWED' }),
      ],
    });
    expect(await elsterRueckmeldungNachholen(deps(personId, nachher.dienst), offen)).toEqual({
      rueckmeldung: 'ANGENOMMEN',
    });
    expect((await protokoll(personId, abgabeId))[0]).toMatchObject({
      rueckmeldung: expect.objectContaining({ status: 'ANGENOMMEN' }),
    });
    // Danach ist nichts mehr nachzuholen.
    await anwendungAbgewiesen(
      inTx(personId, (tx) => offeneRueckmeldungTx(tx, kontext(personId), ergebnis.uebermittlungId)),
      { klasse: ActionError, meldung: ELSTER_TEXTE.nichtsNachzuholen },
    );
  });

  it('Zugriff während der Übermittlung entzogen: Nachweis und Rückmeldung bleiben vollständig', async () => {
    const zustaendigkeit = await owner.clientResponsibility.create({
      data: { tenantId, clientId: mandantId, staffId: ohneZugriffId, role: 'HAUPTBEARBEITER' },
    });
    const abgabeId = randomUUID();
    const vorgangId = randomUUID();
    const attrappe = fibu({
      elsterVorgangEroeffnen: [eroeffnet(vorgangId, abgabeId)],
      elsterErgebnisMelden: [
        () => ({ vorgangId, status: 'TRANSMITTED', snapshotStatus: 'REVIEWED' }),
      ],
    });
    const { ctx } = kontext(ohneZugriffId);
    const v = await inTx(ohneZugriffId, (tx) => elsterVorbereitenTx(tx, kontext(ohneZugriffId)));
    const ergebnis = await elsterUebermitteln(
      {
        ...deps(ohneZugriffId, attrappe.dienst),
        // Die Transaktionen der Anwendung, nicht die der Attrappe.
        ...elsterProtokollDeps(ctx),
        bridge: {
          ustva: async (...angaben) => {
            await owner.clientResponsibility.delete({ where: { id: zustaendigkeit.id } });
            return bridge().ustva(...angaben);
          },
        },
      },
      { abgabeId, mode: 'TEST', testmerker: TESTMERKER, pin: 'geheim-1234' },
      v,
    );
    expect(ergebnis).toMatchObject({ status: 'TRANSMITTED', rueckmeldung: 'ANGENOMMEN' });
    const { ereignisse } = await owner.elsterUebermittlung.findUniqueOrThrow({
      where: { id: ergebnis.uebermittlungId },
      include: { ereignisse: { orderBy: { erfasstAm: 'asc' } } },
    });
    expect(ereignisse.map((e) => [e.art, e.status, e.transferKennung, e.erfasstVon])).toEqual([
      ['ERGEBNIS', 'TRANSMITTED', 'TT2027ABC', ohneZugriffId],
      ['FIBU_GEMELDET', 'ANGENOMMEN', null, ohneZugriffId],
    ]);
    // Im Prüfeintrag steht die Person, kein Systemakteur.
    expect(
      (await pruefeintraege(ergebnis.uebermittlungId)).map((e) => [e.actorType, e.actorId]),
    ).toEqual(Array.from({ length: 3 }, () => ['STAFF', ohneZugriffId]));
    // Lesen und nachholen kann sie danach nicht mehr.
    expect(await protokoll(ohneZugriffId, abgabeId)).toEqual([]);
    await anwendungAbgewiesen(
      inTx(ohneZugriffId, (tx) =>
        offeneRueckmeldungTx(tx, kontext(ohneZugriffId), ergebnis.uebermittlungId),
      ),
      { klasse: ActionError, meldung: ELSTER_TEXTE.uebermittlungFehlt },
    );
  });

  it('Steuerverbindung inzwischen archiviert: Guard weist ab, keine Bridge, fibu erhält FAILED', async () => {
    const zweite = await owner.clientTaxRegistration.create({
      data: {
        tenantId,
        clientId: mandantId,
        label: 'Umsatzsteuer (alt)',
        stateCode: 'BY',
        numberElster: '9198011310029',
        taxOfficeCode: '9198',
      },
    });
    const abgabeId = randomUUID();
    const vorgangId = randomUUID();
    const attrappe = fibu({
      elsterVorgangEroeffnen: [eroeffnet(vorgangId, abgabeId)],
      elsterErgebnisMelden: [() => ({ vorgangId, status: 'FAILED', snapshotStatus: 'REVIEWED' })],
    });
    const v = await inTx(personId, (tx) => elsterVorbereitenTx(tx, kontext(personId)));
    const vorher = bridgeAufrufe.length;
    await owner.clientTaxRegistration.update({
      where: { id: zweite.id },
      data: { archivedAt: new Date() },
    });
    await dbAbgewiesen(
      elsterUebermitteln(
        deps(personId, attrappe.dienst),
        { abgabeId, mode: 'VALIDATE' },
        { ...v, steuerverbindung: { id: zweite.id, steuernummer: '9198011310029' } },
      ),
      { sqlState: '23514', meldung: /Steuerverbindung nicht aktiv/ },
    );
    expect(bridgeAufrufe.length).toBe(vorher);
    expect(attrappe.aufrufe.at(-1)).toMatchObject({
      name: 'elsterErgebnisMelden',
      eingabe: { body: { status: 'FAILED' } },
    });
    expect(await protokoll(personId, abgabeId)).toEqual([]);
  });
});
