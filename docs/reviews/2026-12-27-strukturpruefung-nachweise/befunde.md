# Befunde der Strukturprüfung

Einzelbefunde zur [Strukturprüfung vom 27. Dezember 2026](../2026-12-27-strukturpruefung-und-umbauplan.md), Stand `59478241`.
fibu am Stand `517d640` und tcms am Stand `2467b23` nur gelesen; fibu gilt bis zum ausstehenden PR als vorläufig.

Jeder Befund wurde von einem zweiten Prüfgang nachgeprüft. „Gültige Aussage“ gibt den Stand nach dieser Gegenprüfung wieder,
„Zur Umsetzung“ deren Urteil über den Vorschlag. Beide Prüfgänge führten KI-Werkzeuge aus. Laufzeiten aus der Datenbank stammen aus
PGlite (PostgreSQL 17.5 als WebAssembly) und gelten nur als Verhältnis.

## Dienste und Verträge

### D1

**Strikte Antwortschemas machen jede Ergänzung im Dienst zum Bruch, und niemand prüft die Vertragsversion**

Teilweise bestätigt.

**Gültige Aussage.** 13 von 25 Vertragsübergängen hätten einen älteren Client gebrochen. Von 110 betroffenen Antworten waren 93 (85 %) reine Zusatzfelder. Health wird aufgerufen, aber keine Seite vergleicht die Vertragsversion, und tcms hat keinen CI-Vertragstest. Im Modus managed bindet der Release-Pin beide Seiten zusammen. Das Problem trifft den Modus external und das Zeitfenster während eines Updates. Beide Pin-Dateien sind leer, also ist noch kein Release mit verankertem Dienst betroffen.

**Stellen.**

- `packages/tcms-client/src/antwort.ts:195` und :208 (Abweichung wird TcmsProtokollFehler SCHEMA); fibu gleich in `packages/fibu-client/src/antwort.ts:268` und :294
- 823 Zeilen mit .strict() oder strictObject in `packages/tcms-contract/src` und `packages/fibu-contract/src`
- tcms-contract ist auf 84fc031 gepinnt, tcms steht auf 2467b23 (141 Commits weiter). Sechs Antworten passen nicht mehr: kontextLesen (feststellungen[].vertraulichAktuell), arbeitskorbLesen (neuer Enum-Wert EREIGNIS_VERWERFEN), durchfuehrungLesen (letzte[].entfernt), feststellungenLesen, feststellungLesen (wuerdigungMerkmal), ereignisLesen (folgen[].neubewertet). kontextLesen wird von 14 Seiten unter clients/[id]/tcms gelesen
- health liefert version, aber keine App ruft client.health() für fibu oder tcms auf (grep). `scripts/release/verify-tcms-pins.sh` und verify-fibu-pins.sh prüfen Digest und Versionslabel, nicht den Commit aus VENDOR.json
- `.forgejo/workflows/ci.yml:1695` (Job fibu-vertrag gegen den echten Dienst). Für tcms läuft `packages/tcms-client/src/__tests__/vertrag.contract.test.ts` nur mit TCMS_CONTRACT_TESTS=1 (Zeile 53), und kein Workflow setzt das

**Zur Umsetzung.** Der Versionsvergleich trägt und ist der einfachste erste Schritt: Vertragscommit in health, geprüft von doctor und Verbindungsprüfung. HealthAntwortSchema ist selbst strikt; das neue Feld bricht also einmalig den alten Client. Lockeres Lesen widerspricht ADR 0016 und der Regel oben und braucht eine Entscheidung. Ein tcms-Job „nach dem Muster von fibu-vertrag“ fände den Bruch nicht, weil fibu-vertrag den Dienst aus dem vendorten Commit baut (ci.yml:1685-1721). Nötig wäre ein zweiter Lauf gegen den neuesten Dienststand.

### D2

**Korrekturen reisen nicht mit den Kopien: fibu prüft Zeitstempel noch mit dem Fehler N95**

Bestätigt.

**Gültige Aussage.** Vorläufig (fibu 517d640): fibu prüft Zeitstempel mit der Fassung vor N95. Praktisch wirkt vor allem die Ablehnung: Stempel mit SHA-384 oder SHA-512 nimmt die Konsole an, fibu nicht. Der fälschlich angenommene Fall ist über den vorgesehenen Weg kaum erreichbar, weil laut ADR 0016 zuerst die Konsole prüft (gelesen, nicht ausgeführt). Es ist deshalb eher ein Betriebs- als ein Sicherheitsfehler.

**Stellen.**

- `fibu/packages/service/src/konsole/rfc3161-verify.ts:152` (hashOid === SHA1_OID ? 'sha1' : 'sha256')
- Korrigierte Quelle: `packages/evidence/src/ports/rfc3161-verify.ts`, Commit 769daa6c; N95 ist für die Konsole in `docs/reviews/2026-12-21-vollpruefung.md:1952` dokumentiert. Neu ist nur die fehlende Weitergabe
- `fibu/packages/service/src/system/zeitstempel.ts:97` und :209 (Nutzung in fibu)
- Zwei weitere überholte fibu-Kopien: `packages/kalender` (nur formatBerlinDate fehlt) und `packages/contract/src/basis/zeichen.ts` (die nächste Übernahme braucht zusätzlich basis.ts)
- In `scripts/vendor`, den Vendor-Guards der Konsole und `fibu/scripts/pruefe-vendor.mjs` findet grep keine Prüfung auf Rückstand

**Zur Umsetzung.** Ja. Übernahme mit `scripts/vendor/hole.mjs` samt den drei Testdateien. Ein Rückstandslauf mit git log je Manifest ist klein; mein Probeskript dafür hat unter 20 Zeilen. In der Konsole meldet er heute tcms-contract, tcms-domain und fibu-contract/basis. Für taxone braucht er ein erreichbares Quell-Repo. Erst nach dem ausstehenden fibu-PR.

### D3

**taxone-core liegt vollständig in der Konsole, gebraucht wird etwa ein Fünftel**

Bestätigt.

**Gültige Aussage.** Zur Laufzeit erreicht die Konsole rund 18 % von taxone-core. Der Rest kostet Prüf- und Lesezeit, aber kein Bundle. Zwei Teile sind bekannt und offen: der Versionsunterschied samt NP-23 bis NP-29 (`docs/reviews/2026-12-26-vertragsanpassung.md`, „Offen“) und die ungeprüften Sichten (Kopfkommentar in `packages/fibu-contract/src/bereiche/taxone.ts`, der die Trennung in taxone schon vorsieht). Neu ist die Messung.

**Stellen.**

- Erreicht per Wert: server/invoicing/xrechnung.ts (buildCiiXml), server/invoicing/zugferd.ts (attachInvoiceXml, finalizePdfA), `apps/web/src/server/fibu/taxone/eingang.ts:42` und :142 (Dateivorprüfung)
- Nicht erreicht, je Anweisungszeilen: assistant.ts 844, pdf/render 631, bank-duplicates.ts 618, package-service.ts 515; von bank-service.ts 110 von 2.744, von service.ts 423 von 3.191
- `packages/taxone-core/src/service.ts:1039` (TaxoneService = ReturnType<typeof createService>): Dieser eine Typ zieht fast den ganzen Kern in die Typprüfung; genutzt in `apps/web/src/server/fibu/taxone/sichten.ts:27` und :39-41
- `packages/fibu-contract/src/bereiche/taxone.ts`: 47 von 194 Endpunkten antworten mit einem Schema, das nur die Tiefe begrenzt; 21 nehmen Anfragekörper ohne Fachschema
- Konsole auf taxone 0084326, fibu auf 592dee7: 18 geänderte Dateien, 614 geänderte Zeilen. NP-23 bis NP-27 liegen in Code, den die Konsole nicht erreicht. NP-28 (`packages/taxone-ui/src/assignment-view.tsx:306`) und NP-29 (monthly-view.tsx:221, reading-poll.ts:55, travel-view.tsx:104, document-detail.tsx:1131) wirken, weil die Oberfläche nur hier läuft

**Zur Umsetzung.** Der Schnitt trägt, muss aber im taxone-Repo entstehen, das hier nicht vorliegt. Einfacher Zwischenschritt: taxone exportiert die Sichttypen eigenständig statt über ReturnType<typeof createService>. Danach kann das Manifest nur die gebrauchten Dateien führen. Dringender ist die Übernahme des Stands 592dee7 für NP-28 und NP-29.

### D4

**Zwei fast gleiche Dienst-Clients und Web-Rahmen, die schon auseinanderlaufen**

Bestätigt.

**Gültige Aussage.** Beide Clients und Web-Rahmen sind zu rund 77 % gleich. Die zehn tcms-Dateien haben 1.943 Codezeilen ohne Kommentare, davon rund 1.500 gleich. Die Einsparung von 1.800 bis 2.100 Zeilen ist zu hoch, weil Kommentare mitzählen und Profile hinzukommen; realistisch sind geschätzt 1.000 bis 1.400 Codezeilen. Ein tcms-GET mit drei Versuchen bleibt mit rund 31 s unter dem nginx-Limit; kritisch sind nur Seiten mit mehreren Aufrufen nacheinander.

**Stellen.**

- `packages/tcms-client/src/client.ts:113` und :132 (10 s je Versuch) gegen `packages/fibu-client/src/client.ts`, Methode #mitWiederholung (eine Frist für alle Versuche, FP-A4-02)
- `apps/web/src/server/fibu/aktion.ts:71` (AKTION_WARTEZEIT_MS 45 s) und seite.ts:88 (SEITE_WARTEZEIT_MS 50 s); grep findet in server/tcms kein Gegenstück
- Schutzschalter doppelt: `packages/fibu-client/src/schutzschalter.ts` und `packages/http-utils/src/mandanten-schutzschalter.ts` (nur von tcms-client genutzt)
- akteur-jws.ts, fehler-basis.ts, json.ts und zeichen.ts liegen byte-gleich in `packages/tcms-contract/src` und `packages/fibu-contract/src/basis`, über zwei verschiedene Kopierwege
- Nur ein Commit hat beide Clients zusammen geändert (3f115042), einer beide Web-Rahmen

**Zur Umsetzung.** Ja, und ohne Repo-Umbau, weil beide Clients in der Konsole liegen. ADR 0016 verlangt das gleiche Muster, keinen getrennten Code. Die Gesamtfrist lässt sich vorab in wenigen Zeilen nach tcms übertragen. Audience, Issuer, Header und Akteursarten müssen Pflichtangaben des Profils ohne Vorgabewert sein.

### D5

**Der Repository-Schnitt erzwingt 115.000 kopierte Zeilen; ein Monorepo mit weiter getrennten Diensten löst das am gründlichsten**

Teilweise bestätigt.

**Gültige Aussage.** Rund 115.000 Zeilen in den Arbeitsbäumen sind Kopien; etwa 5 % (Konsole) und 8 % (fibu) der Commits seit dem 19.10. betreffen ihre Übernahme. Ursache ist der Repo-Schnitt für D2, D3 und einen Teil von D1, nicht für D4. Die Übernahmen von fibu-contract liegen alle in den ersten elf Tagen des Aufbaus; auf den Dauerbetrieb lässt sich diese Rate nicht übertragen.

**Stellen.**

- Konsole: 6 Manifeste, 190 Dateien, 75.672 Zeilen; fibu: 17 Manifeste, 96 Dateien, 39.613 Zeilen. Kanten: Konsole aus taxone, tcms, fibu; fibu aus taxone, tcms, Konsole
- Übernahmen in der Konsole: fibu-contract 15 zwischen dem 16. und 26.12., tcms-contract 11, tcms-domain 10
- Drei Vendor-Umsetzungen: `scripts/vendor/` der Konsole, davon unabhängig `scripts/check-taxone-vendor.mjs` (198 Zeilen), und `fibu/scripts/vendor/` mit hole.mjs und kopien.mjs
- `docs/adr/0001-monorepo-pnpm-turborepo.md`: Drift war dort der Grund für ein gemeinsames Repo von App und Worker
- pnpm-workspace.yaml:17-36 und `scripts/check-pnpm-supply-chain.sh:119-195` (7 Tage Quarantäne, jede Ausnahme mit Security-Review)

**Zur Umsetzung.** Technisch möglich, aber nicht der erste Schritt. Er kehrt eine elf Tage alte Eigentümerentscheidung um, macht jeden CI-Lauf schwerer (heute keine Auswahl, Kapazität 1 je Runner), und die Lizenz von tcms ist offen (`tcms/README.md:891`). Einfacher: ein Vendor-Werkzeug mit Rückstandslauf (D2), kleinere Kopien (D3) und ein gemeinsamer Client (D4). Danach neu messen.

### D6

**tcms ist beim Härten zurückgeblieben: Geheimnisse als Umgebungswerte, ältere Pakete, kein Renovate**

Teilweise bestätigt.

**Gültige Aussage.** tcms liegt bei Geheimnissen und Paketpflege hinter fibu, die Konsole bei den Geheimnissen ebenso. Wer die Umgebung von app oder worker lesen kann, hat mit oder ohne TCMS-Schlüssel bereits die wichtigsten Geheimnisse. Ob die älteren Pakete bekannte Lücken haben, ist ungeprüft.

**Stellen.**

- `infra/compose/docker-compose.tcms.yml:93`, :137-140, :165 und :175
- `infra/compose/docker-compose.app.yml:138-139` und :352-353 (TCMS_SERVICE_TOKEN, TCMS_ACTOR_PRIVATE_KEY)
- Gegenstück: `infra/compose/docker-compose.fibu.yml:27-35` und docker-compose.fibu-anbindung.yml (nur *_FILE-Pfade)
- `packages/config/src/env-schema.ts:397` kennt für tcms nur den Wert, :431-432 für fibu Wert oder Datei
- fibu und tcms haben keine renovate.json; der Renovate-Workflow der Konsole bearbeitet nur das eigene Repository

**Zur Umsetzung.** Für tcms-api, tcms-migrate und tcms-db sinnvoll. In app und worker lohnt die Umstellung nur für alle Geheimnisse gemeinsam, sonst entsteht ein dritter Mischzustand. Renovate für tcms und fibu ist der kleinste und wirksamste Schritt und unabhängig davon möglich. Der Übergang mit Wert oder Datei ist nötig.

### D7

**Betriebsskripte für tcms und fibu teilen Rotation, Pins und Belege nur durch Abschrift**

Bestätigt.

**Gültige Aussage.** Die Dopplung ist belegt und größer als hier beziffert. Weitere 36 Paare verbinden backup.sh, restore.sh und doctor.sh (tcms-Teil) mit fibu.sh. Über alle Module sind es 90 Paare mit 1.041 gleichen Codezeilen (siehe T4). D7 und T4 beschreiben dieselbe Arbeit und dürfen nicht addiert werden.

**Stellen.**

- `scripts/ops/tcms.sh` (1.759 Zeilen, 104 Funktionen) und fibu.sh (3.565 Zeilen, 160 Funktionen)
- Nach Umbenennung gleich oder fast gleich: Rotation publish, switch, baseline und next_id 1,0; write_rotation_state 0,92; begin 0,89; Sicherungsbeleg 0,87; read_release_pins 0,74
- fibu.sh nutzt unter anderem tcms_generate_keypair, tcms_valid_token_list, tcms_public_key_for_private, tcms_wait_until
- Kein Commit hat bisher beide Dateien zusammen geändert; `scripts/release/verify-tcms-pins.sh` und verify-fibu-pins.sh sind nahezu gleich

**Zur Umsetzung.** Ja. Mit den identischen Rotationsfunktionen und dem Pin-Skript beginnen; das geht auch vor D6, weil sie nicht von der Ablage der Geheimnisse abhängen. Zustandsdateien mit altem Präfix müssen lesbar bleiben. Vorher den fibu-PR abwarten. Ohne Docker ist hier nichts ausgeführt.

### D8

**Rust an den Dienstgrenzen bringt nichts Messbares und würde den Vertrag spalten**

Teilweise bestätigt.

**Gültige Aussage.** An den Dienstgrenzen bringt Rust keinen messbaren Leistungsgewinn: unter 0,3 ms für Signieren und Prüfen, rund 1,4 ms für die größte aufgezeichnete Antwort. Ein Client in anderer Sprache verlöre vor allem Regeln für Anfragen, kaum welche für Antworten. In fibu sind nur zwei verschiedene Schemas nicht als JSON Schema darstellbar.

**Stellen.**

- `tcms/packages/contract/src/akteur-jws.ts` (sign und verify aus node:crypto)
- Schemas mit eigenen Prüfregeln: 142 in tcms, 138 in fibu; 68 von 511 fibu-Schemas sind nicht als JSON Schema darstellbar
- Der native Fehler im eigenen Bestand lag an der Schnittstelle: taxtronik-eric-bridge Commit 2855b63, Absturz durch einen falsch deklarierten Struct-Feldtyp in src/eric.js

**Zur Umsetzung.** Kein Rust in diesem Bereich: trägt. Für die eric-bridge genügt zuerst ein Test, der Größe und Feldlage der koffi-Structs gegen die ERiC-Header prüft; die Header liegen nicht vor, deshalb ungeprüft.

## Tests und Betrieb

### T1

**Zugriffs-, Audit- und Schreibzeilen in Server Actions lassen sich entfernen, ohne dass ein Unit-Test es merkt**

Bestätigt.

**Gültige Aussage.** 33 Zugriffsprüfungen in Server Actions lassen sich zugleich entfernen, ohne dass ein Unit-Test es merkt; ein DB-Test für diese Aktionen fehlt. Es ist keine bestehende Lücke im Code. Betroffen sind Aktionen; die acht Route-Handler mit Zugriffsprüfung sind durch Unit-Tests deutlich besser abgesichert. Wirksam würde ein Verlust bei vertraulichen Mandanten und im Modus RESTRICTED. Ob DB-Suiten die Mutanten in Aktionen mit DB-Test fangen, bleibt offen.

**Stellen.**

- `apps/web/src/server/auth/rbac.ts:230` (assertClientAccessTx) und :106-136 (Regel: Vertraulichkeit und RESTRICTED werden in der Anwendung entschieden)
- `apps/web/src/app/staff/(protected)/clients/[id]/handovers/actions.ts:41` (Zugriffsprüfung entfernbar), :53 (Audit entfernbar)
- `apps/web/src/app/staff/(protected)/clients/[id]/screening/actions.ts:34`, 54, 123 (drei Zugriffsprüfungen), :99 (screeningReview.create)
- `apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts:235`, 492, 685, 819, 883, 932
- `apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts:371`, 484, 550
- `apps/web/src/__tests__/server-action-authz.test.ts:48-50` (Regex auf den Funktionsrumpf; fing nur 5 der 65 entfernten Prüfungen ohne DB-Test)
- `docs/reviews/2026-12-21-vollpruefung.md:175-201` (Ursache und Abhilfe „je Aktion ein DB-Test“ dort bereits benannt; einen Guard, der das erzwingt, habe ich nicht gefunden)
- `docs/development/testkonzept.md:80-85` (Schutzregel gilt erst als belegt, wenn der Test bei gebrochener Regel scheitert)

**Zur Umsetzung.** Ja. Einfacher Sofortschritt: server-action-authz.test.ts so erweitern, dass jede Aktion mit Mandantenbezug assertClientAccessTx oder eine begründete Ausnahme nennt. Das fängt gelöschte Zeilen ohne Datenbank. Der tabellengesteuerte DB-Test belegt danach das Verhalten. Die Pflichtangabe in der Fabrik ist der größte Umbau und sollte folgen. Bei „clientId aus Datensatz“ muss das Lesen in derselben Transaktion bleiben.

### T2

**Jede Suite baut Sitzung, Kanzlei, Mitarbeiter, Mandant und Mocks selbst; DB-Suiten laufen nur nacheinander**

Bestätigt.

**Gültige Aussage.** Der Aufbau wird je Suite selbst geschrieben, und alle DB-Suiten laufen nacheinander. Der db-Job brauchte schon 19,8 Minuten, geschätzt kommen rund 11 dazu (ci.yml:200-203). Die 12.000 Zeilen Einsparung sind eine Annahme (30 % und 25 %), keine Messung.

**Stellen.**

- `apps/web/vitest.db.config.ts` (fileParallelism: false, eine gemeinsame Datenbank)
- `apps/web/vitest.config.ts` (kein Alias für server-only)
- `apps/web/src/app/staff/(protected)/documents/__tests__/bulk-actions-db.test.ts` (7 Mocks für Sitzung, Cache und Verbindung, eigener Opt-in-Block, relativer Import aus `packages/db`)
- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/__tests__/done-undo.test.ts` (withStaff, rbac und tx vollständig ersetzt)
- `packages/db/src/__tests__/gwg-test-fixture` (per relativem Pfad aus 59 Testdateien importiert)
- `scripts/ci/db-suites.mjs` (DB_SUITES_SWITCH; das Opt-in ist zentral benannt, wird aber je Suite ausprogrammiert)

**Zur Umsetzung.** Ja, aber ein neues Paket ist unnötig: `packages/db/src/testing` exportiert bereits sperren, db-fehler, zugriffe und admin-verbindung. dbSuite() und kanzlei() gehören dorthin, ebenso gwg-test-fixture. Der Alias für server-only ist billig und sofort möglich. Je Worker eine Datenbank aus einer Vorlage ist plausibel, aber ungemessen; Rollen und Advisory Locks vorher prüfen.

### T3

**Der Produktivserver braucht Node, pnpm und devDependencies nur für sechs Host-Werkzeuge**

Teilweise bestätigt.

**Gültige Aussage.** pnpm, node_modules und die Prisma-Generierung auf dem Host lassen sich vermeiden. Node bleibt für mindestens sechs weitere Stellen nötig, dort aber ohne npm-Pakete. Der Gewinn ist der entfallende Abhängigkeitsbaum auf dem Produktivserver.

**Stellen.**

- `scripts/ops/deploy.sh:282-295` (ensure_host_tool_deps: pnpm install --frozen-lockfile --prod=false)
- `scripts/ops/deploy.sh:218`,225 (verify:deploy), :297-304 (Prisma-Client)
- `scripts/ops/backup.sh:67`,80; `scripts/ops/restore.sh:150`,155; `scripts/ops/provision.sh:786-811`; `scripts/ops/update.sh:339`; `scripts/ops/rollback.sh:267`
- `scripts/ops/provision.sh:127-196` und `scripts/ops-lib.sh:99-101` (Node auf dem Host mit zwei Prüfsummen)
- `scripts/ops/deploy.sh:112-113` (Vorbild: env-check läuft bereits im Ziel-Image)
- `infra/docker/Dockerfile.worker:62-71`, 94, 110-114 (Prisma CLI, postgresql18-client und env-check sind schon im Image)
- `apps/worker/scripts/build.mjs` (ENTRY_POINTS mit index und env-check)

**Zur Umsetzung.** Ja, mit Korrektur: Backup und Restore laufen als Superuser taxtronik (ADR 0002, Rollenmodell). Diese Verbindung hat nur der migrate-Dienst (docker-compose.app.yml:385), nicht der Worker. Die Werkzeuge brauchen also einen eigenen Einmal-Dienst nach dem Muster von migrate, sonst bekäme der Worker zu viele Rechte oder das Werkzeug zu wenige. Restore verlangt zudem das volle Web-ENV-Profil.

### T4

**tcms.sh und fibu.sh sind zwei Fassungen desselben verwalteten Dienstes**

Teilweise bestätigt.

**Gültige Aussage.** Die Verwaltung beider Dienste ist über fünf Ops-Module hinweg doppelt, mit 1.041 gleichen Codezeilen in 90 Paaren. Realistisch entfallen geschätzt 800 bis 1.000 Codezeilen. 1.500 bis 2.000 Testzeilen sind nicht belegt, weil die Tests verschieden aufgebaut sind. Deckt D7 mit ab.

**Stellen.**

- `scripts/ops/fibu.sh` (3.565 Zeilen) und `scripts/ops/tcms.sh` (1.759 Zeilen)
- Identische Paare (Ähnlichkeit 1,0): rotation_publish, rotation_switch, upload_backup, assert_rotation_baseline, sync_roles; sicherungsbeleg 0,92; read_rotation_state 0,89
- `scripts/ops/fibu.sh:372`, 427, 456, 483 (eingebettete Node-Prüfprogramme RING, BILLBEE, HMAC, BEDROCK)
- `scripts/tests/ops-tcms.test.sh` (3.768 Zeilen) und `scripts/tests/ops-fibu.test.sh` (3.840 Zeilen)

**Zur Umsetzung.** Ja, gemeinsam mit D7 und nur einmal zählen. Formatprüfungen als Befehl im Dienst-Image sind sauberer, gehen aber erst, wenn das Image lokal vorliegt; bei der Ersteinrichtung ist das zu prüfen. Erst nach dem fibu-PR.

### T5

**Betriebs-CLI: typisierter Kern ja, aber in TypeScript; Rust oder Go erst als spätere Option**

Teilweise bestätigt.

**Gültige Aussage.** Für einen typisierten Kern sprechen Zustände, Signale und doppelte .env-Logik, nicht die Leistung. Rust ist hier möglich, aber nicht vorrangig, weil Schema und Formate in TypeScript liegen. Eine Zeileneinsparung ist nicht belegt.

**Stellen.**

- `scripts/ops/core.sh:31-33`, 77 (bash 5.2: Signalverlust, übersprungener EXIT-Trap, fehlerhafte Ausgabe von declare -f)
- `scripts/ops/env.sh:175` (bash 5.2: Speicherreste bei Umlauten), `scripts/ops/restore.sh:378`
- `docs/reviews/2026-12-26-ci-fehler.md` (bash 5.1 deutet eine Umleitung anders)
- `scripts/env-tool.mjs` und `scripts/ops/env.sh` (dieselbe .env-Logik in Node und Bash, mit Paritätstest)
- `scripts/release/verify-update-manifest.mjs` (Ed25519-Prüfung, muss vor dem ersten geprüften Image laufen)
- taxtronik (145 Zeilen Einstieg), `scripts/ops-lib.sh:99-101`

**Zur Umsetzung.** Die Reihenfolge trägt. Unklar ist der Ablauf: Eine CLI im geprüften Image bräuchte den Docker-Socket, also faktisch Root auf dem Host. Zudem installiert die Ersteinrichtung Docker erst selbst. Es bleibt eine gebündelte Datei auf dem Host und damit Node. Wer Node vom Host entfernen will, braucht doch ein statisches Programm; dieses Ziel sollte der Eigentümer vorab entscheiden. Zuerst ein Probebefehl, etwa set_env und Rotation.

### T6

**Rund 5.800 Zeilen Strukturtests ersetzen eine typisierte Grenze, prüfen aber nur Anwesenheit**

Teilweise bestätigt.

**Gültige Aussage.** 5.835 Zeilen Strukturtests sind belegt. Den Mandantenzugriff in Aktionen prüft keiner davon; das ist die eigentliche Lücke. Durch eine Aktionsfabrik ersetzbar wären höchstens die Aktionsguards (rund 3.070 Zeilen einschließlich Formularvertrag und Baseline). Realistisch entfallen geschätzt 1.500 bis 2.000 Zeilen, nicht 3.000 bis 4.000.

**Stellen.**

- `apps/web/src/__tests__/server-action-authz.test.ts:48-50`, 241, 332 (560 Zeilen)
- `apps/web/src/__tests__/client-page-authz.test.ts` (595), module-page-guard.test.ts (487), fibu-route-authz.test.ts (630), tcms-route-authz.test.ts (465)
- `apps/web/src/server/actions/staff-action.ts:145` (withStaff), :185 (staffAction), :67-80 (Optionen ohne Mandantenbezug)
- `apps/web/src/server/actions/action-runner.ts:136` (createActionRunner), portal-action.ts:128
- `scripts/fachkatalog` und eslint-complexity-baseline.json (40 Dateien Bestand)

**Zur Umsetzung.** Für Aktionen ja, für Seiten nur eingeschränkt, weil dort Standardexporte und Layouts gelten. Zuerst den vorhandenen Guard um den Mandantenbezug ergänzen (T1); das ist ein kleiner Eingriff mit sofortiger Wirkung. Guards erst entfernen, wenn eine absichtlich entfernte Prüfung nachweislich rot wird.

### T7

**Jeder PR fährt alle 13 CI-Jobs, obwohl ein Commit im Median 9 % der Web-Unit-Dateien betrifft**

Teilweise bestätigt.

**Gültige Aussage.** Die 9 % gelten je Commit und nur für die 155 auswählbaren, nicht je PR. Bei den zehn vorhandenen Merges hätte die Auswahl keinen Testlauf mit App-Code verkürzt. Der parallele Lauf ohne needs ist begründet (`docs/development/entwicklungsverfahren.md:143`). Belegt bleibt, dass das Laden der Module rund 39 % der summierten Testzeit ausmacht (Zahl des ersten Laufs; mein Lauf mit anderer Last: 46 %).

**Stellen.**

- `.forgejo/workflows/ci.yml:5-14` (Kapazität 1), :18-21 (Auslöser), Jobs ab :52, :150, :197, :446, :610, :766, :1241, :1351, :1462, :1487, :1527, :1576, :1695
- `.forgejo/workflows/ci.yml:1527-1575` (Unit-Job: 7 bis 14,9 Minuten laut Kommentar, Limit 25, vier Worker)
- turbo.json (test mit cache: false)
- `scripts/release/check-release-gates.mjs` (verbietet needs)
- `apps/web/vitest.db.config.ts` (fileParallelism: false)
- `scripts/ci/setup.sh`

**Zur Umsetzung.** Die Auswahl nach Betroffenheit lohnt derzeit kaum und bringt ein Fehlerrisiko. Mehr verspricht: Doku-Commits ohne schwere Jobs (für e2e-paranoid Änderung von AGENTS.md nötig), DB-Suiten parallel (T2), Importkosten senken und ein weiterer Runner mit eigenem Docker-Daemon, den die Regel ausdrücklich erlaubt.

### T8

**Erzeugte Katalogdateien und Nachweistexte wachsen bei fast jeder Änderung mit**

Bestätigt.

**Gültige Aussage.** Rund 2 MB erzeugter Text ändern sich mit etwa jedem neunten Commit, und 58 von 332 Ausnahmen betreffen keinen Produktivcode. Das kostet Lesbarkeit und Prüfzeit, aber keine Laufzeit. Eine Änderung am Werkzeug betrifft auch fibu.

**Stellen.**

- `docs/fachkatalog/AENDERUNGEN.md` (488 KB, 9.368 Zeilen)
- `docs/fachkatalog/fachkatalog-voll.json` (2,03 MB), fachkatalog.json (561 KB), INDEX.md, SCOPE.md (erzeugt und eingecheckt)
- `docs/fachkatalog/pfade.json` (57 Präfixe, 23 Dateien), `scripts/fachkatalog/diff-guard.mjs` (537 Zeilen)
- CHANGELOG.md:19-4631 ([Unreleased])
- `docs/FEATURES` bzw. FEATURES.md mit Stand 2026-09-03 (120 KB)

**Zur Umsetzung.** Punkt 1 trägt für fachkatalog-voll.json. INDEX.md und SCOPE.md sind der menschliche Einstieg und werden aus der Doku verlinkt; sie sollten bleiben. Reine Teständerungen nur ausnehmen, wenn keine Datei unter evidence oder tests einer Regel betroffen ist. Eine Datei je Ausnahme ist einfach und vermeidet Konflikte. [Unreleased] darf laut AGENTS.md erst im echten Release-Schritt datiert werden.

### T9

**Änderungen ballen sich in wenigen Dateien; Subsumtion, Rechnungen und Registrierungen zuerst schneiden**

Teilweise bestätigt.

**Gültige Aussage.** Subsumtion, Rechnungen und Mandantenanlage sind echte Schwerpunkte mit hoher gemeinsamer Änderung. labels.ts und job-queues.ts ändern sich oft, weil Einträge hinzukommen. Das sind flache, geprüfte Tabellen und kein Komplexitätsproblem. Eine Einsparung ist nicht gemessen.

**Stellen.**

- `apps/web/src/app/staff/(protected)/invoices/actions.ts` und `apps/web/src/server/invoicing/archive.ts` (Kopplung 0,52)
- `apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/` (actions.ts, subsumtion-workspace.tsx, marking-panel.tsx; Kopplung im Verbund 0,41 bis 0,89)
- `apps/web/src/server/audit/labels.ts` (69 Änderungen)
- `packages/config/src/job-queues.ts` und worker-registry.ts im Worker (Kopplung 0,88)
- clients/new/actions und onboarding/new/actions (0,73); preview-url-Routen in Portal und Staff (0,77); .env.example und `packages/config/src/env.ts` (0,46)

**Zur Umsetzung.** Punkte 1, 2 und 4 tragen, nach den DB-Tests aus T1. Punkt 3 für Jobs widerspricht dem Aufbau: job-queues.ts ist absichtlich frei von BullMQ, damit die Web-App keinen Worker-Code lädt; Handler dort einzubinden, höbe das auf. Die Zusammenlegung von Mandantenanlage und Onboarding hat die stärkste Kopplung bei kleinem Umfang und eignet sich als Anfang.

## Weboberfläche und Actions

### W1

**`apps/web` ist eine einzige Prüf- und Testeinheit; fibu und tcms lassen sich als Pakete mit harter Grenze herauslösen**

Teilweise bestätigt.

**Gültige Aussage.** Zwischen den Fachmodulen fehlt eine erzwungene Grenze, und sie ist mit rund 26 Kanten herstellbar. Als Paketschnitt mit Quelltext-Exporten senkt der Umbau die Prüfzeit von web nur auf etwa 125 s (Simulation) und den Speicher kaum. Commits, die nur tcms oder fibu berühren, prüfen und testen web weiterhin mit. Den Gewinn hätten eher die übrigen Commits, wenn deren Testläufe nach Betroffenheit gefiltert würden. fibu-Zahlen vorläufig.

**Stellen.**

- Kanten vom Kern in Fachmodule: `apps/web/src/server/jobs/worker-lebenszeichen.ts:22` (`fibu/dienst`), `apps/web/src/server/mail/integrations.ts:13` (n8n/emit), `apps/web/src/server/mail/resend.ts:29` (gwg/professional-review)
- 13 gegenseitige Abhängigkeiten in server/: die schwächere Richtung hat zusammen 23 Kanten, in 9 der 13 Paare nur eine, z. B. documents/retag.ts nach `tcms/durchfuehrung/sperre.ts` und `fibu/sperre.ts`, `fibu/belege.ts` nach jobs/bullmq.ts, auth/rbac.ts nach settings/access-policy.ts
- Produktionszeilen und eingehende Kanten: fibu und taxone 32.145 (von außerhalb beider 30), tcms 43.468 (13), gwg 30.888 (45), subsumtion 17.011 (13)
- `apps/web/eslint.config.mjs` und `apps/web/src/__tests__/app-layer-imports.test.ts` sichern Schichten (server und components nicht nach app), aber keine Fachgrenzen
- turbo.json:91 (web#typecheck ist eine Aufgabe), turbo.json:100-104 (test mit cache: false)
- `.forgejo/workflows/ci.yml:1530-1533`: Unit-Tests grün in 14,9 und 13,2 Minuten, Limit auf 25 Minuten erhöht
- Vorbild im Repo: `packages/gwg` und `packages/tax` mit eigenem typecheck und test, eingebunden über transpilePackages in `apps/web/next.config.mjs:108`

**Zur Umsetzung.** Schritt 1 (ESLint-Grenze mit Baseline, Kanten umdrehen) trägt und bringt den Hauptnutzen fast ohne Risiko. Schritt 2 und 3 lohnen für die Prüfzeit nur mit .d.ts-Ausgabe oder Project References. Von tcms liegen rund 19.200 Zeilen in app/ und 24.000 in server/ und components/; dünne Einstiege sind also ein größerer Umbau. Schritt 4 (Testergebnisse zwischenspeichern) widerspricht einer dokumentierten und getesteten Entscheidung: turbo.json test cache:false, `scripts/tests/turbo-pipeline.test.mjs`, `docs/development/entwicklungsverfahren.md` (Tests lesen Dateien außerhalb ihres Pakets, jeder Lauf braucht ein eigenes Protokoll). Einfacher und zuerst: tsc --incremental mit gesicherter .tsbuildinfo (1,2 MB) und die Prisma-Typänderung (siehe uebersehen).

### W2

**Nach dem Gate schreibt jede Datensatz-Action dieselben Schritte von Hand; eine deklarative Form halbiert sie im Prototyp**

Teilweise bestätigt.

**Gültige Aussage.** Die Wiederholung nach dem Gate ist real und führt zu uneinheitlichen Fehlerantworten. Realistische Nettoeinsparung: geschätzt 800 bis 1.450 Zeilen statt 2.500 bis 2.900. Rechnung: 1.481 Zeilen mal 1,61 aus der Kalibrierung am Prototyp, abzüglich 44 Definitionen zu 20 bis 35 Zeilen und 67 Zeilen Ausführer.

**Stellen.**

- `apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts:73`, 151, 202, 287, 397, 455, 546, 742 (verschiedene Fehlerformen in einer Datei)
- Gleicher Block aus Laden, Prüfen und Audit in binders/actions.ts:100-127, absences:348-378, reminders:682-706, phone-notes:249-268 (Klonfamilie mit 260 Zeilen an 16 Stellen)
- error: 'Validierungsfehler.' 82-mal in 37 Dateien; 215 direkte safeParse-Aufrufe in app/ neben 91 parseActionInput
- revalidatePath von Hand in 113 Actions, die Option revalidate in 165
- Vorbild im Repo: `apps/web/src/server/tcms/aktion.ts` und `apps/web/src/server/fibu/aktion.ts`

**Zur Umsetzung.** Trägt für Dateien mit mehreren Actions auf demselben Datensatz (workflows 9, reminders 7, users 6, absences, forms und phone-notes je 4), nicht als Ziel für alle 103. Er widerspricht W4 in der gezeigten Form: Der Prototyp schreibt mit tx.clientReminder.update weiter in app/. Beides muss zusammen entworfen werden. Der Prototyp revalidiert zusätzlich /staff/dashboard, wo das Original es nicht tat. Einfacherer erster Schritt gegen die uneinheitlichen Antworten: safeParse durch das vorhandene parseActionInput ersetzen.

### W3

**Mandantenzugriff hängt an 267 Handaufrufen; für Actions fehlt der Strukturguard, den Seiten schon haben**

Bestätigt.

**Gültige Aussage.** Die zweite Grenze (vertrauliche Mandanten innerhalb der Kanzlei) hängt an Handaufrufen, und für Actions fehlt ein Strukturguard. Eine offene Lücke ist nicht belegt. Der vorgeschlagene Guard erkennt nach der Mutationsprobe 86 % der entfernten direkten Aufrufe.

**Stellen.**

- `apps/web/src/server/auth/rbac.ts:225` (RLS nur pro Tenant, nicht pro Vertraulichkeit) und :230 (assertClientAccessTx)
- assertClientAccessTx 154-mal, accessibleClientsWhereFor 36-mal, assertClientInTenant 13-mal, assertReminderAccessTx 12-mal
- `apps/web/src/__tests__/server-action-authz.test.ts:7-9` nennt sich selbst Präsenz-Check, kein Korrektheitsbeweis; für Seiten gibt es client-page-authz.test.ts
- Die 11 durchgesehenen: 3 in admin/dsgvo und 4 in admin/quantenlos (Admin-Gate über Konstante, dsgvo/actions.ts:26-29), 2 in poa/sign-actions.ts (öffentlicher Token-Ablauf), stopTimerAction (dokumentierte Ausnahme, time/actions.ts:74-79), verifyCheckAction (Bindung an den zugeordneten Berufsträger, server/gwg/check-decisions.ts:329)
- Frühere Fälle: `docs/reviews`, Codesweep vom 01.12.2026 und Vollprüfung vom 21.12.2026 (M1, M2, N1)
- Zentral gelöst in `apps/web/src/server/tcms/akteur.ts:171-187` und `apps/web/src/server/fibu/akteur.ts:269-279`

**Zur Umsetzung.** Der Guard ist günstig und sinnvoll, aber kein Nachweis. Er sollte verlangen, dass die Prüfung im eigenen Rumpf, in einem benannten Baustein oder in einer Tx-Funktion mit Akteur steht, statt nur Erreichbarkeit zu prüfen. Die Verlagerung in die Ressource (W2) deckt nur einen Teil der 286 Actions ab. Die belastbare zweite Linie ist die Datenbank (B1), dort aber einschließlich document.

### W4

**40 % der Schreibzugriffe stehen in app/; 38 Modelle werden aus mehreren Schichten geschrieben**

Teilweise bestätigt.

**Gültige Aussage.** 40 % der Prisma-Schreibaufrufe liegen in app/, und 38 Modelle haben Schreiber in mehreren Schichten. Dass dies die Mocks verursacht, ist nicht belegt; höchstens der DB-Teil davon entfiele.

**Stellen.**

- 254 von 628 Prisma-Schreibaufrufen in app/, 368 in server/; 20 Action-Dateien enthalten 147 der 250 Schreibaufrufe in Action-Dateien
- app/staff/(protected)/clients/[id]/workflows/actions.ts (19 Schreibaufrufe, 1.009 Zeilen), admin/users/actions.ts (12, 1.262), app/portal/(protected)/forms/[id]/actions.ts (10, 843), clients/[id]/reminders/actions.ts (8, 760), clients/[id]/requests/actions.ts (8, 577)
- Schreibende Dateien je Modell: document 9 in app und 9 in server; request 4, 7 und 2 im Worker; staffUser 6 und 7; client 4, 7 und 1; invoice 1, 6 und 1
- Von 134 beschriebenen Modellen werden 33 nur aus app/ beschrieben, 38 aus app/ und mindestens einer weiteren Schicht
- app/staff/(protected)/admin/gwg-retention/actions.ts: confirmGwgDeletionAction mit 318 Zeilen Fristprüfung, Vormerkung, Claim und Löschen im Object Store in der Action
- Gegenbeispiel: app/staff/(protected)/clients/[id]/gwg/actions.ts:331 ruft nur verifyCheckTx aus server/gwg/check-decisions.ts auf

**Zur Umsetzung.** Eine schrumpfende Baseline für schreibende Aufrufe in app/ passt zum vorhandenen Muster (app-layer-imports.test.ts, server-action-style.baseline.ts). Ein pauschales Verbot erzeugt bei den 33 Modellen, die nur app/ beschreibt, zusätzliche Durchreichfunktionen ohne Nutzen. Besser auf die 38 Modelle mit mehreren Schichten und auf Actions mit Fachregeln beschränken. Mit W2 abstimmen, sonst wird dieselbe Datei zweimal umgebaut.

### W5

**fibu und tcms haben zwei weitgehend gleiche Integrationsschichten, die bereits auseinanderlaufen (fibu vorläufig)**

Bestätigt.

**Gültige Aussage.** Zwei zu 65 % zeilengleiche Integrationsschichten, die auseinanderlaufen. Wegen trivialer Treffer und der neuen Fabrik eher 500 bis 800 Zeilen Einsparung (Schätzung) statt 700 bis 1.000. Alle fibu-Angaben gelten für den Stand vor dem ausstehenden PR und sind vorläufig.

**Stellen.**

- `apps/web/src/server/fibu/` und `apps/web/src/server/tcms/`, jeweils aktion.ts, akteur.ts, dienst.ts, route.ts, seite.ts, zustand.ts (2.443 und 1.869 Zeilen mit Kommentaren)
- `packages/fibu-client/src` und `packages/tcms-client/src`: antwort.ts, client.ts, fehler.ts, index.ts, ziel.ts
- `packages/http-utils/src/mandanten-schutzschalter.ts`, eingebunden nur in `packages/tcms-client/src/client.ts:39-42`; eigene Fassung in `packages/fibu-client/src/schutzschalter.ts`
- SEITE_WARTEZEIT_MS in `apps/web/src/server/fibu/seite.ts:88` und AKTION_WARTEZEIT_MS in `fibu/aktion.ts:71`, ohne Gegenstück in server/tcms
- Commits seit 01.12.2026 an diesen Schichten: 35 bei fibu, 6 bei tcms

**Zur Umsetzung.** Trägt für Transport, Fehlerklassen, Zieladresse, Schutzschalter und dienst.ts. Der erste Schritt ist klein: fibu auf den vorhandenen MandantenSchutzschalter umstellen (111 Zeilen) und tcms eine Gesamtwartezeit geben. zustand.ts (48 %) und akteur.ts (57 %) getrennt lassen. Eine Fabrik für Seiten und Actions erst danach bewerten. Beginn nach dem fibu-PR.

### W6

**Die verzweigtesten Funktionen liegen in der vendorten taxone-Oberfläche, außerhalb aller Grenzwerte**

Bestätigt.

**Gültige Aussage.** Die komplexesten Funktionen liegen in der vendorten taxone-Oberfläche und außerhalb der Grenzwerte (ESLint-Werte bis 163). Der eigene Code ist durch die Baseline begrenzt.

**Stellen.**

- `packages/taxone-ui/src`: InboundDetail Komplexität 159 bei 1.144 Zeilen, DocumentDetail 151 bei 1.083, EditorForm (document-editor.tsx) 105 bei 1.542 Zeilen und 29 Zuständen, DriveView 75, TripFormView 75, AssignmentView 72
- `packages/taxone-core/src/service.ts`: createService mit 2.279 Zeilen, aber eigener Komplexität 8 (Fabrik mit 214 inneren Funktionen)
- `packages/taxone-ui/VENDOR.json`: Quelle taxone, `packages/ui/src`, Commit 0084326492d2
- Eigene schwer änderbare Funktionen: SubsumtionDocument (460 Zeilen, 6 Effekte), SubsumtionReviewWorkspace (457 Zeilen, 8 Zustände, 4 Effekte), EmbeddedView, AddIdDocumentForm, NoticeStatusSelect; dazu OnboardingWizard mit 25 Zuständen

**Zur Umsetzung.** Hier im Repository nicht umsetzbar: Änderungen gehören nach taxone, und dieses Repository lag nicht vor. Beide Kopien haben laut git log seit September je Datei nur 2 Commits, der Änderungsdruck auf dieser Seite ist also gering. Sinnvoll ist die Grenze in taxone für neue Funktionen; Zerlegen nur bei fachlichem Anlass und mit Komponententests. Im eigenen Code reichen SubsumtionDocument, SubsumtionReviewWorkspace und OnboardingWizard als Kandidaten.

### W7

**Listen, Bestätigungsknöpfe und Seitenrahmen als gemeinsame Bausteine; darüber hinaus lohnt Jagd auf Duplikate nicht**

Bestätigt.

**Gültige Aussage.** Exakte Duplikate sind selten (0,8 %). Das Tabellengerüst ist die lohnendste Familie und mit 109 Tabellen größer als die genannten 45 Dateien. Rund 1.500 Zeilen Einsparung sind plausibel, etwa zwei Drittel davon aus Tabellenköpfen (Schätzung).

**Stellen.**

- Tabellen- und Listengerüst: 960 redundante Zeilen an 52 Stellen in 45 Dateien, z. B. app/staff/(protected)/forms/page.tsx:45-87, app/staff/(protected)/admin/dsgvo-retention/page.tsx:35-75, app/staff/(protected)/fibu/_components/nicht-uebergebene-belege.tsx:60-98
- Seitenrahmen fibu: 377 Zeilen in 15 Dateien (vorläufig)
- Bestätigungsknöpfe: Workflows 330 Zeilen in 8 Dateien (handover-button.tsx:49-146 und die Knöpfe für Pause, Abbruch, Löschen), weitere 203 Zeilen bei Bestätigen, Anonymisieren und Löschen
- Portallisten: 182 Zeilen
- Formulare: 84 Textfelder mit Längengrenze im Schema, davon 77 in der Maske gleich, 5 ohne maxLength, 2 nur anders geschrieben; Pflichtfelder 45 von 46 gleich

**Zur Umsetzung.** Trägt. Einfacher als eine Datentabelle mit Spaltendefinition sind zwei kleine Bausteine: ein Tabellenkopf mit einer Liste von Spaltentiteln und ein Leerzustand. Damit bleiben Zellen und Sonderfälle normales Markup, und der größte Teil der Einsparung ist erreicht. Schrittweises Umstellen ist richtig. E2E-Selektoren und die Ausrichtung je Spalte beachten.

## Datenbank

### B1

**Mandantenzugriff innerhalb der Kanzlei: zwei Wahrheiten, in der Datenbank nur für 19 von 56 Tabellen**

Teilweise bestätigt.

**Gültige Aussage.** In der Datenbank prüfen höchstens 18 von 56 Tabellen mit client_id den Mandantenzugriff. Die wichtigste, document, gehört nicht dazu. Bei allen übrigen hält nur TypeScript die Grenze. Ein ausnutzbarer Weg ist nicht belegt.

**Stellen.**

- `packages/db/prisma/sql/policies/client.client_isolation.sql`: nur tenant_id = app.current_tenant_id()
- Nur Tenant-Policy u. a. bei invoice, request, tax_notice, tax_deadline, gwg_check, power_of_attorney, time_entry, risk_analysis, phone_note, form_submission, client_contact
- SQL-Fassungen: app.notification_staff_can_access_client, app.notification_recipient_has_access, app.portal_inbox_staff_recipient_access, app.interaction_notification_recipients, app.workflow_prerequisite_reopened (`packages/db/prisma/sql/functions/`)
- TypeScript: `packages/db/src/staff-client-access.ts:41`, :73, :139; `apps/web/src/server/auth/rbac.ts:106`, :190
- `apps/web/src/app/staff/pruefer/_lib/datei.ts:138`: actorType STAFF für Prüferkonten
- Frühere Folgen derselben Lücke: M1 und N1 in `docs/reviews/2026-12-21-vollpruefung.md`, Commit 8715a51b (vertrauliche Mandanten in globalen Listen)

**Zur Umsetzung.** Die Richtung trägt, der Umfang nicht: Ohne document (samt document_version, das über EXISTS erbt), Termine und Kindtabellen bleibt die Lücke dort, wo die meisten Mandatsinhalte liegen. 15 Kindtabellen ohne client_id haben ebenfalls nur eine Tenant-Policy, etwa risk_marking, client_reminder_note, gwg_person_link und gwg_onboarding_draft. Reihenfolge beachten: Der Paar-Trigger liest client mit FOR KEY SHARE unter den Rechten des Aufrufers, eine Policy auf client ändert also auch Schreibpfade. B5 vorher erledigen. Sofort und klein: account_kind = 'STAFF' in app.notification_staff_can_access_client ergänzen. Das Risiko stiller Auslassungen bei Fristen ist richtig benannt.

### B2

**Zugriffsfunktion je Zeile: Posteingang 10,8 s statt 9 ms bei gleichem Ergebnis**

Bestätigt.

**Gültige Aussage.** Zugriffsfunktionen je Zeile kosten in PGlite rund 0,9 bis 1,2 ms je Verlauf, das Projekt selbst nennt rund 0,5 ms. Die Umformung senkt Zählen und Blättern auf rund 10 ms bei gleicher Sicht für alle Kanzleikonten. Für Prüferkonten wird sie enger. Betroffen sind vor allem die Ansichten Team und Alle.

**Stellen.**

- `packages/db/prisma/sql/policies/portal_inbox_thread.portal_inbox_thread_staff_select.sql`
- `packages/db/prisma/sql/policies/client_interaction.interaction_staff.sql`
- `packages/db/prisma/sql/functions/app.portal_inbox_staff_access(uuid`,uuid).sql
- `packages/db/prisma/sql/policies/notification.notification_select.sql`: vorhandenes Muster mit (SELECT …)
- `apps/web/src/server/inbox/queries.ts:300` und :303: count und findMany der Kanzleiliste unter dieser Policy
- `docs/development/module/portal-inbox.md`: eigene Messung des Projekts, rund 0,5 ms je Verlauf

**Zur Umsetzung.** Trägt und hat das beste Verhältnis von Aufwand zu Wirkung in beiden Berichten. Die engere Sicht für Prüferkonten ist gewollt, aber eine fachliche Änderung und gehört in ACCESS-CLIENT-MODE-001 und den Test. Mit portal_inbox_thread und client_interaction beginnen, auf PostgreSQL 18 nachmessen, dann den Guard gegen Zugriffsfunktionen ohne (SELECT ...) ergänzen.

### B3

**Echte Datenbank im Testprozess: 83 % der DB-Tests laufen ohne Docker**

Bestätigt.

**Gültige Aussage.** 83 % der DB-Tests laufen unverändert gegen PostgreSQL 17.5 im Testprozess. 17 % sind dort nicht belegt, darunter alle echten Nebenläufigkeitsfälle.

**Stellen.**

- `docs/reviews/2026-12-21-vollpruefung.md`, Gemeinsame Ursachen: H7, H13, H14, H15, M29, M30, M45, M46, M56, M69
- `.forgejo/workflows/ci.yml:197-203`: Job db, 19,8 Minuten plus geschätzt 11, Limit 50
- `packages/db/vitest.config.ts`: bricht ohne DATABASE_URL ab, fileParallelism false
- pnpm-lock.yaml:1333: @electric-sql/pglite 0.4.3 bereits transitiv über @prisma/dev vorhanden

**Zur Umsetzung.** Trägt als schnelle lokale Rückmeldung und für neue Action-Tests, nicht als Ersatz des Jobs db. Für die CI-Zeit gibt es einen Weg ohne Versionsunterschied, den der Befund nicht nennt: im vorhandenen PostgreSQL-18-Dienst eine migrierte Vorlage anlegen und je Testprozess per CREATE DATABASE ... TEMPLATE kopieren. Das erlaubt Parallelität bei voller Treue (nicht gemessen; heute erzwingt `packages/db/vitest.config.ts` fileParallelism false). Neue PGlite-Tests brauchen einen anderen Dateinamen als *-db.test, sonst greifen `scripts/ci/db-suites.mjs` und sein Strukturtest.

### B4

**Fachregeln doppelt in TypeScript und SQL, nur teilweise durch Gleichstandstests gebunden**

Teilweise bestätigt.

**Gültige Aussage.** Mehrere Fachregeln stehen in TypeScript und SQL, und nicht alle sind durch gemeinsame Fälle gebunden. Belegt auseinandergelaufen ist aktuell der Mandantenzugriff für Prüferkonten. Die Zahl zwölf ist eine Obergrenze.

**Stellen.**

- Mandantenzugriff: rbac.ts:106 und staff-client-access.ts:41 gegen app.notification_staff_can_access_client (auseinandergelaufen, B1)
- GwG-Freigabe: `apps/web/src/server/gwg/verification.ts:266` und :369 gegen app.gwg_check_has_confirmed_identity und app.enforce_client_allow_active_requires_gwg (Gleichstandstest freigabe-gleichstand-db.test.ts)
- Rechnungsstatus: `apps/web/src/server/invoicing/number.ts:73` (MUSS der Matrix des DB-Triggers entsprechen) gegen app.invoice_protect_update (gelesen: derzeit gleich)
- Bestandskraft-Begründung: `apps/web/src/server/fristen/eintrag.ts:86` gegen app.legal_final_reason_sufficient, 25 Leerzeichen-Codepunkte doppelt (Test vorhanden)
- DSGVO-Status: `apps/web/src/server/dsgvo/workflow.ts:7` gegen app.protect_dsgvo_terminal_evidence
- Einzelrechte: rbac.ts hasStaffPermission gegen app.expansion_staff_permission
- Aktives Mandat: `apps/worker/src/fibu/ablage.ts:164` gegen app.enforce_client_active_for_document
- fibu-Belegverweis: `apps/web/src/server/fibu/belege.ts:60`, `apps/worker/src/jobs/fibu-belege.ts:17` und `packages/db/src/fibu-bindung.ts:8` gegen app.guard_fibu_document_reference
- Leitfäden: `apps/web/src/server/knowledge/article-links.ts:7` und :15 gegen app.check_wiki_context
- Nachweissperre: `apps/web/src/server/tcms/durchfuehrung/sperre.ts:75` gegen app.tcms_gwg_evidence_tax_retention_until
- Ressourcentypen: `packages/mail/src/outbox-hint.ts:14` (6 Typen) gegen app.notification_resource_scope (über 25 Zweige)
- Mail-Aufbewahrung: `apps/worker/src/jobs/mail-outbox-retention.ts:43` und :74 gegen app.mail_outbox_purge_terminal (Test vorhanden)

**Zur Umsetzung.** Form 3 (Gleichstandstest mit gemeinsamer Fallliste) trägt und genügt fast überall. Für die Rechnungsmatrix sind das 25 Kombinationen. Form 1 (Nachschlagetabelle aus einer TypeScript-Konstante) ist aufwendiger als das Problem: Sie braucht Migration, RLS-Einordnung und Änderungsschutz und macht aus unveränderlichem Code änderbare Daten. Form 2 nur, wo ein Ja/Nein reicht. Die Trigger bleiben, das ist richtig.

### B5

**55 Paar-Trigger durch zusammengesetzte Fremdschlüssel ersetzen**

Bestätigt.

**Gültige Aussage.** 55 von 242 Triggern prüfen dieselbe Zugehörigkeit, die ein zusammengesetzter Fremdschlüssel billiger leistet; bei 10 Tabellen sind sie doppelt. Der Gewinn ist ein einfacheres Schema und rund 40 % geringere Einfügekosten an time_entry (PGlite), kein geschlossenes Sicherheitsloch.

**Stellen.**

- `packages/db/prisma/sql/functions/app.enforce_tenant_client_pair_integrity().sql`
- `packages/db/prisma/sql/triggers/*.00_tenant_client_pair_integrity.sql` (55 Dateien)
- `packages/db/prisma/schema.prisma:1700`: TimeEntry.clientId ohne Relation
- Index client_tenant_id_id_key auf client(tenant_id, id) vorhanden

**Zur Umsetzung.** Schritt 1 (10 doppelte Trigger entfernen) ist klein und trägt; `packages/db/src/__tests__/tenant-client-pair-lock.test.ts` und rls-cross-tenant.test.ts sowie ACCESS-TENANT-RLS-001 nennen den Trigger und müssen mit. Schritt 2 nur mit unveränderter Löschregel je Tabelle. Bei den SET-NULL-Tabellen den Trigger behalten, wenn Prisma die Spaltenliste nicht abbildet. Vor B1 ausführen.

### B6

**Unveränderlichkeit ist als Sperrliste formuliert und lässt neue Spalten offen**

Bestätigt.

**Gültige Aussage.** Die Sperrlisten sind heute fast vollständig, lassen aber jede neue Spalte offen. Bei der Rechnung sind auf Datenbankebene außerdem der Primärschlüssel und die Verweise auf die archivierten Belege nach dem Versand änderbar. Ob die Anwendung das je tut, ist nicht geprüft.

**Stellen.**

- `packages/db/prisma/sql/functions/app.invoice_protect_update().sql`: 21 Vergleiche
- `packages/db/prisma/sql/functions/app.poa_protect_integrity().sql`: 46 Vergleiche
- `packages/db/prisma/sql/functions/app.tax_notice_set_appeal_deadline().sql`: 40 Vergleiche bei 81 Spalten
- `packages/db/prisma/sql/functions/app.tax_notice_guard_retrieval_legacy_fallback().sql`: 40 Vergleiche
- `packages/db/prisma/sql/functions/app.protect_dsgvo_terminal_evidence().sql`: 26 Vergleiche

**Zur Umsetzung.** Die Positivliste trägt für invoice und dsgvo_request. Die im Prototyp frei gegebenen Felder document_id und xrechnung_document_id sollten nur von NULL auf einen Wert wechseln dürfen. Einfacher und ohne Eingriff in festgeschriebene Fachregeln: zuerst ein Test, der jede Spalte der geschützten Tabellen als gesperrt oder bewusst änderbar einordnet. Er verhindert die Fehlerklasse sofort, der Umbau der Funktionen kann folgen.

### B7

**Basismigration ist machbar, spart aber keine Zeit und hat eine Rechtefalle**

Bestätigt.

**Gültige Aussage.** Die Basismigration ist technisch möglich, zeitlich ohne Nutzen und noch nicht zulässig. Die Rechtefalle auf audit_log ist real und fehlt in der Beschreibung, wäre im vorgesehenen Vergleich aber aufgefallen.

**Stellen.**

- `docs/development/kanonische-sql-quellen.md`, Abschnitt Baseline der Migrationen
- git ls-tree v0.2.1 `packages/db/prisma/migrations`: 159 Migrationen
- `packages/db/prisma/init/01_bootstrap.sql` und `infra/scripts/postgres-init.sh:51`: ALTER DEFAULT PRIVILEGES
- `packages/db/scripts/migration-ledger.mjs`: Sonderfälle KNOWN_*
- `.forgejo/workflows/ci.yml:682-700`: drei Cutoff-Tests, :403 Known pre-release ledger drift

**Zur Umsetzung.** Nicht vorziehen ist richtig. Sofort sinnvoll sind nur der Satz zur REVOKE-Regel in `docs/development/kanonische-sql-quellen.md` und die fachliche Klärung von app.tax_notice_apply_calculated_reassessment.

### B8

**Policies und Trigger generieren lohnt kaum, sie zu klassifizieren und zu prüfen schon**

Bestätigt.

**Gültige Aussage.** Ein Policy-Generator spart kaum etwas. Es fehlt eine maschinell geprüfte Aussage, welche Schutzklasse jede Tabelle haben soll.

**Stellen.**

- `packages/db/scripts/verify-rls.ts`: prüft ENABLE, FORCE und policyCount > 0
- `packages/db/prisma/sql/policies` (227 Dateien), `packages/db/prisma/sql/triggers` (242 Dateien)
- Häufigste Trigger: enforce_tenant_client_pair_integrity 55, payroll_guard_scope 8, mandate_expansion_scope 6, screening_fees_immutable 5

**Zur Umsetzung.** Trägt und sollte vor B1 kommen: Die falsche Einordnung von document in B1 zeigt, dass Textsuche in Policies nicht reicht. Die Klasse sollte deshalb durch Verhalten geprüft werden, etwa wie in meiner Probe: je Tabelle eine Zeile eines vertraulichen Mandanten und die Sicht einer nicht zugeordneten Person. Das kostet eine Testdatei. Die Klassenliste kann den in der Vollprüfung geforderten Löschweg je Tabelle mitführen.

### B9

**Prisma ersetzen bringt nichts Messbares, auch nicht mit Rust**

Bestätigt.

**Gültige Aussage.** Zur Laufzeit ist Prisma kein lohnendes Ziel, auch nicht für Rust. Beim Übersetzen ist der generische Client-Typ dagegen ein messbarer Kostentreiber, der sich ohne Wechsel des ORM beheben lässt.

**Stellen.**

- `packages/db/src/prisma-adapter.ts:52` und `packages/db/src/tenant-context.ts:68`: zwei Serialisierungsschichten, begründet
- `packages/db/prisma/schema.prisma`: previewFeatures nur postgresqlExtensions, relationLoadStrategy 0 Treffer
- `apps/web/src/__tests__/list-count-guard.test.ts`
- `apps/web/src/server/documents/resumable-upload.ts:316` und `apps/web/src/app/gwg-onboarding/actions.ts:827`: Objektspeicher in offener Transaktion, absichtlich und kommentiert

**Zur Umsetzung.** Bei Prisma bleiben trägt. Ergänzen: PrismaClient in `packages/db/src/prisma-client.ts` als nicht generischen Konstruktor exportieren (siehe uebersehen).

## Leistung

### L1

**Der generische PrismaClient-Konstruktor verursacht 68 % der Typinstanzen im Typcheck**

Bestätigt.

**Gültige Aussage.** In sechs gemessenen Programmen (von 23 mit typecheck-Skript) entfallen 68 % der Typinstanzen auf den generischen Konstruktor. Die Prüfzeit dieser sechs sinkt zusammen von etwa 266 auf 169 s (minus 36 %, Einzelläufe). Große Gewinne haben evidence, gwg, mail und db. Web gewinnt nur etwa 17 % Prüfzeit. Der Web-Speicher sinkt, der Betrag schwankt mit der Speicherbereinigung (gemessen 17 % beziehungsweise 40 %).

**Stellen.**

- `packages/db/src/prisma-client.ts` (Export PrismaClient und PrismaClientInstance am Dateiende)
- `packages/db/src/client.ts:48-58` (10,1 s, 3,04 Mio. Instanzen im Programm `packages/db`)
- `packages/db/src/testing/admin-verbindung.ts` (17,2 s, 3,65 Mio. Instanzen im Programm `packages/evidence`)
- `apps/worker/src/jobs/gwg-expiry-check.ts` (7,1 s bleiben nach der Änderung; vermutlich der Vergleich PrismaClient gegen TxClient)
- `apps/web/package.json:12` (Heap-Grenze 6144 MB)
- tsconfig.base.json:24 (incremental: Wiederholungen sind schneller, die Zahlen gelten für kalte Läufe)

**Zur Umsetzung.** Ja. Kleinste Änderung mit dem größten belegten Effekt dieser Liste, reine Typänderung. Schritt 2 lässt sich als zweiter, weiterhin generischer Export nur für den einen Test lösen. Schritt 3 ist eine Vermutung und braucht eine eigene Messung. Die Reihenfolge vor Projektreferenzen ist richtig.

### L2

**Amdahl: Auf den gemessenen Seiten bringt Rust für eigenen Code höchstens rund 3 bis 4 %**

Bestätigt.

**Gültige Aussage.** Auf den gemessenen Leseseiten liegt der eigene Code bei 5 bis 7 % der CPU-Zeit, auch wenn native Aufrufe mitzählen. Die Obergrenze für einen Ersatz nur des eigenen Codes liegt bei rund 3 bis 5 % der Seitenzeit. Das gilt für Leseseiten mit Testdaten, nicht für Exporte, PDF-Erzeugung und Jobs. Die Wanduhrzeiten schwanken (bei mir Dashboard 198 und Akte 279 ms).

**Stellen.**

- Dashboard: 87,9 ms im CPU-Profil, davon React/Next 24 %, Prisma und pg 26 %, eigener Code 5,8 ms (7 %)
- Mandantenakte: 125,6 ms, davon React/Next 32 %, Prisma und pg 21 %, eigener Code 6,9 ms (6 %)
- Mandantenliste: 80,3 ms, davon React/Next 37 %, Prisma und pg 13 %, eigener Code 3,6 ms (4 %)
- Login 2 %, Rechnungen 5 %, Anforderungen 5 % eigener Code
- `packages/db/src/prisma-adapter.ts:19` (Kommentar: Prisma 7 hat keine Rust-Query-Engine mehr, sondern einen JS-Interpreter)

**Zur Umsetzung.** Ja, als Entscheidung gegen Rust mit Leistung als Begründung. Die Schwelle von 30 % ist gesetzt, nicht hergeleitet.

### L3

**Wiederholte Inline-Icons machen 61 % des HTML der Mandantenakte aus**

Teilweise bestätigt.

**Gültige Aussage.** Icons machen 61 % des Markups ohne Skripte und 44 % der gesamten Antwort der Mandantenakte aus. Über die Leitung spart ein Sprite etwa 6,5 kB. Der belegbare Nutzen ist CPU: rund 7 ms (Hochrechnung) bis 12 ms (Profil) je Aufruf dieser einen Seite.

**Stellen.**

- Mandantenakte: 373 SVGs, 172.771 Byte, 1.645 von 3.115 Elementen; eye-off 100-mal, folder-input 51-mal, tag, download und trash je 50-mal
- Mandantenliste: 108 SVGs, davon wand-sparkles/wand-2 50-mal
- 430 TSX-Dateien in `apps/web/src` und `packages/taxone-ui/src` importieren lucide-react
- Mandantenliste: React/Next 29,6 von 80,3 ms CPU

**Zur Umsetzung.** Teilweise. Das Sprite für die fünf wiederholten Icons der Dokumentenliste (embedded-view.tsx, ops.tsx) ist klein und ändert die Bedienung nicht. Ein Zeilenmenü bräuchte keinen Neubau, components/overflow-menu.tsx existiert, kostet aber einen Klick mehr. Nachrangig, weil nur eine Seite deutlich gewinnt.

### L4

**Bis zu 53 % der Datenbankrundreisen einer Seite sind Transaktionsrahmen**

Teilweise bestätigt.

**Gültige Aussage.** Der Transaktionsrahmen kostet auf dem Dashboard 27 von 51 Rundreisen. Das gilt für einen ADMIN: Eine der neun Transaktionen mit 10 Abfragen ist die Einrichtungs-Checkliste (server/setup/status.ts:35). Bei der Akte überwiegen die 52 Abfragen. Eine der beiden Serialisierungsschichten ist nach jetzigem Beleg entbehrlich.

**Stellen.**

- `packages/db/src/tenant-context.ts:159-175` (eigene Rundreise für set_config)
- `packages/db/src/tenant-context.ts` (serializeTx) und `packages/db/src/prisma-adapter.ts` (serializeTxQueryable): zwei Serialisierungsschichten, dort begründet
- 580 Textstellen withTenantContext( und 105 withSystemContext( im Produktionscode (grep, ohne Tests)
- 83 Produktionsdateien enthalten sowohl Promise.all als auch tx.-Zugriffe (grober Treffer, nicht jede Stelle betrifft eine Transaktion)
- ADR 0002, Zeile 95: Eine Transaktion pro Aufruf ist dort als messbarer Aufwand vermerkt

**Zur Umsetzung.** Schritt 1 nein: Er verlangt Werte als eingesetzten SQL-Text oder AsyncLocalStorage im sicherheitskritischsten Pfad für rechnerisch etwa 2 ms. Schritt 2 nein, solange kein Vergleich mit echtem Pool vorliegt. Schritt 3 ja. Schritt 4 ja, mit DB-Tests für Fehlerfälle. Einfacher ist: 'dismissed' in getSetupStatus zuerst lesen, das spart bei ausgeblendeter Checkliste bis zu neun Abfragen.

### L5

**ZUGFeRD-PDF misst Textbreiten mehrfach und blockiert den Webprozess**

Bestätigt.

**Gültige Aussage.** wrapToWidth misst jede Zeile je Wort neu. Bei 200 Positionen bringt ein Cache Faktor 2,8 bis 2,9, bei 3 bis 20 Positionen nur etwa 30 bis 80 ms je Rechnung. Der Hauptthread bleibt auch mit Cache mindestens etwa 100 ms blockiert (Schriften einbetten).

**Stellen.**

- `apps/web/src/server/invoicing/zugferd.ts:130-135` (textWidth)
- `apps/web/src/server/invoicing/zugferd.ts:472-501` (wrapToWidth)
- `apps/web/src/server/invoicing/archive.ts:175` (einziger produktiver Aufruf)
- Profil bei 200 Positionen: 78,5 % in fontkit layout, 46,6 % unter wrapToWidth (inklusive Zeiten)

**Zur Umsetzung.** Ja, klein und gut testbar. Die Zerlegung überlanger Wörter in Grapheme muss weiter echt messen, dort gilt die Summenbildung nicht. Die Auslagerung in einen Thread lohnt nur, wenn große Rechnungen tatsächlich vorkommen.

### L6

**Einzelabgleich mit der Sanktionsliste bereitet die ganze Liste jedes Mal neu auf**

Bestätigt.

**Gültige Aussage.** Faktor 14 bis 16 beim Einzelabgleich ist belegt. Es geht um etwa 0,17 s je manuell ausgelöster Prüfung. Die leichtere Aufbereitung im Einzelabgleich ist laut Codekommentar Absicht (core.ts, prepareEuListLazily).

**Stellen.**

- `apps/web/src/server/screening/service.ts:77-90` (include: { snapshot: true }, dann screenEu mit Rohliste)
- `packages/tax/src/screening/core.ts:174-179` (Rohliste wird je Aufruf vorbereitet)
- `packages/tax/src/screening/persistence.ts:93` (Worker bereitet einmal vor)
- `packages/tax/src/screening/prepared.test.ts:242` (Gleichheit beider Wege)

**Zur Umsetzung.** Technisch ja, aber geringe Dringlichkeit: dauerhaft etwa 62 MB im 2-GB-Webcontainer und ein Cache an einer GwG-Nachweisstelle für eine seltene Aktion. Ohne Beschwerden über die Wartezeit würde ich es zurückstellen.

### L7

**Ein Webprozess: synchrone Rechenarbeit hält alle Anfragen auf**

Teilweise bestätigt.

**Gültige Aussage.** Ein Prozess trägt im Messaufbau rund 9 Mandantenlisten je Sekunde, darüber wächst nur die Wartezeit. Einzelne synchrone Rechnungen blockieren 30 bis 320 ms. Ein gemeinsamer Thread-Helfer ist schon vorhanden, er wird für eigene Rechenarbeit nur nicht genutzt.

**Stellen.**

- `apps/web/src/server/risk/research.ts:252` (Anonymisierung im Request)
- `apps/web/src/server/export/zip.ts:174` (buildZip) und `apps/web/src/server/export/csv.ts:67` (toCsv)
- `apps/web/src/server/bwa/datev-parser.ts` (readXlsx auf dem Server)
- Thread-Umsetzungen: `apps/web/src/server/auth/password-hash-pool.ts` (416 Zeilen), `apps/web/src/server/util/worker-parser.ts` (47), `packages/mail/src/bounded-worker.ts` (84), dazu `packages/taxone-core/src/pdf/foreign.ts` (vendort)
- `infra/compose/docker-compose.app.yml:36` (ein Webdienst mit 2 GB Grenze; replicas ist in den geprüften Compose-Dateien nicht gesetzt)

**Zur Umsetzung.** Zusammenlegen spart nichts, die 50 bis 100 Zeilen sind nicht belegt. Den vorhandenen Helfer für große Texte und XLSX zu nutzen trägt. Zwei Prozesse gehen nicht über replicas: container_name taxtronik-app und der feste Host-Port in docker-compose.app.yml stehen dem entgegen, dazu kommen Slots im Prozessspeicher (export/zip.ts).

### L8

**Rest zu M104: Glocke liest bei nur einer nutzenden Person weiter alle Hinweise**

Widerlegt.

**Gültige Aussage.** M104 ist auch für eine einzelne nutzende Person behoben. Nur wenn ausnahmslos alle Hinweise dieselbe Art haben, liest PostgreSQL in der Nachstellung noch den ganzen Bestand. Die Verteilung auf Personen ist nicht die Ursache.

**Stellen.**

- Herkunft: M104 in `docs/reviews/2026-12-21-vollpruefung.md:1484`, Behebung in `docs/reviews/2026-12-21-vollpruefung-nachweise/behebung.md:3738`
- `apps/web/src/server/notifications/latest.ts:22-50`
- `packages/db/prisma/sql/policies/notification.notification_select.sql`
- Laut Behebungsnachweis rechnet der Regressionstest mit 500 fremden Hinweisen; genau diese Verteilung war auch hier schnell

**Zur Umsetzung.** Nein. Migration und Abfrageumbau sind nicht begründet. Höchstens ein zusätzlicher Testfall 'eine Person, gemischte Arten'.

### L9

**Prüfkette: Aufwand steckt in JSON und Tokenobjekten, nicht im Hashen**

Bestätigt.

**Gültige Aussage.** Der Aufwand je Ereignis (etwa 0,03 bis 0,05 ms) liegt zu fast 90 % in der Kanonisierung. Der Zeitstempel-Prototyp spart etwa 14 bis 20 % je Token. Beides ist für Nutzer nicht spürbar.

**Stellen.**

- `packages/evidence/src/chain.ts` und `packages/evidence/src/canonical-json.ts` (mehrere rekursive Durchläufe)
- `packages/evidence/src/service.ts` (record: chainValue für Hash und Speicherung)
- `packages/evidence/src/ports/rfc3161-verify.ts:276` und :311-318 (zwei verify-Aufrufe), :308 (Wurzeln je Token)
- Native Prüfung der 4 Zertifikate mit node:crypto X509Certificate: 0,66 ms, deckt aber nur die Zertifikatskette ab

**Zur Umsetzung.** Die Rust-Absage trägt. Der Nutzen der beiden kleinen Änderungen ist sehr gering, die Stelle aber beweiskritisch (AUDIT-HASH-CHAIN-001). Ich würde sie nur bei nachgewiesener Budgetüberschreitung der Vollprüfung anfassen.

## Sicherheit

### S1

**Der Webprozess kann Dokumentenspeicher und beide Sicherungskopien verändern; er braucht diese Rechte nicht**

Bestätigt.

**Gültige Aussage.** Der Webprozess hat Admin-Rechte im ganzen Objektspeicher und Schreibzugriff auf das Verzeichnis aller lokalen Sicherungen, einschließlich Full-Backup und Dateiexport. Für backups und Admin gibt es im Anfragepfad keinen Bedarf. Lesen, Schreiben, Löschen und GOVERNANCE-Bypass auf den Fachbuckets braucht das Web weiterhin.

**Stellen.**

- `infra/scripts/seaweedfs-s3.template.json:4-29` (eine Identität `taxtronik`, `Admin` in Zeile 12, PutBucketObjectLockConfiguration in Zeile 26)
- `infra/compose/docker-compose.app.yml:100-102` (Web: S3-Schlüssel und Backup-Bucket), :294-301 (Worker: dieselben Schlüssel)
- `infra/compose/docker-compose.app.yml:199-203` (Backup-Mount ohne :ro; der Kommentar sagt selbst, dass Web nur noch einreiht)
- `infra/docker/Dockerfile.web:121` (postgresql18-client im Web-Image)
- `infra/scripts/init-storage.sh:84` (backups zusammen mit general und staff-private angelegt), :98-108 (nur 90-Tage-Lifecycle)
- `apps/web/src/app/api/staff/admin/backups/[id]/download/route.ts` (endet immer mit 403 backup_download_operator_only)
- `apps/web/package.json:15-16` (Runner und Restore als CLI)

**Zur Umsetzung.** Ja, bester Sicherheitsgewinn je Aufwand. Mount, BACKUP_LOCAL_DIR und pg-Client im Webdienst können zuerst und einzeln entfallen. Die Web-Identität braucht ausdrücklich den Bypass auf gwg, sonst brechen Löschung und Upload-Kompensation. Ob SeaweedFS das je Bucket trennt, bleibt ungeprüft. Der Umzug der CLI ist optional.

### S2

**Der öffentliche Webprozess hält fast alle Schlüssel des Systems; Portal und Kanzlei laufen im selben Prozess**

Bestätigt.

**Gültige Aussage.** Codeausführung im Webprozess ergibt nahezu alle Rechte des Systems, und nur wenige Owner-Zugriffe liegen dem zugrunde. RLS hilft dagegen nicht, solange die App-Rolle Mandant und Akteur selbst setzt. Der Punkt ist als Restrisiko dokumentiert, neu ist der Abbauweg.

**Stellen.**

- `infra/compose/docker-compose.app.yml:75` (taxtronik_owner), :78, :101, :112, :120, :125, :127, :138, :139, :145, :171, :179 (weitere Geheimnisse des Webdienstes)
- `infra/compose/docker-compose.app.yml:267-357` (Worker mit nahezu gleichem Satz)
- `infra/compose/docker-compose.app.yml:194-198` und `infra/compose/docker-compose.yml:315-321` (Netze default, n8n, dienste, proxy; keines davon `internal`)
- `infra/compose/docker-compose.yml:161-163` (Redis bewusst ohne Passwort)
- `apps/web/src/server/auth/magic-link.ts` und `apps/web/src/server/auth/staff-login.ts` (sieben und sechs Owner-Zugriffe)
- Besseres Vorbild im Haus: `infra/compose/docker-compose.fibu.yml:12-14`, :396-399 (interne Netze, eigenes Egress-Netz nur für den fibu-Worker) und :177-182 (Geheimnisse je Rolle als Datei); vorläufig, fibu-Stand 517d640

**Zur Umsetzung.** Die Richtung trägt. Schritt 1 (Dateien statt Umgebung) bringt gegen Codeausführung im selben Prozess wenig. Wirksam sind Schritt 3 zusammen mit Schritt 4, das ist ein großer Umbau. Eine frühere Gegenentscheidung zu getrennten Containern fand ich in ADR 0003 und 0010 nicht. Der Ausgangsfilter muss alle vier Netze erfassen.

### S3

**Die Datenbank schützt die Kanzleigrenze, nicht die Mandantengrenze**

Teilweise bestätigt.

**Gültige Aussage.** Bei rund 34 von 56 Tabellen mit Mandantenbezug trennt die Datenbank nur Kanzleien. Mandant gegen Mandant sichert dort allein der Anwendungscode. Ein aktuelles Leck ist nicht belegt. Eine zweite Sperre hätte einen Teil der früheren Fälle verhindert, nicht M1 und M2.

**Stellen.**

- `packages/db/prisma/sql/policies/invoice.invoice_isolation.sql` (nur tenant_id = app.current_tenant_id())
- `packages/db/prisma/sql/functions/app.notification_staff_can_access_client(uuid`,uuid,uuid).sql (Zugriffsregel in SQL)
- `docs/compliance/tenancy-model.md:11-30` (Single-Tenant zuerst, Empfehlung einer Installation je Kanzlei)
- `docs/fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md` (Absatz `Vier Lesepfade und ein Schreibpfad ...`)
- `docs/reviews/2026-12-21-vollpruefung.md:468`, :478, :1514 (M1, M2, N1; behoben)
- `packages/db/scripts/verify-rls.ts:1-12` (prüft ENABLE, FORCE und mindestens eine Policy, nicht deren Inhalt)
- `docs/architecture.md`, Abschnitt Compliance-Mapping, Zeile § 203 StGB

**Zur Umsetzung.** Portalseite ja: einfacher Vergleich, keine messbaren Kosten, höchster Nutzen. Kanzleiseite nur als einmal berechnete Menge und erst danach. Gegenargument aus der Vollprüfung: Die erste gemeinsame Ursache dort ist 'Die Datenbank ist strenger als der Code' mit zehn Befunden. 40 neue sperrende Policies vergrößern genau dieses Risiko, deshalb je Tabelle ein DB-Test mit App-Rolle.

### S4

**Fremde Dateien werden mit guten Grenzen gelesen, aber neben den Geheimnissen; nötig ist Isolation, nicht eine andere Sprache**

Bestätigt.

**Gültige Aussage.** Worker-Threads begrenzen Zeit und Speicher, sie isolieren nicht. Eine zulässige BWA-Mappe von 4,5 MiB hält den Webprozess rund 3 bis 4 s an. Nicht in JavaScript liest der ClamAV-Container die Uploads. Er ist bereits getrennt (eigenes Netz ohne Objektspeicher, Redis und Postgres) und zeigt, dass das Muster im Haus schon besteht.

**Stellen.**

- `packages/mail/src/bounded-worker.ts:38-48` (Worker ohne eigene env-Angabe; der Kopfkommentar nennt den Wächter selbst keine harte Grenze)
- `apps/web/src/server/risk/extract-text.ts:61-92` (unpdf und mammoth im Thread des Webprozesses)
- `apps/web/src/app/staff/(protected)/clients/[id]/bwa/actions.ts:145` und `apps/web/src/server/bwa/datev-parser.ts:117` (readXlsx synchron im Hauptthread)
- `apps/web/src/lib/xlsx/read-xlsx.ts:41-52` (Budgets 4 Mio. Zellen, 64 und 128 MiB)
- `apps/web/src/server/client-assistance/outputs.ts:174` (PDFDocument.load auf dem Originalbeleg ohne Thread)
- `packages/mail/src/imap.ts:482` und `packages/mail/src/inbound-text.ts:54` (simpleParser im Hauptthread des Workers)

**Zur Umsetzung.** Der eigene Lesedienst trägt. Der Zwischenschritt behebt den Stillstand und entfernt die Geheimnisse aus der Umgebung. Als Schranke gegen Schadcode sollte --permission nicht verkauft werden: Die Node-Dokumentation beschreibt es als Schutz vor Versehen, nicht vor bösartigem Code (aus Kenntnis, hier nicht nachgestellt). readXlsx sofort über den vorhandenen Helfer zu führen ist der einfachste erste Schritt.

### S5

**Autorisierung ist lückenlos, wird aber überwiegend per Textsuche statt durch die Form erzwungen**

Teilweise bestätigt.

**Gültige Aussage.** Die Anmeldung ist für rund 93 % der Actions bereits durch die Form erzwungen (566 von 610 laufen über Bausteine, Delegation oder begründete Ausnahmen). Nicht strukturell erzwungen sind der Mandantenzugriff in Actions und die Autorisierung von 20 der 22 Routen außerhalb von api/staff und api/portal.

**Stellen.**

- `apps/web/src/__tests__/server-action-authz.test.ts:49-50` (Suchmuster), :214 (Funktionstext samt Kommentaren), :544
- `apps/web/src/__tests__/api-route-authz.test.ts:187` (source.includes)
- `apps/web/src/__tests__/staff-page-authz.test.ts:92-97` (source.includes)
- `apps/web/src/__tests__/server-action-style.baseline.ts:37-76` (44 handgeschriebene Actions in sieben Dateien)
- `apps/web/src/server/actions/staff-action.ts` (zentraler Baustein, guter Ausgangspunkt)

**Zur Umsetzung.** Ein kompletter Umbau auf defineAction ist dafür zu groß. Einfacher: Pflichtfeld für den Mandantenbezug in den vorhandenen Bausteinen withStaff und staffAction, dazu die 22 Routen in den Test aufnehmen. Die Einsparung von 2.500 Testzeilen ist überschätzt: module-page, fibu-route und tcms-route prüfen auch Modulbereich, Pfad, Herkunftsprüfung und Reihenfolge.

### S6

**651 Fremdpakete im Produktionsgraphen; ein nativer Bilddecoder ist offen erreichbar, obwohl die App ihn nicht nutzt**

Teilweise bestätigt.

**Gültige Aussage.** Next liefert einen ungenutzten Bildendpunkt aus und zieht sharp/libvips ins Web-Image. Eine Angriffsfläche für den Decoder ist nicht belegt. Der Gewinn beim Entfernen liegt in weniger Meldungen und einem kleineren Image. Das Worker-Image enthält für die Migration zusätzlich die Prisma-CLI samt Abhängigkeiten.

**Stellen.**

- pnpm-workspace.yaml (Block overrides; Kommentare zu sharp, libheif und librsvg)
- `apps/web/next.config.mjs` (kein Block `images`)
- `apps/web/src/proxy.ts:375-379` (_next/image vom Proxy ausgenommen)
- (404 nur bei anderem Loader oder unoptimized)
- (interner Abruf mit headers: {})
- `infra/docker/Dockerfile.worker:60-76`, :111-115 (Prisma-CLI und Migrationen im Worker-Image)

**Zur Umsetzung.** Punkt 1 ja, wenige Zeilen: Mit unoptimized antwortet Next laut next-server.js mit 404. Punkt 2 widerspricht der dokumentierten Wahl im Compose-Kommentar ('kein eigenes Image nötig') und erzeugt ein weiteres signiertes Artefakt, der Nutzen ist mäßig. Punkt 4 ist sinnvoll.

### S7

**FIDO-Attestation mit MDS und Sperrlisten kostet 2.068 Zeilen Eigenbau für ein begrenztes Zusatzziel**

Bestätigt.

**Gültige Aussage.** 2.068 Produktzeilen und etwa 3.400 eigene Testzeilen dienen dem Nachweis des Schlüsselmodells für eine optionale, standardmäßig ausgeschaltete Anmeldeart. Installationen ohne diese Anmeldeart sind von Ausfällen des Metadatendienstes nicht betroffen.

**Stellen.**

- `packages/crypto/src/certificate-path.ts` (477 Zeilen), `packages/crypto/src/crl-fetch.ts` (317); Nutzer im Produktcode: nur webauthn-attestation.ts und fido-mds-verify.ts
- `apps/web/src/server/auth/webauthn-metadata.ts` (524), `apps/web/src/server/auth/webauthn-attestation.ts` (72)
- `packages/db/src/fido-mds-snapshot.ts` (214), `apps/worker/src/jobs/fido-mds-verify.ts` (297), fido-mds-refresh.ts (83), fido-mds-trust-anchors.ts (84)
- `docs/adr/0003-zwei-auth-surfaces.md:71`, :92-93 (zusätzliche Vertrauens- und Verfügbarkeitsgrenze, Ausfall blockiert)
- `docs/assurance/known-limits.md:256-311`

**Zur Umsetzung.** Zuerst klären, ob eine Installation die Funktion nutzt. Falls nicht, ist Variante A eine saubere Vereinfachung nach Beschluss des Eigentümers. Als dritte Variante gibt es den dokumentierten Upstream-Weg, der Pfad- und Sperrlistenprüfung ohne Schutzverlust entbehrlich machen kann.

### S8

**Rust brächte hier kaum Sicherheit: Die bekannten Fehler sind Logikfehler, und fremde Dateien liest bereits speichersicherer Code**

Bestätigt.

**Gültige Aussage.** Keiner der 14 Sicherheitsbefunde vom 21.12.2026 wäre durch Rust verhindert worden. In Web und Worker lesen JavaScript-Parser die Uploads. Nativ liest nur ClamAV, und das ist schon isoliert.

**Stellen.**

- `docs/reviews/2026-12-21-vollpruefung.md:466-542` (M1 bis M9), :1512-1531 (N1 bis N5)
- `docs/reviews/2026-09-06-sicherheitspruefung-2.md:11-23` (Widerruf, Profilwechsel, Puffergrenzen: ebenfalls Logik und Ressourcen)
- pnpm-workspace.yaml (Kommentar zu sharp: libheif und librsvg; librsvg ist selbst weitgehend in Rust geschrieben)
- `apps/web/src/lib/gwg/identity-image.ts:16` und :184 (Ausweisbild und OCR im Browser)

**Zur Umsetzung.** Ja. Die Reihenfolge Prozess-, Rechte- und Datenbankgrenzen vor Sprachwechsel ist durch S1, S3 und S4 belegt. Die Zahl 14 stammt aus einer einzigen Prüfung und ist keine Statistik.
