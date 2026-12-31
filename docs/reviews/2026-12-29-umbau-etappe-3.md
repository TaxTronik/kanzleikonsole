# Umbau, Etappe 3 (29. und 30. Dezember 2026)

- Auftrag: Etappe 3 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 3.0 bis 3.6: Die Datenbank trennt Mandanten derselben Kanzlei selbst und hält festgeschriebene Vorgänge fest.
- Ausgangsstand: `e293d456`, darauf [Etappe 2](2026-12-28-umbau-etappe-2.md). Geprüfter Stand: `7d880eb97`, siehe [Prüfläufe](#prüfläufe); ältere Nachweise nennen ihren Stand.
- Regeln: ABSENCE-CALENDAR-001, ACCESS-CLIENT-MODE-001, ACCESS-NOTIFICATION-RECIPIENT-001, ACCESS-SEARCH-SCOPE-001, ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001, AUDIT-HASH-CHAIN-001, CLIENT-ASSISTANCE-001, CLIENT-MANDATE-LIFECYCLE-001, CLIENT-OFFBOARDING-001, DOC-PORTAL-SHARING-001, DOC-RETENTION-CLASS-001, DOC-UPLOAD-JOURNAL-001, DOC-VERSION-IMMUTABILITY-001, DSGVO-CONTACT-EXPORT-001, DSGVO-MANDATE-ANONYMIZATION-001, DSGVO-OPERATIONAL-RETENTION-001, DSGVO-REQUEST-EVIDENCE-001, FIBU-AKTEUR-001, FIBU-ELSTER-USTVA-001, FIBU-NACHWEIS-001, FORM-SCHEMA-SNAPSHOT-001, GWG-ACTIVATION-GATE-001, GWG-BENEFICIAL-OWNERS-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-PERSON-LINKS-001, GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RETENTION-DESTRUCTION-001, GWG-RISK-REVIEW-001, GWG-SELF-ONBOARDING-001, INV-ARCHIVE-EINVOICE-001, INV-LIFECYCLE-FREEZE-001, INV-NUMBER-ALLOCATION-001, INV-PORTAL-SHARING-001, INV-TIME-ENTRY-CLAIM-001, MAIL-INBOX-001, MAIL-OUTBOX-001, MANDATE-STRUCTURE-001, PAYROLL-INTAKE-001, POA-LIFECYCLE-001, POA-SIGNING-CONFIRMATION-001, PORTAL-INBOX-SUBMISSION-001, REQ-LIFECYCLE-001, RISK-ARCHIVE-SNAPSHOT-001, RISK-CONFIDENTIAL-ANALYSIS-001, RISK-EXTERNAL-ANONYMIZATION-001, TAX-CONTROL-STATUS-001, TAX-DEADLINE-AUTOREQUEST-001, TAX-NOTICE-DECISION-001, TCMS-AKTEUR-001, TCMS-NACHWEIS-001, WORKFLOW-DEPENDENCY-001, WORKFLOW-LIFECYCLE-001. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Prüfung durch KI. Eine fachliche Freigabe ist damit nicht verbunden.
- Commit-Kennungen: `32b33fb1` ist `main` vor dem Umbau, `e293d456` Etappe 1. Die übrigen Kennungen der Konsole bezeichnen Arbeitsstände von vor dem Zusammenfassen zu wenigen Commits und sind im Repository nicht zu finden. Der Endstand ist `7d880eb97`; sein Programm ist das von `e8a397f36`, danach änderten sich nur die Formatierung eines Tests, BusyBox in den Images von Web und Worker und Dokumentation. Wie die Stände zusammenhängen, steht am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).

Begriffe: „Leitung“ sind Admin und Partner. Im **offenen** Zugriffsmodus sehen alle Mitarbeitenden jeden nicht vertraulichen Mandanten, im **eingeschränkten** nur die eigenen. „Gesperrt“ heißt ein Mandant, auf den die handelnde Person keinen Zugriff hat. „Systemprozess“ sind Abläufe ohne handelnde Person, etwa im Worker.

## Ergebnis

Die Mandantengrenze steht in der Datenbank: Für alle 165 Tabellen stimmt gemessenes und gewolltes Recht überein, die Liste der Abweichungen ist leer. Zwei gezielte Angriffe und ein Vergleich der Sichtbarkeit brachten 40 Befunde, neun davon hoch. **33 sind behoben und nachgeprüft, vier bleiben als Grenze, einer ist teilweise behoben, zwei brauchen eine Bestätigung.** Drei Runden Nachprüfung am 30. Dezember fanden weitere Fehler, darunter einen, an dem das Update jeder bestehenden Installation abgebrochen wäre (behoben); auch die [letzten Punkte](#nachtrag-vom-30-dezember-2026) sind behoben, bis auf 14 dokumentierte Verweise ohne Mandantenbindung, die nur die Datenbankrolle der Kanzlei betreffen. Auch die neun Fehler aus der [Schlussprüfung](2026-12-29-umbau-etappe-6.md#schlussprüfung) sind behoben. Die Laufzeitschwelle der Mandantenakte ist eingehalten. Zwei Vorgaben des Plans sind es nicht: Schritt 3.0 (Release vorab) hat nicht stattgefunden, und 3.5 begann ohne die vorher verlangte [Entscheidung der Kanzlei](#entscheidungen-der-kanzlei).

| Schritt | Wirkung                                                                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.0     | Nicht erledigt: Letztes Release ist weiter `v0.2.1`                                                                                                         |
| 3.1     | Zugriffsprüfungen laufen einmal je Abfrage statt je Zeile. Prüferkonten gelten in der Datenbank nicht mehr als Mitarbeitende (SP-01)                        |
| 3.2     | Fremdschlüssel statt 55 Triggern halten Kanzlei und Mandant zusammen. Mandanten kann die Datenbankrolle der Anwendung nicht mehr löschen                    |
| 3.3     | Ein Portalkontakt erreicht nur noch den eigenen Mandanten und ändert dort nur eigene Angaben                                                                |
| 3.4     | Ausnahmen von der Mandantengrenze sind benannte Funktionen mit kleinstem Ergebnis. Ein Werkzeug vergleicht in Minuten, was jede Person sehen soll und sieht |
| 3.5     | Mitarbeitende erreichen in der Datenbank nur Mandanten mit Zugriff. Rollen, Rechte und Einstellungen schreibt nur die Leitung                               |
| 3.6     | An versendeten Rechnungen, freigegebenen GwG-Prüfungen und abgegebenen Lohnangaben ist jede nicht ausdrücklich offene Spalte fest (SP-02, SP-08 und SP-09)  |

## Beim Ausrollen beachten

- **Kanzlei, Portal, Worker und n8n stehen während der Migrationen.** Sonst blockieren sich Anfragen und Migrationen, und die alte App läuft kurz mit Rechten, für die sie nicht gebaut ist. `./taxtronik update` hält sie nach der Sicherung selbst an und startet sie danach; von Hand ist nichts anzuhalten. Vier Updates unter Last mit drei angemeldeten Sitzungen liefen so ohne Verklemmung durch, vorher scheiterten fünf von acht.
- 68 neue Migrationen. Mit den Etappen 2 und 5 sind es 107, insgesamt 460; von `v0.2.1` aus laufen 301. Diese Etappe bringt keine neue Variable in `.env`.
- **Vier Migrationen dieser Etappe brechen ab, wenn der Bestand nicht passt** (zwei weitere: [Etappe 5](2026-12-29-umbau-etappe-5.md#beim-ausrollen-beachten), Abfragen 5 und 6 unten). Sie nennen Spalte, Anzahl und nächsten Schritt und ändern nichts; die Migrationen davor bleiben angewandt. Deshalb vorher prüfen: Für `20261228130100`, `20261228130200` und `20261228140100` stehen unten [Abfragen](#abfragen-vor-dem-update), Nummer 1 bis 4. Sie liefen an einer gefüllten Datenbank von `main` und fanden dort absichtlich falsche Zeilen. Zur vierten, `20261231410000` (Zeiteintrag auf der Rechnung eines anderen Mandanten), steht die Suche im [Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration).
- Bricht eine ab, bleiben die Dienste gesperrt (`.taxtronik.migration-pending`). Erkennung und Vorgehen nennt das [Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration) zu jeder der sechs. Alle vier Abbrüche sind an gefüllten Kopien ausgelöst und behoben; danach liefen die Migrationen durch. Ein erneutes `./taxtronik update` genügt. Das ist nach Strg+C, hartem Abbruch und zwei Datenfehlern erprobt, bei den Datenfehlern zuerst ohne echte Sicherung, Images und Containerstart. An einer Installation brachen drei vorbereitete Fälle ab und liefen nach der Korrektur durch ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)).
- Verweise, deren Ziel schon vorher fehlte, halten das Update nicht auf. Sie bleiben stehen; `./taxtronik doctor` nennt Spalte und Anzahl in der Zeile `VERWEISE`.
- Längste gemessene Sperre: `20261228140100` hält `client` und die Tabellen mit Mandantenbezug 1,2 s bei 4,7 Mio. Zeilen. Die übrigen gemessenen sperren je unter 0,4 s, teils auch gegen Lesen. Für `20261228180200` (fast alle Tabellen) und `20261230233000` bis `…234900` fehlen Einzelzeiten; alle 89 damals neuen liefen an einer Testinstallation mit 3.000 Mandanten in 9,7 s.
- **Fünf Migrationen ändern Daten.** `20261231420000` entzieht anonymisierten Mandanten, die noch zugelassen sind, ohne Meldung die Zulassung; danach nimmt die Datenbank für sie keine Dokumente, Rechnungen und Anforderungen mehr an. Wen das trifft, zeigt nur eine Abfrage vorher ([Betriebshandbuch](../operations/day-2-operations.md#bestand-vor-dem-update-prüfen)). `20261228150200` hebt das Aufbewahrungsende von GwG-Belegen an, die an fibu gebunden waren. `20261231310000` leert Links in Hinweisen und Lesezeichen, die nicht in die Anwendung führen. `20261228170100` kennzeichnet vorhandene Dokumente, die Kontakte über die Hilfestellungen im Portal erzeugt haben, mit ihrer Herkunft. `20261230230000` rückt Unterordner, die in einem anderen Bereich liegen (anderer Mandant oder Kanzlei), samt Dokumenten nach oben in den eigenen, bei gleichem Namen mit dem Anfang ihrer Kennung als Zusatz.
- Eigene Auswertungen mit der Rolle `taxtronik_app` liefern ohne gesetzten Akteur (Person oder Systemprozess) keine Mandantendaten mehr.
- **Rückweg:** 16 SQL-Dateien nehmen Policies und Trigger zurück, ohne Backup und ohne Rollback der App. Reihenfolge und Folgen nennt [Disaster Recovery 9.3](../operations/disaster-recovery.md#93-nur-die-policies-zurück); ab der Datei zu `20261229200000` bleibt das Portal angehalten, bis es wieder vorwärts ging. Danach prüft wieder überwiegend die Anwendung. Ausschluss der Prüferkonten, Fremdschlüssel, Festschreibung und umgehängte Ordner bleiben; ganz zurück geht es nur mit dem Backup.

### Abfragen vor dem Update

Sie lesen nur und laufen auch an `v0.2.1`. Aufruf: `./taxtronik exec postgres psql -U taxtronik -d taxtronik`. Die erste, die dritte und die fünfte nennen, was betroffen ist; keine Zeile heißt, es ist nichts zu tun. Die zweite und die vierte sollen 0 liefern. Bei der sechsten ist keine Zeile der Normalfall. Was bei einem Fund aus 1 bis 4 zu tun ist, steht unter [Abgebrochene Migration](../operations/day-2-operations.md#abgebrochene-migration).

```sql
-- 1. Versendete E-Rechnungen, deren Beleg keine Version hat
SELECT i.id, i.number, v.spalte
  FROM public.invoice i
 CROSS JOIN LATERAL (VALUES ('document_id', i.document_id),
                            ('xrechnung_document_id', -- fehlt in v0.2.1
                             (to_jsonb(i) ->> 'xrechnung_document_id')::uuid)) AS v(spalte, id)
 WHERE i.status <> 'DRAFT' AND i.format <> 'PDF' AND v.id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.document_version f WHERE f.document_id = v.id);
-- 2. Offene GwG-Prüfungen, die schon einen Freigabezeitpunkt tragen
SELECT count(*) FROM gwg_check
 WHERE status IN ('DRAFT', 'IN_REVIEW') AND verified_at IS NOT NULL AND destroyed_at IS NULL;
-- 3. Tabellen mit Zeilen, deren Mandant in derselben Kanzlei fehlt
SELECT * FROM (
  SELECT s.table_name AS tabelle,
         (xpath('//n/text()', query_to_xml(format(
           'SELECT count(*) AS n FROM public.%I k WHERE client_id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.client m
                                WHERE m.tenant_id = k.tenant_id AND m.id = k.client_id)',
           s.table_name), false, true, '')))[1]::text::bigint AS zeilen
    FROM information_schema.columns s
    JOIN information_schema.tables t USING (table_schema, table_name)
   WHERE s.table_schema = 'public' AND t.table_type = 'BASE TABLE'
     AND s.column_name IN ('tenant_id', 'client_id')
   GROUP BY s.table_name HAVING count(*) = 2) je_tabelle
 WHERE zeilen > 0;
-- 4. Zeiteinträge ohne Kanzlei
SELECT count(*) FROM time_entry WHERE tenant_id NOT IN (SELECT id FROM tenant);
-- 5. JSON-Angaben, deren Form 20261231325000 nicht annimmt
WITH regel(art, bedingung) AS (VALUES
  ('nur Text', $$CASE jsonb_typeof(%1$I) WHEN 'object' THEN
     NOT jsonb_path_exists(%1$I, 'strict $.* ? (@.type() != "string")') ELSE false END$$),
  ('Ebenen', $$jsonb_typeof(%1$I) = 'object' AND NOT jsonb_path_exists(%1$I, 'strict $.**{6}')$$),
  ('Protokoll', $$NOT jsonb_path_exists(%1$I, 'strict $.**{101}')$$),
  ('Termine', $$CASE jsonb_typeof(%1$I) WHEN 'array' THEN jsonb_array_length(%1$I) <= 3
     AND jsonb_array_length(%1$I) = jsonb_array_length(jsonb_path_query_array(%1$I,
       'strict $[*] ? (@.startsAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$"
                    && @.endsAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$")'))
     ELSE false END$$),
  ('Stammdaten', $$CASE jsonb_typeof(%1$I) WHEN 'object' THEN
     CASE jsonb_typeof(%1$I -> 'taxData') WHEN 'object'
       THEN %1$I - 'taxData' = '{}' AND NOT jsonb_path_exists(%1$I, 'strict $.**{6}')
       ELSE %1$I - '{name,street,postalCode,city,countryIso,vatId,invoiceEmail}'::text[] = '{}'
        AND NOT jsonb_path_exists(%1$I, 'strict $.* ? (@.type() != "string")') END
     ELSE false END$$)
), angabe(tabelle, spalte, art) AS (VALUES
  ('payroll_intake', 'employer_answers', 'nur Text'),
  ('client_assistance_case', 'answers', 'nur Text'),
  ('client_assistance_revision', 'answers', 'nur Text'),
  ('appointment_request', 'proposed_slots', 'Termine'),
  ('client_master_change_request', 'fields', 'Stammdaten'),
  ('form_submission', 'answers', 'Ebenen'), ('client_consent', 'consents', 'Ebenen'),
  ('client_assistance_case', 'schema_snapshot', 'Ebenen'),
  ('client_assistance_revision', 'snapshot', 'Ebenen'),
  ('client_assistance_output', 'manifest', 'Ebenen'),
  ('audit_log', 'before', 'Protokoll'), ('audit_log', 'after', 'Protokoll')
)
SELECT * FROM (
  SELECT tabelle, spalte, art,
         (xpath('//n/text()', query_to_xml(format(
           'SELECT count(*) AS n FROM public.%I WHERE NOT (%s)', tabelle, format(bedingung, spalte)),
           false, true, '')))[1]::text::bigint AS zeilen
    FROM angabe JOIN regel USING (art)
    JOIN information_schema.columns s -- in v0.2.1 fehlen Tabellen
      ON (s.table_schema, s.table_name, s.column_name) = ('public', tabelle, spalte)) je_spalte
 WHERE zeilen > 0;
-- 6. Rolle taxtronik_portal, falls es sie schon gibt
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
  FROM pg_roles WHERE rolname = 'taxtronik_portal';
```

**Zu 5:** `20261231325000` (Etappe 5) setzt zwölf Bedingungen sofort auf den Bestand. Sie bricht an Zeilen ab, deren JSON eine andere Form hat, als das Programm erwartet:

- Lohnangaben des Arbeitgebers und Antworten aus den Hilfestellungen, die nicht nur aus Texten bestehen;
- Terminanfragen mit mehr als drei Wunschterminen oder ohne Beginn und Ende in der Form `2026-12-01T10:00`;
- Änderungswünsche zu Stammdaten mit unbekannten Feldern oder anderen Werten als Text;
- Formulare, Einwilligungen und gespeicherte Stände der Hilfestellungen mit mehr als fünf Ebenen, Einträge im Prüfprotokoll mit mehr als 100.

Die Ausgabe des Updates nennt nur die Migration, das Protokoll von PostgreSQL die Bedingung, die Abfrage Tabelle, Spalte und Anzahl. Eine allgemeine Bereinigung gibt es nicht: Welche Form richtig wäre, hängt vom Einzelfall ab und ist mit dem Hersteller zu klären. Einträge im Prüfprotokoll dürfen nicht geändert werden, sonst bricht die Prüfkette. Muss die Kanzlei bis dahin arbeiten, geht es auf den bisherigen Stand zurück ([Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration)).

**Zu 6:** `20261231100000` (Etappe 5) hängt nicht an Altdaten. Sie bricht nur ab, wenn es die Datenbankrolle `taxtronik_portal` schon gibt und sie mehr darf als vorgesehen. Zeigt die Abfrage eine Zeile, müssen alle fünf Spalten `f` enthalten. Die Rolle darf außerdem keiner anderen Rolle angehören, keine Mitglieder und keine eigenen Objekte oder Standardrechte haben; das prüft erst die Migration, ihre Meldung nennt das Recht. Abhilfe ist, die Rolle umzubenennen; das Update legt dann eine eigene an ([Betriebshandbuch](../operations/day-2-operations.md#abgebrochene-migration)).

**Erprobt am 31. Dezember 2026:** An der gefüllten Datenbank von `main` (353 Migrationen, 508 Mandanten, Testdaten) fanden 5 und 6 nichts, und `20261231325000` lief dort durch. Danach je eine Zeile verändert: In 18 ungültigen Fällen, mindestens einem je Bedingung, meldete die fünfte Abfrage die Stelle, und die Migration brach an derselben Bedingung ab. In fünf gültigen Fällen blieben beide still. Mit einer vorbereiteten Rolle mit `CREATEDB` zeigte die sechste das Recht, und die Prüfung aus der Migration brach ab. Alle sechs laufen auch am leeren Schema von `v0.2.1`.

## Checkliste

### 3.0 Release vorab

- [ ] Nicht erledigt, einziges Tag ist `v0.2.1`. Deshalb kommt alles in einem Update.

### 3.1 Schnelle Policies und Prüferkonten (B2, SP-01)

- [x] Eine Policy ist die Zugriffsregel einer Tabelle. 217 der damals 228 Policies fragen den Zugriff seither einmal je Abfrage. `policy-zugriffsfunktionen.test.ts` prüft heute alle 365 und meldet jede neue Funktion, die je Zeile läuft; 13 Funktionen sind mit Grund ausgenommen.
- [x] Gleiche Rechte wie vorher: einmaliger Vergleich alt gegen neu über 156 Tabellen und 34.980 Fälle ohne Unterschied. Nicht im Repository, vor der letzten Korrektur an der Policy der Hinweise.
- [x] Schneller auf PostgreSQL 18: Zählen über 12.000 Nachrichtenverläufe bei 2.000 Mandanten, Median aus fünf Läufen: Leitung 1.260 → 6 ms, Mitarbeitende im offenen Modus 1.299 → 10 ms, im eingeschränkten mit 400 eigenen 2.165 → 28 ms, Portalkontakt 480 → 3 ms.
- [x] Regressionstest zu M104 der [Vollprüfung](2026-12-21-vollpruefung.md) erneut ausgeführt (`notification-read-cost-db.test.ts`). Er war zuerst rot; die Policy der Hinweise ist deshalb ausgenommen.
- [x] **SP-01 behoben:** Sechs Zugriffsfunktionen schließen Prüferkonten aus. Ursache: Sie fragten nur, ob das Konto aktiv ist, nicht nach seiner Art. Nachweis: `pruefkonten-zugriff.test.ts`. Gleiche Ursache bei GwG-Vernichtung (Befund 1) und Titelsuche (Befund 13), ebenfalls behoben.
- [x] Funktionen mit Eigentümerrechten lassen sich nicht mehr durch temporäre Tabellen täuschen (`definer-suchpfad.test.ts`).

### 3.2 Fremdschlüssel statt Trigger (B5)

- [x] 42 Fremdschlüssel auf Kanzlei und Mandant ersetzt, 55 Trigger entfallen. `time_entry` hatte nur den Trigger, der das Löschen des Mandanten nicht prüfte; der Fremdschlüssel verhindert es. Nachweis: `tenant-client-pair-lock.test.ts`, `rls-cross-tenant.test.ts`.
- [x] Prüfungen auf Status und Anonymisierung sperren den Mandanten vorher, auch wenn die Person ihn nicht sieht (`mandantensperre.test.ts`, 43 Tests). Gegenprobe: ohne die Sperre 10 rot.
- [x] Zwei ältere Lücken sind geschlossen: Neuanlage während der Deaktivierung durch den Ablauflauf und Zeiten auf der Rechnung eines anderen Mandanten, siehe [Nachtrag](#nachtrag-vom-30-dezember-2026).

### 3.3 Portalseite (S3, B1)

- [x] Ein Kontakt erreicht mit einfachen Abfragen nur den eigenen Mandanten. Nur an 37 der 97 Mandantentabellen hat er ein Recht. In Etappe 2 zeigten ihm noch 100 von 162 Tabellen Fremdes. Nachweis: `schutzklassen.test.ts` für beide Zugriffsmodi.
- [x] Im eigenen Profil ändert ein Kontakt nur Benachrichtigungen und Darstellung, nicht seine Anmeldeadresse (`client-contact-self-update.test.ts`, ohne den Trigger 7 von 14 rot).
- [x] Das Portal liest Personal, Einstellungen und Empfänger nur noch über enge Funktionen (`enge-funktionen-db.test.ts`, `portal-profiles-db.test.ts`, `portal-producers-db.test.ts`). Das Prüfprotokoll verkettet die Datenbank selbst (`kette-in-der-datenbank-db.test.ts`).
- [x] **Behoben, älter als diese Etappe:** Anlagen im gemeinsamen Nachrichtenverlauf konnte nur laden, wer sie gesendet hatte (`portal-flow-db.test.ts`). Nach Entzug der Freigabe blieb dort ein toter Link (`accept-attachment-db.test.ts`).
- [x] Am eigenen Mandanten war in der Datenbank zu viel offen: Policies trennen Zeilen, keine Spalten. Behoben (Nachweise bei 20 bis 29), Lesen bis auf Befund 22.

### 3.4 Kanzleiseite vorbereiten

- [x] Benannte Funktionen für die Fälle, die gesperrte Mandanten berühren müssen: Doppelprüfung (`mandantenanlage-db.test.ts`), laufender Timer (`laufender-timer-db.test.tsx`), Rechnungsnummern (`rechnungsnummern-db.test.ts`), Workflow-Abhängigkeiten (`abhaengigkeit-gesperrt-db.test.tsx`), Teamkalender (`abwesenheiten-db.test.tsx`), Prüferkonten (`ansicht-db.test.tsx`, `datei-db.test.ts`), Suche (`staff-search-candidates.test.ts`), Zugriff anderer Personen, auch im Tax-CMS (`staff-client-access-batch.test.ts`).
- [x] 38 Triggerfunktionen urteilen auch über Zeilen richtig, die die Person nicht sieht (`verborgene-zeilen.test.ts`, 71 Tests, 69 davon am alten Stand rot; `trigger-aufruferrecht.test.ts`).
- [x] Beobachtungsmodus für Tests: Jede Abfrage lief unter alten und neuen Policies. 151 Unterschiede bei 131.775 Anweisungen in Web und `packages/db`; die 45 Gruppen in abgeschlossenen Transaktionen sind gelesen, alle gewollt. Das Werkzeug ist danach entfernt; den dauerhaften Schutz leisten der folgende Vergleich und die Zugriffsfälle.
- [x] **Vergleich in der Installation (`verify:client-access`):** Er leitet das Soll jeder Zeile aus 31 benannten Regeln ab, nicht aus den Policies. An einer gefüllten Testdatenbank (50 Konten, 4.600 Kontakte, 1,2 Mio. Zeilen) fand er keine Abweichung, vier absichtlich falsche Policies alle. Dauer 5 bis 8 Minuten mit Stichprobe der Kontakte, 24 vollständig (nur im offenen Modus gelaufen). Nachweis: `client-access-comparison.test.ts`, `client-access-rules.test.ts`.
- [x] Auf dem Server läuft er als `./taxtronik werkzeug client-access`, ohne Checkout und npm-Pakete. An gefüllten Testinstallationen zweimal bestanden (716.092 Zeilen; Gegenprüfung in 70 s, eine absichtlich zu weite Regel gemeldet).
- [ ] Er lief nie an echten Daten. Offen ist damit auch, ob dort eine Frist fehlt (Abbruchbedingung des Plans); am Testbestand fehlte keine.
- [ ] Abweichung vom Plan: Der geprüfte Mandant steht nicht in der Transaktion. Die Policies leiten den Zugriff aus der angemeldeten Person ab.

### 3.5 Kanzleiseite sperren (B1, B8)

- [x] 365 Policies auf 163 Tabellen, vor der Etappe 228. Klassen nach `schutzklassen.ts`: 97 Tabellen je Mandant, 27 kanzleiweit, 18 nur Leitung und System, 10 je Person, 12 ohne Zugriff für die Anwendung, 1 für alle Kanzleien. In Etappe 2 waren 66 von 98 Mandantentabellen für nicht zuständige Personen offen, jetzt keine (`schutzklassen.test.ts`). Rollen, Einzelrechte, Konten und Zugriffsmodus: `personal-und-kanzlei-rls.test.ts`, mit den alten Policies 17 von 17 rot.
- [x] Niemand verschiebt eine Zeile zu einem gesperrten Mandanten (`mandantengrenze-verschieben.test.ts`). Mit den alten Policies gelang das an 61 Verweisen. 15 Nebenverweise nimmt der Test aus; unbedenklich waren nicht alle (Befunde 5 und 6).
- [x] Rücknahme erprobt: zurück und wieder vor ergibt dieselben Policies, Trigger und Schalter (`mandantengrenze-ruecknahme.test.ts`, alle 16 Dateien einzeln).
- [x] 32 von 2.286 Web-Datenbanktests wurden durch die neuen Policies rot, später acht weitere. Einzeln bewertet und angepasst: Alle lehnen weiter ab, meist mit „nicht gefunden“ statt „Kein Zugriff“.
- [x] **Behoben, falsche Meldung:** Bei einem gesperrten verknüpften Mandanten meldete die Mandatsstruktur eine falsche Prüfsumme (`mandatsstruktur-zugriff.test.ts`, `mandate-expansion/__tests__/service.test.ts`), die Abhängigkeit eine falsche Auswahl (`abhaengigkeit-gesperrt-db.test.tsx`).
- [x] **Behoben, stille Fehler:** Entfiel der Zugriff während eines Versands, war der Ausgang falsch vermerkt: Mail, n8n-Auftrag, Recherche, Tax-CMS-Nachweis (`schritt-ausfuehrung-db.test.ts`, `research-versandvermerk-db.test.ts`, `nachweis-freigabe-db.test.ts`). Ein verborgener Rechnungsbeleg galt als freigegeben (`rechnungsversand-db.test.tsx`). Ein Unterordner im Bereich eines gesperrten Mandanten wäre mit dem Ordner darüber gelöscht worden (`folder-hidden-documents-db.test.ts`, `document-folder-area-migration.test.ts`). Ursache: Eine Änderung an verborgenen Zeilen trifft null Zeilen, ohne Fehler.
- [x] Im Browser: Die Leitung findet einen vertraulichen Mandanten in Listen und Suche, eine nicht zuständige Person nirgends, auch nicht über die Adresse (`32-vertraulicher-mandant.spec.ts`).
- [x] **Laufzeit: Die Schwelle des Plans (höchstens 20 % mehr Datenbankzeit der Mandantenakte) ist eingehalten.** Zuerst war sie mit 47 bis 105 % verfehlt. Bestand: 2.300 Mandanten, 55.700 Dokumente, 41.400 Fristen, 23.000 Rechnungen, 50 Personen; Median aus 40 Aufrufen:

  | Datenbankzeit in ms       | Leitung     | offen       | eingeschränkt, 400 eigene |
  | ------------------------- | ----------- | ----------- | ------------------------- |
  | Mandantenakte             | 32,8 → 30,4 | 35,7 → 34,4 | 36,1 → 40,9 (+13 %)       |
  | Startseite                | 36,5 → 40,9 | 56,4 → 57,7 | 60,8 → 67,4               |
  | Rechnungen                | 44,8 → 17,2 | 60,0 → 28,0 | 28,0 → 18,4               |
  | Dokumente eines Mandanten | 4,5 → 6,7   | 4,8 → 8,2   | 5,4 → 9,7 (+81 %)         |

  Ursache waren 71 Anweisungen je Aufruf der Akte, viele mit eigener Zugriffsprüfung; jetzt sind es 42 (`anweisungen-db.test.tsx`). Im eingeschränkten Modus schwankte die Akte zwischen +7 und +17 %.

- [ ] Über 20 % liegt nur noch die Seite „Dokumente eines Mandanten“, das sind 2 bis 4 ms in der Datenbank; auf der ganzen Seite sind es gegen `main` 8 ms für die Leitung und 13 für Mitarbeitende. Die Namenssuche lag im eingeschränkten Modus einmal bei 22 %.
- [ ] Mitarbeitende könnten mit eigenem SQL Kennwort-Hash und verschlüsseltes TOTP-Geheimnis anderer lesen; der Portalprozess kann es nicht (Etappe 5). Anlagen interner Aufgaben sehen alle Mitarbeitenden.
- [x] **Der E-Mail-Eingang öffnet in 0,2 statt 8 bis 11 Sekunden** (20.000 Nachrichten, Median aus fünf Aufrufen). Ursache, älter als diese Etappe: Die Policy prüfte jede Nachricht einzeln (`mailbox-rls.test.ts`).

### 3.6 Festschreibung (B6, SP-02, SP-08, SP-09)

- [x] Umgekehrte Form: Eine Funktion nennt, was offen bleibt; jede andere Spalte ist fest, auch eine spätere. Ursache der drei Befunde: Die Trigger zählten gesperrte Spalten auf. Nachweis: `festschreibung-spalten.test.ts` (49 Fälle), `festschreibung-regeln.test.ts`.
- [x] **SP-02:** Offen bleiben an versendeten Rechnungen Status, Zahlungsdatum und Zeitstempel; fehlende Belegverweise einmal (`invoice-festschreibung.test.ts`). Abgeschlossene DSGVO-Anträge sind ganz fest, Rückfragen an den Mandanten bis auf Antwort und Sichtung; `IN_PROGRESS` → `RECEIVED` ist auch in der Datenbank gesperrt (`dsgvo-evidence.test.ts`).
- [x] **SP-08:** An einer freigegebenen GwG-Prüfung geht nur noch der Wechsel auf „abgelaufen“. Die Vernichtung darf genau die vorgesehenen Angaben leeren (`gwg-destruction.test.ts`).
- [x] **SP-09:** Die App-Rolle kann Lohnangaben der beschäftigten Person weder ändern noch löschen (`payroll-part-guards.test.ts`). Auch Gespräche, Bekanntgaben, DSGVO-Anträge, ausgefüllte Formulare, Lohnerfassungen, Vollmachten und Steuerbescheide löscht sie nicht mehr (`20261228130700`, `schutzklassen.test.ts`).
- [x] Dokumentfassungen und Vollmachten gleich behandelt (`fibu-document-reference.test.ts`, `tcms-document-reference-guards.test.ts`, `poa-signing-integrity.test.ts`).
- [x] Ein Rechnungsbeleg ohne gespeicherte Fassung wird nicht mehr still ersetzt, sondern gemeldet (`invoicing/__tests__/archive.test.ts`, `archive-failure.test.ts`).
- [x] Das Löschrecht an Akten ohne Löschweg ist entzogen, siehe [Nachtrag](#nachtrag-vom-30-dezember-2026).

## Angriff auf die Mandantengrenze

Zwei Läufe haben die Grenze am 29. Dezember mit beliebigem SQL der App-Rolle angegriffen, als nicht zuständige Person und als Portalkontakt. Mit einfachem Lesen, Anlegen, Ändern oder Löschen war keine fremde Zeile erreichbar. Über die Oberfläche ist kein Befund nachgewiesen; das Portal wies alle 51 Versuche mit fremden Kennungen ab (`angriff-kontakt-portal-db.test.ts`). **Nicht gezählt:** Wer beliebiges SQL ausführt, kann sich als andere Person oder als Systemprozess ausgeben und mit `LOCK TABLE` die ganze Kanzlei blockieren. Für die Datenbankrolle des Portals gelten engere Grenzen ([Etappe 5](2026-12-29-umbau-etappe-5.md#52-portal-als-eigener-prozess-s2)). Zeitunterschiede sind nicht gemessen.

### Als nicht zuständige Person

Geprüft: 97 Tabellen und 125 Funktionen mit Eigentümerrechten, vier Personen ohne Zugriff.

- [x] **1 und 2 (hoch). GwG-Unterlagen vernichten.** Jedes aktive Konto, auch ein Prüferkonto, konnte eine fällige Prüfung unwiderruflich leeren, sogar ein gesperrtes löschte vorgemerkte Belege. Jetzt nur Leitung und Systemprozess. Nachweis: `angriff-personal-funktionen.test.ts`.
- [x] **3 (hoch). Fremder Anhang im Postausgang.** Ein Auftrag konnte die Datei eines anderen Mandanten verschicken. Jetzt vergleicht der Worker den Mandanten; Lohnunterlagen, vertrauliche Dokumente, Analysen und Dossiers gehen nie als Anhang hinaus. Nachweis: `angriff-personal-postausgang-db.test.ts`.
- [x] **4 und 24 (hoch, mittel). Fremde Titel in der DSGVO-Auskunft** über einen untergeschobenen Protokolleintrag. Jetzt nennt sie nur Dokumente des eigenen Mandanten, die der Kontakt selbst hoch- oder heruntergeladen hat und deren Freigabe noch besteht. Nachweis: `angriff-personal-protokoll.test.ts`, `angriff-kontakt-auskunft.test.ts`.
- [x] **5 bis 7, 18 und 31 (hoch bis niedrig). Verweise auf verborgene Vorgänge.** Sie blockierten dort Storno, Anforderung oder Fragebogen, oder ein Rechercheergebnis landete in einer fremden Akte. Ursache: Fremdschlüssel prüfen ohne Zugriffsregeln. Ein Trigger nimmt jetzt nur sichtbare Ziele an. Nachweis: `angriff-personal-verweise.test.ts`, `angriff-kontakt-verweise.test.ts`, `sichtbare-verweise.test.ts`, `angriff-personal-db.test.ts`.
- [x] **8 und 35 (mittel, niedrig). Protokolleinträge unter fremder Kennung** oder mit erfundenem Vorgänger. Jetzt nur unter der eigenen und nur am Ende der Kette. Nachweis: `angriff-personal-protokoll.test.ts`, `angriff-kontakt-vorgaenge.test.ts`.
- [x] **9 (mittel). Hinweismail unterdrücken** durch einen selbst angelegten Eintrag „zugestellt“. Jetzt zählen nur Einträge des Systems und berechtigter Personen. Nachweis: `angriff-personal-db.test.ts`.
- [ ] **10 (mittel). Protokoll zu gesperrten Mandanten lesen,** nur mit der Datenbankrolle; Seite und Export öffnet nur die Leitung. AUDIT-HASH-CHAIN-001 erlaubt es, denn das Protokoll kennt keinen Mandanten. Zu entscheiden.
- [x] **11 (mittel). Temporäre Tabellen** verdeckten der nächsten Person derselben Verbindung die echten. Das Recht ist entzogen. Nachweis: `angriff-personal-funktionen.test.ts`.
- [x] **12 und 13 (mittel). Auskunft über Funktionen:** Personen mit Zugriff auf einen gesperrten Mandanten, Kennungen von Lohnunterlagen, Kanzleidokumente für Prüferkonten. Die Funktionen prüfen den Zugriff jetzt selbst. Nachweis: `angriff-personal-funktionen.test.ts`, `angriff-personal-meldungen.test.ts`.
- [ ] **14 und 23 (mittel, hoch). `EXPLAIN ANALYZE`** nennt die Zahl ausgefilterter Zeilen; daraus ließ sich der Name eines anderen Mandanten Zeichen für Zeichen ermitteln, auch als Kontakt. In PostgreSQL nicht zu schließen, nur mit eigenem SQL möglich; zum Portalprozess siehe Etappe 5. Der Test hält das fest (`angriff-personal-plan.test.ts`, `angriff-kontakt-auskunft.test.ts`).
- [x] **15 und 16 (niedrig).** Los-Ziehungen der Risikoanalyse liest nur noch die Leitung, das Speicherjournal nur das System und wer dort einen eigenen Upload offen hat. Nachweis: `angriff-personal-protokoll.test.ts`.
- [x] **17 (niedrig). Funktionen, die bei verborgenen Zeilen anders antworten als bei unbekannten,** etwa zu Dokumenten vertraulicher Analysen, zur GwG-Vernichtung und zur Kontowiederherstellung. Sie prüfen jetzt zuerst die Person und antworten in beiden Fällen gleich. Nachweis: `angriff-orakel.test.ts`.
- [ ] **19 (niedrig).** `app.client_scope_list()` nennt im offenen Modus die Kennungen vertraulicher Mandanten, keine Namen. Die Policies brauchen die Liste; bleibt als Grenze, beschrieben in ACCESS-CLIENT-MODE-001.

### Als Portalkontakt

- [x] **20 (hoch). Neue Fassung an einem Dokument der Kanzlei,** die dann ausgeliefert würde. Jetzt nur an eigenen Uploads und an Belegen eigener offener Formulare. Nachweis: `angriff-kontakt-dokumente.test.ts`.
- [x] **21 (hoch). Fremde Datei löschen lassen** über einen frei gewählten Speicherort. Jetzt muss er in der eigenen Kanzlei liegen und frei sein; der Worker fragt vor dem Löschen alle Tabellen mit Speicherorten. Nachweis: `angriff-kontakt-dokumente.test.ts`, `angriff-kontakt-speicher-db.test.ts`.
- [ ] **22 (hoch). Interne Angaben zum eigenen Mandanten** wie Notiz, Priorität und Prüfvermerke. Behoben: Bescheide, die die Kanzlei noch prüft (`angriff-kontakt-intern.test.ts`). Die übrigen Spalten sind dem Portalprozess verschlossen (`portalrolle-rechte.test.ts`); mit der Datenbankrolle der Kanzlei bleiben sie im Kontext eines Kontakts lesbar.
- [x] **25 bis 29 (mittel). Eigene Vorgänge über den Bedarf hinaus anlegen und ändern:** abgegebene Formulare, Anfragen der Kanzlei, interne Dokumentklassen, „erfasst von“. Ein Trigger nennt jetzt je Tabelle die erlaubten Spalten. Nachweis: `angriff-kontakt-spalten.test.ts`, `angriff-kontakt-anlegen.test.ts`, `angriff-kontakt-vorgaenge.test.ts`.
- [ ] **30 (mittel). Von der Kanzlei angehängte Tax-CMS-Nachweise entfernen.** Das Portal bietet es für offene Nachweise an, jetzt nur noch im eigenen Namen. TCMS-NACHWEIS-001 führt es als offene Frage.
- [x] **32 (mittel). Code einer Vollmacht** war aus der eigenen Zeile zu errechnen und selbst zu setzen. Jetzt erreicht ein Kontakt die Vollmacht nur noch über den Link, den Code prüft die Datenbank. Nachweis: `sign-contact-db.test.ts`.
- [x] **33 und 34 (mittel). Hinweise an die Kanzlei** ließen sich auf fremde Adressen richten und fremde Warnungen als gelesen markieren. Nachweis: `angriff-kontakt-funktionen.test.ts`.
- [ ] **36 (niedrig).** `app.portal_staff_names` nennt zu jeder bekannten Kennung den Namen, auch ohne Bezug zum Mandanten. ACCESS-TENANT-RLS-001 führt das als offene Frage. Behoben: Die Liste der Portalrechte ist vollständig (`angriff-kontakt-portalrechte.test.ts`).

## Vergleich der Sichtbarkeit

- [x] Einmalige Probe an einem gefüllten Testbestand mit alten und neuen Policies: sieben Personen in beiden Zugriffsmodi (10.836 Fälle), zehn Kontakte im offenen (710), 21 Abläufe des Workers. Keine Frist, Aufgabe oder Zahl fehlte. Von 13 Unterschieden beim Personal kommen zwölf aus der Sortierung (Befund 40, Gleichstand), einer in einer Live-Anzeige ist ungeklärt. Nicht enthalten: Portalseiten von taxone und Tax-CMS; der Worker lief ohne Redis, Speicher und Netz.

Dabei fielen vier ältere Fehler auf:

- [x] **37 (mittel). Tagesabschluss der Fristen meldete zu Unrecht „bereits dokumentiert“,** wenn ein anderer Protokolleintrag dazwischenkam. Jetzt sagt die Meldung das, auch an sechs weiteren Stellen; die Exporte antworten mit 409. Regel: TAX-CONTROL-STATUS-001. Nachweis: `tagesabschluss-ueberholt-db.test.ts`.
- [x] **38 (mittel). Der DATEV-Belegexport nannte verborgene Belege nicht,** entgegen [Handbuch](../anwenderdoku/dokumente.md) und [GoBD-Beschreibung](../compliance/gobd.md). `manifest.txt` nennt jetzt ihre Anzahl, ohne Titel. Nachweis: `route-db.test.ts` (unter `datev-belege-export`).
- [x] **39 und 40 (niedrig). Sehr große Bestände.** Tagesabschluss und Fristenexport scheiterten ab rund 32.600 Fristen, der Rechnungsexport wählte an der Grenze von 10.000 Zeilen zufällig. Nachweis: `kontrollbuch-grosser-bestand-db.test.ts`, `reihenfolge.test.ts`.

## Nachtrag vom 30. Dezember 2026

Migrationen: `20261230233000` bis `…234900`, aus den drei Runden unten `20261231310000`, `…310100`, `…350000` und `…360000`, aus der letzten Durchsicht `20261231400000` bis `…430000`.

- [x] **Gegenproben zu den 40 Befunden.** Mit dem jeweils alten Stand waren 90 von 389 Tests rot, mindestens einer je Gruppe; zu den Befunden 37 bis 40 alle Fälle.
- [x] **Gleiche Sicht nach der Beschleunigung:** 296.096 Vergleiche je Lauf, auch nach Rücknahme und erneuter Anwendung, ohne Abweichung. Preis der Verweisprüfung: 2.000 Dokumente anzulegen dauert 1,2 bis 1,5 s statt 0,9 bis 1,0.
- [x] **Zwei Funde beim Zusammenführen mit Etappe 5.** Die Kanzlei konnte den sechsstelligen Unterschriftscode einer Vollmacht aus dem gespeicherten Hash ausrechnen. Der Hash enthält jetzt einen Zufallswert, den nur die Datenbankfunktionen lesen (POA-SIGNING-CONFIRMATION-001, `sign-contact-db.test.ts`). Und die beschleunigten Funktionen des Mandantenumfangs umgingen den Schutz der Portalrolle (`portalrolle.test.ts`).

**Drei Runden Nachprüfung.** Zu den 40 Befunden blieben neun Punkte offen, inzwischen behoben. Nach jeder Runde fand ein weiterer Durchgang mit eigenen Proben neue Punkte: sieben, fünf, zuletzt drei; die letzten acht waren niedrig.

- [x] **Hoch: Das Update einer Datenbank auf dem Ausgangsstand brach ab.** Ursache: Eine veröffentlichte Migration war nachträglich geändert, ihre Prüfsumme passte nicht mehr. Sie ist wiederhergestellt, die Änderung steht in `20261230234600`. Nachweis: Datenbank mit 353 Migrationen, leer und mit erzeugten Daten gefüllt, auf 446 gehoben, später auf 457 und an Installationen auf 459 und 460; Schema und Rechte gleich einer neuen, Zeilenzahlen unverändert. Der letzte Lauf mit 508 Mandanten, fünf davon anonymisiert und noch zugelassen, bestand danach auch `verify:client-access`, `verify:rls` und den Schemavergleich. Kein echter Altbestand.
- [x] **Veröffentlichte Migrationen sind jetzt geschützt.** `pnpm guard:migrationen` vergleicht sie im CI-Job `quality` mit der Vergleichsbasis und hält bei jeder Änderung an, auch wenn die Basis fehlt. Nachweis: `check-veroeffentlichte-migrationen.test.mjs`. Eine Änderung, die schon in der Basis liegt, erkennt er nicht.
- [x] **Mittel: Verweise ohne Fremdschlüssel** nahmen jede Kennung an. Neun Spalten haben jetzt einen, die übrigen sind mit Grund ausgenommen (`sichtbare-verweise.test.ts`). `form_submission.request_id` bleibt frei: Mit Fremdschlüssel ging ein gesperrtes Formular wieder auf, sobald der Löschlauf die Anforderung entfernte. Das DSGVO-Konzept widersprach dem und ist angepasst. Regeln: REQ-LIFECYCLE-001, DSGVO-OPERATIONAL-RETENTION-001. Nachweis: `formularsperre-db.test.tsx`, `dsgvo-retention-formularsperre-db.test.ts`.
- [x] **Mittel: Eine abgebrochene Migration nannte den Grund nicht,** nur „current transaction is aborted“. Jetzt prüft sie vorher und nennt Spalte, Anzahl und Schritt (`migrationsabbrueche.test.ts` für zwei der drei).
- [x] **Mittel, älter als diese Etappe: Mailanhänge gingen vor Abschluss der Virenprüfung hinaus.** Versand und Abruf verlangen jetzt eine abgeschlossene Prüfung ohne Fund. Die Mail wartet bis zu 24 Stunden, danach gilt sie als gescheitert, mit Hinweis; steht der Server, läuft die Zeit nicht. Regeln: MAIL-OUTBOX-001, DOC-UPLOAD-JOURNAL-001. Nachweis: `mail-outbox.test.ts`, `mail-outbox-virenpruefung-db.test.ts`.
- [x] **Niedrig: Listen verborgener Kennungen.** Zwei Funktionen nannten Mitarbeitenden, was sie nicht sehen dürfen; jetzt liefern sie das Sichtbare. Regeln: RISK-CONFIDENTIAL-ANALYSIS-001, MAIL-INBOX-001. Nachweis: `kennungslisten.test.ts`.
- [x] **Niedrig: Zeit- und Urheberspalten.** Kontakte konnten an eigenen Vorgängen Zeitpunkte verstellen oder leeren und Personen der Kanzlei eintragen. Die Datenbank weist das ab; ihre Uhr und die der App dürfen höchstens 5 Minuten abweichen. Regeln: AUDIT-HASH-CHAIN-001, DOC-RETENTION-CLASS-001. Nachweis: `angriff-kontakt-spalten.test.ts`, `angriff-kontakt-anlegen.test.ts`, `angriff-personal-protokoll.test.ts`.
- [x] **GwG-Vernichtung blieb hängen,** wenn ein Beleg vorher Nachweis in einem anderen Vorgang war: Acht Spalten hielten ihn fest, als die Dateien schon gelöscht waren. Jetzt löst sie diese Verweise; Vorgang und Prüfsumme bleiben. Einen hängenden Beleg schließt erneutes Bestätigen ab. Regel: GWG-RETENTION-DESTRUCTION-001. Nachweis: `gwg-vernichtung-verweise.test.ts`.
- [x] **Übrige niedrige Punkte:** Gespeicherte Links führen nur in die Anwendung (ACCESS-NOTIFICATION-RECIPIENT-001, `interne-adresse.test.ts`). Kontakte erledigen nur Hinweise des eigenen Mandanten (`angriff-kontakt-funktionen.test.ts`). Die DSGVO-Auskunft lässt Dokumente aus Übergaben weg (`angriff-kontakt-auskunft.test.ts`), das DATEV-Manifest den Papierkorb (`route-db.test.ts`). `angriff-personal-plan.test.ts` war einmal rot, wohl wegen eines anderen Index; behoben.

**Danach behoben:**

- [x] **Niedrig: Steuerfrist bei GwG-Belegen, die an fibu gebunden waren.** Eine Funktion entscheidet jetzt für Löschliste, Schutz des Anlagedatums, Vernichtung und Dateisperre (Object Lock), was eine steuerliche Unterlage ist. Die Migration hebt das Ende bei vorhandenen Belegen an. Regeln: GWG-RETENTION-DESTRUCTION-001, FIBU-NACHWEIS-001; dazu unten eine Frage an die Kanzlei. Nachweis: `tcms-gwg-aufbewahrung.test.ts`, `actions-db.test.ts` (unter `admin/gwg-retention`), `gwg-object-lock-extend-db.test.ts`; Gegenprobe 13 Fälle rot.
- [x] **Niedrig: Belegassistent.** Ein Dokument lässt sich nur noch mit der Klasse binden, die zur Art des Vorgangs gehört; daraus folgt die Frist. Regeln: CLIENT-ASSISTANCE-001, DOC-RETENTION-CLASS-001. Nachweis: `angriff-kontakt-dokumente.test.ts`, sechs Fälle.
- [x] **Niedrig: Dokumente einer Analyse ohne Mandant** sieht nur die Leitung, wie die Analyse selbst. In `main` zeigte die Datenbank sie allen in der Kanzlei. Regel: RISK-CONFIDENTIAL-ANALYSIS-001. Nachweis: `kennungslisten.test.ts`.
- [x] **Jobs `db`, `restore`, `upgrade-path` und `quality`** am zusammengeführten Zwischenstand grün (`fe1f63c5b`), danach ebenso, siehe [Prüfläufe](#prüfläufe).
- [x] **Vier Punkte der letzten Durchsicht, alle älter als diese Etappe,** unabhängig nachgeprüft:
  - Zehn Tabellen hatten ein Löschrecht, das kein Ablauf nutzt und das die Festschreibung umging, darunter `client`, `payroll_export` und Nachrichten der Mandantenpost. Es ist entzogen (`rls-cross-tenant.test.ts`, `festschreibung-regeln.test.ts`, `schutzklassen.test.ts`).
  - Eine Zeit ließ sich auf die Rechnung eines anderen Mandanten setzen. Ein Fremdschlüssel verhindert das; die Zeit eines anderen Mandanten im Bestand hält das Update an. Regel: INV-TIME-ENTRY-CLAIM-001. Nachweis: `invoice-festschreibung.test.ts`, `migrationsabbrueche.test.ts`.
  - Ein anonymisierter Mandant konnte nach einer neuen GwG-Prüfung wieder zugelassen sein. Die Datenbank schließt es aus. Beim Zusammenführen fiel auf, dass die Migration dazu keine einzelne Transaktion war und nach einem Abbruch halb stehen geblieben wäre; jetzt ist sie eine. Regel: GWG-ACTIVATION-GATE-001. Nachweis: `gwg-allow-active.test.ts`, `services-db.test.ts` (unter `server/gwg`), `migrationsabbrueche.test.ts`.
  - Während der Ablauflauf einen Mandanten deaktivierte, ging ein gleichzeitig angelegtes Dokument noch durch. Er sperrt den Mandanten jetzt. Nachweis: `mandantensperre.test.ts`, `gwg-expiry-mandate-end-db.test.ts`.

**Offen:**

- [ ] **Verweise ohne Mandantenbindung.** 14 Fremdschlüssel nehmen beim Ändern einen Vorgang eines anderen Mandanten derselben Kanzlei an, etwa zwischen Termin und Terminanfrage oder Bescheid und Erklärung. Dort prüft nur die Anwendung; ACCESS-TENANT-RLS-001 nennt es. Betroffen ist nur die Datenbankrolle der Kanzlei. Die des Portals darf elf der 14 gar nicht schreiben und drei nur beim Anlegen, dort weist die Datenbank ein fremdes Ziel ab. Nachweis: `angriff-portal-verweise.test.ts`, 26 Fälle; ohne den Trigger 16 rot.
- [ ] Rund 35 weitere Tabellen haben ein Löschrecht, das kein Code nutzt. Ein Schutz, den Löschen umginge, fand sich nur am Rand (Lesestand der Mandantenpost).
- [ ] Der nächtliche GwG-Ablauf kann sich mit einem Vorgang verklemmen, der erst protokolliert und dann die erste Zeile zum Mandanten anlegt. PostgreSQL bricht dann einen von beiden ab; nachgestellt. Bei Anonymisierung und Stammdaten war das schon so.
- [x] Niedrig, älter: Hing ein Schritt eines gesperrten Mandanten vom eigenen Vorgang ab, verlangte die Meldung beim Ändern des Jahres Unmögliches. Sie verweist jetzt an Partner oder Admin, ohne Namen. Regel: WORKFLOW-DEPENDENCY-001. Nachweis: `abhaengigkeit-gesperrt-db.test.tsx`, Stand `23e17691b`.
- [x] Niedrig, älter: War dieser Mandant anonymisiert, sah auch die Leitung die Verbindung nicht und konnte sie nicht entfernen; das Jahr blieb fest. Das Entfernen geht jetzt, Angaben zu ihm erscheinen nirgends mehr (`20261231630000`). Nachweis: `abhaengigkeit-gesperrt-db.test.tsx`, [eigene Checkliste](2026-12-30-belegexport-und-anonymisierte-verbindungen.md), Stand `23e17691b`.
- [ ] Restrisiken bei eigenem SQL der Kanzleirolle: Wer einen Speicherort kennt, kann ihn erneut nennen. Den Stand der Virenprüfung setzt die Anwendung.

## Prüfläufe

Lokal mit den Befehlen aus `ci.yml`, je Job in einem eigenen Docker-Daemon. **Alle 14 Jobs sind am Endstand `7d880eb97` grün,** jeder im ersten Anlauf. Für diesen Stand gilt die Tabelle, wo nichts anderes steht. Frühere Läufe stehen im [Bericht zu Etappe 6](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

| Prüfung                                                                       | Ergebnis                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job `quality`: frische Paketinstallation, Prettier, Guards, `docs:check`      | grün, `7d880eb97`                                                                                                                                                                                                                                                |
| Jobs `lint`, `typecheck`, `unit-tests`                                        | grün, `7d880eb97`                                                                                                                                                                                                                                                |
| Job `db`: Datenbanktests, Migrationsprotokoll, SQL-, Schema- und RLS-Abgleich | grün, `7d880eb97`; 2.769 Tests in `packages/db`, 2.717 Web, 421 Worker, 133 Evidence, 25 Mail                                                                                                                                                                    |
| Job `e2e-paranoid`                                                            | grün, `7d880eb97`; 339 von 339                                                                                                                                                                                                                                   |
| Jobs `upgrade-path` (Update von `v0.2.1`) und `restore`                       | grün, `7d880eb97`                                                                                                                                                                                                                                                |
| Jobs `ui-browser`, `ops`, `deploy-readiness`                                  | grün, `7d880eb97`                                                                                                                                                                                                                                                |
| Jobs `e-rechnung`, `fibu-vertrag`, `tcms-vertrag`                             | grün, `7d880eb97`                                                                                                                                                                                                                                                |
| `pnpm fachkatalog:check` und `:diff`                                          | grün, `7d880eb97`, `:diff` gegen `32b33fb1` und `e293d456`; 98 Regeln, 404 Ausnahmen                                                                                                                                                                             |
| Update einer Installation mit angehaltener App über `./taxtronik update`      | von `main` grün, mit Traefik `7d880eb97`, mit nginx `38bb2c935` ([Prüfliste](2026-12-31-umstieg-und-rueckweg.md)); von `v0.2.1` grün, `23e17691b`, am Endstand nicht wiederholt ([Nachweis](2026-12-29-umbau-etappe-6.md#umstieg-und-rückweg-an-installationen)) |

## Tempo gegen main

Gemessen am Stand `38bb2c935`, beide Stände als Produktionsbuild auf denselben Kernen, eine Kanzlei mit 500 Mandanten und 12.506 Dokumenten, je Punkt 48 Aufrufe. Angegeben ist der Median in Millisekunden, `main` → neu. Der Rechner war durch andere Arbeiten belegt; verlässlich ist der Unterschied, nicht der einzelne Wert. Die Protokolle liegen nicht im Repository.

| Seite in der Kanzlei       | Leitung       | Mitarbeitende  |
| -------------------------- | ------------- | -------------- |
| Mailposteingang            | 6.214 → 409   | nicht gemessen |
| Posteingang aus dem Portal | 110 → 53      | 120 → 57       |
| Rechnungen                 | 70 → 62       | 85 → 71        |
| Mandantenakte              | 98 → 96       | 100 → 97       |
| Startseite                 | 76 → 75       | 59 → 71        |
| Aufgaben                   | 90 → 98       | 108 → 115      |
| Dokumente eines Mandanten  | 42 → 50       | 37 → 50        |
| Datei hochladen            | 73 → 85       | 73 → 93        |
| Fristen                    | 240 → 259     | 262 → 277      |
| Kalender                   | 465 → 483     | 475 → 495      |
| Vorgangsliste              | **100 → 130** | 121 → 133      |
| BWA-Import                 | 63 → 74       | **61 → 83**    |

| Seite im Portal  | Kontakt      |
| ---------------- | ------------ |
| Dokumente        | 52 → 56      |
| Nachrichten      | 51 → 62      |
| Eine Anforderung | 47 → 62      |
| Startseite       | **73 → 116** |

- **Überblick:** Von 52 vergleichbaren Messpunkten neben dem Mailposteingang sind 30 um 4 bis 16 ms langsamer, acht um mehr, sieben gleich (höchstens 3 ms Unterschied) und sieben schneller.
- **Drei fallen auf.** Eine zweite Messung, bei der beide Stände abwechselnd liefen, bestätigt sie: Portal-Startseite 28 bis 38 ms langsamer, weil sie bei jedem Aufruf nach abgewiesenen Dateien sucht; Vorgangsliste der Leitung 15 bis 29, weil sie überfällige Schritte einzeln zählt; BWA-Import der Mitarbeitenden 12 bis 19, weil die Sitzung zweimal geprüft wird. Die ersten beiden sind inzwischen verbessert. In dieser zweiten Messung blieben 9 bis 16 und 5 bis 14 ms Rückstand, mit einer abgewiesenen Datei auf der Portal-Startseite rund 44 und bei 1.500 überfälligen Schritten in der Vorgangsliste rund 14.
- **20 Nutzer zugleich:** nach dem Aufwärmen 933 und 956 statt 904 und 898 ms je Aufruf bei gleichem Durchsatz (rund 20 statt 21 Aufrufe je Sekunde). In den ersten 45 Sekunden nach dem Start ist der neue Stand langsamer: 95 % der Aufrufe dauerten höchstens 1,0 bis 1,4 statt 0,6 bis 0,7 Sekunden.
- **Speicher:** kurz nach dem Start 325 statt 279 MB, verteilt auf Kanzlei, Portal und Lesedienst. Das Web-Image ist kleiner (551 statt 748 MB), das des Workers größer (931 statt 866). Die Mandantenakte lud 337 statt 305 kB JavaScript; das ist behoben (unten).
- **Warum:** Die Datenbank prüft jetzt bei jeder Abfrage den Zugriff und plant dafür länger. Der Webprozess hat keine Verbindung als Eigentümer der Datenbank mehr und prüft die Sitzung deshalb in einer eigenen Transaktion. Das ist der Preis der Trennung.
- **Nicht gemessen:** Portal mit vielen Nutzern, Mailposteingang der Mitarbeitenden, Betrieb hinter einem Proxy.

### Danach verbessert

Kalender, Fristen und Arbeitskorb waren schon in `main` langsam. Am 31. Dezember wurden sie beschleunigt ([Prüfliste](2026-12-31-tempo-kalender-fristen-arbeitskorb.md)). Verglichen ist hier `23e17691b` mit `aa0889665`, abwechselnd an derselben Datenbank, in je zwei Läufen der Umsetzung und einer unabhängigen Prüfung. Median der Differenz in Millisekunden. **Diese Werte lassen sich nicht mit der Tabelle oben verrechnen; für Kalender, Fristen und Arbeitskorb liegt kein neuer direkter Vergleich mit `main` vor.**

| Seite                               | Umsetzung                    | Unabhängige Prüfung          |
| ----------------------------------- | ---------------------------- | ---------------------------- |
| Kalender, Leitung                   | -144 und -140                | -140 und -151                |
| Kalender, Mitarbeitende             | -138 und -129                | -131 und -144                |
| Fristen, Leitung                    | -48 und -35                  | -34 und -41                  |
| Fristen, Mitarbeitende              | -26 und -39                  | -35 und -44                  |
| Arbeitskorb, Leitung                | -26 und -31                  | -25 und -28                  |
| Arbeitskorb, Mitarbeitende          | -28 und -33                  | -32 und -37                  |
| Startseite im Portal                | -18                          | -19 und -18                  |
| Hinweise, Startseite, Mandantenakte | kein gesicherter Unterschied | kein gesicherter Unterschied |

- **Anzeige unverändert:** 276 Seitenaufrufe der Kanzlei je Zugriffsmodell und 40 Portalkontakte zeigten denselben Inhalt.
- **Vorgangsliste:** Ein Index (`20261231640000`) beschleunigt die Zählung überfälliger Schritte. Beide Stände hatten ihn, seine Wirkung steckt deshalb nicht in dieser Tabelle.
- **JavaScript je Seite, gepackt, nach den Build-Dateien:** Kalender 229,5 kB (`main` 229,2, `23e17691b` 260,1), Mandantenakte 271,4 kB (270,2 und 302,2).
- [ ] **Hinweise** brauchen rund 160 ms, etwa die Hälfte davon die Zugriffsregel, die jede Zeile prüft. Grund: Ein Eingriff in Zugriffsregeln ist nicht klein. Ausstehend: eigener Auftrag.
- [ ] **Kalender:** Alle Termine des Monats gehen weiter mit der Seite mit. Ausstehend: Entscheidung, ob „+n weitere“ nachladen soll.

## Gegenprüfung

- [x] `schutzklassen.test.ts` versucht je Tabelle, Person und Befehl den Zugriff und vergleicht exakt mit dem Ziel, seit dieser Etappe in beiden Zugriffsmodi. Was die Messung nicht sieht (Funktionen, Querverweise, Spalten, Systemprozess), prüften die Angriffe und die drei Runden danach. Gegenproben liefen an Zwischenständen, nicht am Endstand.
- [x] Der mit Etappe 5 zusammengeführte Stand ist gesondert angegriffen worden, zuletzt am Stand `c81125806`; Befunde und Behebungen stehen im [Bericht zu Etappe 5](2026-12-29-umbau-etappe-5.md#prüfung-gegen-angriffe).

## Entscheidungen der Kanzlei

- [x] Bestätigt am 28. Dezember 2026 ([Etappe 2](2026-12-28-umbau-etappe-2.md#entscheidungen-der-kanzlei)): Vorleistungen bei gesperrten Mandanten nennen Mandant und Ansprechpartner (`abhaengigkeit-gesperrt-db.test.tsx`).

Alles Folgende sind Auslegungen. Sie gelten jetzt und warten auf Bestätigung, auch die vor 3.5 zu entscheidenden Ausnahmen von der Mandantengrenze.

- [ ] Vorgänge eines gesperrten Mandanten heißen meist „nicht gefunden“. Alternative: „Kein Zugriff“; das verrät, dass es sie gibt. Beim Öffnen der Akte und in Formularen steht „Kein Zugriff auf diesen Mandanten“, auch bei unbekannter Kennung. Die Mandatsstruktur meldet einen gesperrten verknüpften Mandanten, ohne Name. Alternative: auch dort „nicht gefunden“.
- [ ] Mandantenanlage: Die Doppelprüfung meldet einen gesperrten Treffer ohne Namen. Alternative: nichts melden oder den Namen nennen (Frage B4 in der [Liste der Entscheidungen](2026-12-30-umbau-entscheidungen.md#b-spürbar-für-mitarbeitende-oder-mandanten)). Wer im eingeschränkten Modus einen Mandanten anlegt, hat danach keinen Zugriff. Alternative: automatisch zuständig machen.
- [ ] Mandatszuständigkeiten trägt beim Anlegen ein, wer Mandanten anlegen darf; danach ändert sie nur die Leitung. Alternative: auch die zuständige Person. Partner ändern am eigenen Konto auch die Berufsträgerqualifikation, nicht aber Rollen und Rechte. Alternative: nur Admin.
- [ ] Eine Sammelerledigung von Steuerterminen scheitert ganz, wenn ein Termin nicht zugänglich ist. Alternative: die übrigen erledigen und den Rest nennen.
- [ ] In der Datenbank lesen alle Mitarbeitenden das ganze Prüfprotokoll und den Personalbestand mit Rollen. In der Anwendung öffnet beides nur die Leitung; die Startseite zeigt anderen nur Ereignisse zu Mandanten, die sie öffnen dürfen. Alternative: Einträge zu gesperrten Mandanten ausblenden; dafür fehlt dem Protokoll eine Mandantenspalte (Befund 10).
- [ ] Ohne Mandant: Termine, Dokumente, Ordner und Telefonnotizen sehen alle Mitarbeitenden (Alternative: nur Beteiligte und Leitung), interne Aufgaben Ersteller, Zugewiesene und Leitung, interne Zeiten die Person und die Leitung (Alternative: beides alle), Risikoanalysen und Recherchen nur die Leitung (Alternative: auch die anlegende Person). Das gilt für die Datenbank; die Anwendung zeigt interne Zeiten nur der Person selbst und hat für Analysen ohne Mandant keine Seite.
- [ ] Verantwortliche für eine Markierung in einer Risikoanalyse sehen sie ohne Zugriff auf den Mandanten nicht. Alternative: Zugriff auf diese eine Markierung.
- [ ] Nach Entzug des Zugriffs liest und beendet eine Person ihre eigene laufende Zeit, legt aber keine neue an (M89 der Vollprüfung). Alternative: nur die Leitung beendet sie. Begonnene Übertragungen (Workflow-Schritt, Tax-CMS, ELSTER) werden unter ihrem Namen zu Ende verbucht. Alternative: abbrechen und die Leitung benachrichtigen.
- [ ] Der Teamkalender unterscheidet Urlaub und sonstige Abwesenheit. Vorschlag: nur „abwesend“ zeigen. Eintragen kann nur die betroffene Person. Alternative: auch die Leitung.
- [ ] Prüferkonten sehen nur lesend, was ihre Freigabe in fibu umfasst (Journal, Konten, Belege, Exporte), öffnen nur Dateien, die an fibu gebunden sind, nie Lohnunterlagen, und erhalten keine Hinweise. Alternative: alle Buchungsbelege und Hinweise zum zugeordneten Mandanten.
- [ ] Jeder aktive Kontakt des Mandanten lädt abgesendete Anlagen; nach Entzug der Freigabe bleibt im Nachrichtenverlauf der Name der selbst geschickten Datei stehen. Alternative: nur, wer sie gesendet hat, danach auch ohne Namen. Zieht ein Kontakt eine Terminanfrage zurück, gelten die Hinweise dazu bei allen Kontakten des Mandanten als erledigt. Alternative: nur bei ihm.
- [ ] Ein Formular ohne eingefrorenen Stand ist im Portal gesperrt. Alternative: wie bisher die aktuelle Vorlage zeigen.
- [ ] Namen ausgeschiedener Mitarbeitender bleiben an alten Vorgängen sichtbar. Alternative: „Kanzlei“.
- [ ] Welche Angaben ein Kontakt nicht lesen soll (Befund 22), ist aus Feldnamen und Portalansicht abgeleitet. Zu bestätigen ist die Liste in `portalrechte.ts`.
- [ ] Der ausgewählte Unterzeichner darf auch nach Ende seines Zugangs unterschreiben. Alternative: Link beim Entzug sperren.
- [ ] Sieht die Person den Rechnungsbeleg nicht, brechen Versand, Freigabe und Storno eines Entwurfs ab und verweisen an die Leitung. Alternative: ohne Beleg weitermachen; der Mandant bekäme eine Rechnung ohne Datei.
- [ ] An versendeten Rechnungen ist der Versandzeitpunkt fest, fehlende Belegverweise sind einmal nachtragbar, das Zahlungsdatum bleibt in der Datenbank in jedem Status änderbar. Die Anwendung setzt es nur einmal, mit „Als bezahlt markieren“. Alternative: keine Nachträge, Zahlungsdatum nach Zahlung oder Storno fest.
- [ ] GwG-Prüfungen, die ohne Freigabe abgelehnt oder abgelaufen sind, bleiben in der Datenbank änderbar; die Anwendung sperrt sie und bietet eine neue Prüfung an. Alternative: auch in der Datenbank fest. Lohnangaben sind ab Abgabe durch die beschäftigte Person fest. Alternative: erst nach Bestätigung durch den Arbeitgeber.
- [ ] Anforderungen und Formulare erledigen nur Workflow-Schritte desselben Mandanten. Alternative: jeden verknüpften Schritt.
- [ ] Verborgene Ausweisseiten machen eine Identität unbestätigt. Alternative: übergehen; dann gälte ein Widerspruch als geklärt. Nachtrag vom 31. Dezember 2026: keine Entscheidung nötig. Wer eine GwG-Prüfung öffnen darf, sieht heute alle ihre Seiten; die Regel ist Vorsorge.
- [ ] Die Anwendung kann einen Mandanten nicht löschen, nur anonymisieren. Alternative: löschen zulassen; Dokumente, Termine und Telefonnotizen blieben dann ohne Mandant stehen und wären für alle sichtbar.
- [ ] **Neu:** Die 16 Rücknahmeskripte bleiben und sind bei jeder Änderung an einer Policy mitzupflegen (rund 2.160 Zeilen). Alternative: entfernen; zurück geht es dann nur mit dem Backup.
- [ ] **Neu:** Verweise ohne Mandantenbindung sind nur dokumentiert. Alternative: je Verweis Fremdschlüssel, Index und Bestandsprüfung; jede davon kann das Update anhalten.
- [ ] Ein anonymisierter Mandant ist nie zugelassen, auch nicht nach einer neuen GwG-Prüfung. Alternative: wieder zulassen. Formulare, Einladungen und Verweise nimmt die Datenbank weiter an. Alternative: sperren.
- [ ] Der DATEV-Belegexport nennt die Anzahl verborgener Belege ohne Titel. Alternative: Export nur, wenn die Person alle sieht.
- [ ] Die DSGVO-Auskunft eines Kontakts nennt nur Dokumente, die er selbst hoch- oder heruntergeladen hat und deren Freigabe noch besteht, auch gelöschte und auch nach Ende seines Zugangs. Alternative: auch solche mit zurückgenommener Freigabe, wie in `main`. **Offener Konflikt:** Nach der Regel DSGVO-CONTACT-EXPORT-001 erscheint nur, was der Kontakt im Portal selbst öffnen darf; gelöschte Dokumente und solche nach Ende des Zugangs gehören danach nicht hinein. Nicht aufgelöst (A14).
- [ ] Kontakte dürfen offene Tax-CMS-Nachweise entfernen, auch von der Kanzlei angehängte (Befund 30). Alternative: nur eigene; dafür müssten Portal, Tax-CMS und Datenbank den Urheber prüfen.
- [ ] Das Portal erfährt zu einer bekannten Kennung den Namen jeder Person der Kanzlei (Befund 36). Alternative: nur zu Zuständigen und Personen in eigenen Vorgängen; Nachweise des Tax-CMS zeigen andere dann ohne Namen.
- [ ] Wird der Tagesabschluss dreimal überholt, ist er von Hand zu wiederholen. Alternative: dabei alle Schreibvorgänge rund drei Sekunden anhalten.
- [ ] Die Seite „Dokumente eines Mandanten“ bleibt trotz 49 bis 81 % mehr Datenbankzeit (2 bis 4 ms; auf der ganzen Seite gegen `main` 8 bis 13). Alternative: weitere Abfragen zusammenfassen.
- [ ] **Neu:** Dokumente zu einer Risikoanalyse ohne Mandant sieht nur die Leitung. Alternative: nicht vertrauliche für alle, wie bisher in der Datenbank; dann kann ein Dokument eines gelöschten vertraulichen Mandanten sichtbar werden.
- [ ] **Neu:** Ein GwG-Beleg, der an fibu gebunden war, gilt als steuerliche Unterlage und wird erst nach zehn Jahren vernichtet, auch wenn fibu ihn nicht angenommen hat. Alternative: acht Jahre wie ein Buchungsbeleg, oder nur die GwG-Frist. Nachtrag vom 31. Dezember 2026: keine Entscheidung nötig, über die Anwendung entsteht der Fall nicht, auch nicht in `main`. Die Vernichtung löst Verweise anderer Vorgänge auf den Beleg; ist er im Tax-CMS noch verknüpft, lehnt die Anwendung ab. Alternative: bei jedem Verweis ablehnen; fällige Belege blieben dann liegen.
- [ ] **Neu:** Mails mit Anhang warten bis zu 24 Stunden auf die Virenprüfung. Alternative: kürzer; bei einem Ausfall des Scanners scheitern sie dann früher.
- [ ] **Neu:** Verweise ins Leere bleiben beim Update als Nachweis stehen. Alternative: leeren; die Angabe geht verloren. Zeilen mit falschem Mandanten halten es an. Alternative: zulassen; die Trennung bliebe dort verletzt.

## Offen

Außer den offenen Punkten oben:

- [ ] `workflow-n8n-dispatch.ts` nimmt die handelnde Person aus der Zeile. Nur gelesen, ohne Test. In der gemeinsamen Tabelle `tax_news_item` kann eine Person unter der Adresse eines eigenen Feeds Meldungen für andere Kanzleien anlegen.
- [x] SP-01, SP-02, SP-08 und SP-09 aus dem Umbauplan: behoben, siehe 3.1 und 3.6.
- [ ] Trennung der Mandanten nur durch die Anwendung (Etappe 2, B8; S3): je Tabelle behoben, siehe 3.3 und 3.5. Offen bleiben die Grenzen aus den Angriffen.
- [x] Abweichungen aus Etappe 2 (B4): Prüferkonten und DSGVO-Status sind behoben (`regelgleichstand-db.test.ts`). Auch zum anonymisierten Mandanten urteilen Anwendung und Datenbank gleich (`fibu-mandat-gleichstand-db.test.ts`).
- [ ] Aus Etappe 1 und 2 offen: erster Lauf in Forgejo und seine Zeiten, Bedienprobe der Tax-CMS-Anzeigen, Nachschau zu SP-10 in der Installation, GwG-Vernichtung im Webdienst, Löschrecht des Workers an Sicherungen, `setup.ps1` nur gelesen, Dateien aus nie gespeicherten Wissensentwürfen, Partner beim Löschen von Prompt-Vorlagen, Vorleistung bei abgebrochenem Vorgang, M2 der Vollprüfung; dazu die [übrigen Punkte](2026-12-28-umbau-etappe-1.md#übernommene-offene-punkte).
- [ ] Grenzen der Messung je Tabelle (Etappe 2, B8): Trigger, CHECK-Bedingungen und Fremdschlüssel sind dabei abgeschaltet; die Portalrechte im Ziel stammen aus dem Code, nicht aus einer Fachregel.
- [ ] Fachliche Freigabe: Alle 98 Regeln sind ungeprüft.
