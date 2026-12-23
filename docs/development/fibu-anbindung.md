# Anbindung von fibu

- **Dokumentstatus:** Ist-Dokumentation (F5 Vertrag und Transport, F6
  Oberflächen; kanzleikonsole-Seite)
- **Bezug:** ADR 0001 des fibu-Repos („fibu als headless Dienst der
  Kanzleikonsole“); Muster ist die [Anbindung des Tax-CMS](tcms-anbindung.md)

fibu ist ein interner, headless Dienst nach dem Muster des Tax-CMS. Die
kanzleikonsole besitzt Anmeldung, Oberflächen, Personen, Mandanten und Dateien;
sie ruft fibu je Anfrage mit einem Dienst-Token und einer Ed25519-signierten
Akteursbestätigung auf. Diese Seite beschreibt den vendorten Vertrag und den
Transport-Client, die Konfiguration, den Modulschalter, die Akteursabbildung
mit erneuter Anmeldung, die Helfer für Seiten, Aktionen und Routen und die
Oberflächen (F6). Der Betrieb steht in den Betriebsdokumenten.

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
`./erneute-anmeldung`, `./endpunkte`, `./fehler`, `./bereiche/*` (z. B.
`@taxtronik/fibu-contract/bereiche/buchen`) und seit F6 `./anzeige`: den
UI-Teil der Domäne (Beträge aus Dezimaltext, Kalendertage, Berliner „heute“,
Bezeichnungen der Vertragswerte mit Ton, Zeiträume im Wirtschaftsjahr,
Vorprüfung der Buchungswerkbank, Umfang von Prüferfreigaben). Die Oberflächen
formatieren damit und rechnen nichts Fachliches selbst nach. Es hängt nur von
`zod` und `node:crypto` ab. Den früheren Einstieg `./uebernahme` (Formate des
Übernahmepakets aus F7) gibt es nicht mehr; die Übernahme von Altbeständen ist
entfallen (18. Dezember 2026).

Antworten sind streng geprüft: Ein Feld, das der vendorte Stand nicht kennt,
weist die Konsole als Protokollfehler ab. Ändert fibu Antworten, gehören Dienst
und Konsole deshalb in dieselbe Auslieferung.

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
- **Zeilenenden.** Der Guard vergleicht den Inhalt, den Git führt. CRLF eines
  Windows-Checkouts mit `core.autocrlf=true` ist deshalb keine Abweichung (wie
  beim Tax-CMS); jede andere Änderung meldet er weiter.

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
- **Antworten.** `redirect: 'error'`, Zeitlimit je Aufruf samt
  Wiederholungen (Standard 10 s, Health 3 s; nennt das Register beim Endpunkt
  ein eigenes `zeitlimitMs`, gilt dieses, etwa 60 s für Stapelvorgänge und
  PDF-Druck, FP-A4-02). Außerhalb von `/api/` bricht nginx nach 60 s ab;
  deshalb wartet eine Server-Action insgesamt höchstens 45 s
  (`AKTION_WARTEZEIT_MS`) und eine Seite höchstens 50 s
  (`SEITE_WARTEZEIT_MS`). Erfolg nur mit dem
  `erfolgStatus` des Eintrags. JSON nur als
  `application/json`, Größe hart begrenzt (Standard 8 MiB), strenges JSON,
  Umschlag und Daten mit dem Schema des Eintrags. Datei-Antworten: Metadaten
  als base64url-JSON in `x-fibu-datei` (`DateiKopfSchema`), geprüft vor dem
  Lesen; Länge und SHA-256 der Bytes müssen dazu passen (Standardgrenze
  64 MiB).
- **Fehler.** `FibuUngueltig` (400 mit `felder`, oder `lokal: true`),
  `FibuNichtAuthentifiziert` (401), `FibuNichtBerechtigt` (403, `grund` aus
  `VERWEIGERUNG_GRUENDE`), `FibuNichtGefunden` (404), `FibuKonflikt` (409,
  `konflikt` aus `KONFLIKT_GRUENDE`), `FibuNichtVerfuegbar` (Transport mit
  `systemCode`, Zeitlimit, 500/502/503/504 – ein 503 mit dem Umschlag
  `ZEITLIMIT` trägt diesen `code`: abgebrochen, nichts geändert –, Pause des Schutzschalters), `FibuProtokollFehler` (alles Unerwartete).
  Jede Fehlerantwort wird mit `fehlerSchemaFuer(endpunkt)` geprüft: Ein 403
  oder 409 ohne Grund oder mit einem Grund, den der Eintrag nicht nennt, ist
  ein Protokollfehler. Abweichend vom TCMS-Client heißen die Gründe wie im
  Vertrag (`grund`, `konflikt`); den Text des Dienstes trägt `meldung`.
  `message` enthält nur Status und Code, nie Antwortkörper oder Header-Werte.
- **Wiederholung.** Nur `GET` bei Transportfehler oder 503, mit neuer
  Bestätigung.
- **Schutzschalter** (`schutzschalter.ts`, FP-A5-06). Der Client gilt für alle
  Kanzleien des Prozesses, deshalb zwei Stufen. Hängen fünf Aufrufe eines
  Mandanten nacheinander (Transport, Zeitlimit, 502/503/504), pausiert nur er
  30 Sekunden (`grund: 'BREAKER'`); danach geht ein Versuch durch. Alle
  pausieren erst, wenn fünf verschiedene Mandanten nacheinander gar keine
  Antwort bekamen (Transport, Zeitlimit, 502/504); ein Mandant zählt dabei
  einmal. Eine Antwort von fibu, auch 500, 503 oder ein Vertragsbruch, setzt
  diese Zählung zurück: fibu läuft, und die Ursache kann bei wenigen Mandanten
  liegen. Aufrufe ohne Mandant zählen für die
  Prüferfreigabe oder die Kanzlei.
- **Geheimnisse.** Token und Schlüssel stehen nur in privaten Feldern;
  `JSON.stringify(client)` zeigt Origin und kid.
- **Typen.** Das Register des Vertrags führt seine Schemas als `z.ZodType`;
  `daten` ist deshalb `unknown`, bis der Aufrufer mit dem passenden Schema des
  Vertrags typisiert. Geprüft ist der Inhalt trotzdem.

Noch mit dem Dienst (F3b) abzugleichen, weil der Vertrag es nicht ausdrücklich
festlegt: Dienst-Token als `Authorization: Bearer`, kanonische Pfadsegmente
wie beim Tax-CMS und der `content-type` einer Datei-Antwort (der Client
prüft ihn nicht).

Den Vertragstest gegen einen laufenden Dienst startet
`scripts/fibu/vertragstest.sh <fibu-checkout>` (API und Worker aus dem Commit des
vendorten Vertrags). `vertrag-pruefer.test.ts` richtet dort eine Buchhaltung mit
Prüferfreigaben ein und vergleicht die Antworten mit
`packages/fibu-client/src/testing/pruefer-antworten.json`; mit dieser Datei
rendern die Tests der Prüferseiten. Hat sich eine Antwort absichtlich geändert,
zeichnet `FIBU_VERTRAG_AUFZEICHNEN=1` sie neu auf.

## 3. Konfiguration (`packages/config/src/env-schema.ts`)

Wie beim Tax-CMS entscheidet `FIBU_DEPLOYMENT` (`managed`, `external`,
`disabled`; Standard `disabled`). Bei `managed`/`external` sind Pflicht:
`FIBU_URL` (nur Schema, Host und Port), `FIBU_SERVICE_TOKEN`,
`FIBU_ACTOR_PRIVATE_KEY` (Ed25519, PKCS#8-DER, base64) und
`FIBU_ACTOR_KEY_ID`. Token und Schlüssel dürfen statt als Wert als Datei
kommen (`FIBU_SERVICE_TOKEN_FILE`, `FIBU_ACTOR_PRIVATE_KEY_FILE`, absoluter
Pfad, z. B. Compose-Secret unter `/run/secrets`), nie beides; der Inhalt wird
mit denselben Regeln geprüft. In Produktion gilt HTTPS, außer `managed` zum
Compose-Dienst `fibu-api:3300`. Die Token-Regeln sind die des Tax-CMS (Länge,
Zeichensatz, Platzhalter, Vielfalt), bis die Konfiguration des Dienstes (F3b)
auf main liegt. Meldungen nennen Variable und Grund, nie Wert, Inhalt oder
Pfad. `getFibuConfig()` liest den Teil zur Aufrufzeit und lädt den Schlüssel
als `KeyObject`; das Dienst-Token ist nicht aufzählbar. Web und Worker prüfen
den Teil beim Start (Profile `web` und `worker`).

## 4. Modul, Gate und Health-Check

Modulschalter `fibu` (`tenant_setting.modules`, Standard aus, in den
Moduleinstellungen schaltbar). Aktiv ist fibu für einen Tenant nur mit Schalter
an und `FIBU_DEPLOYMENT` ≠ `disabled` (`istFibuAktiv`,
`apps/web/src/server/fibu/dienst.ts`; anders als beim Tax-CMS nicht im
Client-Paket, weil `@taxtronik/fibu-client` nicht von `@taxtronik/config`
abhängt). Die Modul-Registry führt den Bereich `fibu` mit `/staff/fibu`,
`/staff/clients/[id]/fibu`, `/staff/clients/[id]/taxone`, `/staff/pruefer` und
`/portal/taxone`. Die Navigation (Arbeitsliste, Reiter der Mandantenakte,
„Mein Betrieb“ im Portal) zeigt die Einträge nur mit konfiguriertem Dienst
(`dienst: 'fibu'` in `lib/navigation-registry.ts`, wie beim Tax-CMS); ohne
Dienst zeigen die Seiten einen festen Hinweis statt eines Fehlers. `checkFibu()` (`server/health/checks.ts`) ruft
`GET /v1/health` mit festen Texten nach außen. Rechte der Konsole:
`FIBU_BOOK`, `FIBU_POST`, `FIBU_ADMIN` (Einzelrechte wie die übrigen, in der
Benutzerverwaltung vergeben; ADMIN und PARTNER haben sie implizit).

## 5. Akteursabbildung (`apps/web/src/server/fibu/akteur.ts`)

Quelle ist allein die geprüfte Sitzung und der aktuelle Datenbestand; Personen
werden je Bestätigung frisch geladen, Rollen und Einzelrechte der Sitzung müssen
dem Stand der Datenbank entsprechen.

| Akteur           | Claims                                                                                                                               | Bedingungen                                                                                                                                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kanzleiperson    | `knd KANZLEI`, `sub`, `nam`, `rechte` (aus `RECHT_AUS_BERECHTIGUNG`), `ltg` (ADMIN/PARTNER), `cli` nur nach `canStaffAccessClientTx` | aktives Konto der Art `STAFF` im Tenant, Sitzung nicht abgelaufen                                                                                                                                                                                                                             |
| Prüferkonto      | `knd PRUEFER`, `sub`, `nam`, `pfg` nur für eine Freigabe                                                                             | aktives Konto der Art `FIBU_AUDITOR` ohne Rollen und Rechte, Modul `fibu` an und Dienst konfiguriert; `pfg` ist die Freigabe der Adresse. Ob sie dem Konto gehört und gilt, sagt fibu (`prueferFreigabeLesen`); danach prüft die Seite, dass ihr Mandant im Tenant und nicht anonymisiert ist |
| Mandantenkontakt | `knd MANDANT`, `sub` Kontakt, `nam`, `cli` = Mandant der Portal-Sitzung                                                              | aktiver Kontakt mit Portalzugang (`findPortalProfilesForContactTx`); ob taxone freigeschaltet ist, entscheidet fibu                                                                                                                                                                           |

Den Systemakteur bildet allein der Worker (Guard
`apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts`). Die Kontoart
`staff_user.account_kind` ist unveränderlich; Prüferkonten erhalten weder Rollen
noch Einzelrechte (Trigger, Migration `20261216180100_staff_account_kind`) und
keine Staff-Sitzung (`staffAuth()`, nur `fibuAuditorAuth()`).

**Prüferkonten verwalten (E18).** Ein neues Prüferkonto entsteht nur beim
Erteilen eines Prüferzugangs und nur, wenn die Person zusätzlich das
Einzelrecht `FIBU_AUDITOR_MANAGE` hat (ADMIN und PARTNER implizit; die Leitung
weist es in der Benutzerverwaltung zu); „verwalten“ (`FIBU_ADMIN`) allein
genügt nur für vorhandene Prüferkonten. Sperren, Entsperren und „Zugang neu
vergeben“ gibt es nur unter `/staff/prueferkonten`
(`server/fibu/prueferkonto-verwaltung.ts`, ohne das Recht „Seite nicht
gefunden“, ohne Modul-Gate); die Kontoaktionen der Benutzerverwaltung weisen
Prüferkonten ab. Der Trigger `staff_user_auditor_account_guard` (Migration
`20261218150100_staff_auditor_account_guard`) weist Anlegen, Ändern und
Löschen eines Prüferkontos durch einen Staff-Akteur ohne das Recht ab.

## 6. Erneute Anmeldung (`stp`)

Die sieben Aktionsschlüssel stehen im Vertrag (`STP_AKTIONEN`);
`apps/web/src/lib/step-up-catalog.ts` ist nur eine Sicht darauf. Die Person
bestätigt mit ihrem Anmeldeweg (TOTP oder Sicherheitsschlüssel,
`server/auth/step-up.ts`); daraus entsteht eine Zeile in
`staff_step_up_grant` (fünf Minuten, einmalig, an Person, Sitzung und Aktion
gebunden). Eine Aktion mit `erneuteAnmeldung` löst sie in derselben
Transaktion ein, in der die Akteursbestätigung entsteht
(`erneuteAnmeldungTx`), und schreibt `stp` (`akt`, `gid`, `zt`). `stp` geht
nur an den einen Aufruf, dessen Endpunkt sie laut `verlangtStp` verlangt.
Ist die Bestätigung älter als `STP_MAX_ALTER_S` minus 30 Sekunden, wird sie
nicht eingelöst und neu verlangt. Scheitert der Aufruf nach dem Einlösen,
bleibt sie verbraucht. Ein 403 `ERNEUTE_ANMELDUNG` von fibu wird wie eine
fehlende Bestätigung `STEP_UP_REQUIRED`.

## 7. Helfer für Seiten, Aktionen und Routen

Wie beim Tax-CMS (`server/tcms/*`): `fibuMandantSeite`, `fibuKanzleiSeite`
(Arbeitsliste mit Mandantenliste), `fibuPortalSeite` und `fibuPrueferSeite`
mit `fibuLesen` (`server/fibu/seite.ts`); `fibuKanzleiAktion` und
`fibuPortalAktion` (`server/fibu/aktion.ts`); `fibuMandantRoute`,
`fibuPortalRoute`, `fibuRouteLesen` und `fibuRouteDatei`
(`server/fibu/route.ts`). Fehler bildet `server/fibu/zustand.ts` auf feste
Texte ab; Texte des Dienstes erreichen weder Oberfläche noch Log.

## 8. Oberflächen (F6)

Jede fibu-Seite beginnt mit genau einem Einstieg aus `server/fibu/seite.ts`
und liest danach nur über `fibuLesen`; Aktionen laufen nur über
`fibuKanzleiAktion` bzw. `fibuPortalAktion`, Dateien nur über die
Routen-Helfer. Scheitert der Einstieg oder ein Lesezugriff, zeigt die Seite
`FibuZustandHinweis` (`components/fibu/zustand.tsx`) mit festem Text: fibu
nicht eingerichtet (`FIBU_DEPLOYMENT=disabled`), kein Zugriff, Dienst nicht
erreichbar oder Anfrage ungültig. Rechte für Bedienelemente kommen aus der
Akteursbestätigung (`rechte`, `ltg`), maßgeblich bleibt fibu.

| Bereich                          | Pfad                                                     | Einstieg                                          |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------- |
| Mandantenbereich der Kanzlei     | `/staff/clients/[id]/fibu/**`                            | `fibuMandantSeite(id)`                            |
| taxone-Einstellungen der Kanzlei | `/staff/clients/[id]/taxone/**`                          | `fibuMandantSeite(id)`                            |
| Arbeitsliste                     | `/staff/fibu`                                            | `fibuKanzleiSeite()`                              |
| Prüferansicht                    | `/staff/pruefer/**`                                      | `fibuPrueferSeite(freigabeId?)`                   |
| taxone im Portal                 | `/portal/taxone/**`, `/api/portal/taxone/[mandantId]/**` | `fibuPortalSeite()`, `fibuPortalRoute(mandantId)` |

- **Stammdaten vor der Einrichtung.** fibu kennt einen Mandanten erst nach
  `mandantStammdatenSetzen`. Der Worker gleicht alle 15 Minuten ab; die
  Einrichtung übermittelt die Stammdaten deshalb unmittelbar davor
  (`server/fibu/stammdaten.ts`, dieselbe Regel wie der Worker). Nicht
  zugelassene Mandanten meldet nur der Worker, mit `zustand: 'ruht'`; fibu legt
  sie dadurch nicht an.
- **Belege.** Die Web-App bindet einen Beleg in der Transaktion der Ablage
  (`fibuBelegBindenTx`) und reiht ihn danach ein (`server/fibu/belege.ts`); die
  Übergabe und jede Wiederholung gehören dem Worker (`jobs/fibu-belege.ts`,
  `jobs/fibu-belege-nachreichen.ts`). Der zweite Job vergleicht außerdem alle
  angenommenen Belege mit fibu (`belegeAbgleichen`), damit nach einer
  Wiederherstellung keiner fehlt. Ohne Bindung sieht niemand den Beleg, wenn
  der Auftrag ausfällt; ein neuer Weg zu fibu bindet deshalb immer mit. Ein neuer Ablehnungsgrund von fibu kommt in
  `FIBU_BELEG_ABLEHNUNGEN` (`@taxtronik/db/fibu-bindung`); trägt ihn das Feld
  `konflikt` einer 409, übernimmt der Worker ihn ohne weitere Änderung, und die
  Wiederholung ist begrenzt. Den Text für `/staff/fibu` verlangt der Typ von
  `UEBERGABE_TEXTE` (`server/fibu/uebergabe.ts`).
- **Erneute Anmeldung.** Client-Komponenten rufen Aktionen über
  `useFibuAction().run(…, { stepUp })`; fehlt die Bestätigung, öffnet
  `withStepUp` den Dialog (`components/step-up-dialog.tsx`) und wiederholt die
  Aktion genau einmal.
- **taxone im Portal.** Die Ansichten kommen aus der vendorten Oberfläche
  `@taxone/ui` (`packages/taxone-ui`, Guard `guard:taxone-vendor`), die Daten
  und Vorgänge über die `portal*`-Endpunkte von fibu.
- **Angezeigter Mandant (K-N01).** Die Portal-Sitzung gilt für alle Tabs. Jede
  Aktion unter `/portal/taxone` nimmt deshalb als erstes Argument den
  Mandanten, den die Seite zeigt, und jede Route nennt ihn im Pfad; Gate und
  `fibuPortalRoute` vergleichen ihn mit der Sitzung und lehnen sonst ab. Neue
  Seiten enden wie jede Portalseite mit `export default portalPage(Seite)`
  (`components/portal-page.tsx`): Gehört die Seite zu einem anderen Profil als
  das Layout, steht statt ihr ein Hinweis zum Neuladen. Jede Ansicht, auch reine
  Listen, zeigen sie über `TaxoneAnsicht` (`taxone/_components/ansicht.tsx`). Die
  Hülle ergänzt in Aktionen den Wert aus dem Portal-Layout; Aktionen nicht selbst
  an `seite.mandantId` binden. Aktionen in `_aktionen/` erfasst
  `profilwechsel.test.ts` von selbst, Seiten `seiten.test.tsx` und
  `shown-client-page.test.tsx`.
- **Listen im Portal.** Seite und Filter liest die Seite aus der Adresse
  (`readDocumentList`, `readPile`, `readBankPage`, `readTravelPages` aus
  `@taxone/ui`) und prüft sie mit `queryAus` (`taxone/_components/seite.ts`)
  gegen das Query-Schema des Vertrags; Ungültiges fällt weg. Was die Oberfläche
  über eine Aktion sucht (`findCustomers`, `findEditorCustomers`,
  `findDailyCustomers`, `findInbound`), läuft über `taxoneSuche`
  (`_aktionen/rahmen.ts`): `nurLesen`, eigenes Leselimit, kein Neuladen der
  Seite. Suchtexte nach Kunden gehören nicht in die Adresse.
- **Projekte eines Kunden (FP-A8-10).** Das Formular lässt Zeilen ohne
  Bezeichnung und Aktenzeichen weg, auch die gespeicherter Projekte. `saveCustomer`
  vergleicht deshalb vor dem Speichern mit `portalKundeLesen`: Fehlt ein
  gespeichertes Projekt, ist das ein Eingabefehler mit dessen Bezeichnung.
- **E2E.** Der Job `e2e-paranoid` startet fibu-db, Migrationsläufer, fibu-api
  und fibu-worker aus genau dem vendorten Commit
  (`scripts/fibu/quelle-holen.sh`, `scripts/fibu/e2e-dienst.sh`; Bausteine in
  `scripts/fibu/dienst-lib.sh`, die auch der Vertragstest nutzt). Lokal mit
  einem eigenen Präfix und Port:

  ```bash
  FIBU_E2E_PRAEFIX=f6-lokal FIBU_E2E_PORT=15593 \
    bash scripts/fibu/e2e-dienst.sh start /pfad/zu/fibu ./.fibu-lokal > .fibu-lokal.env
  FIBU_E2E_PRAEFIX=f6-lokal bash scripts/fibu/e2e-dienst.sh stop
  ```

  Der vendorte Commit muss im öffentlichen fibu-Repository auf einem Zweig
  oder Tag liegen; ein AGit-Pull-Request allein genügt der CI nicht.

  Die Specs `25-fibu`, `26-fibu-ustva` und `27-fibu-taxone` nutzen
  zugelassene Fixture-Mandanten aus dem Dev-Seed
  (`packages/db/seeds/fibu-e2e.ts`): fibu kennt nur Mandanten, die der
  Stammdatenabgleich überträgt, und eine GwG-Freigabe entsteht nicht per SQL.
  Die Einrichtung prüfen sie nur auf einem frischen Seed; ein zweiter Lauf
  gegen dieselbe Datenbank braucht einen neuen Seed. Seit E3 startet der Job
  auch einen Konsole-Worker (Schritt „Start Konsole worker“, gleiche Umgebung
  wie die Web-App): `27-fibu-taxone` prüft, dass ein Beleg aus dem Portal über
  die Queue `fibu-belege` bei fibu ankommt (Bindung mit Annahmezeitpunkt) und
  im Eingang erscheint.

- **Rückfragen (E3).** Fragen der Mandantin stehen als Thread im Postfach der
  Konsole; fibu erhält nur die Thread-ID (Antwort von `portalFrageStellen`)
  und bei der Antwort die ID der Nachricht der Kanzlei
  (`server/fibu/taxone/rueckfragen.ts`). Ohne eingeschaltetes Nachrichtenfach
  (`portal.features.clientInbox`) kann die Mandantin keine Frage stellen; die
  Kanzlei antwortet nur mit dem Recht für Mandantenpost. Eine neue Frage
  benachrichtigt die Betreuung des Mandanten per E-Mail über die Mail-Outbox
  (Anlass `taxone-rueckfrage`, ohne Fragetext und Mandantennamen). Zu einer
  Kontobuchung legt fibu die Frage selbst an, ohne ihre ID zu nennen; die
  Konsole findet sie im Vergleich der Fragenliste davor und danach
  (`kontofrage.ts`, `fragenstand.ts`), ebenso nach einer verlorenen Antwort.
- **Statuscodes (E3).** Unter `/portal` und `/staff/pruefer` gibt es kein
  `loading.tsx`: `notFound()` ergibt dort HTTP 404
  (`src/__tests__/seiten-statuscodes.test.ts`, `28-statuscodes.spec.ts`). Die
  Prüferansicht antwortet bei ausgeschaltetem Modul und bei einer Freigabe, die
  fibu nicht mehr gelten lässt, mit 404 statt „Kein Zugriff“. Kennungen aus der
  Adresse prüft jede Seite mit `notFoundUnlessUuid`, bevor sie den Zustand des
  Dienstes zeigt (`src/__tests__/seiten-kennungen.test.ts`).
- **Lebenszeichen (E3).** `/staff/admin/jobs` zeigt das Lebenszeichen des
  Konsole-Workers (Redis, `WORKER_LEBENSZEICHEN` in `@taxtronik/config/job-queues`)
  und des fibu-Workers (`GET /v1/health`, Feld `worker`). Anhaltende Störungen
  (`worker.stoerungen`) zeigt Einstellungen → Integrationen über
  `fibuDienstStand()` (`server/health/checks.ts`); `checkFibu()` und damit
  `/api/health` bleiben davon unberührt.
