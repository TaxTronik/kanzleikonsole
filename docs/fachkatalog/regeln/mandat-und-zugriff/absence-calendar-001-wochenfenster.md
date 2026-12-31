---
id: ABSENCE-CALENDAR-001
title: Die aktuelle Woche und offene Abwesenheiten im Wandkalender nach Berliner Kalendertag anzeigen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    Der Wandkalender beginnt mit dem Montag der laufenden Berliner Woche.
    Dasselbe Tagesdatum begrenzt die Markierung einer offenen Abwesenheit und
    ist das Enddatum beim Beenden. Urlaubsanträge zählen Montag bis Freitag je
    Kalendertag. Kalender und Vertretungssicht zeigen nur aktive Konten.
sources:
  - kind: product_documentation
    citation: Funktionskatalog zu Abwesenheiten und Wandkalender
    path: FEATURES.md
    checked_at: '2026-11-21'
    primary: true
code_refs:
  - apps/web/src/app/staff/(protected)/absences/calendar/page.tsx
  - apps/web/src/app/staff/(protected)/calendar/page.tsx
  - apps/web/src/server/absences/coverage.ts
  - apps/web/src/app/staff/(protected)/absences/actions.ts
  - apps/web/src/server/absences/bearbeiten.ts
  - apps/web/src/app/staff/(protected)/absences/page.tsx
  - apps/web/src/server/absences/team.ts
  - packages/db/prisma/migrations/20261228160400_abwesenheiten_team_funktion/migration.sql
  - packages/db/prisma/migrations/20261229200200_personentabellen_policies/migration.sql
test_refs:
  - packages/db/src/__tests__/personal-und-kanzlei-rls.test.ts
  - apps/web/src/app/staff/(protected)/absences/calendar/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/absences/__tests__/abwesenheiten-db.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/form-field-errors.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/listen-umfang-db.test.tsx
  - apps/web/src/server/absences/__tests__/coverage.test.ts
  - apps/web/src/server/actions/__tests__/doppelter-aufruf-db.test.ts
  - apps/web/src/app/staff/(protected)/calendar/__tests__/page-render.test.tsx
feature_refs:
  - FEATURES.md
related_rules: []
tags: [kalender, abwesenheit, wochenbeginn]
---

# ABSENCE-CALENDAR-001 — Die aktuelle Woche und offene Abwesenheiten im Wandkalender nach Berliner Kalendertag anzeigen

## Kurzfassung

Der Wandkalender zur Teamabsprache beginnt am Montag der aktuellen Woche in
Europe/Berlin. Ein laufender Eintrag ohne Enddatum markiert die Tage vom
gemeldeten Beginn bis einschließlich des aktuellen Berliner Tages.

## Wann gilt die Regel?

Beim Laden des Abwesenheitskalenders und der Vertretungssicht in der Kanzlei,
beim Melden und Beenden einer Abwesenheit und beim Zählen der Werktage eines
Urlaubsantrags.

## Benötigte Angaben

- Aktueller Zeitpunkt, Länge des gewählten Wochenfensters
- Beginn und gegebenenfalls Ende der Abwesenheit als gespeicherte Kalendertage

## Entscheidungslogik

| Wenn                                         | Dann                                                                | Begründung                                        |
| -------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| In Berlin beginnt der Montag                 | Das angezeigte Wochenfenster beginnt an diesem Montag               | Abfrage und Spalten folgen derselben Kanzleiwoche |
| Eine begonnene Abwesenheit hat kein Enddatum | Die sichtbaren Tage bis einschließlich heute als abwesend markieren | Für spätere Tage liegt kein bestätigtes Ende vor  |
| Eine offene Abwesenheit wird beendet         | Den aktuellen Berliner Kalendertag als Ende speichern               | Kurz nach Mitternacht gilt sonst der Vortag       |
| Ein Urlaubsantrag wird gestellt              | Montag bis Freitag je Kalendertag zählen, Feiertage eingeschlossen  | Die Zeitumstellung verändert keine Kalendertage   |
| Ein gemeldetes Ende liegt vor dem Beginn     | Urlaub und Abwesenheit am Enddatum ablehnen                         | Ein Zeitraum umfasst mindestens einen Tag         |
| Ein Konto ist deaktiviert                    | Es nicht mehr als abwesend oder zu vertreten zeigen                 | Eine offene Meldung endet dann nie von selbst     |

## Ausnahmen und Grenzfälle

Ein gespeichertes Enddatum begrenzt die Markierung anstelle von heute.
Das Ende liegt nie vor dem Beginn; derselbe Tag ist erlaubt. Eine für morgen
gemeldete Abwesenheit endet beim sofortigen Beenden an ihrem ersten Tag. Beendet
sie jemand zweimal, gilt der erste Aufruf. Entscheiden zwei Personen gleichzeitig
verschieden über einen Urlaubsantrag, gilt die erste Entscheidung, und die zweite
Person erhält eine Meldung. Zieht jemand den Antrag währenddessen zurück, ist er
zurückgezogen.
Die Darstellung hält die Art der Abwesenheit gegenüber dem Team vertraulich: Sie
unterscheidet nur genehmigten Urlaub von gemeldeter Abwesenheit. Art, Notiz, offene
Anträge und Ablehnungsgründe erreichen nur die Person selbst und
Entscheidungsberechtigte.

## Beispiele

Am 5. Juli 2026 um 23:59 Uhr in Berlin beginnt das Fenster am Montag,
dem 29. Juni. Ab Montag, dem 6. Juli um 00:00 Uhr, beginnt es am 6. Juli.
Eine seit dem 3. Juli offene Abwesenheit ist dann für den 6. Juli markiert.
Die Zelle für den 7. Juli bleibt leer.

Ein Urlaub vom 19. bis 30. Oktober 2026 hat zehn Werktage, obwohl dazwischen
die Sommerzeit endet. Wer seine Abwesenheit am 21. Dezember 2026 um 00:30 Uhr
beendet, war bis zum 21. Dezember abwesend.

## Umsetzung in TaxTronik

Die Staff-Seite ermittelt den Berliner Kalendertag einmal beim Laden. Daraus
leitet sie Montag, Abfragezeitraum und Markierungsende offener Meldungen ab.
Die Vertretungssicht und der Kanzleikalender verwenden bereits den Berliner Tag.
Die Vertretungssicht zeigt je abwesender Person jede offene Anforderung, auf die Zugriff
besteht; ab der neunten stehen sie aufklappbar darunter.

Wandkalender, Kanzleikalender und Vertretungssicht lesen die Zeiträume des Teams seit
dem 28. Dezember 2026 über `app.team_absences` (`server/absences/team.ts`): Person,
Beginn, Ende und ob es Urlaub ist, nichts weiter. Prüferkonten und gesperrte Personen
erhalten nichts. Die Zeilen selbst liest die Anwendung nur noch für die eigene Person
und mit `ABSENCE_DECIDE`. Wer einen fremden Urlaubsantrag zurückziehen will, erhält
deshalb „Urlaubsantrag nicht gefunden.“ (ungeprüfter Entwurf). Seit dem 29. Dezember 2026
erzwingt das die Datenbank: Eine Meldung legt nur die Person selbst an, ändert und löscht nur
sie. Einen Urlaubsantrag stellt sie als offen und kann ihn nur zurückziehen; genehmigen oder
ablehnen muss ihn eine andere Person mit `ABSENCE_DECIDE` (ungeprüfter Entwurf).

Gezählt wird auf den gespeicherten UTC-Kalendertagen, nicht in Ortszeit. Was
deaktivierten Personen noch zugewiesen ist, zeigt die Benutzerverwaltung
(`server/staff/open-work.ts`). Beendete Meldungen der letzten 30 Tage bleiben für
Entscheidungsberechtigte sichtbar.

## Bekannte Abweichungen und Grenzen

Die Darstellung gibt den bei der Abfrage gespeicherten Stand wieder.
Ein bereits geöffnetes Wochenfenster wechselt beim erneuten Laden.

## Fachliche Prüffragen

- Entspricht die Wochenansicht dem Bedarf der Kanzlei bei der Vertretungsplanung?
- Soll das ganze Team sehen, ob jemand im Urlaub oder aus anderem Grund abwesend ist, oder
  genügt „abwesend“?

## Technische Nachweise

Der Seitentest rendert das Wochenfenster unmittelbar vor und ab Berliner
Mitternacht zum 6. Juli. Er prüft die angezeigte Datumszeile, die
Abfragegrenzen und die letzte markierte Tageszelle einer offenen Abwesenheit.
Der Datenbanktest `abwesenheiten-db.test.tsx` läuft mit Berliner Zeitzone. Er
stellt Anträge über beide Zeitumstellungen, beendet Meldungen um 00:30 und
01:59 Uhr Berlin, lehnt ein Ende vor dem Beginn ab und lädt die Vertretungssicht
mit deaktivierten Personen. Er prüft außerdem, was das Team erfährt und was nicht, auch mit einer Probe, die fremde
Zeilen in der Datenbank verbirgt. `personal-und-kanzlei-rls.test.ts` prüft das
Vier-Augen-Prinzip beim Urlaubsantrag in der Datenbank. `doppelter-aufruf-db.test.ts`
beendet eine Meldung zweimal und genehmigt einen Antrag, während er abgelehnt oder
zurückgezogen wird.
