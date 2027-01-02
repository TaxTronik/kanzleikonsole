# Umbau der Kanzleikonsole: Abschluss

Stand 31. Dezember 2026. Alle 14 CI-Jobs sind am Endstand lokal grün ([genau](#was-geprüft-ist)), ein Lauf in Forgejo steht aus. Grundlage:
[Plan](2026-12-27-strukturpruefung-und-umbauplan.md) und die Berichte zu den Etappen [1](2026-12-28-umbau-etappe-1.md), [2](2026-12-28-umbau-etappe-2.md),
[3](2026-12-29-umbau-etappe-3.md), [4](2026-12-29-umbau-etappe-4.md), [5](2026-12-29-umbau-etappe-5.md) und [6](2026-12-29-umbau-etappe-6.md). Nummern wie A8 oder C36
verweisen auf die [Liste der Entscheidungen](2026-12-30-umbau-entscheidungen.md). Keine Fachregel ist fachlich freigegeben.

**Commit-Kennungen in diesen Berichten:** `32b33fb1` ist `main` vor dem Umbau, `e293d456` Etappe 1. Die übrigen Kennungen der Konsole bezeichnen Arbeitsstände. Sie wurden vor
der Übernahme zu wenigen Commits zusammengefasst und sind im Repository nicht zu finden. In zeitlicher Folge: `c81125806` und `5ec1b295f` (30. Dezember), `38bb2c935`
(Vergleich mit `main`), `23e17691b` (erstmals alle Jobs grün), `d52b6dd31` (neue Verweise auf fibu und Tax-CMS), `e8a397f36` (alle Korrekturen zusammengeführt), `2e5069664`
(Format eines Tests), `dc28792f7` (Berichte) und `7d880eb97`, der **Endstand**. Sein Programm ist das von `e8a397f36`; neu sind BusyBox in zwei Images und
Dokumentation. Im Repository liegt der Endstand mit diesen Berichten, dem Changelog und dem nachgeführten Plan. Die Kennungen von fibu und Tax-CMS gehören zu deren
Repositories.

## Kurzfassung

- **Vorher:** Ein Webprozess mit einer Datenbankrolle bediente Kanzlei und Mandanten. Bei 100 von 162 Tabellen ließ die Datenbank Portalkontakte fremder Mandanten zu, bei 66 der
  98 Tabellen je Mandant auch nicht zuständige Mitarbeitende.
- **Jetzt:** PostgreSQL prüft Mandant, Person und Festschreibung selbst. Das Portal läuft als eigener Prozess mit eigener Adresse und eigenen Zugängen, fremde Dateien liest ein
  Dienst ohne Zugänge. Sicherung, Restore und Prüfungen laufen im Container; der Server braucht kein pnpm mehr.
- **Gewachsen:** Der Umbau hat mehr Code hinzugefügt als entfernt. Produktcode 29.102 Zeilen dazu und 21.771 weg, Tests 80.021 und 22.329, Migrationen samt Rücknahme 25.549 dazu,
  netto rund 90.600. Migrationen von 353 auf 460.
- **Tempo:** Die meisten Seiten sind 4 bis 16 ms langsamer als in `main`, die Posteingänge viel schneller. Kalender, Fristen und Arbeitskorb wurden danach noch beschleunigt
  ([Tempo](#tempo-gegen-main)).
- **Nicht fertig:** Der erste Lauf in Forgejo steht aus, die Images von fibu und Tax-CMS fehlen. Eine Probe mit echtem Altbestand gab es nicht ([Offen](#offen)).

## Bitte zuerst ansehen

Punkt 1 ist sofort zu tun, die übrigen sind zu entscheiden. Ohne Antwort bleibt, was eingebaut ist.

1. **Gehört das Eigentümerkonto von n8n der Kanzlei?** Fehlt es und ist n8n von außen erreichbar, kann es jeder anlegen, der die Adresse kennt, und danach Workflows und
   hinterlegte Zugangsdaten nutzen. Das betrifft bestehende Installationen, `main` ebenso wie `v0.2.1`. Bitte jetzt [prüfen](../operations/release.md#eigentümer-von-n8n-prüfen),
   und zwar durch Anmelden: Die Mailadresse allein beweist nichts. Ist das Konto fremd, genügt ein Zurücksetzen in n8n nicht, denn API-Key, Workflows und zweiter Faktor
   des Fremden bleiben. Dann hilft die Anleitung [Fremdes Konto aus n8n entfernen](../operations/release.md#fremdes-konto-aus-n8n-entfernen) mit einer leeren n8n-Datenbank. Sie
   ist mit n8n 2.33.7 und 3.7.4 erprobt, nicht an einer ganzen Installation von `v0.2.1` und nicht mit eigenem Proxy. Der neue Stand sperrt den Weg im verwalteten Traefik und
   in der nginx-Vorlage; ein eigener Proxy oder ein schon eingerichteter nginx braucht die Sperre von Hand.
2. **Soll eine zweite Kopie der Sicherungen außerhalb des Servers Pflicht werden?** Heute ist sie freiwillig, und wer den Server übernimmt, kann alle Sicherungen dort löschen.
   Vorschlag: ja (C1).
3. **Wer richtet die Firewallregel gegen Verbindungsfluten ein?** Ohne sie kann ein einzelner Absender alle anderen bis zu 37 Sekunden warten lassen, mit ihr 0,1. Der Betreiber
   muss sie [nach der Anleitung](../operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen) selbst einrichten; weder der Assistent noch `doctor` kümmert
   sich darum (C36).
4. **Sollen anonymisierte Mandanten beim Update ihre Zulassung verlieren, also die Freigabe für neue Dokumente und Rechnungen?** Eingebaut ist ja, und zwar ohne Meldung. Das ist
   vor dem ersten Update zu klären (A8).
5. **Dürfen vier Abläufe über den eigenen Zugriff hinausgehen?** Bei Doppelprüfung, Anlegen eines Mandanten, eigenem Timer und Zugriffsübersicht reicht die Anwendung weiter, als
   die Person sonst sehen darf. Der Plan wollte die Antwort vor der Umsetzung, sie fehlt (A1).
6. **Stimmt die Liste dessen, was Mandanten im Portal lesen dürfen?** Sie ist aus dem bisherigen Verhalten des Programms abgeleitet, nicht aus einer Fachregel. Ein Berufsträger
   sollte sie einmal durchsehen (A2).
7. **Wer trägt ein, wer für einen Mandanten zuständig ist?** Eingebaut ist: beim Anlegen, wer Mandanten anlegen darf; danach nur die Leitung. Arbeitet die Kanzlei mit
   eingeschränktem Zugriff, kann jemand einen Mandanten, den er für andere anlegt, danach selbst nicht öffnen (B5).
8. **Soll die Anwendung vor knappem Plattenplatz warnen?** Heute tut sie es nicht. Ist die Platte voll, steht auch die Kanzlei; Vorschlag: ja (C31).
9. **Dürfen Namen gesperrter Mandanten in Meldungen erscheinen?** Eingebaut ist nein, außer bei Abhängigkeiten zwischen Vorgängen. Meldungen wie „DATEV-Nummer schon vergeben“
   nennen deshalb keinen Namen; Vorschlag: so lassen (B4).

Die [Liste der Entscheidungen](2026-12-30-umbau-entscheidungen.md) hat 89 Punkte, davon drei ohne nötige Entscheidung (A3, A12, B22).

## Vor dem ersten Update nach main zu wissen

Seit `v0.2.1` gab es kein Release. Alles kommt deshalb in einem Update.

### Reihenfolge der Übernahme

1. **fibu und Tax-CMS zuerst nach `main`,** ohne Squash und ohne Rebase: fibu `f4269e469`, Tax-CMS `2c7771fc2`. Auf genau diese Commits verweisen die Dateien `VENDOR.json` der
   Konsole, und deren CI holt sie.
2. **Dann ihre Images bauen und die Digests eintragen.** `infra/compose/tcms-release.env` und `fibu-release.env` sind leer, auch in `main`; so starten verwaltete Dienste im
   Release-Kanal nicht.
   - **Images entstehen nur durch ein Tag** `vX.Y.Z` im Repository des Dienstes. Es muss zur Version in dessen `package.json` passen (Tax-CMS: `apps/api/package.json`), heute bei
     beiden `v0.1.0`. Ein Push auf `main` baut nur zur Probe und veröffentlicht nichts.
   - **Das Tag gehört auf genau den oben genannten Commit, nicht auf den Merge-Commit,** denn die Images müssen aus dem Commit stammen, den `VENDOR.json` nennt
     ([Release](../operations/release.md)). Das prüfen weder die CI der Dienste noch die Konsole.
   - **Voraussetzung** ist die Variable `REGISTRY` in Forgejo. Die Digests stehen danach in der Zusammenfassung des Laufs. Eine schon veröffentlichte Version überschreibt er nicht.
3. **Dann die Konsole nach `main`** und die CI gegen die gemergten Commits laufen lassen. Erst danach das Release.
4. **Beim Betreiber wechseln Konsole und Dienste gemeinsam:** verwaltete im selben Lauf, extern betriebene im selben Wartungsfenster, Dienst zuerst
   ([fibu](../operations/fibu-betrieb.md), [Tax-CMS](../operations/tcms-betrieb.md)).

### Vorbereiten

- **Checkliste:** Maßgeblich ist [release.md, 2.4](../operations/release.md#24-einmaliger-umstieg-von-v021) mit dreizehn Schritten vor dem Update und acht danach. Sie sagt auch,
  [was passiert, wenn ein Schritt fehlt](../operations/release.md#was-passiert-wenn-ein-schritt-fehlt). An einer Installation durchgespielt ist sie ohne die Schritte zu ELSTER,
  Traefik, n8n und Firewall.
- **Von `main` mit verwaltetem fibu:** Das Pflichtbackup der alten CLI bricht ab (`FIBU_DEPLOYMENT managed/external verlangt FIBU_SERVICE_TOKEN …`), verloren geht nichts. Zwei
  zusätzliche Angaben im Aufruf helfen ([Befehl](../operations/release.md#2-update-einspielen-betreiber-seite)).
- **`backup-full` unter `v0.2.1`** scheitert ohne root und lässt **unverschlüsselte Reste** unter `backups/full/` liegen. Schritt 11 der Liste nennt den Weg und das Aufräumen.
- **Bestand prüfen:** Sechs Migrationen können am Bestand abbrechen. Für fünf stehen [sechs Abfragen](2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update) bereit, für
  `20261231410000` die Suche im [Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration). Eine weitere zeigt
  [anonymisierte Mandanten mit Zulassung](../operations/day-2-operations.md#bestand-vor-dem-update-prüfen).
- **Eigene Skripte, Auswertungen, Sicherungen und Proxys anpassen:** `pnpm verify:chain` heißt auf dem Server `./taxtronik werkzeug verify-chain`. SQL-Auswertungen mit
  `taxtronik_app` liefern ohne angemeldete Person keine Mandantendaten. Eigene Sicherungen des Objektspeichers brauchen die Buckets `staff-private` und `eingang`. Andere Proxys
  müssen die [Anforderungen](../operations/subdomain-trennung.md#2-reverse-proxy) erfüllen; Caddy tut das nicht von selbst.

### Während des Updates

- **Ausfallzeit:** Kanzlei, Portal, Worker und n8n stehen, solange Migrationen laufen. Von `main` mit 3.009 Mandanten und 150.012 Dokumenten dauerte das Update 127 bis 136 Sekunden,
  in den ersten zwei von drei Läufen fehlten Kanzlei und Portal rund 60 davon; mit Tax-CMS und fibu waren es 215 bei wenigen Daten. Von `v0.2.1` waren es mit wenigen Testdaten 97 bis 154; mit großem Bestand ist das
  nicht gemessen ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)).
- **Sechs Migrationen brechen ab, wenn der Bestand nicht passt:** `20261228130100`, `20261228130200`, `20261228140100`, `20261231325000` und `20261231410000` bei unpassenden
  Altdaten, `20261231100000` bei einer schon vorhandenen Datenbankrolle `taxtronik_portal` mit zu vielen Rechten. Das Betriebshandbuch nennt zu jeder
  [Erkennung und Vorgehen](../operations/day-2-operations.md#abgebrochene-migration); danach `./taxtronik update` wiederholen. Nur für `20261231325000` gibt es keine allgemeine
  Bereinigung, die Zeilen sind mit dem Hersteller zu klären. Deshalb vorher mit den [Abfragen](2026-12-29-umbau-etappe-3.md#abfragen-vor-dem-update) suchen.
- **Einige Migrationen ändern Daten:** Anonymisierte Mandanten verlieren die Zulassung, Links aus der Anwendung hinaus werden geleert, Unterordner in fremdem Bereich rücken in
  ihren eigenen. Offene Unterschriftscodes sind neu anzufordern, noch nicht übertragene Meldungen aus dem Portal an das Tax-CMS werden unlesbar: vorher abarbeiten.

### Danach

- **Neu anmelden:** Mandanten müssen es immer. In der Kanzlei sollte es jede Person einmal mit Passwort tun und ungenutzte Konten sollten deaktiviert werden. Solange ein aktives
  Konto einen alten Passwort-Hash hat, dauert jede Passwortanmeldung etwa so lange wie bisher, danach rund eine Drittelsekunde weniger
  ([ADR 0025](../adr/0025-passwort-hashes-argon2id.md)).
- **`./taxtronik doctor` lesen,** besonders `VERWEISE`, `SPEICHERORTE`, `INTERNE_ABLAGE` und `N8N_EIGENTUEMER`. Er sagt nicht, ob ein vorhandenes n8n-Konto der Kanzlei gehört und
  ob ein eigener Proxy sperrt.
- **Rückweg:** nur über das Backup von vor dem Update; Eingaben danach gehen verloren. Nach `v0.2.1` braucht er pnpm und zusätzliche Handgriffe
  ([Anleitung](../operations/disaster-recovery.md#94-zurück-auf-v021)). **Vorsicht, der neueste Dump ist oft der falsche.** Richtig ist der, den das Update vor seinen Migrationen
  angelegt hat. `v0.2.1` bemerkt die Verwechslung nicht und läuft auf der Datenbank des neuen Stands. Vor dem letzten Befehl der Anleitung muss diese Abfrage 159 ergeben:

  ```bash
  docker exec taxtronik-postgres psql -U taxtronik -d taxtronik -Atc 'select count(*) from _prisma_migrations'
  ```

## Tempo gegen main

Die Tabelle fasst zwei getrennte Messungen zusammen, deren Werte sich nicht verrechnen lassen. Die ersten beiden Spalten vergleichen `main` mit dem Stand `38bb2c935` (Median
in Millisekunden, 500 Mandanten). Die letzte Spalte zeigt, was spätere Verbesserungen gegenüber `23e17691b` brachten, gemessen in vier anderen Läufen, zwei davon durch einen
unabhängigen Prüfer. Für Kalender, Fristen und Arbeitskorb liegt kein neuer direkter Vergleich mit `main` vor.

| Seite                      | Leitung, `main` → Umbau | Mitarbeitende  | Danach schneller um      |
| -------------------------- | ----------------------- | -------------- | ------------------------ |
| Mailposteingang            | 6.214 → 409             | nicht gemessen |                          |
| Posteingang aus dem Portal | 110 → 53                | 120 → 57       |                          |
| Startseite                 | 76 → 75                 | 59 → 71        | kein Unterschied         |
| Kalender                   | 465 → 483               | 475 → 495      | 129 bis 151              |
| Fristen                    | 240 → 259               | 262 → 277      | 26 bis 48                |
| Arbeitskorb                | 174 → 162               | 177 → 166      | 25 bis 37                |
| Vorgangsliste              | **100 → 130**           | 121 → 133      | neuer Index, siehe unten |
| BWA-Import                 | 63 → 74                 | **61 → 83**    | nicht geändert           |
| Startseite im Portal       | Kontakt: **73 → 116**   |                | 18 bis 19                |

- **Vorgangsliste und Portal-Startseite** bleiben langsamer als in `main`. Eine weitere Messung gegen `main` ergab mit den Verbesserungen noch 5 bis 14 und 9 bis 16 ms Rückstand.
  Hat das Portal eine abgewiesene Datei zu melden, bleiben es rund 44.
- **BWA-Import:** für Mitarbeitende in der weiteren Messung 12 bis 19 ms langsamer als in `main`, weil die Sitzung zweimal geprüft wird.
- **Warum überhaupt langsamer:** Die Datenbank prüft bei jeder Abfrage den Zugriff. Mit 20 Nutzern zugleich waren beide Stände nach dem Aufwärmen fast gleich.
- **JavaScript:** Kalender und Mandantenakte laden wieder etwa so viel wie in `main` (gepackt 229,5 und 271,4 statt 229,2 und 270,2 kB); dazwischen waren es rund 30 kB mehr.

Alle Seiten, Speicher und Grenzen der Messung stehen in [Etappe 3](2026-12-29-umbau-etappe-3.md#tempo-gegen-main), die Verbesserungen in einer [eigenen Prüfliste](2026-12-31-tempo-kalender-fristen-arbeitskorb.md).

## Wartbarkeit in Zahlen

Der Anwendungscode ist besser gegliedert, aber kaum kleiner: Der größte Kreis zwischen Modulen schrumpfte von 23 auf 8, doppelte Zeilen von 1.386 auf 883, der Client für fibu und
Tax-CMS von 4.147 auf 3.079 Codezeilen. Gewachsen sind Migrationen (44.469 auf 70.029 Zeilen), Tests (421.442 auf 476.747) und Pakete, gezählt am Stand `38bb2c935`. Eine neue Tabelle mit Mandant braucht jetzt
Einträge in vier Listen; fehlt einer, melden es Tests, bei der vierten ist das nur gelesen. [Ganze Tabelle in Etappe 4](2026-12-29-umbau-etappe-4.md#wartbarkeit-in-zahlen).

## Bewusst nicht gemacht

- **Verworfen oder zurückgestellt:** Teile in Rust, `apps/web` in Pakete aufteilen, BullMQ durch PostgreSQL ersetzen, ein gemeinsames Repository, zweiter Virenscanner oder
  Lesedienst, eigenes Portal-Image. Der Nutzen trägt den Aufwand nicht oder ist noch zu bewerten ([Plan](2026-12-27-strukturpruefung-und-umbauplan.md),
  [ADR 0027](../adr/0027-portal-eigener-prozess.md#alternativen-verworfen)).
- **Abgebrochen:** Aktionsbaustein für alle Bereiche (4.4), zu viele Sonderfälle (C22). **Wartet:** FIDO-Nachweis entfernen (5.6) auf eine Entscheidung (C12), der Schnitt von
  taxone auf dessen Repository.
- **Kein Release vor Etappe 3,** obwohl der Plan es vorsah. Deshalb kommt alles in einem Update.

## Bleibende Risiken

- **Übernommenes Portal:** Es handelt für Kontakte, deren Sitzung oder Code es währenddessen sieht, und bei fibu und Tax-CMS genügt ihm die Kennung eines Kontakts (C4). An
  fremden Vorgängen erkennt es Kennungen, einzelne Status und Fristen, keine Namen, Beträge oder Texte.
- **Es kann die Datenbank überlasten,** solange es läuft. Abhilfe ist `./taxtronik compose stop portal`; im Versuch schrieb die Kanzlei spätestens nach 6,5 Sekunden wieder.
  `docker stop` genügt nicht.
- **Es kann die Platte füllen,** rund 50 MB je Sekunde, mit Einträgen im Prüfprotokoll, die niemand löschen kann. Dann steht auch die Kanzlei, und nur ein Eingriff am Server
  schafft Platz. Verhindern lässt es sich nicht, so war es schon in `main` (C31).
- **Es kann zwei Ausgaben dauerhaft verhindern:** den DATEV-Belegexport eines Tages (B27) und das Auskunftspaket des betroffenen Kontakts, sobald es
  größer als 25 MiB wird (A23).
- **Übernommene Kanzlei, Worker oder Server:** Der Kanzleiprozess wählt Person und Kanzlei frei, der Worker umgeht die Zeilenrechte und darf Sicherungen löschen, der Server kennt
  alle Geheimnisse. Dagegen hilft eine Kopie außerhalb (C1).
- **Überlast durch einen Absender:** Hinter dem verwalteten Traefik endete in der Prüfung kein Prozess mehr, und eine einzelne Anfrage hielt Kanzlei oder Portal höchstens
  0,15 Sekunden an; das Ziel war 0,1. Gegen Verbindungsfluten hilft nur die Firewallregel (C36), und ohne passenden Proxy kann ein Absender alle anhalten
  ([Messung](2026-12-29-umbau-etappe-5.md#anfrageprüfung-gemessen)).
- **Überlast durch viele Absender** gehört vor den Server, etwa zum Anbieter.
- **Nur der Hersteller kann lösen:** PostgreSQL begrenzt Mittel je Rolle nicht. Bei SeaweedFS schließt Schreiben das Löschen ein. ClamAV kennt keine Anmeldung. Next.js lädt
  Seiten erst beim ersten Aufruf; unter Last waren Pausen bis 1,5 Sekunden zu messen, in denen auch mehrere Anfragen stecken können
  ([Messung](2026-12-30-ueberlast-durch-einen-absender.md)).
- **Steuernachrichten** teilen sich alle Kanzleien einer Installation. Eine Person kann unter der Adresse eines eigenen Feeds Meldungen für andere Kanzleien anlegen.

## Was geprüft ist

- **CI-Jobs, lokal:** Alle 14 sind am Endstand `7d880eb97` im ersten Anlauf grün, darin 339 von 339 Browsertests, 6.065 Datenbanktests und 11.716 Unit-Tests der Web-App. Auch die
  Release-Schritte ohne Geheimnisse und aus `security.yml` die Prüfung der Fremdimages und der Abhängigkeiten sind dort grün. Die Suche nach Geheimnissen lief vor
  der Übernahme an der zusammengefassten Historie, ebenfalls grün ([alle Läufe](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs)).
- **Image-Scan:** In den Images von Web und Worker gibt es keine Meldung der Stufe hoch oder kritisch mehr, zu der eine Korrektur vorliegt; vorher waren es je neun, alle in
  BusyBox. Die acht Fremdimages haben weiter hohe Meldungen, offen ist auch BusyBox im Traefik-Image ([Etappe 6](2026-12-29-umbau-etappe-6.md#bekannt-und-nicht-behoben)).
- **Ein früherer Lauf war rot:** Am Stand `5ec1b295f` blockierten sich Worker und Portal beim Absenden, ein Fehler aus dem Umbau. Er ist behoben.
- **Schlussprüfung:** Vier unabhängige Läufe fanden neun Fehler, die Nachprüfung weitere. Die dort [aufgeführten](2026-12-29-umbau-etappe-6.md#schlussprüfung) sind behoben, viele
  bestanden schon in `main`. Nicht zu beheben war, dass ein übernommenes Portal die Platte füllen kann ([Bleibende Risiken](#bleibende-risiken)).
- **Update und Rückweg an Installationen:** Am Endstand lief das Update von `main` mit Traefik, 3.009 Mandanten und 150.012 Dokumenten. Mit nginx, mit verwaltetem Tax-CMS und
  fibu und von `v0.2.1` liefen Update, Rückweg und erneutes Update an früheren Ständen (`38bb2c935`, `23e17691b`, `d52b6dd31`); am Endstand sind sie nicht wiederholt
  ([Tabelle](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)). Alle Erweiterungen und Traefik zusammen liefen nie.
- **Erstinstallation auf leeren Servern:** Zuerst kamen zwei Prüfer ans Ziel, aber **nicht allein nach der Anleitung**; der erste `deploy` scheiterte jeweils. Mit den
  Korrekturen gelang die Installation mit Traefik am Stand `e8a397f36` im ersten Anlauf, mit vorbereiteten Eingaben und ohne Mailversand. Der Weg mit eigenem nginx ist danach nicht
  wiederholt ([Einzelheiten](2026-12-29-umbau-etappe-6.md#erstinstallation-auf-leeren-servern)).

## Offen

### Vor dem Merge

- [x] **Gesamtlauf am Endstand:** alle 14 CI-Jobs, Fremdimages, Abhängigkeiten, Release-Schritte ohne Geheimnisse und das Update von `main`, alles am Stand `7d880eb97`.
      Nachweis: [Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand).
- [x] **Suche nach Geheimnissen** (Job `secrets`): vor der Übernahme an der zusammengefassten Historie, 1.522 Commits ohne Fund.
- [ ] **fibu und Tax-CMS:** Übernahme, Tags, Images und Digests wie unter [Reihenfolge](#reihenfolge-der-übernahme). Grund: gehört in deren Repositories. Beide Vertragssuiten sind mit
      den Commits am Endstand grün. Ausstehend: CI-Lauf der Konsole gegen die gemergten Commits.
      **Nachtrag 2. Januar 2027:** alle drei Repositories sind in `main`, Tags, Images und Digests fehlen noch ([Nachtrag](#nachtrag-vom-2-januar-2027-übernahme-nach-main)).

### Vor dem Release

- [ ] **Release-Schritte mit Geheimnissen:** Anmeldung an der Registry, Abgleich der Images von Tax-CMS und fibu mit der Registry, Veröffentlichung. Grund: brauchen Zugangsdaten oder
      veröffentlichen etwas. Ausstehend: erster Release-Lauf in Forgejo.

### Beim ersten Einsatz

- [ ] **Echter Altbestand.** Grund: Es gab nur Testdaten. Ausstehend: Abfragen und Zugriffsvergleich an einer Kopie der echten Datenbank.
- [ ] **Neue Installation durch jemanden, der nur die Anleitung hat.** Grund: Am Stand `e8a397f36` gelang sie im ersten Anlauf, aber mit vorbereiteten Eingaben, ohne Mailversand und
      nur mit Traefik. Ausstehend: ein Lauf allein nach der Anleitung, mit Testmail.
- [ ] **Erster Lauf in Forgejo,** auch von `vendor-rueckstand.yml`. Grund: noch nie auf dem Runner gelaufen. Ausstehend: Protokoll ansehen; die Kopie in fibu ist bereits
      veraltet.
- [ ] **Updates in weiteren Lagen:** Rückwege, Umstieg von `v0.2.1` und verwaltete Dienste am Endstand, Tax-CMS-Stand `84fc0315` als Ausgang (auf ihn verweist `main`, geprüft
      wurde ab `2467b23`), extern betriebene Dienste, alle Erweiterungen und
      Traefik zusammen. Grund: am Endstand nicht wiederholt oder nie gelaufen. Ausstehend: klären, was in Betrieb ist, dann Probe.
- [ ] **Nicht auf echter Umgebung geprüft:** Firewallregel auf einem Server, `backup-files` und `backup-offsite` gegen einen echten Bucket, Caddy, Neustart des Servers, Let’s
      Encrypt, Mailversand mit STARTTLS über Port 587, Registry mit Anmeldung, Ubuntu, Einrichtung ohne root, externe Zeitstempel, ELSTER, verwaltetes Signal, `setup.ps1` unter
      Windows. Grund: in der Testumgebung nicht vorhanden. Ausstehend: Probe je Punkt.
- [ ] **Bedienproben:** GwG-Prüfung und Anmeldelink in Safari, Anzeigen des Tax-CMS, Integrationsseite mit älterem Dienst. Grund: Nur Chromium und Firefox sind
      [geprüft](2026-12-30-bedienproben-umbau.md). Ausstehend: Durchgang am Bildschirm.
- [ ] **SP-10 aus [Etappe 2](2026-12-28-umbau-etappe-2.md#22-zugriffstest-je-action-t1):** Fehlte im Aufruf die Mandanten-ID, schrieben drei fibu-Aktionen bis zum Umbau ohne
      Zugriffsprüfung. Grund: Ob das je genutzt wurde, zeigt nur die laufende Installation. Ausstehend: dort im Prüfprotokoll `fibu.beleg.anfordern`, `fibu.beleg.erledigen`
      und `fibu.auszug.erledigen` von Personen ohne Zugriff auf den Mandanten suchen.

### Bekannt und nicht behoben

Die vollständige Liste mit Grund und nächstem Schritt steht in [Etappe 6](2026-12-29-umbau-etappe-6.md#bekannt-und-nicht-behoben). Am ehesten zu spüren:

- **Mailangaben der Ersteinrichtung** prüft niemand. Nach der Installation eine Testmail senden.
- **Traefik ohne Routen gilt als „gesund“.** Beide Adressen sind dann tot, `doctor` bemerkt es nicht.
- **Einige Meldungen nennen den Grund nicht,** etwa Mandatsstruktur und Mandatsübergabe bei fehlender GwG-Freigabe, Lohnanlagen ohne Auswahl und der Abbruch bei ungleichem
  Vertragsstand der Dienste.
- **14 Verweise ohne Mandantenbindung** nimmt die Datenbank beim Ändern an, wenn die Anwendung sie nicht abweist (C24).
- **Sehr große Bestände:** Hinweise, Verwaltung und Löschfristen brauchen bei 100.000 Einträgen rund 10 Sekunden.
- **Lücken in npm-Paketen nur in der Entwicklung:** `minimatch`, sechs Meldungen, höchstens mittel. Zu den Images siehe [Was geprüft ist](#was-geprüft-ist). Die Korrektur
  11.0.25 liegt als Zweig von Renovate bereit und darf nach der Sieben-Tage-Frist um den 1. Januar übernommen werden.

### Braucht Personen

- [ ] **Fachliche Freigabe aller 98 Regeln.** Grund: Nur ein Berufsträger darf sie erteilen. Ausstehend: Prüfung je Regel, zuerst die in
      [Gruppe A](2026-12-30-umbau-entscheidungen.md#a-fachlich-oder-rechtlich-braucht-einen-berufsträger) genannten.
- [ ] **Entscheidungen A, B und C.** Grund: vorläufig umgesetzt. Ausstehend: Antwort je Nummer; danach Regel, Umsetzung und Nachweis im selben Commit anpassen.
- [ ] **Regel und Programm widersprechen sich (A14):** Nach DSGVO-CONTACT-EXPORT-001 nennt die Auskunft an einen Kontakt nur Dokumente, die er im Portal selbst öffnen darf. Das
      Programm nennt auch gelöschte und, nach Ende seines Zugangs, alle mit bestehender Freigabe. Grund: fachliche Frage, nach `AGENTS.md` gemeldet und nicht aufgelöst.
      Ausstehend: Entscheidung eines Berufsträgers, danach Regel oder Programm samt Test anpassen.
- [ ] **Vorschlag zu `AGENTS.md`:** „Abhängigkeiten und Deployment“ Nr. 4 nennt einen pnpm-Pin in `scripts/ops-lib.sh`, den es dort nicht mehr gibt. Grund: Die Datei enthält
      Vorgaben des Inhabers und ist nicht geändert. Ausstehend: Satz streichen oder bestätigen.

## Nachtrag vom 2. Januar 2027: Übernahme nach main

- [x] **Alle drei Repositories stehen in `main`,** durch Vorspulen und ohne Merge-Commit: Tax-CMS `2c7771fc2`, fibu `efd0a78a7`, Konsole `3a6221ccb`. Nachweis: Kennungen nach
      dem Push auf dem Server abgefragt.

Der erste Lauf in Forgejo war danach in fibu und in der Konsole rot. Ursache waren Tests, eine Abhängigkeit und der Workflow; am Programm der Konsole und von fibu war nichts zu
ändern.

- [x] **js-yaml in fibu:** 4.3.2 hat die hohe Meldung GHSA-2xrw-5p2q-h55j, und an der Abhängigkeitsprüfung hängt auch der Bau der Images. Ursache: Die Meldung ist jünger als der
      letzte grüne Lauf von fibu. In der Konsole war sie schon [behoben](2026-12-29-umbau-etappe-6.md), fibu wurde dabei nicht mitgeprüft. Behoben mit 4.3.3, direkt und über
      xmlbuilder2. Weitere Einstiege: `pnpm audit --prod` ist in Tax-CMS und Konsole ohne hohe Meldung. Nachweis: derselbe Befehl in fibu grün, dazu frische Installation mit
      leerem Store.
- [x] **Tests, die mit dem Jahreswechsel rot wurden:** drei in fibu (Widerruf einer Prüferfreigabe zweimal, FIBU-AUDITOR-ACCESS-001; Ablieferung eines Zeitstempels) und zwei in der
      Konsole (`gwg-retention-count`, GWG-RETENTION-DESTRUCTION-001; `staff-search-db`). Ursache: Sie mischten feste Zeitpunkte um den 1. Januar 2027 mit der echten Uhr. Regeln und
      Umsetzung sind unverändert; Belege aus 2027 werden richtig erst 2033 löschreif. Nachweis: alle DB-Suiten am 2. Januar 2027 grün, in der Konsole 6.065 Tests, in fibu und
      Tax-CMS je zwei Durchgänge.
- [x] **`migrationsabbrueche` je nach Reihenfolge rot:** `angriff-portal-speicherorte` ließ einen Postfach-Anhang ohne gültigen Mandanten zurück, den spätere Dateien derselben
      Datenbankkopie erbten. Gesucht wurde mit einer Abfrage nach jeder der 200 Testdateien: nur diese eine. Nachweis: in fester Reihenfolge ohne die Korrektur drei Fehler, mit ihr
      keiner.
- [x] **Zeitgrenzen im Job `upgrade-path`:** Er betrieb PostgreSQL mit fsync, der Job `db` nicht. `role-settings` brauchte 33 statt 1 Sekunde, `client-access-comparison` riss 60
      Sekunden. Der Schritt des Jobs `db` steht jetzt auch dort. Nachweis: Der Job ist auf dem Runner an `c9b762662` grün (Lauf 1944).
- **Maßgeblich für Tag und Images von fibu ist jetzt `f4269e469`,** nicht mehr `efd0a78a7`. Die Vertragsdateien sind unverändert, `VENDOR.json` nennt den neuen Commit. Images und
  Laufprobe waren am Commit davor (`50901b39e`) lokal grün; seither kam nur ein Eintrag im Fachkatalog dazu. Er hatte beim ersten Push gefehlt, das Diff-Gate war dort rot.

Der zweite Lauf (1944 und 1945, Konsole `c9b762662`) bestätigte diese Korrekturen und war noch in drei Jobs rot. Wieder lag es an Tests und am Prüfskript, nicht am Programm.

- [x] **Zeitgrenzen der DB-Suiten auf dem Runner:** Ein Test legt 40.000 Belege in einer Transaktion an und riss die Vorgabe von Prisma (5 Sekunden) um eine halbe. Ursache: Der
      Runner ist zeitweise mehrmals langsamer als der Entwicklungsrechner. Gesucht wurde auf zwei Wegen: gegnerisch geprüfte Durchsicht des Codes, und alle DB-Suiten mit gebremster
      CPU, im Mittel 4,5-mal langsamer als der Runner. Angehoben sind die Grenzen der Testverbindungen und der betroffenen Tests, nie die des Programms. `role-settings` und weitere
      warteten bis zu 30 Sekunden auf eine Sperre, die ein anderer Test so lange hält; das Warten zählt jetzt mit Reserve. Nachweis: dieselben gebremsten Läufe, 6.065 Tests; was
      dabei noch riss, ist korrigiert und einzeln wiederholt.
- [x] **Ops-Tests fragten den echten Port 3001 ab:** Sie spielen ein Deployment durch und brachen ab, wenn auf dem Runner gerade ein anderer Job dort lauschte. Nachweis: mit belegten
      Ports vorher 16 Tests rot (14 in `ops-lib`, je einer in `ops-tcms` und `ops-fibu`), jetzt keiner von 400. Die echte Portprüfung behält ihren eigenen Test.
- [x] **Job „Produktionsimages und ClamAV-Engine“:** Die NVD antwortete mit 503, ohne Herstellerstand endet die Prüfung zu Recht rot. Kein Image hatte einen blockierenden Befund. Das
      Skript wartet jetzt zwischen sechs Wiederholungen je 30 Sekunden. Ein längerer Ausfall bleibt ein Fehler.
- [ ] **Zeitgrenzen in fibu:** Die Durchsicht nennt acht Stellen, die bei fünffacher Dauer reißen könnten: `migrate.db.test.ts`, `mandant.testhilfe.ts`,
      `portal-monatslauf.db.test.ts`, `festschreibmenge.db.test.ts`, `werkstatt.db.test.ts`, `grosse-bestaende.db.test.ts`, `export-erzeugen.db.test.ts` und `beenden.db.test.ts`.
      Grund: Auf dem Runner riss keine davon, und eine Änderung verschöbe den Commit für Tag und Images. Ausstehend: mit der nächsten Änderung an fibu anheben.
- [ ] **CI in Forgejo.** Grund: Der Lauf mit den letzten Korrekturen beginnt erst mit ihrem Push. Ausstehend: Ergebnis aller Jobs der Konsole ansehen; Tax-CMS ist an `2c7771fc2` in allen Jobs grün.
