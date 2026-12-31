# Umbau, Etappe 5 (29. und 30. Dezember 2026)

- Auftrag: Etappe 5 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 5.1 bis 5.6: Prozesse trennen.
- Ausgangsstand: `e293d456`. Geprüfter Stand: `7d880eb97`, siehe [Prüfläufe](#prüfläufe); ältere Nachweise nennen ihren Stand.
- Regeln: ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-TENANT-RLS-001, APPT-CLIENT-VISIBILITY-001, AUDIT-HASH-CHAIN-001, AUDIT-RFC3161-ANCHOR-001, AUDIT-VERIFY-ALERT-001, BACKUP-DRILL-INTEGRITY-001, BWA-IMPORT-MAPPING-001, CLIENT-ASSISTANCE-001, CLIENT-MANDATE-LIFECYCLE-001, CLIENT-OFFBOARDING-001, DOC-OBJECT-LOCK-001, DOC-RETENTION-CLASS-001, DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001, DSGVO-CONSENT-SNAPSHOT-001, DSGVO-CONTACT-EXPORT-001, DSGVO-MANDATE-ANONYMIZATION-001, DSGVO-OPERATIONAL-RETENTION-001, FIBU-AKTEUR-001, FIBU-DIENST-001, FIBU-NACHWEIS-001, FORM-PRESUBMIT-UPLOAD-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-REVERIFICATION-VALIDITY-001, GWG-SELF-ONBOARDING-001, MAIL-INBOX-001, MAIL-OUTBOX-001, PAYROLL-INTAKE-001, POA-SIGNING-CONFIRMATION-001, PORTAL-INBOX-SUBMISSION-001, REQ-LIFECYCLE-001, RISK-AI-SUGGESTION-001, RISK-CATALOG-FOUR-EYES-001, RISK-CONFIDENTIAL-ANALYSIS-001, TAX-DEADLINE-AUTOREQUEST-001, TAX-NOTICE-DECISION-001, TCMS-AKTEUR-001, TCMS-DIENST-001, TCMS-NACHWEIS-001, TCMS-SAMPLE-PROOF-001, YEAR-END-CAMPAIGN-001, alle ungeprüft.
- Vorgehen: Umsetzung und Prüfung durch KI, ohne fachliche Freigabe.
- Commit-Kennungen: `32b33fb1` ist `main` vor dem Umbau, `e293d456` Etappe 1. Die übrigen Kennungen der Konsole bezeichnen Arbeitsstände von vor dem Zusammenfassen zu wenigen Commits und sind im Repository nicht zu finden. Der Endstand ist `7d880eb97`; sein Programm ist das von `e8a397f36`, danach änderten sich nur die Formatierung eines Tests, BusyBox in den Images von Web und Worker und Dokumentation. Wie die Stände zusammenhängen, steht am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Entwurfsentscheidungen: ADR [0027](../adr/0027-portal-eigener-prozess.md) (Portal), [0019](../adr/0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md), [0024](../adr/0024-lesedienst-fuer-fremde-dateien.md) und [0025](../adr/0025-passwort-hashes-argon2id.md), alle noch zu bestätigen. Nachträge in [0002](../adr/0002-rls-und-app-level-tenancy.md), [0005](../adr/0005-storage-seaweedfs-objectlock-clamav.md), [0009](../adr/0009-eidas-aes-via-token-und-otp.md), [0010](../adr/0010-session-strategie-und-cookie-scope.md).

## Ergebnis

5.1, 5.2, 5.4 und 5.5 sind umgesetzt. Von 5.3 fehlt der Filter nach Zieladressen. **5.6 wartet auf die Entscheidung der Kanzlei.** Angriffe und zwei Runden Nachprüfung brachten 93 Befunde, 26 davon hoch. Gegen eine Flut neuer Verbindungen eines Absenders hilft nur eine Firewallregel, die der Betreiber selbst einrichtet; eine einzelne Anfrage hält einen Prozess noch bis 0,15 s an ([Messung](#anfrageprüfung-gemessen)). Der Umstieg von `v0.2.1`, der mit verwaltetem Traefik und der mit Tax-CMS und fibu sind samt Rückweg an Installationen geprüft ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)). Nicht verhindert wird, dass ein übernommenes Portal die Datenbank überlastet, solange es läuft, oder die Platte füllt.

| Schritt | Wirkung                                                              |
| ------- | -------------------------------------------------------------------- |
| 5.1     | Keine Verbindung im Webprozess umgeht die Zeilenprüfung (RLS) mehr   |
| 5.2     | Das Portal ist ein eigener Dienst mit eigenen Zugängen und Sitzungen |
| 5.3     | Redis mit Anmeldung, Datennetze ohne Internet, Prozesse begrenzt     |
| 5.4     | Fremde Dateien wertet ein Dienst ohne Zugangsdaten und Internet aus  |
| 5.5     | Neue Passwort-Hashes mit argon2id, alte ersetzt die Anmeldung        |
| 5.6     | Unverändert                                                          |

## Beim Ausrollen beachten

- **Das Portal braucht eine eigene Adresse.** DNS-Eintrag und Zertifikat anlegen, `PORTAL_PUBLIC_URL` setzen, `PORTAL_COOKIE_DOMAIN` leer lassen. Eine bisher gemeinsame Adresse behält die Kanzlei, weil Sicherheitsschlüssel daran hängen. Fehlt die Adresse oder ist Port 3001 belegt (`PORTAL_BIND_PORT`), bricht das Update vor Migration und Containerwechsel ab; nach der Korrektur das Update wiederholen ([Anleitung](../operations/subdomain-trennung.md#umstieg-von-einem-webdienst)).
- **Ausfallzeit:** Kanzlei, Portal, Worker und n8n stehen still, solange Migrationen laufen. Von `main` aus dauerte das Update mit 3.009 Mandanten 131 s, Kanzlei und Portal fehlten rund 60 s ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)); in früheren Proben waren es 40 bis 55 s, unter hoher Last bis 74. Von `v0.2.1` aus dauerte es mit wenigen Testdaten 97 bis 154 s ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)); mit großem Bestand ist es von dort nicht gemessen. Ein unterbrochenes Update setzt derselbe Befehl fort ([Anleitung](../operations/day-2-operations.md#abgebrochene-migration)).
- **Eigener Reverse-Proxy:** Den Eintrag des Portals vor dem Update auf Port 3001 stellen, mit 3000 als Ersatz; diesen danach entfernen. Zeigt er nur auf 3000, sehen Mandanten 404. Ein Proxy im Container muss in die Netze `taxtronik-proxy` und `taxtronik-portal-proxy`.
- **Mandantenkontakte melden sich neu an** und abonnieren ihren Kalender neu. In der Kanzlei muss das, wer während des Updates eine Seite öffnet; alle müssen es einmal, wenn das Update nach `STAFF_COOKIE_DOMAIN` fragt. Das tut nur die alte CLI beim Umstieg im Terminal.
- **`SECRET_BOX_KEY` ist Pflicht.** Fehlt er (Erstinstallation vor `v0.2.1`), erst nach `backup-full` und [zusammen mit dem Update setzen](../operations/secret-rotation.md#zusammen-mit-dem-update-setzen); `doctor --fix` erzeugt ihn nicht.
- **Verwaltetes Traefik** holt beim Update neue Zertifikate mit EC-Schlüssel. Port 80 muss dafür aus dem Internet erreichbar sein, sonst gilt das Update als fehlgeschlagen. Danach spricht es nur noch HTTP/1.1.
- **Neue Schlüssel in `.env`** legen `./taxtronik update`, `deploy` und `doctor --fix` an: `TAXTRONIK_PORTAL_PASSWORD`, `PORTAL_AUTH_SECRET`, `S3_SECRET_KEY_PORTAL`, `REDIS_PASSWORD` und dasselbe mit `_WEB`, `_WORKER`, `_PORTAL` und `_PORTAL_WORKER`. Vor direktem Compose `doctor --fix` ausführen.
- **36 Migrationen.** Zu beachten:
  - `20261230100300` löscht alte n8n-Verbindungstests ohne Kanzlei.
  - `20261231100000` bricht ab, wenn es die Rolle `taxtronik_portal` mit anderen Rechten schon gibt, `20261231325000`, wenn eine alte Angabe aus dem Portal oder ein Protokolleintrag eine unerwartete Form hat. Für beide gibt es [Abfragen vor dem Update](2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update), Nummer 5 und 6, und das Vorgehen im [Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration).
  - `20261231200400`: Beim Update offene Meldungen von Mandanten an das Tax-CMS lassen sich nicht wiederholen. `20261231220000` ff.: Offene Unterschriftscodes gelten nicht mehr.
  - Unerwartete Speicherorte halten das Update nicht auf; `doctor` nennt sie unter `SPEICHERORTE`.
- **Objektspeicher:** Die Namen der Buckets sind fest, unter Compose waren sie es schon bisher; auch der für Sicherungen ist nicht frei wählbar. Interne Dokumente, Personaldokumente und DSGVO-Pakete zieht der Worker danach nach `staff-private` um ([Stand abfragen](../operations/day-2-operations.md#umzug-interner-dateien-interne-ablage-umzug)); eigene Sicherungen darum ergänzen.
- **fibu und Tax-CMS** unterscheiden Zugänge für Kanzlei und Portal. Alle Repositories gemeinsam ausrollen. Bei `external` hinterlegt der Betreiber den Portalzugang dort selbst ([fibu](../operations/fibu-betrieb.md), [Tax-CMS](../operations/tcms-betrieb.md)).
- **Netze ändern sich und heißen anders,** Volumes und Daten bleiben. Postgres, SeaweedFS und ClamAV haben keinen Port auf dem Host mehr. Mit ELSTER einmal `./taxtronik compose --profile elster up -d eric-bridge` ausführen. n8n-Ziele im eigenen Netz brauchen eine Freigabe, Firewall-Regeln nach Docker-Subnetz sind anzupassen ([Anleitung](../operations/day-2-operations.md#update-auf-getrennte-container-netze)).
- **Arbeitsspeicher:** Portal bis 1 GB, `lesedienst` bis 2,5 GB und drei Kerne, `redis-portal` 128 MB, Traefik bis 2 GB statt 512 MB.
- **Reverse-Proxy erneuern:** Traefik startet mit neuen Grenzen neu. Wer die nginx-Vorlage nutzt, übernimmt sie neu. Andere Proxys müssen die Anforderungen in der [Anleitung](../operations/subdomain-trennung.md#2-reverse-proxy) erfüllen.
- **Firewallregel selbst einrichten:** Gegen Verbindungsfluten eines Absenders begrenzt nur die Firewall des Servers. Skript und Einheit für systemd stehen in der [Anleitung](../operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen). Der Assistent setzt sie nicht, `doctor` prüft sie nicht.
- **IPv6:** Das verwaltete Traefik nimmt nur noch IPv4 an; AAAA-Einträge entfernen, `doctor` warnt davor.
- **Alle Personen der Kanzlei einmal mit Passwort anmelden lassen,** ungenutzte Konten deaktivieren: Solange ein aktives Konto einen alten Passwort-Hash hat, dauert jede Passwortanmeldung etwa so lange wie bisher, danach rund eine Drittelsekunde weniger.
- **Rückweg:** nur mit der Datenbank von vor dem Update ([Ablauf](../operations/disaster-recovery.md#92-rollback-über-migrationen-hinweg-letzte-option), [auf `v0.2.1`](../operations/disaster-recovery.md#94-zurück-auf-v021)). Eigenen Proxy auf 3000 zurückstellen. `./taxtronik rollback` legt umgezogene interne Dateien vor dem Wechsel nach `general` zurück; für `v0.2.1` ist das ein eigener Schritt (`./taxtronik werkzeug interne-ablage-zurueck`). Steht SeaweedFS, bricht der Rückweg nach 120 s ab, ohne etwas umzustellen. Beide Rückwege samt erneutem Update sind an Installationen geprüft ([auf 0.3.0](2026-12-31-umstieg-und-rueckweg.md), [auf `v0.2.1`](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)). **Nach `v0.2.1` gehört der Dump, den das Update vor seinen Migrationen angelegt hat, nicht der neueste: `v0.2.1` bemerkt die Verwechslung nicht und läuft auf der Datenbank des neuen Stands.** Vor dem letzten Befehl prüfen, dass 159 Migrationen eingetragen sind. `v0.2.1` räumt Kopien in `staff-private` nicht weg, wenn es die Datei löscht; sie sind von Hand zu löschen.

## Checkliste

### 5.1 Keine Verbindung mit BYPASSRLS im Webprozess (S2)

- [x] **Anmeldung, Sitzung, Passkeys, Protokoll, n8n-Rückruf, Prüflink und Lizenz** kommen ohne sie aus. Was vor der Anmeldung nötig ist, liefern Datenbankfunktionen nur zum genauen Schlüssel. Nachweis: `vor-dem-kanzleikontext.test.ts`, `anmeldung-personal-db.test.ts`, `journal-eigene-transaktion-db.test.ts`, `outbox-je-kanzlei-db.test.ts`, `state-db.test.ts`; Gegenproben rot.
- [x] **Die Verbindung ist entfernt,** auch der Rückfall auf `DATABASE_URL`. Nachweis: `prisma-client-guard.test.ts`, `env-profiles.test.ts`, `portal-compose.test.mjs`.
- [x] **Abweichung vom Plan:** ein statt zwei Releases, weil es dazwischen keines gab.
- [x] **Antwortzeit der Anmeldung (S-09):** Jede Ablehnung kommt jetzt nach 250 bis 500 ms, vorher nach 138,5 (bekanntes Konto) oder 129,3. Nachweis: `staff-login-enumeration.test.ts`. Dauert ein Fehlversuch länger, bleibt der Unterschied messbar. Eine Sitzung zu prüfen dauert 4,7 statt 2,1 ms (unter Last).
- [ ] **Was bleibt:** Wer im Kanzleiprozess Code ausführt, wählt Kanzlei und Person frei und liest zu einer bekannten Adresse den Passwort-Hash. Der Worker und vier Werkzeuge behalten die Verbindung.

### 5.2 Portal als eigener Prozess (S2)

**Prozesse und Umgebung**

- [x] Ein Image, zwei Dienste. `TAXTRONIK_PROZESS` legt die Oberfläche fest, jeder Prozess kennt nur seine Wege und Server-Actions: Kanzlei 227 und 484, Portal 91 und 127. Auch die Schlüssel der Server-Actions sind getrennt. Nachweis: `prozess-routen.test.ts`, `prozess-start.test.ts`, `proxy-prozess.test.ts`, am gebauten Server `check-prozesstrennung.mjs`.
- [x] GwG-Einladung, Unterschrift einer Vollmacht, Lohnformular und Kalenderabo gehören zum Portal, n8n und `/audit-verify` zur Kanzlei. Code des Portals erreicht weder Kanzleianmeldung noch Schlüssel oder Mailversand. Nachweis: `portal-importgrenze.test.ts`.
- [x] **Start:** Jeder Prozess prüft vorher Umgebung, fremde Zugänge und Datenbankrolle und beendet sich bei einem Fehler. Fehlt nur die Datenbank, wartet er. Nachweis: `angriff-portal-fremde-zugaenge.test.ts`, 56 Startproben am gebauten Server.
- [x] **Umfang jeder Anfrage** prüft der Server, bevor Next.js sie liest: höchstens je 200 Suchparameter und Cookies, 2.500 Felder (mit Dateien 50 Felder und Dateien zusammen), 2 MB Text, 20.000 JSON-Einträge, ohne JavaScript 10 MB samt Dateien, keine Inhalte bei GET und HEAD. Nachweis: `anfragepruefung.test.ts`, `anfrageleser-vergleich.test.ts` (vergleicht mit den echten Lesern, einmal 8 Millionen Fälle ohne Abweichung). Je 64 Zeichen eines Feldnamens zählen wie ein Feld. Was die Prüfung nicht verhindert, steht unter [Messung](#anfrageprüfung-gemessen).
- [ ] **Abweichung vom Plan:** Der Schlüssel des Kalenderabos ist vom Sitzungsschlüssel des Portals abgeleitet; dessen Wechsel beendet auch die Abos.

**Datenbank**

- [x] **Die Datenbank führt die Sitzung.** Das Portal nennt nur ein Geheimnis aus dem verschlüsselten Cookie, sie bestimmt daraus Kanzlei und Kontakt. Eine Sitzung endet nach 24 Stunden und sofort bei Abmeldung, Sperre, Adresswechsel und Mandatsende. Nachweis: `portalrolle.test.ts`, `portal-anmeldung-db.test.ts`, `portal-profiles-db.test.ts`; Gegenprobe: 53 Tests rot.
- [x] **Inhalte liest das Portal nur über 38 Sichten** im Schema `portal`, die nur eigene Zeilen zeigen. An Tabellen selbst sieht es 73 Spalten in 28, vor allem Kennungen; 125 von 165 sind ganz zu. Neues ist zu, bis es in `portalrechte.ts` steht. Nachweis: `portalrolle-rechte.test.ts`, `portalrolle-schutz.test.ts`, `portalprozess-akteur.test.ts`.
- [x] **Prüfprotokoll, Löschungen und Ereignisse für n8n** laufen über Funktionen. Uhrzeit, Vorgänger und Hash eines Eintrags berechnet die Datenbank. Nachweis: `kette-in-der-datenbank-db.test.ts`, `audit-record-db.test.ts`, `portal-events-db.test.ts`.
- [x] Die Rolle hat höchstens 15 Verbindungen und eigene Zeitgrenzen: 5 s Warten auf Sperren, 4 s Leerlauf in einer Transaktion, 20 s je Transaktion. Vor der Kanzlei steht an der Prüfkette höchstens eine Transaktion des Portals. `deploy`, `update` und Restore setzen Passwort, Verbindungsgrenze, Einstellungen und Default-Privilegien zurück. Nachweis: `portal-haengt.test.ts`, `angriff-portal-rolle.test.ts`, `restore-security.test.ts` (`packages/db`).

**Uploads**

- [x] Das Portal legt Dateien nur im Bucket `eingang` ab. Der Worker prüft sie auf Viren, setzt die Frist und legt sie am Ziel ab; bis dahin gelten sie überall als ungeprüft. Weist er eine ab, sehen Mandant und Kanzlei das an der Antwort, und die Kanzlei erhält einen Hinweis; die Anforderung bleibt beantwortet. Nachweis: `portal-uploads-db.test.ts`, `upload-abschluss-db.test.ts`, `34-abgewiesene-datei.spec.ts`.
- [x] Dokumente darf das Portal nur lesen. Sicherungen erreicht es nicht, interne Dokumente 31 Minuten nach ihrem Umzug nicht mehr. Nachweis: `s3-zugaenge.ts`, 87 Vorgänge mit fünf Zugängen am echten SeaweedFS, `interne-ablage-umzug-db.test.ts`.

**Wege ohne Anmeldung**

- [x] **Anmeldelink:** Das Portal legt nur einen Auftrag ab, den Link verschickt der Worker. Bekannte und unbekannte Adressen bekommen dieselbe Antwort. Nachweis: `portal-anmeldung-db.test.ts`, `login-link-db.test.ts`, `einladung-db.test.ts` (unter `clients/[id]/contacts`).
- [x] **GwG-Selbstauskunft:** Der Gast arbeitet über Funktionen, die nur mit gültigem Token antworten. Nachweis: `gwg-gastzugang.test.ts`, `gwg-gast-dateien.test.ts`, `gwg-gasteinreichung.test.ts`, `gwg-gast-ausweise.test.ts`, `gast-gleichstand-db.test.ts`.
- [x] **Vollmacht:** Der Worker verschickt den Code, die Datenbank zählt jede Eingabe vor dem Vergleich. Je Link gibt es höchstens zehn Codes und 15 Eingaben. Den Code kann auch die Kanzlei nicht ausrechnen ([Fund](2026-12-29-umbau-etappe-3.md#nachtrag-vom-30-dezember-2026)). Nachweis: `signing-link-db.test.ts`, `poa-signing-code-db.test.ts`, `sign-contact-db.test.ts`.
- [x] **Kalenderabo, Rückfragen, Einstellungen** laufen mit der Portalrolle. Nachweis: `route-db.test.ts` (unter `api/portal/ical`), `rueckfragen-db.test.ts`, `einstellungen-db.test.ts`.

**Dienste und Betrieb**

- [x] **fibu und Tax-CMS** nehmen vom Portal nur Mandantenkontakte an. Vertragssuiten: Tax-CMS 26 von 26, fibu 22 von 22.
- [x] Die CLI legt Schlüssel und Rolle an, prüft Adressen und Ports, stellt die Zugänge beider Dienste um und beim `rollback` zurück. Nachweis: `ops-lib.test.sh` (`test_kanzlei_and_portal_need_different_hosts`, `test_rollback_before_the_split_removes_the_portal_container`).
- [x] **Update von einem auf zwei Webdienste:** Von `main` aus lief es an einer Installation durch, auch nach Abbrüchen und samt Rückweg auf 0.3.0 ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md), Stand `38bb2c935`). Von `v0.2.1` und von `main` mit verwaltetem Traefik ebenso samt Rückweg ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen), Stand `23e17691b`). Tax-CMS und fibu waren dabei aus; mit beiden lief es getrennt, ebenfalls samt Rückweg (Stand `d52b6dd31`).
- [x] Browsersuite: 339 von 339 am Stand `e8a397f36`. Am Zwischenstand `5ec1b295f` waren es 330 von 331. Der rote Test zeigte eine Verklemmung aus dem Umbau, siehe [eigene Checkliste](2026-12-30-verklemmung-portal-upload.md); sie ist behoben.
- [ ] **Nicht ausgeführt:** Caddy, Neustart eines echten Servers, Host-Firewall, externe Zeitstempel, PowerShell-Skripte.
- [x] `doctor --fix` nimmt dieselbe Sperre wie `update`. Läuft ein anderer Vorgang, bricht es nach 3 s ab, `.env` bleibt unverändert. Nachweis: `ops-lib.test.sh` („doctor --fix leaves .env alone while another run is active“), an der echten CLI nachgeprüft.
- [ ] Der Release-Ablauf vergleicht den Vertragsstand der fibu- und Tax-CMS-Images nicht mit der Konsole.

**Was bleibt, wenn der Portalprozess übernommen wird** (ADR 0027, [Threat Model](../assurance/threat-model.md)). Maßstab: Er soll nichts Fremdes lesen oder ändern, keine Nachweise fälschen und nichts hinterlassen, das nach seinem Anhalten weiterwirkt.

- [ ] Er handelt für Kontakte, die sich währenddessen anmelden oder eine Seite aufrufen, und sieht Links und Codes, die sie eingeben. Eine Kennung allein genügt nur noch bei fibu und Tax-CMS.
- [ ] An fremden Vorgängen liest er Kennungen, Beziehungen, teils Status und Fristen ab, keine Namen, Beträge oder Texte. Ein fremdes Dokument liest er nur, wenn er dessen zufälligen Speicherort kennt; ändern oder löschen kann er keines.
- [ ] **Er kann PostgreSQL überlasten, solange er läuft,** etwa mit einer vollen Sperrtabelle, viel Speicher oder stummen Verbindungen. Dafür gibt es in PostgreSQL keine Grenze, die eine Rolle nicht selbst aufheben könnte. Abhilfe: `./taxtronik compose stop portal` ([Anzeichen und Vorgehen](../operations/day-2-operations.md#das-portal-überlastet-die-datenbank)). Wie schnell die Kanzlei danach schreibt, hängt von der laufenden Anweisung ab: in vier nachgestellten Angriffen nach 132 bis 443 ms. Eine Anweisung, die PostgreSQL nicht unterbrechen kann, beendet der Befehl nach fünf Sekunden mit Gewalt; dann waren es 6,5 s. Nachweis: `portal-anhalten-echt.test.mjs`. Ein bloßes `docker stop` genügt nicht: Eine laufende Anweisung hielt ihre Sperre weiter, die Kanzlei erholte sich im Messzeitraum nicht.
- [ ] **Er kann die Platte füllen,** mit Einträgen im Prüfprotokoll, die niemand löschen kann. Gemessen auf einer Platte mit 1 GB: voll nach 29 bis 44 s, danach nahm PostgreSQL keine Anmeldung mehr an. Das Anhalten schafft keinen Platz; nach dem Freigeben arbeitete die Kanzlei ohne Neustart weiter. Für eine Menge je Rolle hat PostgreSQL keine Grenze; so war es schon in `main`. Vorschlag: Warnung bei knappem Platz ([C31](2026-12-30-umbau-entscheidungen.md#c-technik-und-betrieb)).
- [ ] **Er kann einzelne Ausgaben durch sehr viele Einträge verhindern,** auch nach dem Anhalten: den DATEV-Belegexport eines Tages mit mehr als 40.000 Belegen ([B27](2026-12-30-umbau-entscheidungen.md#b-spürbar-für-mitarbeitende-oder-mandanten)) und das Auskunftspaket des betroffenen Kontakts, sobald es größer als 25 MiB wird ([A23](2026-12-30-umbau-entscheidungen.md#a-fachlich-oder-rechtlich-braucht-einen-berufsträger)). Alle Seiten bleiben erreichbar; im Labor mit 100.000 Einträgen je Art endete kein Prozess ([Schlussprüfung](2026-12-29-umbau-etappe-6.md#schlussprüfung)).
- [ ] Er belegt zwei von drei Plätzen im Lesedienst, einer bleibt der Kanzlei. ClamAV erreicht er nicht. Hält er sein Redis an, trifft es nur das Portal.
- [ ] Er kommt ins Internet; der Code beider Oberflächen liegt im Container.

### 5.3 Redis-Zugang, ausgehender Verkehr, Prozessgrenzen

- [x] **Redis der Kanzlei:** Zugänge `web`, `worker` und `betrieb` (Sitzungswiderruf, Healthcheck), der Standardnutzer ist aus. Nachweis: `redis-zugaenge-compose.test.mjs`, `redis-zugang.redis.test.ts`, `queue-bestand.redis.test.ts`.
- [x] **Eigenes Redis des Portals,** ohne dauerhafte Daten: seine Anfragegrenzen und Schalter, die Läufe des Workers anstoßen. Fällt es aus, holt der Worker Offenes im Minutentakt nach. Nachweis: `angriff-portal-warteschlangen.test.ts` gegen echtes Redis.
- [x] **Neustart und Dauerbetrieb:** Aufträge überstehen den Neustart von Redis, der Healthcheck hinterlässt keine Prozesse mehr. Beides waren Fehler aus dieser Etappe. Nachweis: `redis-neustart.test.mjs`, `redis-prozesse.test.mjs`, Dauerlauf über 879 s mit 8 bis 11 statt 252 bis 256 Prozessen.
- [x] Redis, Web-App, Portal und Worker wechseln gemeinsam. Nachweis: `ops-lib.test.sh` (`test_redis_changes_only_together_with_the_writers`).
- [x] **Netze:** Daten, n8n und Dienste liegen in internen Netzen. Das Portal hat für jedes Ziel ein eigenes und erreicht Kanzlei, n8n, ClamAV und das Redis der Kanzlei nicht. Nachweis: `netztrennung-compose.test.mjs`. `doctor` meldet fremde Container im Datennetz (`DATENNETZ`) und geöffnete interne Netze (`NETZ_INTERN`).
- [x] **Prozessgrenzen:** 256 je Container, Postgres 512, Lesedienst 128. Höchster Messwert: Postgres 121, sonst 38. Nicht gemessen: Portal, Traefik, Signal, eric-bridge, Tax-CMS, fibu.
- [ ] **Kein Filter nach Zieladresse.** Kanzlei, Portal, Worker und n8n kommen ins Internet. Die Beispielregeln in den [Betriebsunterlagen](../operations/day-2-operations.md#ausgehender-verkehr) sind nicht ausprobiert.
- [ ] Der Server selbst bleibt aus internen Netzen erreichbar; andere Dienste dort gehören hinter die Firewall. Verbindungen ohne vollständige Anfrage begrenzt nur sie. Caddy zählt gleichzeitige Anfragen nicht: Dahinter kann ein einzelner Absender das Portal für alle anhalten. Caddy ist nur gelesen, die nginx-Vorlage ohne Last geprüft.
- [x] Die Unterlagen nennen Compose ab 2.24.4, vorher 2.22: Erst diese Fassung kennt `!override`. Belegt an der Quelle von Compose, gelaufen ist nur 5.8.1.
- [ ] `ioredis` 6 aus [BullMQ 6](2026-12-23-bullmq-6.md) bleibt offen.

### 5.4 Lesedienst für fremde Dateien (S4)

- [x] Web-App und Worker werten hochgeladene PDF, DOCX und XLSX und eingehende Mails nicht mehr selbst aus. Ausnahmen nennt ADR 0024. Nachweis: `parser-grenze.test.ts`, `dateien.test.ts`, `read-xlsx.test.ts`, `xml.test.ts`.
- [x] Der Dienst hat keine Werte aus `.env`, keine Volumes, keinen Port und ein schreibgeschütztes Dateisystem. Je Datei läuft ein eigener Prozess mit Grenzen für Zeit und Speicher, höchstens drei zugleich und zwei je Netz. Nachweis: `lesedienst-compose.test.mjs`, `grenzen.test.ts`, `test_doctor_checks_isolation_of_the_running_lesedienst`.
- [x] **Fällt er aus, liest niemand ersatzweise.** Die Datei gilt als nicht gelesen, und die Oberfläche sagt das. Der Postfachabruf hält an und holt die Nachricht später nach. `deploy` und `update` verlangen einen gesunden Lesedienst (`test_smoke_health_requires_a_healthy_lesedienst`).
- [ ] Der Dienst verlangt keine Anmeldung. Ein übernommener Leseprozess könnte gleichzeitig gelesene Dateien sehen (ADR 0024).
- [ ] Beim Hochladen einer GwG-PDF steht ein Ausfall nur im Protokoll; ihre Seiten zählt der nächtliche Nachtrag.

### 5.5 Passwort-Hashes mit argon2id

- [x] Neue Hashes: argon2id mit 46 MiB Speicher, einem Durchlauf und einer Spur, gerechnet außerhalb des Hauptthreads. Nachweis: `password-hash.test.ts`, `password-hash-main-thread.test.ts`.
- [x] Ein alter Hash wird ersetzt, sobald das Passwort bestätigt ist (`auth.password_hash.renew`). Sitzungen bleiben, Backup-Codes gelten bis zum Verbrauch. Nachweis: `password-hash-renewal-db.test.ts`.
- [x] Der Passwortschritt dauert rund 115 ms, solange alte Hashes bestehen rund 460 (Median, unter Last, ADR 0025).
- [x] **Abweichung vom Plan:** ein statt zwei Releases, weil ein Rollback die alte Datenbank samt alter Hashes zurückspielt.
- [ ] Der Plan nannte 31 bis 62 ms je Vergleich, gemessen sind 139 unter Last. Ein Wert ohne Last fehlt.

### 5.6 FIDO-Attestation vereinfachen (S7)

- [ ] **Nicht umgesetzt,** die [Entscheidung](#entscheidungen-der-kanzlei) fehlt.

## Prüfläufe

Lokal mit den Befehlen aus `ci.yml`, je Job in einem eigenen Docker-Daemon. **Alle 14 Jobs sind am Endstand `7d880eb97` grün,** jeder im ersten Anlauf. Für diesen Stand gilt die Tabelle, wo nichts anderes steht. Frühere Läufe stehen im [Bericht zu Etappe 6](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

| Prüfung                                                             | Ergebnis                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Datenbanktests `packages/db`, Web, Worker, Evidence, Mail           | grün; 2.769, 2.717, 421, 133 und 25                                                             |
| Unit-Tests, Typprüfung, `pnpm lint`, `pnpm docs:check`              | grün; 11.716 Web, 783 Worker, 178 Storage                                                       |
| Fachkatalog-Prüfungen                                               | grün; 98 Regeln, 404 Ausnahmen                                                                  |
| Tests gegen echtes Redis und echten Objektspeicher                  | grün; 87 Vorgänge am Objektspeicher                                                             |
| Job `ops` mit den Compose-Prüfungen, shellcheck                     | grün                                                                                            |
| Trennung am gebauten Server (`check-prozesstrennung.mjs`)           | grün                                                                                            |
| Job `e2e-paranoid` mit getrennten Diensten und Lesedienst           | grün; 339 von 339                                                                               |
| Vertragssuiten gegen fibu und Tax-CMS                               | grün; 26 Tax-CMS, 22 fibu                                                                       |
| Release-Smoke mit frisch gebauten Images                            | grün (lokaler Release-Lauf)                                                                     |
| Update einer bestehenden Installation von einem auf zwei Webdienste | von `main` grün, mit Traefik `7d880eb97`, mit nginx `38bb2c935`; von `v0.2.1` grün, `23e17691b` |

## Prüfung gegen Angriffe

Am 30. Dezember 2026 griffen getrennte Läufe den zusammengeführten Stand an, weitere prüften die Behebungen in zwei Runden nach. Grenzen aus ADR 0027 zählen nicht als Befund. Die Tabellen nennen das Wesentliche; die Tests `angriff-…` waren vor der Behebung rot.

**Von außen über HTTP:** 1 hoch, 5 mittel, 5 niedrig

| Befund und Ursache                                           | Behebung             | Nachweis                                |
| ------------------------------------------------------------ | -------------------- | --------------------------------------- |
| Hoch: Viele Felder je Anfrage hielten das Portal bis 48 s an | Vor Next.js begrenzt | `angriff-portal-viele-felder.test.ts`   |
| Mittel: Mit falschen Zugängen lief ein Prozess weiter        | Er beendet sich      | `angriff-portal-start-umgebung.test.ts` |
| Mittel: Sechs offene Verbindungen sperrten große Uploads     | Zwei je Absender     | `angriff-portal-traefik.test.mjs`       |

**Übernommenes Portal:** Datenbank 6 hoch, 6 mittel, 3 niedrig; Redis, Speicher und Dienste 5 hoch, 2 mittel, 2 niedrig

| Befund und Ursache                                        | Behebung           | Nachweis                                 |
| --------------------------------------------------------- | ------------------ | ---------------------------------------- |
| Hoch: Es nannte den Kontakt selbst, handelte so für jeden | Sitzung, Sichten   | `angriff-portal-auskunft.test.ts`        |
| Hoch: Über fremde Speicherorte kam es an interne Dateien  | Ort geprüft        | `angriff-portal-fremde-datei-db.test.ts` |
| Hoch: Tabellensperren hielten die Kanzlei an              | Rechte entzogen    | `angriff-portal-sperren.test.ts`         |
| Hoch: Es belegte alle Verbindungen, brach Sicherungen ab  | Grenze, Rechte     | `angriff-portal-rolle.test.ts`           |
| Mittel: Seine Einträge zählten als zweites Augenpaar      | Nur Personal zählt | `angriff-portal-vieraugen-db.test.ts`    |
| Mittel: Es erklärte eigene Dateien für virenfrei          | Nur der Worker     | `angriff-portal-spalten.test.ts`         |
| Hoch: Im gemeinsamen Redis löschte es fremde Aufträge     | Eigenes Redis      | `angriff-portal-redis.test.ts`           |
| Hoch: Es löschte Dokumente oder sperrte sie bis 2125      | Bucket `eingang`   | `angriff-portal-buckets.test.ts`         |
| Mittel: Es konnte den Virenscanner beenden                | Kein Zugang mehr   | `netztrennung-compose.test.mjs`          |

**Umstieg, Rückweg, Ausfall:** 4 hoch, 2 mittel, 5 niedrig; **Zusammenführung:** 1 hoch, 2 mittel, 4 niedrig

| Befund und Ursache                                       | Behebung             | Nachweis                                      |
| -------------------------------------------------------- | -------------------- | --------------------------------------------- |
| Hoch: Das Update brach am Netzwechsel ab, blieb stecken  | Neue Netznamen       | `netztrennung-compose.test.mjs`               |
| Hoch: Migrationen verklemmten sich mit laufender Kanzlei | Dienste stehen still | `ops-lib.test.sh`                             |
| Hoch, älter: Ohne Datenbank blieb die Kanzlei bei 500    | Sie wartet           | `angriff-portal-start-ohne-datenbank.test.ts` |
| Hoch: Der Restore-Probe fehlte ein Recht                 | Ohne es möglich      | CI-Job `restore`                              |

**Erste Nachprüfung:** 4 hoch, 8 mittel, 8 niedrig, dazu ein halb behobener hoher Befund zur Prüfkette

- [ ] Hoch: Mit anderem Inhaltstyp umging eine Anfrage die JSON-Grenze. Mittel: Viele offene Anfragen beendeten Portal oder Traefik. Diese Wege sind zu (`anfragepruefung.test.ts`, `traefik-echt.test.mjs`). Offen ist, was die [Messung](#anfrageprüfung-gemessen) noch nennt.
- [x] Hoch, älter: Eine Anfrage ohne Anmeldung beendete Kanzlei oder Portal, weil ein Schlüssel von Next.js im Image stand. Die Vorschau ist abgeschaltet, im Image steht keiner mehr. Nachweis: `prozess-routen.test.ts`, `check-prozesstrennung.mjs`; am gebauten Image 0 Neustarts, vorher je 2. An einer Installation 770 ungewöhnliche Anfragen an beide Dienste, kein Neustart ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)).
- [x] Hoch: Ein sehr großer Eintrag machte das Prüfprotokoll unprüfbar, ein tief verschachtelter störte die Prüfung. Größe und Tiefe sind begrenzt. Nachweis: `portalzeilen-groesse.test.ts`, `portalangaben-form.test.ts`.
- [x] Hoch: Mehrere Verbindungen hielten die Prüfkette auf. Bei 15 Verbindungen zu je einer Sekunde gelangen der Kanzlei jetzt 61 Einträge und scheiterte keiner, vorher gelangen 3 und scheiterten 9. Nachweis: `angriff-portal-sperren.test.ts`, Messung am gemischten Stand.
- [x] Hoch: Interne Dateien fehlten nach dem Rückweg. Mittel: Drei unlesbare hielten den Umzug an. `rollback` legt sie zurück, der Umzug geht an fehlenden vorbei, `doctor` nennt die Zahl (`INTERNE_ABLAGE`). Nachweis: `interne-ablage-umzug-db.test.ts`, `ops-lib.test.sh` (`test_rollback_legt_interne_dateien_zurueck`), im Labor 8 Dateien nach jedem Schritt bytegleich.
- [x] Mittel: Das Portal sperrte Mandanten anderer Kanzleien, meldete sich an `template1` an und ließ den Rollenabgleich scheitern. Nachweis: `angriff-portal-ohne-sitzung.test.ts`, `angriff-portal-rolle.test.ts`; Abgleich während einer Passwortschleife 5 von 5 gelungen, vorher 0 von 5.
- [ ] Mittel, **nicht verhindert:** Stumme Verbindungen belegen alle Plätze der Datenbank, solange das Portal läuft ([Grenze](#52-portal-als-eigener-prozess-s2)).
- [x] Mittel: Alle IPv6-Absender zählten als einer. Das verwaltete Traefik nimmt nur IPv4 an, die nginx-Vorlage zählt je /64. Nachweis: `traefik-echt.test.mjs`; die Zählung der Vorlage ist nur gelesen.
- [x] Niedrig: Dokumente einer Analyse ohne Mandant sieht nur die Leitung, unabhängig von anderen Mandanten. Nachweis: `kennungslisten.test.ts`. Die übrigen niedrigen Befunde sind behoben und nachgeprüft.

**Zweite Nachprüfung:** 5 hoch, 8 mittel, 7 niedrig. Drei davon (zwei hoch, einer mittel) betreffen laufende Überlast der Datenbank; sie bleibt möglich, die Abhilfe steht oben.

| Befund und Ursache                                                        | Behebung                        | Nachweis                            |
| ------------------------------------------------------------------------- | ------------------------------- | ----------------------------------- |
| Hoch: Default-Privilegien des Portals machten Sicherungen unbrauchbar     | Abgleich und Restore entfernen  | `angriff-portal-rolle.test.ts`      |
| Hoch, ohne Angriff: Redis nach 20 Minuten „unhealthy“, `deploy` scheitert | `init` holt Prozesse ab         | `redis-prozesse.test.mjs`           |
| Mittel: Redis verlor beim Neustart fast alle Aufträge                     | Standardnutzer aus, mit Rechten | `redis-neustart.test.mjs`           |
| Mittel: Abgewiesene Datei galt als beantwortet, niemand erfuhr davon      | Stand an der Antwort, Hinweis   | `34-abgewiesene-datei.spec.ts`      |
| Mittel: Überlange Angaben brachen den Export des Protokolls               | Höchstens 500 Zeichen           | `portal-eintrag-groesse-db.test.ts` |
| Niedrig: Nach dem Rückweg blieben gelöschte Dateien im Speicher           | Versionierung ausgesetzt        | `seaweedfs-rueckweg.test.mjs`       |
| Niedrig: Kontakte datierten eine Einwilligung vor                         | Zeit setzt die Datenbank        | `angriff-portal-spalten.test.ts`    |
| Niedrig: Formulargrenze in Zeichen, Zeilengrenze in Bytes                 | Bytes zählen                    | `portal-schreibwege-db.test.ts`     |

- [x] Übrige niedrige: Die Kopie für den Restore-Selbsttest entsteht gesperrt, Prisma wartet nach Strg+C nicht mehr auf eine Eingabe und sendet nichts nach außen, Migrationen, die nur löschen, werden nach einem Abbruch richtig erkannt (451 Migrationen einzeln geprüft). Ein weiterer betraf die Aufsicht über das Portal, die es nicht mehr gibt.
- [ ] **Anfrageprüfung,** 1 hoch und 4 mittel (gehaltene Inhalte, UTF-16-Felder, nicht abgeholte Downloads, endlose Kopfzeilen, hängender Virenscanner): neu gebaut. Nachweis zu diesen Fällen: `angriff-gehaltener-inhalt.test.ts`, `angriff-feldzeichensatz.test.ts`, `traefik-echt.test.mjs`. Die Prüfungen danach fanden weitere Wege, siehe unten; dort steht auch, was offen ist.

**Schlussprüfung:** Vier Läufe am Stand `c81125806` fanden neun weitere Punkte und die volle Platte. Diese Etappe betreffen das Anhalten des Portals, große Texte aus dem Portal, eine erfundene Einwilligung, der Rückweg auf 0.3.0, `backup-full` bei angehaltenem Portal und die Anzeige einer abgewiesenen Antwort. Alle sind im Stand `23e17691b` behoben, ebenso die Punkte der Nachprüfung. Ursache, Weg und Nachweis stehen im [Bericht zu Etappe 6](2026-12-29-umbau-etappe-6.md#schlussprüfung).

### Anfrageprüfung, gemessen

Drei unabhängige Runden, ein Absender mit 1.000 Verbindungen und 10 MB/s hinter dem Traefik der Auslieferung. Die erste (`4f1e96dde`) verfehlte alle Ziele, auch nach der zweiten (`c24312933`) war keines ganz erreicht, obwohl die Umsetzung Ziele schon als erreicht gemeldet hatte. Die dritte lief am Stand `e752cf883`. Danach wurden die beiden letzten Wege behoben und von einem weiteren Prüfer angegriffen (`18870ac7a` und `87db80cb2`):

| Ziel                                                  | Erste Runde                             | Heute                                                                                                                                                                                            |
| ----------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kein Prozess endet                                    | Traefik endet wegen Speichermangel      | **erreicht:** kein Neustart; Traefik höchstens 186 MB, Portal 574 MB, Kanzlei 786 MB (dritte Runde)                                                                                              |
| Eine Anfrage hält höchstens 100 ms auf                | bis 544 ms                              | **knapp verfehlt:** 31 von 1.200 Anfragen mit 26 MB lagen darüber, höchstens 148 ms; vor der Behebung bis 643                                                                                    |
| Andere warten höchstens 5 s                           | bis 27,7 s                              | **nur mit Firewallregel erreicht:** bei einer Flut neuer Verbindungen ohne sie bis 37 s auf vier, 36 auf acht und 5,4 auf 16 Kernen, mit ihr 24 bis 44 ms; bei anderen Angriffen höchstens 4,8 s |
| Ein hängender Hilfsdienst trifft nur, wer ihn braucht | andere Uploads mindestens 75 s gesperrt | **in einem Fall verfehlt:** Steht der Object Store, wartet ein fremder Import einmalig rund 10 s; er scheitert nicht                                                                             |

Ursache, Behebung und Test je Befund stehen in der [Checkliste](2026-12-30-ueberlast-durch-einen-absender.md). Kurz:

- [x] **Hoch: Ein unsichtbares Zeichen (BOM) am Anfang eines Feldnamens** umging die Grenze für JSON. Feldnamen sind jetzt druckbares ASCII. Nachweis: `angriff-feldname-bom.test.ts`, unverändert vom Prüfer übernommen.
- [x] **Hoch: Abgebrochene Anfragen zählten nicht.** Je Absender gelten jetzt zusätzlich 200 Anfragen je Sekunde. Nachweis: `traefik-echt.test.mjs`, `nginx-template.test.mjs`.
- [x] **Hoch: Ein Absender beendete Traefik über HTTP/2.** Es ist abgeschaltet; je Verbindung beantwortet Traefik höchstens 30 Anfragen. Nachweis: `traefik-echt.test.mjs`.
- [x] **Hoch: Die Grenze gilt je Route,** zusammen waren mehr als 30 Plätze möglich. Der Server beginnt jetzt eine Anfrage nach der anderen, in der Reihenfolge ihrer Ankunft. Nachweis: `anfragepruefung.test.ts`; mit drei Routen zugleich warteten andere höchstens 3,4 s.
- [x] **Mittel: Formulare mit vielen Dateien** hielten einen Prozess über 100 ms an. Sie haben jetzt höchstens 50 Felder und Dateien. Nachweis: `anfragepruefung.test.ts`.
- [x] **Mittel: Hängender Objektspeicher oder Virenscanner.** Kanzlei und Portal geben nach 5 Sekunden ohne Fortschritt auf, der Worker wartet weiter 30. Nachweis: `s3-timeouts.test.ts`, `lazy-config.test.ts`.
- [x] Niedrig: Eine Addison-Datei nahe der Grenze wurde ohne Erklärung abgelehnt. Die Grenze liegt jetzt bei 1 Million Zeichen, die Oberfläche nennt sie. Nachweis: `import-form.test.tsx`.
- [x] **Hoch: Teure Handschläge, langer `User-Agent` und Text statt Objekt an einer offenen Aktion** aus der zweiten Runde. Traefik nutzt EC-Schlüssel, ab 1.000 Zeichen `User-Agent` antwortet die App mit 431. Nachweis: `angriff-traefik-schluessel.test.mjs`, `angriff-user-agent.test.ts`, `angriff-upload-argument.test.ts`.
- [x] **Hoch: Inhalt, der der Trennzeile ähnelt.** Schon 5 MB genügten, ohne Anmeldung, und hielten einen Prozess bis 643 ms an. Ursache: Busboy sucht die Trennzeile im Inhalt, und der Absender wählt sie. Jetzt setzt der Server eine eigene ein, die der Absender nicht kennt; Trennzeilen unter 30 Zeichen lehnt er ab. Kein Browser und kein geprüftes Programm sendet kürzere. Nachweis: `angriff-trennzeile.test.ts`, Angriffe an der gebauten Anwendung (`18870ac7a`, `87db80cb2`).
- [x] **Hoch: Viele lange Feldnamen.** 2 MB mit 2.400 Feldern zu je 800 Zeichen hielten einen Prozess ohne Anmeldung 316 bis 346 ms an, höchstens 368. Gefunden erst bei der letzten Prüfung. Je 64 Zeichen eines Namens zählen jetzt wie ein Feld, die Anfrage endet mit 413. Nachweis: `anfragepruefung.test.ts`, vorher rot.
- [x] Eigener Fehler der Anfrageprüfung: Sie hielt Uploads bis zum Ende der Antwort fest, 84 statt 4 MB bei 20 Uploads zu 4 MB. Nachweis: `angriff-gehaltener-inhalt.test.ts`.
- [ ] **Hoch: Flut neuer Verbindungen.** Dagegen hilft nur die Firewallregel in der [Betriebsdoku](../operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen): je Adresse 100 neue Verbindungen je Sekunde und 500 offene. **Der Betreiber muss sie selbst einrichten.** Grund für den offenen Punkt: Sie ist im Container geprüft, nicht auf einem Server und nicht neben `ufw` oder `firewalld`. Ausstehend: Probe dort und die Entscheidung, ob der Assistent sie setzt ([C36](2026-12-30-umbau-entscheidungen.md#c-technik-und-betrieb)).
- [ ] Niedrig: Die Zeile für IPv6 im Skript wirkt beim ausgelieferten Traefik nicht, weil er nur IPv4 annimmt. Wer die Ports selbst auf `[::]` legt, ist ungeschützt: 800 von 800 Verbindungen kamen durch. Ausstehend: Regel für diesen Fall oder Hinweis im Skript.
- [ ] **Mittel: 100 ms bleiben knapp verfehlt.** Blöcke aus je einem Zeichen lagen in der letzten Prüfung je Lauf bei 3 bis 30 % der Anfragen darüber, höchstens 130 ms, 2.470 Felder mit 63 Zeichen je Name in 6 von 60, höchstens 108. Ausstehend: Entscheidung, ob das genügt.
- [ ] Niedrig: Stücke zu je einem Byte halten einen Prozess an, wenn sie ihn so erreichen: 1 MB im Median 548 ms, 10 MB höchstens 739. Durch Traefik war es nicht messbar. Die Anforderungen an eigene Proxys nennen den Fall. Ausstehend: Probe mit nginx.
- [ ] Mittel: Der fremde Import bei stehendem Object Store. Ausstehend: Entscheidung, ob das genügt.
- [ ] **Nicht gemessen:** Caddy und viele Absender zugleich. Die nginx-Vorlage hielt unter Last stand: andere warteten höchstens 0,6 s, bei der Flut neuer Verbindungen 5,2.
- [ ] Braucht der Object Store länger als 5 s je Antwort, scheitert jeder Upload ([C33](2026-12-30-umbau-entscheidungen.md#c-technik-und-betrieb)).

Browsersuite, Datenbanktests, `ops` und Bau der Images sind mit diesen Änderungen am Endstand grün ([Prüfläufe](#prüfläufe)); die Messungen in der Tabelle sind dort nicht wiederholt. Uploads von 25 MB gelingen auch über eine langsame Leitung (90 KB/s, 293 s bei einer Frist von 360 s).

## Gegenprüfung

Während der Umsetzung behoben, jeder Test ist ohne die Korrektur rot:

- [x] **Hoch, 5.2:** Der Prüflink führte unter der Portaladresse jede Kanzlei-Action aus, auch die Anmeldung. Er nimmt nur noch Lesezugriffe an. Nachweis: `proxy-prozess.test.ts`.
- [x] **Hoch, Betriebs-CLI:** Drei Fehler beim Umstellen der Dienstzugänge. Nachweis: `ops-fibu.test.sh`, `ops-tcms.test.sh`.
- [x] **Hoch, 5.5:** Ein übergroßes Passwort beendete die ganze Web-App, ohne Anmeldung und schon vor dem Umbau. Eingaben über 4.096 Zeichen gelten jetzt als falsch. Nachweis: `password-hash-pool.test.ts`, nicht über HTTP nachgestellt.
- [x] **Mittel, 5.5:** Ein Tippfehler hinter dem 72. Byte wurde zum neuen Passwort, weil bcrypt nur 72 Byte auswertet. Solche Passwörter behalten ihren alten Hash. Nachweis: `password-hash-renewal-db.test.ts`.
- [x] **Mittel, 5.2:** Sieben Schreibweisen umgingen die Importprüfung des Portals. Nachweis: `portal-importgrenze.test.ts`. **Niedrig, 5.4:** Ausgelastet meldete der Lesedienst fälschlich eine Störung. Nachweis: `grenzen.test.ts`.
- [ ] Niedrig, 5.5: Ein gespeicherter Hash darf bei der Prüfung bis rund 10 GB Speicher verlangen. Schreiben kann ihn nur, wer Personalkonten in der Datenbank ändert.

## Entscheidungen der Kanzlei

Alle Punkte gelten so im Code und warten auf Bestätigung.

- [ ] **Portal mit eigener Adresse** (ADR 0027). Jetzt: Pflicht. Alternative: ein gemeinsamer Dienst mit der Rolle der Kanzlei.
- [ ] **Portalsitzung.** Jetzt: 24 Stunden ab Anmeldung. Alternative: länger, auch für gestohlene Cookies.
- [ ] **Laufende Virenprüfung.** Jetzt: Mandantenpost und Formulare gehen sofort ab, Lohnabgaben und GwG-Selbstauskunft erst danach; eine blockierte Datei sieht der Mandant mit Namen, in der Selbstauskunft ohne. Alternative: überall warten oder nirgends; ohne Namen.
- [ ] **Hinweis auf eine abgewiesene Datei.** Jetzt: ohne Dateinamen, bei Anforderungen und Formularen an dieselben Personen wie der Hinweis auf die Antwort, bei Mandantenpost ohne zugewiesene Person an Berufsträger und Hauptbearbeiter, auch ohne Recht auf das Postfach. Alternative: mit Namen, den aber der Mandant bestimmt.
- [ ] **Vor der Einreichung zurückgezogene Dateien der Selbstauskunft.** Jetzt: Der Worker löscht sie trotz GwG-Sperre. Alternative: Sie bleiben bis zum Fristende.
- [ ] **Migrationen.** Jetzt: bei stehenden Diensten. Alternative: im Betrieb, dann kann das Update abbrechen.
- [ ] **Grenzen je Absender.** Jetzt: zugleich 30 Seiten, 30 Anfragen an `/api/`, 100 Skripte und zwei Uploads, dazu 200 Anfragen je Sekunde; Traefik nur über IPv4 und HTTP/1.1. 20 Personen hinter einem Anschluss luden ohne Ablehnung, bei 40 gab es einzelne. Alternative: höhere Werte, dann warten andere bei einem Angriff länger; IPv6 nur mit eigenem nginx. Gegen eine Flut neuer Verbindungen hilft nur eine Firewallregel, die der Betreiber einrichtet ([C36](2026-12-30-umbau-entscheidungen.md#c-technik-und-betrieb)).
- [ ] **Restore.** Jetzt: Nur angehaltene Anmeldelinks der Kanzlei erzeugen einen Hinweis. Alternative: auch selbst angeforderte.
- [ ] **Virenscanner und Lesedienst.** Jetzt: Den Virenscanner erreichen nur Kanzlei und Worker, einen Fund erfährt der Mandant erst nach Sekunden. Den Lesedienst teilen sich beide, je Netz höchstens zwei von drei Plätzen. Alternative: je eine eigene Instanz, beim Scanner mit 2 bis 3 GB mehr Speicher.
- [ ] **Falsch eingestellter Proxy.** Jetzt: Mit `TRUST_PROXY_REQUIRED=true` gilt das Update als gescheitert. Alternative: nur warnen.
- [ ] **Anmeldelink.** Jetzt: Eine Anforderung verfällt nach 15 Minuten, ein abgebrochener Versand läuft nach fünf erneut (zwei Links möglich), ohne Client-IP höchstens 100 Links in 15 Minuten. Alternative: andere Werte.
- [ ] **Vollmachtscode lässt sich nicht versenden.** Jetzt: Den Fehler sieht nur, wer unterschreiben soll. Nimmt der Mailserver die Nachricht an, gilt der Code als gesendet. Alternative: Hinweis an die Kanzlei.
- [ ] **Ersetzte GwG-Einladung.** Jetzt: Der alte Link meldet nur „Einladung ungültig“. Alternative: Hinweis auf den neueren.
- [ ] **Alter n8n-Rückruf** (`/api/n8n/research-result`). Jetzt: entfernt. Alternative: wieder anbieten.
- [ ] **Ausgehender Verkehr** (ADR 0019). Jetzt: kein Filter nach Zieladresse. Alternative: filternder Proxy oder Aufrufe nur im Worker.
- [ ] **Grenzen des Lesedienstes** (ADR 0024). Jetzt: drei Dateien zugleich, höchstens zwei je Netz, 26 MiB je Datei (Belege 52), 200 Seiten je Beleg, 50 Anhänge je Mail, 10.000 Zeilen je BWA. Alternative: höhere Werte und mehr Speicher.
- [ ] **Absturz beim Lesen.** Jetzt: Die Mail bleibt „nicht lesbar“, das Postfach läuft weiter. Alternative: erneut versuchen, dann hält sie den Abruf auf.
- [ ] **Ausfall des Lesedienstes.** Jetzt: `doctor`, Integrationsseite und Alarm-Mail melden ihn. Alternative: Die Anwendung gilt als nicht bereit.
- [ ] **argon2id** (ADR 0025). Jetzt: 46 MiB, ein Durchlauf. Alternative: 64 MiB, drei Durchläufe, vier Spuren, so teuer wie bcrypt.
- [ ] **Kein erzwungener Passwortwechsel.** Jetzt: Konten, die sich nie mit Passwort anmelden, halten die Passwortanmeldung aller so langsam wie bisher. Nachtrag vom 31. Dezember 2026: keine Entscheidung nötig. Eine Aufforderung zum Wechsel erreicht diese Konten nicht; Abhilfe ist, sie zu deaktivieren oder ihr Passwort neu setzen zu lassen.
- [ ] **Nachweis des FIDO-Schlüsselmodells (5.6).** Jetzt: Er bleibt, für eine standardmäßig ausgeschaltete Anmeldeart. Alternative: entfernen, das spart rund 2.040 Zeilen (vor dem Umbau 2.068).

## Übernommene offene Punkte

- [x] S4 und die Obergrenze für BWA-Mappen aus [Etappe 1](2026-12-28-umbau-etappe-1.md#übernommene-offene-punkte): erledigt mit 5.4.
- [ ] Aus [Etappe 2](2026-12-28-umbau-etappe-2.md#24-zugänge-zum-objektspeicher-s1-sp-06): Die Kanzlei darf die GwG-Sperre für die bestätigte Vernichtung weiter aufheben, der Worker Sicherungen löschen. Dagegen hilft nur eine Kopie außerhalb des Hosts.
- [ ] Fachliche Freigabe: Alle Regeln sind ungeprüft.
