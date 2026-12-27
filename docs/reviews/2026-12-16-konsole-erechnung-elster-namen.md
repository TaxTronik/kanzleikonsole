# K0: E-Rechnung aus taxone-core, ELSTER-Datenschutzhinweis und Platzhalternamen (16. Dezember 2026)

Auftrag: die allgemeinen, fibu-unabhängigen Teile aus `feat/fibu-modul` sauber nach `main`, ohne
zweite Implementierung und ohne fibu-Code („Sauber nach kanzleikonsole main, aber bitte ohne
Redundanz.“). `feat/fibu-modul` wird nicht gemergt und war nur Quelle; die Buchhaltung wird ein
eigener Dienst. Drei Teile: E-Rechnung über die vendorte Kopie des taxone-Fachkerns,
Datenschutzhinweis vor der ELSTER-Kontoabfrage, Platzhalternamen in Demodaten samt Guard.

- Ausgangsstand: `main` @ `5d60b8f2`, Branch `claude/erechnung-elster-hinweis-e84848` in einem
  eigenen Worktree. Quellen: `claude/fibu-erechnung-16889a` @ `3b58bf27` (E-Rechnung, Basis
  `009070d2`) und `feat/fibu-modul` @ `76ca3380` (ELSTER-Hinweis aus `4687ed50`).
- Geprüfter Stand: Code-Commit `a3b28fcb`. Der Bericht-Commit danach ergänzt diesen Bericht, die
  Nachweise, `packages/taxone-core/src/` in `.prettierignore`, eine Zeilenumbruch-Korrektur der
  E2E-Spec und zwei Sätze in `docs/development/module/taxone.md`; Nachprüfung dazu unten.
- taxone (`D:\GitHub\taxone`, kein Remote): neuer lokaler Branch `konsole-k0-platzhalter` von
  `konsole-m5-einvoice` (`e278d18`), Commits `3baa6c2` (Übertragungsskript) und `20cd880`
  (Platzhalternamen). Vendort ist `20cd880`. Nichts gepusht.
- Datenbanken nur in eigenen Containern: `k0-pg` (Port 15450) und der Prüfstack `k0-e2e` ohne
  Host-Ports. Dev-Stack (`taxtronik-*`, Projekt `compose`) nicht berührt.
- Rechtsquellen wurden nicht ergänzt. Keine Regel freigegeben; kein `reviewer`, `reviewed_at`
  oder `reviewed_content_hash` gesetzt.

## Übernommene Punkte

Aus dem E-Rechnungs-Bericht `docs/reviews/2026-12-16-fibu-modul-erechnung.md` und dem Bericht
`docs/reviews/2026-12-16-fibu-modul-ustva-ui.md` (beide nur auf `feat/fibu-modul`) sowie der
[Standprüfung vom 1.12.](2026-12-01-standpruefung.md):

- [x] **E-Rechnung aus einem Generator** (E-Rechnungs-Bericht, Abschnitte 2 und 3): in `main`
      übernommen, Nachweis Abschnitt 1 bis 3.
- [x] **Regressionstests früher behobener Fehler erneut ausgeführt**, weil die Erzeugung
      umgebaut ist (AGENTS.md Punkt 1): Storno 384 statt 381 (`xrechnung.test.ts`,
      `storno.test.ts`), C5-Zeichen (`zugferd.test.ts`), gebundene Objektversion
      (`archive.test.ts`), Berliner Leistungsdatum bis zur CII-Ausgabe mit Jahreswechsel und
      Zeitumstellungen (`clients/[id]/billing/__tests__/actions.test.ts`). Alle in der Web-Suite
      grün (Abschnitt Nachweise).
- [ ] **Vertragsänderung nur lokal im taxone-Repository** (E-Rechnungs-Bericht, offen): weiter
      offen und erweitert um `konsole-k0-platzhalter`. Reproduzierbar ist die Kopie erst, wenn Rey
      die Branches in taxone übernimmt; werden sie umgeschrieben, ist neu zu übertragen.
- [ ] **Runner-Kapazität** (Standprüfung 1.12.): nicht lokal messbar; CI-Laufzeiten im Nachtrag.
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md).
- [ ] **Fachliche Freigabe** der geänderten `INV-*`-Regeln und der neuen Regel: offen.
- [ ] **PDF/A-3 widerspricht ADR 0008** (E-Rechnungs-Bericht, Befunde): unverändert offen,
      datierter Nachtrag in ADR 0008 übernommen.
- [ ] **BT-49 und BR-CO-26 vor dem Versand prüfen, Leitweg-ID in den Stammdaten**
      (E-Rechnungs-Bericht): vorbestehend, offen; Gegenprobe unten bestätigt R010 erneut.
- [ ] **Mustang, veraPDF in der CI, UBL, Gutschrift 381/389, Einlesen zusammenführen**
      (E-Rechnungs-Bericht): offen, nicht Teil dieses Auftrags.
- [ ] **Datenabfrage auf archivierte XRechnungen mit Steuerzeichen** (E-Rechnungs-Bericht): offen;
      die Anwendung schreibt Archivfassungen nicht um.
- [x] **Volume für die Hinweisdatei in den Compose-Dateien** (ustva-ui-Bericht, offen):
      umgesetzt, siehe Abschnitt 4.
- [ ] **Wortlaut des Datenschutzhinweises prüfen** (ustva-ui-Bericht, Prüffrage): offen,
      Prüffrage in ELSTER-PRIVACY-NOTICE-001.
- Nicht übernommen, weil fibu-spezifisch: Voranmeldung, Prüfvermerk, `vat-ui-db.test.ts`
  (ersetzt durch `privacy-notice-db.test.ts`), Bridge-Attrappe `elster-bridge-stub.mjs`.

## Umfang und Grenzen

- [x] Kein fibu-Code, keine `FIBU-*`-Regel, keine erneute Anmeldung (`StaffStepUpGrant`,
      `step-up*.ts`), keine Prüferkonten, kein taxone-Portal und kein Store-Adapter. Geprüft über
      den Diff `5d60b8f2..a3b28fcb` ohne die vendorte Kopie: keine hinzugefügte Zeile nennt fibu;
      der einzige Dateitreffer (`FEATURES.md`, „FiBu-Belege“) ist vorbestehend.
- [x] `packages/taxone-ui` nicht übernommen: Das Übertragungsskript überträgt jetzt nur Pakete,
      die die Konsole mit `package.json` führt (taxone `3baa6c2`); der Guard meldet jedes
      ungeführte `packages/taxone-*`.
- [x] `cli/portal-sample.ts` nicht übernommen: Er prüfte Rechnungen der Mandantin über den
      taxone-Fachkern im Portal, das es in `main` nicht gibt. Der Beispielsatz enthält die fünf
      Konsole-Fälle, der CI-Job verlangt mindestens 10 Dateien statt 20.
- [x] Abhängigkeiten: nur ein neuer Importer `packages/taxone-core` im Lockfile, keine neuen
      Pakete, keine neuen Install-Hooks, `allowBuilds` unverändert (Abschnitt 6).

## Checkliste

### 1. taxone: Übertragung und Platzhalternamen

- [x] `3baa6c2` `feat(sync)`: `scripts/sync-to-konsole.mjs` überträgt nur Pakete, deren Zielpaket
      in der Konsole eine `package.json` hat; ohne geführtes Paket Abbruch vor dem Schreiben.
      Zwei neue Fälle in `sync-to-konsole.test.ts` (nur core; keines), die bestehenden legen
      beide `package.json` an. AGENTS.md und README beschreiben die Regel.
- [x] `20cd880` `test`: Platzhalter statt „Familie Müller“, „Hans Müller“, „Familie Yıldız“,
      „Frau Dvořák“, „Hof Möller“, „Familie Schmidt“ in Seed, Beispielskript, Tests und dem
      Platzhalter des Kundenformulars. Die Umschrift ü → ue (Bankabgleich) und das punktlose ı
      bleiben geprüft („Musterbürger“/„MUSTERBUERGER“, „Sınama“/„SINAMA“). AGENTS.md Regel 8
      nennt die Platzhalter. Nachkontrolle mit dem Erkennungsmodul des Konsole-Guards über alle
      taxone-Dateien: keine Treffer.
- [x] Prüfungen nach taxone-AGENTS.md auf dem Stand beider Commits:
      `sh scripts/pruefe-lieferkette.sh` OK, `pnpm format:check` OK, `pnpm typecheck` OK,
      `pnpm lint` Exit 0, `pnpm test` (core 663 bestanden, 1 übersprungen; ui 39; ai 22; push 6;
      standalone 92), `pnpm build` Exit 0, `pnpm audit --prod --audit-level high` Exit 0 (eine
      Meldung „moderate“, vorbestehend), `pnpm sample` läuft.

### 2. Vendoring und Guard in der Konsole

- [x] `packages/taxone-core`: `package.json` und `tsconfig.json` gehören der Konsole (Exporte
      nur `.` und `./pdf`); `src/` und `VENDOR.json` aus dem Übertragungsskript
      (`node scripts/sync-to-konsole.mjs --to <worktree>`; 58 Dateien, Quell-Commit
      `20cd880`; Ausgabe „packages/taxone-ui: von der Konsole nicht geführt, nicht übertragen“).
- [x] `scripts/check-taxone-vendor.mjs` (`pnpm guard:taxone-vendor`, in `pnpm lint`): Herkunft
      mit 40-stelligem Commit, Prüfsummen, fehlende/zusätzliche Dateien, Symlinks, nur der
      Vertrag als Test, `package.json` vorhanden, kein ungeführtes `packages/taxone-*`.
      `scripts/tests/check-taxone-vendor.test.mjs` 8 von 8.
- [x] ESLint und Prettier lassen `packages/taxone-core/src/` aus (Befund Prettier, unten).
- [x] Web-App: Workspace-Abhängigkeit `@taxone/core`, `transpilePackages`
      (FK-EXC-20261216-110).

### 3. E-Rechnung in der Konsole

- [x] `xrechnung.ts` bildet die gespeicherte Rechnung auf `buildCiiXml(…, 'xrechnung')` ab;
      `zugferd.ts` nutzt `attachInvoiceXml` und `finalizePdfA`. Der eigene Generator ist
      entfallen. Summen, Steuergruppen, Kategorien (S, E, Z, AE), Storno 384 mit BG-3 und
      BT-10 wie bisher (INV-VAT-TOTALS-001, INV-STORNO-REFERENCE-001).
- [x] Behoben und getestet: in XML 1.0 unerlaubte Steuerzeichen, BT-85 Kontoinhaber
      (`xrechnung.test.ts`).
- [x] Weitere Einstiege derselben Erzeugung: Download, Entwurfsvorschau und Archiv rufen alle
      `generateXRechnungCii`/`generateZugferdPdf`; `archive.test.ts`, Routen- und
      Action-Tests grün.
- [x] Geänderte Ausgabe wie im E-Rechnungs-Bericht (BT-146 vier Stellen, Menge, BT-83, BT-85,
      IBAN ohne Leerzeichen, Korrekturbeleg ohne Zahlungsbedingung, PDF/A-3b); unverändert
      gegenüber dem dort geprüften Stand: Die XML von Fall 01 hat auf `main` dieselbe Prüfsumme
      wie im KoSIT-Bericht des fibu-Laufs.
- [x] Doku: [Fakturierung](../development/module/fakturierung.md#e-rechnung-aus-dem-taxone-fachkern-seit-16122026),
      [taxone-Fachkern](../development/module/taxone.md), ADR 0008 (Nachtrag), `FEATURES.md`.

### 4. KoSIT, veraPDF und CI-Job

- [x] Schritt „KoSIT-Validierung“ des CI-Jobs wörtlich nachgespielt (gepinnte SHA-256 bestätigt,
      Java 21 im Container ohne Netz): **10 von 10 angenommen, Exit 0**.
      [Nachweise](2026-12-16-konsole-erechnung-elster-namen-nachweise/README.md).
- [x] Gegenprobe ohne BT-49: **REJECT (PEPPOL-EN16931-R010), Exit 1**.
- [x] veraPDF 1.30.4, PDF/A-3b: **5 von 5 konform** (je 146 Regeln, keine fehlgeschlagen).
- [x] CI-Job `e-rechnung`: Beispielsatz in einen Ordner, mindestens 10 XML, je Datei ein
      Bericht, Artefakt mit den geprüften Dateien.
- [ ] Ausführung in der Forgejo-CI: Nachtrag.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-01).

### 5. ELSTER-Datenschutzhinweis (ELSTER-PRIVACY-NOTICE-001, ungeprüfter Entwurf)

- [x] **Regel gesucht, keine passende gefunden** (TAX-MASTER-DATA-001 regelt die
      Steuerverbindungen, nicht die Kenntnisnahme). Neu als ungeprüfter Entwurf
      `docs/fachkatalog/regeln/datenschutz/elster-privacy-notice-001-…`, im Scope erfasst;
      TAX-MASTER-DATA-001 mit Stand-Absatz und Bezug.
- [x] Server: `server/elster/privacy-notice.ts`, `privacy-actions.ts`; `kontoabfrageAction` prüft
      in Tx A vor jedem Bridge-Aufruf. Seite zeigt ohne Bestätigung den Hinweis statt des
      Formulars; Dialog `components/elster-privacy-dialog.tsx`.
- [x] Datenbank: `elster_privacy_acknowledgement`, Migration `20261216170000` (neu datiert: auf
      `feat/fibu-modul` hieß sie `20261218110100`, ein Datum in der Zukunft; die Reihenfolge nach
      `20261201120000` stimmt ohnehin). SQL-Quellen per Hand übernommen, `pnpm db:sql:check`
      bestätigt sie gegen die migrierte Datenbank (632 Quellen).
- [x] Konfiguration: `ELSTER_PRIVACY_NOTICE_FILE` in `packages/config`, `.env.example`;
      **Compose-Mount** `infra/compose/elster-notice/` → `/etc/taxtronik/elster-notice` (read-only,
      nach dem Muster `tsa-roots`), Durchreichen der Variable im App-Dienst. `.gitignore` im
      Verzeichnis lässt nur README zu.
- [x] **Betriebsdoku**: `docs/operations/day-2-operations.md`, Abschnitt „ELSTER (eric-bridge)“:
      Instanzen mit eric-bridge hinterlegen die Datei vor dem Update; CHANGELOG nennt das fett.
- [x] Nachweise am Einstieg Kontoabfrage: `privacy-notice.test.ts` (10, ohne DB),
      `privacy-notice-db.test.ts` (5, neu, gegen PostgreSQL: ohne Bestätigung gesperrt, nur für
      die Person, neue Fassung verlangt neue Bestätigung, alter Hash abgewiesen, genau ein
      Audit-Ereignis in der Hash-Kette), `elster-privacy-acknowledgement.test.ts` (6),
      `elster/__tests__/actions.test.ts` (3, Bridge wird ohne Kenntnisnahme nicht angefragt),
      E2E `24-elster-datenschutzhinweis.spec.ts` (Ergebnis unten).
- [x] Vorbelegung vor der ersten Eingabe (AGENTS.md Punkt 3): Häkchen leer, „Kenntnisnahme
      bestätigen“ gesperrt (E2E).
- [x] `prisma-client-guard`: der DB-Test von `packages/db` mit Begründung auf der Allowlist.

### 6. Abhängigkeiten (AGENTS.md, Abschnitt Abhängigkeiten)

- [x] Lockfile: nur der Importer `packages/taxone-core`; alle Abhängigkeiten (`pdf-lib`,
      `@pdf-lib/fontkit`, `qrcode`, `xmlbuilder2`, `zod`, Typen, `vitest`) liegen in denselben
      Versionen schon vor. Keine neuen Pakete, keine neuen Install-Hooks, `allowBuilds` und
      `scripts/check-pnpm-supply-chain.sh` unverändert; pnpm- und Node-Pins unverändert.
- [x] Frischer Linux-Installationslauf: `node:24.24.0-bookworm`, LF-Export von `a3b28fcb`,
      `test ! -e node_modules` vorher bestätigt, dann
      `pnpm install --frozen-lockfile --prod=false --store-dir /tmp/leerer-store`
      ohne `--ignore-scripts`: Exit 0, 925 Pakete, alle
      heruntergeladen („100% downloaded“), „Lockfile passes supply-chain policies“, gebaut nur die
      vier freigegebenen Hooks.
- [x] `pnpm guard:supply-chain` (Container), `pnpm test:ops` (Container, `tcms-compose` und
      `n8n-runner-compose` auf dem Host wegen der Docker-CLI), `pnpm fachkatalog:check`,
      `pnpm fachkatalog:diff`: grün (Nachweise).

### 7. Platzhalternamen und Guard

- [x] Ersetzt in Tests, Fixtures (`tcms-fixtures`), Seeds, Doku-Beispielen und Kommentarbeispielen,
      einheitlich je Person: Anna Roth → Anna Muster, Leon Brandt → Leon Mustermann, Thomas
      Kern/Kühn/Weber → Thomas Probe, Jana Weller → Jana Beispiel, Murat Yilmaz/Aydin/Kaya/Demir
      → Murat Beispiel, Sabine Kraus/Berg/Kern → Sabine Musterfrau, Lea Berg → Lea Probe, Pia
      Hafner → Pia Musterfrau, „Kanzlei Müller/Roth“ → „Kanzlei Beispiel/Muster“, „Müller GmbH“
      → „Beispiel GmbH“, Domains `kanzlei-mueller`/`kanzlei-roth` → `kanzlei-beispiel`/`-muster`.
      Auch abgeleitete Formen („Dr. Muster“, „L. Mustermann“, kodierte Suchparameter,
      XML-maskierte Werte).
- [x] Zeichenklassen bleiben geprüft: Schrift-/PDF-Tests mit „Jörg Mustermaß“, „İpek
      Örnekoğlu“, „Łukasz Przykładowy“, „Nguyễn Văn A“, „张三“; Suche, Dateinamen und
      S3-Schlüssel mit „Musterbürger“; Screening mit „José Mustermühle“ gegen „Jose Mustermuhle“.
- [x] AGENTS.md: Abschnitt „Demodaten nur mit Platzhalternamen“. Guard
      `scripts/check-demo-namen.mjs` (`pnpm guard:demo-namen`, in `pnpm lint`): Vorname mit
      häufigem Nachnamen (auch in Umschrift), Anrede oder Rechtsform mit Nachnamen, Adressen aus
      Namen; Seeds, Fixtures, Tests, E2E; vendorte Kopien und die zwei Guard-Dateien ausgenommen;
      `ERLAUBT` leer. Test 10 von 10, Repository ohne Treffer.
- [x] Fehler meiner ersten Ersetzung, im Lauf gefunden und behoben: XML-maskierter Name im
      XLSX-Test (`Müller &amp; Söhne`) und URL-kodierte Suche (`M%C3%BCller`) waren nicht
      mitersetzt; die Web-Suite zeigte beides, beide behoben und erneut gelaufen.
- [x] Fachpfade mit reinen Namensersetzungen: FK-EXC-20261216-111 mit Begründung und Tests.

### 8. Fachkatalog, CHANGELOG

- [x] INV-ARCHIVE-EINVOICE-001, INV-VAT-TOTALS-001, INV-STORNO-REFERENCE-001,
      INV-LIFECYCLE-FREEZE-001: Absätze „Stand E-Rechnung – 16.12.2026“ ohne fibu-Bezug,
      `code_refs` um `packages/taxone-core/src/einvoice/cii.ts` und `pdf/facturx.ts` ergänzt
      (ohne `portal-sample.ts`). `implementation.status` und `summary` unverändert.
- [x] Generiert nur mit `node scripts/fachkatalog/cli.mjs generate`; Scope-Marker 90 aktive IDs.
- [x] `pnpm fachkatalog:check`: „gültig und aktuell: 90 Regeln“. Diff-Gate auf `a3b28fcb`:
      `FACHKATALOG_PR_BASE=5d60b8f2`, `FACHKATALOG_PUSH_BASE=5d60b8f2` und gegen die Merge-Basis
      mit `main`: je „40 Fachpfad-Änderungen konkret zugeordnet“.
- [x] CHANGELOG nur unter `[Unreleased]`: `Geändert` (E-Rechnung, ELSTER, Demodaten), `Behoben`
      (Steuerzeichen, BT-85).

## Datumsvorgaben und Tagesgrenzen (AGENTS.md Punkt 2 und 3)

| Einstieg                 | Sollwert                                               | Nachweis                                                                                               |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Kenntnisnahme: Zeitpunkt | Uhr der Datenbank (`clock_timestamp()` im Trigger)     | `elster-privacy-acknowledgement.test.ts`                                                               |
| Kenntnisnahme: Anzeige   | in `main` nicht angezeigt                              | Seite zeigt nur Hinweis oder Formular                                                                  |
| XML-Daten der Rechnung   | gespeicherte Kalendertage, über UTC gelesen (`isoDay`) | `billing/__tests__/actions.test.ts` (Uhr auf Zeitpunkte mit verschiedenem UTC- und Berliner Tag), grün |
| PDF-Metadaten            | Erzeugungszeitpunkt, kein Kalendertag einer Rechnung   | —                                                                                                      |

## Befunde und Konflikte

- [ ] **Prettier-Versionen weichen ab (Konflikt mit taxone-AGENTS.md).** taxone formatiert mit
      Prettier 3.8.3, die Konsole mit 3.10.1. Vier unveränderte taxone-Dateien
      (`bank-service.ts`, `monthly-service.ts`, `package-service.ts`, `steer.ts`) bestehen das
      `format:check` der Konsole nicht. Ursache ist allein die Version; auf `feat/fibu-modul`
      fiel es nicht auf, weil dort nie gepusht wurde. Gelöst wie bei den TCMS-Kopien:
      `packages/taxone-core/src/` in `.prettierignore`, die Unverändertheit sichert der Guard.
      Die taxone-AGENTS.md sagt noch, die Kopien müssten hier `format:check` bestehen; nicht
      still geändert. Entscheidung offen: taxone auf Prettier 3.10 heben oder den Satz anpassen.
- [ ] **Vertrag des Speicher-Ports wird mitkopiert, aber nicht genutzt.** Er gehört zur
      Paketdefinition von `core` (wortgleich mit taxone); weglassen hieße zwei Definitionen.
      `package.json` exportiert ihn nicht. Offen, ob er bis zum Portal entfallen soll.
- [ ] **TCMS-Demodaten tragen noch die alten Namen.** Die Fixtures sind Antworten des TCMS-Dienstes;
      dessen Demo-Seed (TCMS-Repository, laut Gedächtnis 42 Treffer) ist nicht Teil dieses
      Auftrags. Vermerkt im Kopf von `tcms-fixtures/index.ts`; der nur manuell laufende
      Vertragstest gegen einen Demo-Dienst sendet jetzt Platzhalternamen.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-03).
- [ ] **Unveränderliche Migration mit Namensbeispiel.** Der Kommentar von
      `20260702000000_iter51_request_linked_gwg_id_doc/migration.sql` nennt „Müller“ und
      „Müller-Schmidt“. Angewandte Migrationen werden nicht geändert (Prüfsumme im Ledger); der
      Guard prüft Migrationen nicht.
- [x] **Kenntnisnahme ohne Hinweisdatei sperrt die Kontoabfrage** (im Zweifel geschlossen): für
      Instanzen mit Bridge eine Verhaltensänderung, deshalb Mount, Betriebsdoku und
      CHANGELOG-Hinweis.

## Nachweise

Stand `a3b28fcb`, sofern nicht anders genannt. Windows-Host mit Node 24.24, Linux-Container
`node:24.24.0-bookworm` auf einem LF-Export (`git -c core.autocrlf=false -c core.eol=lf archive`).

- **Typprüfung**: Container `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` 20 von 20
  Tasks, darunter `@taxone/core`; Host `apps/web` `tsc --noEmit` mit 8 GB Heap Exit 0 (kein
  Heap-Abbruch), dazu `db`, `config`, `e2e`, `worker`, `mail`, `tcms-client`, `taxone-core`.
- **Unit-Tests** (Container, wie Job `unit-tests`, 16 Pakete): web 6.955 bestanden, 50
  übersprungen (758 Dateien, 8 übersprungen), worker 602, mail 182, tax 208, storage 105, config
  176, tcms-client 57, evidence 160, übrige grün. Auf dem Host zuvor ein Lauf mit 1 Fehler
  (XLSX, Befund oben) und die gezielten Läufe nach den Korrekturen.
- **DB-Suiten** gegen `k0-pg` (`postgres:18@sha256:c27c01…`, Port 15450, Bootstrap, 294
  Migrationen, Ledger, Invarianten, `db:sql:check` 632 Quellen): `packages/db` im Container mit
  `psql` 111 Dateien, 973 Tests; Web 39 Dateien, 314 Tests; Evidence 3/48; Worker 31/128; Mail
  1/3. Zwei Läufe mit Fehlern waren Umgebung: `db-invariants` ohne `psql` bzw. mit
  Windows-Pfaden, `notification-batch` im Timeout während des parallelen Web-Builds; der volle
  Lauf ohne Parallellast war grün. Nach dem Web-Lauf geänderte DB-Tests erneut: 3 Dateien, 21
  Tests.
- **`pnpm lint`** im Container: Exit 0, mit `guard:paranoid-e2e` („258 Tests in 34 Specs …
  Kein E2E-Ausführungsnachweis.“), `guard:complexity`, `guard:tcms-contract`,
  `guard:taxone-vendor` („Kopien unverändert.“), `guard:demo-namen` und ESLint.
- **Quality-Guards** im Container: Supply-Chain, DATEV, ERiC-Spec, Fokus-Marker, Images, Actions,
  DB-Suiten, Turbo, Caches, Zeilenenden, Ledger-Tests grün. `format:check` und `docs:check`
  waren auf `a3b28fcb` rot (Prettier-Befund oben; Links auf diesen noch fehlenden Bericht);
  Nachprüfung auf dem Bericht-Commit unten.
- **`test:ops`**: Container 10 Suiten grün; `tcms-compose` 8/8 und `n8n-runner-compose` 7/7 auf
  dem Host (brauchen die Docker-CLI; im Container ohne Docker endete `n8n-runner-compose` mit
  Status `null`).
- **E-Rechnung**: [Nachweise](2026-12-16-konsole-erechnung-elster-namen-nachweise/README.md).
- **E2E**: 258 von 258, Abschnitt E2E.

## E2E

Prüfstack `k0-e2e` (Compose-Projekt): Runner `node:24.24.0-bookworm`; PostgreSQL
`18-alpine3.23` (Port 15436), Redis, MailHog, ClamAV 1.5.5 und SeaweedFS 4.54 mit den Digests
aus `ci.yml`, alle im Netz-Namensraum des Runners, ohne Host-Ports; Netz `k0-e2e_default`,
keine `container_name`, keine Volumes (mit `docker compose config` geprüft). Buckets mit
`init-storage.sh`, Object-Lock `gobd` COMPLIANCE/10 und `gwg` GOVERNANCE/5 bestätigt. Ablauf wie
der Job `e2e-paranoid`: Bootstrap, Migrationen, Seed, Admin entsperrt, Produktions-Build
(`standalone-trace` OK), Server mit der Testfassung des Hinweises (absoluter Pfad), Health 200,
Redirect-Prüfung OK, Identity-Fixture, `playwright test` ohne Filter. `psql` kam als
Debian-Client (15.20) statt aus PGDG, weil `scripts/ci/apt.sh` im Image nur die Spiegel der Runner
zulässt.

- [x] **Vollständige Suite auf `a3b28fcb`: 258 von 258 Tests bestanden**, ein Worker, ohne
      Wiederholung (Discovery des Guards: 258 Tests in 34 Specs). Darunter
      `24-elster-datenschutzhinweis.spec.ts` (Hinweis statt Formular, Häkchen leer und Bestätigen
      gesperrt, danach Formular; genau eine Kenntnisnahme und ein Audit-Ereignis) und die
      Berliner Formularvorbelegungen.
- Datenbankspuren nach dem Lauf: eine Kenntnisnahme (Fassung `ba15ec8a1e20…`, die Testfassung),
  ein Audit-Ereignis `elster.privacy_notice.acknowledge`.
- Die Spec ist auf eine frische Datenbank angewiesen (Kenntnisnahmen sind unveränderlich) und
  prüft das zu Beginn ausdrücklich; der CI-Job baut die Datenbank je Lauf neu auf.
- Nicht Teil dieses Laufs: der Job `ui-browser` (36 UI-Prüfungen in 4 Profilen) und Firefox;
  beides läuft in der Forgejo-CI.

## Nachprüfung des Bericht-Commits

Der Bericht-Commit ändert keinen Fachpfad (Diff-Gate mit `FACHKATALOG_PUSH_BASE=a3b28fcb`:
„keine Fachpfad-Änderungen“; gegen `5d60b8f2` als PR- und Push-Basis weiter „40
Fachpfad-Änderungen konkret zugeordnet“). Linux-Container auf seinem LF-Export: frische
Installation mit leerem Store, Supply-Chain, `docs:check` („Dokumentationslinks gültig“),
`fachkatalog:check`, `pnpm lint` und `pnpm --filter @taxtronik/e2e typecheck` mit Exit 0.
`format:check` meldete dabei nur diesen Bericht (Inline-Code über einen Zeilenumbruch, den
Prettier mit LF anders einrückt als mit CRLF); korrigiert, danach Prettier über den ganzen
LF-Export ohne Befund.

## Offene Punkte nach diesem Lauf

- [ ] taxone-Branches `konsole-m6-store-contract`, `konsole-m5-einvoice` und
      `konsole-k0-platzhalter` übernehmen (Rey); danach die Kopie neu übertragen, falls sich
      Commits ändern.
- [ ] Prettier-Version in taxone angleichen oder taxone-AGENTS.md anpassen.
- [ ] TCMS-Demo-Seed auf Platzhalternamen (TCMS-Repository).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-03).
- [ ] Wortlaut des Datenschutzhinweises prüfen und auf Instanzen mit Bridge vor dem Update
      hinterlegen (Betrieb).
- [ ] Fachliche Freigabe von ELSTER-PRIVACY-NOTICE-001 und der geänderten `INV-*`-Regeln.
- [ ] Alle übernommenen offenen Punkte der E-Rechnung oben (PDF/A-3-Zusage, BT-49/BR-CO-26,
      Leitweg-ID, Mustang, veraPDF in der CI, UBL, Datenabfrage Steuerzeichen).
- [ ] Forgejo-CI und Merge: siehe Nachtrag; nicht gemergt.
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-02).
- [ ] Vorbestehende Befunde von `security.yml` auf `main` beheben (n8n-Image, `semver`).

Nachtrag: Merge, `semver` und n8n siehe
[Nachtrag vom 16. Dezember](#nachtrag-ci-auf-ff313224-merge-nach-main-und-n8n-entscheidung-16-dezember-2026).

## Nachtrag: Forgejo-CI auf `aaccafa2` (16. Dezember 2026)

Pull-Request [TaxTronik/kanzleikonsole#22](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/22)
(AGit, Basis `main` @ `5d60b8f2`, Kopf `aaccafa2`). Läufe 1556 bis 1558:

- [x] `ci.yml` (Lauf 1557): **alle 12 Jobs grün**, darunter „Format, Guards, Fachkatalog“
      (Diff-Gate mit PR-Basis), Lint, Typecheck, Unit Tests, „Migrations, RLS, Drift“ (mit den
      DB-Suiten), E2E Paranoid (20 Minuten), UI in Chromium und Firefox, Upgrade-Pfad,
      Backup→Restore, Deploy-Readiness, Ops-Skripte und „XRechnung-Konformität (KoSIT)“ mit dem
      neuen Beispielsatz (rund 2,5 Minuten). Damit ist der offene Punkt aus Abschnitt 4 erledigt;
      die Laufzeit des Jobs `e-rechnung` blieb klein (übernommener Punkt Runner-Kapazität).
- [x] `build-images.yml` (Lauf 1556): web und worker grün.
- [ ] `security.yml` (Lauf 1558): Secret Scan grün; **Dependency Audit und „Produktionsimages und
      ClamAV-Engine“ rot, vorbestehend auf `main`**: Der geplante Lauf 1546 auf `5d60b8f2` (heute
      04:17) scheitert an denselben Stellen. Ursachen laut Job-Ausgabe: `semver` 6.x über
      `next > styled-jsx > @babel/core` (GHSA-rfgr-cjwv-66j6, zweimal „moderate“) und
      `n8nio/n8n:3.4.5` mit zwei kritischen Befunden mit Fix („blockierend=2“). Dieser PR ändert
      weder Abhängigkeiten noch Images. Nicht behoben, weil Abhängigkeits- und Image-Updates
      eigene Aufträge mit Supply-Chain-Prüfung sind.
- Nicht gemergt: Die Vorgabe war, erst bei grünen Läufen und unverändertem `main` zu mergen.
  `main` stand unverändert auf `5d60b8f2`; die Entscheidung über den Merge trotz der
  vorbestehenden `security.yml`-Befunde liegt bei Rey.

## Nachtrag: Vorarbeiten für den Dienst fibu und konfigurierbarer Namens-Guard (16. Dezember 2026)

Auf Bitte der Hauptsitzung, damit der Dienst fibu (`TaxTronik/fibu`) gemeinsame Teile als vendorte
Kopie statt als zweite Implementierung übernimmt.

- [x] **Branch `claude/fibu-vorarbeiten` zusammengeführt** (Merge-Commit `2abb0947`), mit
      unveränderten SHAs: `6e441acda90525d8f9e4fd9abc5e8aab88fdf974` (`packages/tax/src/kalender.ts`,
      `docs/fachkatalog/pfade.json`, Tests) und `db11783cdf2291518dc42e389a2c53fa493d92af`
      (ASSURANCE-PROFESSIONAL-REVIEW-001). Merge statt Rebase, weil `a3b28fcb` bis `774d2f9f` schon
      gepusht und in der CI geprüft waren; so bleiben beide Seiten unverändert. Konflikt nur im
      CHANGELOG (beide Einträge behalten); Fachkatalog-Indizes neu erzeugt (90 Regeln). Gebaut und
      geprüft hat die Vorarbeiten die Hauptsitzung; hier erneut gelaufen: `packages/tax` 9 Dateien,
      211 Tests; `fachkatalog:check` (40 Tests, 90 Regeln); `fachkatalog-pfade.test.mjs` 5 von 5.
- [x] **Namens-Guard konfigurierbar** (Commit `4337c653`): `scripts/check-demo-namen.mjs` bleibt eine
      Datei ohne Workspace-Pakete (nur `node:`-Importe und git) und liest Prüfbereich, Ausnahmen und
      optionale Zusatznamen aus `scripts/demo-namen.config.json` (`--config <pfad>`,
      `--root <pfad>`). Ungültige oder fehlende Konfiguration: Exit 2 mit Meldung; Befunde: Exit 1.
      Ohne Verhaltensänderung: Über alle 4.353 versionierten Dateien ergeben alter und neuer Guard
      denselben Prüfbereich, beide ohne Befund. Test 15 von 15.
- [x] Diff-Gate: gegen `5d60b8f2` als PR-Basis „44 Fachpfad-Änderungen konkret zugeordnet“, gegen
      `774d2f9f` als Push-Basis „4“ (die Vorarbeiten, über deren geänderte Regeln).
- [x] Linux-Container auf dem LF-Export von `4337c653`: frische Installation mit leerem Store,
      Supply-Chain, `format:check`, `docs:check`, `fachkatalog:check`, Fokus-Marker, `pnpm lint`
      (mit `guard:taxone-vendor` und `guard:demo-namen`), `pnpm typecheck` und die Unit-Tests aller
      Pakete (web 6.955 bestanden, 50 übersprungen; worker 602; tax 211; 16 von 16 Tasks): alle
      Exit 0.
- [ ] E2E und DB-Suiten auf diesem Stand nur in der Forgejo-CI (die Vorarbeiten ändern kein
      Verhalten; lokal liefen sie auf `a3b28fcb`).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-02).

## Nachtrag: CI auf `ff313224`, Merge nach main und n8n-Entscheidung (16. Dezember 2026)

- [x] **Forgejo-CI auf dem PR-Kopf `ff3132240de9f5897e4a9a7e70a655272a2fda66`:** `ci.yml`
      (Lauf 1563) alle 12 Jobs grün; `build-images.yml` (Lauf 1562) web und worker grün;
      `security.yml` (Lauf 1564) Secret Scan grün, Dependency Audit und Image-Job rot an denselben
      vorbestehenden `main`-Befunden wie Lauf 1558 (`semver`, n8n).
- [x] **`semver` vor dem Merge behoben** in PR
      [TaxTronik/kanzleikonsole#23](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/23)
      (`d6577d7f`, exakte Overrides `semver@6: 6.3.2`, `semver@7: 7.8.6`). Dort `ci.yml` (1566) und
      `build-images.yml` (1565) grün, in `security.yml` (1567) der Dependency Audit grün und der
      Image-Job allein durch n8n rot. Einzelheiten im
      [semver- und n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md#nachtrag-ci-merge-nach-main-und-n8n-entscheidung-16-dezember-2026).
- [x] **Merge nach `main`** auf Reys Anweisung („Merg einfach und weg damit“) durch die
      Hauptsitzung: `main` `5d60b8f2` → `b1790d7df35cbf5a9c170214910e4adca85a41e1`, Merge-Commit
      mit den Eltern `d6577d7f` (PR #23) und `ff313224` (PR #22). Kein Rebase, kein Squash:
      `6e441acda90525d8f9e4fd9abc5e8aab88fdf974`, `db11783cdf2291518dc42e389a2c53fa493d92af` und
      `4337c65380f893775b249a41e0524559cfb25d39` liegen unverändert auf `main` (hier mit
      `git merge-base --is-ancestor` nachgeprüft). Vorabprüfungen der Hauptsitzung: konfliktfrei,
      Lockfile und Supply-Chain im Linux-Container Exit 0, Diff-Gate mit Push-Basis `5d60b8f2`
      (44 Fachpfade), `fachkatalog:check` 90 Regeln. Die PRs #22 und #23 bleiben in Forgejo
      „offen“, bis Rey sie schließt.
- [x] **n8n:** Rey wartet auf ein stabiles n8n-Release mit `mongodb` ≥ 7.8.0; keine Vorabversion,
      keine Einzelbewertung, `NODES_EXCLUDE` unverändert. Der Image-Job von `security.yml` bleibt
      bis dahin auf `main` rot. Damit ist der offene Punkt „Vorbestehende Befunde von
      `security.yml`“ für `semver` erledigt und für n8n eine bewusste Wartestellung.
- [ ] **Läufe auf `main` @ `b1790d7d` (Push):** `build-images.yml` (1568) grün; `security.yml`
      (1570) Dependency Audit und Secret Scan grün, Image-Job allein durch n8n rot; `ci.yml`
      (1569) 11 von 12 Jobs grün, „Unit Tests (ohne DB)“ rot durch eine Zeitüberschreitung in
      `action-result-contract.test.ts` unter Runner-Last (lokal auf `b1790d7d` grün). Einzelheiten
      und der offene Wiederholungslauf im
      [semver- und n8n-Bericht](2026-12-16-semver-und-n8n-mongodb.md#nachtrag-ci-merge-nach-main-und-n8n-entscheidung-16-dezember-2026).
      Nachtrag 17.12.2026: erledigt, siehe [Abschluss F8](2026-12-17-fibu-abschluss.md) (K-02).

**Nachtrag vom 22. Dezember 2026:** Was von den offenen Punkten dieses Berichts inzwischen erledigt
ist, steht im [Abgleich früherer Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).
