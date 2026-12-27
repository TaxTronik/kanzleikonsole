# Abschluss der fibu-Ausgliederung (F8), Anteil der Konsole, am 17. Dezember 2026

Meilenstein F8 der Ausgliederung von fibu ([ADR 0016](../adr/0016-fibu-als-eigener-dienst.md)):
jeden übernommenen Punkt der Prüfberichte abgleichen (`AGENTS.md`, „Prüfberichte als
Checklisten“, Punkt 4). Begrenzter Auftrag: nur dieser Abgleich und eigene Prüfläufe. Kein Code,
keine Regel und kein Katalogeintrag ist geändert; keine Regel ist freigegeben, kein `approved`,
`reviewer`, `reviewed_at` oder `reviewed_content_hash`. Keine echten Daten, kein echter
Übernahmelauf, keine ELSTER-Übermittlung. Den Stand nach Reys Entscheidungen vom 18. Dezember 2026
nennt der Nachtrag [Entscheidungen 18. Dezember 2026](#entscheidungen-18-dezember-2026).

- **Geprüfter Stand:** Konsole `main` `81a943f9` (Branch `claude/fibu-f8-abschluss`), fibu `main`
  `e7849b9`.
- **Gelesen:** die Berichte [K0](2026-12-16-konsole-erechnung-elster-namen.md) (24 offene
  Kästchen), [F5](2026-12-16-fibu-anbindung.md) (38), [F6](2026-12-17-fibu-oberflaeche.md) (15)
  und [F7, Anteil der Konsole](2026-12-17-fibu-uebernahme-konsole.md) (4), die Berichte im
  fibu-Repository und der Ursprungsbericht `docs/reviews/2026-12-16-fibu-modul.md` auf
  `feat/fibu-modul` `76ca3380` (mit `git show` gelesen, nicht ausgecheckt).
- **Gegenstück:** Punkte des Dienstes stehen nur im
  [Abschluss F8 der fibu-Checkliste](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md#abschluss-f8-17-dezember-2026)
  mit Kennungen `D-…`; hier stehen nur Punkte der Konsole (Oberfläche, ELSTER, E-Rechnung, Belege,
  Betrieb der Konsole, E2E, Repository-Verwaltung) mit Kennungen `K-…`. Jeder Punkt steht in genau
  einem der beiden Berichte.

Regeln dieses Abgleichs:

- Abgehakt ist nur, was ein ausgeführter Test auf dem geprüften Stand belegt (Datei und Zahl aus
  dem CI-Protokoll) oder eine belegte Bedienprobe. Verlinkt ist der Bericht der Welle, die den
  Punkt erledigt hat.
- Gleiche Punkte aus mehreren Berichten sind zu einem Eintrag zusammengefasst; der Eintrag nennt
  jede Herkunft.
- Offene Punkte nennen Grund, ausstehende Prüfung und Zuständigkeit: **Berufsträger** (fachliche
  Entscheidung oder Freigabe), **Rey** (Produkt-, Betriebs- oder Repository-Entscheidung),
  **Technik** (Umsetzung ohne offene Fachfrage).
- Empfehlungen der Koordination sind als solche gekennzeichnet; keine ist entschieden.
- Frühere Berichte bleiben unverändert. Wo F8 einen Punkt erstmals als erledigt belegt, trägt das
  alte Kästchen einen kurzen Verweis „Nachtrag 17.12.2026“.

## Geprüfter Stand und CI

Gelesen über die öffentliche API (`/api/v1/repos/TaxTronik/kanzleikonsole/actions/runs`, `…/jobs`)
und die ohne Anmeldung lesbaren Job-Protokolle
(`/TaxTronik/kanzleikonsole/actions/runs/<Nummer>/jobs/<n>/attempt/1/logs`). Push-Läufe auf
`main` `81a943f9` (Fast-Forward von [#30](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/30)):

| Lauf         | Workflow           | Ergebnis                                                           |
| ------------ | ------------------ | ------------------------------------------------------------------ |
| 2165 (#1657) | `build-images.yml` | grün                                                               |
| 2166 (#1658) | `ci.yml`           | 13 von 13 Jobs grün                                                |
| 2167 (#1659) | `security.yml`     | Dependency Audit und Secret Scan grün; Image-Scan rot (n8n, K-T16) |

Aus den Protokollen von Lauf 2166, auf die sich die Nachweise unten beziehen:

- **Format, Guards, Fachkatalog:** „263 Tests in 37 Specs … Kein E2E-Ausführungsnachweis“
  (Discovery), „Fachkatalog gültig und aktuell: 94 Regeln“, Diff-Gate erfüllt.
- **Migrations, RLS, Drift:** unter anderem `fibu-document-reference.test.ts` 10,
  `elster-uebermittlung.test.ts` 7, `staff-account-kind.test.ts` 6, Web
  `server/fibu/__tests__/akteur-db.test.ts` 20 und `elster-db.test.ts` 5, Worker
  `fibu-abholung-db.test.ts` 17, `fibu-belege-db.test.ts` 13, `uebernahme-db.test.ts` 9,
  `fibu-stammdaten-db.test.ts` 10; „[verify:schema-drift] OK — kein Drift erkannt.“
- **Unit-Tests:** Web „7669 passed | 50 skipped“, Worker „618 passed“; darunter
  `audit-label-coverage.test.ts` 4, `personenlisten-nur-personal.test.ts` 24,
  `prueferkonto.test.ts` 6, `staff/pruefer/__tests__/seiten.test.tsx` 10,
  `fibu-pruefer-page-authz.test.ts` 9, `fibu-route-authz.test.ts` 15, `step-up-dialog.test.tsx` 12,
  `fibu-systemakteur-guard.test.ts` 3, `db-fehlerabgleich.test.ts` 4.
- **E2E Paranoid:** „263 passed (9.9m)“, mit fibu aus dem gepinnten Commit und der
  Bridge-Attrappe.
- **fibu-Vertrag (echter Dienst):** gegen `fibu@8e6d0755d152` „Tests 9 passed (9)“. fibu `main`
  `e7849b9` führt denselben Vertrag (`git diff 8e6d075 e7849b9 -- packages/contract` leer).
- **XRechnung-Konformität (KoSIT):** „XRechnung-Validierung bestanden (ACCEPTABLE).“
- **UI in Chromium und Firefox:** „36 passed“.

## Erledigt durch spätere Wellen

Nachweis „Lauf 2166“ heißt: Datei und Zahl aus dem Protokoll von Lauf 2166 auf `81a943f9`
(oben).

- [x] **K-01 KoSIT-Job in der Forgejo-CI** ([K0, Abschnitt 4](2026-12-16-konsole-erechnung-elster-namen.md#4-kosit-verapdf-und-ci-job)).
      Erledigt im [Nachtrag zu `aaccafa2`](2026-12-16-konsole-erechnung-elster-namen.md#nachtrag-forgejo-ci-auf-aaccafa2-16-dezember-2026)
      (Lauf 1557). Nachweis heute: Lauf 2166, „XRechnung-Validierung bestanden (ACCEPTABLE)“.
- [x] **K-02 K0 in der CI und auf `main`; `semver`; Läufe auf den Zwischenständen**
      ([K0, Offene Punkte](2026-12-16-konsole-erechnung-elster-namen.md#offene-punkte-nach-diesem-lauf),
      „Forgejo-CI und Merge“ und `security.yml`; Dependency Audit im Nachtrag zu `aaccafa2`;
      E2E und DB-Suiten der Vorarbeiten; Läufe auf `b1790d7d`). K0 ist mit `b1790d7d` auf `main`
      ([Nachtrag](2026-12-16-konsole-erechnung-elster-namen.md#nachtrag-ci-auf-ff313224-merge-nach-main-und-n8n-entscheidung-16-dezember-2026)),
      `semver` mit [#23](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/23).
      Nachweis: Lauf 2166 (E2E 263, Unit-Tests ohne Zeitüberschreitung, DB-Suiten) und Lauf 2167
      (Dependency Audit grün). Der rote Unit-Lauf 1569 auf `b1790d7d` wurde nicht wiederholt; sein
      Zweck ist mit Lauf 2166 auf einem Nachfahren erfüllt. Der n8n-Befund bleibt offen (K-T16).
- [x] **K-03 Demo-Seed des Tax-CMS mit Platzhalternamen**
      ([K0, Befunde](2026-12-16-konsole-erechnung-elster-namen.md#befunde-und-konflikte);
      Offene Punkte). Erledigt in TaxTronik/tcms#1 (`eed94f4` auf tcms `main`, Lauf 1998 in allen
      sechs Jobs grün; Übergabe der Sitzung „Demonamen tcms und signal“). Nachprüfung am 17.12.:
      `git grep` in tcms `origin/main` `e265da4` nach den alten Namen aus K0 findet nur das
      Gegenbeispiel in `AGENTS.md`.
- [x] **K-04 Vertragstest gegen einen echten fibu-Dienst; erster Lauf des Jobs `fibu-vertrag`**
      ([F5, Offen](2026-12-16-fibu-anbindung.md#offen-aus-f5);
      [Neu offen](2026-12-16-fibu-anbindung.md#neu-offen-entscheidung-nötig)). Erledigt im Nachzug
      von F5 (Lauf 2065 und folgende). Nachweis: Lauf 2166, 9 von 9 gegen fibu `8e6d075`.
- [x] **K-05 Vendor-Sync nach F3b und Bezugsarten der Abholung**
      ([F5, übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte) und
      [Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5)). Erledigt im
      [Nachzug](2026-12-16-fibu-anbindung.md#übernommene-punkte-aus-offen-aus-f5): Klassen aus dem
      Vertrag (`ABHOLUNG_KLASSEN`). Nachweis: `fibu-abholung-db.test.ts` 17, Lauf 2166.
- [x] **K-06 `verify:schema-drift`** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5);
      Nachzug). Lokal weiter nicht gelaufen (Zustimmungsschutz von Prisma); Nachweis: Lauf 2166,
      „[verify:schema-drift] OK — kein Drift erkannt.“
- [x] **K-07 Prüferkonten in Personenlisten** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5);
      Nachzug; fibu, Fachlich offen). Erledigt in [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte).
      Nachweis: `personenlisten-nur-personal.test.ts` 24, Lauf 2166.
- [x] **K-08 Push, Pull-Request und Forgejo-CI von F5** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5);
      Nachzug; Lauf für den Kopf im
      [Nachtrag zu #25](2026-12-16-fibu-anbindung.md#nachtrag-ci-auf-main-und-zu-pull-request-25-17-dezember-2026)).
      F5 ist mit #24 und #25 auf `main` (Läufe 2092 bis 2104). Nachweis: Lauf 2166.
- [x] **K-09 Endpunkt zum Abweisen einer Abholung** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5)).
      Erledigt im Nachzug (`abholungAbweisen`). Nachweis: `fibu-abholung-db.test.ts` 17, Lauf 2166.
- [x] **K-10 Ablageweg doppelt** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5)).
      Erledigt im Nachzug und in [F7, Nachtrag 3](2026-12-17-fibu-uebernahme-konsole.md#nachtrag-3-17-dezember-2026-dokumentanlage-über-den-gemeinsamen-weg)
      (`journaled-upload.ts`). Nachweis: `fibu-abholung-db.test.ts` 17 und `uebernahme-db.test.ts`
      9, Lauf 2166.
- [x] **K-11 Seiten, Navigation, Dialog, Umleitung, Prüferkonten anlegen, Dateiantworten,
      Vorprüfungen, `checkFibu`** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5),
      „F6:“; Nachzug). Erledigt in [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte).
      Nachweis: Lauf 2166, E2E 263 (darunter `25-fibu`, `26-fibu-ustva`, `27-fibu-taxone`),
      `step-up-dialog.test.tsx` 12, `prueferkonto.test.ts` 6, `fibu-route-authz.test.ts` 15,
      `navigation-registry.test.ts` 12, Health-Routen; dazu die Bedienprobe von F6. Das
      Portal-Postfach fehlt (K-T01).
- [x] **K-12 Anonymisierte Mandanten** ([Neu offen](2026-12-16-fibu-anbindung.md#neu-offen-entscheidung-nötig)).
      Erledigt in F6 mit fibu `1d1881a`. Nachweis: `fibu-stammdaten-db.test.ts` 10, Lauf 2166;
      fibu `kern/anonymisierung.db.test.ts` 7 und `routen/anonymisierung.db.test.ts` 3 in fibu-Lauf 2170. Die Fachfragen bleiben offen (K-B02, fibu D-46).
- [x] **K-13 `read_only` und Compose-Secrets; Datenbankverbindungen als Dateien**
      ([Neu offen](2026-12-16-fibu-anbindung.md#neu-offen-entscheidung-nötig); Offen aus F5,
      „Betrieb“). Erledigt im
      [Nachtrag Secrets](2026-12-16-fibu-anbindung.md#nachtrag-secrets-als-dateien-adr-nachträge-hinweis-zur-region-17-dezember-2026)
      und im Nachzug. Nachweis: Lauf 2166, Job „Ops-Skripte (shellcheck, Operator-CLI, PowerShell)“
      grün. Die doppelte Ablage bleibt Reys Entscheidung (K-R05).
- [x] **K-14 Konsole-CI von F6** ([F6, Abschnitt 6](2026-12-17-fibu-oberflaeche.md#6-e2e) und
      [Offen](2026-12-17-fibu-oberflaeche.md#offen); Läufe 2137 und 2144 im
      [Nachtrag Rebase](2026-12-17-fibu-oberflaeche.md#nachtrag-rebase-auf-main-mit-f7-17-dezember-2026)).
      PR-Lauf 2154 auf `21882587` in allen Jobs grün, danach `main` (Läufe 2156 bis 2158). Nachweis
      heute: Lauf 2166.
- [x] **K-15 DB-Suiten von Web und Worker für den Endstand von F6**
      ([F6, Offen](2026-12-17-fibu-oberflaeche.md#offen)). Nachweis: Lauf 2166, Job „Migrations,
      RLS, Drift“: `akteur-db.test.ts` 20, `elster-db.test.ts` 5, `fibu-belege-db.test.ts` 13,
      `fibu-abholung-db.test.ts` 17, `uebernahme-db.test.ts` 9, `fibu-stammdaten-db.test.ts` 10.
- [x] **K-16 Katalogindizes nach dem Zusammenführen von F6 und F7**
      ([F6, Offen](2026-12-17-fibu-oberflaeche.md#offen)). Nachweis: Lauf 2166, „Fachkatalog gültig
      und aktuell: 94 Regeln“.
- [x] **K-17 Bridge-Attrappe in `e2e-paranoid`** (fibu, „In der Konsole oder später in der
      Anbindung“; [F5, übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte)).
      Erledigt in [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte). Nachweis: Lauf 2166, E2E
      263 mit `26-fibu-ustva` (lokale Prüfung über die Attrappe; nichts übermittelt).
- [x] **K-18 Zwei inhaltsgleiche Kopien von `akteur-jws.ts`** (fibu, „Offen aus F3a-Signatur“).
      Erledigt in [F5](2026-12-16-fibu-anbindung.md#übernommene-punkte): beide über `VENDOR.json`
      gebunden. Nachweis: Lauf 2166, Job „Lint“ (mit `guard:tcms-contract` und
      `guard:fibu-contract`).
- [x] **K-19 Bedingungen der Konsole an die Bestätigungen** (fibu, „Offen aus F3b“, Konsole und
      Anbindung; [F5, Konflikte](2026-12-16-fibu-anbindung.md#konflikte-und-annahmen-gemeldet-nicht-still-aufgelöst):
      „Prüfer-Bedingungen ohne F3b abgeleitet“). PRUEFER nur mit aktivem Konto der Kontoart
      `FIBU_AUDITOR`, Modul an, Mandant nicht anonymisiert; MANDANT nur mit aktivem Kontakt.
      Nachweis: `akteur-db.test.ts` 20, Lauf 2166; die Anonymisierung prüft fibu zusätzlich selbst
      (fibu D-28).
- [x] **K-20 Prüferkonto: Anlage und erstes Passwort in der Konsole** (fibu, „Offen aus F3b“).
      Erledigt in F6 (`server/fibu/prueferkonto.ts`). Nachweis: `prueferkonto.test.ts` 6, Lauf 2166;
      Bedienprobe F6, Schritte 11 bis 13. Rest: K-T07.
- [x] **K-21 Momentaufnahme von Steuernummer und Testmerker in der Konsole** (fibu, „Offen aus
      F3b“). Erledigt in [F5](2026-12-16-fibu-anbindung.md#5-modulschalter-tabellen-abholung-elster-protokoll)
      (ELSTER-Übermittlungsprotokoll). Nachweis: `elster-uebermittlung.test.ts` 7 und
      `elster-db.test.ts` 5, Lauf 2166.
- [x] **K-22 Vertrag nach den Stammdaten neu vendoren** (fibu, „Offen aus diesem Nachtrag
      (Stammdaten)“). Erledigt in F5 und F6 (heute aus fibu `8e6d075`). Nachweis: Lauf 2166,
      `fibu-vertrag` 9 von 9.
- [x] **K-23 Bezeichnung der Aktion `fibu.uebernahme.ablegen`**
      ([F7, Offen](2026-12-17-fibu-uebernahme-konsole.md#offen); fibu, „Offen nach F7“). Erledigt in
      F6 ([Nachtrag Rebase](2026-12-17-fibu-oberflaeche.md#nachtrag-rebase-auf-main-mit-f7-17-dezember-2026)).
      Nachweis: `audit-label-coverage.test.ts` 4, Lauf 2166.
- [x] **K-24 Formate von Liste und Quittung ohne gemeinsamen Code**
      ([F7, Offen](2026-12-17-fibu-uebernahme-konsole.md#offen)). Erledigt in
      [F7, Nachtrag 4](2026-12-17-fibu-uebernahme-konsole.md#nachtrag-4-17-dezember-2026-liste-und-quittung-nach-dem-vertrag).
      Nachweis: `uebernahme-db.test.ts` 9 und `fibu-systemakteur-guard.test.ts` 3, Lauf 2166.
- [x] **K-25 Annahmen des Clients** ([F5, Konflikte](2026-12-16-fibu-anbindung.md#konflikte-und-annahmen-gemeldet-nicht-still-aufgelöst):
      Token-Format, `Authorization: Bearer`, Pfadsegmente, base64url in `x-fibu-datei`). Nachweis:
      Vertragstest gegen den echten Dienst, Lauf 2166, 9 von 9.
- [x] **K-26 Roter E2E-Lauf 2131 auf `main` `61a91a8a`**
      ([F7, CI zu `61a91a8a`](2026-12-17-fibu-uebernahme-konsole.md#nachtrag-17-dezember-2026-ci-zu-61a91a8a);
      Liste der Koordination „Für Rey“). Der Lauf selbst ist nicht wiederholt (braucht eine
      Anmeldung). Sein Zweck ist erfüllt: `81a943f9` ist Nachfahre von `61a91a8a`, und E2E Paranoid
      ist dort in Lauf 2166 grün („263 passed“). Empfehlung: keinen Rerun mehr.
- [x] **K-27 Prüferzugang: Download von Belegen und Exporten** (fibu, „In der Konsole oder später
      in der Anbindung“; [F5, übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte)).
      Erledigt in F6 (`/staff/pruefer/[grantId]/belege`, `…/exporte`). Nachweis:
      `staff/pruefer/__tests__/seiten.test.tsx` 10 und `fibu-pruefer-page-authz.test.ts` 9, Lauf
      2166; Bedienprobe F6, Schritte 12 und 13. Rest: K-T07.

## Offen: Berufsträger

Keine Freigabe und keine Fachentscheidung durch KI.

- [ ] **K-B01 Fachliche Freigabe der Regeln der Konsole.** Stand `docs/fachkatalog/fachkatalog.json`
      am 17.12.: 94 Regeln, alle `professional_review.status: unreviewed`. Darunter die vier Regeln
      der Anbindung FIBU-AKTEUR-001, FIBU-DIENST-001, FIBU-NACHWEIS-001 und FIBU-ELSTER-USTVA-001
      (alle `implementation.status: partial`), ELSTER-PRIVACY-NOTICE-001 und die geänderten
      `INV-*`-Regeln. Herkunft: [K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte)
      und Offene Punkte; [F6, Offen](2026-12-17-fibu-oberflaeche.md#offen). Die 33 Regeln des
      Dienstes: fibu D-29.
- [ ] **K-B02 Fachfragen aus F5** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5), Nachzug;
      [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte) „Offen bleiben die Fachfragen“): Die
      Anonymisierung berührt die Momentaufnahme der Steuernummer nicht; Fristen je Ablageklasse.
      Ob `cli` bei Kanzleipersonen sperrt: fibu D-46.
- [ ] **K-B03 Annahmen im ELSTER-Protokoll** ([F5, Konflikte](2026-12-16-fibu-anbindung.md#konflikte-und-annahmen-gemeldet-nicht-still-aufgelöst)):
      Betriebsart PRODUCTION gesperrt; Transferkennung genau bei TRANSMITTED.
- [ ] **K-B04 Konflikte aus F6, als bekannte Abweichungen in den Regeln**
      ([F6, Konflikte](2026-12-17-fibu-oberflaeche.md#konflikte-gemeldet-nicht-aufgelöst)):
      FIBU-AKTEUR-001 gegen `aktion.ts` (`stp` bleibt nach gescheitertem Dienstaufruf verbraucht);
      Einrichtung nur für zugelassene Mandanten; ELSTER-Vertrag gegen Bridge (`Kz`-Präfix,
      `transferTicket`, keine `meldungen`, keine Nachmeldung durch den Worker); Sichtgrenze des
      Prüfers als Logik der Konsole, Lohnunterlagen und Zählung der Verfahrensdokumentation.
- [ ] **K-B05 Z und AE nur im Modell der E-Rechnung; Storno-XML ohne Zahlungsbedingung**
      (fibu, „In der Konsole oder später in der Anbindung“; Ursprungsbericht, dritte Welle).

## Offen: Rey

- [ ] **K-R01 `TAXONE_ABGELEHNT`** ([F6, Entscheidungen für Rey](2026-12-17-fibu-oberflaeche.md#entscheidungen-für-rey),
      Nr. 1). **Empfehlung der Koordination, nicht bestätigt:** den bereinigten Text beibehalten
      (einzige Ausnahme von „Texte des Dienstes nie anzeigen“).
      Nachtrag 18.12.2026: beibehalten (Freigabe E3.3), siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-R02 Abgewiesene Eingaben bei `UNGUELTIG`** (ebenda Nr. 2;
      [Befunde der Bedienprobe](2026-12-17-fibu-oberflaeche.md#befunde-der-bedienprobe)).
      **Empfehlung der Koordination, nicht bestätigt:** Fehlercodes je Prüfung mit festen Texten im
      fibu-Vertrag. Bis dahin ist eine abgewiesene Buchung kaum bedienbar. Umsetzung im Vertrag:
      fibu D-83.
      Nachtrag 18.12.2026: umgesetzt mit Freigabe E3.3, siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-R03 Portal-Postfach für Nachrichten aus fibu** (ebenda Nr. 3;
      [F6, übernommene Punkte](2026-12-17-fibu-oberflaeche.md#übernommene-punkte)).
      **Empfehlung der Koordination, nicht bestätigt:** zurückstellen. Folgen: K-T01.
      Nachtrag 18.12.2026: erledigt mit E3.1 (Postfach nicht zurückgestellt), siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-R04 Prüferseiten bei abgeschaltetem Modul** (ebenda Nr. 4;
      [F6, Konflikte](2026-12-17-fibu-oberflaeche.md#konflikte-gemeldet-nicht-aufgelöst), Agent D).
      **Empfehlung der Koordination, nicht bestätigt:** 404 statt „Kein Zugriff“. Verwandt aus dem
      Ursprungsbericht („Am Rand“): Die Sperrseite des Prüfers nach dem Widerruf antwortet mit
      HTTP 200 ohne Daten.
      Nachtrag 18.12.2026: umgesetzt mit Freigabe E3.2, siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-R05 Doppelte Ablage der fibu-Geheimnisse auf der Platte** (Betreiber 0600 und
      root-0400-Dateien; [Nachtrag Secrets](2026-12-16-fibu-anbindung.md#nachtrag-secrets-als-dateien-adr-nachträge-hinweis-zur-region-17-dezember-2026);
      [CI auf `e35bc256`](2026-12-16-fibu-anbindung.md#nachtrag-ci-auf-main-e35bc256-17-dezember-2026)).
      Alternative wäre eine CLI nur als root.
- [ ] **K-R06 Offene Pull-Requests schließen:** kanzleikonsole #22 bis #30, fibu #1 bis #17, tcms
      #1 bis #7, signal #1. Ihr Inhalt ist per Fast-Forward oder Merge auf `main`; Forgejo erkennt
      das nicht als Merge, Schließen braucht eine Anmeldung. Den aktuellen Stand der
      Liste meldet der Nachtrag.
- [ ] **K-R07 Wortlaut des ELSTER-Datenschutzhinweises** ([K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte)
      und Offene Punkte; [F5](2026-12-16-fibu-anbindung.md#übernommene-punkte); Ursprungsbericht:
      „Welche Fassung gilt, entscheidet Rey“). Prüffrage in ELSTER-PRIVACY-NOTICE-001.
- [ ] **K-R08 PDF/A-3b-Kennzeichnung gegen ADR 0008 und `FEATURES.md`**
      ([K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte); fibu, „In der Konsole
      oder später in der Anbindung“): ob die Kennzeichnung als Zusage gilt.
- [ ] **K-R09 Prettier-Version von taxone** ([K0, Befunde](2026-12-16-konsole-erechnung-elster-namen.md#befunde-und-konflikte)
      und Offene Punkte): taxone auf Prettier 3.10 heben oder die taxone-`AGENTS.md` anpassen.
- [ ] **K-R10 Vertrag des Speicher-Ports in der taxone-Kopie** ([K0, Befunde](2026-12-16-konsole-erechnung-elster-namen.md#befunde-und-konflikte)):
      mitkopiert, nicht genutzt.
- [ ] **K-R11 Angewandte Migration mit Namensbeispiel** ([K0, Befunde](2026-12-16-konsole-erechnung-elster-namen.md#befunde-und-konflikte)):
      `20260702000000_iter51_request_linked_gwg_id_doc` bleibt unverändert (Prüfsumme im Ledger);
      ob das als dauerhafte Ausnahme gilt.
- [ ] **K-R12 `IDEAS.md` im Hauptcheckout** (Ursprungsbericht, „Befunde und Konflikte“; in keinen
      Bericht übernommen): Die lokale, nicht versionierte Datei sagt am 17.12. weiter „kein Ersatz
      für DATEV / Addison oder eine FiBu-Software“. Nur Rey ändert sie.
- [ ] **K-R13 ELSTER-Hinweisdatei auf Instanzen mit eric-bridge vor dem Update hinterlegen**
      ([K0, Offene Punkte](2026-12-16-konsole-erechnung-elster-namen.md#offene-punkte-nach-diesem-lauf);
      fibu, „In der Konsole oder später in der Anbindung“). Mount, Betriebsdoku und CHANGELOG sind
      seit K0 da; das Hinterlegen ist Betrieb.
- [ ] **K-R14 Datenabfrage auf archivierte XRechnungen mit Steuerzeichen**
      ([K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte); fibu, ebenda): nur im
      Betrieb klärbar.
- [ ] **K-R15 ELSTER-Testversand mit Zertifikat** (fibu, „Betrieb und Fremd-Repositories“). Den
      Kennzahlenabgleich führt fibu D-45.
- [ ] **K-R17 `FIBU_ADMIN` legt Prüferkonten an** (fibu, Fachlich offen; Ursprungsbericht, dritte
      Welle): Anmeldekonten, was sonst nur die Leitung darf; Produktverantwortung bestätigen.
      Nachtrag 18.12.2026: E18 umgesetzt, siehe [Prüfbericht E18](2026-12-18-pruefer-konten-recht.md).

## Offen: Technik

- [ ] **K-T01 Portal-Postfach, Thread-IDs und Nachrichten der Übernahme**
      ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5) und Nachzug;
      [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte);
      [F7, Offen](2026-12-17-fibu-uebernahme-konsole.md#offen); fibu, „Offen aus F3b“ und „Offen
      nach F7“; Ursprungsbericht M6, „Postfach beim Freischalten“). Nachrichten von fibu werden
      zurückgestellt; die taxone-Fragen aus dem Übernahmepaket stehen nur im Paket; fibu erwartet
      Thread-IDs des Postfachs. Hängt an K-R03.
      **Befund F8 (gemeldet, nicht aufgelöst):** Der F6-Bericht sagt, die Konsole lege Rückfragen der
      Mandantin als Portal-Thread an und fibu erhalte nur die Thread-ID. Der Code tut das nicht:
      `askAdvisor` in `apps/web/src/app/portal/(protected)/taxone/_aktionen/fragen.ts` ruft
      `portalFrageStellen` mit der Eingabe der Mandantin auf, ohne Thread. Das deckt sich mit dem
      Konflikt „Texte der Fragen gehen verloren“ (F6, Agent E). Bericht oder Code sind zu klären.
      Nachtrag 18.12.2026: umgesetzt mit Freigabe E3.1, siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-T02 Herkunft der Beleg-IDs als Feld an `document`**
      ([F7, Nachtrag 2](2026-12-17-fibu-uebernahme-konsole.md#nachtrag-2-17-dezember-2026-entscheidung-a-zu-den-beleg-ids);
      fibu, „Offen nach F7“). Heute nur im Prüfeintrag des Dokuments, in Liste und Protokoll; braucht
      eine Migration der Konsole.
      Nachtrag 18.12.2026: umgesetzt mit Freigabe E3.5, siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-T03 Belegfluss und Quittungsweg nicht in `e2e-paranoid`**
      ([F6, Offen](2026-12-17-fibu-oberflaeche.md#offen); Liste der Koordination). Dort läuft kein
      Konsole-Worker: Upload → Worker → fibu ist nur in der Bedienprobe von F6 und in Worker-Tests
      belegt; Paket → Ablage → Quittung → `bestaetigen` nur in DB-Suiten und der
      Ende-zu-Ende-Probe von F7.
      Nachtrag 18.12.2026: Belegfluss mit Freigabe E3.4 im E2E, Quittungsweg entfällt (Übernahme entfällt), siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-T05 Zeitlimit des Scanners beim ersten Scan großer Dateien** (fibu, F7 Nachtrag 6,
      Beobachtung zum Scanner): einmal `SCAN_FEHLER` nach 30 s, nicht reproduzierbar. Beobachten; der Eintrag käme ins
      nächste Paket.
- [ ] **K-T06 Probe mit echtem Einmalcode oder Sicherheitsschlüssel** (fibu, „In der Konsole oder
      später in der Anbindung“; [F5](2026-12-16-fibu-anbindung.md#übernommene-punkte);
      Ursprungsbericht: Prüferprobe mit `DEV_SKIP_TOTP`). Weder E2E noch die Bedienprobe von F6
      nennen eine solche Probe.
- [ ] **K-T07 Prüferzugang, Rest** (fibu, „In der Konsole oder später in der Anbindung“;
      Ursprungsbericht, dritte Welle; fibu, „Offen aus F3b“): Erklärungs-Snapshots in der
      Leseansicht (keine Seite unter `/staff/pruefer`), Passwortwechsel durch den Prüfer, Rate-Limit
      und Kontoereignisse des Prüferkontos nicht eigens geprüft, keine eigene E2E-Spec (`25` und
      `26` enthalten keinen Prüfer).
- [ ] **K-T08 Upload-Antwort im Fehlerstil** ([F6, Befunde der Bedienprobe](2026-12-17-fibu-oberflaeche.md#befunde-der-bedienprobe)):
      braucht einen Zustand „angenommen, wird gelesen“ in `@taxone/ui` (taxone, fibu D-60) oder eine
      synchrone Annahme.
- [ ] **K-T09 E2E 25 und 26 nur mit frischem Seed wiederholbar**
      ([F6, Offen](2026-12-17-fibu-oberflaeche.md#offen)); die CI baut die Datenbank je Lauf neu.
- [ ] **K-T10 E-Rechnung** ([K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte),
      drei Punkte; fibu, „In der Konsole oder später in der Anbindung“): BT-49 und BR-CO-26 vor dem
      Versand prüfen, Leitweg-ID in den Stammdaten, Mustang, veraPDF in der CI, UBL, Gutschrift
      381/389, Einlesen zusammenführen.
- [ ] **K-T11 Betrieb aus F5** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5), Nachzug,
      [Nachtrag Secrets](2026-12-16-fibu-anbindung.md#nachtrag-secrets-als-dateien-adr-nachträge-hinweis-zur-region-17-dezember-2026)
      zweimal): `fibu-egress` ohne Begrenzung; Initialsetup fragt fibu nicht ab; Kapazitätsprüfung
      von `backup-full` ohne fibu-Datenbank; nach einem Restore kein Test, ob eine erneut angebotene
      Abholung an ihrer Referenz erkannt wird; Compose an der CLI vorbei; rootless Docker und
      `userns-remap`; echtes `deploy`, `update` und `rotate-*` gegen die festen Containernamen; die
      Konsole-Images `app` und `worker` mit laufendem fibu unter Compose (Grenze der Probe). Das
      Lebenszeichen des Workers: fibu D-64.
- [ ] **K-T12 Vendor-Guard meldet nur lokale Änderungen** ([F5, übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte)):
      neue Stände von fibu kommen nur über `scripts/fibu/sync-contract.mjs --commit`.
- [ ] **K-T13 Windows-Checkouts** ([Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5)):
      `guard:fibu-contract` wird rot, wenn Git Zeilenenden umschreibt; optional `.gitattributes`.
- [ ] **K-T14 Portal: „Seite nicht gefunden“ mit Status 200 statt 404** (Ursprungsbericht, Befund 4;
      Plan, „Übernommene offene Punkte“; in keinen Bericht übernommen).
      `apps/web/src/app/portal/(protected)/loading.tsx` besteht am 17.12. weiter; vorbestehend, das
      ganze Portal betroffen. Ausstehend: eigene Aufgabe mit Test des Statuscodes.
      Nachtrag 18.12.2026: umgesetzt mit Freigabe E3.2, siehe [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md).
- [ ] **K-T15 Runner-Kapazität** ([K0](2026-12-16-konsole-erechnung-elster-namen.md#übernommene-punkte);
      [F5](2026-12-16-fibu-anbindung.md#übernommene-punkte); fibu, „Betrieb und Fremd-Repositories“
      und F7). Konsole, fibu und Tax-CMS teilen die Runner. Beobachtet: fibu-Läufe 2055 und 2057
      (Port 15434), Konsole-Läufe 2131, 2134, 2137, 2144 und 2160 (Dienst-Container nicht gesund,
      kein Test gelaufen).
      Nachtrag 27.12.2026: Läufe der Konsole warten jetzt aufeinander, siehe
      [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md). fibu und Tax-CMS
      brauchen weiter eigene Ports.
- [ ] **K-T16 Image-Scan von `security.yml`** ([K0](2026-12-16-konsole-erechnung-elster-namen.md#nachtrag-ci-auf-ff313224-merge-nach-main-und-n8n-entscheidung-16-dezember-2026);
      [F6](2026-12-17-fibu-oberflaeche.md#nachtrag-ci-des-pull-requests-28-17-dezember-2026)): rot
      durch `n8nio/n8n:3.4.5` (zwei behebbare CRITICAL), auch in Lauf 2167 auf `81a943f9`. Rey
      wartet auf eine stabile n8n-Version mit `mongodb` ≥ 7.8.0; bis dahin bleibt der Job rot.
- [ ] **K-T17 Portal-Grenzen der Konsole für die fibu-Seiten** (fibu, „Offen aus F3b“, „Nicht
      portiert, weil Konsole“): Schreib- und Leselimits, Revalidierung, Weiterleitungen und
      Auslieferungsregeln von Dateien sind für die taxone-Seiten nicht eigens geprüft.

## Punkte dieser Berichte, die im fibu-Bericht stehen

Nur dort abgeglichen; hier nur die Zuordnung:

- [K0](2026-12-16-konsole-erechnung-elster-namen.md#offene-punkte-nach-diesem-lauf): taxone-Branches
  und vendorter Commit `20cd880` ohne Remote (D-60).
- [F5, übernommene Punkte](2026-12-16-fibu-anbindung.md#übernommene-punkte): Zeitstempeldienst und
  Versiegelung (D-63), Stammdaten als Systemakteur (D-09), Größengrenzen (D-11), Rechte bei späterer
  Ausführung (D-76).
- [Offen aus F5](2026-12-16-fibu-anbindung.md#offen-aus-f5): Ziel `api` (D-23), Lebenszeichen des
  Workers (D-64), Typen des Registers (D-83), Node-Pin (D-65).
- [Neu offen](2026-12-16-fibu-anbindung.md#neu-offen-entscheidung-nötig): USt-Status, ADR 0001 und
  Kleinunternehmer (D-56, D-36), Release-Pins (D-58), Port-Kollisionen der fibu-CI (D-72).
- [CI auf `e35bc256`](2026-12-16-fibu-anbindung.md#nachtrag-ci-auf-main-e35bc256-17-dezember-2026):
  ADR-Nachträge (D-56), Kleinunternehmer (D-36).
- [F6](2026-12-17-fibu-oberflaeche.md#übernommene-punkte): Prüfvermerk der Voranmeldung (D-34),
  fachliche Prüfung der Regeln des Dienstes (D-29), Vertragslücken der Agenten B und E (D-83).

## Nachweise dieses Laufs

Geprüfter Stand: `81a943f9` und der Commit dieses Berichts (nur Text).

- Gelesen am 17.12.: die CI-Protokolle oben; `docs/fachkatalog/fachkatalog.json` für die Zählung
  der Regeln; die Suchen im Code stehen jeweils am Eintrag (K-T01, K-T07, K-T14, K-R12, K-03).
- `node scripts/check-doc-links.mjs`: „Dokumentationslinks gültig.“
- Prettier 3.10.1 über die fünf geänderten Berichte.
- Eigene Prüfläufe auf dem Commit dieses Berichts (Lint im Linux-Container, Format, Dokulinks,
  Fachkatalog, Diff-Gate) und die CI folgen als Nachtrag.

## Übersicht

Abgeglichen sind alle 81 offenen Kästchen der Berichte K0 (24), F5 (38), F6 (15) und F7 (4).
Mehrfach geführte Punkte sind zusammengefasst; jedes Kästchen ist genau einem Eintrag hier oder im
fibu-Bericht zugeordnet. Die Liste „Übernommene offene Punkte“ des Plans ist abgedeckt; Befund 4 des
Portals aus dem Ursprungsbericht stand in keinem Bericht und steht jetzt als K-T14 hier.

| Stand               | Einträge             |
| ------------------- | -------------------- |
| erledigt und belegt | 27 (K-01 bis K-27)   |
| offen, Berufsträger | 5 (K-B01 bis K-B05)  |
| offen, Rey          | 17 (K-R01 bis K-R17) |
| offen, Technik      | 17 (K-T01 bis K-T17) |

Nachtrag 18.12.2026: K-R16 und K-T04 sind entfallen und entfernt; die Zählung nach Reys
Entscheidungen steht unter [Entscheidungen 18. Dezember 2026](#entscheidungen-18-dezember-2026).

**Fertig und belegt** ist die Anbindung der Konsole auf `main` `81a943f9`: vendorter Vertrag mit
Guard, Client, Akteursschicht mit erneuter Anmeldung, Betrieb mit Geheimnissen als Dateien, die
Oberflächen für Kanzlei, Prüfer und Portal, die Abholung, die Belegübergabe und die
Operator-Funktion der Übernahme. Lauf 2166 ist in allen 13 Jobs grün, E2E mit laufendem fibu.

**Wichtigste offene Punkte:**

- **Berufsträger:** Freigabe der Regeln (K-B01, im Dienst D-29) und die Konflikte aus F6 (K-B04).
- **Rey:** die vier Empfehlungen der Koordination zu F6 (K-R01 bis K-R04); doppelte Ablage der
  Geheimnisse (K-R05); offene Pull-Requests schließen (K-R06); Wortlaut und Ablage des
  ELSTER-Hinweises (K-R07, K-R13).
- **Technik:** Portal-Postfach mit dem gemeldeten Widerspruch zwischen F6-Bericht und Code (K-T01);
  Herkunft der Beleg-IDs an `document` (K-T02); Belegfluss und Quittungsweg fehlen in
  `e2e-paranoid` (K-T03); Status 404 im Portal (K-T14); n8n-Image-Scan (K-T16).

**Gesamtstand:** Die Anbindung ist technisch auf `main` vollständig in der CI belegt. Kein Bereich
gilt als fertig, weil in jedem mindestens ein anwendbarer Punkt offen ist, zuerst die fachliche
Freigabe der Regeln und Reys Entscheidungen zu F6.

## Nachtrag: Prüfläufe (17. Dezember 2026)

Geprüfter Stand: Commit `322d8617` auf `81a943f9`. Container `node:24.24.0-bookworm` auf dem
LF-Export; für das Diff-Gate ein Verlauf aus zwei Commits (Basis `81a943f9`, Kopf `322d8617`).

| Prüfung                                                           | Ergebnis                                                                                                                                                      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash scripts/ci/setup.sh install`, `setup.sh prisma`             | Exit 0                                                                                                                                                        |
| `pnpm format:check`                                               | „All matched files use Prettier code style!“                                                                                                                  |
| `pnpm docs:check`                                                 | „Dokumentationslinks gültig.“                                                                                                                                 |
| `pnpm fachkatalog:check`                                          | „Fachkatalog gültig und aktuell: 94 Regeln.“                                                                                                                  |
| Diff-Gate mit PR- und Push-Basis `81a943f9`                       | „Fachkatalog-Diff-Gate erfüllt: keine Fachpfad-Änderungen.“                                                                                                   |
| `pnpm lint`                                                       | Exit 0; Discovery „263 Tests in 37 Specs“, Vendor-Guards, „keine realistischen Namen“; ESLint 0 Fehler, 2 Warnungen in Dateien, die dieser Lauf nicht berührt |
| gitleaks 8.29.0 mit `.gitleaks.toml`, `81a943f9..322d8617` (Klon) | 1 Commit, keine Funde                                                                                                                                         |

Nicht gelaufen: Unit-, DB- und E2E-Suiten und `pnpm test:ops`; dieser Lauf ändert nur Berichte
(belegt in Lauf 2166). Forgejo war ab etwa 22:30 Uhr nicht erreichbar (Zeitüberschreitung, dann
HTTP 502). Die Liste der offenen Pull-Requests (K-R06) und die Läufe dieses Pull-Requests stehen
deshalb hier nicht; die Sitzung meldet sie an die Koordination.

## Nachtrag: erste CI des Pull-Requests #31 (18. Dezember 2026)

[#31](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/31), Kopf `80540fa2`,
gelesen über die öffentliche API und die Job-Protokolle:

- **`ci.yml` Lauf 2173 (Nummer 1660):**
  - Vor 22:42 UTC fertig und grün, je mit „Job succeeded“: Format, Guards, Fachkatalog; UI in
    Chromium und Firefox; Backup→Restore; XRechnung; Deploy-Readiness; Lint; Typecheck.
  - Als rot gemeldet: Migrations, RLS, Drift; Upgrade-Pfad; E2E Paranoid; Unit-Tests; Ops-Skripte;
    fibu-Vertrag.
  - Die Protokolle dieser sechs Jobs enden alle zwischen 22:41:48 und 22:42:06 UTC mitten in grüner
    Arbeit, ohne roten Test und ohne Fehlerschritt. Upgrade-Pfad: „Tests 1049 passed“, danach das
    Speichern des Caches. E2E: bis Test 78 alle bestanden. Unit-Tests: Worker „618 passed“.
    Ops-Skripte: „46 ops-tcms tests passed“, dann der nächste Test. fibu-Vertrag: Entpacken des
    Caches.
- **`security.yml` Lauf 2174 (Nummer 1661):** Image-Scan und Dependency Audit enden um 22:42 UTC
  in der Vorbereitung (Trivy-Version, Auflösen der Pakete), ohne Ergebnis. Secret Scan grün.
- **Ursache:** Alle zu diesem Zeitpunkt laufenden Jobs brachen gleichzeitig ab, kurz nach der
  Migration von Forgejo. Kein Befund an diesem Pull-Request, der nur Berichte ändert. Einen Rerun
  kann diese Sitzung ohne Anmeldung nicht auslösen; die Läufe des Commits mit diesem Nachtrag
  ersetzen ihn.

## Nachtrag: CI nach dem Fast-Forward (18. Dezember 2026)

Gelesen über die öffentliche API und die Job-Protokolle.

- **[#31](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/31), Kopf `92fbe1de`:**
  - `ci.yml` Lauf 2176 (Nummer 1662): alle 13 Jobs grün, E2E Paranoid „263 passed (10.4m)“,
    fibu-Vertrag „bestanden“ gegen fibu `8e6d0755d152`.
  - `security.yml` Lauf 2177 (Nummer 1663): Dependency Audit und Secret Scan grün. Image-Scan rot
    nur durch `n8nio/n8n:3.4.5` (`blockierend=2`, K-T16).
- **`main` `92fbe1de` nach dem Fast-Forward:**
  - `ci.yml` Push-Lauf 2179 (Nummer 1664): 12 von 13 Jobs grün, darunter fibu-Vertrag „Tests 9
    passed“ und „Vertragstest gegen fibu@8e6d0755d152 bestanden“.
  - E2E Paranoid scheiterte dort vor dem ersten Test: „network with name fibu-e2e-netz already
    exists“, der Name `/fibu-e2e-db` war durch einen gestoppten Container belegt, danach
    „fibu-dienst: PostgreSQL nicht bereit“. Die mitgeloggten Protokolle des fibu-Dienstes stammen
    vom 17.12. 22:37 bis 22:42 UTC, also aus dem abgebrochenen Lauf 2173. Ursache: K-T18.
  - Kein Befund an diesem Commit, der nur Berichte ändert; der PR-Lauf 2176 auf demselben Commit
    belegt E2E mit 263 bestandenen Tests.
  - `security.yml` Push-Lauf 2180 (Nummer 1665): wie Lauf 2177, rot nur durch n8n (`blockierend=2`).
  - Kein `build-images`-Lauf: Der Workflow startet auf `main` nur bei Änderungen unter `apps/`,
    `packages/`, `infra/docker/` und einigen Skripten.
- **fibu** (Einzelheiten im fibu-Bericht): PR-Lauf 2172 und Push-Lauf 2178 auf `f652ddb` in allen
  sechs Jobs grün.

## Entscheidungen 18. Dezember 2026

Rey hat am 18. Dezember 2026 über die Vorlage E1 bis E24 der Koordination entschieden. Hier stehen
die Punkte der Konsole; die Punkte des Dienstes stehen im
[fibu-Bericht](https://git.hirschmann-koxha.de/TaxTronik/fibu/src/branch/main/docs/reviews/2026-12-16-fibu-dienst.md#entscheidungen-18-dezember-2026).
Keine Regel ist freigegeben; kein `approved`, `reviewer`, `reviewed_at` oder
`reviewed_content_hash`. Geprüfter Stand: `main` `92fbe1de`, Branch
`claude/fibu-f8-entscheidungen`.

**Übernahme aus dem alten fibu: kein Anwendungsfall mehr (Entscheidung 18.12.2026); Punkte des
echten Laufs entfallen.**

- **Entfallen und aus den Listen entfernt:** K-R16 und K-T04; im fibu-Bericht D-49, D-52, D-55,
  D-57, D-61, D-66, D-67 und D-68.
- **Bereinigt:** Nennungen eines einzelnen Nutzers in diesem Bericht, im
  [F7-Bericht der Konsole](2026-12-17-fibu-uebernahme-konsole.md), im
  [F5-Bericht](2026-12-16-fibu-anbindung.md), in [ADR 0016](../adr/0016-fibu-als-eigener-dienst.md),
  den Regeln FIBU-DIENST-001 und FIBU-NACHWEIS-001 und unter `[Unreleased]` im `CHANGELOG.md`.
  Die Steuerregion fällt dort auf die Einstellung `tax_region` der Instanz zurück. Die
  Git-Historie ist nicht umgeschrieben.
- **Konflikt mit dem Diff-Gate:** Die Ausnahme FK-EXC-20261217-141 in
  `docs/fachkatalog/AENDERUNGEN.md` nennt den Nutzer weiter. Das Gate verbietet, bestehende
  Ausnahmen zu ändern („Bestehende Fachkatalog-Ausnahme darf nicht gelöscht oder verändert
  werden“). Gemeldet, nicht still aufgelöst; der Eintrag bleibt unverändert.
- **Konflikt mit `AGENTS.md`** („Prüfberichte als Checklisten“, Punkt 4): Die Bereinigung ändert
  frühere Abschnitte auf Reys ausdrückliche Entscheidung. Gemeldet, nicht still aufgelöst; die
  geänderten Kästchen der Berichte tragen einen Nachtrag vom 18.12.2026.
- **Nicht geändert:** Code, Kommentare und Testdaten (K-T19).

**Die Übernahme entfällt ganz (zweite Mitteilung vom 18.12.2026).** Rey braucht keinen Teil der
Übernahme; fibu bleibt ein Neuanfang ohne Altbestände. F7 entfernt das Werkzeug in beiden
Repositories (kanzleikonsole#33, `824ce0f7`; fibu#23, `24e2e60`): die Operator-Funktion
`apps/worker/src/fibu/uebernahme`, in fibu `packages/migration`, den Vertragseintrag `uebernahme`
und FIBU-MIGRATION-001 samt Erwähnungen. Dadurch entfallen:

- ganz: K-T02 (Herkunft der Beleg-IDs als Feld an `document`);
- in Teilen: aus K-T01 die taxone-Fragen aus dem Übernahmepaket, aus K-T03 der Quittungsweg (Paket,
  Ablage, Quittung, `bestaetigen`). Portal-Postfach, Thread-IDs und Belegfluss bleiben offen;
- im fibu-Bericht D-41 und D-97 ganz sowie Teile von D-29, D-38, D-39, D-40 und D-43.

Die Abschnitte zur Übernahme in FIBU-NACHWEIS-001 und im `CHANGELOG.md` sind hier nur sprachlich
bereinigt; sie entfallen mit dem Pull-Request von F7. Ebenfalls in der zweiten Mitteilung
entschieden (fibu-Bericht): Die Konsole stempelt die Tagessiegel von fibu mit ihrer TSA aus den
Einstellungen (`packages/evidence`), ohne eigenen Dienst (D-63); der Lesedienst puffert Belegbytes
in fibu längstens 7 Tage (D-54).

Entscheidungen zu den Einträgen:

- [x] **K-R01:** keine Änderung, der bereinigte Text bleibt. Nachweis: Entscheidung Reys vom
      18.12.2026.
- [ ] **K-R02, K-R03 und K-R04 (E3):** beheben; Umsetzung in der Folgesitzung F6. K-R03 wird damit
      nicht zurückgestellt: Die Rückfragen laufen als Portal-Thread, dazu geht eine E-Mail an die
      Betreuung. Zuständigkeit jetzt Technik.
- [ ] **K-T01, K-T03 und K-T14 (E3):** beheben; Umsetzung in der Folgesitzung F6 mit Vertrag,
      Portal, ACP und E2E. Der Befund F8 zu K-T01 geht in diese Umsetzung ein. K-T02 entfällt mit
      der Übernahme (oben).
- [x] **K-R05 (E15):** Die doppelte Ablage der Geheimnisse bleibt. Nachweis: Entscheidung Reys vom
      18.12.2026.
- [ ] **K-R06 (E24):** Die Pull-Requests schließt Rey. Offen am 18.12.: kanzleikonsole #11, #12,
      #15 und #19 bis #32, fibu #1 bis #19, tcms #1 bis #8, signal #1. Darunter sind auch die
      Pull-Requests laufender Sitzungen.
- [ ] **K-R07, K-R13, K-R14 und K-R15 (E16):** gehen in der anstehenden Umstellung auf ERiC 45 auf.
      Zuständigkeit jetzt Technik.
- [x] **K-R08 (E17):** keine Zusage zu PDF/A-3b, solange veraPDF nicht in der CI läuft.
      `FEATURES.md` sagt das jetzt; [ADR 0008](../adr/0008-xrechnung-zugferd-en16931.md) trägt einen
      Nachtrag vom 18. Dezember 2026. Nachweis: Text auf diesem Branch. veraPDF in der CI bleibt
      Teil von K-T10.
- [ ] **K-R09 (E24):** folgt nach dem taxone-Repository, das Rey am 19.12. anlegt.
- [x] **K-R10 (E24):** bleibt; der mitkopierte Vertrag des Speicher-Ports bleibt in der
      taxone-Kopie. Nachweis: Entscheidung Reys vom 18.12.2026.
- [x] **K-R11 (E24):** dauerhafte Ausnahme. Der Guard prüft angewandte Migrationen nicht
      (`pruefbereich` in `scripts/demo-namen.config.json`). Ein Eintrag unter `erlaubt` muss treffen
      und wäre sonst selbst ein Befund. Die Begründung steht deshalb in `beschreibung` der
      Konfiguration. Nachweis: `pnpm lint` mit dem Guard im Container (Nachtrag unten).
- [ ] **K-R12 (E24):** `IDEAS.md` ist lokal und nicht versioniert; Rey ändert sie selbst, nicht im
      Repository.
- [ ] **K-R17 (E18):** Prüferkonten legt nur die Leitung an. Rey will das als Rolle, die Mitgliedern
      der Konsole zugewiesen wird. Umsetzung später; Zuständigkeit jetzt Technik.
      Nachtrag 18.12.2026: umgesetzt als Einzelrecht `FIBU_AUDITOR_MANAGE` (Leitung implizit),
      Auslegung offen zur Bestätigung, siehe [Prüfbericht E18](2026-12-18-pruefer-konten-recht.md).
- **E23:** ADR 0016 trägt einen Nachtrag vom 18. Dezember 2026 zur Anonymisierung über denselben
  Endpunkt, gleichlautend mit ADR 0001 von fibu (dort D-56).
- **D-64 (E3)** kommt auch in die ACP der Konsole (fibu-Bericht).
- Die Punkte des Berufsträgers bleiben offen (K-B01 bis K-B05). Die Voranmeldung übernimmt Rey
  selbst (fibu D-30, D-34, D-44, D-45).

Neu offen:

- [ ] **K-T18 E2E-Dienst räumt vor dem Start nicht auf** (Technik). `scripts/fibu/e2e-dienst.sh`
      nutzt das feste Präfix `fibu-e2e`; `ci.yml` setzt `FIBU_E2E_PRAEFIX` nicht.
      `fibu_aufraeumen` läuft nur im Schritt `stop`.
  - Bricht ein Job ab, ohne dass `stop` läuft, bleiben Netz, Container und Volume auf dem Docker
    des Runners. So war es beim Abbruch durch die Migration von Forgejo am 17.12. um 22:42 UTC.
    Danach scheitert jeder E2E-Lauf auf diesem Runner vor dem ersten Test (Push-Lauf 2179).
  - Zwei gleichzeitige E2E-Läufe auf demselben Docker kämen sich mit denselben Namen ebenso in die
    Quere.
  - Der Job `fibu-vertrag` ist nicht betroffen: Er nutzt das Präfix `fibu-vertrag-<run_id>`.
  - Ausstehend: Aufräumen vor dem Start oder ein Präfix je Lauf, danach ein E2E-Lauf auf diesem
    Runner. Bis dahin müssen die Reste auf dem Runner entfernt werden.
- [ ] **K-T19 Echte Namen in Testdaten, Nutzerbezug in Kommentaren** (Technik).
  - Zwölf Testdateien unter `apps/web` und `packages/mail` und der Test des Namens-Guards
    (`scripts/tests/check-demo-namen.test.mjs`) nennen echte Personen- oder Firmennamen. Der Guard
    erkennt sie nicht, weil er nur häufige Nachnamen kennt.
  - Kommentare in sieben Dateien nennen einen einzelnen Nutzer, meist statt der Instanz:
    `packages/tax/src/steuerregion.ts`
    und sein Test, `apps/web/src/server/fibu/stammdaten.ts`, die Worker-Jobs `fibu-stammdaten` und
    `fibu-stammdaten-abgleichen` mit Test und `apps/worker/src/fibu/uebernahme/ablegen.ts`. Die
    letzte entfällt mit der Operator-Funktion (F7).
  - Dieser Auftrag ändert keinen Code. Ausstehend: Platzhalter nach `AGENTS.md` („Demodaten nur mit
    Platzhalternamen“), danach Web- und Worker-Suiten.

**Stand nach den Entscheidungen:**

| Stand               | Einträge                                                                           |
| ------------------- | ---------------------------------------------------------------------------------- |
| erledigt und belegt | 32 (K-01 bis K-27, K-R01, K-R05, K-R08, K-R10, K-R11)                              |
| entfallen           | 3 (K-R16, K-T02, K-T04)                                                            |
| offen, Berufsträger | 5 (K-B01 bis K-B05)                                                                |
| offen, Rey          | 3 (K-R06, K-R09, K-R12)                                                            |
| offen, Technik      | 25 (K-R02 bis K-R04, K-R07, K-R13 bis K-R15, K-R17, K-T01, K-T03, K-T05 bis K-T19) |

**Gesamtstand:** Die Anbindung ist auf `main` `92fbe1de` in der CI belegt (Lauf 2176; im Push-Lauf
2179 nur E2E rot durch Reste auf dem Runner, K-T18). Kein Bereich gilt als fertig, solange ein
anwendbarer Punkt offen ist. Zuerst offen bleiben die Umsetzungen aus E3 in der Folgesitzung F6,
die Freigabe der Regeln (K-B01) und das Aufräumen der E2E-Reste (K-T18).

## Nachtrag zu den Entscheidungen: Prüfläufe (18. Dezember 2026)

Geprüfter Stand: `1a5010dc` auf `92fbe1de`. Container `node:24.24.0-bookworm` auf dem LF-Export;
für das Diff-Gate ein Verlauf aus zwei Commits (Basis `92fbe1de`).

| Prüfung                                                           | Ergebnis                                                                                                                                                                                                 |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash scripts/ci/setup.sh install`                                | „Done“                                                                                                                                                                                                   |
| `pnpm format:check`                                               | „All matched files use Prettier code style!“                                                                                                                                                             |
| `pnpm docs:check`                                                 | „Dokumentationslinks gültig.“                                                                                                                                                                            |
| `pnpm fachkatalog:check`                                          | „Fachkatalog gültig und aktuell: 94 Regeln.“                                                                                                                                                             |
| Diff-Gate mit PR- und Push-Basis `92fbe1de`                       | „Fachkatalog-Diff-Gate erfüllt: keine Fachpfad-Änderungen.“                                                                                                                                              |
| `pnpm lint`                                                       | Exit 0; Discovery „263 Tests in 37 Specs“, Vendor-Guards unverändert, Namens-Guard mit der geänderten Konfiguration „keine realistischen Namen“; ESLint 0 Fehler, 2 Warnungen in nicht berührten Dateien |
| gitleaks 8.29.0 mit `.gitleaks.toml`, `92fbe1de..1a5010dc` (Klon) | 1 Commit, keine Funde                                                                                                                                                                                    |

Nicht gelaufen: Unit-, DB- und E2E-Suiten und `pnpm test:ops`; geändert sind nur Texte und die
Beschreibung der Guard-Konfiguration. Die CI des Pull-Requests führt sie aus.

Erste CI von [#34](https://git.hirschmann-koxha.de/TaxTronik/kanzleikonsole/pulls/34) auf
`93240a54`:

- `ci.yml` Lauf 2190 (Nummer 1672): 11 von 13 Jobs grün. „Migrations, RLS, Drift“ und E2E Paranoid
  scheiterten vor dem ersten Test: Der Dienst-Container Postgres bzw. Redis wurde nicht gesund
  („container health check … is not healthy“, Protokolle mit 11 und 22 Zeilen). Zur selben Zeit
  liefen Läufe anderer Sitzungen auf denselben Runnern (K-T15). Kein Befund an diesem Branch, der
  nur Texte ändert.
- `security.yml` Lauf 2191 (Nummer 1673): rot nur durch `n8nio/n8n:3.4.5` (`blockierend=2`).
- Der Commit mit der zweiten Mitteilung startet die CI neu; einen Rerun kann diese Sitzung ohne
  Anmeldung nicht auslösen.

Zweite CI von #34 auf `7796a61d`:

- `ci.yml` Lauf 2198 (Nummer 1677): 12 von 13 Jobs grün, darunter „Migrations, RLS, Drift“. E2E
  Paranoid scheiterte erneut vor dem ersten Test, weil der Redis-Dienst nicht gesund wurde
  (Protokoll mit 23 Zeilen).
- `security.yml` Lauf 2199 (Nummer 1678): blockierend nur `n8nio/n8n:3.4.5` (`blockierend=2`),
  alle übrigen Images 0.
- Der Commit mit diesem Absatz startet die CI neu.

- Dritte CI von #34 auf `923506ba`: `ci.yml` Lauf 2201 (Nummer 1679) in allen 13 Jobs grün, E2E
  Paranoid „263 passed (13.3m)“, fibu-Vertrag „bestanden“; `security.yml` Lauf 2202 (Nummer 1680)
  rot nur durch `n8nio/n8n:3.4.5` (`blockierend=2`).

## Nachtrag: neu aufgesetzt auf `main` `0a90a1f7` (18. Dezember 2026)

Auftrag der Koordination: #34 auf den neuen `main` setzen und den Node-Commit aus
kanzleikonsole#32 mitnehmen, damit ein CI-Lauf beides abdeckt.

- **Basis:** `main` `0a90a1f7` mit dem Entfernen der Übernahme (kanzleikonsole#33, `824ce0f7`) und
  E3 (kanzleikonsole#36, [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md)).
- **Commits:** `f1a8a981` Node 24.24.0 im Basisimage von Web und Worker (cherry-pick von `8e87cadf`
  aus kanzleikonsole#32, Autor unverändert; Konflikt nur im `CHANGELOG.md` unter `[Unreleased]`,
  beide Einträge erhalten), danach die Änderungen dieses Pull-Requests in einem Commit (fasst
  `1a5010dc`, `93240a54`, `7796a61d` und `923506ba` zusammen) und dieser Nachtrag.
- **Konflikte:** Den Abschnitt zur Übernahme in FIBU-NACHWEIS-001 hat F7 ersetzt; dessen Stand gilt.
  Im F7-Bericht der Konsole gilt der Verweis von F7. Bei K-T03 bleibt der Verweis von F6 auf E3.4.
  Die Indizes des Fachkatalogs sind neu erzeugt. `AENDERUNGEN.md` ändert dieser Pull-Request nicht;
  FK-EXC-20261217-141 bleibt unverändert (oben).
- **Nutzerbezug:** FIBU-DIENST-001 spricht von der Einstellung `tax_region` der Instanz, auch in
  `fachkatalog-voll.json`. Die Berichte zu E3 und zum Node-Pin, die Nachträge von F6 und F7 und die
  Dokumentation nennen keinen einzelnen Nutzer mehr; übrig ist nur FK-EXC-20261217-141.
- **Stand der Einträge nach E3** (Nachweise im [Prüfbericht E3](2026-12-18-fibu-e3-befunde.md)):
  - [x] **K-R02** (E3.3), **K-R03** (E3.1, Postfach mit E-Mail an die Betreuung), **K-R04** (E3.2),
        **K-T01** (E3.1) und **K-T14** (E3.2): umgesetzt.
  - [x] **K-T02** (E3.5): Eingangsweg am Dokument (`document.origin`) umgesetzt; der Teil zur
        Übernahme (Herkunft der ID) entfällt.
  - [ ] **K-T03** (E3.4): Belegfluss im E2E gebaut, der erste grüne Lauf von `e2e-paranoid` mit
        Konsole-Worker steht aus; der Quittungsweg entfällt.
  - [ ] **K-T11:** Das Lebenszeichen des Konsole-Workers zeigt der Admin-Bereich (E3.6); die übrigen
        Punkte bleiben offen.
  - [ ] **K-T18** unverändert offen: `e2e-dienst.sh` nutzt weiter das feste Präfix ohne Aufräumen
        vor dem Start.
        Nachtrag 27.12.2026: Aufräumen vor dem Start umgesetzt, E2E-Lauf auf dem Runner steht aus, siehe
        [Portkonflikt bei gleichzeitigen CI-Läufen](2026-12-27-ci-portkonflikt.md#befunde).
  - [ ] **K-T19:** `apps/worker/src/fibu/uebernahme/ablegen.ts` ist mit der Operator-Funktion
        entfernt; sechs Dateien mit Kommentaren und die Testdaten bleiben.

| Stand               | Einträge                                                                      |
| ------------------- | ----------------------------------------------------------------------------- |
| erledigt und belegt | 38 (K-01 bis K-27, K-R01 bis K-R05, K-R08, K-R10, K-R11, K-T01, K-T02, K-T14) |
| entfallen           | 2 (K-R16, K-T04)                                                              |
| offen, Berufsträger | 5 (K-B01 bis K-B05)                                                           |
| offen, Rey          | 3 (K-R06, K-R09, K-R12)                                                       |
| offen, Technik      | 20 (K-R07, K-R13 bis K-R15, K-R17, K-T03, K-T05 bis K-T13, K-T15 bis K-T19)   |

**Gesamtstand:** Kein Bereich gilt als fertig, solange ein anwendbarer Punkt offen ist. Zuerst
offen bleiben die Freigabe der Regeln (K-B01), der Belegfluss im E2E (K-T03) und das Aufräumen der
E2E-Reste (K-T18).

**Prüfläufe auf `68a236b8`** (Container `node:24.24.0-bookworm`, LF-Export, Diff-Gate mit Verlauf
aus zwei Commits, Basis `0a90a1f7`): `bash scripts/ci/setup.sh install` „Done“; `pnpm format:check`
„All matched files use Prettier code style!“; `pnpm docs:check` „Dokumentationslinks gültig.“;
`pnpm fachkatalog:check` mit 94 Regeln; Diff-Gate mit PR- und Push-Basis `0a90a1f7` „keine
Fachpfad-Änderungen“; `pnpm lint` Exit 0 mit Discovery „264 Tests in 38 Specs“, unveränderten
Vendor-Kopien, Namens-Guard ohne Befund und ESLint ohne Fehler (2 Warnungen in nicht berührten
Dateien). gitleaks 8.29.0 über `0a90a1f7..68a236b8`: keine Funde. Nicht lokal gelaufen: Unit-,
DB- und E2E-Suiten und `pnpm test:ops`; die CI des Pull-Requests führt sie aus.

**Erste CI auf dem neuen Stand** (`4c218767`): `build-images` Lauf 2243 grün (Web und Worker mit
Node 24.24.0). `ci.yml` Lauf 2244 (Nummer 1711): 12 von 13 Jobs grün, darunter fibu-Vertrag
„bestanden“ gegen fibu `1e844d7ade9b`. E2E Paranoid: 259 bestanden, 1 rot, 4 nicht gelaufen. Rot war
`06-actions.spec.ts:548` („Add a phone note on client detail“): Die Notiz war nach dem Anlegen
nicht innerhalb von 10 s sichtbar. Dieser Branch ändert dort nichts; die E2E baut die Web-App im
Job und nutzt die Images nicht. Auf `main` `0a90a1f7` (Lauf 2239) und in Lauf 2201 war der Test
grün; bewertet als Ausreißer unter Last. `security.yml` Lauf 2245: rot nur durch
`n8nio/n8n:3.4.5` (`blockierend=2`). Der Commit mit diesem Absatz startet die CI neu.
