// Fachkatalog: FIBU-NACHWEIS-001
// FP-A9-10: Belege, die fibu nicht übernommen hat, für die Kanzlei, gegen
// echtes PostgreSQL über die App-Rolle (RLS): Welche Bindungen erscheinen
// (Annahme überfällig, Ablehnung), welche nicht (frisch, angenommen, erledigt
// oder gelöscht, Abholung, Ausfall bei der Prüfung eines angenommenen Belegs),
// und nur für die Mandanten der Liste. Dieselbe Auswahl zählt der Worker als
// Rückstand (nichtUebergebeneBelege, fibu-belege-db.test.ts). Dazu die beiden
// Auswege (erneut übergeben, erledigt) und die Bindung eines Uploads im Portal
// (fibuBelegBindenTx) als Mandantenkontakt.
// FP-A7-16: Liegt es am Bankkonto, nennt die Kanzleiliste den eigenen Grund; die
// Mandantin sieht dieselben Belege, aber nur ihre eigenen Dateien (belegstand.ts).
// FP-A7-17: Kontoauszüge, die fibu angenommen, aber abgewiesen oder mit Hinweis
// übernommen hat, sehen beide, bis die Kanzlei sie als erledigt vermerkt.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@taxtronik/db/prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '@taxtronik/db/prisma-adapter';
import type { Prisma } from '@prisma/client';
import { FIBU_BELEG_ANNAHMEFRIST_MS } from '@taxtronik/db/fibu-bindung';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

vi.mock('server-only', () => ({}));
vi.mock('../dienst', () => ({ fibuKonfiguriert: () => true }));

import { ActionError } from '@/server/actions/action-error';
import { fibuBelegBindenTx } from '../belege';
import {
  NICHT_UEBERGEBEN_ANZEIGE,
  UEBERGABE_TEXTE,
  ablehnungErledigenTx,
  auszugshinweisErledigenTx,
  auszugshinweiseTx,
  nichtUebergebeneBelegeTx,
  uebergabeAnfordernTx,
  uebergabeText,
} from '../uebergabe';
import { AUSZUG_ABWEISUNG_TEXTE } from '../taxone/auszugsergebnis';
import {
  BELEGERGEBNIS_TAGE,
  BELEGMELDUNGEN_ANZEIGE,
  BELEGMELDUNG_TEXTE,
  belegmeldungenTx,
} from '../taxone/belegstand';

// Quality hat Platzhalter-URLs, aber keine Datenbank: im db-CI-Job DB_TESTS=1.
const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const SHA = Buffer.alloc(32, 0x3c);
const SPAETER = () => new Date(Date.now() + FIBU_BELEG_ANNAHMEFRIST_MS + 60_000);
type Stand = Prisma.FibuDocumentReferenceUncheckedUpdateInput;

(enabled ? describe : describe.skip)('FP-A9-10: nicht übergebene Belege', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_URL)),
  });
  const app = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env.DATABASE_APP_URL)),
  });
  let tenantId: string, staffId: string, mandantA: string, mandantB: string;

  const alsKontakt = <T>(kontakt: string, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenantId},true), set_config('app.current_actor_id',${kontakt},true), set_config('app.current_actor_type','CLIENT_CONTACT',true)`;
      return fn(tx);
    });

  const imTenant = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, tenant = tenantId) =>
    app.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_tenant_id',${tenant},true), set_config('app.current_actor_id',${staffId},true), set_config('app.current_actor_type','STAFF',true)`;
      return fn(tx);
    });

  async function mandant(name: string): Promise<string> {
    const { id } = await owner.client.create({ data: { tenantId, kind: 'JURPERS', name } });
    await createVerifiedLegalEntityGwgFixture(owner as never, {
      tenantId,
      clientId: id,
      verifiedBy: staffId,
      registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
    });
    await owner.client.update({ where: { id }, data: { allowActive: true } });
    return id;
  }

  const kontaktVon = async (clientId: string) =>
    (
      await owner.clientContact.create({
        data: {
          tenantId,
          clientId,
          email: `anna-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
        },
      })
    ).id;

  async function dokument(titel: string, clientId: string, geteilt = false) {
    const angelegt = await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: titel,
        classification: 'GOBD_INVOICE',
        mimeType: 'application/pdf',
        ...(geteilt ? { sharedWithClientAt: new Date() } : {}),
      },
    });
    const version = await owner.documentVersion.create({
      data: {
        documentId: angelegt.id,
        versionNo: 1,
        storageBucket: 'gobd',
        storageKey: `tenants/${tenantId}/${angelegt.id}.bin`,
        storageVersionId: 'v1',
        sha256: SHA,
        sizeBytes: 10n,
        immutable: true,
        scanStatus: 'CLEAN',
        scanCompletedAt: new Date(),
        createdById: staffId,
      },
    });
    return { document: angelegt.id, version: version.id };
  }

  /** Gebundener Beleg (oder Abholung) mit dem Stand seiner Übergabe. */
  async function bindung(
    titel: string,
    opts: {
      clientId?: string;
      abholung?: boolean;
      /** Von dieser Kontaktperson im Portal hochgeladen. */
      kontakt?: string;
      /** Vorgabe: ein Upload im Portal ist im Portal sichtbar, sonst nicht. */
      geteilt?: boolean;
      stand?: Stand;
    } = {},
  ): Promise<string> {
    const clientId = opts.clientId ?? mandantA;
    const { document: documentId, version: documentVersionId } = await dokument(
      titel,
      clientId,
      opts.geteilt ?? opts.kontakt !== undefined,
    );
    const bezug = opts.abholung
      ? {
          fibuSubject: 'ABHOLUNG',
          fibuAbholungId: randomUUID(),
          fibuAblageklasse: 'RECHNUNG_AUSGANG',
          fibuQuelle: 'RECHNUNG_PDF',
          fibuBezugArt: 'BELEG',
          fibuBezugId: randomUUID(),
        }
      : {
          fibuSubject: 'BELEG',
          fibuBelegZweck: 'TAXONE_EINGANG',
          vonArt: opts.kontakt ? 'MANDANT' : 'KANZLEI',
          vonId: opts.kontakt ?? staffId,
        };
    await imTenant(async (tx) => {
      const { id } = await tx.fibuDocumentReference.create({
        data: {
          tenantId,
          clientId,
          documentId,
          documentVersionId,
          sha256: SHA,
          createdBy: staffId,
          ...bezug,
        },
      });
      if (opts.stand) await tx.fibuDocumentReference.update({ where: { id }, data: opts.stand });
    });
    return documentId;
  }

  /** Von fibu abgelehnt: Bindung freigegeben. */
  const FREI = (): Stand => ({
    releasedAt: new Date(),
    releasedBy: staffId,
    releaseReason: 'NICHT_ANGENOMMEN',
  });
  const gescheitert = (grund: string, versuche = 1): Stand => ({
    uebergabeGrund: grund,
    uebergabeVersuche: versuche,
    uebergabeVersuchtAm: new Date(),
  });
  const lies = (mandantIds: string[], jetzt?: Date, tenant?: string) =>
    imTenant((tx) => nichtUebergebeneBelegeTx(tx, { tenantId, mandantIds }, jetzt), tenant);

  beforeAll(async () => {
    tenantId = (
      await owner.tenant.create({ data: { slug: `fibu-uebergabe-${randomUUID()}`, name: 'Test' } })
    ).id;
    staffId = (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `uebergabe-${randomUUID()}@example.test`,
          fullName: 'Anna Muster',
          passwordHash: 'synthetic',
          roles: { create: { role: 'ADMIN' } },
        },
      })
    ).id;
    mandantA = await mandant('Muster A GmbH');
    mandantB = await mandant('Muster B GmbH');
  });

  // Bindungen sind unlöschbar: Der synthetische Tenant bleibt in der Wegwerf-Datenbank.
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('nennt Mandant, Beleg, Grund und Versuche genau der Belege, die in fibu fehlen', async () => {
    const angenommen = { fibuAngenommenAm: new Date() };
    const ausfall = await bindung('Ausfall', { stand: gescheitert('DIENST', 8) });
    const abgelehnt = await bindung('Abgelehnt', {
      stand: { ...angenommen, ...gescheitert('NICHT_GEFUNDEN', 7) },
    });
    await bindung('Angenommen', { stand: angenommen });
    // fibu führt den Beleg (Abgleich): Ein Ausfall danach sagt nichts über ihn.
    await bindung('Prüfung ausgefallen', {
      stand: { ...angenommen, fibuGeprueftAm: new Date(), ...gescheitert('DIENST') },
    });
    const erstabgelehnt = await bindung('Nie angenommen', {
      stand: { ...gescheitert('TAXONE_ABGELEHNT'), ...FREI() },
    });
    const altbestand = await bindung('Vor dem Vermerk abgelehnt', { stand: FREI() });
    await bindung('Erledigt', {
      stand: {
        ...gescheitert('TAXONE_ABGELEHNT'),
        ...FREI(),
        erledigtAm: new Date(),
        erledigtVon: staffId,
      },
    });
    const geloescht = await bindung('Gelöscht', { stand: FREI() });
    await owner.document.update({
      where: { id: geloescht },
      data: { deletedAt: new Date(), deletedByStaff: staffId },
    });
    await bindung('Abgeholt', { abholung: true });
    const beiB = await bindung('Beleg B', { clientId: mandantB });

    // Frisch gebunden: Ein kurzer Ausfall erscheint noch nicht, eine Ablehnung sofort.
    expect((await lies([mandantA, mandantB])).belege.map((b) => b.dokument.id)).toEqual([
      abgelehnt,
      erstabgelehnt,
      altbestand,
    ]);
    const spaeter = await lies([mandantA, mandantB], SPAETER());
    expect(spaeter.gesamt).toBe(5);
    const offen = { abgelehnt: false, bankkonto: false, erneut: 'moeglich' };
    expect(spaeter.belege.map(({ id: _id, eingereichtAm: _am, ...b }) => b)).toEqual([
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: ausfall, titel: 'Ausfall' },
        grund: UEBERGABE_TEXTE.DIENST,
        versuche: 8,
        ...offen,
      },
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: abgelehnt, titel: 'Abgelehnt' },
        grund: UEBERGABE_TEXTE.NICHT_GEFUNDEN,
        versuche: 7,
        ...offen,
      },
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: erstabgelehnt, titel: 'Nie angenommen' },
        grund: UEBERGABE_TEXTE.TAXONE_ABGELEHNT,
        versuche: 1,
        abgelehnt: true,
        bankkonto: false,
        erneut: 'moeglich',
      },
      {
        mandant: { id: mandantA, name: 'Muster A GmbH' },
        dokument: { id: altbestand, titel: 'Vor dem Vermerk abgelehnt' },
        grund: 'Die Finanzbuchführung hat diesen Beleg abgelehnt.',
        versuche: 0,
        abgelehnt: true,
        bankkonto: false,
        erneut: 'moeglich',
      },
      {
        mandant: { id: mandantB, name: 'Muster B GmbH' },
        dokument: { id: beiB, titel: 'Beleg B' },
        grund: 'Die Übergabe steht noch aus. Die Konsole versucht es weiter.',
        versuche: 0,
        ...offen,
      },
    ]);
  });

  it('erneut übergeben und erledigt: vermerkt mit Prüfeintrag, je nur im passenden Stand', async () => {
    const m = await mandant('Muster E GmbH');
    const wer = { tenantId, actorId: staffId, actorType: 'STAFF' } as const;
    const offen = await bindung('Offen', { clientId: m, stand: gescheitert('PROTOKOLL', 7) });
    await bindung('Abgelehnt', {
      clientId: m,
      stand: { ...gescheitert('UNGUELTIG', 7), ...FREI() },
    });
    const [a, b] = (await lies([m])).belege.map((z) => ({
      tenantId,
      mandantId: m,
      bindungId: z.id,
    }));
    const angefordert = await imTenant((tx) => uebergabeAnfordernTx(tx, wer, a!));
    const { documentVersionId } = await owner.fibuDocumentReference.findUniqueOrThrow({
      where: { id: a!.bindungId },
    });
    // D2: Diesen Auftrag reiht die Aktion danach sofort ein.
    expect(angefordert).toEqual({
      tenantId,
      mandantId: m,
      dokumentId: offen,
      versionId: documentVersionId,
      sha256: SHA.toString('hex'),
      zweck: 'TAXONE_EINGANG',
      vonArt: 'KANZLEI',
      vonId: staffId,
    });
    expect((await lies([m])).belege.map((z) => z.erneut)).toEqual(['angefordert', 'moeglich']);

    const erledigen = (ziel: typeof a) =>
      imTenant((tx) => ablehnungErledigenTx(tx, wer, { ...ziel!, personId: staffId }));
    const ueberholt = { klasse: ActionError, meldung: 'inzwischen einen anderen Stand' };
    // Offen gebunden: fibu könnte den Beleg haben, die Sperre bleibt.
    await anwendungAbgewiesen(erledigen(a), ueberholt);
    await anwendungAbgewiesen(erledigen({ ...b!, mandantId: mandantB }), ueberholt);
    await erledigen(b);
    await anwendungAbgewiesen(erledigen(b), ueberholt);
    await anwendungAbgewiesen(
      imTenant((tx) => uebergabeAnfordernTx(tx, wer, b!)),
      ueberholt,
    );
    expect((await lies([m])).belege.map((z) => z.dokument.id)).toEqual([offen]);
    const eintraege = await owner.auditLog.findMany({
      where: { tenantId, resourceId: { in: [a!.bindungId, b!.bindungId] } },
      orderBy: { occurredAt: 'asc' },
    });
    expect(eintraege.map((e) => [e.action, e.actorId])).toEqual([
      ['fibu.beleg.anfordern', staffId],
      ['fibu.beleg.erledigen', staffId],
    ]);
  });

  it('In fibu verlorener Beleg, dessen erneute Übergabe ausfällt: beide Seiten sehen ihn, erneut übergeben möglich', async () => {
    const m = await mandant('Muster K GmbH');
    const kontakt = await kontaktVon(m);
    const verloren = {
      fibuAngenommenAm: new Date(Date.now() - 2 * FIBU_BELEG_ANNAHMEFRIST_MS),
      fibuGeprueftAm: null,
    };
    const datei = await bindung('bon.pdf', {
      clientId: m,
      kontakt,
      stand: { ...verloren, ...gescheitert('SPEICHER', 4) },
    });
    // Noch nicht erneut übergeben: Das erledigt der nächste Lauf des Workers.
    await bindung('wartet.pdf', { clientId: m, kontakt, stand: verloren });
    // Eben angenommen, ein paralleler Versuch fiel aus: Der nächste Vergleich klärt das.
    await bindung('eben.pdf', {
      clientId: m,
      kontakt,
      stand: { fibuAngenommenAm: new Date(), ...gescheitert('DIENST') },
    });
    const { belege, gesamt } = await lies([m]);
    expect(gesamt).toBe(1);
    expect(belege).toMatchObject([
      {
        dokument: { id: datei },
        grund: UEBERGABE_TEXTE.SPEICHER,
        versuche: 4,
        abgelehnt: false,
        erneut: 'moeglich',
      },
    ]);
    // Es kann an der einzelnen Datei liegen; dann hilft Warten nicht.
    expect(UEBERGABE_TEXTE.SPEICHER).toContain('bitte Administrator informieren');
    expect(
      (await alsKontakt(kontakt, (tx) => belegmeldungenTx(tx, { tenantId, mandantId: m })))
        .meldungen,
    ).toMatchObject([{ titel: 'bon.pdf', text: BELEGMELDUNG_TEXTE.verzoegert }]);
    const wer = { tenantId, actorId: staffId, actorType: 'STAFF' } as const;
    const bezug = { tenantId, mandantId: m, bindungId: belege[0]!.id };
    expect(await imTenant((tx) => uebergabeAnfordernTx(tx, wer, bezug))).toMatchObject({
      dokumentId: datei,
    });
    expect((await lies([m])).belege.map((z) => z.erneut)).toEqual(['angefordert']);
  });

  it('Upload im Portal: bindet den Beleg als Mandantenkontakt, bevor ein Auftrag entsteht', async () => {
    const kontakt = await kontaktVon(mandantA);
    const wer = { tenantId, actorId: kontakt, actorType: 'CLIENT_CONTACT' } as const;
    const { document: d, version: v } = await dokument('Aus dem Portal', mandantA);
    await alsKontakt(kontakt, (tx) =>
      fibuBelegBindenTx(tx, wer, {
        tenantId,
        mandantId: mandantA,
        dokumentId: d,
        versionId: v,
        sha256: SHA.toString('hex'),
        zweck: 'TAXONE_EINGANG',
        vonArt: 'MANDANT',
        vonId: kontakt,
      }),
    );
    const [ref] = await owner.fibuDocumentReference.findMany({ where: { documentId: d } });
    expect(ref).toMatchObject({
      clientId: mandantA,
      documentVersionId: v,
      fibuBelegZweck: 'TAXONE_EINGANG',
      vonArt: 'MANDANT',
      vonId: kontakt,
      createdBy: kontakt,
      fibuAngenommenAm: null,
      releasedAt: null,
    });
    const eintrag = await owner.auditLog.findFirst({
      where: { tenantId, action: 'fibu.beleg.einreichen', resourceId: d },
    });
    expect(eintrag).toMatchObject({ actorType: 'CLIENT_CONTACT', actorId: kontakt });
    // Ohne Auftrag erscheint der Beleg nach der Frist in der Liste.
    expect((await lies([mandantA])).belege.map((b) => b.dokument.id)).not.toContain(d);
    expect((await lies([mandantA], SPAETER())).belege.map((b) => b.dokument.id)).toContain(d);
  });

  it('FP-A7-16: ohne passendes Bankkonto nennt die Liste den eigenen Grund; erneut übergeben und erledigt möglich', async () => {
    const m = await mandant('Muster F GmbH');
    for (const grund of ['BANKKONTO_FEHLT', 'BANKKONTO_ABWEICHEND']) {
      await bindung(grund, { clientId: m, stand: { ...gescheitert(grund), ...FREI() } });
    }
    const liste = (await lies([m])).belege;
    expect(liste.map((b) => [b.grund, b.bankkonto, b.abgelehnt, b.erneut])).toEqual([
      [expect.stringContaining('zuerst einrichten, dann erneut übergeben'), true, true, 'moeglich'],
      [expect.stringContaining('andere IBAN'), true, true, 'moeglich'],
    ]);
  });

  it('FP-A7-16: Die Mandantin sieht ihre eigenen nicht übernommenen Dateien, bis sie übergeben oder erledigt sind', async () => {
    const m = await mandant('Muster G GmbH');
    const anderer = await mandant('Muster H GmbH');
    const kontakt = await kontaktVon(m);
    const portal = { clientId: m, kontakt };
    const abgelehnt = (grund: string): Stand => ({ ...gescheitert(grund), ...FREI() });
    await bindung('auszug-oktober.csv', { ...portal, stand: abgelehnt('BANKKONTO_FEHLT') });
    await bindung('auszug-fremd.csv', { ...portal, stand: abgelehnt('BANKKONTO_ABWEICHEND') });
    await bindung('bon.pdf', { ...portal, stand: abgelehnt('TAXONE_ABGELEHNT') });
    await bindung('spaet.pdf', { ...portal, stand: gescheitert('DIENST', 8) });
    // Nicht zu sehen: übergeben, erledigt, nicht (mehr) freigegeben, von der Kanzlei, anderer Mandant.
    await bindung('fertig.pdf', { ...portal, stand: { fibuAngenommenAm: new Date() } });
    await bindung('erledigt.csv', {
      ...portal,
      stand: { ...abgelehnt('BANKKONTO_FEHLT'), erledigtAm: new Date(), erledigtVon: staffId },
    });
    await bindung('intern.csv', {
      ...portal,
      geteilt: false,
      stand: abgelehnt('BANKKONTO_FEHLT'),
    });
    await bindung('kanzlei.csv', {
      clientId: m,
      geteilt: true,
      stand: abgelehnt('BANKKONTO_FEHLT'),
    });
    await bindung('beim-anderen.csv', {
      clientId: anderer,
      kontakt: await kontaktVon(anderer),
      stand: abgelehnt('BANKKONTO_FEHLT'),
    });

    const sicht = (jetzt?: Date) =>
      alsKontakt(kontakt, (tx) => belegmeldungenTx(tx, { tenantId, mandantId: m }, jetzt));
    // Ein kurzer Ausfall erscheint erst nach der Frist, wie bei der Kanzlei.
    expect((await sicht()).meldungen.map((z) => [z.titel, z.text])).toEqual([
      ['bon.pdf', BELEGMELDUNG_TEXTE.inKlaerung],
      ['auszug-fremd.csv', BELEGMELDUNG_TEXTE.bankkontoAbweichend],
      ['auszug-oktober.csv', BELEGMELDUNG_TEXTE.bankkontoFehlt],
    ]);
    expect(BELEGMELDUNG_TEXTE.bankkontoFehlt).toContain(
      'Ihre Kanzlei muss erst das Bankkonto einrichten',
    );
    const spaeter = await sicht(SPAETER());
    expect(spaeter.gesamt).toBe(4);
    expect(spaeter.meldungen[0]).toMatchObject({
      titel: 'spaet.pdf',
      text: BELEGMELDUNG_TEXTE.verzoegert,
    });
    for (let i = 0; i < BELEGMELDUNGEN_ANZEIGE; i += 1) {
      await bindung(`weitere-${i}.csv`, { ...portal, stand: abgelehnt('BANKKONTO_FEHLT') });
    }
    const viele = await sicht();
    expect([viele.gesamt, viele.meldungen.length]).toEqual([13, BELEGMELDUNGEN_ANZEIGE]);
  });

  it('FP-A7-16: Scheitert die Übergabe seit einem Tag, heißt es nicht mehr „folgt von selbst“', async () => {
    const m = await mandant('Muster L GmbH');
    const kontakt = await kontaktVon(m);
    const texte = async (stunden: number) => {
      const jetzt = new Date(Date.now() + stunden * 60 * 60_000);
      const { meldungen } = await alsKontakt(kontakt, (tx) =>
        belegmeldungenTx(tx, { tenantId, mandantId: m }, jetzt),
      );
      return Object.fromEntries(meldungen.map((z) => [z.titel, z.text]));
    };
    const { verzoegert, inKlaerung, nichtLesbar } = BELEGMELDUNG_TEXTE;
    const portal = { clientId: m, kontakt };
    await bindung('speicher.pdf', { ...portal, stand: gescheitert('SPEICHER', 8) });
    await bindung('intern.pdf', { ...portal, stand: gescheitert('INTERN', 8) });
    // Ein kurzer Ausfall bei einer älteren Datei (etwa nach einer Wiederherstellung von fibu).
    await bindung('kurz.pdf', { ...portal, stand: gescheitert('SPEICHER', 7) });
    await bindung('steht-aus.pdf', portal);
    // Die Datei fehlt oder ist verändert: Das klärt sich nie von selbst.
    await bindung('fehlt.pdf', { ...portal, stand: gescheitert('DATEI_FEHLT') });
    await bindung('anders.pdf', { ...portal, stand: gescheitert('DATEI_ABWEICHUNG') });
    const sofort = { 'fehlt.pdf': nichtLesbar, 'anders.pdf': nichtLesbar };
    expect(await texte(23)).toEqual({
      ...sofort,
      'speicher.pdf': verzoegert,
      'intern.pdf': verzoegert,
      'kurz.pdf': verzoegert,
      'steht-aus.pdf': verzoegert,
    });
    expect(await texte(25)).toEqual({
      ...sofort,
      'speicher.pdf': nichtLesbar,
      'intern.pdf': inKlaerung,
      'kurz.pdf': verzoegert,
      'steht-aus.pdf': verzoegert,
    });
    expect(nichtLesbar).toContain('Bitte bewahren Sie Ihr Original auf');
    // Die Kanzlei erfährt, woher die Datei kommt.
    const gruende = new Map(
      (await lies([m], SPAETER())).belege.map((b) => [b.dokument.titel, b.grund]),
    );
    for (const titel of ['speicher.pdf', 'fehlt.pdf', 'anders.pdf']) {
      expect(gruende.get(titel), titel).toMatch(
        /aus der Sicherung.*Administrator|Administrator.*aus der Sicherung/,
      );
    }
  });

  it('FP-A7-17: Abweisung und Hinweis zu Kontoauszügen sehen Kanzlei und Mandantin, bis die Kanzlei erledigt', async () => {
    const m = await mandant('Muster I GmbH');
    const kontakt = await kontaktVon(m);
    const portal = { clientId: m, kontakt };
    const angenommen = (ergebnis: Stand): Stand => ({
      fibuAngenommenAm: new Date(),
      uebergabeVersuchtAm: new Date(),
      ...ergebnis,
    });
    const HINWEIS = 'Der Kontoauszug nennt sein Konto nicht mit einer lesbaren IBAN.';
    const DOPPELT = 'Diese Datei liegt schon im Eingang.';
    const dokumentId = await bindung('zwei-konten.csv', {
      ...portal,
      stand: angenommen({
        uebergabeZweck: 'KONTOAUSZUG',
        uebergabeAbgewiesen: 'MEHRERE_KONTEN',
        uebergabeHinweis: 'Text des Dienstes',
      }),
    });
    await bindung('ohne-iban.csv', {
      ...portal,
      stand: angenommen({
        uebergabeZweck: 'KONTOAUSZUG',
        uebergabeHinweis: `${HINWEIS}\n`,
      }),
    });
    await bindung('bon.pdf', {
      ...portal,
      stand: angenommen({ uebergabeZweck: 'TAXONE_EINGANG', uebergabeHinweis: DOPPELT }),
    });
    await bindung('gelesen.csv', {
      ...portal,
      stand: angenommen({ uebergabeZweck: 'KONTOAUSZUG' }),
    });

    const kanzlei = () => imTenant((tx) => auszugshinweiseTx(tx, { tenantId, mandantIds: [m] }));
    const sicht = (jetzt?: Date) =>
      alsKontakt(kontakt, (tx) => belegmeldungenTx(tx, { tenantId, mandantId: m }, jetzt));
    expect(await kanzlei()).toMatchObject({
      gesamt: 2,
      hinweise: [
        {
          dokument: { id: dokumentId, titel: 'zwei-konten.csv' },
          mandant: { id: m, name: 'Muster I GmbH' },
          abgewiesen: true,
          text: AUSZUG_ABWEISUNG_TEXTE.MEHRERE_KONTEN,
        },
        { abgewiesen: false, text: HINWEIS },
      ],
    });
    expect((await lies([m])).gesamt).toBe(0);
    expect((await sicht()).meldungen.map((z) => [z.titel, z.text])).toEqual([
      ['bon.pdf', DOPPELT],
      ['ohne-iban.csv', HINWEIS],
      ['zwei-konten.csv', `Nicht übernommen: ${AUSZUG_ABWEISUNG_TEXTE.MEHRERE_KONTEN}`],
    ]);
    const spaeter = new Date(Date.now() + (BELEGERGEBNIS_TAGE + 1) * 24 * 60 * 60_000);
    expect((await sicht(spaeter)).gesamt).toBe(0);

    const wer = { tenantId, actorId: staffId, actorType: 'STAFF' } as const;
    const bindungId = (await kanzlei()).hinweise[0]!.id;
    const bezug = { tenantId, mandantId: m, bindungId, personId: staffId };
    await anwendungAbgewiesen(
      imTenant((tx) => auszugshinweisErledigenTx(tx, wer, { ...bezug, mandantId: mandantB })),
      { klasse: ActionError, meldung: 'anderen Stand' },
    );
    await imTenant((tx) => auszugshinweisErledigenTx(tx, wer, bezug));
    expect((await kanzlei()).gesamt).toBe(1);
    expect((await sicht()).meldungen.map((z) => z.titel)).toEqual(['bon.pdf', 'ohne-iban.csv']);
    expect(
      await owner.auditLog.count({
        where: { tenantId, action: 'fibu.auszug.erledigen', resourceId: bindungId },
      }),
    ).toBe(1);
  });

  it('„Eingereicht“ nennt den Tag des Hochladens, auch nach einer Wiederholung mit neuer Bindung', async () => {
    const m = await mandant('Muster M GmbH');
    const kontakt = await kontaktVon(m);
    const portal = { clientId: m, kontakt };
    const abgelehnt: Stand = { ...gescheitert('BANKKONTO_FEHLT'), ...FREI() };
    const hinweis: Stand = {
      fibuAngenommenAm: new Date(),
      uebergabeZweck: 'KONTOAUSZUG',
      uebergabeHinweis: 'Konto ohne lesbare IBAN',
    };
    const am = async (documentId: string, tag: string) => {
      const createdAt = new Date(`${tag}T09:00:00Z`);
      await owner.document.update({ where: { id: documentId }, data: { createdAt } });
      return createdAt;
    };
    /** Wiederholung des Workers: Die Ablehnung ist abgelöst, eine jüngere Bindung trägt den Stand. */
    const wiederholt = async (documentId: string, stand: Stand) => {
      const alt = await owner.fibuDocumentReference.findFirstOrThrow({ where: { documentId } });
      await imTenant(async (tx) => {
        await tx.fibuDocumentReference.update({
          where: { id: alt.id },
          data: { erledigtAm: new Date(), erledigtVon: staffId },
        });
        const { id } = await tx.fibuDocumentReference.create({
          data: {
            tenantId,
            clientId: m,
            documentId,
            documentVersionId: alt.documentVersionId,
            sha256: SHA,
            fibuSubject: 'BELEG',
            fibuBelegZweck: alt.fibuBelegZweck,
            vonArt: alt.vonArt,
            vonId: alt.vonId,
            createdBy: staffId,
          },
        });
        await tx.fibuDocumentReference.update({ where: { id }, data: stand });
      });
    };
    const frueh = await bindung('frueh.csv', { ...portal, stand: abgelehnt });
    const spaet = await bindung('spaet.csv', { ...portal, stand: abgelehnt });
    const hinweisFrueh = await bindung('hinweis-frueh.csv', { ...portal, stand: abgelehnt });
    const hinweisSpaet = await bindung('hinweis-spaet.csv', { ...portal, stand: hinweis });
    const [ersterTag, zweiterTag] = [await am(frueh, '2026-12-01'), await am(spaet, '2026-12-02')];
    const [dritterTag, vierterTag] = [
      await am(hinweisFrueh, '2026-12-03'),
      await am(hinweisSpaet, '2026-12-04'),
    ];
    await wiederholt(frueh, abgelehnt);
    await wiederholt(hinweisFrueh, hinweis);

    expect((await lies([m])).belege.map((b) => [b.dokument.id, b.eingereichtAm])).toEqual([
      [frueh, ersterTag],
      [spaet, zweiterTag],
    ]);
    const { hinweise } = await imTenant((tx) =>
      auszugshinweiseTx(tx, { tenantId, mandantIds: [m] }),
    );
    expect(hinweise.map((h) => [h.dokument.id, h.eingereichtAm])).toEqual([
      [hinweisFrueh, dritterTag],
      [hinweisSpaet, vierterTag],
    ]);
    // Das Portal ordnet nach demselben Tag, neueste zuerst.
    const { meldungen } = await alsKontakt(kontakt, (tx) =>
      belegmeldungenTx(tx, { tenantId, mandantId: m }),
    );
    expect(meldungen.map((z) => z.hochgeladenAm)).toEqual([
      vierterTag,
      dritterTag,
      zweiterTag,
      ersterTag,
    ]);
  });

  it('nur Mandanten der Liste und nur der eigene Tenant', async () => {
    expect((await lies([mandantB], SPAETER())).belege.map((b) => b.mandant.id)).toEqual([mandantB]);
    expect(await lies([], SPAETER())).toEqual({ belege: [], gesamt: 0 });
    expect(await lies([mandantA, mandantB], SPAETER(), randomUUID())).toEqual({
      belege: [],
      gesamt: 0,
    });
  });

  it('nicht zugelassener Mandant: nennt die Zulassung als Grund', async () => {
    const ruhend = await mandant('Muster C GmbH');
    await bindung('Beleg C', { clientId: ruhend, stand: gescheitert('DIENST') });
    await bindung('Beleg C, abgelehnt', {
      clientId: ruhend,
      stand: { ...gescheitert('UNGUELTIG'), ...FREI() },
    });
    await owner.client.update({ where: { id: ruhend }, data: { allowActive: false } });
    expect(
      (await lies([ruhend], SPAETER())).belege.map((b) => [b.grund, b.abgelehnt, b.erneut]),
    ).toEqual([
      [UEBERGABE_TEXTE.MANDANT_INAKTIV, false, null],
      [UEBERGABE_TEXTE.UNGUELTIG, true, null],
    ]);
  });

  it('nennt höchstens die ältesten Belege, zählt aber alle', async () => {
    const viele = await mandant('Muster D GmbH');
    const erster = await bindung('Beleg 0', { clientId: viele });
    for (let i = 1; i <= NICHT_UEBERGEBEN_ANZEIGE; i += 1) {
      await bindung(`Beleg ${i}`, { clientId: viele });
    }
    const daten = await lies([viele], SPAETER());
    expect(daten.gesamt).toBe(NICHT_UEBERGEBEN_ANZEIGE + 1);
    expect(daten.belege).toHaveLength(NICHT_UEBERGEBEN_ANZEIGE);
    expect(daten.belege[0]!.dokument.id).toBe(erster);
  }, 60_000);

  it('ein unbekannter Code erscheint nie auf der Seite', () => {
    expect(uebergabeText('GANZ_NEUER_GRUND', true)).not.toContain('GANZ_NEUER_GRUND');
    expect(uebergabeText('constructor', true)).toBe(uebergabeText('GANZ_NEUER_GRUND', true));
  });
});
