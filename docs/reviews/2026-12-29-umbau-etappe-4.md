# Umbau, Etappe 4 (29. und 30. Dezember 2026)

- Auftrag: Etappe 4 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 4.1 bis 4.5: Formularzustand und eine Form für Actions.
- Ausgangsstand: `e293d456`. Geprüfter Stand: `7d880eb97`, siehe [Prüfläufe](#prüfläufe); ältere Nachweise nennen ihren Stand.
- Regeln: ABSENCE-CALENDAR-001, ACCESS-CLIENT-MODE-001, ACCESS-INTERNAL-DOCUMENT-001, ACCESS-SEARCH-SCOPE-001, APPT-CLIENT-VISIBILITY-001, CLIENT-ASSISTANCE-001, CLIENT-OFFBOARDING-001, DOC-PORTAL-SHARING-001, DSGVO-CONSENT-SNAPSHOT-001, DSGVO-REQUEST-EVIDENCE-001, FIBU-AKTEUR-001, FIBU-DIENST-001, FIBU-ELSTER-USTVA-001, GWG-BENEFICIAL-OWNERS-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-REPRESENTATIVE-AUTHORITY-001, GWG-RISK-REVIEW-001, REMINDER-TICKET-001, RISK-ARCHIVE-SNAPSHOT-001, TAX-CONTROL-STATUS-001, TAX-DEADLINE-AUTOREQUEST-001, TCMS-AKTEUR-001, TCMS-NACHWEIS-001. In CLIENT-MANDATE-LIFECYCLE-001, GWG-RETENTION-DESTRUCTION-001, GWG-SCREENING-001 und GWG-SELF-ONBOARDING-001 änderten sich durch diese Etappe nur Dateipfade. WORKFLOW-LIFECYCLE-001 nennen nur zwei neue Tests, die Regel ist hier unverändert. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Prüfung durch KI. Eine fachliche Freigabe ist damit nicht verbunden.
- Commit-Kennungen: `32b33fb1` ist `main` vor dem Umbau, `e293d456` Etappe 1. Die übrigen Kennungen der Konsole bezeichnen Arbeitsstände von vor dem Zusammenfassen zu wenigen Commits und sind im Repository nicht zu finden. Der Endstand ist `7d880eb97`; sein Programm ist das von `e8a397f36`, danach änderten sich nur die Formatierung eines Tests, BusyBox in den Images von Web und Worker und Dokumentation. Wie die Stände zusammenhängen, steht am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Testzahlen in der Checkliste stammen aus Läufen am gemeinsamen Stand mit den parallel umgesetzten Etappen. Gegenproben, der Vergleich der 162 Aufrufe und die Proben der Gegenprüfung liefen an früheren Zwischenständen und sind am Endstand nicht wiederholt. Die Läufe am Endstand stehen unter [Prüfläufe](#prüfläufe).

## Ergebnis

Vier der fünf Schritte sind umgesetzt. Schritt 4.4 entfällt nach dem Kriterium des Plans; die Zählweise soll die Kanzlei [bestätigen](#entscheidungen-der-kanzlei). Die [Bedienprobe](2026-12-30-bedienproben-umbau.md) der neuen Hinweise in Chromium und Firefox fand einen Fehler bei „Zurück“. Er ist in allen Formularen mit der gemeinsamen Hülle behoben, ebenso die übrigen [Befunde der Nachprüfung](#nachtrag-vom-30-dezember-2026). **Offen bleiben ein Lauf in Forgejo und die Probe in Safari.**

| Schritt | Wirkung                                                                                                                                                                |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1     | Sieben Masken der GwG-Prüfung behandeln gleichzeitige Änderungen nach einer gemeinsamen Logik und nennen, was ersetzt wurde oder abweicht                              |
| 4.2     | Ein Test meldet Listen, die ohne Hinweis abschneiden. Er führte zu Korrekturen an Steuerterminen, Portal-Meldungen, Kalender-Abo, Suche und weiteren Listen            |
| 4.3     | 25 von 26 Actions für Wiedervorlagen, Abwesenheiten, Pendelordner und Telefonnotizen nutzen einen Baustein. Fehlt Mandantenbezug oder Protokoll, ist das ein Typfehler |
| 4.4     | Entfällt: Mehr als ein Viertel der Actions braucht Sonderoptionen                                                                                                      |
| 4.5     | Module unter `apps/web/src/server` dürfen nur noch in eine Richtung voneinander abhängen. Lint prüft das                                                               |

## Beim Ausrollen beachten

- Diese Etappe allein bringt keine Migration, keine neue Variable und keinen nötigen Handgriff. Rückweg: der vorherige Stand, Daten sind nicht anzupassen. Beim gemeinsamen Update gelten Reihenfolge und Rückweg aus [Etappe 3](2026-12-29-umbau-etappe-3.md#beim-ausrollen-beachten).
- Kalender-Abo, ELSTER-Protokoll, Prüferkonten und Kontakte im Tax-CMS haben keine Obergrenze mehr. Bei großen Beständen erscheint mehr als bisher.
- Einen Steuertermin, der wegen des Fehlers aus 4.2 zu Unrecht überfällig steht, korrigiert das Update nicht von selbst. Wer einen solchen Termin findet, kann ihn von Hand berichtigen: Nach dem Code genügt es, die damals umgestellte Angabe (Dauerfristverlängerung oder Beratung) beim Mandanten noch einmal um- und wieder zurückzustellen. Erprobt ist das nicht.
- Die Hinweise aus [Etappe 1](2026-12-28-umbau-etappe-1.md#beim-ausrollen-beachten) und [Etappe 2](2026-12-28-umbau-etappe-2.md#beim-ausrollen-beachten) gelten weiter.

## Checkliste

### 4.1 Formularzustand der GwG-Prüfung

Bisher regelte jede Maske selbst, was mit offenen Eingaben geschieht, wenn jemand anderes inzwischen gespeichert hat. Jetzt führt `record-draft.ts` für alle den gespeicherten Stand, die eigene Eingabe und den sichtbaren Konflikt. Welche Regel gilt, stand für jede Maske schon im Fachkatalog:

| Regel              | Masken                                | Verhalten bei fremder Änderung                                                                                           |
| ------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Gespeichertes gilt | Ausweis, Rechtsträger-Angaben, Rollen | Der neue Stand erscheint, ein Hinweis nennt die ersetzten Eingaben                                                       |
| Eingabe bleibt     | Allgemeine Angaben                    | Die Eingabe bleibt stehen, ein Hinweis nennt den abweichenden gespeicherten Wert                                         |
| Erst übernehmen    | Risikobewertung                       | Die Eingabe bleibt. Speichern ist gesperrt, bis „Gespeicherten Stand übernehmen“ gewählt ist                             |
| Erst abweisen      | Anteil                                | Die Eingabe bleibt, der fremde Anteil steht daneben. Der Server weist sie einmal ab, erst erneutes Speichern ersetzt ihn |

Haben andere die Berechtigung entfernt oder schon angelegt, gilt auch beim Anteil deren Stand, mit Hinweis auf die ersetzte Eingabe.

- [x] Umgestellt sind diese sechs Masken und die Entscheidung über die Prüfung. Die vier Formulare zum Anlegen (Ausweis, Person, Prüfzyklus, Einladung) haben keinen gespeicherten Stand, der veralten könnte, und bleiben unverändert. Nachweis: `record-draft.test.ts` 16 Tests, `decision-forms.test.tsx` 10, `ui-state.test.ts` 13.
- [x] **Zwei gleichzeitige Bearbeiter:** `zwei-bearbeiter-db.test.tsx` (17 Tests) öffnet die Seite für zwei Personen und speichert über die echten Actions mit der App-Rolle in PostgreSQL. Für fünf Masken gilt: Das zweite Speichern überschreibt das erste nicht. Eine Seite, die vor dem eigenen Speichern geladen wurde, zählt nicht mehr. Von zwei gleichzeitigen Aufrufen gewinnt genau einer. Dazu kommen je ein Test für doppelte Vertretungen und für eine Bestätigung zu einem veralteten Prüfstand. Rollen prüft `rollenbereich-db.test.tsx` (94).
- [x] Gegenproben, jeweils einzeln zurückgebaut: ohne die Zeitregel für alte Seitenstände 7 Tests rot, mit einer einzigen Regel für alle Masken 4, ohne die Bindung der Bestätigung an den Prüfstand 2, ohne den Versionsvergleich der Risikobewertung 2.
- [x] **Regressionstests der früheren Befunde** aus der [Vollprüfung vom 21. Dezember](2026-12-21-vollpruefung.md) erneut ausgeführt: alle 24 Testdateien des GwG-Ordners, 412 Tests ohne Fehler. Darunter M33 (Risikobewertung zeigt und speichert alte Antworten) mit `risk-assessment-form.test.tsx` 17, M79, M80 und N75 (Eingaben gehen nach einer Ablehnung verloren) mit `form-input-retention.test.tsx` 8 und `add-id-doc-form.test.tsx` 6.
- [x] Sichtbar geändert: Ein Seitenstand, der vor dem eigenen Speichern geladen wurde, verändert die Risikobewertung nicht mehr. Verfällt die Bestätigung, weil sich der Prüfstand geändert hat, sagt die Seite das. Ein schon eingetragener Ablehnungsgrund bleibt dabei stehen; das ist eine Annahme, siehe [Entscheidungen der Kanzlei](#entscheidungen-der-kanzlei).
- [x] **Bedienprobe im Browser,** am 30. Dezember in Chromium 159 und Firefox 159 ([Protokoll](2026-12-30-bedienproben-umbau.md)): Bearbeiten zwei Personen dieselbe Prüfung, bleibt in allen fünf Masken der erste Wert gespeichert und der Hinweis erscheint. Damit ist auch der Rest von M33 erledigt. Ein zweiter Durchgang bestätigte es.
- [x] **Fehler bei „Zurück“, älter als diese Etappe, behoben:** Chromium setzte alte Kreuze und Auswahlen in die neu geladene Seite. Ein altes „kein Registereintrag“ löschte so eine neue Registernummer, und die Bestätigung der Freigabe stand an einem geänderten Prüfstand. Ursache: Den Formularen fehlte `autoComplete="off"`. Nachweis: `33-zurueck.spec.ts`, `page-render.test.tsx` (unter `clients/[id]/gwg`); ohne Behebung rot. Weitere Formulare: [Nachtrag](#nachtrag-vom-30-dezember-2026).
- [ ] Safari ist nicht geprüft, ebenso die Rückkehr aus dem Seitenspeicher des Browsers.
- [x] Weniger Code ist es nicht geworden: Der GwG-Ordner ist ohne Tests um rund 150 Zeilen gewachsen. Gewonnen ist eine gemeinsame Stelle für die Regeln, nicht Umfang.

### 4.2 Guard für begrenzte Listen (W7)

- [x] `begrenzte-listen.test.ts` sucht im Code von `apps/web` nach begrenzten Abfragen, auch in SQL. Erlaubt ist eine Grenze, wenn dieselbe Funktion blättert, einen Eintrag mehr liest als gezeigt wird oder dasselbe Modell zählt. Sonst braucht sie einen Grund in `begrenzte-listen.ausnahmen.ts`. Dort stehen 21 Ausnahmen; eine neue und eine überflüssige machen den Test rot.
- [x] Gegenprobe: Mit den früheren Fassungen in neun Dateien wurden 12 Tests rot, und der Guard nannte sechs Stellen.

**Behoben, Ursache „Grenze ohne Hinweis“.** Die Liste endete bei einer festen Zahl, ohne es zu sagen:

- [x] **Steuertermine:** Ob eine Umstellung der Fristregel zurückgenommen werden kann, prüfte die Konsole nur an den letzten 50 Änderungen. Danach blieb ein Termin trotz Rücknahme überfällig. Regel: TAX-DEADLINE-AUTOREQUEST-001. Nachweis: `actions-db.test.ts`, „die Rücknahme gelingt auch nach vielen Änderungen dazwischen“.
- [x] **Portal-Meldungen im Tax-CMS:** Geladen wurden 20 Vorgänge und erst danach die abgelaufenen entfernt. Viele abgelaufene verdrängten so offene. Regel: TCMS-NACHWEIS-001. Nachweis: `meldevorgang-db.test.ts`, „zeigt jeden offenen Vorgang, auch hinter vielen abgelaufenen“.
- [x] **Globale Suche:** Sie zeigt weiter fünf Treffer je Art und sagt jetzt „Es gibt weitere Treffer. Bitte genauer suchen.“ Nachweis: `api/staff/search/__tests__/route.test.ts`, `global-search-a11y.test.tsx`.
- [x] **Dashboard und Mandantenakte:** „Mein Tag“, „Meine Workflows“ und die Workflows der Akte nennen weitere Einträge und verweisen auf die ganze Liste. „Meine Workflows“ zeigt 20 statt 15. Nachweis: `personal-widgets-umfang.test.tsx`, `workflows-cockpit-block.test.tsx`.
- [x] **Jahresabschluss und n8n-Einstellungen:** Beide sagen, wenn es ältere Prüfungsbestände oder weitere Events ohne Route gibt. Nachweis: `jahresabschluss-seite.test.tsx`, `n8n-form-render.test.tsx`.
- [ ] **Grenze entfernt, ohne eigenen Verhaltenstest:** Kalender-Abo (bisher 500 Termine und 500 Fristen), ELSTER-Protokoll (50), Prüferkonten (500), Kontakte im Tax-CMS (500, weitere erschienen als „ohne Portalzugang“), Berufsträger in den Kanzleidaten (5) und ungeklärte Anlagen (200). Gegen einen Rückfall schützt nur der Guard. Ausstehend: ein Test mit mehr Einträgen als die alte Grenze.
- [ ] Zehn Abfragen haben jetzt keine Obergrenze. Laufzeiten mit sehr großen Beständen sind nicht gemessen.
- [ ] Grenzen des Guards: Er sieht nicht, ob die Oberfläche die gelesene Zahl auch zeigt, und erkennt kein Kürzen nach dem Laden. Worker und Pakete sind nur durchgesehen. Die Gründe der Ausnahmen sind am Code gelesen, nur einige gegen die Oberfläche geprüft.
- [ ] Die Suche prüft höchstens 1.000 Kandidaten je Art, außer bei Wissensartikeln. Gesperrte Mandanten zählen seit Etappe 3 nicht mehr dazu. Auswertungen, Lohn- und Mandatsunterlagen ohne Berechtigung fallen erst danach heraus; sind es so viele, fehlen Treffer und Hinweis.
- [ ] Rest von W7: Die Bausteine `TableHead` und `EmptyState` nutzen bisher nur Prüferkonten und ELSTER-Protokoll. Die übrigen Tabellen, Bestätigungsknöpfe und Seitenrahmen sind nicht umgestellt.

### 4.3 Baustein für Aktionen auf einem Datensatz (W2, W4)

`datensatzAktion` und `neuanlageAktion` (`apps/web/src/server/actions/datensatz-aktion.ts`) führen die Schritte immer in derselben Reihenfolge aus: Rechte, Eingabe, Datensatz laden, Mandantenzugriff, Änderung mit Protokoll, danach Seiten neu laden. Vom Laden bis zum Protokoll läuft alles in einer Transaktion.

- [x] Umgestellt sind 25 von 26 Actions: 10 von 11 für Wiedervorlagen, 6 für Abwesenheiten, 3 für Pendelordner, 6 für Telefonnotizen. Die übrige stellt nur ein, wie Hinweise erscheinen, und hat keinen Datensatz. Geschrieben wird jetzt unter `src/server/`; die vier Action-Dateien schrumpfen von 1.492 auf 401 Codezeilen. Insgesamt ist der Code nicht kürzer geworden: Alle für 4.3 und 4.5 geänderten Quelldateien zusammen wuchsen um 63 Codezeilen.
- [x] **Mandantenbezug und Protokoll sind Pflicht.** Wer keinen Mandanten hat, muss `OHNE_MANDANT` angeben, und das ist nur mit Grund in `mandantenzugriff.ausnahmen.ts` erlaubt. Wer nichts protokolliert, nennt den Grund. Nachweis: `datensatz-aktion.test.ts` 7 Tests, darunter „Mandantenbezug und Protokoll fehlen nicht unbemerkt“ (von der Typprüfung ausgewertet), `mandantenzugriff-authz.test.ts` 9, `server-action-style.test.ts` 14.
- [x] Der Zugriffstest aus [2.2](2026-12-28-umbau-etappe-2.md#22-zugriffstest-je-action-t1) lag vor der Umstellung für alle vier Bereiche vor, wie im Plan verlangt. Interne Wiedervorlagen und Abwesenheiten kamen dafür hinzu, die übrigen Fälle gab es seit Etappe 2. Nachweis: `workflows-wiedervorlagen-db.test.ts` 20 Fälle, `kommunikation-telefonnotizen-db.test.ts` 7, `organisation-abwesenheiten-db.test.ts` 4, Pendelordner in `gwg-akte-db.test.ts`.
- [x] **Vergleich vorher und nachher:** 162 Aufrufe gegen PostgreSQL, nicht als Test eingecheckt. Änderungen in der Datenbank, Audit-Einträge und Wirkungen nach außen sind gleich, 82 Aufrufe in allem identisch. Die übrigen weichen gewollt ab: in Meldungen, in den neu geladenen Seiten und in Antwortfeldern, die die Oberfläche nicht las.
- [x] Sichtbar geändert: Eingabefehler erscheinen auf Deutsch statt als „Invalid UUID“ oder „Validierungsfehler.“. Das Dashboard lädt nach jeder Änderung an Wiedervorlagen und Telefonnotizen neu, die Wiedervorlagenliste nach jeder an Wiedervorlagen. Fehlt eine Notiz, heißt es einheitlich „Telefonnotiz nicht gefunden.“; zwei andere Meldungen sagen weiter „Telefonzettel“. Eine Notiz zu einem unbekannten Mandanten meldet „Kein Zugriff auf diesen Mandanten.“.
- [x] **Fehler am Feld** zeigen jetzt auch Urlaub, Abwesenheit, Pendelordner und Anlieferungen, mit Meldung am Feld und Verweis in der Zusammenfassung. Ein Ende vor dem Beginn steht am Enddatum, eine Bezeichnung nur aus Leerzeichen wird abgelehnt. Regeln: ABSENCE-CALENDAR-001, TAX-CONTROL-STATUS-001. Nachweis: `form-field-errors.test.tsx`, `calendar-date-input.test.ts`, `abwesenheiten-db.test.tsx`; mit dem alten Code 7 Tests rot.
- [x] Gegenproben: ohne die Zugriffsprüfung im Baustein 20 Tests rot, ohne die Modulprüfung 2. Sind Mandantenbezug oder Protokoll nur wahlfrei, scheitert die Typprüfung. Ein Datenbankzugriff in einer Action-Datei macht den Stiltest rot.
- [x] **Im vollen Lauf gefunden und behoben:** Zwei Ereignisse an n8n standen ohne sichtbares `await` am Aufruf. Der Baustein wartete sie trotzdem ab, im Betrieb fehlte nichts. Nachweis: `emit-callsite-tenant.test.ts`.
- [x] **Doppelklick, älter als diese Etappe, behoben:** Ein zweiter Aufruf von Telefonnotiz und Pendelordner, der Kenntnisnahme eines Dokuments und dem Beenden einer Abwesenheit schreibt nichts mehr, meldet aber Erfolg; Zeit und Person des ersten bleiben. Aus einer Notiz entsteht keine zweite Wiedervorlage mit gleicher Frist und Person. Ursache: Die Aktionen lasen den vorhandenen Stand nicht und sperrten nicht. Der Zweig „Nachfrage“ ist entfernt, keine Oberfläche rief ihn auf. Regeln: REMINDER-TICKET-001, ACCESS-INTERNAL-DOCUMENT-001. Nachweis: `doppelter-aufruf-db.test.ts`, davon 20 Fälle hierzu, am alten Stand 17 rot; im Browser mit Doppelklick und zwei Tabs nachgeprüft. Weitere Stellen: [Nachtrag](#nachtrag-vom-30-dezember-2026).
- [ ] Rest von W2 und W4: Außerhalb dieser vier Bereiche stehen Schreibzugriffe weiter in `app/`.

### 4.4 Ausrollen auf weitere Actions

- [x] Das Kriterium des Plans ist überschritten. Als Sonderoption zählt, was vor der Erprobung festgelegt war: ein wahlfreies Feld des Bausteins, eine eigene Datensatzart, eine zusätzliche Seite, eine Änderung ohne Protokoll oder eine Action außerhalb des Bausteins.

| Zählweise                                                |   Actions | Anteil |
| -------------------------------------------------------- | --------: | -----: |
| Wie vorab festgelegt                                     | 12 von 26 |   46 % |
| Nur wahlfreie Felder                                     |  8 von 26 |   31 % |
| Wie vorab festgelegt, ohne Nacharbeit nach dem Speichern |  7 von 26 |   27 % |

- [x] Die erste Auszählung kam auf 11, 7 und 6 Actions. Sie übersah, dass das erneute Aufsetzen einer Wiedervorlage deren Kennung über ein wahlfreies Feld zurückgibt; so ist es auch ohne die entfernte „Nachfrage“. Nach ihr hätte die letzte Zeile mit 23 % unter der Grenze gelegen. Die Tabelle zeigt die berichtigten Zahlen.
- [ ] Bestätigung der Zählweise: siehe [Entscheidungen der Kanzlei](#entscheidungen-der-kanzlei). Am ehesten eigneten sich die 15 Actions der Workflows am Mandanten; beim Lesen fanden sich dort drei Sonderfälle.

### 4.5 Modulgrenzen (W1)

- [x] `SERVER_SCHICHTEN` in `eslint.config.mjs` ordnet 67 Module in 14 Schichten. Die Regel `schichten/nur-abwaerts` meldet jeden Import in dieselbe oder eine höhere Schicht, auch von Typen und dynamische, sowie jedes Modul ohne Platz. Es gibt keine Ausnahmeliste und keine abgeschaltete Stelle. Tests sind ausgenommen. Nachweis: `server-schichten.test.ts` 7 Tests.
- [x] Dafür sind zwölf Importe umgedreht und einige Dateien verschoben, etwa die GwG-Dokumentenordner. Vorher hingen 26 Module im Kreis voneinander ab. Auf Ebene ganzer Ordner bleiben zwei Kreise mit 8 und 7 Modulen. Sie entstehen nur, weil 14 Teilbereiche eine eigene Schicht haben; nach der Tabelle gibt es keinen Kreis.
- [x] Beschrieben im [Entwicklungsverfahren](../development/entwicklungsverfahren.md), zusammen mit dem Baustein aus 4.3.
- [ ] Umwege über `lib/` oder `components/` sieht die Regel nicht. Heute gibt es vier, alle abwärts oder im eigenen Modul.
- [x] W1 ist damit als Schichtgrenze erledigt. Eigene Pakete für die Fachmodule sieht der Plan bewusst nicht vor.

## Prüfläufe

Lokal mit den Befehlen aus `ci.yml`, je Job in einem eigenen Docker-Daemon. **Alle 14 Jobs sind am Endstand `7d880eb97` grün,** jeder im ersten Anlauf. Für diesen Stand gilt die Tabelle, wo nichts anderes steht. Frühere Läufe stehen im [Bericht zu Etappe 6](2026-12-29-umbau-etappe-6.md#läufe-der-ci-jobs).

| Prüfung                                                                                                                 | Ergebnis                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Datenbanktests                                                                                                          | grün; 2.769 in `packages/db`, 2.717 Web, 421 Worker, 133 Evidence, 25 Mail |
| Unit-Tests                                                                                                              | grün; 11.716 Web (85 übersprungen), 783 Worker (18 übersprungen)           |
| Typprüfung, ESLint mit Schichtregel, Prettier, Guards, `docs:check`                                                     | grün                                                                       |
| `pnpm fachkatalog:check`, `:diff` gegen `e293d456` (aus dieser Etappe die Ausnahmen FK-EXC-20261228-008, -020 und -021) | grün                                                                       |
| Job `e2e-paranoid`, darunter Suche, GwG-Ausweise, fibu und Prüferkonten                                                 | grün; 339 von 339                                                          |
| Isolierte Browsertests (`ui-browser`)                                                                                   | grün; 156                                                                  |
| Job `db`                                                                                                                | grün                                                                       |
| Lauf in Forgejo                                                                                                         | steht aus, erst nach dem Push möglich                                      |

## Entscheidungen der Kanzlei

Diese Festlegungen hat die Umsetzung getroffen. Sie gelten jetzt und warten auf Bestätigung:

- [ ] **Ablehnungsgrund bei neuem Prüfstand.** Er bleibt stehen, nur die Bestätigung verfällt. Alternative: Beides wird geleert. Regel: GWG-RISK-REVIEW-001.
- [ ] **Telefonnotiz zu einem unbekannten Mandanten.** Die Meldung lautet wie bei einem gesperrten Mandanten „Kein Zugriff auf diesen Mandanten.“. Alternative: wieder „Mandant nicht gefunden.“; das verrät, ob es die Kennung gibt.
- [ ] **Gleichzeitiges Weiterleiten einer Telefonnotiz.** Leiten zwei Personen sie an verschiedene Empfänger weiter, gilt die spätere Weiterleitung, wie bei zwei Aufrufen nacheinander. Alternative: Die zweite Person bekommt einen Fehler. In `main` geschah das nur, wenn beide im selben Augenblick absendeten.
- [ ] **Rückschritt aus einem alten Tab.** Ein Klick auf einer veralteten Seite setzt einen Pendelordner von „Zurück“ auf „Beim Mandanten“ oder eine Anlieferung von „abgeholt“ auf „abholbereit“; die Zeit dieses Schritts wird ersetzt, das Protokoll hält beides fest. In `main` ebenso; eine aktuelle Seite bietet keinen Schritt zurück. Alternative: ablehnen, mit der Bitte, die Seite neu zu laden.
- [ ] **Ungespeicherte Eingaben nach „Zurück“ oder Neuladen.** In allen Formularen mit der gemeinsamen Hülle sind sie weg, auch beim Anlegen neuer Einträge, und der Browser schlägt keine früheren Eingaben mehr vor. Ausgenommen sind Anmeldung, Kennwörter und Codes. Alternative: nur an den gemeldeten Formularen; dann bleibt jedes vergessene ein möglicher Datenverlust.
- [ ] **Listen ohne Obergrenze.** Kalender-Abo, ELSTER-Protokoll, Prüferkonten, Kontakte, offene Portal-Meldungen und ungeklärte Anlagen im Tax-CMS sowie Berufsträger in den Kanzleidaten erscheinen vollständig. Alternative: blättern, wie in anderen Listen; beim Kalender-Abo ist nur eine Obergrenze möglich.
- [ ] **Globale Suche.** Es bleibt bei fünf Treffern je Art, jetzt mit Hinweis. Alternative: mehr Treffer oder eine eigene Ergebnisseite.
- [ ] **„Meine Workflows“ im Dashboard.** Es sind 20 Zeilen statt 15, wie bei „Mein Tag“. Alternative: zurück auf 15.
- [ ] **Kein weiteres Ausrollen des Bausteins (4.4).** Die übrigen Actions bleiben, wie sie sind. Alternative: die Workflows am Mandanten umstellen.

Schon bestätigt und hier unverändert: Vorleistungen bei gesperrten Mandanten nennen Mandant und Ansprechpartner ([Etappe 2](2026-12-28-umbau-etappe-2.md#entscheidungen-der-kanzlei)).

## Gegenprüfung

Ein unabhängiger Prüflauf hat alle umgestellten Masken und die 25 Actions mit dem alten Stand verglichen. Drei Befunde, alle in dieser Etappe entstanden und nie ausgeliefert. Behoben:

- [x] **Fremder Anteil überschrieben (mittel).** Wies der Server die Rollenwahl ab, galt das auch als Abweisung des Anteils. Das nächste Speichern setzte dann 40 statt der inzwischen eingetragenen 75 Prozent. Ursache: Der Rollenbereich unterschied nicht, welcher Teil abgewiesen war. Regel: GWG-BENEFICIAL-OWNERS-001. Nachweis: `rollenbereich-db.test.tsx`, „überschreibt einen fremden Anteil auch nach abgewiesener Rollenwahl nicht“, ohne die Behebung rot.
- [x] **Hinweis auf einen ersetzten Anteil verschwand ungelesen (mittel).** Schon das nächste Laden der Seite entfernte ihn. Jetzt bleibt er, bis ihn jemand schließt oder im selben Bereich speichert. Nachweis: „nennt einen ersetzten Anteil, bis der Hinweis geschlossen ist“, ohne die Behebung rot.
- [x] **Schichtregel ließ sich umgehen (niedrig).** Dynamische Importe mit zusammengesetztem Ziel oder Umweg im Pfad fielen nicht auf. Einen Verstoß gab es nicht. Nachweis: `server-schichten.test.ts`, „meldet auch umgeleitete Pfade und verlangt bei dynamischen Importen ein festes Ziel“.
- [ ] Die Importregel für das Portal nutzt dieselbe Funktion, hat für diese Fälle aber keinen eigenen Test.
- [x] Grenzwerte der neuen Hinweise an PostgreSQL geprüft, mit zusätzlichen vertraulichen Mandanten: Suche nach Mandanten und Wissensartikeln mit 5 und 6 Treffern, Workflows der Akte mit 6 und 7, Dashboard mit 20 und 21. Der Hinweis erscheint nur, wenn es einen Eintrag mehr gibt; ausgeblendete Mandanten zählen nicht mit.

## Nachtrag vom 30. Dezember 2026

Zwei unabhängige Nachprüfungen bestätigten die Behebungen zu Feldern, Doppelklick und „Zurück“ in der GwG-Prüfung. Sie fanden dieselben Ursachen an weiteren Stellen. Bis auf den Hinweistext bestanden sie laut Codevergleich schon in `main`. Alle sind behoben und im Stand `5ec1b295f` enthalten.

**„Zurück“ in Chromium.** Ursache: Jedes Formular musste `autoComplete="off"` selbst setzen. Jetzt setzt es die gemeinsame Formularhülle (`components/action-form.tsx`) für alle Formulare, die sie verwenden; sieben Formulare des Tax-CMS und die Kontrollaufgabe im Portal nutzten sie bisher nur halb.

- [x] **Mittel: DSGVO-Antrag.** Ein alter Antwortweg überschrieb den neueren, und der Prüfhaken stand an einem neuen Paket, das niemand geprüft hatte. Regel: DSGVO-REQUEST-EVIDENCE-001.
- [x] **Mittel: Eigen- und Bewirtungsbelege im Mandanten-Assistenten,** in Kanzlei und Portal. Ein alter Entwurf überschrieb die neuere Fassung, und die Prüfbestätigung einer Fassung stand an einer späteren. Regel: CLIENT-ASSISTANCE-001.
- [x] Niedrig: Einwilligungen zeigten ein anderes Kreuz als gespeichert. Regel: DSGVO-CONSENT-SNAPSHOT-001.
- [x] Nachweis zu diesen drei: `33-zurueck.spec.ts` gegen zwei Produktionsbuilds, ohne die Behebung in Chromium 6 von 9 Fällen rot, mit ihr alle 9 grün, in Firefox beide Male; `action-form.test.tsx`, ohne die Zeile in der Hülle 6 Unit-Tests rot. Der Job `e2e-paranoid` lief damit an `dd21a157e` grün (330 bestanden), nicht am zusammengeführten Stand.
- [ ] Niedrig: Länder, Kenntnisnahme und Kontrollaufgabe im Tax-CMS nutzen dieselbe Hülle, sind aber nicht im Browser geprüft.
- [ ] Eingaben ohne die Hülle, etwa die Vorlagen-Editoren der Verwaltung und die Zuweisung im Posteingang, können in Chromium noch eine alte Auswahl zeigen. Nicht einzeln geprüft.

**Zweiter Aufruf und veralteter Stand.** Ursache: Die Aktionen verglichen den vorhandenen Stand nicht und lasen ohne Sperre.

- [x] **Mittel: Freigabe eines Dokuments.** Wer schon freigegebene Dokumente noch einmal freigab, ersetzte Zeit und Person und erzeugte einen weiteren Eintrag. Niedrig: dasselbe bei einer Steuererklärung. Jetzt meldet der zweite Aufruf Erfolg und schreibt nichts. Regel: DOC-PORTAL-SHARING-001.
- [x] Niedrig: Urlaub ablehnen oder zurückziehen, während jemand genehmigt, meldete Erfolg, obwohl der Antrag genehmigt blieb. Jetzt erhält die zweite Person bei einer Ablehnung „Der Urlaubsantrag ist nicht mehr offen.“; ein Zurückziehen gilt. Regel: ABSENCE-CALENDAR-001.
- [x] Nachweis zu beiden: `doppelter-aufruf-db.test.ts`, jetzt 39 Fälle gegen PostgreSQL. Mit den alten Aktionen 16 rot, nur ohne die neuen Sperren 5. Freigaben und Urlaub auch im Browser geprüft. Datenbanktests am Stand `5ec1b295f` grün.
- [ ] Früher überschriebene Angaben bleiben, wie sie sind. Die einzelnen Freigaben stehen im Prüfprotokoll; eine Korrektur wäre eine Datenmigration.
- [ ] Niedrig, nach Codelage: Gibt die Kanzlei eine Ausgabe des Belegassistenten frei, bleibt die Person am Dokument leer und steht nur im Protokoll. Nicht nachgestellt, nicht geändert.

**Texte**

- [x] Niedrig: Ein Hinweistext nannte noch „Nachfassen“, das es nicht mehr gibt. Berichtigt (`b20a5f6d2`), im Browser gelesen.
- [x] Niedrig: Die Verwaltung nennt zur Prüfung der Audit-Kette jetzt `./taxtronik werkzeug verify-chain` statt des pnpm-Befehls (`dd21a157e`).

Die [Schlussprüfung](2026-12-29-umbau-etappe-6.md#schlussprüfung) nannte drei weitere niedrige Punkte. Alle drei sind behoben und im Stand `23e17691b` enthalten. Die Seite zur Vertretung sagt jetzt, dass nur offene Anforderungen bei zugänglichen Mandanten zählen (`abwesenheiten-db.test.tsx`).

## Wartbarkeit in Zahlen

Der ganze Umbau, nicht nur diese Etappe. Gezählt am Stand `38bb2c935` gegen `main`, alle Zeilen, wo nicht anders genannt. Der Anwendungscode ist besser gegliedert, aber kaum kleiner. Gewachsen sind Datenbankschicht, Tests und Betrieb. Am Endstand neu gezählt sind nur zwei Werte: Migrationen samt Rücknahme 25.549 Zeilen mehr als in `main`, jetzt in 477 Dateien, und Betriebs-CLI 10.919 Codezeilen.

| Was                                                        | `main`                | Umbau                 |
| ---------------------------------------------------------- | --------------------- | --------------------- |
| **Einfacher**                                              |                       |                       |
| Größter Kreis zwischen Modulen im Server des Webs          | 23 Module             | 8 Module              |
| Module dort, die sich gegenseitig brauchen (Paare)         | 13                    | 9                     |
| Doppelte Codestellen (Paare / Zeilen)                      | 28 / 1.386            | 25 / 883              |
| ESLint-Komplexität (Einträge / Summe)                      | 41 / 1.153            | 39 / 1.109            |
| Dienst-Client für fibu und Tax-CMS, Codezeilen             | 4.147                 | 3.079                 |
| **Gleich**                                                 |                       |                       |
| Zeilen `app/staff`                                         | 145.549               | 144.562               |
| Zeilen im Server des Webs                                  | 87.971 in 539 Dateien | 87.919 in 591 Dateien |
| Direkte Paketabhängigkeiten (Produktion / mit Entwicklung) | 55 / 88               | 55 / 88               |
| Funktionen über 150 Zeilen                                 | 240                   | 239                   |
| **Größer**                                                 |                       |                       |
| Migrationen samt Rücknahme                                 | 44.469 in 354 Dateien | 70.029 in 476 Dateien |
| Tests                                                      | 421.442               | 476.747               |
| Worker                                                     | 21.218                | 23.315                |
| Eigene Pakete                                              | 46.862 in 24 Paketen  | 52.497 in 25 Paketen  |
| Betriebs-CLI, Codezeilen                                   | 10.633                | 10.840                |
| Dienste in `docker-compose.app.yml`                        | 8                     | 10                    |
| Dateien über 800 Zeilen                                    | 44                    | 45                    |
| Doku                                                       | 108.856               | 118.103               |

Zugriffsregeln stehen jetzt an mehreren Stellen: in den Policies, im Rechtemodell der Anwendung und in den Prüfwerkzeugen. Eine neue Tabelle mit Mandant braucht Einträge in vier Listen; fehlt einer, melden es Tests, bei der vierten ist das nur gelesen. Kleinere Punkte stehen unter [Bekannt und nicht behoben](2026-12-29-umbau-etappe-6.md#bekannt-und-nicht-behoben).

## Übernommene offene Punkte

- [x] W1 aus den [Befunden](2026-12-27-strukturpruefung-nachweise/befunde.md): erledigt mit [4.5](#45-modulgrenzen-w1).
- [ ] W2, W4 und W7: nur in den hier genannten Bereichen erledigt. Der Rest steht bei [4.2](#42-guard-für-begrenzte-listen-w7) und [4.3](#43-baustein-für-aktionen-auf-einem-datensatz-w2-w4).
- [ ] W5 gehört zu Etappe 6. W6 betrifft die übernommene Oberfläche von taxone und lässt sich hier nicht ändern.
- [ ] Alle offenen Punkte aus [Etappe 1](2026-12-28-umbau-etappe-1.md#übernommene-offene-punkte) und [Etappe 2](2026-12-28-umbau-etappe-2.md#übernommene-offene-punkte), soweit hier nicht abgehakt, darunter der Lauf in Forgejo und die Bedienprobe der Tax-CMS-Anzeigen.
- [ ] Fachliche Freigabe: Alle Regeln sind ungeprüft.
