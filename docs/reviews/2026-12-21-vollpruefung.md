# Vollprüfung der Kanzleikonsole vom 21. Dezember 2026

Geprüft wurde `forgejo/main` auf `743580e6` (19. Dezember) auf Fehler, Sicherheit, Performance und
Redundanz. In diesem Lauf wurde kein Code geändert. Alle Läufe nutzten eine eigene Datenbank mit
synthetischen Daten; Kanzleiakten und Produktivsysteme waren nicht beteiligt.

Seit dem 23. Dezember sind alle 247 Befunde behoben, siehe
[Nachtrag](#nachtrag-vom-23-dezember-2026). Der übrige Text beschreibt den Stand vom 21. Dezember.

Frühere Berichte: [Vollprüfung vom 20. November](2026-11-20-vollpruefung.md) ·
[Code-Sweep vom 1. Dezember](2026-12-01-codesweep.md) ·
[Abschluss der fibu-Anbindung](2026-12-17-fibu-abschluss.md) ·
[Wacklige CI-Tests](2026-12-19-wacklige-ci-tests.md).

Der fibu-Dienst mit seiner Anbindung in der Konsole und das Repository von Tax-CMS sind nicht Teil
dieses Berichts. Dafür laufen eigene Prüfungen.

## Nachtrag vom 23. Dezember 2026

Alle 247 Befunde und 272 weitere Fehler und Lücken, die dabei auffielen, sind behoben. Zu jedem
gibt es einen ausgeführten Test oder eine Bedienprobe und eine zweite, unabhängige Prüfung:
[Behebung](2026-12-21-vollpruefung-nachweise/behebung.md). Danach suchten unabhängige Prüfer in
19 Runden am Gesamtstand nach Wechselwirkungen, übersehenen Stellen und Fehlern in den Behebungen;
ihre Funde sind darin enthalten.

Der Stand war ein lokaler Arbeitsstand auf Basis von `743580e6`. Seit dem 26. Dezember ist er auf
`main`, zusammengeführt mit dem fibu-Stand
([Nachtrag](2026-12-21-fibu-anbindung-pruefung.md#nachtrag-vom-26-dezember-2026)). In der Forgejo-CI
fehlen weiter die Jobs, die Docker brauchen.

Weitere Nachweise: [Widersprüche](2026-12-21-vollpruefung-nachweise/widersprueche.md) zwischen Regel,
Code, Test und Dokumentation · [Abgleich früherer
Berichte](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).

### Läufe am Endstand

Alle 13 Jobs aus `ci.yml` liefen am 23. Dezember lokal in Linux-Containern, mit den Schritten,
Diensten und Datenbankrollen der Workflow-Datei. Lange Jobs waren auf mehrere Container verteilt.

| Job                | Ergebnis                                                                               |
| ------------------ | -------------------------------------------------------------------------------------- |
| `quality`          | grün, darunter die frische Installation mit leerem pnpm-Store und das Fachkatalog-Gate |
| `lint`             | grün                                                                                   |
| `typecheck`        | grün                                                                                   |
| `unit-tests`       | 12 584 Tests bestanden, 60 ausgelassen                                                 |
| `db`               | RLS 1193, Web 1532, Worker 235, Evidence 105, Mail 24, Mandate 8; Drift-Prüfungen grün |
| `e2e-paranoid`     | 302 Browsertests am Produktions-Build bestanden, keiner wiederholt                     |
| `ui-browser`       | 128 bestanden: 32 je Lauf, zweimal Chromium, zweimal Firefox, drei Zeitzonen           |
| `ops`              | 406 Tests und shellcheck grün, ohne PowerShell                                         |
| `upgrade-path`     | Update vom letzten Release und drei Altbestände grün, danach RLS 1193                  |
| `restore`          | grün, darunter 18 Tests der Tax-CMS-Rücksicherung                                      |
| `deploy-readiness` | grün                                                                                   |
| `e-rechnung`       | grün (KoSIT)                                                                           |
| `fibu-vertrag`     | 10 bestanden                                                                           |

Danach änderten sich nur noch ein Test der Betriebs-CLI und die Dokumentation. `quality`, `lint` und
`ops` liefen deshalb am endgültigen Stand noch einmal, ebenfalls grün.

Diese Läufe gelten für den Stand mit BullMQ 5. Danach kam das Update auf BullMQ 6 hinzu; seine Läufe
stehen im [Bericht dazu](2026-12-23-bullmq-6.md#läufe).

- **Außerhalb von `ci.yml`:** Der Secret-Scan aus `security.yml` (gitleaks 8.29.0) meldet nichts. Die
  sechs Redis-Tests, die `unit-tests` auslässt, und die drei Skripttests unter Windows PowerShell 5.1
  bestehen.
- **Ausgelassen:** 44 Tests gegen einen echten Tax-CMS-Dienst; sie laufen auch in der CI nicht. Die
  zehn Vertragstests des fibu-Clients laufen in `fibu-vertrag`.
- **Nicht gelaufen:** die PowerShell-7-Tests unter Linux, der Bau der Images und ihr Scan sowie
  Renovate.
- Die Typprüfung brach in einem früheren Durchgang einmal mit einem Absturz von `tsc` ab. Die beiden
  Läufe danach waren grün.

### Offen

- [ ] **Forgejo-Lauf** der Jobs mit Docker und PostgreSQL. Lint, Typecheck, Unit-, UI- und
      Ops-Tests, KoSIT, Dependency-Audit und Secret-Scan sind dort am 26. Dezember grün gelaufen, die
      übrigen lokal ([Läufe](2026-12-23-bullmq-6.md#läufe-am-übertragenen-stand)).
- [ ] **Image-Scan und Renovate:** Der neue Runner hat weiter keinen Docker-Zugang, siehe
      [CI und Betrieb](#ci-und-betrieb). Das kann nur der Betrieb beheben.
- [x] **Dependency-Audit:** war rot. Die Meldung zu `cron-parser`
      (GHSA-r9w7-75q6-r884, mittel) erschien am 21. Dezember um 23:41 Uhr. Korrigiert ist sie nur
      über `bullmq` 6; Hauptversionen brauchen laut `renovate.json` eine eigene Freigabe. Erreichbar
      war die Lücke hier nicht: Alle Zeitpläne stehen fest im Code. Nach dieser Freigabe am 23. Dezember behoben: [BullMQ 6](2026-12-23-bullmq-6.md).
- [ ] **Fachliche Freigabe:** Alle geänderten Regeln sind ungeprüfte Entwürfe. Die Fragen an
      Berufsträger stehen unter
      [Widersprüche](2026-12-21-vollpruefung-nachweise/widersprueche.md#entscheidung-eines-berufsträgers-nötig),
      die vorläufigen Festlegungen unter [Zu entscheiden](#zu-entscheiden).
- [ ] **Leitweg-ID:** fehlt in den Stammdaten; braucht ein neues Feld samt Regel.
- [ ] **Nicht abgenommen:** Microsoft 365, ein echter Mailserver, eine externe TSA, der Tax-CMS-Dienst
      und die ELSTER-Bridge wurden nur an Attrappen geprüft.
- [ ] **CSV-Exporte** von Mandanten, Rechnungen und Anforderungen nennen Art, Status und Priorität als
      interne Codes. Ob dort Bezeichnungen stehen sollen, ist zu entscheiden: Auswertungen außerhalb
      von TaxTronik können sich auf die Codes stützen.
- [ ] **Tax-CMS, eigenes Repository:** Der Abruf offener Mitteilungen kennt kein Weiterblättern; 50
      zurückgestellte halten jüngere bis zu sieben Tage auf. Drei Schreibwege nennen den gesehenen
      Stand nicht. Die Profilregeln geben den B2B-Anteil mit Dezimalpunkt aus.
      Meldungen im Mandantenportal liefert er nur bis zur 20. und ohne Gesamtzahl.
- [ ] **fibu-Modul:** Seine Seiten und Dienste wurden nicht geändert. Die Portalseiten von taxone haben
      noch keinen Schutz gegen einen Profilwechsel in einem anderen Tab. Zu prüfen ist dort auch, ob
      ELSTER-Übermittlungen und Abholungen nach einem Restore ein zweites Mal hinausgehen.

### Zusammengeführter Stand vom 26. Dezember 2026

Dieser Stand und die Behebung der fibu-Anbindung liegen zusammen auf
`claude/pruefung-abschluss-2026-12-25`. Welche Prüfungen dort liefen und welche fehlen, steht im
[Bericht zur fibu-Anbindung](2026-12-21-fibu-anbindung-pruefung.md#nachtrag-vom-26-dezember-2026). Die
offenen Punkte oben gelten weiter.
Eine [Nachprüfung vom selben Tag](2026-12-26-nachpruefung.md) fand und behob weitere Fehler.

### Vor dem nächsten Release

- Dumps aus der Zeit vor der Migration `20261006160000` nimmt die Rücksicherung nicht an; sie nennt
  den Weg über das alte Release.
- `20261222115000` widerruft einmalig offene Arbeitnehmerlinks zu Vorgängen mit gespeicherten Angaben.
  Die Kanzlei stellt sie bei Bedarf neu aus.
- Ein laufender Sanktionsabgleich, der an eine GwG-Prüfung gebunden ist, muss wiederholt werden.
- Vorbereitungen der Mandatsübergabe mit offenen Bescheiden müssen neu vorbereitet werden.
- Installationen mit kopierter nginx-Vorlage muss der Betreiber selbst anpassen.
- Alte Steuerterminvorgaben mit den Werten 1 und 0 lassen sich nicht von einer bewussten Wahl
  unterscheiden und sollten gesichtet werden.

Lesende Abfragen für den Altbestand:

```sql
-- Storno eines Korrekturbelegs
SELECT i.id, i.number FROM invoice i JOIN invoice o ON o.id = i.storno_of_id
WHERE o.storno_of_id IS NOT NULL;
-- offene Ausweis-Anforderung zu einem abgelösten Nachweis
SELECT r.id, r.title FROM request r JOIN gwg_id_document d ON d.id = r.linked_gwg_id_document_id
WHERE d.superseded_at IS NOT NULL AND r.closed_at IS NULL;
-- Steuerterminvorgaben aus der alten Voreinstellung
SELECT client_id, kind, auto_request, reminder_days_before, staff_lead_days
FROM tax_schedule_config
WHERE active AND reminder_days_before = 1 AND staff_lead_days = 0;
```

## Ergebnis

| Schwere | Fehler | Sicherheit | Performance | Redundanz | Summe |
| ------- | ------ | ---------- | ----------- | --------- | ----- |
| Hoch    | 14     | 3          | 0           | 0         | 17    |
| Mittel  | 92     | 9          | 3           | 1         | 105   |
| Niedrig | 92     | 5          | 10          | 18        | 125   |
| Summe   | 198    | 17         | 13          | 19        | 247   |

Am schwersten wiegen Abläufe, die im Alltag scheitern: Benachrichtigungen an andere Personen brechen
die auslösende Aktion ab ([H7]), die Rücksicherung ist auf zwei Wegen defekt ([H8], [H9]), und
offene Steuertermine verschwinden beim Umschalten der Dauerfrist ([H5]). Vertrauliche Angaben
erreichen in drei Fällen die falsche Stelle ([H1], [H2], [H3]), in einem vierten landen sie im
falschen Personalvorgang ([H4]).

Ein Weg, auf dem ein Portalkontakt Daten eines fremden Mandanten oder eine Kanzlei Daten einer
anderen Kanzlei erreicht, fand sich nicht. `pnpm audit` meldet keine bekannten Schwachstellen.

## Prüfstand

Siebzehn Bereichsprüfungen und neun Nachprüfungen von Lücken haben den Code gelesen und Fehler
nachgestellt. Danach versuchten unabhängige Gegenprüfer mit eigenem Code, jede Meldung zu
widerlegen. Von 254 gegengeprüften Meldungen wurden 229 bestätigt, 24 teilweise bestätigt und 1
widerlegt; nach dem Zusammenlegen gleicher Ursachen bleiben 247 Befunde. Zwei davon ([H15], [N46])
kamen erst in der letzten Gegenprüfung hinzu; [H15] hat die Hauptprüfung selbst nachgestellt, [N46]
hat keine zweite Prüfung.

- **Nachgestellt:** Ein Gegenprüfer hat das Verhalten mit eigenem Code oder SQL ausgeführt.
- **Zweifach nachgestellt** oder **zusätzlich im Browser:** Die Hauptprüfung hat es außerdem selbst
  ausgeführt ([Protokoll](2026-12-21-vollpruefung-nachweise/bedienproben.md)).
- **Am Code nachgelesen:** Zwei Prüfer haben die Stelle gelesen, ein Lauf steht aus.
- **Teilweise bestätigt:** Der Text nennt nur den bestätigten Teil der ursprünglichen Meldung.

Nachweise, betroffene Stellen und Behebungsvorschläge stehen je Nummer unter
[Hoch und Mittel](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md) und
[Niedrig](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md). Hoch bedeutet Datenverlust, Zugriff
Unbefugter, falsche Frist, falscher Beleg oder Ausfall im Normalbetrieb; Mittel klar falsches
Verhalten unter realistischen Bedingungen; Niedrig Randfälle und Aufräumarbeiten.

## Gemeinsame Ursachen

Viele Befunde gehen auf wenige Ursachen zurück. Wer die Ursache behebt, erledigt mehrere Punkte und
verhindert neue.

- **Die Datenbank ist strenger als der Code, und Tests mit Mocks verdecken das.** Policies, Trigger
  und Positivlisten lehnen ab, was die Anwendung für erlaubt hält: [H7], [H13], [H14], [H15], [M45],
  [M46], [M29], [M30], [M56], [M69]. Abhilfe: je Aktion ein DB-Test mit der echten Funktion und der
  App-Rolle.
- **Formulare behalten alte Werte.** Felder mit `defaultValue` oder Startzustand übernehmen einen
  neuen Datensatz nicht, solange der `key` fehlt, und springen nach dem Absenden auf Ausgangswerte
  zurück: [H4], [M78], [M79], [M80], [M84], [M85], [M77], [M33], [M34], [M44]. Abhilfe: gemeinsame
  Formularhülle und ein Struktur-Guard.
- **Deutsche Zahlen und leere Felder werden falsch gelesen.** Tausenderpunkt, Bruch oder leerer Text
  werden still zu einem anderen Wert: [H10], [H6], [M38], [M28], [M74], [M87], [M88]. Abhilfe: ein
  gemeinsames Betragsfeld mit deutschem Parser.
- **Veraltete Seiten überschreiben neuere Stände.** Formulare schreiben alle Felder ohne Vergleich
  mit dem geladenen Stand: [M9], [M14], [M33], [M43], [N58], [N85].
- **PDF und XML der Rechnung entstehen getrennt.** Der lesbare Beleg weicht vom Datensatz ab: [H11],
  [H12], [M16].
- **Ein Fehler hält alle folgenden auf.** Schleifen über Kanzleien, Postfächer und Feeds fangen
  Fehler nicht einzeln ab: [M97], [M60], [M45], [N11], [N50], [N97], [N46].
- **Kein Test übt die Wiederherstellung so, wie der Betrieb sie ausführt.** Die Tests ersetzen den
  Aufruf oder nutzen einen gleichen Schemastand: [H8], [H9], [M101]. Abhilfe: ein CI-Lauf, der ein
  Backup der vorigen Version über das Betriebsskript in eine neuere Datenbank einspielt.
- **Die Anonymisierung erfasst nicht alle Tabellen.** [M8], [M37], [N3] lassen Klartext stehen.
  Abhilfe: ein Guard, der jede Tabelle mit Mandantenbezug einem Löschweg zuordnet.

## Hoch

- [x] **H1: Portal zeigt interne Terminnotizen sowie Termine der Art Intern und Privat.**
      Nachgestellt. Das Mandantenportal zeigt zu jedem mit dem Mandanten verknüpften Termin auch die
      Kanzleinotizen sowie Termine der Art Intern und Privat. Abfrage und Kalender-Abo filtern die
      Terminart nicht, und das Kanzleiformular weist nicht darauf hin. Das Kalender-Abo gibt nur die
      Titel weiter, nicht die Notizen. Behebung: Portalabfrage und iCal-Route auf Mandantentermine
      beschränken und das Notizfeld nicht ausgeben, mit einem Test je Terminart für Seite und iCal.
      Zu entscheiden: Welche Terminarten sieht der Mandant, und braucht es ein eigenes Feld „Hinweis
      an den Mandanten“ (auch für Notizen aus angenommenen Terminanfragen)?
      [appointments/page.tsx:49](<../../apps/web/src/app/portal/(protected)/appointments/page.tsx>) ·
      [appointments/page.tsx:123](<../../apps/web/src/app/portal/(protected)/appointments/page.tsx>) ·
      [\[token\]/route.ts:88](../../apps/web/src/app/api/portal/ical/[token]/route.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h1) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h1)
- [x] **H2: Arbeitgeber kann die Personalangaben des Arbeitnehmers über einen selbst ausgestellten
      Link lesen.** Nachgestellt. Hat der Arbeitnehmer Angaben zwischengespeichert oder gibt die
      Kanzlei den Vorgang zurück, kann der Arbeitgeberkontakt im Portal einen neuen Arbeitnehmerlink
      ausstellen, selbst einlösen und die gespeicherten Angaben (IBAN, Steuer-ID,
      Krankenversicherung, weitere Beschäftigung) lesen. Die Sitzung des Arbeitnehmers endet dabei,
      ein Audit-Eintrag entsteht nicht. Ursache: issueEmployeeInvite prüft nur, ob eingereicht
      wurde, nicht ob schon Angaben vorliegen; das widerspricht PAYROLL-INTAKE-001. Behebung: Im
      Portal die Neuausstellung sperren, sobald Arbeitnehmerantworten oder -anlagen gespeichert sind
      (dann nur noch durch die Kanzlei), zusätzlich per Policy oder Trigger auf
      payroll_employee_invite absichern, Ausstellung auditieren und beide Fälle (Zwischenstand, nach
      Rückgabe) als DB-Test festhalten. Zu entscheiden: Wer darf nach begonnener Eingabe einen
      Ersatzlink ausstellen: nur die Kanzlei, oder der Arbeitgeber mit leerem bzw. verborgenem
      Datensatz? [payroll/service.ts:174](../../apps/web/src/server/payroll/service.ts) ·
      [payroll/service.ts:217](../../apps/web/src/server/payroll/service.ts) ·
      [payroll/actions.ts:39](<../../apps/web/src/app/portal/(protected)/payroll/actions.ts>) ·
      [payroll/page.tsx:82](<../../apps/web/src/app/portal/(protected)/payroll/page.tsx>) ·
      [PAYROLL-INTAKE-001](../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h2) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h2)
- [x] **H3: Objektspeicher ohne Anmeldung im selben Netz wie n8n: Dokumente lesbar, gesperrte
      Fassungen löschbar.** Nachgestellt. Der Filer des Objektspeichers ist im gemeinsamen
      Containernetz ohne Anmeldung erreichbar und umgeht die Object-Lock-Sperre. Ein n8n-Workflow
      konnte ein bis 2036 gesperrtes Dokument ohne Zugangsdaten lesen und endgültig löschen. Nötig
      ist Zugang zum n8n-Editor, zu einem Container im selben Netz oder zum Host; die Zusage in ADR
      0005 stimmt damit nicht. Behebung: Objektspeicher in ein eigenes internes Netz ohne n8n legen,
      Filer und Master per JWT absichern, ihre Host-Ports in Produktion entfernen, den SSRF-Schutz
      von n8n einschalten und ADR 0005 berichtigen; Compose-Test für die Netztrennung.
      [docker-compose.yml:196](../../infra/compose/docker-compose.yml) ·
      [docker-compose.yml:204](../../infra/compose/docker-compose.yml) ·
      [docker-compose.app.yml:446](../../infra/compose/docker-compose.app.yml) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h3) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h3)
- [x] **H4: Personalfragebogen: Beim Wechsel der Person landen Lohn- und Personalangaben im falschen
      Vorgang.** Nachgestellt, zusätzlich im Browser. Wechselt die Kanzlei in der
      Personalfragebogen-Liste von Vorgang A zu B, bleiben Eingaben und Auswahlfelder von A im
      Formular stehen; „Kanzleientwurf speichern“ schreibt sie ohne Konfliktmeldung in Vorgang B.
      Auch der zuvor erzeugte Arbeitnehmerlink von A steht weiter unter B. Ursache: Die
      Detailansicht hat keinen key je Vorgang, die Felder arbeiten mit defaultValue. Behebung:
      &lt;PayrollDetailView key={detail.id} …> setzen (bei Bedarf mit Revision) und mit einem
      Komponententest absichern, der von A nach B wechselt und Feldwerte, Auswahlfelder und Link
      prüft. [payroll/page.tsx:107](<../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
      [payroll/page.tsx:97](<../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
      [payroll-fields.tsx](../../apps/web/src/components/payroll-fields.tsx) ·
      [payroll-action-form.tsx:25](../../apps/web/src/components/payroll-action-form.tsx) ·
      [PAYROLL-INTAKE-001](../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h4) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h4)
- [x] **H5: Abschalten von Dauerfristverlängerung oder „beraten“ löscht laufende Steuertermine
      ersatzlos.** Nachgestellt, zusätzlich im Browser. Schaltet man Dauerfristverlängerung oder
      „beraten“ ab, löscht die Aktion alle noch offenen Termine der Art und erzeugt sie neu. Liegt
      die neu berechnete Fälligkeit bereits in der Vergangenheit, entsteht kein Ersatztermin: Die
      noch offene Erklärung verschwindet ohne Hinweis aus der Fristenliste. Der Kommentar „kommen
      korrekt neu materialisiert zurück“ trifft hier nicht zu. Behebung: Beim Neuplanen Termine nur
      ersetzen, wenn ein neuer Termin entsteht, und bereits verstrichene Fälligkeiten als überfällig
      weiterführen; DB-Test für beide Schalter mit Fälligkeit zwischen altem und neuem Datum.
      [tax-schedule/actions.ts:261](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
      [tax-schedule/actions.ts:136](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
      [materialize.ts:480](../../packages/tax/src/materialize.ts) ·
      [TAX-DEADLINE-AUTOREQUEST-001](../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md) ·
      [TAX-CONTROL-STATUS-001](../fachkatalog/regeln/fristen-und-bescheide/tax-control-status-001-fristenkontrollbuch.md) ·
      [TAX-DEADLINE-ANNUAL-001](../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-annual-001-jahreserklaerungen.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h5) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h5)
- [x] **H6: Bescheide mit Bekanntgabe durch Datenabruf lassen sich nicht speichern.** Nachgestellt,
      zusätzlich im Browser. Bescheide mit Bekanntgabe durch Datenabruf lassen sich über das
      Formular nie speichern. Das Auswahlfeld zum Zugangsnachweis sendet immer einen Wert,
      mindestens `''`, die Aktion prüft aber auf !== undefined und wertet `''` als
      Zugangseinwendung. Damit fehlt für diese Bescheide auch jede Fristüberwachung. Behebung:
      Leeren Wert wie „nicht angegeben“ behandeln (Wahrheitswert statt !== undefined); Action-Test
      mit den vom Formular gesendeten Feldern für Datenabruf.
      [notices/actions.ts:304](<../../apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts>) ·
      [new/page.tsx:488](<../../apps/web/src/app/staff/(protected)/clients/[id]/notices/new/page.tsx>) ·
      [TAX-NOTICE-DATARETRIEVAL-001](../fachkatalog/regeln/fristen-und-bescheide/tax-notice-dataretrieval-001-bereitstellung-datenabruf.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h6) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h6)
- [x] **H7: Jede Aktion, die eine andere Person der Kanzlei benachrichtigt, bricht ab.**
      Nachgestellt, zusätzlich im Browser. Sobald eine Staff-Aktion eine andere Person
      benachrichtigt, schlägt sie mit „Datenbankfehler“ fehl und wird vollständig zurückgerollt.
      Nachgestellt für Wiedervorlage, Telefonnotiz, Urlaubsantrag, Krankmeldung, Delegation und
      Rechercheergebnis. Ursache: notify() nutzt create (INSERT … RETURNING), und
      notification_select zeigt STAFF nur eigene oder kanzleiweite Zeilen; aus demselben Grund
      schließt resolveNotificationsTx fremde Hinweise still nicht. Behebung: Anlegen und Schließen
      von Hinweisen für STAFF über eng begrenzte SECURITY-DEFINER-Funktionen führen (Muster
      app.upsert_client_contact_notification) und notification_risk_research_scope nach USING/WITH
      CHECK trennen; DB-Test mit App-Rolle und zwei Personen je Aktion.
      [notification.ts:161](../../packages/db/src/notification.ts) ·
      [notification.ts:362](../../packages/db/src/notification.ts) ·
      [notification.notification_select.sql](../../packages/db/prisma/sql/policies/notification.notification_select.sql) ·
      [notification.notification_risk_research_scope.sql](../../packages/db/prisma/sql/policies/notification.notification_risk_research_scope.sql) ·
      [ACCESS-NOTIFICATION-RECIPIENT-001](../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h7) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h7)
- [x] **H8: `./taxtronik restore` scheitert in jeder Form.** Zweifach nachgestellt. Das
      Betriebsskript übergibt ein `--`, das pnpm durchreicht und der Restore-Parser als unbekannte
      Option ablehnt. Beim Produktions-Restore sind die Dienste dann schon gestoppt, und der
      Neustart bleibt gesperrt. Der dokumentierte Weg zur Wiederherstellung fällt damit im Ernstfall
      aus. Behebung: Das „--“ in run_restore entfernen und einen Test ergänzen, der das echte
      run_restore bis in den Parser von restore.ts laufen lässt.
      [restore.sh:140](../../scripts/ops/restore.sh) ·
      [restore.ts:131](../../apps/web/src/server/backup/restore.ts) ·
      [restore.ts:607](../../apps/web/src/server/backup/restore.ts) ·
      [ops-lib.test.sh:2489](../../scripts/tests/ops-lib.test.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h8) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h8)
- [x] **H9: Ein Backup von vor einem Update lässt sich nicht zurückspielen, sobald das neue Schema
      zusätzliche Tabellen oder Funktionen hat.** Zweifach nachgestellt. Der dokumentierte Rückweg
      nach einem Update mit Migrationen funktioniert nicht: Das Einspielen des
      Vor-Migrations-Backups in die Produktivdatenbank bricht ab, sobald das neue Schema zusätzliche
      abhängige Tabellen oder auch nur eine neue Funktion im Schema app enthält. Die Daten bleiben
      unverändert, aber App, Worker und n8n sind gestoppt und ihr Start ist gesperrt. Ursache:
      pg_restore --clean entfernt nur Objekte aus dem Dump, die Zieldatenbank wird vorher nicht neu
      angelegt. Behebung: Beim Produktions-Restore nach Prüfung des Dumps und Sicherung des
      Ist-Stands die Datenbank neu anlegen wie beim TCMS-Restore (samt Rollenrechten); CI-Fall „Dump
      eines älteren Migrationsstands auf aktuelles Schema“.
      [pg-tools.ts:136](../../packages/db/src/pg-tools.ts) ·
      [restore.ts:674](../../apps/web/src/server/backup/restore.ts) ·
      [restore.sh:165](../../scripts/ops/restore.sh) ·
      [disaster-recovery.md:681](../../docs/operations/disaster-recovery.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h9) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h9)
- [x] **H10: Betragsfelder verfälschen Eingaben mit Tausenderpunkt: aus 1.500 werden 1,50 Euro.**
      Nachgestellt, zusätzlich im Browser. „1.500“ wird bei externen Rechnungen und
      Erklärungsbeträgen in Chromium und Firefox als 1,50 gesendet, während das Feld weiter „1.500“
      zeigt. In der In-App-Rechnung werden aus „2.500,00“ je nach Browser 500, 2,50 oder 0 Euro.
      Ursache sind Zahlenfelder (type=number), die den Punkt als Dezimaltrenner lesen. Externe
      Rechnungen werden sofort als versendet gebucht, ihr Betrag ist danach nicht mehr änderbar.
      Behebung: Gemeinsames Betragsfeld als Textfeld mit inputMode=decimal, Text-State und deutschem
      Parser (Vorlage parseDezimal) an allen Stellen einsetzen, Mehrdeutiges ablehnen, und mit
      Browsertests für „1.500“, „2.500,00“, „2500,00“ und „12,50“ in Chromium und Firefox absichern.
      [external-form.tsx:149](<../../apps/web/src/app/staff/(protected)/invoices/new/external-form.tsx>) ·
      [new/form.tsx:339](<../../apps/web/src/app/staff/(protected)/invoices/new/form.tsx>) ·
      [new/form.tsx:312](<../../apps/web/src/app/staff/(protected)/invoices/new/form.tsx>) ·
      [calculator-form.tsx:98](<../../apps/web/src/app/staff/(protected)/stbvv/calculator-form.tsx>) ·
      [STBVV-CALCULATION-001](../fachkatalog/regeln/rechnungen/stbvv-calculation-001-gebuehrenkatalog.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h10) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h10)
- [x] **H11: StBVV-Rechnung trägt den internen Prüfvermerk auf dem Beleg.** Nachgestellt. Jede aus
      dem StBVV-Rechner übernommene Rechnung trägt den internen Vermerk „Fachlicher Entwurf; vor
      Versand … prüfen“ samt Kalkulations-ID auf der PDF und in der XRechnung. createFeeInvoice
      schreibt ihn in das gedruckte Feld notes. Entwürfe lassen sich nicht bearbeiten, der Vermerk
      und der fest auf leer gesetzte Leistungszeitraum sind vor dem Versand also nicht korrigierbar.
      Behebung: notes bei der Übernahme leer lassen und den Vermerk nur in der Oberfläche oder im
      Audit führen, den Leistungszeitraum im Übernahmeformular abfragen; Test, dass PDF und XML den
      Vermerk nicht enthalten, und create-draft.test.ts:752 anpassen.
      [stbvv/service.ts:211](../../apps/web/src/server/stbvv/service.ts) ·
      [stbvv/service.ts:204](../../apps/web/src/server/stbvv/service.ts) ·
      [zugferd.ts:708](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [xrechnung.ts:319](../../apps/web/src/server/invoicing/xrechnung.ts) ·
      [STBVV-CALCULATION-001](../fachkatalog/regeln/rechnungen/stbvv-calculation-001-gebuehrenkatalog.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h11) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h11)
- [x] **H12: PDF-Rechnung nennt bei Reverse Charge und 0 % USt weder den Grund noch die USt-IdNr des
      Empfängers.** Nachgestellt. Bei Reverse Charge oder steuerbefreiten Rechnungen zeigt die
      lesbare PDF nur „USt (0.00 %) 0,00 €“, ohne Befreiungsgrund, Hinweis auf die
      Steuerschuldnerschaft oder USt-IdNr des Empfängers. Die eingebettete XML enthält diese
      Angaben. generateZugferdPdf wertet reverseCharge, vatExemptionReason und buyer.vatId nicht
      aus; die Beispielrechnung verdeckt das, weil der Hinweis dort im Betreff steht. Behebung:
      Unter dem Summenblock den Befreiungsgrund bzw. den Hinweis auf die Steuerschuldnerschaft aus
      derselben Quelle wie die XML drucken und bei Reverse Charge die USt-IdNr des Empfängers
      ausgeben; PDF-Texttest mit neutralem Betreff für beide Fälle.
      [zugferd.ts:692](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [zugferd.ts:431](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [sample-fixture.ts](../../apps/web/src/server/invoicing/sample-fixture.ts) ·
      [INV-VAT-TOTALS-001](../fachkatalog/regeln/rechnungen/inv-vat-totals-001-steuersummen.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h12) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h12)
- [x] **H13: Vollmacht mit ausgewähltem Ansprechpartner lässt sich nie unterschreiben.**
      Nachgestellt. Wird eine Vollmacht für einen bestehenden Ansprechpartner angelegt, scheitert
      die Unterschrift immer. Die Kanzlei-Benachrichtigung POA_SIGNED fehlt in der Positivliste der
      Datenbankfunktion für Portal-Kontakte, deshalb rollt die gesamte Signatur zurück. Ohne
      ausgewählten Ansprechpartner funktioniert sie. Behebung: POA_SIGNED mit der Ressource
      power_of_attorney per Migration in die Positivliste aufnehmen und einen DB-Test ergänzen, der
      eine Vollmacht mit signerContactId bis SIGNED durchläuft.
      [sign-actions.ts:468](<../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
      [sign-actions.ts:334](<../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
      [migration.sql:63](../../packages/db/prisma/migrations/20260824030000_notification_client_contact_insert/migration.sql) ·
      [new/form.tsx:71](<../../apps/web/src/app/staff/(protected)/poa/new/form.tsx>) ·
      [POA-SIGNING-CONFIRMATION-001](../fachkatalog/regeln/vollmachten-und-signaturen/poa-signing-confirmation-001-token-und-email-code.md) ·
      [POA-LIFECYCLE-001](../fachkatalog/regeln/vollmachten-und-signaturen/poa-lifecycle-001-statusmaschine.md) ·
      [ACCESS-NOTIFICATION-RECIPIENT-001](../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h13) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h13)
- [x] **H14: Mandantenpostfach: Mandanten können keine Anlage senden.** Zweifach nachgestellt. Bei
      eingeschaltetem Mandantenpostfach kann kein Mandant eine Anlage senden: Schon das Anlegen des
      Upload-Entwurfs endet mit „Datenbankfehler.“ (30 von 30 Versuchen). Die App setzt die Frist
      auf ihre aktuelle Uhrzeit plus genau 24 Stunden, der Trigger erlaubt höchstens 24 Stunden ab
      Transaktionsbeginn, und der liegt immer etwas früher. Es klappt nur, wenn die App-Uhr der
      Datenbank um etwa 10 bis 50 ms oder mehr nachgeht; im ausgelieferten Compose-Stack teilen sich
      beide eine Uhr. Behebung: expiresAt in createPortalInboxUploadBatchTx weglassen und den
      DB-Default nutzen; dazu ein DB-Test, der die echte Funktion mit der App-Rolle für NEW_THREAD
      und REPLY aufruft.
      [portal-mutations.ts:314](../../apps/web/src/server/inbox/portal-mutations.ts) ·
      [inbox/constants.ts:50](../../apps/web/src/server/inbox/constants.ts) ·
      [app.portal_inbox_guard().sql:139](<../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
      [inbox/actions.ts:115](<../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
      [PORTAL-INBOX-SUBMISSION-001](../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h14) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h14)
- [x] **H15: Mandantenpostfach: Mandanten können in einem bestehenden Verlauf nie antworten.**
      Zweifach nachgestellt. Antwortet ein Mandant in einem bestehenden Verlauf, erscheint immer
      „Verlauf nicht gefunden.“; ihm bleibt nur ein neues Anliegen. Die Funktion sperrt den Verlauf
      mit SELECT … FOR UPDATE. Unter RLS liefert das nur Zeilen, die der Kontakt auch ändern dürfte,
      und für Portal-Kontakte gibt es auf dieser Tabelle bewusst keine UPDATE-Policy. Die
      Steuer-Rückfragen im Portal rufen dieselbe Funktion auf. Behebung: Die Zeilensperre durch eine
      Advisory-Sperre auf die Verlaufs-ID ersetzen, die auch die Kanzleiwege nehmen, oder über eine
      enge SECURITY-DEFINER-Funktion sperren; keine allgemeine UPDATE-Policy vergeben. Dazu ein
      DB-Test mit der echten Funktion und ein E2E-Schritt für die Mandantenantwort.
      [portal-mutations.ts:504](../../apps/web/src/server/inbox/portal-mutations.ts) ·
      [inbox/actions.ts:196](<../../apps/web/src/app/portal/(protected)/inbox/actions.ts>) ·
      [rueckfragen.ts:151](../../apps/web/src/server/fibu/taxone/rueckfragen.ts) ·
      [18-portal-inbox.spec.ts](../../apps/e2e/tests/18-portal-inbox.spec.ts) ·
      [PORTAL-INBOX-SUBMISSION-001](../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h15) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h15)
- [x] **H16: Der Prüflink für Externe fällt nach einigen Tagen Betrieb dauerhaft aus.**
      Nachgestellt. Der Prüflink für Externe prüft die ganze Audit-Kette in einer Transaktion mit 15
      s Limit. Jeder RFC-3161-Anker kostet rund 17 ms, im Versuch brach die Prüfung mit 1.000 Ankern
      mit P2028 ab. Da Anker laufend entstehen und nie gelöscht werden, fällt der Prüflink im
      Normalbetrieb dauerhaft aus; der Restore-Test (120 s) hat dieselbe Bauart mit späterer Grenze
      (hochgerechnet). Behebung: Kette in Segmenten mit je einer kurzen Transaktion prüfen
      (verifyChainSegment existiert) und einen Test mit mehr Ankern ergänzen, als in das
      Transaktionslimit passen.
      [\[token\]/page.tsx:106](../../apps/web/src/app/audit-verify/[token]/page.tsx) ·
      [tenant-context.ts:116](../../packages/db/src/tenant-context.ts) ·
      [src/service.ts:692](../../packages/evidence/src/service.ts) ·
      [backup-drill.ts:411](../../apps/worker/src/jobs/backup-drill.ts) ·
      [AUDIT-VERIFY-ALERT-001](../fachkatalog/regeln/audit-und-assurance/audit-verify-alert-001-prueflauf-und-alarm.md) ·
      [BACKUP-DRILL-INTEGRITY-001](../fachkatalog/regeln/audit-und-assurance/backup-drill-integrity-001-verifizierte-laufkopie.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h16) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h16)
- [x] **H17: Wissenseditor löscht Markdown-Tabellen ohne Hinweis.** Nachgestellt. Enthält ein
      Wissensartikel eine Markdown-Tabelle, fehlt sie in der Inline-Ansicht. Nach dem ersten
      getippten Zeichen oder einem Wechsel zu „Markdown“ ist sie auch aus dem Artikeltext
      verschwunden, Speichern überschreibt den Artikel ohne Hinweis und ohne ältere Fassung.
      Ursache: Die Artikelanzeige kann Tabellen, die Editor-Erweiterungen nicht; onUpdate und
      switchMode übernehmen getMarkdown() ungeprüft. Aufgabenlisten verlieren ebenso ihren
      Haken-Zustand. Behebung: Tabellen- und Aufgabenlisten-Erweiterung in knowledgeEditorExtensions
      aufnehmen (bis dahin bei verlustbehaftetem Rundlauf nur die Quelltextansicht anbieten) und
      einen Rundlauftest über alle Blockarten aus lib/markdown.ts ergänzen.
      [rich-markdown-editor.tsx:362](<../../apps/web/src/app/staff/(protected)/knowledge/rich-markdown-editor.tsx>) ·
      [rich-markdown-editor.tsx:391](<../../apps/web/src/app/staff/(protected)/knowledge/rich-markdown-editor.tsx>) ·
      [knowledge-editor-extensions.ts:41](<../../apps/web/src/app/staff/(protected)/knowledge/knowledge-editor-extensions.ts>) ·
      [markdown.ts:143](../../apps/web/src/lib/markdown.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h17) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#h17)

## Mittel

### Sicherheit

- [x] **M1: Dashboard „Letzte Aktivitäten“ zeigt Vorgänge und Kontaktnamen vertraulicher Mandanten
      allen Mitarbeitenden.** Nachgestellt. Das Dashboard-Widget „Letzte Aktivitäten“
      (Standard-Layout) zeigt allen Mitarbeitenden die letzten 25 Audit-Einträge der Kanzlei samt
      vollem Namen der handelnden Kontakte. Damit werden auch Kontaktname, Vorgangsart und Zeitpunkt
      vertraulicher Mandanten für Unbeteiligte sichtbar, weil die Abfrage weder Rolle noch
      Mandantenzugriff prüft.
      [list-widgets.tsx:24](<../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>) ·
      [list-widgets.tsx:60](<../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m1) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m1)
- [x] **M2: Vertrauliche Analyse: Titel und Dokumenttitel im Aktenregal sind auf der Detailseite für
      Unbeteiligte sichtbar.** Nachgestellt. Bei einer als vertraulich markierten Analyse kürzt die
      Detailseite den Sachverhalt, zeigt Unbeteiligten mit Mandantenzugriff aber den echten Titel
      und die Dokumenttitel des Aktenregals; der Link dorthin steht in der Zeitleiste. Auch das
      wörtliche Zitat einer delegierten Markierung ist über die Wiedervorlagen des Mandanten lesbar,
      und die allgemeine Dokumentenliste führt die Aktenregal-Dokumente mit Titel.
      [\[analysisId\]/page.tsx:244](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx>) ·
      [\[analysisId\]/page.tsx:178](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m2) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m2)
- [x] **M3: Entschlüsseltes SMTP-Passwort wird an den Browser ausgeliefert.** Nachgestellt. Beim
      Öffnen der E-Mail-Einstellungen liefert der Server das entschlüsselte SMTP-Passwort als Prop
      an die Client-Komponente; es steht damit im Klartext in der Seitenantwort, obwohl das Formular
      nur wissen muss, ob ein Passwort hinterlegt ist. Betroffen sind nur Aufrufe durch ADMIN und
      PARTNER.
      [mail/page.tsx:32](<../../apps/web/src/app/staff/(protected)/admin/settings/mail/page.tsx>) ·
      [smtp-form.tsx:39](<../../apps/web/src/app/staff/(protected)/admin/settings/smtp-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m3) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m3)
- [x] **M4: BWA-Planungen trotz abgeschaltetem Portal-Feature änderbar und löschbar.** Nachgestellt.
      Mandanten können BWA-Planungen auch bei abgeschalteter Portalfunktion öffnen, ändern und
      löschen, einschließlich der von der Kanzlei angelegten. Nur das Anlegen prüft den Schalter,
      und keine Aktion prüft, wer den Plan erstellt hat.
      [plan/actions.ts:56](<../../apps/web/src/app/portal/(protected)/bwa/plan/actions.ts>) ·
      [plan/actions.ts:86](<../../apps/web/src/app/portal/(protected)/bwa/plan/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m4) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m4)
- [x] **M5: nginx-Vorlage verliert unter /api/ alle festgenagelten Proxy-Header (Host,
      X-Forwarded-For/-Host/-Proto).** Nachgestellt. In der nginx-Vorlage verliert der Block
      „location /api/“ alle Proxy-Header, weil ein eigenes proxy_set_header die geerbten ersetzt.
      Die App sieht für die meisten API-Aufrufe keine echte Client-IP und übernimmt vom Aufrufer
      mitgeschickte Adressen. Nach Codelesung lassen sich so IP-Limits umgehen, und mit
      TRUST_PROXY_REQUIRED=true bricht der Client-IP-Test Deploy und Update ab.
      [taxtronik.conf.example:177](../../infra/nginx/taxtronik.conf.example) ·
      [deploy.sh:289](../../scripts/ops/deploy.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m5) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m5)
- [x] **M6: Pin-Guard für CI-Actions sieht die Form `- uses:` nicht und meldet trotzdem OK.**
      Nachgestellt. Der Guard für gepinnte CI-Actions übersieht die Schreibweise „- uses:“ und damit
      55 der 77 Einbindungen, meldet aber, alle seien gepinnt. Eine neue Action mit Tag oder Branch
      käme so unbemerkt in CI und Release. Aktuell sind alle Actions gepinnt.
      [check-ci-actions-pinned.sh:22](../../scripts/check-ci-actions-pinned.sh) ·
      [ci.yml:118](../../.forgejo/workflows/ci.yml) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m6) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m6)
- [x] **M7: Anonymisierung vor dem Rechercheversand lässt gängige Schreibweisen bekannter
      Personendaten durch.** Nachgestellt. Teilweise bestätigt. Vor dem Rechercheversand ersetzt die
      Anonymisierung nur exakte Schreibweisen: Genitiv, Nachname allein, gängige
      Steuernummernformate, die IdNr, Beträge ohne Tausenderpunkt und Telefonnummern bleiben im
      Klartext, „12500,50 €“ wird nur halb ersetzt. Die Regel dokumentiert die Grenzen allgemein und
      verlangt eine manuelle Vorschau, sagt aber die Ersetzung bekannter Stammdaten zu.
      [anonymize.ts:88](../../apps/web/src/server/risk/anonymize.ts) ·
      [research.ts:168](../../apps/web/src/server/risk/research.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m7) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m7)
- [x] **M8: Mandanten-Anonymisierung lässt Rechercheaufträge, Klartext-Mapping, Ergebnisse und
      Analysetitel stehen.** Nachgestellt. Die Mandanten-Anonymisierung leert bei Risikoanalysen nur
      Sachverhalt und Markierungszitate. Analysetitel, Rechercheaufträge samt Klartext-Zuordnung der
      Platzhalter und Rechercheergebnisse behalten den Namen. Die Regel nennt Risikoanalysen als
      Umfang und führt die Vollständigkeit der Feldliste als offene Frage.
      [anonymize-client-data.ts:175](../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
      [anonymize-client-data.ts:182](../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m8) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m8)
- [x] **M9: Veraltetes Stammdaten-Formular hebt die Vertraulich-Markierung eines Mandanten still
      auf.** Nachgestellt. Speichert ein Admin die Verwaltungsfelder eines Mandanten aus einem
      veralteten Formular, hebt er eine inzwischen gesetzte Vertraulich-Markierung ohne Hinweis
      wieder auf und überschreibt die Akten-Notiz. Nicht zugeordnete Mitarbeiter haben danach wieder
      Zugriff. saveAdminFieldsAction schreibt immer alle Felder und vergleicht nicht mit dem
      geladenen Stand; die Modul-Einstellungen verhalten sich genauso.
      [edit/actions.ts:83](<../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
      [edit/actions.ts:80](<../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m9) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m9)

### Fristen, Bescheide und Kalender

- [x] **M10: Bescheid mit nur angegebenem Postaufgabetag erhält keinerlei Kontrolltermin.**
      Nachgestellt. Ein Postbescheid mit nur angegebenem Aufgabetag, der Vorgabe im Formular, erhält
      weder Einspruchsfrist noch internen Prüftermin und erscheint deshalb weder im Kontrollbuch
      noch in den Erinnerungen. Mit weniger Angaben („nur Bescheiddatum“) entsteht dagegen ein
      interner Risikotermin. Der Punkt ist schon in der Nachprüfung vom 20.11.2026 als offen
      vermerkt. [legal-assessments.ts:451](../../packages/tax/src/legal-assessments.ts) ·
      [interne-prueftermine.ts:34](../../apps/web/src/server/fristen/quellen/interne-prueftermine.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m10) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m10)
- [x] **M11: Gruppenseite nennt eine einzige Fälligkeit für Mandanten mit verschiedenen Fristen.**
      Nachgestellt. Die Gruppenseite nennt im Kopf die Fälligkeit des ersten Eintrags für alle
      Mandanten, obwohl Dauerfristverlängerung oder Beratung zu verschiedenen Fälligkeiten derselben
      Periode führen. Die Zeilen zeigen kein eigenes Datum, eine abweichende Frist ist also nicht
      erkennbar.
      [group/page.tsx:164](<../../apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m11) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m11)
- [x] **M12: Mandatsende stoppt Steuertermine, automatische Anforderungen und n8n-Erinnerungen
      nicht.** Nachgestellt. Teilweise bestätigt. Nach dem Mandatsende erzeugt der Tageslauf weiter
      Steuertermine und automatische Anforderungen, weil er nur allowActive prüft. Die
      Überfälligkeitsliste für n8n prüft weder Mandatsende noch Sperre und liefert beide Fälle für
      Erinnerungen aus. Der direkte Mailversand ist geschützt, und die Regel beschreibt die fehlende
      zentrale Sperre als bekannte Grenze.
      [materialize.ts:464](../../packages/tax/src/materialize.ts) ·
      [materialize.ts:247](../../packages/tax/src/materialize.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m12) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m12)
- [x] **M13: Mandatsübergabe lässt laufende Klagefristen weg; auch die Tageserinnerung kennt nur
      Einspruchsfristen.** Nachgestellt. Die Mandatsübergabe lässt Bescheide weg, deren Einspruch
      zurückgewiesen wurde, obwohl gerade dann die Klagefrist läuft; sie fehlen auf der Seite und im
      PDF-Protokoll. Bei Teil-Einspruchsentscheidungen erscheint nur die alte Einspruchsfrist. Das
      Fristenkontrollbuch zeigt beide Fristen im selben Datenbestand als offen; eine Tageserinnerung
      zur Klagefrist gibt es nicht.
      [offboarding.ts:85](../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
      [notice-transition.ts:499](<../../apps/web/src/app/staff/(protected)/clients/[id]/notices/notice-transition.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m13) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m13)
- [x] **M14: Veralteter Termindialog setzt einen verschobenen Termin still zurück und mailt dem
      Mandanten die alte Zeit.** Nachgestellt. Hat jemand den Kalender noch mit dem alten Stand
      offen und ergänzt im Termindialog nur eine Notiz, wird eine inzwischen von anderer Seite
      vorgenommene Verschiebung ohne Hinweis zurückgesetzt. Mit dem vorbelegten Häkchen geht dem
      Mandanten eine Mail „Terminänderung“ mit der alten Zeit zu. Ursache: updateAppointmentTx
      schreibt alle Formularfelder ohne Vergleich mit dem angezeigten Stand.
      [calendar/actions.ts:397](<../../apps/web/src/app/staff/(protected)/calendar/actions.ts>) ·
      [calendar/actions.ts:325](<../../apps/web/src/app/staff/(protected)/calendar/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m14) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m14)

### Rechnungen, BWA und Lohn

- [x] **M15: Rechnungsliste ist nach zufälliger UUID sortiert; neue Rechnungen stehen verstreut auf
      den Seiten.** Nachgestellt. Die Rechnungsliste sortiert und blättert nach der zufälligen UUID.
      Die Reihenfolge ist damit beliebig, und ab mehr als 50 Rechnungen kann eine eben erstellte auf
      irgendeiner Folgeseite stehen (im Versuch lagen nur 20 der 50 neuesten auf Seite 1). Ein
      ungültiger cursor-Wert in der URL führt zu einem Serverfehler.
      [invoices/page.tsx:46](<../../apps/web/src/app/staff/(protected)/invoices/page.tsx>) ·
      [invoices/page.tsx:35](<../../apps/web/src/app/staff/(protected)/invoices/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m15) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m15)
- [x] **M16: Korrekturbeleg heißt in der PDF „Rechnung“ und fordert zur Zahlung auf.** Nachgestellt.
      Der Korrekturbeleg heißt in der PDF „Rechnung &lt;Nr>“ und fordert trotz negativem Betrag mit
      IBAN und Verwendungszweck zur Zahlung auf. War das Original bezahlt, steht zusätzlich der
      interne Bearbeitungsvermerk der Kanzlei auf dem Beleg. generateZugferdPdf unterscheidet Typ
      384 nicht, und cancelInvoice schreibt den Vermerk in das gedruckte Feld notes.
      [zugferd.ts:727](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [zugferd.ts:633](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m16) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m16)
- [x] **M17: Nach Abbruch eines Korrekturbeleg-Entwurfs lässt sich die Originalrechnung nie mehr
      stornieren.** Nachgestellt. Wird der Entwurf eines Korrekturbelegs abgebrochen, lässt sich die
      Originalrechnung in der Anwendung nicht mehr stornieren: Jeder weitere Versuch endet mit „Der
      vorhandene Korrekturbeleg wurde abgebrochen“, das Original bleibt aktiv. cancelInvoice findet
      den abgebrochenen Beleg weiterhin, und der Unique-Index verhindert einen zweiten.
      [invoices/actions.ts:671](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [invoices/actions.ts:667](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m17) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m17)
- [x] **M18: Addison-CSV in Latin-1 verliert „Vorläufiges Ergebnis“ ohne Warnung.** Nachgestellt.
      Eine Addison-Kompakt-CSV in Latin-1 wird als erfolgreich importiert, aber ohne „Vorläufiges
      Ergebnis“; Ergebnis- und Margenkennzahl bleiben leer, eine Warnung fehlt. Der Browser liest
      die Datei immer als UTF-8, und die Spaltenerkennung kennt den dadurch zerstörten Umlaut nicht.
      Auch nicht lesbare Beträge (z. B. „300,00-“) entfallen ohne Warnung.
      [addison-parser.ts:252](../../apps/web/src/server/bwa/addison-parser.ts) ·
      [addison-parser.ts:35](../../apps/web/src/server/bwa/addison-parser.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m18) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m18)
- [x] **M19: Mail zur Fremdrechnung: Rechnungsadresse ignoriert, Betrag unformatiert, n8n-Ereignis
      je Empfänger.** Nachgestellt. Teilweise bestätigt. Beim Hochladen einer Fremdrechnung steht
      der Betrag unformatiert in der Mandantenmail („über 1234.5 €“). Hat der Mandant keinen Kontakt
      mit aktiver Benachrichtigung, geht auch bei hinterlegter Rechnungsadresse keine Mail hinaus,
      die Rechnung gilt trotzdem ohne Hinweis als versendet. Das n8n-Ereignis invoice.due hängt an
      jeder einzelnen Mail und wird im Versandmodus BOTH je Empfänger ausgelöst; der In-App-Weg
      macht alle drei Punkte anders.
      [invoices/actions.ts:1048](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [invoices/actions.ts:1052](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m19) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m19)
- [x] **M20: Eigene Mailvorlage je Rechnungstyp lässt sich nicht auswählen.** Nachgestellt. Eine
      selbst angelegte Mailvorlage lässt sich keinem Rechnungstyp zuordnen: Die Auswahl zeigt nur
      Vorlagen mit Slug, die Vorlagenverwaltung vergibt aber keinen. Auch das im Hinweis genannte
      allgemeine Rechnungs-Template gibt es nicht, verschickt wird immer der eingebaute Text.
      [invoice-categories/page.tsx:50](<../../apps/web/src/app/staff/(protected)/admin/invoice-categories/page.tsx>) ·
      [email-templates/actions.ts:56](<../../apps/web/src/app/staff/(protected)/admin/email-templates/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m20) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m20)
- [x] **M21: Ergebnis der ELSTER-Kontoabfrage wird gespeichert, aber nirgends angezeigt.**
      Nachgestellt. Nach einer erfolgreichen ELSTER-Kontoabfrage meldet das Formular „Ergebnis siehe
      Historie unten“, die Historie zeigt aber nur Metadaten und den Status OK. Das gespeicherte
      Ergebnis ist nirgends in der Anwendung einsehbar.
      [elster/page.tsx:146](<../../apps/web/src/app/staff/(protected)/clients/[id]/elster/page.tsx>) ·
      [kontoabfrage-form.tsx:245](<../../apps/web/src/app/staff/(protected)/clients/[id]/elster/kontoabfrage-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m21) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m21)
- [x] **M22: Auswertungen: Umsatz des laufenden Jahres zählt Rechnungen vom 31.12. des Vorjahres
      mit.** Nachgestellt. „Umsatz lfd. Jahr“ und die Rangliste der umsatzstärksten Mandanten zählen
      Rechnungen vom 31.12. des Vorjahres mit. Ursache: Der Jahresbeginn entsteht in Berliner
      Serverzeit, liegt damit in UTC noch am 31.12. und wird gegen eine reine Datumsspalte
      verglichen. Außerdem gehen Rechnungsentwürfe in den Umsatz ein.
      [data.ts:115](<../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
      [data.ts:69](<../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m22) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m22)
- [x] **M23: Personalfragebogen (Kanzlei): Seite fällt für alle aus, solange der neueste Vorgang zu
      einem beendeten oder gesperrten Mandat gehört.** Nachgestellt. Gehört der zuletzt angelegte
      Personalfragebogen zu einem beendeten oder gesperrten Mandat, bricht die Kanzleiseite
      „/staff/payroll“ beim normalen Aufruf mit „Mandat nicht aktiv.“ ab, auch für alle übrigen
      Vorgänge. Erreichbar bleibt sie nur über eine Adresse mit der id eines laufenden Mandats.
      Ursache: Die Seite wählt automatisch die neueste Zeile, der Detail-Loader wirft bei inaktivem
      Mandat, und niemand fängt den Fehler ab.
      [payroll/page.tsx:63](<../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
      [payroll/service.ts:53](../../apps/web/src/server/payroll/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m23) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m23)
- [x] **M24: BWA-Dashboard wählt bei kumulierten Auswertungen die ältere Periode als aktuelle;
      Liquidität und Warnungen sind falsch.** Nachgestellt. Liegen mehrere kumulierte Auswertungen
      desselben Jahres vor (etwa Januar bis Juni und Januar bis September), kann das BWA-Dashboard
      die ältere als aktuelle Periode verwenden. In der Nachstellung zeigte es 70.000 € Cashflow
      ohne Warnung statt -45.000 € mit Warnung; das Ergebnis wechselte mit der Importreihenfolge.
      Ursache: Sortiert wird nach Periodenart und Beginn, nicht nach dem Ende der Periode.
      [bwa-dashboard.tsx:86](../../apps/web/src/components/bwa/bwa-dashboard.tsx) ·
      [bwa/page.tsx:33](<../../apps/web/src/app/portal/(protected)/bwa/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m24) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m24)
- [x] **M25: BWA-Planungsassistent übernimmt Quartals-, Monats- und Teiljahreswerte unverändert als
      Jahresplan.** Nachgestellt. Teilweise bestätigt. Wählt man im Planungsassistenten ein Quartal,
      einen Monat oder ein Teiljahr als Basis, übernimmt er die Beträge unverändert als Jahreswerte.
      Ein Quartalsumsatz von 250.000 € wird so zum Jahresplan mit 250.000 €, voreingestellt als
      FINAL. Ein Hinweis fehlt; Teiljahre sind in der Auswahl sogar als „year“ bezeichnet.
      [plan-wizard.tsx:88](../../apps/web/src/components/bwa/plan-wizard.tsx) ·
      [plan-wizard.tsx:203](../../apps/web/src/components/bwa/plan-wizard.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m25) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m25)
- [x] **M26: Direkter Storno benachrichtigt den Mandanten nicht, Versand desselben Korrekturbelegs
      als Entwurf schon.** Nachgestellt. Beim direkten Storno wird der Korrekturbeleg als versendet
      gebucht, der Mandant bekommt aber keine E-Mail. Wird derselbe Beleg erst als Entwurf angelegt
      und dann versendet, gehen Mails hinaus, allerdings mit dem Text für eine neue Rechnung samt
      Fälligkeit und negativem Betrag. Nur der Versandweg stellt Mails in die Warteschlange.
      [invoices/actions.ts:772](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [invoices/actions.ts:508](<../../apps/web/src/app/staff/(protected)/invoices/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m26) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m26)

### GwG, Datenschutz und Vollmachten

- [x] **M27: DSGVO-Kontaktpaket enthält keine Mandantenpost und keine persönlichen Rückmeldungen des
      Kontakts.** Nachgestellt. Das DSGVO-Auskunftspaket für einen Mandantenkontakt enthält weder
      seine Portal-Nachrichten (Betreff, Text) noch seine Antworten auf Bescheid- und
      Feedback-Abfragen (client_interaction), obwohl beide Tabellen den Kontakt direkt referenzieren
      und DSGVO-CONTACT-EXPORT-001 solche Klassen verlangt. Die Prüfhinweise im Paket nennen die
      Lücke nicht. Betroffen sind Kanzleien, die Mandantenposteingang oder diese Abfragen
      eingeschaltet haben.
      [dsgvo-contact-export.ts:311](../../packages/db/src/dsgvo-contact-export.ts) ·
      [dsgvo-contact-export.ts:92](../../packages/db/src/dsgvo-contact-export.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m27) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m27)
- [x] **M28: GwG-Selbstauskunft: Anteil 1/3 wird als 1 % gespeichert.** Nachgestellt. In der
      GwG-Selbstauskunft wird der Anteil „1/3“ als 1 % gespeichert, „12.500 EUR von 25.000 EUR“ als
      12,5 %. Das Freitextfeld wird auf die erste Zahl verkürzt, der eingegebene Text geht dabei
      ohne Hinweis verloren.
      [owner-submission.ts:87](../../apps/web/src/server/gwg-onboarding/owner-submission.ts) ·
      [gwg-onboarding/service.ts:269](../../apps/web/src/server/gwg-onboarding/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m28) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m28)
- [x] **M29: Neu erfasste Vertretung fehlt in representative_names: Freigabe scheitert,
      Namenskorrektur bricht ab.** Nachgestellt. Wird eine Vertretung nach dem Speichern der
      Rechtsträgerdaten erfasst und nur sie ausgewiesen, scheitert die Freigabe mit
      „Datenbankfehler.“, obwohl das Einreichen gelang. Der neue Name fehlt in der zweiten
      Namensliste des Checks, gegen die die Datenbank prüft, und erneutes Speichern gleicht sie
      nicht ab. Dieselbe Lücke lässt eine Namenskorrektur abbrechen, wenn die Rechtsträgerdaten noch
      fehlen. [persons.ts:88](../../apps/web/src/server/gwg/persons.ts) ·
      [persons.ts:296](../../apps/web/src/server/gwg/persons.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m29) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m29)
- [x] **M30: Doppelrolle mit Ausweis am wirtschaftlich Berechtigten: Anwendung meldet vollständig,
      DB lehnt die Freigabe ab.** Nachgestellt. Bekommt eine bereits ausgewiesene wirtschaftlich
      berechtigte Person nachträglich die Vertreterrolle, meldet die Anwendung den Check als
      vollständig, die Freigabe scheitert aber mit „Datenbankfehler.“ Anwendung und Fachregel
      erkennen den vorhandenen Ausweis an, die Datenbankprüfung verlangt ihn an der Vertreterrolle.
      Abhilfe schafft nur, den Ausweis umzuhängen und neu zu bestätigen.
      [verification.ts:202](../../apps/web/src/server/gwg/verification.ts) ·
      [app.gwg_check_has_confirmed_identity(uuid).sql:37](<../../packages/db/prisma/sql/functions/app.gwg_check_has_confirmed_identity(uuid).sql>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m30) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m30)
- [x] **M31: Personendaten und PEP-Angabe der Vertretung gehen bei Folgeprüfung und
      Mandanten-Einreichung verloren.** Nachgestellt. Beim Start einer Folgeprüfung verliert eine
      reine Vertretung Geburtsdaten, Anschrift, Staatsangehörigkeit und PEP-Angabe; nur der Name
      wird kopiert. Dass zuvor „PEP: ja“ erfasst war, ist im neuen Stand nicht mehr zu sehen. Nach
      dem Code überschreibt auch die Einreichung über den Einladungslink diese Kanzleiangaben.
      [reverification.ts:209](../../apps/web/src/server/gwg/reverification.ts) ·
      [submission-transaction.ts:288](../../apps/web/src/server/gwg-onboarding/submission-transaction.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m31) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m31)
- [x] **M32: GwG-Ablaufjob mahnt beendete Mandate und legt dort Ausweis-Anforderungen an.**
      Nachgestellt. Läuft nach dem Mandatsende eine GwG-Prüfung oder ein Ausweis ab, erhält die
      Kanzlei weiter Ablaufwarnungen, und für den Mandanten wird automatisch ein neuer Ausweis
      angefordert. Beantworten kann er das nicht, weil sein Portalzugang gesperrt ist. Der Job prüft
      nur den Aktivstatus, den das Mandatsende nicht ändert.
      [gwg-expiry-check.ts:210](../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
      [gwg-expiry-check.ts:281](../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m32) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m32)
- [x] **M33: Risikobewertung zeigt und speichert nach neuem Prüfzyklus oder fremder Änderung die
      alten Antworten.** Nachgestellt. Wird auf der GwG-Seite ein neuer Prüfzyklus gestartet, zeigt
      das Risikoformular weiter alle Antworten der alten Prüfung und speichert sie auf Klick in den
      neuen Zyklus, obwohl dort neu bewertet werden soll. Hat inzwischen eine Kollegin die Bewertung
      geändert und frischt sich die Seite auf, bleiben die alten Antworten stehen und überschreiben
      deren Stand ohne Konfliktmeldung. Ursache: Der Formularzustand wird nur beim ersten Rendern
      gesetzt, bei fremder Änderung wird nur die Revision nachgezogen.
      [risk-assessment-form.tsx:42](<../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx>) ·
      [risk-assessment-form.tsx:73](<../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/risk-assessment-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m33) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m33)
- [x] **M34: Nach dem Widerruf behält der Einwilligungseditor die alten Häkchen, das nächste
      Speichern erteilt sie neu.** Nachgestellt. Nach „Widerrufen“ auf der Datenschutzseite des
      Mandanten zeigt der Kopf den widerrufenen Stand, im Editor darunter bleiben die alten Häkchen
      gesetzt. Wird danach dort etwas gespeichert, entsteht ein neuer Nachweis, der die widerrufenen
      Einwilligungen wieder als erteilt führt. Ursache: Der Editor übernimmt den Stand nur beim
      ersten Rendern, und die Action prüft nicht, auf welchem Nachweis die Eingabe beruht.
      [consent-fields.tsx:108](../../apps/web/src/components/consent-fields.tsx) ·
      [privacy/page.tsx:241](<../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m34) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m34)
- [x] **M35: Verfahrensdokumentation verschweigt 18 von 31 schaltbaren Modulen.** Nachgestellt. Die
      erzeugte Verfahrensdokumentation nennt unter „Aktive Module“ höchstens 13 der 31 schaltbaren
      Module. Eingeschaltete Module wie Lohnerfassung, Postfach, Sanktionsabgleich, Tax-CMS oder
      Finanzbuchführung fehlen ohne Hinweis, das Dokument liest sich trotzdem als vollständige
      Liste. Ursache ist eine unvollständige Bezeichnungstabelle, die der Compiler nicht
      beanstandet. [verfahrensdoku.ts:131](../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
      [verfahrensdoku.ts:154](../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m35) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m35)
- [x] **M36: GwG-Ablauf: Fehler zwischen Statuswechsel und Hinweis lässt die Meldung über die
      Mandantensperre für immer entfallen.** Nachgestellt. Bricht der GwG-Ablaufjob nach dem
      Statuswechsel, aber vor dem Hinweis ab, ist der Mandant gesperrt und die Meldung GWG_EXPIRED
      entfällt endgültig. Auch die Wiederholung holt sie nicht nach, weil der Job nur noch Prüfungen
      mit Status VERIFIED sucht.
      [gwg-expiry-check.ts:431](../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
      [gwg-expiry-check.ts:330](../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m36) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m36)
- [x] **M37: Mandanten-Anonymisierung lässt Diskussionsbeiträge zu Wiedervorlagen im Klartext
      stehen.** Nachgestellt. Bei der Mandanten-Anonymisierung werden Betreff und Notiz einer
      Wiedervorlage geleert, die Diskussionsbeiträge dazu bleiben im Klartext stehen. Die Oberfläche
      meldet die Anonymisierung als erfolgreich. Die Beiträge liegen in einer eigenen Tabelle, die
      der Ablauf nicht behandelt.
      [anonymize-client-data.ts:149](../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
      [schema.prisma:2380](../../packages/db/prisma/schema.prisma) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m37) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m37)

### Mandantenportal, Postfach und Assistenten

- [x] **M38: Formular-Betragsfeld lehnt gültige Beträge ab etwa 1 Mio. Euro ab.** Nachgestellt.
      Betragsfelder in Formularen lehnen einen Teil gültiger Beträge ab rund 1 Mio. Euro mit der
      Meldung „höchstens zwei Nachkommastellen“ ab, in der Stichprobe etwa 12 bis 13 %. Die feste
      Toleranz von 1e-8 ist für Gleitkommazahlen dieser Größe zu klein.
      [validate-answers.ts:143](../../apps/web/src/server/forms/validate-answers.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m38) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m38)
- [x] **M39: Terminanfrage ohne Empfänger, wenn kein Berufsträger oder Hauptbearbeiter eingetragen
      ist.** Nachgestellt. Hat ein Mandant weder Hauptbearbeiter noch Berufsträger oder ist die
      eingetragene Person inaktiv, erfährt niemand aktiv von einer Terminanfrage. Der Mandant sieht
      trotzdem eine Erfolgsmeldung. Die Anfrage ist nur im Kanzleikalender zu finden.
      [appointments/actions.ts:189](<../../apps/web/src/app/portal/(protected)/appointments/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m39) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m39)
- [x] **M40: Freitextantwort sperrt das noch nicht ausgefüllte Formular derselben Anforderung.**
      Nachgestellt. Stellt der Mandant zu einer Anforderung mit Formular eine Freitext-Rückfrage,
      kann er das noch leere Formular nicht mehr ausfüllen. Die Antwort setzt die Anforderung auf
      „Beantwortet“, und das Formular verlangt eine offene Anforderung. Erst die Kanzlei kann sie
      wieder öffnen.
      [\[id\]/actions.ts:76](<../../apps/web/src/app/portal/(protected)/requests/[id]/actions.ts>) ·
      [\[id\]/page.tsx:203](<../../apps/web/src/app/portal/(protected)/requests/[id]/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m40) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m40)
- [x] **M41: PDF-Links auf der Portal-Steuerseite führen zu 404.** Nachgestellt. Gibt die Kanzlei
      eine Steuererklärung im Portal frei, führt der dort angezeigte PDF-Link zu einem 404. Die
      Freigabe setzt nur das Kennzeichen der Erklärung, der Download verlangt eine eigene Freigabe
      des Dokuments. Der Link zum Bescheid-PDF ist genauso gebaut.
      [steuer/page.tsx:107](<../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
      [steuer/page.tsx:194](<../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m41) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m41)
- [x] **M42: Portal führt versendete Korrekturbelege als offene, fällige Rechnung.** Nachgestellt.
      Ein versendeter Korrekturbeleg steht im Mandantenportal als offene, fällige Rechnung mit
      negativem Betrag. In der Kanzleiauswertung mindert er die offenen Forderungen, im Test von
      1.190 auf 0 Euro. Beide Abfragen schließen Belege mit Bezug auf eine Originalrechnung nicht
      aus. [dashboard/page.tsx:65](<../../apps/web/src/app/portal/(protected)/dashboard/page.tsx>) ·
      [invoices/page.tsx:26](<../../apps/web/src/app/portal/(protected)/invoices/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m42) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m42)
- [x] **M43: Nach Profilwechsel in einem zweiten Tab landen Neuanlagen beim falschen Mandanten.**
      Nachgestellt. Wechselt ein Kontakt mit mehreren Mandaten in einem zweiten Tab das Profil,
      landet eine im ersten Tab abgesendete Terminanfrage beim falschen Mandanten, ohne Hinweis. Die
      Aktion prüft nicht, für welchen Mandanten die Seite geöffnet wurde. Upload, Nachrichten und
      BWA-Planung sind genauso gebaut.
      [appointments/actions.ts:99](<../../apps/web/src/app/portal/(protected)/appointments/actions.ts>) ·
      [commit/route.ts:69](../../apps/web/src/app/api/portal/documents/commit/route.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m43) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m43)
- [x] **M44: Mandanten-Assistenten: Prüfvermerk, Häkchen und Entscheidung des vorigen Vorgangs
      stehen im nächsten; der wird mit fremdem Vermerk zurückgegeben.** Nachgestellt. Nach dem
      Prüfen eines Mandanten-Assistenten übernimmt das Prüfformular des nächsten Vorgangs Vermerk
      und Bestätigungshäkchen des vorigen und steht auf „zurückgeben“. Ein Klick gibt den nächsten
      Vorgang mit fremdem Vermerk zurück. Ursache: Das Prüfformular hat keinen key je Vorgang und
      wird nach Erfolg nicht zurückgesetzt.
      [assistance-page.tsx:280](../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
      [assistance-page.tsx:317](../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m44) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m44)
- [x] **M45: Postfach-Aufräumjob bricht dauerhaft ab, wenn der Verlauf eines Antwort-Entwurfs
      erledigt wurde.** Nachgestellt. Erledigt die Kanzlei einen Verlauf, zu dem der Mandant noch
      einen Antwort-Entwurf mit Anlage offen hat, lässt sich der Entwurf weder verwerfen noch
      ablaufen. Der Aufräumjob bricht dann bei jedem Lauf ab, und auch die Entwürfe aller folgenden
      Kanzleien bleiben liegen. Der Trigger verlangt den offenen Zielverlauf auch beim Beenden eines
      Entwurfs. Wirksam wird das erst, wenn H14 behoben ist.
      [app.portal_inbox_guard().sql:132](<../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
      [portal-inbox-cleanup.ts:74](../../apps/worker/src/jobs/portal-inbox-cleanup.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m45) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m45)
- [x] **M46: Postfach-Verlauf ist blockiert, sobald die zugewiesene Person deaktiviert ist.**
      Nachgestellt. Verliert die zugewiesene Person ihr Konto oder das Postfachrecht, scheitern
      Antworten, Erledigen und Wiederöffnen für alle anderen mit „Datenbankfehler.“. Offene Verläufe
      sind nach einer Neuzuweisung oder Freigabe in den Teamkorb wieder nutzbar, worauf nichts
      hinweist; erledigte lassen sich gar nicht mehr öffnen. Der Trigger prüft die Zuweisung bei
      jeder Änderung, auch wenn sie gleich bleibt.
      [app.portal_inbox_thread_guard_v2().sql:97](<../../packages/db/prisma/sql/functions/app.portal_inbox_thread_guard_v2().sql>) ·
      [staff-mutations.ts:189](../../apps/web/src/server/inbox/staff-mutations.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m46) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m46)

### Workflows, Anforderungen und n8n

- [x] **M47: Mitgelieferte n8n-Vorlagen 01 und 02 verschicken leere Mails mit unausgewerteten
      Platzhaltern im Betreff.** Nachgestellt. Die mitgelieferten n8n-Vorlagen 01 (Erinnerung an
      offene Anforderungen) und 02 (ablaufende GwG-Prüfungen) verschicken Mails mit unausgewertetem
      Platzhalter im Betreff und ohne Inhalt, während n8n den Lauf als erfolgreich meldet. Betreff
      und Text fehlt das führende „=“, und ohne emailFormat nutzt der Mail-Knoten HTML und ignoriert
      das Textfeld.
      [01-request-reminder.json:46](../../infra/n8n/workflows/01-request-reminder.json) ·
      [01-request-reminder.json:47](../../infra/n8n/workflows/01-request-reminder.json) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m47) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m47)
- [x] **M48: Workflow-Schritte „Anforderung an Mandant“ und „Formular an Mandant“ benachrichtigen
      den Mandanten nicht.** Nachgestellt. Stößt ein Mitarbeiter im Workflow „Anforderung an
      Mandant“ oder „Formular an Mandant“ an, entsteht die Anforderung im Portal, der Mandant erhält
      aber keine Mail. Dieselbe Anforderung über die Anforderungsseite erzeugt einen Mailauftrag.
      Die Workflow-Ausführung legt die Anforderung mit eigenem Code ohne diesen Auftrag an.
      [execute-step.ts:572](../../apps/web/src/server/workflows/execute-step.ts) ·
      [execute-step.ts:626](../../apps/web/src/server/workflows/execute-step.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m48) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m48)
- [x] **M49: Nach dem Löschen einer E-Mail- oder Anforderungsvorlage gehen leere Mails und titellose
      Anforderungen an Mandanten.** Nachgestellt. Wird eine E-Mail- oder Anforderungsvorlage
      gelöscht, die ein Workflow-Schritt verwendet, erhält der Mandant beim Anstoßen eine Mail ohne
      Betreff und Text bzw. eine Anforderung ohne Titel, und der E-Mail-Schritt gilt als erledigt.
      Die Ausführung fällt still auf leere Felder zurück, und das Löschen prüft keine Verwendung.
      Deaktivierte Vorlagen verwendet der Workflow weiter.
      [execute-step.ts:168](../../apps/web/src/server/workflows/execute-step.ts) ·
      [execute-step.ts:530](../../apps/web/src/server/workflows/execute-step.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m49) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m49)
- [x] **M50: Nicht ausgeführte E-Mail-, Formular- und n8n-Schritte lassen sich im Arbeitskorb als
      erledigt abhaken.** Nachgestellt. Teilweise bestätigt. Im Arbeitskorb und in „Mein Tag“ lassen
      sich E-Mail- und n8n-Schritte abhaken, die nie angestoßen wurden; der Workflow kann dadurch
      als abgeschlossen gelten, ohne dass etwas versandt wurde und ohne Audit-Eintrag. Die
      Workflow-Ansicht sperrt genau das, die Server-Aktion prüft Schrittart und Anstoß nicht. Die
      Fachregel lässt offen, ob das zulässig ist.
      [workflows/actions.ts:241](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
      [work-basket-item.tsx:60](../../apps/web/src/components/work-basket-item.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m50) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m50)
- [x] **M51: Zurückgesetzter Nicht-Aufgaben-Schritt lässt sich in der Workflow-Ansicht nicht mehr
      abschließen.** Nachgestellt. Setzt jemand in der Workflow-Ansicht einen erledigten E-Mail-,
      Anforderungs-, Formular- oder n8n-Schritt zurück, lässt er sich dort weder abhaken noch erneut
      anstoßen, und der Workflow bleibt offen. Das Zurücksetzen löscht nur die Erledigung, nicht den
      Anstoß, während die Ansicht beide Schaltflächen danach sperrt oder ausblendet.
      [item-row.tsx:103](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
      [item-row.tsx:297](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m51) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m51)
- [x] **M52: n8n-Schritt bleibt nach erstem Anstoß ohne Route dauerhaft blockiert, auch wenn die
      Route danach angelegt wird.** Nachgestellt. Wird ein n8n-Schritt angestoßen, bevor eine Route
      für sein Event besteht, bleibt er auch nach dem Anlegen der Route blockiert und zeigt weiter
      die Aufforderung, die Route zu speichern. Der erste Versuch liegt als „übersprungen“ unter
      einem festen Schlüssel, und jeder weitere Versuch liest nur dieses Ergebnis zurück.
      [outbox-enqueue.ts:100](../../packages/n8n-shared/src/outbox-enqueue.ts) ·
      [outbox-enqueue.ts:147](../../packages/n8n-shared/src/outbox-enqueue.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m52) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m52)
- [x] **M53: Heute fällige Workflow-Schritte gelten bereits als überfällig.** Nachgestellt.
      Workflow-Schritte und DSGVO-Anfragen erscheinen schon am Tag ihrer Fälligkeit als überfällig,
      auch in der Kennzahl der Workflow-Übersicht; der Arbeitskorb führt denselben Schritt unter
      „Heute“. Die Datumsspalte wird mit der aktuellen Uhrzeit statt mit dem Berliner Kalendertag
      verglichen.
      [workflows/page.tsx:103](<../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
      [workflows/page.tsx:216](<../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m53) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m53)
- [x] **M54: Bearbeiten einer n8n-Route verwirft wartende Zustellungen endgültig und ohne Hinweis.**
      Nachgestellt. Ergänzt ein Admin an einer n8n-Route nur ein weiteres Event oder eine Test-URL,
      werden alle wartenden Zustellungen dieser Route verworfen, obwohl Ziel und Abonnement
      unverändert sind. Sie lassen sich danach weder erneut versuchen noch zuordnen, und die
      Oberfläche meldet nur „Workflow-Route gespeichert.“ Jede Änderung an Events oder Test-URL gilt
      im Code als Zielwechsel.
      [validation.ts:249](../../apps/web/src/server/n8n-settings/validation.ts) ·
      [endpoints.ts:76](../../apps/web/src/server/n8n-settings/endpoints.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m54) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m54)
- [x] **M55: Mandatsübergabe ist ab 201 Dokumenten im Bestand nicht aufrufbar, obwohl die Grenze für
      die Auswahl gedacht ist.** Nachgestellt. Hat ein Mandat mehr als 200 Dokumente im Bestand,
      bricht die Seite zur Mandatsübergabe mit einem Fehler ab; Vorbereitung und Abschluss laufen in
      dieselbe Prüfung. Die Meldung verlangt, den Bestand einzugrenzen, dafür gibt es aber keine
      Funktion. Ursache: Die Grenze wird beim Laden auf den ganzen Bestand angewendet statt auf die
      ausgewählten Dokumente.
      [offboarding.ts:77](../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
      [offboarding.ts:112](../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m55) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m55)
- [x] **M56: Gelöschter Leitfaden blockiert Workflow-Start, Vorlagenspeicherung und Anforderung aus
      Vorlage dauerhaft mit „Datenbankfehler.“.** Nachgestellt. Löscht ein ADMIN/PARTNER einen
      Wissensartikel, der mit einem Vorlagenschritt oder einer Anforderungsvorlage verknüpft ist,
      scheitern Workflow-Start, Speichern der Vorlage und Anforderungen aus dieser Vorlage nur noch
      mit „Datenbankfehler.“. Auch schon laufende Schritte „Anforderung an Mandant“ lassen sich
      nicht mehr anstoßen. Ursache: Das Löschen bereinigt wiki_article_ids nicht, der Trigger
      check_wiki_context lehnt jede neue Zeile mit der alten ID ab, und die Leitfadenseite kann die
      verschwundene ID nicht abwählen.
      [knowledge/actions.ts:293](<../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
      [app.check_wiki_context().sql:15](<../../packages/db/prisma/sql/functions/app.check_wiki_context().sql>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m56) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m56)
- [x] **M57: Ticket mit deaktivierter zuständiger Person lässt sich nicht mehr umverteilen oder
      klonen.** Nachgestellt. Wird eine für ein Ticket zuständige Person deaktiviert, lässt sich das
      Ticket in der Oberfläche nicht mehr umverteilen und nicht klonen: „Mindestens eine zuständige
      Person ist unbekannt oder inaktiv.“ Ursache: Das Formular sendet die deaktivierte ID aus der
      Vorbelegung mit, zeigt sie aber nicht zum Abwählen an; das Klonen übernimmt die Liste
      ungefiltert. Ausweg ist nur, das Konto vorübergehend wieder zu aktivieren.
      [ticket-forms.tsx:110](<../../apps/web/src/app/staff/(protected)/reminders/[id]/ticket-forms.tsx>) ·
      [ticket-forms.tsx:27](<../../apps/web/src/app/staff/(protected)/reminders/[id]/ticket-forms.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m57) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m57)
- [x] **M58: „Schritt hinzufügen“ mit Vorgabe „— ich (Standard) —“ legt einen Schritt ohne
      Bearbeiter an.** Nachgestellt. „Schritt hinzufügen“ mit der Vorgabe „— ich (Standard) —“ legt
      den Workflow-Schritt ohne Bearbeiter an. Er fehlt dadurch bei allen im Arbeitskorb, in „Mein
      Tag“ und im Filter „Mir zugewiesen“, auch wenn eine Fälligkeit gesetzt ist. Ursache: Das
      Formular sendet null, die Aktion setzt die angemeldete Person nur bei fehlendem Feld ein.
      [add-step-form.tsx:88](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/add-step-form.tsx>) ·
      [workflows/actions.ts:606](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m58) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m58)

### Dokumente und E-Mail

- [x] **M59: PDF-Begleittexte für Vollmachten und Rechnungen haben keine Wirkung.** Am Code
      nachgelesen. Die unter Einstellungen, Module gespeicherten Begleittexte für Vollmachten und
      Rechnungen werden von keinem Versandweg gelesen. Mandanten erhalten weiterhin die
      E-Mail-Vorlage des Rechnungstyps bzw. „invoice-sent“ oder „poa-sign“. Betroffen sind die
      Standardmodi; ein Moduswechsel setzt die gespeicherten Texte zudem auf leer.
      [modules-actions.ts:122](<../../apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts>) ·
      [modules-form.tsx:230](<../../apps/web/src/app/staff/(protected)/admin/settings/modules-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m59) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m59)
- [x] **M60: Eine einzige fremde E-Mail mit NUL-Zeichen hält den Abruf des Postfachs dauerhaft an.**
      Nachgestellt. Eine eingehende Mail mit NUL-Zeichen im Text lässt sich nicht speichern
      (PostgreSQL 22021). Der Abruf bleibt bei jedem Lauf an ihr hängen, alle späteren Mails des
      Postfachs werden nicht mehr abgeholt, und die Fehlermeldung verweist irreführend auf TLS,
      Zugang und Virenscanner. Ursache: persistParsedMessage schreibt den Mailtext ungefiltert, und
      dauerhafte Inhaltsfehler werden wie vorübergehende Transportfehler behandelt.
      [imap.ts:245](../../packages/mail/src/imap.ts) ·
      [imap.ts:212](../../packages/mail/src/imap.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m60) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m60)
- [x] **M61: Fehlgeschlagener Portal-Mailhinweis: Kanzlei-Hinweis und Journal gehen verloren,
      „Erneut senden“ erscheint nie.** Nachgestellt. Lehnt der Mailserver die Hinweismail zu einer
      Portalnachricht ab, scheitert auch der interne Fehlhinweis, weil der Datenbank-Trigger den
      Ressourcentyp portal_inbox_message nicht kennt. Die Kanzlei erfährt nichts von der fehlenden
      Zustellung, und die Mail wird nicht zur Wiederholung angeboten.
      [client-notification.ts:226](../../apps/web/src/server/inbox/client-notification.ts) ·
      [client-notification.ts:201](../../apps/web/src/server/inbox/client-notification.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m61) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m61)
- [x] **M62: Link in der Portal-Hinweismail ist im HTML-Teil kaputt und führt auf eine
      Fehlerseite.** Nachgestellt. Die Hinweismail an Mandanten zu neuen Portalnachrichten enthält
      einen kaputten Link: Der Mailrenderer unterstützt keine Markdown-Links und nimmt die
      schließende Klammer in die Adresse auf. Der Klick führt auf eine ungültige Kennung und damit
      auf einen Fehler statt zur Nachricht.
      [client-notification.ts:169](../../apps/web/src/server/inbox/client-notification.ts) ·
      [markdown.ts:73](../../packages/mail/src/markdown.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m62) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m62)
- [x] **M63: Nicht erreichbarer Mailserver macht aus jedem Versandauftrag „unklar“ statt ihn zu
      wiederholen.** Nachgestellt. Teilweise bestätigt. Ist der Mailserver kurz nicht erreichbar
      (Verbindung abgelehnt), endet jede anstehende Mandantenmail sofort als „Versandstatus unklar“
      und wird nicht automatisch wiederholt, obwohl sie nachweislich nicht übergeben wurde. Das ist
      als vorsichtige Einstufung dokumentiert, widerspricht aber der Anwenderdokumentation und
      verlangt nach jeder Störung Handarbeit je Mail.
      [dispatch.ts:350](../../packages/mail/src/dispatch.ts) ·
      [mail-outbox.ts:233](../../apps/worker/src/jobs/mail-outbox.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m63) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m63)
- [x] **M64: Einzeldownload von Office-, CSV-, ZIP- und TIFF-Dateien verliert die Dateiendung.**
      Nachgestellt. Beim Einzeldownload verlieren Word-, Excel-, CSV- und TIFF-Dateien ihre
      Dateiendung und lassen sich nicht per Doppelklick öffnen. Der Upload kürzt die Endung aus dem
      Titel, und die Auslieferung leitet sie aus dem bereits auf application/octet-stream
      herabgesetzten Typ ab statt aus dem gespeicherten.
      [delivery.ts:189](../../apps/web/src/server/documents/delivery.ts) ·
      [document-upload-button.tsx:186](../../apps/web/src/components/document-upload-button.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m64) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m64)
- [x] **M65: Neue Dokumentversion mit anderem Dateityp behält den Typ der ersten Version.**
      Nachgestellt. Wird als neue Version eine Datei anderen Typs hochgeladen (etwa das PDF zum
      Word-Entwurf), bleibt der alte Dateityp am Dokument stehen. Downloads liefern danach ein PDF
      mit Endung .docx und falschem Inhaltstyp, das sich nicht öffnen lässt. Ursache: Der beim
      Upload erkannte Typ wird nicht übernommen.
      [commit/route.ts:306](../../apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts) ·
      [new-version-form.tsx](<../../apps/web/src/app/staff/(protected)/documents/[id]/new-version-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m65) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m65)
- [x] **M66: DATEV-Belegexport enthält Dokumente aus dem Papierkorb ohne Kennzeichnung.**
      Nachgestellt. Der DATEV-Belegexport enthält auch ausgeblendete (in den Papierkorb gelegte)
      Belege, ohne sie zu kennzeichnen. Ein beim falschen Mandanten abgelegter und deshalb
      gelöschter Beleg geht so weiterhin mit in das Paket. Der Export filtert als einziger dieser
      Wege nicht auf deletedAt.
      [datev-belege-export/route.ts:133](../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts) ·
      [download/route.ts:99](../../apps/web/src/app/api/staff/documents/download/route.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m66) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m66)

### Recherche, Subsumtion und Wissen

- [x] **M67: P2002 wird innerhalb der abgebrochenen Transaktion behandelt: gleicher Artikeltitel und
      RSS-Zurücksetzen schlagen immer fehl.** Nachgestellt. Ein zweiter Wissensartikel mit gleichem
      Titel lässt sich nie speichern („Datenbankfehler.“), und „Standard wiederherstellen“ im
      RSS-Reader scheitert, sobald noch ein Standardfeed vorhanden ist. Der Eindeutigkeitsfehler
      wird in derselben Transaktion abgefangen, die PostgreSQL dann schon abgebrochen hat; die
      Wiederholung kann nicht gelingen.
      [knowledge/actions.ts:186](<../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
      [defaults.ts:51](../../apps/web/src/server/rss/defaults.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m67) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m67)
- [x] **M68: Entwürfe von Wissensartikeln sind nach dem Speichern nicht mehr auffindbar.**
      Nachgestellt. Ein ohne „Veröffentlicht“ gespeicherter oder nachträglich zurückgezogener
      Wissensartikel erscheint in keiner Liste und keiner Suche mehr und ist nur über seine direkte
      Adresse erreichbar. Alle Abfragen filtern fest auf veröffentlichte Artikel; eine
      Entwurfsansicht fehlt, obwohl die Liste schon ein Kennzeichen „Entwurf“ vorsieht.
      [knowledge/page.tsx:37](<../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>) ·
      [knowledge/page.tsx:176](<../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m68) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m68)
- [x] **M69: Quantenlos-Ziehung scheitert nach dem Engine-Aufruf und blockiert alle weiteren
      Ziehungen.** Nachgestellt. Trifft eine Quantenlos-Ziehung einen Mandanten, scheitert sie nach
      dem Engine-Aufruf, weil los.ts beim Anlegen der Wiedervorlage das nicht mehr vorhandene Feld
      assigneeStaffId übergibt. Der offene Start blockiert danach jede weitere Ziehung; Freigeben
      und Fortsetzen scheitern ebenfalls. Der Unit-Test schreibt das alte Feld gegen einen Mock
      fest. [los.ts:692](../../apps/web/src/server/risk/los.ts) ·
      [los.test.ts:210](../../apps/web/src/server/risk/__tests__/los.test.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m69) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m69)
- [x] **M70: Bloßes Öffnen einer Subsumtion schreibt „risk.analysis.reformatted“ in die
      Audit-Kette.** Nachgestellt. Öffnet eine Person mit Schreibrecht eine nicht archivierte
      Subsumtion nur zum Lesen, speichert der Browser nach einer Sekunde das unveränderte Dokument
      und die Audit-Kette erhält einen Eintrag „risk.analysis.reformatted“ auf ihren Namen. Ursache:
      editor.setEditable(canEdit) löst ein Update-Ereignis und damit das automatische Speichern aus,
      und der Schutz vor Leeränderungen vergleicht JSON-Text, dessen Schlüsselreihenfolge PostgreSQL
      (JSONB) umstellt.
      [subsumtion-document.tsx:399](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx>) ·
      [subsumtion-document.tsx:314](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-document.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m70) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m70)
- [x] **M71: Wissensartikel zeigen &amp;amp;, &amp;lt; und Backslashes aus dem Inline-Editor als
      Rohtext, Zeilenumbrüche und Unterlisten gehen in der Anzeige verloren.** Nachgestellt.
      Wissensartikel aus der Inline-Ansicht zeigen nach dem Speichern Rohtext: aus „Müller &
      Partner“ wird „Müller &amp;amp; Partner“, aus „a_b_c.pdf“ wird „a\\\_b\\\_c.pdf“. Harte
      Zeilenumbrüche, Unterlisten und fett-kursiver Text werden falsch dargestellt, auch bei vorher
      korrekten Artikeln nach der ersten Bearbeitung. Ursache: Der Editor maskiert Sonderzeichen und
      nutzt Markdown-Formen, die der eigene Renderer nicht kennt.
      [markdown.ts:93](../../apps/web/src/lib/markdown.ts) ·
      [markdown.ts:59](../../apps/web/src/lib/markdown.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m71) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m71)
- [x] **M72: Ungespeicherte Bewertung einer Markierung geht bei jeder Textauswahl im Dokument
      verloren.** Nachgestellt. Wer in der Subsumtion eine Markierung bewertet und vor dem Speichern
      in den Text klickt oder dort etwas auswählt (etwa zum Kopieren in die Notiz), verliert Notiz,
      Maßnahme und Risikowerte ohne Rückfrage. Ursache: Die Eingaben liegen nur im Zustand des
      Bewertungsfelds, das bei jeder Auswahl außerhalb der Markierung abgebaut wird.
      [subsumtion-workspace.tsx:245](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/subsumtion-workspace.tsx>) ·
      [marking-panel.tsx:79](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m72) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m72)

### Tax-CMS

- [x] **M73: Nachweis entfernt, aber Antwort verloren: Dokument bleibt dauerhaft gesperrt, keine
      Funktion gibt es wieder frei.** Nachgestellt. Entfernt das Tax-CMS einen bestätigten Nachweis,
      geht aber die Antwort verloren (Zeitlimit), bleibt das Dokument in der Kanzleikonsole gesperrt
      und lässt sich nicht mehr löschen. Ein zweites Entfernen endet mit 404, und der Abgleich beim
      Öffnen der Durchführung betrachtet nur Verknüpfungen ohne Nachweis-ID. Eine Freigabe über die
      Anwendung gibt es danach nicht.
      [nachweis-aktion.ts:181](../../apps/web/src/server/tcms/durchfuehrung/nachweis-aktion.ts) ·
      [abgleich.ts:96](../../apps/web/src/server/tcms/durchfuehrung/abgleich.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m73) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m73)
- [x] **M74: Kontrollwerte: „1,234.56“ wird still als 1,23 gespeichert statt abgewiesen.**
      Nachgestellt. Ein Betrag im englischen Format wie „1,234.56“ wird in Durchführung und
      Portal-Kontrollaufgabe ohne Feldfehler als 1,23 übernommen. parseDezimal entfernt bei
      vorhandenem Komma alle Punkte, ohne ihre Stellung zu prüfen; der Betragsparser des
      Länder-Monitors weist denselben Text ab.
      [werte.ts:71](../../apps/web/src/components/tcms/durchfuehrung/werte.ts) ·
      [formular.ts:72](../../apps/web/src/server/tcms/durchfuehrung/formular.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m74) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m74)
- [x] **M75: Teilerfolg mehrstufiger TCMS-Aktionen erscheint als vollständiger Fehlschlag, die Seite
      bleibt veraltet.** Nachgestellt. Scheitert im Portal eine von mehreren Dateien, erscheint
      „Nicht hochgeladen.“, obwohl frühere Dateien bereits im Tax-CMS angehängt sind; die Seite wird
      nicht aktualisiert. Ebenso beim Übermitteln: Das Speichern gelingt, das Einreichen scheitert,
      und der empfohlene zweite Versuch endet mit einem Konflikt gegen die eigene Speicherung. Die
      Aktionen brechen beim ersten Fehler ab und melden den Teilerfolg nicht.
      [\[id\]/actions.ts:179](<../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
      [\[id\]/actions.ts:108](<../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m75) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m75)
- [x] **M76: Triage: „Folge verwerfen“ legt nebenbei alle angekreuzten Folgen an.** Nachgestellt.
      Wer in der Ereignis-Triage einen Folgenvorschlag über den Dialog verwirft, sendet zugleich das
      umgebende Formular ab: Die übrigen angehakten Vorschläge werden ohne eigenen Klick zum Anlegen
      geschickt. Ist auch der verworfene Vorschlag angehakt, geht er ebenfalls mit. Ursache ist das
      Submit-Ereignis des Portal-Dialogs, das im React-Baum bis zum Elternformular aufsteigt.
      [formular.ts:74](../../apps/web/src/components/tcms/formular.ts) ·
      [triage.tsx:236](<../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/ereignisse/triage.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m76) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m76)
- [x] **M77: Kontrolle: „Zuständigkeiten ändern“ speichert Personen einer anderen Kontrolle oder
      macht die letzte Änderung rückgängig.** Nachgestellt. Beim Wechsel zu einer anderen Kontrolle
      behält das Zuständigkeitsformular die Personen der vorherigen; Speichern schreibt sie der
      neuen Kontrolle zu. Auch nach dem Speichern zeigt das Formular wieder die alten Personen,
      sodass eine zweite Änderung die erste zurücknimmt. Ursache sind unkontrollierte Auswahlfelder
      mit defaultValue ohne key.
      [zustaendigkeit.tsx:49](../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx) ·
      [zustaendigkeit.tsx:108](../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m77) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m77)

### Formulare und Oberfläche

- [x] **M78: Rechtsform und Priorität springen nach erfolgreichem Speichern zurück; das nächste
      Speichern schreibt den alten Wert.** Nachgestellt, zusätzlich im Browser. Nach erfolgreichem
      Speichern der GwG-Stammdaten zeigt das Auswahlfeld wieder die alte Rechtsform, obwohl die neue
      gespeichert ist. Wer danach auf derselben Seite noch etwas ändert und speichert, setzt die
      Rechtsform unbemerkt zurück und löst erneut die GwG-Prüfung aus. Ursache: React setzt das
      Formular nach der Action zurück und übernimmt einen geänderten defaultValue bei select nicht;
      das Feld Priorität ist gleich gebaut.
      [edit/page.tsx:284](<../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
      [edit/page.tsx:111](<../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m78) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m78)
- [x] **M79: Rund 30 Formulare verlieren nach einer Fehlermeldung alle Eingaben; abgewählter
      Login-Link wird beim zweiten Versuch doch gesendet.** Nachgestellt. Teilweise bestätigt.
      Meldet die Server-Action einen Fehler, leert React in den Formularen mit nativem action= alle
      unkontrollierten Felder; der CHANGELOG sagt das Gegenteil zu. Beim Anlegen eines
      Ansprechpartners springt dabei auch das abgewählte Häkchen „Login-Link per E-Mail senden“
      zurück, sodass der zweite Versuch eine ungewollte Einladung verschickt. Auslöser ist etwa eine
      Adresse ohne Top-Level-Domain, die der Browser akzeptiert und der Server ablehnt.
      [client-contacts-panel.tsx:78](../../apps/web/src/components/client-contacts-panel.tsx) ·
      [client-contacts-panel.tsx:153](../../apps/web/src/components/client-contacts-panel.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m79) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m79)
- [x] **M80: PEP-Status springt nach einer Fehlermeldung auf „Keine PEP“ und wird beim zweiten Klick
      so gespeichert.** Nachgestellt. Scheitert das Speichern der Personenangaben mit einem
      allgemeinen Fehler, springt der gewählte PEP-Status von „PEP / enges Familienmitglied“ auf
      „Keine PEP“, während alle Textfelder stehen bleiben. Ein erneuter Klick auf „Speichern“
      überträgt dann isPep=false. Ursache ist der Formular-Reset von React bei einem kontrollierten
      select.
      [person-general-form.tsx:218](<../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx>) ·
      [person-general-form.tsx:342](<../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/person-general-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m80) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m80)
- [x] **M81: Abgeschaltete automatische Mandantenanforderung schaltet sich beim nächsten Speichern
      des Terminplans wieder ein.** Nachgestellt. Wird die automatische Mandantenanforderung im
      Terminplan abgeschaltet und gespeichert, ist das Häkchen danach wieder gesetzt, obwohl der
      Server „aus“ gespeichert hat. Das nächste Speichern auf derselben Seite schaltet die Automatik
      damit wieder ein; umgekehrt wird eine gerade eingeschaltete Automatik wieder abgeschaltet.
      Ursache: Der Formular-Reset stellt den DOM-Wert vom Seitenaufbau her, der React-Zustand bleibt
      davon unberührt.
      [tax-schedule-form.tsx:153](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx>) ·
      [tax-schedule-form.tsx:193](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/tax-schedule-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m81) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m81)
- [x] **M82: Fälligkeit eines Workflow-Schritts: Eintippen speichert ein falsches Datum.**
      Nachgestellt. Wer die Fälligkeit eines Workflow-Schritts eintippt statt sie im Kalender zu
      wählen, speichert ein falsches Datum: Das Feld speichert und schließt beim ersten gültigen
      Zwischenstand. In Chromium mit deutscher Oberfläche wurde aus dem 20.12.2026 beim Tippen von
      24.01.2027 der 02.12.2026, bei leerem Feld ein Datum im Jahr 2.
      [item-row.tsx:184](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
      [item-row.tsx:146](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m82) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m82)
- [x] **M83: Netzabbruch oder Serverfehler beim Speichern ersetzt die ganze Seite durch die
      Fehlergrenze, Eingaben sind verloren.** Nachgestellt. Bricht beim Klick auf „Entwurf
      speichern“ im Portalformular die Verbindung ab oder antwortet der Proxy mit 502, ersetzt die
      Fehlergrenze den ganzen Seiteninhalt und alle noch nicht gespeicherten Antworten sind
      verloren. Ursache: Der abgelehnte Action-Aufruf in startTransition wird nicht abgefangen;
      dasselbe Muster steht unter anderem in den Portal-Stammdaten, der Rechnungsanlage und dem
      GwG-Onboarding.
      [filler.tsx:78](<../../apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx>) ·
      [filler.tsx:104](<../../apps/web/src/app/portal/(protected)/forms/[id]/filler.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m83) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m83)
- [x] **M84: Steuererklärung bearbeiten: Formular behält den vorherigen Inhalt und überschreibt
      damit eine andere Erklärung.** Nachgestellt. Klickt man bei offenem Formular „Erklärung
      erfassen“ auf den Bearbeiten-Stift einer vorhandenen Steuererklärung, behält das Formular
      seinen bisherigen Inhalt, speichert aber auf die angeklickte Erklärung. Aus KST 2023 wird so
      EST des Vorjahres, Sollbeträge und Notizen werden geleert. Ursache ist ein fehlender key am
      Formular; im Editor der Anforderungsvorlagen steht beim Wechsel die falsche Überschrift über
      den Daten der vorherigen Vorlage.
      [filings-section.tsx:104](<../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>) ·
      [filings-section.tsx:248](<../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m84) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m84)
- [x] **M85: Filterlisten: „Reset“ und gespeicherte Ansichten lassen Auswahlfelder auf dem alten
      Filter stehen.** Nachgestellt. Nach „Reset“ in der Mandantenliste ist die Liste ungefiltert,
      Auswahlfelder und das Häkchen „Nur meine Mandanten“ zeigen aber weiter den alten Filter. Das
      nächste „Anwenden“ schickt ihn wieder mit und liefert unerwartet zu wenige oder keine Treffer.
      Ursache: Bei reinem Wechsel der Suchparameter bleibt das Formular montiert und übernimmt neue
      Vorgabewerte dort nicht; weitere Filterlisten sind gleich gebaut.
      [clients/page.tsx:158](<../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
      [clients/page.tsx:238](<../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m85) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m85)
- [x] **M86: DSGVO-Antrag: vorausgewählter Haken bestätigt ein ausgetauschtes Ergebnis ungeprüft und
      verschiebt das Prüfdatum bei jedem Speichern.** Nachgestellt. Im DSGVO-Antrag ist der Haken
      „Ergebnis geprüft“ nach der ersten Prüfung vorbelegt und gilt bei jedem Speichern als neue
      Prüfung: Ein ausgetauschtes Ergebnisdokument gilt sofort als geprüft, und schon eine ergänzte
      Notiz verschiebt Prüfdatum und prüfende Person. Danach wird der Abschluss mit dem wahren,
      früheren Versandtag abgelehnt. Geleerte Notiz, geleertes Dokument und ein Versandtag im
      offenen Status werden trotz Erfolgsmeldung nicht übernommen.
      [dsgvo/actions.ts:228](<../../apps/web/src/app/staff/(protected)/admin/dsgvo/actions.ts>) ·
      [\[id\]/page.tsx:231](<../../apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m86) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m86)
- [x] **M87: Formular-Editor nimmt Minimum und Maximum als Freitext an; mit „1.000“ oder „1,5“ ist
      das Formular für Mandanten nicht ausfüllbar.** Nachgestellt. Der Formular-Editor speichert
      Minimum und Maximum ungeprüft als Freitext. Mit „1.000“, „1,5“ oder einem deutschen Datum wird
      die Vorlage mit Erfolgsmeldung gespeichert und zugewiesen, beim Ausfüllen werden aber gültige
      Werte abgelehnt (bei Maximum „1.000“ schon 500). Bereits zugewiesene Formulare lassen sich
      nicht reparieren, weil ihr Schema eingefroren ist.
      [forms/actions.ts:146](<../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
      [forms/actions.ts:147](<../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m87) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m87)
- [x] **M88: Terminplan: fehlende oder leere Tage werden als 1 Tag und 0 Tage Vorwarnung gespeichert
      statt 10 und 3.** Nachgestellt. Wird eine neue Steuerart mit ausgeschalteter automatischer
      Anforderung gespeichert oder bleiben die Tagefelder leer, speichert der Terminplan 1 Tag
      Vorlauf und 0 Tage Vorwarnung statt der vorgesehenen 10 und 3. Beim späteren Einschalten der
      Automatik gelten diese Werte weiter, sodass die Mandantenanforderung erst einen Tag vor dem
      Termin und ohne interne Vorwarnung hinausginge. Ursache ist die Umwandlung leerer Werte in 0
      vor der Prüfung auf den Rückfallwert.
      [tax-schedule/actions.ts:303](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
      [tax-schedule/actions.ts:75](<../../apps/web/src/app/staff/(protected)/clients/[id]/tax-schedule/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m88) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m88)

### Anmeldung, Zugriff und Verwaltung

- [x] **M89: Laufender Timer auf inzwischen gesperrtem Mandanten blockiert die Zeiterfassung
      dauerhaft.** Nachgestellt. Verliert eine Person den Mandantenzugriff (Vertraulich-Flag,
      Wechsel auf RESTRICTED, entfallene Zuordnung), während ihr Timer auf diesem Mandanten läuft,
      kann sie ihn nicht mehr stoppen und auch keinen neuen starten, selbst ohne Mandant. Die Seite
      blendet den laufenden Eintrag aus und bietet nur „Neuer Timer“ an. Beheben lässt sich das nur,
      indem jemand den Zugriff wiederherstellt.
      [time/actions.ts:85](<../../apps/web/src/app/staff/(protected)/time/actions.ts>) ·
      [time/actions.ts:47](<../../apps/web/src/app/staff/(protected)/time/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m89) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m89)
- [x] **M90: TOTP-Prüfung hat keine Zeittoleranz, obwohl Kommentar und Wiederholsperre ±1 Fenster
      annehmen.** Nachgestellt. Die TOTP-Prüfung akzeptiert nur das laufende 30-Sekunden-Fenster.
      Ein kurz vor dem Wechsel abgelesener Code oder eine um wenige Sekunden abweichende Telefonuhr
      führt zur Ablehnung; das Anmeldeticket ist dann verbraucht und der Versuch zählt als
      Fehlversuch. verifySync wird ohne epochTolerance aufgerufen, obwohl Kommentar und
      Wiederholsperre von ±1 Fenster ausgehen. [totp.ts:49](../../apps/web/src/server/auth/totp.ts) ·
      [totp-replay.ts:4](../../apps/web/src/server/auth/totp-replay.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m90) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m90)
- [x] **M91: Abgelehnte Rollenänderung sieht in der Benutzerverwaltung wie gespeichert aus,
      abgelehnte Deaktivierung bleibt stumm.** Nachgestellt. Lehnt der Server eine Rollenänderung
      ab, etwa beim Abwählen der einzigen Rolle, bleibt der Chip abgewählt, „Speichern“ verschwindet
      und es erscheint keine Meldung; die Rolle besteht aber weiter. Beim Deaktivieren und bei den
      Tätigkeitsbereichen wird eine Ablehnung ebenfalls verschwiegen. Ursache ist das verworfene
      ActionResult; dasselbe Muster steht in rund 20 weiteren Client-Aufrufen.
      [row-forms.tsx:254](<../../apps/web/src/app/staff/(protected)/admin/users/row-forms.tsx>) ·
      [row-forms.tsx:40](<../../apps/web/src/app/staff/(protected)/admin/users/row-forms.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m91) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m91)
- [x] **M92: „Login-Link per E-Mail senden“ meldet Erfolg, obwohl kein Link versendet wurde.**
      Nachgestellt. Beim Anlegen eines Ansprechpartners mit „Login-Link per E-Mail senden“ schließt
      sich das Formular wie bei Erfolg, auch wenn weder Mail noch Link entstanden sind: bei
      Mandanten ohne Freigabe und bei einer weiteren Anforderung binnen 60 Sekunden.
      requestMagicLink antwortet zum Schutz der öffentlichen Anmeldung immer mit ok, und die
      Kanzlei-Aktion prüft das nicht. Nur SMTP-Fehler lösen wenigstens eine Glockenmeldung aus.
      [contacts/actions.ts:91](<../../apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts>) ·
      [magic-link.ts:197](../../apps/web/src/server/auth/magic-link.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m92) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m92)
- [x] **M93: Eigene Mandantenfelder: ungültige oder veraltete Werte werden mit „Gespeichert“
      gelöscht.** Nachgestellt. Ungültige Eingaben in eigenen Mandantenfeldern, etwa ein Link ohne
      https://, werden mit der Anzeige „Gespeichert“ als leer abgelegt. Wurde der Wert einer
      Auswahloption geändert oder entfernt, löscht das nächste Speichern eines beliebigen anderen
      Felds den bisherigen Auswahlwert ohne Hinweis. Ursache: normalizeValue gibt bei unzulässigen
      Werten null statt eines Fehlers zurück, und das Formular sendet immer alle Felder.
      [custom-fields/actions.ts:230](<../../apps/web/src/app/staff/(protected)/admin/custom-fields/actions.ts>) ·
      [custom-fields/actions.ts:274](<../../apps/web/src/app/staff/(protected)/admin/custom-fields/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m93) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m93)
- [x] **M94: Optionen eines Auswahlfelds lassen sich nicht eintippen.** Nachgestellt. Im Editor für
      eigene Mandantenfelder lassen sich mehrere Auswahloptionen nicht eintippen: Zeilenumbruch und
      Leerzeichen am Zeilenende verschwinden sofort, aus zwei Zeilen wird eine verstümmelte Option.
      Ursache ist, dass das Textfeld bei jedem Tastendruck zerlegt und aus dem Ergebnis neu
      aufgebaut wird; Einfügen aus der Zwischenablage funktioniert.
      [editor.tsx:345](<../../apps/web/src/app/staff/(protected)/admin/custom-fields/editor.tsx>) ·
      [editor.tsx:374](<../../apps/web/src/app/staff/(protected)/admin/custom-fields/editor.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m94) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m94)
- [x] **M95: Mandanten-Cockpit: entfernte Blöcke kommen nach dem Speichern wieder, ab dem dritten
      wird das ganze Layout still auf Standard gesetzt.** Nachgestellt. Entfernt ein Administrator
      im Mandanten-Cockpit einen oder zwei Blöcke, stehen sie nach dem Speichern wieder unten im
      Layout. Ab drei entfernten Blöcken wird das gesamte angepasste Layout durch den Standard
      ersetzt, trotz Erfolgsmeldung. Ursache: normalize() hält jeden fehlenden Block für ein
      veraltetes Layout und läuft auch beim Schreiben.
      [client-layout.ts:63](../../apps/web/src/server/settings/client-layout.ts) ·
      [client-layout.ts:107](../../apps/web/src/server/settings/client-layout.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m95) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m95)
- [x] **M96: Test an die n8n-Test-URL überschreibt den Prüfstatus der Produktionsroute und steuert
      damit den Betriebsalarm.** Nachgestellt. Ein Test über die n8n-Test-URL überschreibt den
      Prüfstatus der Produktionsroute: Eine gestörte Produktion gilt danach als verifiziert und
      fällt aus der Alarmzählung, eine intakte gilt nach einem Fehlschlag der Test-URL als
      fehlerhaft. Bei n8n Cloud bleibt der falsche Stand bis zum nächsten manuellen Test, sonst bis
      zum nächsten Lauf des 15-Minuten-Jobs. Ursache: testN8nEndpoint speichert das Ergebnis
      unabhängig von useTestUrl.
      [endpoints.ts:414](../../apps/web/src/server/n8n-settings/endpoints.ts) ·
      [endpoints.ts:427](../../apps/web/src/server/n8n-settings/endpoints.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m96) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m96)

### Betrieb, Worker und Audit

- [x] **M97: audit-rotate: Fehler bei einem Tenant beendet die Archivierung aller folgenden und
      unterdrückt den Rückstandsalarm.** Nachgestellt. Scheitert audit-rotate bei einem Tenant, etwa
      an einer beschädigten Kette, werden alle folgenden Tenants nicht archiviert und der
      Rückstandsalarm wird nicht geschrieben. Ursache ist die Tenant-Schleife ohne Fehlerisolation,
      mit der Rückstandsmeldung erst nach der Schleife. Betroffen sind nur Installationen mit
      mehreren Tenants. [audit-rotate.ts:565](../../apps/worker/src/jobs/audit-rotate.ts) ·
      [audit-rotate.ts:599](../../apps/worker/src/jobs/audit-rotate.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m97) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m97)
- [x] **M98: Fehlgeschlagene Versiegelung endet als erfolgreicher Job; die konfigurierten
      Wiederholungen greifen nie.** Nachgestellt. Fällt der Zeitstempeldienst beim Tagessiegel kurz
      aus, endet der Job trotzdem als erfolgreich, und die vorgesehenen Wiederholungen laufen nicht.
      Ursache ist der catch je Tenant, der den Fehler nur in das Ergebnis schreibt. Das Siegel
      entsteht erst beim nächsten Tageslauf; beim Restore-Test liegt nach Codelesung dasselbe Muster
      vor. [evidence-seal.ts:112](../../apps/worker/src/jobs/evidence-seal.ts) ·
      [job-queues.ts:131](../../packages/config/src/job-queues.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m98) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m98)
- [x] **M99: S3-Preflight hängt an PATH und Arbeitsverzeichnis; jeder Fehler startet SeaweedFS neu,
      die geplante TCMS-Sicherung kann dauerhaft ausfallen.** Nachgestellt. Die eingerichtete
      nächtliche TCMS-Sicherung scheitert, wenn node nicht im kurzen PATH von cron liegt, und
      erstellt dabei jede Nacht den SeaweedFS-Container neu. Ursache: Der S3-Vorabtest wertet jeden
      Fehler, auch ein fehlendes node oder ein fremdes Arbeitsverzeichnis, als veraltete
      S3-Zugangsdaten. [backup.sh:770](../../scripts/ops/backup.sh) ·
      [backup.sh:813](../../scripts/ops/backup.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m99) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m99)
- [x] **M100: Verwaltetes Traefik bricht Uploads nach 60 Sekunden ab.** Nachgestellt. Im verwalteten
      Traefik-Modus bricht jeder Upload nach 60 Sekunden mit HTTP 500 ab. Eine erlaubte 25-MB-Datei
      scheitert dadurch an Anschlüssen unter etwa 3,3 Mbit/s Upload. Ursache ist das voreingestellte
      Lese-Limit von Traefik, das die Konfiguration nicht anpasst.
      [docker-compose.traefik.yml:29](../../infra/compose/docker-compose.traefik.yml) ·
      [traefik.sh:66](../../scripts/ops/traefik.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m100) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m100)
- [x] **M101: Produktions-Restore stoppt den Betrieb und setzt die Sperre, bevor --confirm-overwrite
      und die Datei geprüft sind; relative --file-Pfade gehen ins Leere.** Nachgestellt. Fehlt beim
      Produktions-Restore --confirm-overwrite oder stimmt der Dateipfad nicht, bemerkt das erst der
      letzte Schritt; dann sind die Dienste gestoppt und ihr Neustart ist gesperrt. Relative Pfade
      werden zudem unter apps/web statt im aktuellen Verzeichnis gesucht. Ursache ist die
      unvollständige Vorabprüfung im Shell-Skript. [restore.sh:165](../../scripts/ops/restore.sh) ·
      [restore.sh:29](../../scripts/ops/restore.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m101) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m101)

### Performance

- [x] **M102: IMAP-Abruf lädt bei jedem Lauf die Kopfdaten des gesamten Rückstands und verarbeitet
      davon zehn.** Nachgestellt. Bei einem Rückstand holt der Postfachabruf je Lauf die Kopfdaten
      aller offenen Mails, verarbeitet aber nur zehn. Bei 4.000 Mails sind das rund 1,1 MB je Lauf
      und höchstens 120 Mails pro Stunde, der Rückstand braucht also über 30 Stunden. Der Bereich
      n:\* ist nicht auf die Stapelgröße begrenzt. [imap.ts:185](../../packages/mail/src/imap.ts) ·
      [job-queues.ts:97](../../packages/config/src/job-queues.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m102) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m102)
- [x] **M103: Prisma-\_count in Seitenlisten zählt bei jedem Aufruf die ganze Kindtabelle statt der
      25 bis 50 Zeilen der Seite.** Nachgestellt. Mandanten-, Anforderungs- und Wiedervorlagenliste
      zählen bei jedem Aufruf die gesamte Kindtabelle der Kanzlei, um 25 bis 50 Zähler anzuzeigen.
      Bei 570.000 Dokumenten dauert allein die Abfrage der Mandantenliste 1,2 bis 1,6 s statt rund
      30 ms. Ursache ist Prismas \_count, das als gruppierte Unterabfrage ohne Einschränkung auf die
      Seite läuft.
      [clients/page.tsx:66](<../../apps/web/src/app/staff/(protected)/clients/page.tsx>) ·
      [requests/page.tsx:67](<../../apps/web/src/app/staff/(protected)/requests/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m103) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m103)
- [x] **M104: Benachrichtigungsglocke, Benachrichtigungsseite und Dashboard-Kachel prüfen
      RLS-Funktionen für den ganzen Jahresbestand, um 8 bis 100 Zeilen zu zeigen.** Nachgestellt.
      Das Öffnen der Benachrichtigungsglocke dauert bei rund 6.000 aufbewahrten Hinweisen je Person
      0,7 bis 0,9 s, obwohl nur acht Einträge angezeigt werden. Es fehlt ein Index in
      Zeitreihenfolge, deshalb laufen die Zugriffsprüfungen der Datenbank für alle Hinweise des
      Aufbewahrungsjahres vor dem Sortieren.
      [recent/route.ts:18](../../apps/web/src/app/api/staff/notifications/recent/route.ts) ·
      [schema.prisma:1969](../../packages/db/prisma/schema.prisma) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m104) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m104)

### Redundanz

- [x] **M105: Zwei Wege der Mandantenanlage mit auseinandergelaufenen Prüfungen.** Nachgestellt.
      Über „Onboarding starten“, den hervorgehobenen Anlageweg, entsteht ein Doppel-Mandant ohne
      Warnung, und eine deutsche PLZ mit falscher Stellenzahl wird gespeichert. Die Schnellanlage
      fängt beides ab: Die Mandantenanlage ist zweimal programmiert, und diese Prüfungen wurden nur
      in einer Fassung nachgerüstet.
      [new/actions.ts:71](<../../apps/web/src/app/staff/(protected)/clients/onboarding/new/actions.ts>) ·
      [new/actions.ts:18](<../../apps/web/src/app/staff/(protected)/clients/onboarding/new/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m105) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#m105)

## Niedrig

Beschreibung, Nachweis und Behebung stehen in der
[Einzelliste](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md).

### Sicherheit

- [x] **N1:** Doppelprüfung bei der Mandantenanlage nennt den Namen vertraulicher Mandanten.
      [new/actions.ts:130](<../../apps/web/src/app/staff/(protected)/clients/new/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n1) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n1)
- [x] **N2:** Gespeichertes SMTP-Passwort geht beim Anbieterwechsel an den neuen Server.
      [mail-actions.ts:154](<../../apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n2) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n2)
- [x] **N3:** Anonymisierung lässt eingereichte Formularantworten in form_submission_revision im
      Klartext.
      [anonymize-client-data.ts:130](../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n3) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n3)
- [x] **N4:** Offene GwG-Einladung bleibt nach dem Mandatsende nutzbar.
      [invite-lifecycle.ts:13](../../apps/web/src/server/gwg-onboarding/invite-lifecycle.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n4) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n4)
- [x] **N5:** Antwort per eingehender Mail umgeht die Kontaktbindung persönlicher Anfragen.
      [operations.ts:174](../../apps/web/src/server/n8n/operations.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n5) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n5)

### Fristen, Bescheide und Kalender

- [x] **N6:** Automatische Anforderung gilt schon am Morgen des Fälligkeitstags als überfällig.
      [operations.ts:23](../../apps/web/src/server/n8n/operations.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n6) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n6)
- [x] **N7:** Arbeitstagezählung verliert bei der Herbstumstellung den letzten Urlaubstag.
      [absences/actions.ts:47](<../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n7) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n7)
- [x] **N8:** Beenden einer Abwesenheit kurz nach Mitternacht speichert den Vortag.
      [absences/actions.ts:330](<../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n8) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n8)
- [x] **N9:** Vertretungssicht zeigt deaktivierte Personen dauerhaft als abwesend.
      [coverage.ts:45](../../apps/web/src/server/absences/coverage.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n9) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n9)
- [x] **N10:** Wiedervorlage aus Telefonnotiz trägt das Übernahmedatum statt des Notizdatums.
      [phone-notes/actions.ts:417](<../../apps/web/src/app/staff/(protected)/phone-notes/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n10) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n10)
- [x] **N11:** Fehler in einem Tenant bricht Steuertermin- und Vollmachtslauf für alle folgenden ab.
      [tax-deadline-materialize.ts:57](../../apps/worker/src/jobs/tax-deadline-materialize.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n11) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n11)
- [x] **N12:** Wiedervorlagen aus Risiko-Delegation und Quantenlos liegen zwischen 0 und 2 Uhr einen
      Tag zu früh. [delegate.ts:91](../../apps/web/src/server/risk/delegate.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n12) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n12)

### Rechnungen, BWA und Lohn

- [x] **N13:** PDF-Rechnung: langer Betreff wird abgeschnitten, Summenblock kann in die Fußzeile
      laufen. [zugferd.ts:635](../../apps/web/src/server/invoicing/zugferd.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n13) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n13)
- [x] **N14:** Übernommene StBVV-Kalkulation führt nach Storno weiter zur stornierten Rechnung.
      [stbvv/page.tsx:63](<../../apps/web/src/app/staff/(protected)/clients/[id]/stbvv/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n14) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n14)
- [x] **N15:** Plan-Ist-Vergleich stellt standardmäßig die Planung des Folgejahres der Hochrechnung
      des laufenden Jahres gegenüber.
      [plan-vs-projection.tsx:30](../../apps/web/src/components/bwa/plan-vs-projection.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n15) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n15)
- [x] **N16:** Personalfragebogen und Vorgangsnachweise drucken interne Codes und UTC-Zeitstempel
      ins PDF. [pdf.ts:64](../../apps/web/src/server/payroll/pdf.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n16) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n16)
- [x] **N17:** Rechnungstyp lässt sich nicht löschen, sobald eine versandte Rechnung ihn nutzt,
      obwohl der Dialog es zusagt.
      [invoice-categories/actions.ts:91](<../../apps/web/src/app/staff/(protected)/admin/invoice-categories/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n17) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n17)
- [x] **N18:** Lohnbogen: Ein nicht abgeschlossener Kanzleiupload blockiert die Abgabe durch
      Arbeitgeber oder Arbeitnehmer ohne erkennbaren Grund.
      [payroll/service.ts:157](../../apps/web/src/server/payroll/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n18) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n18)

### GwG, Datenschutz und Vollmachten

- [x] **N19:** Speichern ohne Änderung kann die GwG-Prüfung zurücksetzen und den Mandanten sperren.
      [edit/page.tsx:301](<../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n19) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n19)
- [x] **N20:** GwG-Assistent zerlegt gespeicherte Anschrift mit zusätzlichem Komma falsch.
      [gwg-onboarding/service.ts:130](../../apps/web/src/server/gwg-onboarding/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n20) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n20)
- [x] **N21:** PEP-Angabe der Vertretung ist Pflicht, bleibt aber ohne Wirkung.
      [verification.ts:400](../../apps/web/src/server/gwg/verification.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n21) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n21)
- [x] **N22:** DSGVO-Konzept beschreibt Kontaktpaket und Kontaktanonymisierung anders als der Code.
      [dsgvo-konzept.md:297](../../docs/compliance/dsgvo-konzept.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n22) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n22)
- [x] **N23:** Verfahrensdokumentation nennt eine andere Zeitstempelstelle als die tatsächlich
      genutzte. [verfahrensdoku.ts:89](../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n23) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n23)
- [x] **N24:** Fehlgeschlagene Sicherung steht in der Verfahrensdokumentation ohne Warnung als
      „Letzte Sicherung“.
      [verfahrensdoku.ts:75](../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n24) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n24)
- [x] **N25:** Selbstauskunft stürzt ab, wenn ein angehakter Ausweisvorschlag vorher von Hand
      gleichlautend eingetragen wurde.
      [identity-capture.tsx:178](../../apps/web/src/components/gwg/identity-capture.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n25) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n25)
- [x] **N26:** Leere Zeile bei Empfängern oder Spezialdienstleistern verhindert das Speichern der
      Einwilligungen. [consent.ts:311](../../apps/web/src/server/privacy/consent.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n26) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n26)
- [x] **N27:** DSGVO-Liste zeigt unter „Eingegangen“ das Erfassungsdatum statt des Eingangsdatums.
      [dsgvo/page.tsx:112](<../../apps/web/src/app/staff/(protected)/admin/dsgvo/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n27) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n27)
- [x] **N28:** GwG-Onboarding: Der Fang um die Benachrichtigung ist wirkungslos, ein DB-Fehler
      verwirft trotzdem die ganze Einreichung.
      [submission-transaction.ts:588](../../apps/web/src/server/gwg-onboarding/submission-transaction.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n28) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n28)
- [x] **N29:** DSGVO-Export: Geht die Commit-Bestätigung verloren, löscht der Worker das Paket eines
      als fertig gebuchten Auftrags.
      [dsgvo-export.ts:162](../../apps/worker/src/jobs/dsgvo-export.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n29) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n29)
- [x] **N30:** Vollmacht lässt sich nach Umklassifizierung ihrer PDF nicht mehr erneut versenden.
      [send-for-signature.ts:102](../../apps/web/src/server/poa/send-for-signature.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n30) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n30)
- [x] **N31:** GwG-Onboarding: Aufräumen nach gescheitertem Upload kann den leeren Dokumentsatz nie
      löschen. [gwg-onboarding/actions.ts:572](../../apps/web/src/app/gwg-onboarding/actions.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n31) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n31)

### Mandantenportal, Postfach und Assistenten

- [x] **N32:** Steuerseite zeigt Saldo 0,00 Euro trotz erwarteter Nachzahlung.
      [steuer/page.tsx:91](<../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n32) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n32)
- [x] **N33:** Signaturseite meldet Code gesendet, obwohl der Mailversand scheiterte.
      [sign-actions.ts:237](<../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n33) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n33)
- [x] **N34:** Mandanten-Assistenten: ältere Vorgänge jenseits der neuesten 100 sind nicht
      erreichbar.
      [assistance-page.tsx:135](../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n34) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n34)
- [x] **N35:** Offene Mandantenpost einer deaktivierten Person erscheint in keinem Arbeitskorb.
      [users/actions.ts:1009](<../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n35) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n35)
- [x] **N36:** Unterbrochene Übernahme einer Portal-Anlage lässt sich nach dem Neuladen nur mit
      exakt demselben Titel und Typ fortsetzen; die Meldung verschweigt das.
      [accept-attachment.ts:256](../../apps/web/src/server/inbox/accept-attachment.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n36) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n36)
- [x] **N37:** Ländercode in Kleinbuchstaben wird bei Stammdatenänderungen ungeprüft übernommen und
      landet so in der E-Rechnung.
      [stammdaten/actions.ts:17](<../../apps/web/src/app/portal/(protected)/stammdaten/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n37) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n37)
- [x] **N38:** Portal-Stammdaten versprechen eine Nachricht nach der Prüfung, es wird aber keine
      verschickt.
      [stammdaten/form.tsx:122](<../../apps/web/src/app/portal/(protected)/stammdaten/form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n38) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n38)

### Workflows, Anforderungen und n8n

- [x] **N39:** Ungelesene Telefonzettel fallen hinter gelesene und aus der Liste.
      [phone-notes/page.tsx:32](<../../apps/web/src/app/staff/(protected)/phone-notes/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n39) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n39)
- [x] **N40:** Formularprüfung setzt jeden Status auf REVIEWED, auch einen Entwurf.
      [forms/actions.ts:320](<../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n40) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n40)
- [x] **N41:** Erneut versuchen und Jetzt zuordnen hängen bei Redis-Ausfall; die Zustellung kann
      danach bis zu sieben Tage liegen bleiben.
      [deliveries.ts:191](../../apps/web/src/server/n8n-settings/deliveries.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n41) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n41)
- [x] **N42:** Workflow-Übersicht zählt höchstens 200 Vorgänge und blendet ältere ohne Hinweis aus.
      [workflows/page.tsx:76](<../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n42) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n42)
- [x] **N43:** Workflow-Start kurz nach Mitternacht setzt alle Schrittfristen einen Tag zu früh.
      [workflows/actions.ts:123](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n43) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n43)
- [x] **N44:** Workflow-Detailseite: pausierter Vorgang mit grünem Haken und Rohtext „PAUSED“,
      Notizen mit UTC-Zeit und Personen-UUID.
      [\[instanceId\]/page.tsx:98](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/[instanceId]/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n44) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n44)
- [x] **N45:** Formularvorlage mit Jahresabschluss-Kampagne: Löschen scheitert mit irreführender
      Meldung. [forms/actions.ts:119](<../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n45) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n45)
- [x] **N46:** n8n-Verbindungsprüfung: NUL-Zeichen in einer Fehlerantwort beendet den Lauf für alle
      folgenden Routen.
      [n8n-connection-probe.ts:217](../../apps/worker/src/jobs/n8n-connection-probe.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n46) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n46)

### Dokumente und E-Mail

- [x] **N47:** Reine HTML-Mails erscheinen leer, lange Mails werden ohne Hinweis gekürzt.
      [imap.ts:404](../../packages/mail/src/imap.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n47) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n47)
- [x] **N48:** DATEV-Belegexport: Zeitraum in UTC, negative Beträge als Text, Manifest nennt eine
      nicht vorhandene Audit-Aktion.
      [datev-belege-export/route.ts:113](../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n48) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n48)
- [x] **N49:** Abgelehnte IMAP-Anmeldung wird nicht erkannt: Microsoft-Postfach pausiert nie,
      falsches Passwort wird alle fünf Minuten wiederholt.
      [imap.ts:454](../../packages/mail/src/imap.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n49) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n49)
- [x] **N50:** Ein hängengebliebener Versandauftrag ohne Vorgang stoppt die Mail-Outbox aller
      Kanzleien. [mail-outbox.ts:233](../../apps/worker/src/jobs/mail-outbox.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n50) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n50)
- [x] **N51:** Lange Titel verlieren im ZIP-Download die Dateiendung.
      [zip.ts:626](../../apps/web/src/server/export/zip.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n51) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n51)
- [x] **N52:** Höherstufung nach GoBD schützt nur die neueste Version, ältere bleiben ohne Sperre.
      [retag.ts:172](../../apps/web/src/server/documents/retag.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n52) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n52)
- [x] **N53:** Excel-Vorschau: Datumsbasis 1904 ignoriert und altes DM-Zahlenformat als Datum
      gelesen. [read-xlsx.ts:442](../../packages/lesedienst/src/xlsx/read-xlsx.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n53) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n53)
- [x] **N54:** Vorschau-Auge für Textdateien öffnet nur „Keine Inline-Vorschau“.
      [document-preview-kind.ts:25](../../apps/web/src/components/document-preview-kind.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n54) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n54)
- [x] **N55:** Prüfen und Schreiben ohne Sperre: gegenseitiges Verschieben erzeugt einen
      Ordnerzyklus, Doppelstart zwei laufende Timer.
      [folder-actions.ts:236](<../../apps/web/src/app/staff/(protected)/documents/folder-actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n55) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n55)

### Recherche, Subsumtion und Wissen

- [x] **N56:** Aufruf eines Wissensartikels ändert dessen „Aktualisiert“-Datum und die Sortierung.
      [\[id\]/page.tsx:47](<../../apps/web/src/app/staff/(protected)/knowledge/[id]/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n56) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n56)
- [x] **N57:** Rechercheergebnis: Einreichen ohne Prüfung von Zuständigkeit und Archivstand.
      [reminders/actions.ts:486](<../../apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n57) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n57)
- [x] **N58:** Wissensartikel: gleichzeitige Bearbeitung überschreibt still.
      [knowledge/actions.ts:207](<../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n58) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n58)
- [x] **N59:** Mandantenstruktur wird gesperrt, sobald ein verknüpfter Mandant anonymisiert ist.
      [mandate-expansion/service.ts:72](../../apps/web/src/server/mandate-expansion/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n59) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n59)
- [x] **N60:** Persönliche Katalog-Kuratierung entfällt bei „Neu analysieren“ und KI-Vertiefung.
      [reanalyze.ts:40](../../apps/web/src/server/risk/reanalyze.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n60) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n60)
- [x] **N61:** Word-Import der Subsumtion löst HTML-Entitäten doppelt auf; die Korrektur gibt es nur
      im RSS-Paket. [extract-text.ts:118](../../apps/web/src/server/risk/extract-text.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n61) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n61)
- [x] **N62:** Export einer großen Teilauswahl von Markierungen scheitert an der URL-Länge.
      [export-panel.tsx:127](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/export-panel.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n62) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n62)
- [x] **N63:** Gewählte Farbe einer eigenen Markierung hat keine Wirkung.
      [marking-style.ts:35](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-style.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n63) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n63)

### Tax-CMS

- [x] **N64:** Lange Kommentare mit Zeilenumbrüchen: Kanzlei schneidet das Ende still ab, Portal
      weist ab. [formular.ts:50](../../apps/web/src/server/tcms/durchfuehrung/formular.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n64) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n64)
- [x] **N65:** Schreibzugriff mit 5xx: Oberfläche rät zum Wiederholen, obwohl der Ausgang offen ist.
      [zustand.ts:378](../../apps/web/src/server/tcms/zustand.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n65) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n65)
- [x] **N66:** Hashketten-Prüfung beginnt bei „erneut starten“ immer wieder von vorn.
      [audit/actions.ts:39](<../../apps/web/src/app/staff/(protected)/tcms/audit/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n66) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n66)
- [x] **N67:** Portal-Meldung: erneutes Absenden nach automatischer Klärung erzeugt doppelte Anlagen
      und eine falsche „ungeklärte Anlage“.
      [meldevorgang.ts:247](../../apps/web/src/server/tcms/portal/meldevorgang.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n67) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n67)
- [x] **N68:** §-153-Folgeentscheidung ist nach „Weitere Klärung“ mit der alten Entscheidung
      vorbelegt.
      [formulare.tsx:1010](../../apps/web/src/components/tcms/feststellungen/formulare.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n68) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n68)
- [x] **N69:** TCMS-Detailbereiche und Risikofreigabe: Erfolgsmeldung steht beim falschen Objekt
      oder verschwindet. [aktion.tsx:79](../../apps/web/src/components/tcms/bereich-b/aktion.tsx) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n69) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n69)

### Formulare und Oberfläche

- [x] **N70:** Terminanfrage im Portal: „Diesen Wunsch entfernen“ entfernt immer den letzten Wunsch.
      [request-form.tsx:165](<../../apps/web/src/app/portal/(protected)/appointments/request-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n70) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n70)
- [x] **N71:** Anforderungen gesammelt schließen: Auswahl bleibt über Seiten- und Filterwechsel
      unsichtbar bestehen.
      [bulk-toolbar.tsx:20](<../../apps/web/src/app/staff/(protected)/requests/bulk-toolbar.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n71) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n71)
- [x] **N72:** Workflow-Schritt zeigt nach einer Übergabe weiter die bisher zuständige Person.
      [item-row.tsx:251](<../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n72) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n72)
- [x] **N73:** Portalantwort mit Anlage lädt die Datei bei jedem neuen Versuch erneut hoch.
      [response-form.tsx:32](<../../apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n73) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n73)
- [x] **N74:** Dashboard-Kacheln zählen gesperrte Mandanten mit, die verlinkten Listen blenden sie
      aus. [widgets.tsx:89](<../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n74) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n74)
- [x] **N75:** Ausweisformular und Start des GwG-Prüfzyklus springen nach einer Ablehnung auf die
      Ausgangswerte zurück.
      [identity-document-review.tsx:769](<../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n75) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n75)
- [x] **N76:** Längengrenzen gelten nur im Server-Schema: „Bitte prüfen Sie die markierten Angaben.“
      ohne Markierung oder dauerhaft scheiterndes Zwischenspeichern.
      [new-marking-panel.tsx:94](<../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n76) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n76)
- [x] **N77:** Urlaubsantrag ablehnen: Für den Ablehnungsgrund fehlt das Eingabefeld.
      [absences/page.tsx:208](<../../apps/web/src/app/staff/(protected)/absences/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n77) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n77)

### Anmeldung, Zugriff und Verwaltung

- [x] **N78:** Kennzahl „Antwortrate (90 Tage)“ rechnet über den gesamten Bestand; zwei Abfragen
      ohne Verwendung. [data.ts:125](<../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n78) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n78)
- [x] **N79:** Erneutes Einladen eines Ansprechpartners löscht Telefon und Rolle.
      [contacts/actions.ts:47](<../../apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n79) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n79)
- [x] **N80:** Weiterleitung zur Anmeldung verliert die Query-Parameter des Ziels.
      [proxy.ts:168](../../apps/web/src/proxy.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n80) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n80)
- [x] **N81:** Nicht entschlüsselbares SMTP-Passwort wird beim Speichern anderer Felder still
      geleert.
      [mail-actions.ts:85](<../../apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n81) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n81)
- [x] **N82:** Audit-Archiv zeigt ab 51 Segmenten falsche Gesamtzahlen.
      [archive/page.tsx:29](<../../apps/web/src/app/staff/(protected)/admin/archive/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n82) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n82)
- [x] **N83:** Mehrere Listensuchen behandeln % und \_ als Platzhalter.
      [list-query.ts:81](<../../apps/web/src/app/staff/(protected)/clients/list-query.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n83) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n83)
- [x] **N84:** Meldungen zu Rechnungen und Vollmachten laufen bei abgeschaltetem Modul weiter und
      verlinken auf 404.
      [invoice-overdue-check.ts:42](../../apps/worker/src/jobs/invoice-overdue-check.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n84) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n84)
- [x] **N85:** Parallele Änderung einer n8n-Route wird still überschrieben, die vorhandene
      Konfliktprüfung greift nicht.
      [endpoints.ts:87](../../apps/web/src/server/n8n-settings/endpoints.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n85) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n85)
- [x] **N86:** Nach Rotation des n8n-Rückkanal-Tokens ordnet der Vorlagenimport weiter das alte
      Credential zu und meldet keine Warnung.
      [callback-import-setup.ts:62](../../apps/web/src/server/n8n/callback-import-setup.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n86) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n86)
- [x] **N87:** Rechnungsexport (CSV) gibt Rechnungs- und Fälligkeitsdatum mit erfundener Uhrzeit
      aus. [export/route.ts:66](../../apps/web/src/app/api/staff/invoices/export/route.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n87) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n87)
- [x] **N88:** Betriebsanleitung verspricht weiterhin, neue n8n-Routen würden immer deaktiviert
      gespeichert. [day-2-operations.md:705](../../docs/operations/day-2-operations.md) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n88) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n88)

### Betrieb, Worker und Audit

- [x] **N89:** Nicht auflösbarer TSA-Host gilt beim Verankern als Infrastrukturfehler: kein
      Fehlerstatus, kein Backoff, neuer Versuch bei jedem Takt.
      [audit-anchor.ts:210](../../apps/worker/src/jobs/audit-anchor.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n89) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n89)
- [x] **N90:** Steuernews-Widget zeigt veraltete Uhrzeit „aktualisiert“, wenn kein Beitrag jünger
      als 14 Tage ist. [tax-news-fetch.ts:133](../../apps/worker/src/jobs/tax-news-fetch.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n90) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n90)
- [x] **N91:** AUDIT_ARCHIVE\_\* sind dokumentiert, erreichen den Worker im Compose-Betrieb aber
      nicht. [audit-rotate.ts:75](../../apps/worker/src/jobs/audit-rotate.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n91) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n91)
- [x] **N92:** `./taxtronik up` lädt die .env anders als deploy: SMTP-Passwort mit `$` oder ` #`
      wird abgeschnitten. [provision.sh:374](../../scripts/ops/provision.sh) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n92) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n92)
- [x] **N93:** Zwei Testdateien der Lieferkette laufen in keinem Job.
      [test_provision_signal_llm.py:1](../../scripts/tests/test_provision_signal_llm.py) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n93) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n93)
- [x] **N94:** verify:chain meldet „Kette intakt“, ohne die TSA-Token der Tagessiegel und Anker zu
      prüfen, wenn TIMESTAMP_AUTHORITY_URL leer ist.
      [verify.ts:182](../../packages/evidence/src/cli/verify.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n94) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n94)
- [x] **N95:** RFC-3161-Prüfung lehnt gültige Zeitstempel ab, deren ESSCertIDv2 mit SHA-384 oder
      SHA-512 gebildet ist.
      [rfc3161-verify.ts:152](../../packages/evidence/src/ports/rfc3161-verify.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n95) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n95)
- [x] **N96:** Deploy-Readiness meldet „put→get→delete ok“, auch wenn das Löschen im Speicher
      abgelehnt wurde. [deploy-readiness.ts:189](../../packages/storage/src/deploy-readiness.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n96) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n96)
- [x] **N97:** Ein Feed-Eintrag mit &amp;#0; verhindert das Speichern des ganzen 250er-Stapels neuer
      Steuernews. [src/index.ts:54](../../packages/rss/src/index.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n97) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n97)

### Performance

- [x] **N98:** Trigger beim Anlegen von Benachrichtigungen vergleicht die ID als Text und umgeht den
      Primärschlüssel.
      [app.notification_derive_client_scope().sql:34](<../../packages/db/prisma/sql/functions/app.notification_derive_client_scope().sql>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n98) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n98)
- [x] **N99:** Backup-Code-Hashes blockieren beim TOTP-Setup den Web-Prozess.
      [login/actions.ts:353](<../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n99) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n99)
- [x] **N100:** Formularliste im Portal lädt alle Einreichungen samt Antworten und Schema.
      [forms/page.tsx:36](<../../apps/web/src/app/portal/(protected)/forms/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n100) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n100)
- [x] **N101:** Traefik-Uploadpuffer von 64 MB: drei gleichzeitige große Uploads enden mit HTTP 500.
      [docker-compose.traefik.yml:29](../../infra/compose/docker-compose.traefik.yml) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n101) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n101)
- [x] **N102:** PostgreSQL-JIT ist im Auslieferungsstand aktiv und verlangsamt mehrere häufig
      genutzte Seiten um das Zwei- bis Vierfache.
      [docker-compose.yml:59](../../infra/compose/docker-compose.yml) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n102) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n102)
- [x] **N103:** Fristenkontrollbuch zählt offene Einträge je Quelle bis zu dreimal über die gesamte
      Historie. [kontrollbuch.ts:259](../../apps/web/src/server/fristen/kontrollbuch.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n103) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n103)
- [x] **N104:** GwG-Kontrollliste lädt für jede Seite alle Mandanten samt vollständigen Prüfungen
      und blättert im Speicher. [control-list.ts:150](../../apps/web/src/server/gwg/control-list.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n104) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n104)
- [x] **N105:** Seite Rückmeldungen überträgt alle Mandantenkontakte zweimal als Auswahloptionen.
      [interactions/page.tsx:28](<../../apps/web/src/app/staff/(protected)/interactions/page.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n105) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n105)
- [x] **N106:** GwG-Onboarding liest die Ausweisdatei aus dem Objektspeicher in offener Transaktion
      mit gesperrter Einladung.
      [gwg-onboarding/actions.ts:674](../../apps/web/src/app/gwg-onboarding/actions.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n106) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n106)
- [x] **N107:** Dashboard-Kachel „Dokumente“ zählt bei jedem Aufruf und alle zwei Minuten den
      gesamten Dokumentbestand.
      [widgets.tsx:81](<../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n107) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n107)

### Redundanz

- [x] **N108:** app.portal_inbox_guard enthält tote Zweige für Thread und Anhang, deren Regeln in
      den v2-Funktionen weiterlaufen.
      [app.portal_inbox_guard().sql:24](<../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n108) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n108)
- [x] **N109:** Schutz gegen offene Weiterleitung dreifach kopiert, dazu ungenutzte Hilfsfunktionen.
      [login/actions.ts:426](<../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n109) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n109)
- [x] **N110:** Workflow-Mails geben Markdown aus denselben Vorlagen als Rohtext aus.
      [execute-step.ts:949](../../apps/web/src/server/workflows/execute-step.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n110) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n110)
- [x] **N111:** Alarm der GwG-Object-Lock-Verlängerung fehlt in /api/health/detail.
      [maintenance-backlog.ts:24](../../apps/web/src/server/jobs/maintenance-backlog.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n111) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n111)
- [x] **N112:** Tote Vertrauensausnahme semver@6.3.1 in trustPolicyExclude.
      [pnpm-workspace.yaml:33](../../pnpm-workspace.yaml) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n112) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n112)
- [x] **N113:** „Zuständige Berufsträgerin“ wird an drei Stellen verschieden bestimmt.
      [personen.ts:96](../../apps/web/src/server/tcms/ereignisse/personen.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n113) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n113)
- [x] **N114:** TCMS-Health-Check existiert, wird aber nirgends aufgerufen.
      [checks.ts:264](../../apps/web/src/server/health/checks.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n114) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n114)
- [x] **N115:** Dateiauslieferung zu TCMS-Verweisen doppelt umgesetzt, Fehlerverhalten schon
      verschieden. [auslieferung.ts:129](../../apps/web/src/server/tcms/abruf/auslieferung.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n115) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n115)
- [x] **N116:** BWA-Import Addison und DATEV: fast gleicher Transaktionsblock doppelt.
      [bwa/actions.ts:157](<../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n116) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n116)
- [x] **N117:** Arbeitgeberteil speichern prüft Zugang und Schreiblimit doppelt und verbraucht das
      Kontingent zweifach.
      [payroll/actions.ts:32](<../../apps/web/src/app/portal/(protected)/payroll/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n117) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n117)
- [x] **N118:** Manueller Nachrichtenabruf dupliziert den Worker und erzeugt je bekanntem Eintrag
      einen fehlschlagenden INSERT. [fetcher.ts:80](../../apps/web/src/server/tax-news/fetcher.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n118) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n118)
- [x] **N119:** Doppelte Markierungsabbildung und ungenutzte Exporte in Subsumtion und Vollmacht.
      [risk-analyse-llm.ts:194](../../apps/worker/src/jobs/risk-analyse-llm.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n119) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n119)
- [x] **N120:** Listen und Bezeichnungen der Termin- und Bescheidarten mehrfach gepflegt.
      [events.ts:302](../../apps/web/src/server/timeline/events.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n120) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n120)
- [x] **N121:** Vier Formularhüllen mit gleichem Zweck und unterschiedlichem Verhalten.
      `action-form.tsx:9` (seit der Behebung entfernt) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n121) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n121)
- [x] **N122:** Toter Code: rund 60 ungenutzte Exporte, darunter abgelöste Schutzfunktionen mit
      eigenen Tests, dazu eine ungenutzte Abhängigkeit und tote Spalten.
      [reverification.ts:327](../../apps/web/src/server/gwg/reverification.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n122) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n122)
- [x] **N123:** Gleichlautende Hilfsfunktionen und Tabellen, die bisher nicht auseinanderlaufen.
      [login/actions.ts:426](<../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n123) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n123)
- [x] **N124:** Toter Upload- und Einstellungscode, darunter ein Schreibweg ohne Vorab-Journal.
      [src/service.ts:1148](../../packages/storage/src/service.ts) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n124) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n124)
- [x] **N125:** Stundensatz je Zeiteintrag ist ungenutzt: Feld wird nirgends gesetzt.
      [billing/actions.ts:122](<../../apps/web/src/app/staff/(protected)/clients/[id]/billing/actions.ts>) ·
      [Nachweis](2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n125) ·
      [Behebung](2026-12-21-vollpruefung-nachweise/behebung.md#n125)

## Widerlegt

- **Vorschau der Stundenabrechnung ignoriert Stundensätze einzelner Einträge.** Vorschau und
  Abrechnung würden nur bei Einträgen mit eigenem Stundensatz auseinanderlaufen, die Anwendung setzt
  dieses Feld aber nirgends. Dass das Feld ungenutzt ist, steht unter [N125].

## Zu entscheiden

Diese Punkte brauchen vor der Behebung eine fachliche oder produktseitige Entscheidung. Fragen mit
Bezug zu Berufsrecht oder Steuerrecht beantwortet ein Berufsträger.

- [ ] [H1]: Welche Terminarten sieht der Mandant, und braucht es ein eigenes Feld „Hinweis an den
      Mandanten“ (auch für Notizen aus angenommenen Terminanfragen)?
      **Vorläufig umgesetzt:** Nur Termine, die weder „Intern“ noch „Privat“ sind; Notizfeld nie;
      kein neues Feld.
- [ ] [H2]: Wer darf nach begonnener Eingabe einen Ersatzlink ausstellen: nur die Kanzlei, oder der
      Arbeitgeber mit leerem bzw. verborgenem Datensatz?
      **Vorläufig umgesetzt:** Ab gespeicherten Angaben oder Anlagen nur noch die Kanzlei,
      zusätzlich Datenbankschutz und Audit.
- [ ] [M1]: Ob Mitarbeitende ohne Admin-Rolle das Widget gar nicht oder gefiltert sehen sollen.
      **Vorläufig umgesetzt:** Das Widget bleibt für alle und zeigt nur zugängliche Ereignisse.
- [ ] [M2]: Ob Dokumente vertraulicher Analysen in der allgemeinen Dokumentenliste des Mandanten
      erscheinen dürfen und was Zugewiesene vom Titel sehen.
      **Vorläufig umgesetzt:** Die allgemeine Dokumentenliste blendet die Dokumente aus, statt sie
      neutral zu benennen, weil auch Inhalt und Download geschützt sein müssen. Zwei Tests schrieben
      das alte Verhalten fest und wurden angepasst: timeline-vertraulich (echter Titel für
      Zugewiesene) und die Policyliste in document-title-search-candidates.
- [ ] [M4]: Dürfen Mandanten Kanzleipläne bei eingeschalteter Funktion ändern oder löschen? Die
      Anwenderdoku sagt nur, dass eine Mandantenplanung keine Kanzleiplanung überschreibt.
      **Vorläufig umgesetzt:** Kanzleipläne sind für Mandanten immer schreibgeschützt.
- [ ] [M8]: Fachlich festlegen, ob Rechercheaufträge und -ergebnisse geleert oder gelöscht werden;
      die Regel lässt die Vollständigkeit der Feldliste offen.
      **Vorläufig umgesetzt:** Felder leeren bzw. neutralisieren, Datensätze bleiben erhalten.
- [ ] [M10]: Ob bei nicht belegtem Aufgabetag ein Risikotermin ausgegeben werden darf; der Regeltext
      bindet ihn bisher an die ausdrückliche Grundlage „nur Bescheiddatum“.
      **Vorläufig umgesetzt:** Kein neuer Risikotermin, offener Eintrag ohne Fristdatum in
      Kontrollbuch und Tageserinnerung.
- [ ] [M12]: Ob nach dem Mandatsende noch Termine für Zeiträume vor dem Ende entstehen sollen und
      was mit bereits offenen Anforderungen geschieht.
      **Vorläufig umgesetzt:** Nach dem Mandatsende entstehen keine neuen Termine, Anforderungen und
      Erinnerungen. Bestehende Einträge werden nicht gelöscht. Eine vorgemerkte Mail wartet und geht
      nach einer Wiederaufnahme hinaus.
- [ ] [M13]: Soll die Klagefrist neben der Anzeige im Kontrollbuch auch eine Tageserinnerung
      erhalten? Das muss fachlich festgelegt und im Katalog dokumentiert werden.
      **Vorläufig umgesetzt:** Gleiche interne Tageserinnerung wie bei der Einspruchsfrist, im
      Katalog als ungeprüfter Entwurf, keine neue Rechtsaussage.
- [ ] [M17]: Soll ein Korrekturbeleg-Entwurf abbrechbar bleiben (dann zweiter Beleg je Original
      möglich) oder nur erneut versendet werden können?
      **Vorläufig umgesetzt:** Der Entwurf bleibt abbrechbar. Höchstens ein nicht abgebrochener
      Korrekturbeleg je Original.
- [ ] [M19]: Soll die Rechnungsadresse des Mandanten auch im Extern-Modus angeschrieben werden? Die
      Dokumentation nennt bisher nur Kontakte mit Opt-in.
      **Vorläufig umgesetzt:** Die Rechnungsadresse gilt auch im Extern-Modus. Ein Ereignis je
      Rechnung.
- [ ] [M22]: Sollen Rechnungsentwürfe (DRAFT) zum ausgewiesenen Umsatz zählen?
      **Vorläufig umgesetzt:** Entwürfe und abgebrochene Rechnungen zählen nicht.
- [ ] [M23]: Sollen Vorgänge beendeter Mandate in der Kanzlei lesbar bleiben oder aus der Liste
      verschwinden?
      **Vorläufig umgesetzt:** Vorgänge bleiben in der Liste, der Fachfehler steht als Hinweis
      daneben.
- [ ] [M25]: Teilperioden als Planbasis ausschließen oder linear auf zwölf Monate hochrechnen?
      **Vorläufig umgesetzt:** Nur volle Jahre, keine Hochrechnung. Abweichende Wirtschaftsjahre mit
      zwölf Monaten gelten als volles Jahr.
- [ ] [M26]: Soll der Mandant bei einem Storno per E-Mail benachrichtigt werden, und mit welchem
      Text?
      **Vorläufig umgesetzt:** Gleiche Benachrichtigung auf beiden Wegen mit eigenem neutralem Text.
- [ ] [M27]: Welche Kontaktbezüge (Lesestände, Uploadentwürfe, TCMS-Portalmeldungen) in die Auskunft
      gehören oder begründet ausgenommen werden.
      **Vorläufig umgesetzt:** Threads, Nachrichten, Anhangsmetadaten und client_interaction
      aufgenommen; Lesestände, Uploadentwürfe und TCMS-Portalmeldungen als begründete Ausnahme.
- [ ] [M32]: Soll der Statuswechsel auf EXPIRED bei beendeten Mandaten ohne Hinweise weiterlaufen?
      **Vorläufig umgesetzt:** Statuswechsel auf EXPIRED läuft weiter; Hinweise und Anforderungen
      entfallen bei beendeten und anonymisierten Mandaten.
- [ ] [M40]: Soll die Anforderung bei offenem Formular in Bearbeitung bleiben, oder soll das
      Formular auch bei RESPONDED beschreibbar sein?
      **Vorläufig umgesetzt:** Die Anforderung bleibt offen, solange das verknüpfte Formular nicht
      abgegeben ist. Ist das Formular mangels Modul nicht nutzbar, genügt die Nachricht (Prüffrage
      in REQ-LIFECYCLE-001).
- [ ] [M41]: Soll die Freigabe der Erklärung das PDF automatisch mitfreigeben, oder bleibt die
      Dokumentfreigabe ein eigener Schritt mit Hinweis im Formular?
      **Vorläufig umgesetzt:** Keine automatische Mitfreigabe, Link nur bei freigegebenem Dokument,
      Hinweis beim Freigeben.
- [ ] [M48]: Falls Workflow-Schritte bewusst ohne Mail bleiben sollen, muss das in Regel, Oberfläche
      und Anwenderdoku stehen.
      **Vorläufig umgesetzt:** Dieselbe Mail wie die normale Anforderung, in derselben Transaktion.
- [ ] [M50]: Dürfen E-Mail-, Anforderungs-, Formular- und n8n-Schritte ohne Ausführung als erledigt
      gelten, und wenn ja, mit welchem Nachweis?
      **Vorläufig umgesetzt:** Normales Erledigen wird serverseitig abgelehnt; zulässig ist „ohne
      Ausführung erledigen“ mit Begründung und Audit-Eintrag.
- [ ] [M55]: Gilt die Grenze von 200 Dokumenten für den Bestand oder nur für die ausgewählten
      Dokumente?
      **Vorläufig umgesetzt:** 200 gilt nur für die Auswahl, Bestand seitenweise.
- [ ] [M56]: Soll das Löschen verknüpfter Artikel blockiert werden oder die Verknüpfung automatisch
      entfallen? KNOWLEDGE-CONTEXT-001 sagt dazu nichts und muss ergänzt werden.
      **Vorläufig umgesetzt:** Bereinigung in der Action statt per Trigger. Der Löschknopf erscheint
      nur für ADMIN und PARTNER, wie die Action es verlangt. Neue Verknüpfungen verlangen die Module
      weiterhin.
- [ ] [M59]: Sollen die Begleittexte entfallen (E-Mail-Vorlagen als einzige Quelle) oder im Versand
      tatsächlich verwendet werden, und mit welchem Vorrang gegenüber der Vorlage des Rechnungstyps?
      **Vorläufig umgesetzt:** Die Felder entfallen. Einzige Quelle sind die E-Mail-Vorlagen.
- [ ] [M63]: Dürfen Fehler beim Verbindungsaufbau und bei der Namensauflösung als eindeutig nicht
      versendet gelten und automatisch wiederholt werden? TAX-DEADLINE-AUTOREQUEST-001 legt derzeit
      das Gegenteil fest.
      **Vorläufig umgesetzt:** Grenze: Nur wenn nachweislich keine Verbindung zustande kam, wird
      wiederholt; im Zweifel „unklar“. Zertifikatsablehnung gilt als Beweis der Nichtzustellung: Sie
      erfolgt, bevor Anmeldung und Nachricht gesendet sind.
- [ ] [M65]: Typ je Version speichern (alte Fassungen bleiben richtig benannt) oder nur den Typ des
      Dokuments fortschreiben beziehungsweise Typwechsel ablehnen?
      **Vorläufig umgesetzt:** document.mime_type bleibt der Typ der ersten Fassung. Kein Nachtrag
      bei Dokumenten mit nur einer Fassung, dort ist der Rückfall richtig.
- [ ] [M66]: Sollen ausgeblendete, aber aufbewahrungspflichtige Belege im Export fehlen oder
      gekennzeichnet enthalten sein?
      **Vorläufig umgesetzt:** Ohne Papierkorb, Manifest mit Anzahl und Titel.
- [ ] [M68]: Ob Entwürfe alle Mitarbeitenden, nur Verfasser oder auch Admins sehen.
      **Vorläufig umgesetzt:** Detailseite geprüft: keine Einschränkung auf die anlegende Person,
      also sehen alle Kanzleikonten mit aktivem Modul die Entwürfe.
- [ ] [M89]: Bestätigen, dass Stoppen (nur endedAt) ohne Mandantenzugriff erlaubt ist; ein
      bestehender Test verlangt bisher die Prüfung.
      **Vorläufig umgesetzt:** Eigener laufender Eintrag darf ohne Mandantenzugriff beendet werden
      (nur endedAt), Anzeige neutral.
- [ ] [M96]: Soll ein Test über die Test-URL bei Routen ohne Ping-Abonnement weiter als Prüfnachweis
      zählen oder als eigener Status erscheinen?
      **Vorläufig umgesetzt:** Ein Test über die Test-URL ändert den Prüfstatus der Produktionsroute
      nie.
- [ ] [M100]: Welche langsamste Upload-Geschwindigkeit soll unterstützt werden? Daraus folgt das
      Zeitlimit.
      **Vorläufig umgesetzt:** 300 s.
- [ ] [N3]: Sollen die Revisionen nach Fristablauf anonymisiert oder als bewusste Ausnahme
      dokumentiert werden?
      **Vorläufig umgesetzt:** Revisionen nach Fristablauf über eine eng begrenzte DB-Funktion
      anonymisieren.
- [ ] [N4]: Soll das Mandatsende offene Einladungen automatisch widerrufen, und darf die Kanzlei
      danach noch bewusst einladen?
      **Vorläufig umgesetzt:** Maßgeblich ist ein gesetztes Mandatsende. Eine Wiederaufnahme belebt
      widerrufene Einladungen nicht. allowActive ändert sich bei einer Freigabe nach dem Mandatsende
      nicht.
- [ ] [N7]: Ob Feiertage bei der Zählung abgezogen werden sollen; derzeit zählen sie als Werktage.
      **Vorläufig umgesetzt:** Feiertage zählen weiter als Werktage; nur der Umstellungsfehler ist
      behoben.
- [ ] [N14]: Soll nach einem Storno eine Neuausstellung aus derselben Kalkulation möglich sein
      (Kopie oder zweiter Export)?
      **Vorläufig umgesetzt:** Status am Link und „Als neue Kalkulation kopieren“.
- [ ] [N15]: Soll die Vorauswahl dem Jahr der Hochrechnung folgen statt dem neuesten finalen Plan?
      **Vorläufig umgesetzt:** Die Vorauswahl folgt dem Jahr der Hochrechnung.
- [ ] [N18]: Soll eine offene Kanzleianlage die Abgabe überhaupt aufhalten oder erst die
      Kanzleiprüfung?
      **Vorläufig umgesetzt:** Offene Kanzleianlagen halten nur den Abschluss der Kanzleiprüfung
      auf. Das Verwerfen kam hinzu, weil sonst ein nicht mehr auffindbarer Dateistand die Prüfung
      dauerhaft blockierte.
- [ ] [N21]: Ein Berufsträger muss klären, ob die PEP-Angabe einer Vertretung die Risikostufe
      beeinflusst.
      **Offen:** Umgesetzt ist nur ein Hinweis ohne Änderung der Risikostufe. Ob die PEP-Angabe
      einer Vertretung die Risikostufe beeinflusst, muss ein Berufsträger klären.
- [ ] [N22]: Gehören Audit-Einträge mit Akteur-IDs von Mitarbeitenden in das Auskunftspaket?
      **Vorläufig umgesetzt:** Audit-Einträge bleiben im Paket und werden in manualReviewRequired
      genannt; Konzept angeglichen.
- [ ] [N38]: Nachricht an den Mandanten einführen oder nur den Text anpassen?
      **Vorläufig umgesetzt:** Nur der Text: Das Ergebnis steht nach der Prüfung im Verlauf.
- [ ] [N52]: Müssen bei einer Höherstufung auch die älteren, bisher ungeschützten Fassungen
      gesichert werden?
      **Vorläufig umgesetzt:** Bei einer Höherstufung werden alle Versionen gesichert. Der Lock wird
      vor dem Commit verlängert; scheitert danach der Commit, bleibt die längere Sperre bestehen.
      Eine geschützte Altversion ohne Storage-Version führt zur Ablehnung.
- [ ] [N57]: Umgang mit Ergebnissen, die nach der Archivierung eingehen (offene Prüffrage der
      Regel).
      **Vorläufig umgesetzt:** Ergebnisse zu einer archivierten Subsumtion werden mit einem Hinweis
      abgelehnt. Einreichen darf, wer an der Markierung oder am Ticket zuständig ist oder
      Schreibrecht am Mandanten hat.
- [ ] [N59]: Wie ein anonymisierter Mandant in bestehenden Strukturversionen erscheinen soll; der
      Knotenname bleibt dort derzeit gespeichert, was die Regel als nicht zugesagte Löschung
      benennt.
      **Vorläufig umgesetzt:** Neutraler Knoten „Anonymisierter Mandant“.
- [ ] [N63]: Soll die eigene Farbe die Herkunftsfarbe übersteuern (Legende) oder die Auswahl
      entfallen?
      **Vorläufig umgesetzt:** Die eigene Farbe übersteuert die Herkunftsfarbe; „streitig“ geht
      beiden vor. Die Legende erklärt die Reihenfolge.
- [ ] [N65]: Gilt eine 5xx-Antwort auf einen Schreibzugriff als offener Ausgang (Regel) oder als
      „nicht erreichbar, erneut versuchen“ (Leitfaden und Test)?
      **Vorläufig umgesetzt:** 5xx auf einen Schreibzugriff ist ein offener Ausgang; Leitfaden und
      Test angeglichen.
- [ ] [N74]: Sollen die Kacheln Mandanten und Dokumente die Gesamtzahl der Kanzlei zeigen oder nur
      den für die Person sichtbaren Bestand?
      **Vorläufig umgesetzt:** Kacheln und Listen zeigen den für die Person sichtbaren Bestand.
- [ ] [N77]: Soll beim Ablehnen eine Begründung angeboten (optional oder Pflicht) oder das
      ungenutzte Vermerkfeld samt Anzeige entfernt werden?
      **Vorläufig umgesetzt:** Optionales Textfeld „Begründung“ beim Ablehnen.
- [ ] [N78]: Ob die Quote auf 90 Tage begrenzt oder die Beschriftung geändert wird und ob stornierte
      Anforderungen im Nenner zählen.
      **Vorläufig umgesetzt:** 90 Tage, abgebrochene zählen nicht im Nenner.
- [ ] [N84]: Sollen bei abgeschaltetem Modul Statuswechsel (OVERDUE, EXPIRED) und Hinweise
      weiterlaufen, nur die Statuswechsel oder nichts davon?
      **Vorläufig umgesetzt:** Bei abgeschaltetem Modul laufen die Statuswechsel weiter, Hinweise
      entfallen.
- [ ] [N88]: Laut ADR 0013 ist offen, ob der Test vor der Aktivierung wieder technisch erzwungen
      werden soll; bei Ja wäre der Code statt der Dokumentation zu ändern.
      **Vorläufig umgesetzt:** Nur Dokumentation geändert.
- [ ] [N90]: Soll der Marker auch gesetzt werden, wenn alle Feeds mit Fehler endeten?
      **Vorläufig umgesetzt:** Der Marker wird gesetzt, wenn mindestens ein Feed erfolgreich
      abgerufen wurde.
- [ ] [N91]: Sollen Mindestalter und Archivmodus im Betrieb einstellbar sein oder feste Werte
      bleiben?
      **Vorläufig umgesetzt:** Einstellbar. Grenzen: 1–3650 Tage, 1–50000 Einträge. HARD wird weiter
      mit Warnung wie SOFT behandelt.
- [ ] [N125]: Soll es individuelle Stundensätze je Zeiteintrag geben, oder entfällt die Zusage?
      **Vorläufig umgesetzt:** Die Zusage und die Anzeige entfallen. Die Spalte bleibt vorerst
      ungenutzt stehen, damit das vorige Release mit der neuen Datenbank weiterläuft; sie kann in
      einem späteren Release entfallen.

## CI und Betrieb

- [ ] **Image-Scan und Renovate laufen seit dem 20. Dezember nicht mehr.** Der Job
      „Produktionsimages und ClamAV-Engine“ (Läufe 1808 und 1810) und `renovate.yml` (Läufe 1809 und 1811)
      scheitern, weil dem neuen Runner (Version 13.3.0) `/var/run/docker.sock` fehlt. Die beiden
      älteren Runner hatten den Socket, Lauf 1807 vom 19. Dezember war damit grün. Ausstehend:
      Docker-Zugang des neuen Runners einrichten oder diese Jobs per Label an die älteren Runner
      binden, danach je ein grüner Lauf. Bis dahin werden neue Schwachstellen in den Images nicht
      gemeldet.
- [ ] **CI-Lauf 1806 auf `743580e6`:** alles grün außer „Unit Tests (ohne DB)“. Dort überschritt
      `quick-request-dialog.test.tsx` das Zeitlimit, 7764 Tests bestanden. Der Test ist als
      lastabhängig bekannt. Ausstehend: Wiederholungslauf.

## Übernommene offene Punkte

Der Stand vom 23. Dezember steht je Punkt dabei; alle Einzelpunkte früherer Berichte führt der
[Abgleich](2026-12-21-vollpruefung-nachweise/fruehere-berichte.md).

- [x] [Code-Sweep, nicht behoben](2026-12-01-codesweep.md#nicht-behoben): Hashvergleich bei
      erschöpftem Passwortkontingent, Einspruchserinnerung nach einem Ausfall und „Alle gelesen“ bei
      kanzleiweiten Eskalationen sind [behoben](2026-12-21-vollpruefung-nachweise/behebung.md).
- [ ] Maßgeblicher Ort beim Klagefristende: Entscheidung eines Berufsträgers
      (`TAX-DEADLINE-WORKDAY-001`).
- [x] [Code-Sweep, offene Folgen](2026-12-01-codesweep.md#offene-folgen-der-korrekturen): „Als
      bezahlt markieren“ bei Korrekturbelegen ist mit den Rechnungsbefunden entschieden und umgesetzt
      (`INV-STORNO-REFERENCE-001`).
- [ ] Prüfung des Altbestands: nur am produktiven Bestand möglich, Abfragen unter
      [Vor dem nächsten Release](#vor-dem-nächsten-release).
- [ ] [fibu-Befunde E3](2026-12-18-fibu-e3-befunde.md#offen): `staff/(protected)/loading.tsx`
      antwortet bei `notFound()` mit 200, E2E-Belegfluss, E2E für das Prüferkonto, Systemvorlage,
      fachliche Freigabe der geänderten Regeln.
- [x] [Abschluss der fibu-Anbindung](2026-12-17-fibu-abschluss.md), K-T13: `guard:tcms-contract` und
      `guard:fibu-contract` waren in einem Windows-Checkout wegen der Zeilenenden rot. Sie vergleichen
      jetzt den Inhalt, den Git führt.
- [ ] Übrige Punkte dort, unter anderem K-B02 und K-T07: gehören zur Prüfung des fibu-Moduls.
- [ ] [Name der Instanz](2026-12-18-instanzname-e21.md#checkliste-zweiter-pr): Entscheidung zwischen
      Branding-Name und `tenant.name`, E2E.
- [ ] [n8n 3.7.4](2026-12-18-n8n-3-7-4.md#offene-punkte): auf die stabile 3.7 wechseln, sobald es
      sie gibt; Bestand nur am Prüfstack belegt.
- [ ] [Wacklige CI-Tests](2026-12-19-wacklige-ci-tests.md#offen): feste Wartezeiten in
      `07-compliance.spec.ts`, feste Host-Ports bei überlappenden Läufen, `req.signal` im laufenden
      Server.
- [ ] [Fragen an die Berufsträger](2026-11-20-vollpruefung.md#fragen-an-die-zuständigen-berufsträger)
      vom 20. November.

## Ausgeführte Prüfungen

Windows, Node 24.15, pnpm 12.26.0, PostgreSQL 18 und Redis in eigenen Containern.

- [x] Installation mit `--frozen-lockfile`, Prisma-Client, alle Migrationen und Seed auf leerer
      Datenbank.
- [x] `pnpm typecheck` für alle 23 Pakete und die Skripte; `pnpm audit` ohne bekannte
      Schwachstellen.
- [x] Guards: paranoid-e2e (267 Tests in 40 Specs erkannt), taxone-vendor, demo-namen,
      Migrationsjournal, SQL-Quellen (670), RLS (158 Tabellen), Fremdschlüsselindizes (379),
      `fachkatalog:check` (95 Regeln), `docs:check`.
- [ ] Web-Unit-Tests in drei Teilen: 7764 bestanden, einer rot. `next-build-typecheck.test.ts`
      überschritt unter Last das Limit von 20 Sekunden. Ein Teil endete trotz bestandener Tests mit
      Fehlercode, weil `eingang-route.test.ts` eine unbehandelte Ablehnung „ReadableStream is
      already closed“ hinterließ. Vermutung: die ältere lokale Node-Version; nicht nachgewiesen.
- [x] Eigene Abgleiche: 11.158 Prisma-Felder gegen 160 Modelle (ein Treffer, [M69]; 463 dynamische
      Ausdrücke nicht auflösbar), 106 Zeilensperren gegen die UPDATE-Policies (ein Treffer, [H15]),
      Klone (38 Paare ab 90 Tokens) und ungenutzte Exporte (rund 150).
- [ ] **Nicht gelaufen:** vollständige DB-Suiten, `pnpm lint`, `pnpm test:ops`, Playwright,
      `pnpm fachkatalog:diff`, Produktionsbuilds. Für diesen Stand belegt sie nur der CI-Lauf 1806.

## Reichweite

Der Produktivcode umfasst rund 380.000 Zeilen und wurde nicht vollständig gelesen. Je Bereich steht
unter [Reichweite](2026-12-21-vollpruefung-nachweise/reichweite.md), was offen blieb. Die größten
Lücken:

- Keine Läufe gegen den echten Tax-CMS-Dienst, ein echtes n8n, einen echten Mailserver oder einen
  echten Reverse-Proxy.
- Kein echter Deploy-, Update- oder Rollback-Lauf mit Containern; die Betriebsskripte liefen mit
  Attrappen oder einzelnen Containern.
- Ladezeiten im Browser, Bundlegrößen, die meisten Portalseiten und Worker-Jobs wurden nicht
  gemessen.
- Erzeugte E-Rechnungen wurden nicht mit KoSIT oder veraPDF geprüft.
- Barrierefreiheit war kein eigener Prüfpunkt.
- Eine rechtliche Prüfung der Fachregeln fand nicht statt. Alle Regeln, die hier genannt sind,
  behalten ihren Prüfstatus im Fachkatalog.

## Vorgeschlagene Reihenfolge

1. Sofort: [H7] (betrifft jede Zusammenarbeit im Team), [H8], [H9] (Rücksicherung), [H3]
   (Netztrennung) und der Docker-Zugang des Runners.
2. Vertraulichkeit und Fristen: [H1], [H2], [H4], [H5], [H6].
3. Belege und Beträge: [H10], [H11], [H12], [M16].
4. Defekte Abläufe: [H13], [H14], [H15], [H16], [H17]; [M45] gehört in dieselbe Änderung wie [H14].
5. Danach die gemeinsamen Ursachen als Klassen statt Einzelfall für Einzelfall, dann die übrigen
   mittleren Punkte.

[H1]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h1
[H2]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h2
[H3]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h3
[H4]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h4
[H5]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h5
[H6]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h6
[H7]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h7
[H8]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h8
[H9]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h9
[H10]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h10
[H11]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h11
[H12]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h12
[H13]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h13
[H14]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h14
[H15]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h15
[H16]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h16
[H17]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#h17
[M1]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m1
[M2]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m2
[M4]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m4
[M8]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m8
[M9]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m9
[M10]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m10
[M12]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m12
[M13]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m13
[M14]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m14
[M16]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m16
[M17]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m17
[M19]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m19
[M22]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m22
[M23]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m23
[M25]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m25
[M26]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m26
[M27]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m27
[M28]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m28
[M29]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m29
[M30]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m30
[M32]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m32
[M33]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m33
[M34]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m34
[M37]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m37
[M38]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m38
[M40]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m40
[M41]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m41
[M43]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m43
[M44]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m44
[M45]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m45
[M46]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m46
[M48]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m48
[M50]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m50
[M55]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m55
[M56]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m56
[M59]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m59
[M60]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m60
[M63]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m63
[M65]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m65
[M66]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m66
[M68]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m68
[M69]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m69
[M74]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m74
[M77]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m77
[M78]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m78
[M79]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m79
[M80]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m80
[M84]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m84
[M85]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m85
[M87]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m87
[M88]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m88
[M89]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m89
[M96]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m96
[M97]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m97
[M100]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m100
[M101]: 2026-12-21-vollpruefung-nachweise/befunde-hoch-mittel.md#m101
[N3]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n3
[N4]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n4
[N7]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n7
[N11]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n11
[N14]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n14
[N15]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n15
[N18]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n18
[N21]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n21
[N22]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n22
[N38]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n38
[N46]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n46
[N50]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n50
[N52]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n52
[N57]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n57
[N58]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n58
[N59]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n59
[N63]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n63
[N65]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n65
[N74]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n74
[N77]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n77
[N78]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n78
[N84]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n84
[N85]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n85
[N88]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n88
[N90]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n90
[N91]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n91
[N97]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n97
[N125]: 2026-12-21-vollpruefung-nachweise/befunde-niedrig.md#n125
