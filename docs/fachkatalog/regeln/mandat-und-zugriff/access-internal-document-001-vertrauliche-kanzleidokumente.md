---
id: ACCESS-INTERNAL-DOCUMENT-001
title: Kanzleiinterne Dokumente allen Mitarbeitenden zeigen, vertrauliche nur Admin und Partner
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Datenschutz und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Dokumente ohne Mandant lesen und quittieren alle Mitarbeitenden der Kanzlei.
    Tragen sie das Kennzeichen „vertraulich“, sehen, quittieren und ändern sie nur
    Admin und Partner. Die Datenbank setzt das durch; kennzeichnen können ebenfalls
    nur Admin und Partner.
sources:
  - kind: product_documentation
    citation: Anwenderdokumentation Dokumente und Archiv, Vertrauliche Dokumente der Kanzlei
    path: docs/anwenderdoku/dokumente.md
    checked_at: '2026-12-28'
    primary: true
  - kind: product_documentation
    citation: Bericht Umbau Etappe 2, Entscheidungen der Kanzlei
    path: docs/reviews/2026-12-28-umbau-etappe-2.md
    checked_at: '2026-12-28'
    primary: false
code_refs:
  - packages/db/prisma/migrations/20261228110000_vertrauliche_kanzleidokumente/migration.sql
  - packages/db/prisma/schema.prisma
  - apps/web/src/app/api/staff/documents/commit/route.ts
  - apps/web/src/app/staff/(protected)/documents/actions.ts
  - apps/web/src/app/staff/(protected)/documents/acknowledge-actions.ts
  - apps/web/src/app/staff/(protected)/documents/page.tsx
  - apps/web/src/app/staff/(protected)/documents/[id]/page.tsx
  - apps/web/src/server/documents/managed-docs.ts
  - apps/web/src/components/document-explorer/browser-entry-list.tsx
  - apps/web/src/components/document-upload-button.tsx
test_refs:
  - packages/db/src/__tests__/document-internal-confidential.test.ts
  - packages/db/src/__tests__/document-title-search-candidates.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/vertraulich-db.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/acknowledge-access.test.ts
  - apps/web/src/server/actions/__tests__/doppelter-aufruf-db.test.ts
  - apps/web/src/components/document-explorer/__tests__/confidential-marking.test.tsx
  - apps/web/src/server/documents/__tests__/managed-docs.test.ts
  - apps/e2e/tests/31-vertrauliche-dokumente.spec.ts
feature_refs:
  - FEATURES.md
  - docs/anwenderdoku/dokumente.md
  - docs/development/module/zugriffsschutz.md
related_rules:
  - ACCESS-CLIENT-MODE-001
  - ACCESS-SEARCH-SCOPE-001
  - ACCESS-TENANT-RLS-001
  - KNOWLEDGE-CONTEXT-001
  - RISK-CONFIDENTIAL-ANALYSIS-001
tags:
  - vertraulichkeit
  - dokumente
  - kanzlei-intern
  - kenntnisnahme
  - zugriffsschutz
---

# ACCESS-INTERNAL-DOCUMENT-001 — Kanzleiinterne Dokumente allen Mitarbeitenden zeigen, vertrauliche nur Admin und Partner

## Kurzfassung

Unter „Kanzlei-intern“ liegen Dokumente ohne Mandant. Alle Mitarbeitenden dürfen
sie lesen und zur Kenntnis nehmen. Ist ein Dokument als vertraulich
gekennzeichnet, gilt das nur noch für Admin und Partner; für alle anderen gibt es
das Dokument nicht.

## Wann gilt die Regel?

Sie gilt für Dokumente, die keinem Mandanten zugeordnet sind. Bei einem
Mandantendokument entscheidet der Zugriff auf den Mandanten
(`ACCESS-CLIENT-MODE-001`), im Aktenregal einer vertraulichen Subsumtion
zusätzlich `RISK-CONFIDENTIAL-ANALYSIS-001`. Lohnunterlagen verlangen daneben ihr
eigenes Recht.

## Benötigte Angaben

- Mandant des Dokuments (hier: keiner)
- Kennzeichen „vertraulich“
- Rolle der Person und ob ihr Konto aktiv ist

## Entscheidungslogik

| Wenn                                                              | Dann                                                            | Begründung                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| Dokument ohne Mandant, nicht vertraulich                          | alle Mitarbeitenden der Kanzlei lesen und quittieren es         | es richtet sich an die ganze Kanzlei                             |
| Dokument ohne Mandant, vertraulich, Person ist Admin oder Partner | lesen, quittieren, ändern                                       | Leitung der Kanzlei                                              |
| Dokument ohne Mandant, vertraulich, alle übrigen Personen         | „nicht gefunden“, auch in Suche, Ordner, Hinweisen und Download | schon der Titel kann vertraulich sein                            |
| Kennzeichen setzen oder aufheben, auch beim Hochladen             | nur Admin und Partner, mit Eintrag im Prüfprotokoll             | wer kennzeichnet, entscheidet über den Kreis der Lesenden        |
| Dokument mit Mandant, Vorgang, Wiedervorlage oder Subsumtion      | Kennzeichen ablehnen                                            | Beteiligte des Vorgangs fänden sonst einen Verweis ohne Dokument |
| Datei aus einem Wissensartikel, auch aus einem Entwurf            | Kennzeichen ablehnen, bis der Artikel gelöscht ist              | den Artikel lesen alle                                           |

## Ausnahmen und Grenzfälle

Einzelrechte ersetzen die Rolle nicht: Auch wer sämtliche Einzelrechte hat, sieht
vertrauliche Kanzleidokumente nicht.

Vorhandene Dokumente bleiben ohne Kennzeichen. Die Software schließt nicht aus dem
Datei-Typ auf Vertraulichkeit; ein Dokument vom Typ „Personal“ ohne Mandant sehen
weiterhin alle, bis Admin oder Partner es kennzeichnet.

Ordner tragen kein Kennzeichen. Name und Anzahl der sichtbaren Dokumente eines
Ordners sehen alle. Löscht jemand einen Ordner mit einem ihm verborgenen Dokument,
rückt es wie der übrige Inhalt eine Ebene nach oben und bleibt verborgen.

Wer ein Dokument vor dem Kennzeichnen heruntergeladen hat, behält seine Kopie. Eine
frühere Kenntnisnahme bleibt gespeichert. Quittiert jemand ein schon quittiertes
Dokument, bleiben Zeit und Person der ersten Kenntnisnahme.

## Beispiele

### Normalfall

Eine Partnerin lädt „Protokoll Partnersitzung“ unter „Kanzlei-intern“ hoch und
wählt „Vertraulich“. Max Beispiel findet es weder in der Liste noch in der Suche;
ein Link darauf führt zu „nicht gefunden“. Die neue Arbeitsanweisung ohne
Kennzeichen liest und quittiert er wie bisher.

### Grenzfall

Ein Protokoll lag zuerst ohne Kennzeichen in der Ablage, und zwei Mitarbeitende
haben es gelesen. Mit dem Kennzeichnen verschwindet es für sie. Was sie daraus
wissen oder gespeichert haben, kann die Software nicht zurückholen.

## Umsetzung in TaxTronik

Eine einschränkende Datenbankregel auf Dokumenten prüft Rolle und aktives Konto und
gilt damit für Liste, Suche, Vorschau, Download, Kenntnisnahme und jede Änderung.
Die Dateiversionen folgen dem Dokument. Titelsuche und Hinweise laufen ohne
Zeilenregeln und wiederholen die Bedingung. Eine CHECK-Bedingung schließt das
Kennzeichen bei Mandantendokumenten und Anhängen eines Vorgangs aus.
Hintergrunddienste sehen die Dokumente, damit Virenprüfung und Aufbewahrung
weiterlaufen.

Admin und Partner kennzeichnen beim Hochladen oder über das Schloss in der
Dokumentzeile. In die Liste gezogene Dateien sind zunächst nicht vertraulich. Das
Aufheben fragt nach, weil danach alle das Dokument sehen.

## Bekannte Abweichungen und Grenzen

Grundlage ist eine Entscheidung der Kanzlei vom 28. Dezember 2026. Bis dahin gab es
kein Kennzeichen; Dokumente ohne Mandant lasen und quittierten alle. Welche
vorhandenen Dokumente vertraulich sind, muss die Leitung einmal durchsehen.

Löschen macht ein Dokument nicht vertraulich: Aus dem Papierkorb können alle ein
Dokument ohne Kennzeichen wiederherstellen. Es ist deshalb vor dem Löschen zu
kennzeichnen. Eine Datei aus einem nie gespeicherten Entwurf eines Wissensartikels
lässt sich gar nicht kennzeichnen, weil es keinen Artikel gibt, den man löschen könnte.

Das Prüfprotokoll nennt den Titel eines vertraulichen Dokuments. Es ist Admin und
Partnern vorbehalten.

## Fachliche Prüffragen

- Welche Unterlagen der Kanzlei müssen gekennzeichnet werden, etwa Personalakten?
- Genügt der Kreis „Admin und Partner“, oder braucht es benannte Personen, etwa für
  die Personalverwaltung?
- Soll der Datei-Typ „Personal“ ohne Mandant von selbst vertraulich sein?

## Technische Nachweise

Die Suite in `packages/db` prüft mit der App-Rolle das Lesen für Admin, Partner,
Mitarbeitende mit und ohne Einzelrechte, inaktive Konten, eine andere Kanzlei,
Portalkontakte und fehlenden Kontext. Quittieren, Kennzeichnen und Anlegen prüft sie
für die Personen der Kanzleien, Hinweise für Admin, Partner und eine Person ohne
Leitungsrolle. Die Suite der Webanwendung ruft Kenntnisnahme, Kennzeichnen, Upload,
Liste, beide Suchen, Detailseite, Vorschau, Download, neue Fassung, Löschen,
Wiederherstellen und Verschieben auf. Der Browsertest geht Ablage, Aufheben und erneutes
Kennzeichnen mit zwei angemeldeten Personen durch. `doppelter-aufruf-db.test.ts` quittiert
zweimal nacheinander und gleichzeitig. Sie belegen keine fachliche Freigabe.
