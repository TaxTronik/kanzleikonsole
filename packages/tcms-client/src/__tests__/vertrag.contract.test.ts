// =============================================================================
// Vertragstest gegen eine laufende TCMS-API (TCMS Stufe 2).
//
// Läuft nur mit TCMS_CONTRACT_TESTS=1 über vitest.contract.config.ts (nicht im
// Unit-Lauf). Er prüft den Client gegen den echten Dienst: Health, signierte
// Lese- und Schreibaufrufe, Bindung von Pfad, Query und Body sowie die
// Abweisungen (falscher Schlüssel/Token, fremder Mandant, Portal-Akteur auf
// Kanzlei-Endpunkt, manipulierter Body, Replay). Das Größenlimit prüft ein
// lokaler Testserver.
//
// Kanzlei und Portal haben beim Dienst je eigenes Token und eigenen Schlüssel.
// Die Suite ruft als Kontakt des Mandanten nur mit dem Zugang des Portals auf
// und prüft, dass keiner der beiden Schlüssel fremde Akteursarten bestätigt.
//
// Mit Docker, wie der CI-Job tcms-vertrag:
//   bash scripts/tcms/vertragstest.sh <tcms-checkout>
// Ohne Docker (eigene TCMS-Kopie, nur lesen; Pfade wie in der Entwicklungsumgebung):
//   git -C /home/claude/tcms worktree add --detach /home/claude/wt/tcms-kkct main
//   cd /home/claude/wt/tcms-kkct && pnpm install --frozen-lockfile && pnpm db:generate
//   bash /home/claude/work/tcms-mkdb.sh tcms_kkct /home/claude/wt/tcms-kkct
//   # je Aufrufer ein Paar: Eintrag der Schlüsselliste, kid, PKCS#8 – nie loggen
//   node scripts/akteur-schluessel.mjs --aufrufer kanzlei --arten KANZLEI+SYSTEM > <sicherer Ort>
//   node scripts/akteur-schluessel.mjs --aufrufer portal --arten MANDANT > <sicherer Ort>
//   TCMS_SERVICE_TOKENS=kanzlei:<token>,portal:<token> \
//     TCMS_ACTOR_PUBLIC_KEYS=<Eintrag kanzlei>,<Eintrag portal> \
//     DATABASE_URL=postgresql://tcms_app:…@127.0.0.1:55432/tcms_kkct \
//     HOST=127.0.0.1 PORT=<frei> pnpm api
// Dann in packages/tcms-client:
//   TCMS_CONTRACT_TESTS=1 TCMS_URL=http://127.0.0.1:<port> TCMS_SERVICE_TOKEN=<token> \
//     TCMS_ACTOR_PRIVATE_KEY=<pkcs8> TCMS_ACTOR_KEY_ID=<kid> \
//     TCMS_VERTRAG_PORTAL_TOKEN=<token> TCMS_VERTRAG_PORTAL_SCHLUESSEL=<pkcs8> \
//     TCMS_VERTRAG_PORTAL_KID=<kid> pnpm test:contract
// Ausführlich: docs/development/tcms-anbindung.md, Abschnitt 6.
// =============================================================================

import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { getTcmsConfig, type TcmsConfig } from '@taxtronik/config/env-schema';
import {
  AKTEUR_HEADER,
  ENDPUNKTE,
  ENDPUNKT_LISTE,
  KontextAntwortSchema,
  KontextQuerySchema,
  MandantenListeSchema,
  PortalUebersichtAntwortSchema,
  PortfolioAntwortSchema,
  bodySha256,
  signiereAkteur,
} from '@taxtronik/tcms-contract';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { NUR_SYSTEMAKTEUR, type FetchImpl } from '@taxtronik/http-utils/dienst-client';
import vertragsstand from '@taxtronik/tcms-contract/vertragsstand';
import { PERSONEN_AKTEURE, type TcmsAkteurAngaben } from '../client';
import {
  TcmsFehler,
  TcmsNichtAuthentifiziert,
  TcmsNichtGefunden,
  TcmsNichtZugelassen,
  TcmsProtokollFehler,
  TcmsUngueltig,
} from '../fehler';
import { ergaenzeTestnachweise, neuerNachtrag } from './durchfuehrung-fixture';
import { ProbeClient, starteServer, type TestServer } from './testserver';

const enabled = process.env.TCMS_CONTRACT_TESTS === '1';

// Feste Demo-IDs aus /home/claude/tcms/packages/db/seeds/demo.ts.
const DEMO_TENANT = '7a1e0000-0000-4000-8000-00000000d3e0';
const ANNA = 'b1000000-0000-4000-8000-000000000001';
const JANA = 'b1000000-0000-4000-8000-000000000011';
const mid = (datev: string) => `a1000000-0000-4000-8000-${datev.padStart(12, '0')}`;
const TALWIND = mid('4711');
const ALLE = [mid('4711'), mid('4720'), mid('4733'), mid('4698'), mid('4752')];

const KANZLEI: TcmsAkteurAngaben = {
  tnt: DEMO_TENANT,
  sub: ANNA,
  knd: 'KANZLEI',
  nam: 'StB Dr. Anna Muster',
  rol: { adm: true, bt: true },
};
const mitMandant = (id: string): TcmsAkteurAngaben => ({
  ...KANZLEI,
  cli: { id, bt: true, hb: false },
});
const PORTAL: TcmsAkteurAngaben = {
  tnt: DEMO_TENANT,
  sub: JANA,
  knd: 'MANDANT',
  nam: 'Jana Beispiel',
  cli: { id: TALWIND, bt: false, hb: false },
};
const SYSTEM: TcmsAkteurAngaben = {
  tnt: DEMO_TENANT,
  sub: randomUUID(),
  knd: 'SYSTEM',
  nam: 'Kanzleikonsole (Systemakteur)',
};

async function fehlerVon(p: Promise<unknown>): Promise<TcmsFehler> {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(TcmsFehler);
    return error as TcmsFehler;
  }
  throw new Error('kein Fehler');
}

(enabled ? describe : describe.skip)('TCMS-Vertragstest gegen den laufenden Dienst', () => {
  const config = (
    enabled ? getTcmsConfig({ ...process.env, TCMS_DEPLOYMENT: 'external' }) : null
  ) as TcmsConfig;
  /** Zugang des Portals: dieselben Werte wie oben, für den Aufrufer `portal`. */
  const portalConfig = (
    enabled
      ? getTcmsConfig({
          ...process.env,
          TCMS_DEPLOYMENT: 'external',
          TCMS_SERVICE_TOKEN: process.env['TCMS_VERTRAG_PORTAL_TOKEN'],
          TCMS_ACTOR_PRIVATE_KEY: process.env['TCMS_VERTRAG_PORTAL_SCHLUESSEL'],
          TCMS_ACTOR_KEY_ID: process.env['TCMS_VERTRAG_PORTAL_KID'],
        })
      : null
  ) as TcmsConfig;
  const keinRetry = { retries: 0, baseDelayMs: 0 };
  const akteurArten = PERSONEN_AKTEURE;
  const clientMit = (zugang: TcmsConfig, arten = akteurArten) =>
    new ProbeClient({ config: zugang, akteurArten: arten, wiederholung: keinRetry });
  const client = enabled ? clientMit(config) : (null as never);
  const portal = enabled ? clientMit(portalConfig) : (null as never);
  const kontext = (akteur: TcmsAkteurAngaben, mandantId = TALWIND, c: ProbeClient = client) =>
    c.aufruf({
      methode: 'GET',
      pfad: '/v1/mandanten/:mandantId/kontext',
      params: { mandantId },
      query: { stand: '2026-10-16' },
      querySchema: KontextQuerySchema,
      antwortSchema: KontextAntwortSchema,
      akteur,
    });

  /** Client mit eigenem fetch, der die gesendete Anfrage festhält oder verändert. */
  function mitFetch(fetchImpl: FetchImpl, zusatz: Partial<TcmsConfig> = {}): ProbeClient {
    return new ProbeClient({
      akteurArten,
      config: { ...config, serviceToken: config.serviceToken, ...zusatz },
      fetchImpl,
      wiederholung: keinRetry,
    });
  }

  it('Health mit Dienst-Token', async () => {
    const { daten, requestId, vertrag } = await client.health();
    expect(daten).toMatchObject({ datenbank: 'ok', vertragsstand: vertragsstand.stand });
    expect(vertrag).toBe('GLEICH');
    expect(daten.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('signierter GET /v1/mandanten/:id/kontext für Demo-Mandant und Demo-Kanzleiperson', async () => {
    const { daten, status } = await kontext(mitMandant(TALWIND));
    expect(status).toBe(200);
    expect(daten.heute).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('POST mit Body: Mandantenliste über req.b gebunden (Portfolio)', async () => {
    const body = { mandantIds: ALLE, bt: [TALWIND], hb: [] };
    const { daten } = await client.aufruf({
      methode: 'POST',
      pfad: '/v1/portfolio',
      body,
      bodySchema: MandantenListeSchema,
      antwortSchema: PortfolioAntwortSchema,
      akteur: KANZLEI,
    });
    expect(daten.zeilen.length).toBeGreaterThan(0);
    expect(daten.zeilen.every((z) => ALLE.includes(z.mandant.id))).toBe(true);
  });

  it('Query mit Umlauten und Sonderzeichen: Bestätigung angenommen (400 statt 401)', async () => {
    // Der Dienst prüft die Bestätigung vor der Query: 400 UNGUELTIG beweist,
    // dass gesendetes und signiertes Target byte-gleich waren.
    const f = await fehlerVon(
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/audit',
        query: { aktion: "Mustermühle & Söhne O'Beispiel (100 %) *ä+ü=ß/?#€ 😀" },
        antwortSchema: z.unknown(),
        akteur: KANZLEI,
      }),
    );
    expect(f).toBeInstanceOf(TcmsUngueltig);
    expect(f).toMatchObject({ status: 400, lokal: false });
  });

  it('Portal-Akteur auf Portal-Endpunkt des eigenen Mandanten', async () => {
    const { daten } = await portal.aufruf({
      methode: 'GET',
      pfad: '/v1/mandanten/:mandantId/portal/uebersicht',
      params: { mandantId: TALWIND },
      antwortSchema: PortalUebersichtAntwortSchema,
      akteur: PORTAL,
    });
    expect(daten.mandant.id).toBe(TALWIND);
  });

  it('Register: jeder GET-Endpunkt mit nur dem Mandanten als Parameter antwortet vertragsgemäß', async () => {
    // Antworten werden gegen das antwortSchema des Registers geprüft; ein
    // Abweichen wäre TcmsProtokollFehler. Fachliche Abweisungen (404/403/409)
    // sind zulässig, sie laufen über das FehlerSchema.
    const kandidaten = ENDPUNKT_LISTE.filter(
      (e) =>
        e.methode === 'GET' &&
        e.akteur &&
        e.mandantenbezogen &&
        e.paramsSchema.safeParse({ mandantId: TALWIND }).success &&
        (e.querySchema === null || e.querySchema.safeParse({}).success),
    );
    let erfolgreich = 0;
    for (const e of kandidaten) {
      const imPortal = e.portal && e.pfad.includes('/portal/');
      try {
        await (imPortal ? portal : client).rufe(e, {
          params: { mandantId: TALWIND },
          akteur: imPortal ? PORTAL : mitMandant(TALWIND),
        });
        erfolgreich += 1;
      } catch (error) {
        expect(error, e.name).not.toBeInstanceOf(TcmsProtokollFehler);
        expect(error, e.name).not.toBeInstanceOf(TcmsNichtZugelassen);
        expect(error, e.name).toBeInstanceOf(TcmsFehler);
      }
    }
    expect(kandidaten.length).toBeGreaterThan(10);
    expect(erfolgreich).toBeGreaterThan(10);
  });

  it.each([undefined, '2026-10-01'])(
    'Register: Details aller Objektarten antworten vertragsgemäß (Stand %s)',
    async (stand) => {
      const ziel = { akteur: mitMandant(TALWIND), query: stand ? { stand } : {} };
      const params = { mandantId: TALWIND };
      const { daten: ctx } = await client.rufe(ENDPUNKTE.kontextLesen, {
        ...ziel,
        params,
      });
      const { daten: eingang } = await client.rufe(ENDPUNKTE.ereignisseLesen, {
        ...ziel,
        params,
      });
      // Je Status eine Durchführung: Die Antworten unterscheiden sich nach ihm.
      const durchfuehrungen = [
        ...new Map(
          ctx.durchfuehrungen.filter((d) => !d.entfernt).map((d) => [d.anzeige, d]),
        ).values(),
      ];
      const aufrufe = [
        ...durchfuehrungen.map(({ id }) =>
          client.rufe(ENDPUNKTE.durchfuehrungLesen, {
            ...ziel,
            params: { ...params, durchfuehrungId: id },
          }),
        ),
        ...ctx.feststellungen.map(({ id }) =>
          client.rufe(ENDPUNKTE.feststellungLesen, {
            ...ziel,
            params: { ...params, feststellungId: id },
          }),
        ),
        ...eingang.ereignisse.map(({ id }) =>
          client.rufe(ENDPUNKTE.ereignisLesen, {
            ...ziel,
            params: { ...params, ereignisId: id },
          }),
        ),
        ...ctx.risiken.map(({ id }) =>
          client.rufe(ENDPUNKTE.risikoLesen, {
            ...ziel,
            params: { ...params, risikoId: id },
          }),
        ),
        ...ctx.kontrollen.map(({ id }) =>
          client.rufe(ENDPUNKTE.kontrolleLesen, {
            ...ziel,
            params: { ...params, kontrolleId: id },
          }),
        ),
      ];
      for (const liste of [durchfuehrungen, ctx.feststellungen, eingang.ereignisse, ctx.risiken]) {
        expect(liste.length).toBeGreaterThan(0);
      }
      expect((await Promise.all(aufrufe)).every((a) => a.status === 200)).toBe(true);
    },
    60_000,
  );

  it('negativ: falscher Schlüssel, unbekannte kid, falsches Token → 401', async () => {
    const fremd = generateKeyPairSync('ed25519').privateKey;
    for (const zusatz of [
      { actorPrivateKey: fremd },
      { actorKeyId: 'kk-unbekannt' },
      { serviceToken: randomBytes(32).toString('base64url') },
    ]) {
      const c = new ProbeClient({
        akteurArten,
        config: { ...config, serviceToken: config.serviceToken, ...zusatz },
        wiederholung: keinRetry,
      });
      expect(await fehlerVon(kontext(mitMandant(TALWIND), TALWIND, c))).toBeInstanceOf(
        TcmsNichtAuthentifiziert,
      );
    }
  });

  it('negativ: fremder Mandant → 404', async () => {
    const fremd = randomUUID();
    expect(await fehlerVon(kontext(mitMandant(fremd), fremd))).toBeInstanceOf(TcmsNichtGefunden);
  });

  it('negativ: cli ≠ Mandant im Pfad (am Client vorbei signiert) → 404', async () => {
    const pfad = `/v1/mandanten/${TALWIND}/kontext`;
    const jetzt = Math.floor(Date.now() / 1000);
    const token = signiereAkteur(
      {
        ...mitMandant(mid('4720')),
        iss: 'kanzleikonsole',
        aud: 'tcms',
        iat: jetzt,
        exp: jetzt + 30,
        jti: randomBytes(24).toString('base64url'),
        req: { m: 'GET', p: pfad, b: bodySha256(new Uint8Array(0)) },
      },
      { kid: config.actorKeyId, privateKey: config.actorPrivateKey },
    );
    const res = await fetch(new URL(pfad, config.url), {
      headers: { authorization: `Bearer ${config.serviceToken}`, [AKTEUR_HEADER]: token },
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, fehler: { code: 'NICHT_GEFUNDEN' } });
  });

  it('negativ: Portal-Akteur auf Kanzlei-Endpunkt → 404', async () => {
    expect(await fehlerVon(kontext(PORTAL, TALWIND, portal))).toBeInstanceOf(TcmsNichtGefunden);
  });

  describe('Zugang je Aufrufer (TCMS-DIENST-001)', () => {
    const offeneNachrichten = (zugang: TcmsConfig) =>
      clientMit(zugang, NUR_SYSTEMAKTEUR).rufe(ENDPUNKTE.nachrichtenOffenLesen, {
        params: {},
        query: {},
        akteur: SYSTEM,
      });
    const abgewiesen = async (aufruf: Promise<unknown>) => {
      const f = await fehlerVon(aufruf);
      expect(f).toBeInstanceOf(TcmsNichtZugelassen);
      expect(f).toMatchObject({ status: 403, code: 'ZUGANG_NICHT_ZUGELASSEN' });
      expect(f.requestId).toMatch(/^[0-9a-f-]{36}$/);
    };

    it('der Schlüssel der Kanzlei bestätigt den Systemakteur', async () => {
      expect((await offeneNachrichten(config)).status).toBe(200);
    });

    it('der Schlüssel des Portals bestätigt weder Kanzleipersonen noch den Systemakteur', async () => {
      await abgewiesen(kontext(mitMandant(TALWIND), TALWIND, portal));
      await abgewiesen(offeneNachrichten(portalConfig));
    });

    it('der Schlüssel der Kanzlei bestätigt keine Kontakte des Mandanten', async () => {
      await abgewiesen(kontext(PORTAL, TALWIND, client));
    });

    it('Token und Schlüssel verschiedener Aufrufer taugen nicht miteinander', async () => {
      const mitToken = (zugang: TcmsConfig, serviceToken: string) =>
        clientMit({ ...zugang, serviceToken });
      await abgewiesen(
        kontext(mitMandant(TALWIND), TALWIND, mitToken(config, portalConfig.serviceToken)),
      );
      await abgewiesen(kontext(PORTAL, TALWIND, mitToken(portalConfig, config.serviceToken)));
    });

    it('das Token des Portals öffnet keinen Endpunkt ohne Akteur', async () => {
      await abgewiesen(portal.health());
    });
  });

  it('negativ: Body nach der Signatur verändert → 401', async () => {
    const manipuliert = mitFetch((url, init) => {
      const original = Buffer.from(init.body as Uint8Array).toString('utf8');
      const anders = original.replace(TALWIND, mid('4720'));
      expect(anders).not.toBe(original);
      return fetch(url, { ...init, body: anders });
    });
    const f = await fehlerVon(
      manipuliert.aufruf({
        methode: 'POST',
        pfad: '/v1/portfolio',
        body: { mandantIds: [TALWIND], bt: [], hb: [] },
        antwortSchema: PortfolioAntwortSchema,
        akteur: KANZLEI,
      }),
    );
    expect(f).toBeInstanceOf(TcmsNichtAuthentifiziert);
  });

  it('negativ: Replay derselben Bestätigung → 401', async () => {
    let gesendet: { url: string; init: RequestInit } | null = null;
    const merkt = mitFetch((url, init) => {
      gesendet = { url, init };
      return fetch(url, init);
    });
    await kontext(mitMandant(TALWIND), TALWIND, merkt);
    const { url, init } = gesendet!;
    const zweiter = await fetch(url, { method: init.method, headers: init.headers });
    expect(zweiter.status).toBe(401);
    expect(zweiter.headers.get('connection')).toBe('close');
    expect(await zweiter.json()).toEqual({ ok: false, fehler: { code: 'NICHT_AUTHENTIFIZIERT' } });
  });

  it('Größenlimit auch gegen echte Antworten (je Aufruf)', async () => {
    const f = await fehlerVon(
      client.aufruf({
        methode: 'GET',
        pfad: '/v1/mandanten/:mandantId/kontext',
        params: { mandantId: TALWIND },
        antwortSchema: KontextAntwortSchema,
        akteur: mitMandant(TALWIND),
        maxAntwortBytes: 512,
      }),
    );
    expect(f).toBeInstanceOf(TcmsProtokollFehler);
    expect(f).toMatchObject({ grund: 'ANTWORT_ZU_GROSS' });
  });

  const leon: TcmsAkteurAngaben = {
    ...KANZLEI,
    sub: 'b1000000-0000-4000-8000-000000000002',
    nam: 'Leon Mustermann',
    rol: { adm: false, bt: false },
    cli: { id: TALWIND, bt: false, hb: true },
  };

  it('Arbeitskorb: nennt den Antrag auf Verwerfen eines Ereignisses der zweiten Person', async () => {
    const { daten: neu } = await client.rufe(ENDPUNKTE.ereignisErfassen, {
      params: { mandantId: TALWIND },
      akteur: leon,
      body: {
        typ: 'T-01',
        quelle: 'MANUELL',
        titel: 'Ereignis zur Prüfung des Arbeitskorbs',
        beschreibung: 'Synthetische Prüfung der Vier-Augen-Liste.',
        datum: '2026-10-16',
      },
    });
    const ziel = { params: { mandantId: TALWIND, ereignisId: neu.id }, akteur: leon };
    await client.rufe(ENDPUNKTE.ereignisVerwerfenBeantragen, {
      ...ziel,
      body: { begruendung: 'Synthetischer Antrag zur Prüfung des Arbeitskorbs.' },
    });
    const { daten: korb } = await client.rufe(ENDPUNKTE.arbeitskorbLesen, {
      params: {},
      akteur: KANZLEI,
      body: { mandantIds: ALLE, bt: [TALWIND], hb: [] },
    });
    expect(korb.vierAugen).toContainEqual(
      expect.objectContaining({
        art: 'EREIGNIS_VERWERFEN',
        objektId: neu.id,
        beantragtVon: [leon.sub],
      }),
    );
    await client.rufe(ENDPUNKTE.ereignisVerwerfenAblehnen, ziel);
  });

  it('Würdigungsangaben: nur mit dem Merkmal des gelesenen Stands', async () => {
    const akteur = mitMandant(TALWIND);
    const { daten: neu } = await client.rufe(ENDPUNKTE.feststellungErfassen, {
      params: { mandantId: TALWIND },
      akteur,
      body: {
        titel: 'Feststellung zur Prüfung der Würdigungsangaben',
        sachverhalt: 'Synthetische Prüfung des gesehenen Stands.',
        quelle: 'STICHPROBE',
        quelleText: 'Vertragstest',
        klasse: 'HINWEIS',
        schwere: 'GERING',
        auswirkung: 'NEIN',
      },
    });
    const ziel = { params: { mandantId: TALWIND, feststellungId: neu.id }, akteur };
    const lesen = async () => {
      const { daten } = await client.rufe(ENDPUNKTE.feststellungLesen, ziel);
      if (daten.maskiert) throw new Error('eigene Feststellung maskiert');
      return daten;
    };
    const wuerdigen = (bisher: string) =>
      client.rufe(ENDPUNKTE.wuerdigungAktualisieren, {
        ...ziel,
        body: { schwere: 'MITTEL', auswirkung: 'NEIN', ursache: 'Stammdaten', bisher },
      });
    const gelesen = await lesen();
    expect(gelesen.wuerdigungMerkmal).toMatch(/^[a-f0-9]{64}$/);
    expect(await wuerdigen(gelesen.wuerdigungMerkmal!)).toMatchObject({ status: 200 });
    await expect(wuerdigen(gelesen.wuerdigungMerkmal!)).rejects.toMatchObject({
      status: 409,
      code: 'KONFLIKT',
    });
    const danach = await lesen();
    expect(danach).toMatchObject({ schwere: 'MITTEL', ursache: 'Stammdaten' });
    expect(danach.wuerdigungMerkmal).not.toBe(gelesen.wuerdigungMerkmal);
  });

  describe('Gesehener Stand einer Durchführung (TCMS-DIENST-001)', () => {
    const anna = mitMandant(TALWIND);
    const murat: TcmsAkteurAngaben = {
      ...PORTAL,
      sub: 'b1000000-0000-4000-8000-000000000012',
      nam: 'Murat Beispiel',
    };

    it.each([
      [
        'Kanzlei',
        client,
        'K-EC-13',
        leon,
        ENDPUNKTE.durchfuehrungLesen,
        ENDPUNKTE.durchfuehrungSpeichern,
        ENDPUNKTE.nachweisAnhaengen,
        ENDPUNKTE.durchfuehrungEinreichen,
      ],
      [
        'Portal',
        portal,
        'K-EC-02',
        murat,
        ENDPUNKTE.portalAufgabeLesen,
        ENDPUNKTE.portalAufgabeSpeichern,
        ENDPUNKTE.portalAnlageAnhaengen,
        ENDPUNKTE.portalAufgabeEinreichen,
      ],
    ] as const)(
      '%s reicht nur den vollständig gesehenen Stand ein',
      async (_kanal, zugang, code, akteur, lesen, speichern, anhaengen, einreichen) => {
        const params = await neuerNachtrag(client, code, TALWIND, leon);
        const ziel = { params, akteur };
        const { daten: aufgabe } = await zugang.rufe(lesen, ziel);
        expect(aufgabe.rechte.bearbeiten.erlaubt).toBe(true);
        await ergaenzeTestnachweise(zugang, ziel, aufgabe.pruefung.mindestNachweise, anhaengen);
        // Die erste Anlage beginnt eine geplante Aufgabe und initialisiert die Schritte.
        const { daten: vorSpeichern } = await zugang.rufe(lesen, ziel);
        const eingabe = {
          schritte: vorSpeichern.schritte.map(() => ({ erledigt: true, kommentar: '' })),
          werte: vorSpeichern.kontrolle.kennzahlen
            .filter((k) => !k.differenzAus)
            .map((k) => ({ key: k.key, wert: k.sollEur ?? 0, erklaert: false, bemerkung: '' })),
          ergebnis: 'OHNE_BEFUND' as const,
        };
        const { daten: erster } = await zugang.rufe(speichern, {
          ...ziel,
          body: { ...eingabe, bisher: vorSpeichern.inhalt, ergebnisKommentar: 'Erster Stand.' },
        });
        expect(erster.pruefung.maengel).toEqual([]);
        const { daten: neuer } = await zugang.rufe(speichern, {
          ...ziel,
          body: { ...eingabe, bisher: erster.inhalt, ergebnisKommentar: 'Ergänzter Stand.' },
        });
        expect(neuer.pruefung.maengel).toEqual([]);
        expect(neuer.inhalt).not.toBe(erster.inhalt);

        await expect(
          zugang.rufe(einreichen, { ...ziel, body: { bisher: erster.inhalt } }),
        ).rejects.toMatchObject({ status: 409, code: 'KONFLIKT' });
        const { daten: aktuell } = await zugang.rufe(lesen, ziel);
        expect(aktuell).toMatchObject({
          status: 'IN_DURCHFUEHRUNG',
          inhalt: neuer.inhalt,
          ergebnisKommentar: 'Ergänzter Stand.',
        });
        const erfolg = await zugang.rufe(einreichen, {
          ...ziel,
          body: { bisher: aktuell.inhalt },
        });
        expect(erfolg).toMatchObject({ status: 200, daten: { status: 'ZUR_GEGENZEICHNUNG' } });
        // Die zweite Person zeichnet die Fassung ab, die sie gelesen hat (Angaben und Nachweise).
        const { daten: gesehen } = await client.rufe(ENDPUNKTE.durchfuehrungLesen, {
          params,
          akteur: anna,
        });
        const abgeschlossen = await client.rufe(ENDPUNKTE.durchfuehrungGegenzeichnen, {
          params,
          akteur: anna,
          body: { bisher: gesehen.fassung },
        });
        expect(abgeschlossen.daten.status).toBe('OHNE_BEFUND');
      },
    );

    it('gibt nur den gesehenen Entfallen-Antrag durch eine zweite Person frei', async () => {
      const params = await neuerNachtrag(client, 'K-EC-06', TALWIND, leon);
      const beantragen = (begruendung: string) =>
        client.rufe(ENDPUNKTE.entfallenBeantragen, {
          params,
          akteur: leon,
          body: { begruendung },
        });
      const lesen = () => client.rufe(ENDPUNKTE.durchfuehrungLesen, { params, akteur: anna });
      const freigeben = (antrag: string) =>
        client.rufe(ENDPUNKTE.entfallenFreigeben, {
          params,
          akteur: anna,
          body: { antrag },
        });

      await beantragen('Die geplante Kontrolle wurde im Berichtszeitraum bereits durchgeführt.');
      const { daten: erster } = await lesen();
      expect(erster.rechte.entfallenFreigeben.erlaubt).toBe(true);
      expect(erster.entfallenAntrag).toMatch(/^[a-f0-9]{64}$/);
      await client.rufe(ENDPUNKTE.entfallenAblehnen, { params, akteur: leon, body: {} });
      await beantragen(
        'Die ergänzende Kontrolle fällt aufgrund der vollständig belegten Betriebspause aus.',
      );
      const { daten: neuer } = await lesen();
      expect(neuer.entfallenAntrag).toMatch(/^[a-f0-9]{64}$/);
      expect(neuer.entfallenAntrag).not.toBe(erster.entfallenAntrag);

      await expect(freigeben(erster.entfallenAntrag!)).rejects.toMatchObject({
        status: 409,
        code: 'KONFLIKT',
      });
      expect((await lesen()).daten).toMatchObject({
        status: 'GEPLANT',
        entfallenAntrag: neuer.entfallenAntrag,
      });
      expect(await freigeben(neuer.entfallenAntrag!)).toMatchObject({
        status: 200,
        daten: { status: 'ENTFALLEN' },
      });
      expect((await lesen()).daten).toMatchObject({
        status: 'ENTFALLEN',
        entfallenFreigegebenVon: ANNA,
      });
    });
  });

  describe('Antwort über dem Größenlimit (Testserver, nicht TCMS)', () => {
    let srv: TestServer;
    afterAll(async () => srv?.schliessen());

    it('bricht beim Standardlimit von 8 MiB ab', async () => {
      srv = await starteServer((_a, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, daten: { x: 'y'.repeat(9 * 1024 * 1024) } }));
      });
      const c = new ProbeClient({
        akteurArten,
        config: { ...config, url: srv.url, serviceToken: config.serviceToken },
      });
      const f = await fehlerVon(
        c.aufruf({
          methode: 'GET',
          pfad: '/v1/audit',
          antwortSchema: z.unknown(),
          akteur: KANZLEI,
        }),
      );
      expect(f).toMatchObject({ name: 'TcmsProtokollFehler', grund: 'ANTWORT_ZU_GROSS' });
    });
  });
});
