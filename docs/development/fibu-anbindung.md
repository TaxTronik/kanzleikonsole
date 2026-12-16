# Anbindung von fibu

- **Dokumentstatus:** Ist-Dokumentation (F5, kanzleikonsole-Seite: Vertrag und
  Transport)
- **Bezug:** ADR 0001 des fibu-Repos („fibu als headless Dienst der
  Kanzleikonsole“); Muster ist die [Anbindung des Tax-CMS](tcms-anbindung.md)

fibu ist ein interner, headless Dienst nach dem Muster des Tax-CMS. Die
kanzleikonsole besitzt Anmeldung, Oberflächen, Personen, Mandanten und Dateien;
sie ruft fibu je Anfrage mit einem Dienst-Token und einer Ed25519-signierten
Akteursbestätigung auf. Diese Seite beschreibt den vendorten Vertrag und den
Transport-Client. Konfiguration, Akteursabbildung, Oberflächen und Betrieb
folgen mit den weiteren Schritten von F5.

## 1. Vendorter Vertrag (`@taxtronik/fibu-contract`)

`packages/fibu-contract` ist eine byte-genaue Kopie von `packages/contract/src`
des fibu-Repos ohne Tests (Liste `FIBU_VENDOR_PAKETE` in
`scripts/fibu/vendor-lib.mjs`). Darin liegt unter `src/basis/` die Vertragsbasis,
die fibu selbst aus dem TCMS-Repo vendort (Signieren und Prüfen über ein
Profil, Fehlerbasis, strenges JSON, Zeichenregel), samt deren
`basis/VENDOR.json`. Beides gehört als normale Datei zur Kopie; Herkunft und
Prüfung jener Kopie verantwortet das fibu-Repo. Der Quell-Commit steht im
[Manifest](../../packages/fibu-contract/VENDOR.json).

Das Paket exportiert `.` (alles) sowie `./akteur`, `./signatur`,
`./erneute-anmeldung`, `./endpunkte`, `./fehler` und `./bereiche/*` (z. B.
`@taxtronik/fibu-contract/bereiche/buchen`). Es hängt nur von `zod` und
`node:crypto` ab.

- **Nie von Hand ändern.** Änderungen entstehen im fibu-Repo.
- **Prüfung:** `pnpm guard:fibu-contract` (Teil von `pnpm lint`) prüft wie
  beim Tax-CMS, dass `src/` exakt dem `VENDOR.json` entspricht (keine lokale
  Änderung, keine fehlende oder zusätzliche Datei, keine Symlinks) und dass
  Quell-Repo (`fibu`), Quellpfad und Beschreibung zum Paket passen. ESLint und
  Prettier lassen `src/` aus.
- **Aktualisieren:**

  ```bash
  git -C /pfad/zu/fibu fetch origin
  node scripts/fibu/sync-contract.mjs --from /pfad/zu/fibu --commit <vollständiger SHA von origin/main>
  pnpm guard:fibu-contract
  ```

  Anders als beim Tax-CMS ist `--commit` Pflicht: Übernommen wird genau der
  genannte Commit, unabhängig vom Zweig und vom Arbeitsbaum des Checkouts.
  Gelesen werden nur Git-Blobs dieses Commits; Symlinks, ausführbare Dateien
  und Submodule brechen ab, bevor etwas geschrieben wird (RT2-K-01).
  `VENDOR.json` erhält den vollständigen SHA. Danach Typprüfung und Tests der
  Nutzer laufen lassen. Ändert fibu das Register (`ENDPUNKTE`), zieht derselbe
  Aufruf es nach.

- **Gemeinsame Werkzeuge.** Prüfung und Übertragung teilen sich Tax-CMS und
  fibu (`scripts/vendor/vendor-lib.mjs`, `scripts/vendor/sync-kern.mjs`); jede
  Quelle führt ihre eigene Paketliste, ihr eigenes Sync-Skript und ihren
  eigenen Guard. So kann kein Sync die Kopie der anderen Quelle überschreiben,
  obwohl beide Verträge in ihrer Quelle `packages/contract/src` heißen.
- **Zeilenenden.** Der Guard vergleicht Bytes. In einem Windows-Checkout mit
  `core.autocrlf=true` stehen die Kopien mit CRLF im Arbeitsbaum, und der
  Guard meldet jede Datei als geändert (wie beim Tax-CMS). Maßgeblich ist der
  Lauf unter Linux (CI).

## 2. Client (`@taxtronik/fibu-client`)

Reiner Transport ohne Geschäftslogik, ohne DB-Zugriff und ohne Logs.
Adressiert wird ausschließlich über das Endpunktregister des Vertrags; ein
Objekt, das nicht in `ENDPUNKT_LISTE` steht (auch keine Kopie eines Eintrags),
wird nicht gesendet.

```ts
const client = new FibuClient({
  config: { url, serviceToken, actorKeyId, actorPrivateKey }, // KeyObject
});
const { daten, requestId } = await client.rufe(ENDPUNKTE.stapelListeLesen, {
  params: { mandantId },
  query: { status: 'REVIEW' },
  akteur, // Claims ohne iss/aud/iat/exp/jti/req, aus der geprüften Sitzung
});
const { daten: datei } = await systemClient.holeDatei(ENDPUNKTE.abholungDateiLesen, {
  params: { abholungId },
  akteur: systemAkteur,
}); // datei.kopf (Metadaten), datei.bytes
await client.health(); // GET /v1/health, nur Dienst-Token
```

- **Vorprüfungen vor dem Senden** (Verteidigung in der Tiefe; entscheiden
  tut der Dienst): Akteursart laut `akteure` des Eintrags und laut
  `akteurArten` des Clients, Pfadparameter mit `paramsSchema`, Bindung
  `cli.id == :mandantId` und `pfg == :freigabeId` (`pruefeBindung` des
  Vertrags), Query- und Body-Schema, Body-Art (`json`, `datei` oder keiner)
  und Größe (`maxBodyBytes`), Claims mit `AkteurClaimsSchema` (z. B. `stp`
  höchstens fünf Minuten alt). Ob ein Endpunkt eine erneute Anmeldung
  verlangt, entscheidet der Aufrufer mit `verlangtStp`; der Client bildet
  dafür nur das 403 `ERNEUTE_ANMELDUNG` ab.
- **Akteursarten je Client.** Standard `PERSONEN_AKTEURE` (`KANZLEI`,
  `MANDANT`, `PRUEFER`); `NUR_SYSTEMAKTEUR` (`SYSTEM`) nur allein, für den
  Worker (Belege, Abholung).
- **Bindung.** Target und Body entstehen je Aufruf genau einmal, der Hash
  läuft über genau die gesendeten Bytes. JSON-Bodys werden nach dem
  Serialisieren streng gelesen und gegen das Schema geprüft (geprüft wird,
  was gesendet wird); Datei-Bodys gehen als Kopie mit
  `content-type: application/octet-stream`. Pfad- und Query-Kodierung wie
  beim Tax-CMS (kanonische Segmente `A-Z a-z 0-9 _ ~ -`, Query zusätzlich
  `!'()*` kodiert); vor dem Senden wird `pathname + search` gegen das
  signierte Target geprüft.
- **Header.** `Authorization: Bearer <Dienst-Token>`, Bestätigung in
  `x-fibu-akteur` (`AKTEUR_HEADER`), frisches `jti`, Lebensdauer 30 s
  (höchstens 60 s; der Vertrag erlaubt 120 s), neue Bestätigung je Versuch.
- **Antworten.** `redirect: 'error'`, Zeitlimit je Aufruf (Standard 10 s,
  Health 3 s), Erfolg nur mit dem `erfolgStatus` des Eintrags. JSON nur als
  `application/json`, Größe hart begrenzt (Standard 8 MiB), strenges JSON,
  Umschlag und Daten mit dem Schema des Eintrags. Datei-Antworten: Metadaten
  als base64url-JSON in `x-fibu-datei` (`DateiKopfSchema`), geprüft vor dem
  Lesen; Länge und SHA-256 der Bytes müssen dazu passen (Standardgrenze
  64 MiB).
- **Fehler.** `FibuUngueltig` (400 mit `felder`, oder `lokal: true`),
  `FibuNichtAuthentifiziert` (401), `FibuNichtBerechtigt` (403, `grund` aus
  `VERWEIGERUNG_GRUENDE`), `FibuNichtGefunden` (404), `FibuKonflikt` (409,
  `konflikt` aus `KONFLIKT_GRUENDE`), `FibuNichtVerfuegbar` (Transport mit
  `systemCode`, Zeitlimit, 500/502/503/504 – 503 auch für das Zeitlimit der
  Datenbank –, offener Breaker), `FibuProtokollFehler` (alles Unerwartete).
  Jede Fehlerantwort wird mit `fehlerSchemaFuer(endpunkt)` geprüft: Ein 403
  oder 409 ohne Grund oder mit einem Grund, den der Eintrag nicht nennt, ist
  ein Protokollfehler. Abweichend vom TCMS-Client heißen die Gründe wie im
  Vertrag (`grund`, `konflikt`); den Text des Dienstes trägt `meldung`.
  `message` enthält nur Status und Code, nie Antwortkörper oder Header-Werte.
- **Wiederholung und Breaker.** Nur `GET` bei Transportfehler oder 503, mit
  neuer Bestätigung; der Breaker (`@taxtronik/http-utils/resilience`) zählt
  nur Ausfälle.
- **Geheimnisse.** Token und Schlüssel stehen nur in privaten Feldern;
  `JSON.stringify(client)` zeigt Origin und kid.
- **Typen.** Das Register des Vertrags führt seine Schemas als `z.ZodType`;
  `daten` ist deshalb `unknown`, bis der Aufrufer mit dem passenden Schema des
  Vertrags typisiert. Geprüft ist der Inhalt trotzdem.

Noch mit dem Dienst (F3b) abzugleichen, weil der Vertrag es nicht ausdrücklich
festlegt: Dienst-Token als `Authorization: Bearer`, kanonische Pfadsegmente
wie beim Tax-CMS und der `content-type` einer Datei-Antwort (der Client
prüft ihn nicht). Ein Vertragstest gegen eine laufende fibu-API folgt mit dem
Dienst.
