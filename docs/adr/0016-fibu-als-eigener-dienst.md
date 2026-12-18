# ADR 0016 — Finanzbuchführung als eigener Dienst fibu, angebunden wie das Tax-CMS

**Status**: Akzeptiert
**Datum**: 2026-12-16
**Ersetzt**: ADR 0015 („Finanzbuchführung als Konsole-Modul mit einem Backend für Profi- und
Mandantenoberfläche“). ADR 0015 stand nur auf dem nie gemergten Branch `feat/fibu-modul`
(Stand `76ca3380`) und ist in `main` nie gültig geworden.

**Kontext**: Am 2026-12-16 hat die Produktverantwortung entschieden, echte Buchhaltung
aufzunehmen, als Ergänzung zu DATEV oder als Vollersatz (Begründung und Quellenlage siehe ADR
0015 auf `feat/fibu-modul`). Zwei Bausteine lagen vor: fibu (Buchhaltung mit EÜR und SKR03,
Quellstand `637a6fd6`) und taxone (einfache Oberfläche für Mandanten). Beide Oberflächen sollen denselben
Bestand bearbeiten.

Die erste Umsetzung baute fibu in drei Wellen als Modul in dieses Repository (`feat/fibu-modul`,
Meilensteine M0 bis M8). Danach hat Rey entschieden, fibu wie das Tax-CMS (`TaxTronik/tcms`) und
Signal (`TaxTronik/signal`) als eigenen Dienst auszugliedern, weil ein ausgegliedertes Modul
besser wartbar ist: eigenes Repository, eigener Dienst, eigene Datenbank, angebunden über ein
vendortes Vertragspaket. Die Entscheidung ist im fibu-Repository als ADR 0001
(`docs/adr/0001-headless-dienst.md`, „angenommen (2026-12-16, Rey Koxha)“) festgehalten.

## Entscheidung

1. **fibu ist ein headless Dienst** im Repository `TaxTronik/fibu` mit eigener PostgreSQL-
   Datenbank, eigenen Rollen und RLS je Tenant, eigener Prüfkette je Mandant mit Tagessiegel
   (HMAC, RFC 3161), eigenem Worker und eigener CI. Er ist das eine Backend der
   Profi-Oberfläche der Konsole und der Mandantenoberfläche taxone.
2. **Die Konsole behält** Login und erneute Anmeldung, Personen und Prüferkonten
   (`staff_user.account_kind`), alle Oberflächen (Staff-, Prüfer- und Portalseiten,
   `@taxone/ui`), die Belege mit ClamAV, Tier GOBD und Object-Lock, das Portal-Postfach, die
   ELSTER-Anbindung mit Datenschutzhinweis, den Modulschalter und den Betrieb.
3. **Anbindung nach dem Tax-CMS-Muster:**
   - `packages/fibu-contract`: vendorte Kopie des Vertrags (`packages/contract/src` im
     fibu-Repo) mit `VENDOR.json` und Guard `guard:fibu-contract`.
   - `packages/fibu-client`: reiner Transport (Dienst-Token, Akteursbestätigung, Antwort gegen
     das Schema).
   - `apps/web/src/server/fibu/*`: Akteur, Aktion, Seite, Zustand, Route wie `server/tcms/*`.
   - Akteursbestätigung je Anfrage (Ed25519-JWS, `jti`, `req`-Bindung, Rotation mit
     Überlappung). Claims `tnt`, `sub`, `knd` (KANZLEI, MANDANT, PRUEFER, SYSTEM), `nam`,
     `cli` (nur nach `canStaffAccessClientTx`), `rechte` (FIBU_BOOK, FIBU_POST, FIBU_ADMIN),
     `ltg`, `pfg`. Das Vier-Augen-Prinzip prüft fibu über `sub`.
   - Erneute Anmeldung: Die Konsole prüft und verbraucht den `StaffStepUpGrant` und schreibt
     `stp` (Aktion, Grant, Zeitpunkt) in die Bestätigung; der Vertrag legt fest, welche
     Endpunkte `stp` verlangen (sieben Aktionen).
4. **Dateien:** Die Bytes bleiben in der Konsole. Belege schickt die Konsole nach Scan mit
   Referenz (Dokument, Version, SHA-256) zur Auswertung. Dateien, die in fibu entstehen, holt
   der Konsole-Worker (`fibu-abholung`, Systemakteur) aus der Abholtabelle, legt sie als
   Dokument an und bestätigt die Referenz. Jede Verbindung geht von der Konsole zu fibu; fibu
   erreicht weder die Konsole-Datenbank noch den Speicher noch die App (eigene interne Netze).
5. **ELSTER:** fibu hält keine Steuernummer. Beim Eröffnen eines ELSTER-Vorgangs schickt die
   Konsole nur die Betriebsart (`{mode}`); fibu führt Vorgang und Status zum
   Voranmeldungs-Snapshot. Die Momentaufnahme der Übermittlung (Steuerverbindung, Steuernummer,
   Testmerker, Transferkennung, Zeitpunkt, Vorgangs-ID von fibu) hält die Konsole in ihrem
   eigenen Übermittlungsprotokoll mit Prüfeintrag (Tabelle ab F5, Übermittlung über
   `packages/elster` ab F6). Entschieden mit F3b am 2026-12-16; F3b entfernt dafür
   `tax_registration_id`, `tax_number_snapshot` und `testmerker` aus `fibu_elster_submission`.
6. **Betrieb** wie beim Tax-CMS: Modulschalter `fibu` plus `FIBU_DEPLOYMENT` (`managed`,
   `external`, `disabled`), `docker-compose.fibu.yml`, `./taxtronik fibu …`, Pins in
   `fibu-release.env` mit Prüfung im Release.
7. **Fachkatalog:** Die Regeln `FIBU-*` liegen im fibu-Repository. Die Konsole führt nur Regeln
   zur Anbindung.

## Konsequenzen

- Was das Modul innerhalb einer Transaktion erledigte (Audit, Dokumente, Rechte), geht über den
  Vertrag. Abholtabelle und Rückmeldung von ELSTER ersetzen gemeinsame Transaktionen; ihre
  Zustände sind wiederholbar und idempotent.
- Die Konsole protokolliert nur eigene Vorgänge (Upload, Download, ELSTER-Übermittlung mit Momentaufnahme,
  erneute Anmeldung); die fachliche Prüfkette führt fibu.
- Dienst und Vertrag werden gemeinsam ausgerollt; Änderungen am Vertrag kommen nur über den
  Vendor-Sync in die Konsole.
- Die CI der Konsole wird nicht schwerer; dafür braucht fibu eigene CI-Kapazität.

## Verworfene Alternativen

- **fibu als Modul im Monorepo (ADR 0015):** umgesetzt bis M8 auf `feat/fibu-modul`, nicht
  gemergt. Verworfen zugunsten der Ausgliederung (Entscheidung Rey, 2026-12-16). Der Einwand
  „zwei Backends“ trifft nicht zu, weil fibu das einzige Backend beider Oberflächen ist.
- **Das alte fibu unverändert als Dienst:** kennt nur Browser-Sitzungen und einen Mandanten.

## Nachträge

### 17. Dezember 2026: Stammdaten ohne USt-Status, Herkunft der Steuerregion

Von der Koordination (Elternsitzung des Plans zur Ausgliederung) entschieden, nicht von Rey;
die Bestätigung durch Rey steht aus. Grund: Die Konsole führt am Mandanten keinen USt-Status,
und fibu nutzte den übermittelten Wert nirgends. Ein neues Feld in der Konsole wäre eine dritte
Stelle neben `smallBusiness` im taxone-Profil gewesen, ohne Abnehmer. Gleichlautend in ADR 0001
von fibu (§3 Punkt 5, Nachtrag).

- Die Konsole übermittelt je Mandant nur Name und Steuerregion (`PUT /v1/mandanten/:mandantId`,
  Worker-Job `fibu-stammdaten` als Systemakteur; Vertrag aus fibu `fe37776`). Der
  umsatzsteuerliche Status gehört zur Einrichtung der Buchhaltung in fibu; die doppelte
  Kleinunternehmer-Angabe bleibt fachlich offen.
- Die Steuerregion folgt dem Quellstand des Moduls (`76ca3380`, `calendar.ts`, Befund M1):
  Bundesland der ersten aktiven Steuerverbindung mit gültigem Land (primäre zuerst), sonst die
  Einstellung `tax_region` der Instanz, sonst keine Region (nur bundeseinheitliche Feiertage; eine
  Frist liegt dann nie später). Nie aus der Steuernummer geraten. Die Regel liegt in
  `@taxtronik/tax` (`steuerregion.ts`).

### 18. Dezember 2026: Bestätigung, Anonymisierung über denselben Endpunkt

Rey hat den Nachtrag vom 17. Dezember 2026 am 18. Dezember 2026 über die Koordination bestätigt
(Vorlage E23). Gleichlautend ergänzt ADR 0001 von fibu (§3 Punkt 5, Nachtrag vom 18. Dezember 2026) die Anonymisierung, wie F6 sie umgesetzt hat:

- Der Worker-Job `fibu-stammdaten` meldet einen anonymisierten Mandanten über denselben Endpunkt
  (`PUT /v1/mandanten/:mandantId`) mit `anonymisiert: true`, dem Namen nach der Anonymisierung und
  der Region nach derselben Regel.
- fibu vermerkt das einmalig und unumkehrbar und lässt danach weder Mandantin noch Prüfer zu.
  Einen Mandanten, den fibu nie kannte, beantwortet fibu mit 404; der Job wertet das als erledigt.

### 18. Dezember 2026: Zeitstempel der Tagessiegel durch die Konsole

Entschieden von Rey am 18. Dezember 2026 über die Koordination (D-63/E13, zweite Mitteilung):
Die Konsole stempelt die Tagessiegel von fibu mit ihrer TSA aus den Einstellungen
(`packages/evidence`); einen eigenen Zeitstempeldienst gibt es nicht. Zu Entscheidung 1
(„Tagessiegel (HMAC, RFC 3161)“): fibu siegelt weiter mit HMAC, den RFC-3161-Zeitstempel holt
die Konsole. Die Richtung der Verbindungen bleibt: Konsole → fibu. Gleichlautend ADR 0001 von
fibu (§3 Punkt 3, Nachtrag vom 18. Dezember 2026).

- Der Worker-Job `fibu-zeitstempel` holt als Systemakteur die Siegel ohne Zeitstempel
  (GET `/v1/system/pruefkette/siegel`), stempelt den Stempelwert jedes Siegels
  (`fibu:audit-seal-timestamp:v1:<Siegel-Hash>`) mit der TSA, die `resolveTsa` für den Tenant
  wählt, prüft die Antwort gegen die Vertrauensanker der Konsole und liefert sie ab
  (POST `/v1/system/pruefkette/zeitstempel`). Nur ein externer RFC-3161-Port liefert ab; der
  lokale Entwicklungsstempel nicht.
- fibu prüft die Antwort noch einmal (Bindung, Signatur, Zweck des Zertifikats, Zeit) mit einer
  vendorten Kopie von `rfc3161-verify.ts` und speichert sie unveränderlich. Die Kette zum
  Vertrauensanker prüft nur die Konsole; fibu kennt keine Wurzeln.
- Betrieb: `./taxtronik fibu setup` richtet für fibu keinen Zeitstempeldienst mehr ein
  (`--tsa-url`, `--tsa-ca` und `--tsa-kette` entfallen), Compose reicht dem fibu-Worker keine
  TSA-Angaben mehr, das Worker-Image enthält kein openssl.
