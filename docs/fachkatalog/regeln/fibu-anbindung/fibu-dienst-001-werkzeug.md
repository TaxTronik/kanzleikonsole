---
id: FIBU-DIENST-001
title: fibu als Dienst – fachliche Entscheidungen der Buchführung trifft der Dienst, die kanzleikonsole zeigt an und schaltet
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Finanzbuchführung und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (ADR 0016) – Die Finanzbuchführung läuft im eigenen Dienst fibu
    mit eigener Datenbank, Prüfkette und eigenem Fachkatalog. Die
    kanzleikonsole ruft ihn nur, wenn der Tenant das Modul fibu eingeschaltet
    hat und der Betrieb ihn bereitstellt (FIBU_DEPLOYMENT managed oder
    external); sonst gibt es weder Aufruf noch Seite. Sie übernimmt Antworten
    und Fehlergründe des Dienstes aus dem vendorten Vertrag mit festen Texten
    und rechnet keine fachlichen Ergebnisse nach. Konfiguration, Dienst-Token
    und Signaturschlüssel werden beim Start geprüft; Meldungen nennen weder
    Inhalt noch Pfad. Der Gesundheitscheck meldet den Zustand des Dienstes.
    Seiten und Navigation folgen mit F6.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidungen 1, 2 und 6
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Betrieb des fibu-Dienstes (Einrichtung, Betriebsarten, Sicherung)
    path: docs/operations/fibu-betrieb.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - apps/web/src/server/fibu/dienst.ts
  - apps/web/src/server/fibu/zustand.ts
  - apps/web/src/server/fibu/aktion.ts
  - apps/web/src/server/fibu/seite.ts
  - apps/web/src/server/fibu/route.ts
  - packages/config/src/env-schema.ts
  - packages/db/src/tenant-modules.ts
  - apps/web/src/lib/module-registry.ts
  - apps/web/src/server/settings/modules.ts
  - 'apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts'
  - apps/web/src/server/health/checks.ts
  - .forgejo/workflows/ci.yml
  - scripts/fibu/vertragstest.sh
test_refs:
  - packages/config/src/__tests__/env-fibu.test.ts
  - apps/web/src/server/fibu/__tests__/dienst.test.ts
  - apps/web/src/server/fibu/__tests__/zustand.test.ts
  - apps/web/src/server/fibu/__tests__/aktion.test.ts
  - apps/web/src/server/fibu/__tests__/seite.test.ts
  - apps/web/src/server/fibu/__tests__/route.test.ts
  - apps/web/src/server/health/__tests__/checks.test.ts
  - apps/web/src/lib/__tests__/module-registry.test.ts
  - packages/fibu-client/src/__tests__/vertrag-dienst.test.ts
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-DIENST-001
  - FIBU-AKTEUR-001
tags:
  - fibu
  - dienst
  - modulschalter
  - werkzeug
---

# FIBU-DIENST-001 — fibu als Dienst – fachliche Entscheidungen der Buchführung trifft der Dienst, die kanzleikonsole zeigt an und schaltet

## Kurzfassung

Die Finanzbuchführung entscheidet der Dienst fibu: Buchungen, Festschreibung, Steuer- und
Anlagenrechnung, Exporte und Prüfkette. Die kanzleikonsole ruft ihn nur bei eingeschaltetem Modul
und bereitgestelltem Dienst, zeigt Ergebnisse und Fehlergründe mit festen Texten an und rechnet
nichts fachlich nach. Ist der Dienst nicht erreichbar, bleibt die Funktion gesperrt.

## Wann gilt die Regel?

Für alle Funktionen der Finanzbuchführung in der kanzleikonsole (Profi-, Prüfer- und
Mandantenoberfläche). Nicht für die Ablage von Dateien (`FIBU-NACHWEIS-001`) und das
Übermittlungsprotokoll (`FIBU-ELSTER-USTVA-001`), die in der kanzleikonsole entstehen.

## Benötigte Angaben

- Modulschalter `fibu` des Tenants
- `FIBU_DEPLOYMENT` (`managed`, `external` oder `disabled`) mit Adresse, Dienst-Token,
  Schlüsselkennung und Signaturschlüssel

## Entscheidungslogik

| Wenn                                                        | Dann                                    | Begründung                               |
| ----------------------------------------------------------- | --------------------------------------- | ---------------------------------------- |
| Modul aus oder `FIBU_DEPLOYMENT=disabled`                   | Kein Aufruf, keine Seite                | Modul nur bei Bedarf und Bereitstellung  |
| Konfiguration unvollständig oder ungültig                   | Start bricht ab (managed, external)     | Kein stiller Halbzustand                 |
| `external` in Produktion ohne https                         | Start bricht ab                         | Transport nur verschlüsselt              |
| Dienst antwortet mit Grund aus dem Vertrag                  | Fester Text je Grund                    | Keine fachliche Bewertung in der Konsole |
| Dienst nicht erreichbar oder Antwort passt nicht zum Schema | Funktion gesperrt, Meldung ohne Inhalte | Im Zweifel geschlossen                   |

## Ausnahmen und Grenzfälle

Ein Wert und eine Datei für dasselbe Geheimnis gleichzeitig sind unzulässig. Token und Schlüssel
von fibu dürfen nicht denen des Tax-CMS gleichen. Bei `TAXONE_ABGELEHNT` wird die Meldung des
Dienstes vorerst nicht durchgereicht (Entscheidung mit F6).

## Beispiele

### Normalfall

Der Tenant schaltet das Modul `fibu` ein, der Betrieb hat `FIBU_DEPLOYMENT=managed` eingerichtet.
Die Seite der Mandantenakte ruft den Dienst und zeigt seine Antwort.

### Grenzfall

Der Betrieb setzt `FIBU_DEPLOYMENT=external` ohne Dienst-Token. Web und Worker starten nicht und
melden das fehlende Feld ohne Inhalt.

## Umsetzung in TaxTronik

`getFibuConfig()` in `@taxtronik/config` liest und prüft die Konfiguration, `istFibuAktiv` und
`fibuAktivTx` in `server/fibu/dienst.ts` verbinden sie mit dem Modulschalter. `zustand.ts` bildet
die Gründe des Vertrags auf feste Texte ab. Der Gesundheitscheck `checkFibu` ist vorbereitet, aber
wie beim Tax-CMS noch nicht in `/api/health` eingebunden.

## Bekannte Abweichungen und Grenzen

- Seiten und Navigation fehlen bis F6 (Ausnahmeliste `OHNE_NAVIGATION` im Test der Modulregistry).
- Die Token-Regeln folgen dem Tax-CMS; der Abgleich mit der Konfiguration des Dienstes (F3b) steht
  aus.

## Fachliche Prüffragen

- Keine eigene fachliche Aussage; die fachlichen Regeln der Buchführung prüft der Katalog von fibu.

## Technische Nachweise

`env-fibu.test.ts` prüft Betriebsarten, Pflichtfelder, https in Produktion, Wert oder Datei und
Meldungen ohne Inhalt. `dienst.test.ts` prüft Ende zu Ende, dass die Bestätigung im Header mit dem
konfigurierten Schlüssel signiert ist und vom Vertrag angenommen wird. `zustand.test.ts`,
`aktion.test.ts`, `seite.test.ts` und `route.test.ts` prüfen Gate und feste Texte,
`checks.test.ts` den Gesundheitscheck und `module-registry.test.ts` den Modulschalter.
