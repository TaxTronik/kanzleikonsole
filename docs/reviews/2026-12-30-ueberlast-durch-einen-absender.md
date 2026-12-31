# Überlast durch einen Absender (30. Dezember 2026)

- Frage: Kann ein einzelner Absender ohne Anmeldung Portal, Kanzlei oder Traefik beenden oder für andere anhalten?
- Ziele: Keine Anfrage hält einen warmen Webprozess länger als 100 ms an, kein Prozess endet, andere warten höchstens fünf
  Sekunden. Hängt ein Hilfsdienst, trifft das nur, wer ihn braucht.
- Messungen: Stände `0438e0e73` bis `c24312933`, gebaute Anwendung hinter dem ausgelieferten Traefik 3.8.3 mit den Grenzen
  aus Compose, ein Absender mit 1.000 Verbindungen und 10 MB/s, Rechnerlast 9 bis 61. Der Startbefehl war zuletzt der des
  Web-Images, das Image selbst war nicht neu gebaut. Die Messprotokolle liegen nicht im Repository.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Tests: nach dem Zusammenführen mit den übrigen Änderungen der Etappe 2 erneut ausgeführt, siehe [Prüfung](#prüfung).
- Gelesen: [Umbau, Etappe 2](2026-12-28-umbau-etappe-2.md), [Traefik 3.8.3](2026-12-27-traefik-3-8-3.md) (N101: sechs Uploads
  je Adresse) und die [Vollprüfung vom 21. Dezember](2026-12-21-vollpruefung.md).
- Regeln: keine fachliche Regel geändert. Die technischen Grenzen am Speicher und beim CSV-Import nennt die Ausnahme
  FK-EXC-20261230-409. Eine fachliche Freigabe ist damit nicht verbunden.

## Befunde

- [x] **Wartezeit anderer:** Node nimmt je Durchlauf der Ereignisschleife eine neue Verbindung an. Begannen alle bereiten
      Anfragen im selben Durchlauf, warteten andere bis zu 27 s. Jetzt beginnt je Durchlauf eine.
      **Nachweis:** „beginnt je Durchlauf der Ereignisschleife eine Anfrage und keine, deren Absender auflegte“ in
      `anfragepruefung.test.ts`; wie lange andere höchstens warten, steht unter
      [dritte Prüfung](#nachtrag-31-dezember-2026-dritte-prüfung).
- [x] **Abgebrochene Anfragen zählten am Proxy nicht**, beschäftigten den Webprozess aber weiter. Jetzt gilt je Absender
      zusätzlich eine Grenze von 200 je Sekunde, im Stoß bis 1.000.
      **Nachweis:** `traefik-echt.test.mjs` am echten Traefik, `nginx-template.test.mjs`.
- [x] **Traefik lief über HTTP/2 voll:** Er hält die Kopfzeilen jeder Anfrage, bis die Antwort abgeholt ist. Jetzt sind es
      höchstens 16 Ströme je Verbindung und 16 KB Kopfzeilen.
      **Nachweis:** „begrenzt die Anfragen je Sekunde und die Ströme einer Verbindung“ und „weist Kopfzeilen ab, die Node
      nicht annähme“, ebenda; gemessen höchstens 1,17 von 2 GB, kein Neustart.
- [x] **Feldname mit BOM oder Text in UTF-16 umging die Zählung.** Feldnamen sind jetzt druckbares ASCII.
      **Nachweis:** `angriff-feldname-bom.test.ts`, `angriff-feldzeichensatz.test.ts`, `anfrageleser-vergleich.test.ts`.
- [x] **Teure Formulare:** Gezählt wird jedes Zeichen eines Verweises, Felder und Einträge teilen sich eine Grenze. Formulare
      ohne JavaScript haben höchstens 10 MB; größer dürfen nur die Uploadrouten sein.
      **Nachweis:** „begrenzt den Pfad eines einzigen Verweises“, „teilt die Grenze zwischen Feldern und JSON-Einträgen auf“
      und „nimmt an jeder Route, die Dateien liest, so große an wie sie“ in `anfragepruefung.test.ts`.
- [x] **Hängender Virenscanner oder Object Store** hielt Uploads bis zu 198 s auf und sperrte auch Uploads, die ihn nicht
      brauchen. Webprozesse geben jetzt nach fünf Sekunden ohne Fortschritt auf und fragen fünf Sekunden lang nicht erneut;
      beim Virenscanner fragen sie alle zwei Sekunden nach, ob er noch lebt. Im Worker wartet niemand: Er behält 30 Sekunden,
      damit Ablage und Aufräumen auf einer langsamen Platte nicht scheitern.
      **Nachweis:** `s3-timeouts.test.ts` und `lazy-config.test.ts` („wartet im Profil …“ für beide Seiten); gemessen endet
      ein Upload nach 4,2 s (Virenscanner) und 5,6 s (Object Store).
- [x] **AAAA-Record vor dem verwalteten Traefik:** `./taxtronik doctor` warnt. **Nachweis:** `ops-lib.test.sh`.
- [x] **Höchstens 100 ms je Anfrage bis 10 MB:** 31 Arten je Prozess, je 40-mal, hielten einen warmen Prozess höchstens 59 ms
      (Portal) und 73 ms (Kanzlei) an. Viele kleine Objekte lagen in der Kanzlei zunächst darüber, bis 177 ms: Eine einzelne
      Speicherbereinigung dauerte bis 126 ms. Das Web-Image startet Node deshalb mit `--max-semi-space-size=8`.
      **Nachweis:** abwechselnd gemessen 0 von 360 Anfragen über 100 ms statt 9 von 360.
- [ ] **Höchstens 100 ms bei Server-Actions mit 26 MB:** Werte und offener Rest stehen unter
      [dritte Prüfung](#nachtrag-31-dezember-2026-dritte-prüfung).

## Was Berechtigte behalten

- [x] Uploads bis 25 MB in Portal und Kanzlei, auch über eine langsame Leitung (90 KB/s, 281 s bei einer Frist von 300 s),
      Anmeldelink, Unterschrift und Abmeldung. Bedienprobe durch Traefik am Stand `0438e0e73`.
- [x] Büro hinter einer Adresse, Browser laden in drei Sekunden die Oberfläche neu: bei 20 meist kein `429`, in der Kanzlei in
      zwei Läufen welche (einmal 1, einmal 29 auf stark belegtem Rechner). Bei 30 hatte etwa jeder zweite Lauf einzelne, bei 40
      jeder; das nennt [initial-deploy.md](../operations/initial-deploy.md).
- [x] Neue Obergrenzen: CSV-Import der BWA 1 Mio. Zeichen (vorher 2), n8n-Callbacks 2 MB (vorher 10), Formulare ohne
      JavaScript samt Dateien 10 MB. **Nachweis:** `import-form.test.tsx`, `anfragepruefung.test.ts`.

## Beim Ausrollen beachten

- Das Web-Image ist neu zu bauen (Startbefehl).
- Traefik startet beim Update neu, die Grenzen stehen in `docker-compose.traefik.yml`.
- Wer die nginx-Vorlage nutzt, übernimmt sie neu (Zonen `taxtronik_anfragen`, `taxtronik_skripte`, `taxtronik_takt`).
- Andere Proxys müssen die Anforderungen in [subdomain-trennung.md](../operations/subdomain-trennung.md) erfüllen.

## Prüfung

Lokal am zusammengeführten Stand `fd4d51692`, mit echtem PostgreSQL 18 und Traefik 3.8.3. Danach änderten sich nur ein Test
des Belegexports und Berichte:

| Prüfung                                                                   | Ergebnis                                |
| ------------------------------------------------------------------------- | --------------------------------------- |
| Unit-Tests Web, Worker, `packages/storage`                                | 11.664, 783 und 178 bestanden           |
| Datenbanktests `packages/db`, Web, Worker, Evidence, Mail                 | 2.768, 2.706, 418, 133 und 25 bestanden |
| `traefik-echt.test.mjs`, `nginx-template.test.mjs`, `ops-lib.test.sh`     | grün                                    |
| `pnpm lint`, `docs:check`, `fachkatalog:check`, `fachkatalog:diff`, Typen | grün                                    |
| Lastmessungen und Bedienproben                                            | nicht wiederholt, Stände siehe oben     |

## Offen

- [ ] **Lauf in Forgejo.** Lokal bestand die volle Browsersuite am Stand `bf5665728` (331 Tests) und am
      [Endstand](2026-12-31-umstieg-und-rueckweg.md#endstand) (339).
- [x] **nginx unter Last:** in der dritten Prüfung gemessen, siehe dort. Wie viel Speicher festgehaltene Ströme dort kosten,
      ist weiter nicht gemessen.
- [ ] **Mehrere tausend Verbindungen** eines Absenders, die nichts abholen, sind nicht gemessen. Die Regel für die Firewall in
      [initial-deploy.md](../operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen) lässt 500 zu.
- [ ] **Proxy ohne Container auf demselben Rechner:** Dort gilt die Grenze von zwei Uploads im Webprozess nicht. Nur gelesen.
- [ ] **Langsame Platten:** Braucht der Object Store mehr als fünf Sekunden je Antwort, scheitert jeder Upload aus dem Browser
      (dritte Prüfung). Ob das auf echten Platten vorkommt, ist nicht gemessen.
- [ ] **Pausen unter Last:** In rund acht Minuten kamen im Portal 7 und in der Kanzlei 10 Pausen über 100 ms vor, höchstens
      1.540 ms. Darin stecken mehrere Anfragen oder das Laden von Seiten nach dem Start.

## Nachtrag 31. Dezember 2026: zweite Prüfung

Eine unabhängige Prüfung des Standes `c24312933` fand weitere Wege; keines der Ziele war damit erreicht. Die Haken oben gelten
nur für die dort genannten Fälle. Alle Befunde der zweiten Prüfung sind behoben. Gemessen am Stand `e752cf883`, wieder mit einem
Absender, 1.000 Verbindungen und 10 MB/s.

- [x] **Langer `User-Agent`** (hoch): 14.500 Zeichen hielten einen Webprozess je Anfrage bis 1,7 s an, andere warteten bis 37,7 s.
      Ursache: Next sucht darin mit quadratischer Laufzeit nach Suchmaschinen. Ab 1.000 Zeichen antwortet die App mit 431, bevor
      Next die Anfrage sieht. **Nachweis:** `angriff-user-agent.test.ts`; andere warten höchstens 62 ms auf vier Kernen.
- [x] **Text statt Objekt an `uploadIdImageAction`** (hoch, ohne Anmeldung erreichbar): bis 1,2 s je Anfrage. Ursache: `...input`
      vor der Prüfung. Die Aktion übernimmt nur noch die drei bekannten Angaben. Andere Stellen mit diesem Muster: keine.
      **Nachweis:** `angriff-upload-argument.test.ts`; 240 Aufrufe mit 1,99 MB dauerten samt Übertragung höchstens 116 ms, die
      Anwendung stand dabei nie über 100 ms.
- [x] **Traefik lief über HTTP/2 weiter voll** (hoch): Er hält Kopfzeilen und angefangene Rahmen je Verbindung fest. HTTP/2 ist
      abgeschaltet, die Grenze von 16 Strömen entfällt. Port 80 nahm HTTP/2 auch ohne TLS an und ließ sich noch schneller füllen.
      **Nachweis:** `traefik-echt.test.mjs`; derselbe Angriff belegt höchstens 44 MB, der schlechteste über HTTP/1.1 rund 240 von
      2.048 MB. Der offene Punkt „Mehr als rund 1.500 Verbindungen“ beruhte auf HTTP/2.
- [x] **RSA-4096-Schlüssel** (hoch): Handschläge ließen andere auf vier Kernen bis 14,9 s warten. Traefik nutzt P-256 und nimmt
      die teure Kurve P-521 nicht mehr an. **Nachweis:** `angriff-traefik-schluessel.test.mjs`, `traefik-echt.test.mjs`; höchstens
      1,5 s auf vier Kernen, solange der Absender auf die Antwort wartet. Legt er sofort auf, siehe dritte Prüfung.
- [x] **Stehender Hilfsdienst sperrte fremde Importe** (mittel): Ursache war die gemeinsame Grenze von sechs Uploads je Adresse.
      Sie ist in beiden Proxys entfallen; den Speicher begrenzt das `/tmp` von Traefik. Steht ein Dienst, scheitern weitere Uploads
      sofort, und alle fünf Sekunden prüft eine Anfrage, ob er wieder da ist. Der Virenscanner gilt schon nach zwei Sekunden ohne
      Antwort als ausgefallen. **Nachweis:** `traefik-upload.test.mjs`, `lazy-config.test.ts`, `s3-timeouts.test.ts`; 0 von 415
      fremden Importen scheiterten (vorher 355 von 493). Importe über 2 MB warten einmalig rund 10 s, siehe dritte Prüfung.
- [x] **Hängende Downloads sperrten die Seiten desselben Büros:** `/api/` zählt in beiden Proxys getrennt. **Nachweis:**
      `traefik-echt.test.mjs`, `nginx-template.test.mjs`; Anmeldeseite und Übersicht antworten mit 200.
- [x] **Flut über eine Verbindung auf vier Kernen** (mittel, bis 5,3 s): Je Verbindung beantwortet Traefik höchstens 30 Anfragen,
      auf Port 80 eine. **Nachweis:** `traefik-echt.test.mjs`; höchstens 2,6 s, einmal 4,8 s auf anderweitig
      belegtem Rechner; ohne die Grenze bis 18 s.
- [x] **Betriebsdoku nannte widerlegte Werte** (niedrig): [initial-deploy.md](../operations/initial-deploy.md) nennt die Werte
      der dritten Prüfung.
- [x] **25 MB mit 90 KB/s brauchten 293 von 300 s** (niedrig): Die Frist beträgt 360 s. **Nachweis:** angenommen nach 281 s.
- [x] **Feldname mit BOM, abgebrochene Anfragen, mehrere Routen zugleich, Formulare mit Dateien, große Addison-CSV:** in der
      zweiten Prüfung bestätigt behoben. Mehrere teure Lasten zugleich ließen andere auf vier Kernen höchstens 2,6 s warten.
- [x] **N101 aus der [Traefik-Prüfung](2026-12-27-traefik-3-8-3.md):** Zwölf Uploads zu 25 MB zugleich, je zwei von sechs
      Adressen, ergeben zwölfmal 200; in `/tmp` lagen höchstens 274 von 512 MB. Den siebten Upload auf demselben Host lehnt
      Traefik nicht mehr ab, mehr als zwei je Absender weiterhin mit `429`.

### Beim Ausrollen zusätzlich beachten

- Traefik holt beim ersten Start neue Zertifikate mit EC-Schlüssel (`acme-ec256.json`). Port 80 muss dabei aus dem Internet
  erreichbar sein ([Umstieg](../operations/release.md#24-einmaliger-umstieg-von-v021)).
- Beide Adressen sprechen hinter dem verwalteten Traefik nur noch HTTP/1.1.

### Weiter offen

- [ ] Lädt eine Adresse zwei Dateien hoch, während der Virenscanner ausfällt, wartet ihr dritter Upload rund zwei Sekunden mit
      `429`.

## Nachtrag 31. Dezember 2026: dritte Prüfung

Eine weitere unabhängige Prüfung am Stand `e752cf883` fand drei Wege, die ein Ziel verletzten, und drei Lücken in der
Betriebsdoku. Kein Prozess endete: Traefik belegte höchstens 186 von 2.048 MB. Die Werte ohne eigenen Stand stammen aus dieser
Prüfung, die Behebung ist am Stand `39abe18b9` gemessen.

- [x] **Inhalt, der der Trennzeile ähnelt** (hoch, ohne Anmeldung): 26 MB aus dem vorletzten Zeichen der Trennzeile hielten einen
      Webprozess bis 590 ms an, 5 MB schon über 120. Ursache: Busboy rückt bei solchem Inhalt je Schritt ein Byte vor. Nach
      bestandener Prüfung steht jetzt in Kopf und Inhalt eine gleich lange Trennzeile, die der Absender nicht kennt. Die Suche
      nach dem Ende eines Teilkopfs endet nach 8 KB, Trennzeilen unter 30 Zeichen sendet kein Browser, sie werden abgelehnt.
      Weiterer Einstieg derselben Ursache: die eigene Suche nach den Trennzeilen, am Stück bis 174 ms; sie läuft jetzt mit,
      während der Inhalt eintrifft. **Nachweis:** `angriff-trennzeile.test.ts`, `anfrageleser-vergleich.test.ts`; gebaute Anwendung,
      siehe [Messung](#messung-mit-26-mb). 144 Uploads mit den Trennzeilen von Chrome, Firefox, curl und Node, auch in
      Anführungszeichen und mit der alten Trennzeile im Inhalt, direkt und durch Traefik: Prüfsumme in der Datenbank gleich.
      Acht weitergeleitete Aktionen mit 26 MB: 200. BWA-Importe und Lohnanlagen bis 24 MB mit Chromium und Firefox: angenommen.
- [x] **Gehaltene Uploads** (mittel, bei der Behebung gefunden): Die Warteschlange hielt den Inhalt eines Uploads fest, bis die
      Antwort abgeholt war, bei 20 Uploads zu 4 MB 84 MB. **Nachweis:** `angriff-gehaltener-inhalt.test.ts`; jetzt 4 MB.
- [ ] **Verbindungen aufbauen und auflegen** (hoch): Andere warteten auf vier Kernen bis 37 s. Ursache: Traefik kommt mit dem
      Annehmen nicht nach, und der Kernel verwirft neue Verbindungen aller. Die bisher empfohlene Regel zählte offene
      Verbindungen, mit ihr waren es noch 12 s. Weder App noch Traefik können das begrenzen;
      [initial-deploy.md](../operations/initial-deploy.md#verbindungen-je-adresse-in-der-firewall-begrenzen) nennt jetzt eine
      Regel für neue Verbindungen je Sekunde. **Offen, bis der Betreiber sie auf dem Server eingerichtet hat:** Mit der
      Auslieferung allein ist das Ziel von fünf Sekunden nicht erreicht.
      **Nachweis der Regel:** ausgelieferter Traefik mit veröffentlichten Ports an einem eigenen Docker-Dienst im Container, je
      drei Läufe zu 30 s ohne und mit Regel: auf vier Kernen 36,0 s und 35 ms, auf acht 36,0 s und 24 ms, auf 16 (acht
      physischen) 5,4 s und 25 ms. Die Prüfung davor hatte auf acht Kernen 19,6 s und auf 16 keine Wartezeit gemessen. Über IPv4
      und IPv6, in `DOCKER-USER` und in `INPUT`, gelangen je Adresse 100 neue Verbindungen je Sekunde und 500 offene. In einem
      Container mit systemd standen die Regeln nach drei Neustarts und einem Neustart nur des Docker-Dienstes wieder.
- [ ] **Object Store bleibt stehen** (mittel): Fremde Importe über 2 MB warten einmalig rund 10 s statt 0,35 s, weil beide Plätze
      für große Uploads erst nach fünf Sekunden frei werden. Sie scheitern nicht. Bewusst so belassen und in
      [day-2-operations.md](../operations/day-2-operations.md#object-store-oder-virenscanner-antwortet-nicht) beschrieben.
- [x] **Langsamer Object Store** (niedrig, Doku): Braucht er sechs Sekunden je Antwort, enden 12 von 12 Uploads mit `500`, bei
      dreien gelingen alle. Bis zur ersten Etappe lag die Frist bei 30 s. Steht ebenfalls dort.
- [x] **Alte `acme.json`** (niedrig, Doku): Sie behält den RSA-Schlüssel. Wann und wie man sie löscht, steht beim
      [Umstieg](../operations/release.md#24-einmaliger-umstieg-von-v021). **Nachweis:** Der Befehl lief in einem ebenso
      abgeschotteten Traefik-Container; Traefik lief weiter.
- [x] **nginx-Vorlage unter Last:** 1.000 offene Verbindungen, abgebrochene HTTP/2-Ströme und fehlende Skripte ließen andere
      höchstens 0,6 s warten, Verbinden und Auflegen auf vier Kernen 5,2 s.

### Messung mit 26 MB

Gebaute Anwendung in der Laufzeit des Web-Images, warm, 60 Anfragen je Fall und Prozess (Uploadroute: je Inhalt), abwechselnd
mit dem Stand davor. Größte Pause eines Prozesses je Anfrage:

| Inhalt                                     | vorher Median | höchstens | über 100 ms | jetzt Median | höchstens | über 100 ms |
| ------------------------------------------ | ------------- | --------- | ----------- | ------------ | --------- | ----------- |
| vorletztes Zeichen der Trennzeile (Chrome) | 358 bis 400   | 581       | 120 von 120 | 43 bis 46    | 106       | 2 von 120   |
| Trennzeile aus einem Zeichen, 70-mal       | 389 bis 446   | 643       | 120 von 120 | 0 bis 47     | 80        | 0 von 120   |
| Trennzeile mit Wiederholungen              | 197 bis 234   | 333       | 120 von 120 | 43 bis 49    | 118       | 3 von 120   |
| Teilkopf ohne Ende                         | 171 bis 217   | 238       | 120 von 120 | abgelehnt    | 0         | 0 von 120   |
| Blöcke aus je einem Zeichen                | 69 bis 124    | 142       | 46 von 120  | 52 bis 58    | 148       | 26 von 120  |
| gewöhnlicher Inhalt                        | 40 bis 46     | 96        | 0 von 120   | 43 bis 52    | 100       | 0 von 120   |
| Uploadroute des Portals, 25 MB             | 96 bis 100    | 111       | 33 von 120  | 69 bis 72    | 100       | 0 von 120   |

Durch Traefik lagen 2 von 160 Anfragen darüber, höchstens 125 ms.

### Weiter offen nach der dritten Prüfung

- [ ] **Höchstens 100 ms bei 26 MB** ist nicht in jedem Fall erreicht: 31 von 1.200 Anfragen lagen darüber, höchstens 148 ms, davon
      26 mit Blöcken aus je einem Zeichen. Der Rest der Zeit geht in das Kopieren der Dateien und in Speicherbereinigungen.
- [ ] Die Regeln für die Firewall sind in Containern geprüft, nicht auf einem Server und nicht neben `ufw` oder `firewalld`.
- [ ] Viele Adressen zugleich umgehen eine Grenze je Adresse. Nicht geprüft.
- [ ] Lauf in Forgejo. Lokal grün am Stand `5fa0f09a7`: `pnpm lint`, Typen, `docs:check`, `fachkatalog:check`,
      `fachkatalog:diff`, Unit-Tests (Web 11.703) und die volle Browsersuite (334). Datenbanksuiten und Bau der Images standen
      dort aus; am Stand `e8a397f36` sind sie grün ([Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).

## Nachtrag 31. Dezember 2026: Gegenprüfung der dritten Behebung

Geprüfter Stand `18870ac7a`, gebaut und gemessen wie oben; die Fälle liefen zusätzlich je an einem frisch gestarteten Prozess.
Erst dadurch fiel der erste Punkt auf: Nach vielen großen Uploads liest derselbe Prozess lange Feldnamen viermal so schnell.

- [x] **Lange Feldnamen** (hoch, ohne Anmeldung, schon vor dieser Behebung): 2.400 Felder mit je 800 Zeichen im Teilkopf, zusammen
      2 MB, hielten Portal und Kanzlei durch Traefik bei jeder Anfrage an, im Median 316 bis 346 ms, höchstens 368. Nach 300 Seiten
      und 300 kleinen Aktionen war es ebenso. Ursache: Busboy geht jeden Teilkopf Zeichen für Zeichen durch, und
      Namen zählten nur als Text. Je 64 Zeichen eines Namens zählen jetzt wie ein weiteres Feld; die gelesenen
      Formulare der Anwendung bleiben mit Kennung im Namen darunter. **Nachweis:** „zählt lange Feldnamen wie weitere Felder, Dateinamen nicht“; gebaute
      Anwendung: `413`, keine messbare Pause.
- [x] **Formular ohne jeden Inhalt, gestückelt angekündigt** (niedrig, durch die neue Trennzeile entstanden): Das Ersetzen warf im
      HTTP-Parser, und die Antwort blieb aus. Der Prozess lief weiter, durch Traefik kommt es nicht an. **Nachweis:** „reicht auch
      ein gestückelt angekündigtes Formular ohne jeden Inhalt weiter“.
- [x] **Absender und Leser:** Chromium, Firefox, curl, Node und Python senden Trennzeilen mit 32 bis 53 Zeichen. Busboy und Undici
      lesen mit und ohne Prüfung dieselben Felder, Dateien und Dateinamen, auch mit Umlauten, Anführungszeichen und Zeilenumbruch
      im Namen. Belegeingang von taxone mit bis zu 49 Dateien und mit 24 MB: Prüfsummen gleich.
- [x] **Regel für die Firewall:** wörtlich aus der Doku in einem Container mit systemd. Vier Kerne 19,7 s ohne und 44 ms mit Regel,
      acht Kerne 2,9 s und 30 ms (je ein Lauf zu 25 s). 250 Verbindungen auf einmal gehen durch, von 800 gehaltenen 500, über IPv4
      und, wenn das Container-Netz IPv6 spricht, über IPv6. Das ausgelieferte Netz tut das nicht; Traefik nimmt dort nur IPv4 an,
      und die Zeile für `ip6tables` bleibt ohne Wirkung. Nach Neustart des Docker-Dienstes, geleerter Kette und Neustart des Containers standen alle acht Regeln.
- [ ] **Höchstens 100 ms** bleibt offen: Blöcke aus je einem Zeichen lagen je nach Lauf bei 3 bis 30 % der Anfragen darüber,
      höchstens 130 ms; 2.470 Felder mit Namen zu 63 Zeichen bei 6 von 60, höchstens 108 ms.
- [ ] **Stücke zu einem Byte** halten einen Webprozess bis 0,74 s an, wenn sie ihn so erreichen. Traefik gibt Anfragen mit
      Längenangabe weiter, dort 0 ms. nginx ist dazu nicht geprüft. Eigene Proxys müssen es ebenso tun
      ([Anforderungen](../operations/subdomain-trennung.md)).
- [x] **Datenbanksuiten, Bau der Images und Browsersuite** mit beiden Korrekturen: grün, siehe
      [Endstand](2026-12-31-umstieg-und-rueckweg.md#endstand).
- [x] **Wechsel auf EC-Zertifikate** (Behebung aus der ersten Prüfung) an einer Installation aus `main`: Traefik stellt beim Update
      drei neue Zertifikate mit 256 Bit aus, die alte `acme.json` bleibt daneben liegen. **Nachweis:** Update am
      [Endstand](2026-12-31-umstieg-und-rueckweg.md#endstand).
