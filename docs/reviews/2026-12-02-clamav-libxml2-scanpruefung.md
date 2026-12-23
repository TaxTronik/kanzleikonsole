# Scan-Abdeckung für `libxml2` im ClamAV-Image am 2. Dezember 2026

Auftrag: im Service-Image-Scan eine Versionsprüfung für die mitgebaute `libxml2` im ClamAV-Image
ergänzen, gleichartig zur Engine-Prüfung. Begrenzter Auftrag: Engine-Prüfung, übrige Images und
offene Renovate-PRs bleiben unverändert. Ausgangsstand ist `main` auf `0081291f` (gleich
`forgejo/main`). Betroffene Regel: ASSURANCE-RELEASE-EVIDENCE-001.
[Renovate-PRs 10, 13, 14 und 15](2026-12-02-renovate-prs-10-13-14-15.md) · [Folgebericht n8n 3.4.2, Trivy und Renovate-PRs](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md) · [Security-PRs und Audit-Gate](2026-12-02-security-prs-und-audit-gate.md) · [Standprüfung vom 1. Dezember](2026-12-01-standpruefung.md)

## Übernommene Punkte

- [x] **Scan-Abdeckung für `libxml2` in ClamAV** (offen aus dem
      [PR-Bericht](2026-12-02-renovate-prs-10-13-14-15.md#offene-punkte)). Entschieden für eine
      Prüfung im Image-Scanner statt einer Einzelbewertung, umgesetzt wie unten beschrieben.
- [x] **Forgejo-Lauf für `0081291f`** (offen aus dem PR-Bericht, insbesondere E2E und UI mit
      `@axe-core/playwright` 4.14.1 und Playwright 1.65.1). Lauf 1403 (`ci.yml`): alle 12 Jobs
      grün, darunter „E2E Paranoid“ und „UI in Chromium und Firefox“. Lauf 1402 (`build-images`):
      web und worker grün. Lauf 1404 (`security.yml`): Secret Scan und Dependency Audit grün,
      „Produktionsimages und ClamAV-Engine“ rot. Laut Job-Log sperrt allein
      `n8nio/n8n:3.4.2` (1 CRITICAL mit Fix). ClamAV `cc5dfc09…`: Engine-Prüfung bestanden,
      7 HIGH, 0 CRITICAL, nichts sperrend; `n8nio/runners`: nichts sperrend. Das Image-Log des
      Vorlaufs zu `01c468a2` bleibt ungelesen; es betrifft den abgelösten ClamAV-Digest.
- [ ] **PR 10, 13, 14, 15, 16 und 17 schließen** (offen aus dem PR-Bericht). Laut Forgejo-API am
      Abend des 2. Dezember alle noch offen, letzte Renovate-Aktualisierung am Morgen. Renovate
      ist seit dem Push nicht gelaufen.
- [ ] **`cross-spawn` im n8n-Image**, **PR 11 und 12** und **Trivy 0.77.0** (frühestens ab dem 8. Dezember) bleiben wie im
      [Folgebericht](2026-12-02-n8n-3-4-2-trivy-und-renovate-prs.md#offene-punkte) offen.

## Ursache und Umfang

Trivy leitet sein Inventar im Alpine-Image aus der APK-Paketdatenbank ab. Seit dem Rebuild
`cc5dfc09…` liegt `libxml2` 2.15.4 nicht mehr als Paket bei, sondern vom Hersteller mitgebaut
(`/usr/lib/libxml2.so`, `.so.16` und `.so.16.1.4`; `clamd` bindet `libxml2.so.16`). Ein künftiger
Befund darin bliebe im Image-Job unbemerkt.

Weitere Einstiegspunkte geprüft: Ohne Paketeigentümer sind im neuen Image nur die fünf
Engine-Bibliotheken (`libclamav`, `libclammspack`, `libclamunrar`, `libclamunrar_iface`,
`libfreshclam`) und die drei `libxml2`-Dateien. Im bisherigen Digest `12177441…` waren es nur
die Engine-Bibliotheken. Die Engine-Bibliotheken deckt die bestehende Engine-Prüfung ab. Die
übrigen sechs Fremdimages sind nicht auf Bibliotheken ohne Paket untersucht; siehe offene Punkte.

## Änderungen

- [x] **Inventar** in [clamav-libraries.mjs](../../scripts/ci/clamav-libraries.mjs). Ein
      Shell-Skript listet im ClamAV-Image alle Bibliotheksdateien unter `/lib`, `/usr/lib` und
      `/usr/local/lib`, die keine Symlinks sind, und fragt mit `apk info -W` deren Paket ab. Es
      läuft so isoliert wie `clamscan --version` (ohne Netz, schreibgeschützt, Nutzer 65534,
      ohne Capabilities). Zählt es keine einzige Bibliothek mit Paket, gilt die Paketdatenbank
      als nicht lesbar und der Scan bricht ab. Ohne Paket gelten Engine-Bibliotheken als
      abgedeckt, `libxml2` wird geprüft, jede andere macht den Scan unvollständig.
- [x] **Version.** `libxml2` legt `xmlParserVersion` als nullterminierte Zeichenkette `2MMPP`
      ab, für 2.15.4 also `21504`. Jede Datei muss genau eine solche Kennung enthalten, und alle
      Dateien müssen dieselbe Version haben. Je Datei wird SHA-256 festgehalten.
- [x] **NVD-Abgleich.** Abgefragt werden alle Einträge zum Produkt
      (`virtualMatchString=cpe:2.3:a:xmlsoft:libxml2`, bis zu 2000 Einträge). Der Scanner wertet
      die Versionsbereiche selbst aus. Die Abfrage über `cpeName` mit der genauen Version setzt
      voraus, dass die NVD diese Version schon im CPE-Wörterbuch führt; für die nicht
      existierende Version 2.14.99 antwortete sie mit HTTP 502. Die Bereichslogik ist aus
      [clamav-advisories.mjs](../../scripts/ci/clamav-advisories.mjs) herausgelöst
      (`matchesVersion`, `applicableConfigurations`, `checkNvdResponse`) und wird von beiden
      Prüfungen genutzt. Das Verhalten der Engine-Prüfung bleibt unverändert, ihre Tests sind
      unverändert grün.
- [x] **Bewertung.** Ein Eintrag, dessen Konfiguration allein durch die `libxml2`-Version
      erfüllt ist, sperrt mit Exit 1. Verlangt eine Konfiguration zusätzlich ein anderes Produkt
      (etwa PHP bei CVE-2015-6838), bleibt der Eintrag unter `nvd.conditional` zur Nachprüfung
      sichtbar und sperrt nicht. Unbekannte Bibliothek, unlesbare Version oder Paketzuordnung,
      unterschiedliche Versionen und eine unvollständige NVD-Antwort ergeben Exit 2. Das
      Ergebnis liegt als `clamav-libraries.json` im Artefakt `security-service-images`.
- [x] **Regel und Betriebsdoku.** ASSURANCE-RELEASE-EVIDENCE-001 führt
      `scripts/ci/clamav-libraries.mjs` als Code-Referenz und beschreibt die Prüfung unter
      „Technische Nachweise“, einschließlich der Grenze unten. `professional_review` bleibt
      `unreviewed`. [release.md](../operations/release.md) beschreibt Prüfung, Artefakt und das
      Vorgehen bei einer neuen Bibliothek ohne Paket. Fachkatalog neu erzeugt.
- [x] **Changelog.** Neuer Eintrag unter „Sicherheit“; der ClamAV-Eintrag aus dem PR-Bericht
      verweist jetzt darauf statt auf eine offene Prüfung.

## Prüfungen

- [x] **Lokale Auswertung gegen die NVD-eigene Zuordnung**, mit der Produktabfrage vom 2. Dezember (116 Einträge, etwa 1,2 MB, weit unter dem Lesepuffer von 8 MB):

  | Version | lokal betroffen | NVD über `cpeName`            |
  | ------- | --------------: | ----------------------------- |
  | 2.13.9  |              15 | 15, dieselben CVEs            |
  | 2.15.3  |               9 | 9, dieselben CVEs             |
  | 2.15.4  |               0 | –                             |
  | 2.14.99 |              14 | HTTP 502 (unbekannte Version) |

  Datenlage: 82 Konfigurationen mit UND-Verknüpfung, überwiegend NetApp-Firmware; nur
  CVE-2015-6837 und CVE-2015-6838 sind allein über eine UND-Konfiguration mit PHP erfasst. Alle
  Versionsgrenzen sind auswertbar, kein `*` ohne Obergrenze.

- [x] **Unit-Tests** in
      [service-image-security.test.mjs](../../scripts/tests/service-image-security.test.mjs):
      vier neue Tests für Inventar, Versionskennung (auch benachbarte Kennungen und
      `build 21504` ohne Nullbyte), Bewertung (2.15.4 bestanden mit bedingtem CVE-2015-6838,
      2.15.3 betroffen, unbekannte Bibliothek unvollständig, kein `libxml2` bestanden, Abbruch bei
      gemischten Versionen, fehlenden Dateien und unvollständiger NVD-Antwort) und den
      Ablauf mit Docker- und NVD-Attrappen (Befehle, Hashes, Abfrage über `virtualMatchString`,
      keine NVD-Abfrage ohne `libxml2`). Unter Windows 16 von 16, zusammen mit den gosu-Tests
      im Container 39 von 39. Ein Test fand einen Fehler der ersten Fassung: Zwei direkt
      benachbarte Kennungen teilen sich ein Nullbyte, der reguläre Ausdruck verbrauchte es und
      übersah die zweite.
- [x] **Image-Job nachgestellt** in `node:24.22.3-bookworm` mit Docker-Socket aus einem
      LF-Export dieses Stands (Baum `414cd48a`; danach änderten sich nur Changelog und
      Prüfberichte). Exit 1, allein `n8nio/n8n:3.4.2` sperrend. Neue Logzeile
      „ClamAV-Bibliotheken ohne Paket: passed (libxml2 2.15.4)“. `clamav-libraries.json`: 27
      Bibliotheken mit Paket, 5 Engine-Bibliotheken, keine unbekannte, drei `libxml2`-Dateien
      mit demselben Hash `04a7e1d1ad2b…`, 116 NVD-Einträge geprüft (Stand der NVD
      2026-12-02T22:28:35.994), 0 betroffen, 0 bedingt.
- [x] **Gegenproben mit echtem Docker und echter NVD** an zwei vom neuen Digest abgeleiteten
      Prüfimages, danach gelöscht:
  - Alle drei `libxml2`-Dateien durch die Bibliothek aus dem bisherigen Digest ersetzt
    (2.13.9, Hash `c7742d413585…`): `vulnerable` mit 15 CVEs, CVE-2025-6021, CVE-2025-8732,
    CVE-2026-0989, -0990, -0992, -6732, -11979 und CVE-2026-86137 bis -86144. Darin enthalten
    sind die sieben Trivy-Befunde des bisherigen Digests.
  - Zusätzliche Datei `/usr/lib/libunbekannt.so.1` ohne Paket: `incomplete`; `libxml2` 2.15.4
    weiterhin ohne Treffer.
  - Die erste NVD-Abfrage brach nach 30 Sekunden ohne Antwort ab, die Wiederholung im
    Lesezugriff des Scanners (bis zu drei Versuche) fing das ab. Scheitern alle Versuche, endet
    der Scan technisch unvollständig mit Exit 2.

- [x] **Lint und Checks in Linux** (`node:24.22.3-bookworm`, LF-Export dieses Stands, Baum
      `b45333d8`; danach änderte sich nur dieser Bericht), ohne `node_modules` und mit leerem
      pnpm-Store: `pnpm install --frozen-lockfile --prod=false` bestanden, `pnpm lint` mit
      `guard:paranoid-e2e` bestanden (257 Tests in 33 Specs erkannt, kein E2E-Lauf),
      Image-Scanner- und gosu-Tests 39 von 39, Release-Gate-Tests, `pnpm fachkatalog:check`
      (89 Regeln) und `pnpm format:check` bestanden. Unter Windows zusätzlich
      `pnpm fachkatalog:diff` (3 Fachpfade zugeordnet) und `pnpm docs:check` bestanden.

## Offene Punkte

- [ ] **Forgejo-Lauf für diesen Stand**, insbesondere der Image-Job mit der zusätzlichen
      NVD-Abfrage vom Runner aus. Erwartet: weiterhin allein n8n sperrend und
      `clamav-libraries.json` im Artefakt.
      Nachtrag vom 7. Dezember: Lauf 1405 (`ci.yml`) mit allen 12 Jobs grün. Im Image-Job von
      Lauf 1436 meldet das Log „ClamAV-Bibliotheken ohne Paket: passed (libxml2 2.15.4)“, sperrend
      ist allein n8n. Das Artefakt `security-service-images` liegt vor; ob es
      `clamav-libraries.json` enthält, ist nicht eingesehen.
      [Bericht zu n8n 3.4.5](2026-12-07-n8n-3-4-5.md)
- [ ] **CVEs ohne NVD-Analyse.** Einträge, denen die NVD noch keine Konfiguration zugeordnet
      hat, erfasst die Prüfung nicht; dasselbe gilt für die Engine-Prüfung. Eine Ergänzung über
      eine zweite Quelle (etwa OSV) ist nicht entschieden.
- [ ] **Andere Images.** Ob die übrigen sechs gescannten Fremdimages Systembibliotheken ohne
      Paketeigentümer mitbringen, ist nicht untersucht. Trivy erfasst dort neben
      Betriebssystempaketen auch Sprachpakete und Go-Binaries, aber keine mitgebauten
      C-Bibliotheken ohne Eintrag in der Paketdatenbank. Ausstehend: ein Inventar je Image wie
      für ClamAV.
- [ ] **Beobachtung zur Engine-Prüfung**, nicht geändert: Sie fragt weiter über `cpeName` ab.
      Für ClamAV 1.4.99 lieferte `cpeName` einen Eintrag, `virtualMatchString` mit derselben
      Version keinen. Die beiden Abfragearten verhalten sich bei der NVD also nicht einheitlich.
      Ob die Engine-Prüfung ebenfalls lokal über den Produktbestand auswerten soll, ist offen.

Die Bereiche Abhängigkeiten, Imagepflege und CI-Betrieb bleiben offen. Fachliche Logik wurde
nicht geändert; ASSURANCE-RELEASE-EVIDENCE-001 ist nur in den technischen Nachweisen ergänzt.

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
