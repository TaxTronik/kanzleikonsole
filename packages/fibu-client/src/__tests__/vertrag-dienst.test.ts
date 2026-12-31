// =============================================================================
// Vertragstest gegen einen echten fibu-Dienst (fibu-Anbindung F5, ADR 0016).
// Fachkatalog: FIBU-DIENST-001, FIBU-AKTEUR-001, FIBU-NACHWEIS-001
//
// Läuft nur mit einem gestarteten Dienst aus dem gepinnten fibu-Commit
// (scripts/fibu/vertragstest.sh baut ihn aus packages/fibu-contract/VENDOR.json,
// startet PostgreSQL, Migrationsläufer und API und setzt die Umgebung):
//
//   FIBU_VERTRAG_URL               http://127.0.0.1:<port>
//   FIBU_VERTRAG_TOKEN_DATEI       Dienst-Token des Laufs
//   FIBU_VERTRAG_SCHLUESSEL_DATEI  privater Ed25519-Schlüssel (PKCS#8 PEM)
//   FIBU_VERTRAG_KID               kid des Schlüssels
//   FIBU_VERTRAG_PORTAL_{TOKEN_DATEI,SCHLUESSEL_DATEI,KID}
//                                  dieselben drei für den Zugang des Portals
//
// Ohne FIBU_VERTRAG_URL wird die Suite übersprungen (Unit-Läufe ohne Dienst).
// Belegt mit dem echten FibuClient und dem vendorten Vertrag: Health mit
// Dienst-Token; Abholtabelle, Stammdaten (PUT, idempotent, Steuerregion auch
// null, ohne USt-Status) und Abweisung als Systemakteur ohne Mandanten-Claim
// (Client nur für den Systemakteur, wie im Worker); Lesen der Abweisungen und
// /v1/ich als Kanzlei mit gebundenem Mandanten und fibu-Recht; Zeitstempel der
// Tagessiegel (E13): offene Siegel eines frischen Tenants leer, Ablieferung für
// ein unbekanntes Siegel 404, für eine Person schon im Client abgewiesen; ohne fibu-Recht
// 403 RECHT_FEHLT; falsches Token 401; fremder Mandant und USt-Status weist
// schon der Client ab (nicht gesendet). Zugang je Aufrufer: Die Mandantin
// erreicht ihre Portalseiten nur mit Token und Schlüssel des Portals; diese
// bestätigen keine Kanzleiperson, keinen Prüfer und keinen Systemakteur, und
// vertauschte Paare weist der Dienst mit 403 ZUGANG_NICHT_ZUGELASSEN ab. Jede Antwort prüft der Client gegen
// das Register (Schema, Umschlag, Request-ID); jede Anfrage trägt eine
// frische, an Methode, Pfad und Body gebundene Bestätigung.
// =============================================================================

import { createPrivateKey, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ENDPUNKTE, type AkteurArt } from '@taxtronik/fibu-contract';
import { describe, expect, it } from 'vitest';
import vertragsstand from '@taxtronik/fibu-contract/vertragsstand';
import { NUR_SYSTEMAKTEUR } from '@taxtronik/http-utils/dienst-client';
import { FibuClient, PERSONEN_AKTEURE, type FibuAkteurAngaben } from '../client';
import {
  FibuFehler,
  FibuNichtBerechtigt,
  FibuNichtGefunden,
  FibuNichtZugelassen,
  FibuUngueltig,
} from '../fehler';

const URL = process.env['FIBU_VERTRAG_URL'] ?? '';
const describeDienst = URL ? describe : describe.skip;

type Aufrufer = 'kanzlei' | 'portal';
const UMGEBUNG: Record<Aufrufer, string> = {
  kanzlei: 'FIBU_VERTRAG',
  portal: 'FIBU_VERTRAG_PORTAL',
};
const tokenVon = (aufrufer: Aufrufer) =>
  readFileSync(process.env[`${UMGEBUNG[aufrufer]}_TOKEN_DATEI`]!, 'utf8').trim();

function client(
  token?: string,
  akteurArten: readonly AkteurArt[] = PERSONEN_AKTEURE,
  schluessel: Aufrufer = 'kanzlei',
): FibuClient {
  return new FibuClient({
    config: {
      url: URL,
      serviceToken: token ?? tokenVon(schluessel),
      actorKeyId: process.env[`${UMGEBUNG[schluessel]}_KID`]!,
      actorPrivateKey: createPrivateKey(
        readFileSync(process.env[`${UMGEBUNG[schluessel]}_SCHLUESSEL_DATEI`]!, 'utf8'),
      ),
    },
    akteurArten,
    wiederholung: { retries: 0, baseDelayMs: 0 },
  });
}

describeDienst('Vertrag gegen den echten fibu-Dienst', () => {
  const tenantId = randomUUID();
  const mandantId = randomUUID();
  const system: FibuAkteurAngaben = {
    tnt: tenantId,
    sub: randomUUID(),
    knd: 'SYSTEM',
    nam: 'Kanzleikonsole (Systemakteur)',
  };
  const kanzlei: FibuAkteurAngaben = {
    tnt: tenantId,
    sub: randomUUID(),
    knd: 'KANZLEI',
    nam: 'Erika Beispiel',
    cli: { id: mandantId },
    rechte: ['buchen'],
    ltg: false,
  };
  const sys = (token?: string) => client(token, NUR_SYSTEMAKTEUR);

  it('Health mit Dienst-Token: Datenbank ok, Version gesetzt', async () => {
    const { daten, vertrag } = await client().health();
    expect(daten).toMatchObject({ datenbank: 'ok', vertragsstand: vertragsstand.stand });
    expect(vertrag).toBe('GLEICH');
    expect(daten.version.length).toBeGreaterThan(0);
  });

  it('Abholtabelle als Systemakteur: gültige Liste im Rahmen des Limits', async () => {
    const { daten } = await sys().rufe(ENDPUNKTE.abholungLesen, {
      params: {},
      query: { limit: '5' },
      akteur: system,
    });
    expect(Array.isArray(daten.eintraege)).toBe(true);
    expect(daten.eintraege.length).toBeLessThanOrEqual(5);
  });

  it('Stammdaten als Systemakteur: angelegt, idempotent, Steuerregion auch null', async () => {
    const body = { name: 'Beispiel GmbH', steuerregion: 'DE-BY' } as const;
    const erst = await sys().rufe(ENDPUNKTE.mandantStammdatenSetzen, {
      params: { mandantId },
      body,
      akteur: system,
    });
    expect(erst.daten).toMatchObject({ mandantId, neu: true });
    const zweit = await sys().rufe(ENDPUNKTE.mandantStammdatenSetzen, {
      params: { mandantId },
      body: { ...body, name: 'Beispiel GmbH & Co. KG' },
      akteur: system,
    });
    expect(zweit.daten).toMatchObject({ mandantId, neu: false });
    // Ohne Region: nur bundeseinheitliche Feiertage (Regel der Konsole, F3b-Nachzug).
    const ohneRegion = await sys().rufe(ENDPUNKTE.mandantStammdatenSetzen, {
      params: { mandantId },
      body: { name: 'Beispiel GmbH & Co. KG', steuerregion: null },
      akteur: system,
    });
    expect(ohneRegion.daten).toMatchObject({ mandantId, neu: false });
  });

  it('Stammdaten mit USt-Status: schon der Client sendet nicht (Vertrag ohne ustStatus)', async () => {
    const fehler = await sys()
      .rufe(ENDPUNKTE.mandantStammdatenSetzen, {
        params: { mandantId },
        body: {
          name: 'Beispiel GmbH',
          steuerregion: 'DE-BY',
          // @ts-expect-error kennt der Vertrag nicht
          ustStatus: 'REGELBESTEUERUNG',
        },
        akteur: system,
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(fehler).toBeInstanceOf(FibuUngueltig);
    expect((fehler as FibuUngueltig).lokal).toBe(true);
  });

  it('Kanzlei mit gebundenem Mandanten: Abweisungen lesen und /v1/ich', async () => {
    const { daten } = await client().rufe(ENDPUNKTE.abholungAbweisungenLesen, {
      params: { mandantId },
      akteur: kanzlei,
    });
    expect(daten.eintraege).toEqual([]);
    const ich = await client().rufe(ENDPUNKTE.ich, { params: {}, akteur: kanzlei });
    expect(ich.daten).toBeTruthy();
  });

  it('Kanzlei ohne fibu-Recht: 403 RECHT_FEHLT vom Dienst', async () => {
    const fehler = await client()
      .rufe(ENDPUNKTE.abholungAbweisungenLesen, {
        params: { mandantId },
        akteur: { ...kanzlei, rechte: [] },
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(fehler).toBeInstanceOf(FibuNichtBerechtigt);
    expect((fehler as FibuNichtBerechtigt).status).toBe(403);
  });

  it('fremder Mandant für die Kanzlei: schon der Client sendet nicht (cli.id ≠ Pfad)', async () => {
    const fehler = await client()
      .rufe(ENDPUNKTE.abholungAbweisungenLesen, {
        params: { mandantId: randomUUID() },
        akteur: kanzlei,
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(fehler).toBeInstanceOf(FibuUngueltig);
    expect((fehler as FibuUngueltig).lokal).toBe(true);
  });

  it('Abweisung einer unbekannten Abholung als Systemakteur: 404', async () => {
    await expect(
      sys().rufe(ENDPUNKTE.abholungAbweisen, {
        params: { abholungId: randomUUID() },
        body: { grund: 'SCHADSOFTWARE' },
        akteur: system,
      }),
    ).rejects.toBeInstanceOf(FibuNichtGefunden);
  });

  it('Zeitstempel der Tagessiegel (E13): offene Siegel als Systemakteur, unbekanntes Siegel 404', async () => {
    const { daten } = await sys().rufe(ENDPUNKTE.siegelOffenLesen, {
      params: {},
      query: { limit: '10' },
      akteur: system,
    });
    // Frischer Tenant ohne abgeschlossene Tage: nichts zu stempeln.
    expect(daten.eintraege).toEqual([]);
    await expect(
      sys().rufe(ENDPUNKTE.zeitstempelAbliefern, {
        params: {},
        body: {
          mandantId,
          siegelNummer: 1,
          anbieter: 'http://timestamp.example.test/tsa',
          antwort: 'AAAA',
        },
        akteur: system,
      }),
    ).rejects.toBeInstanceOf(FibuNichtGefunden);
    // Eine Person darf nicht abliefern: schon der Client sendet nicht.
    await expect(
      client().rufe(ENDPUNKTE.siegelOffenLesen, {
        params: {},
        query: { limit: '1' },
        akteur: kanzlei,
      }),
    ).rejects.toBeInstanceOf(FibuFehler);
  });

  it('falsches Dienst-Token: abgewiesen mit Status 401', async () => {
    const fehler = await sys('x'.repeat(16) + randomUUID().replaceAll('-', ''))
      .rufe(ENDPUNKTE.abholungLesen, { params: {}, query: { limit: '1' }, akteur: system })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(fehler).toBeInstanceOf(FibuFehler);
    expect((fehler as FibuFehler).status).toBe(401);
  });

  describe('Zugang je Aufrufer (FIBU-DIENST-001, FIBU-AKTEUR-001)', () => {
    const mandantin: FibuAkteurAngaben = {
      tnt: tenantId,
      sub: randomUUID(),
      knd: 'MANDANT',
      nam: 'Mona Muster',
      cli: { id: mandantId },
    };
    const freigabeId = randomUUID();
    const pruefer: FibuAkteurAngaben = {
      tnt: tenantId,
      sub: randomUUID(),
      knd: 'PRUEFER',
      nam: 'Max Mustermann',
      pfg: freigabeId,
    };
    const portalUebersicht = (c: FibuClient) =>
      c.rufe(ENDPUNKTE.portalUebersichtLesen, { params: { mandantId }, akteur: mandantin });
    const alsKanzlei = (c: FibuClient) => c.rufe(ENDPUNKTE.ich, { params: {}, akteur: kanzlei });
    const abgewiesen = async (aufruf: Promise<unknown>) => {
      const fehler = await aufruf.then(
        () => null,
        (e: unknown) => e,
      );
      expect(fehler).toBeInstanceOf(FibuNichtZugelassen);
      expect(fehler).toMatchObject({ status: 403, code: 'ZUGANG_NICHT_ZUGELASSEN' });
    };

    it('die Mandantin erreicht mit dem Zugang des Portals ihre freigeschalteten Seiten', async () => {
      const portal = client(undefined, PERSONEN_AKTEURE, 'portal');
      // Vor der Freischaltung entscheidet schon die Fachregel, nicht der Zugang.
      await expect(portalUebersicht(portal)).rejects.toMatchObject({
        name: 'FibuNichtBerechtigt',
        grund: 'PORTAL_GESPERRT',
      });
      const leitung: FibuAkteurAngaben = {
        ...kanzlei,
        rechte: ['buchen', 'verwalten'],
        ltg: true,
      };
      await client().rufe(ENDPUNKTE.buchhaltungEinrichten, {
        params: { mandantId },
        body: {
          firstYear: 2026,
          businessUnit: { name: 'Handel', fiscalYearStartMonth: 1 },
          vatFilingMode: 'QUARTERLY',
          vatDurationExtension: false,
        },
        akteur: leitung,
      });
      await client().rufe(ENDPUNKTE.taxonePortalSetzen, {
        params: { mandantId },
        body: { enabled: true },
        akteur: leitung,
      });
      expect((await portalUebersicht(portal)).status).toBe(200);
    });

    it('der Schlüssel des Portals bestätigt nur Mandantinnen', async () => {
      await abgewiesen(alsKanzlei(client(undefined, PERSONEN_AKTEURE, 'portal')));
      await abgewiesen(
        client(undefined, PERSONEN_AKTEURE, 'portal').rufe(ENDPUNKTE.prueferFreigabeLesen, {
          params: { freigabeId },
          akteur: pruefer,
        }),
      );
      await abgewiesen(
        client(undefined, NUR_SYSTEMAKTEUR, 'portal').rufe(ENDPUNKTE.abholungLesen, {
          params: {},
          query: { limit: '1' },
          akteur: system,
        }),
      );
    });

    it('der Schlüssel der Kanzlei bestätigt keine Mandantin', async () => {
      await abgewiesen(portalUebersicht(client()));
    });

    it('Token und Schlüssel verschiedener Aufrufer taugen nicht miteinander', async () => {
      await abgewiesen(alsKanzlei(client(tokenVon('portal'))));
      await abgewiesen(portalUebersicht(client(tokenVon('kanzlei'), PERSONEN_AKTEURE, 'portal')));
    });

    it('das Token des Portals öffnet keinen Endpunkt ohne Akteur', async () => {
      await abgewiesen(client(undefined, PERSONEN_AKTEURE, 'portal').health());
    });
  });
});
