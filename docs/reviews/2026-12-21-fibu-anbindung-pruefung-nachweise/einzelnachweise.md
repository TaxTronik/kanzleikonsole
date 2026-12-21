# Einzelnachweise zur Prüfung der fibu-Anbindung

## Abholung, Belege und Hintergrundläufe

### FP-A5-02

Abholung bleibt für die ganze Kanzlei stehen, sobald 50 Dateien inaktiver Mandanten offen sind.

- Fundstelle: `apps/worker/src/jobs/fibu-abholung.ts:568`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe apps/worker/src/\_\_pruefung_v5\_\_/abholung.konsole.test.ts: echter Abholjob der Konsole (holeTenantAb) gegen die echte Abholtabelle, Dateien aus echten Läufen der geplanten Schnellprüfung. Nachgebildet sind nur die Tabellen der Konsole und die Ablage. Ein inaktiver Mandant: bis Tag 50 wird die Datei des aktiven Mandanten täglich bestätigt, ab Tag 51 keine mehr (Tag 54: 54 inaktive und 4 aktive offen). Fünf inaktive: Stillstand ab Tag 11. Protokoll: scratchpad/v5/abholung.txt.
- Abweichung vom ersten Prüfer: Der Befund untertreibt: Shop oder Exporte sind nicht nötig, die tägliche Schnellprüfung allein füllt das Fenster. Wird der Mandant wieder zugelassen, löst sich der Stau. Bis dahin entstehen bis zu 50 Warnzeilen je Minute, aber keine Anzeige: Der Job meldet keinen Rückstand (gelesen).
- Verhältnis zu bekannten Punkten: K-09 (Abweisen einer Abholung) ist als erledigt geführt und deckt das Zurückstellen nicht ab.

### FP-A9-02

Fünfzig nicht erledigte Abholungen halten alle neueren Dateien der Kanzlei auf.

- Fundstelle: `apps/worker/src/jobs/fibu-abholung.ts:93`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe apps/worker/src/\_\_pruefung_v5\_\_/abholung.konsole.test.ts, siehe FP-A5-02. Sie belegt auch die Seite des Konsole-Jobs, die in FP-A9-02 nur gelesen war.
- Abweichung vom ersten Prüfer: Prüfmanifeste entstehen nicht nur nach dem Festschreiben, sondern jede Nacht je Mandant mit Buchhaltung. Ein Limit von 100 statt 50 verschiebt den Stillstand nur.
- Geführt unter FP-A5-02.

### FP-A7-16

Hinweise des Dienstes zu Kontoauszügen erreichen weder Mandantin noch Kanzlei.

- Fundstelle: `apps/worker/src/jobs/fibu-belege.ts:413`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): Gelesen: konsole apps/worker/src/jobs/fibu-belege.ts:413-427 und apps/web/src/server/fibu/taxone/eingang.ts:328. fibu speichert den Hinweis in fibu_document_version_meta.structured_data und in der Prüfkette; einen Endpunkt oder eine Konsole-Seite, die ihn ausgibt, habe ich per Suche nicht gefunden. Dass der Dienst solche Hinweise liefert, zeigen meine API-Proben (fremde IBAN, zu viele Buchungen).
- Abweichung vom ersten Prüfer: Der Hinweis geht nicht ganz verloren. Er steht in der fibu-Datenbank, ist aber für niemanden sichtbar.
- Verhältnis zu bekannten Punkten: Verwandt mit K-T08 (fehlender Zustand „angenommen, wird gelesen“ in der Upload-Antwort). Der verlorene Hinweis ist dort nicht genannt.

### FP-A9-10

Belege gehen nach etwa zwei Stunden fibu-Ausfall unbemerkt nicht in die Buchhaltung.

- Fundstelle: `packages/config/src/job-queues.ts:653`
- Nachweis (vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt): Gelesen: konsole packages/config/src/job-queues.ts, FIBU_BELEG_JOB_OPTIONS (8 Versuche, Abstände 1 bis 64 Minuten, zusammen 127 Minuten); apps/worker/src/jobs/fibu-belege.ts:469-477 (letzter Versuch: nur Protokoll); git grep nach fibu_angenommen_am und fibuAngenommenAm findet außer Schema, Trigger, Test und Doku nur fibu-abholung.ts und fibu-belege.ts. Nicht ausgeführt.
- Abweichung vom ersten Prüfer: Ganz unbemerkt ist es nicht: /staff/admin/jobs zeigt gescheiterte Jobs der Warteschlange fibu-belege als Zahl, solange sie aufbewahrt werden (7 Tage). Die Zahl nennt aber weder Mandant noch Beleg. Betroffen ist nur der taxone-Eingang; für FIBU_BELEG gibt es laut Regel noch keinen Aufrufer in der Web-App.
- Verhältnis zu bekannten Punkten: FIBU-NACHWEIS-001 führt es unter Bekannte Abweichungen: Bleibt eine Bindung nach dem letzten Versuch offen, ist das Dokument gesperrt, ohne dass fibu den Beleg kennt; die Klärung ist Handarbeit. Neu ist die Folge nach einem Restore.

### FP-A9-11

Stammdaten-Merker liegt nur im Prozessspeicher; nach einem fibu-Restore bleiben Änderungen unversandt.

- Fundstelle: `apps/worker/src/jobs/fibu-stammdaten-abgleichen.ts:24`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe apps/worker/src/\_\_pruefung_v5\_\_/laeufe.konsole.test.ts mit dem echten gleicheTenantAb der Konsole, fibu nachgebildet: Läufe 3 und 4 nach dem Restore gesendet=0, unveraendert=2, fibu führt weiter 'Muster A GmbH' und kennt Mandant B nicht. Nach Leeren des Merkers (Neustart) gesendet=2 und der Stand stimmt. Den Restore-Ablauf in scripts/ops/fibu.sh habe ich gelesen.
- Abweichung vom ersten Prüfer: Neben alten Namen fehlen auch neu angelegte Mandanten und das Kennzeichen 'anonymisiert'. Gemildert: Beim Einrichten einer Buchhaltung sendet die Web-App die Stammdaten selbst, und die Konsole prüft die Anonymisierung beim Bilden der Akteure zusätzlich (gelesen).
- Verhältnis zu bekannten Punkten: Der Kopf von fibu-stammdaten.ts beschreibt den Merker im Speicher, nicht aber die Folge nach einem Restore.

### FP-A9-12

Ein dauerhaft abgewiesenes Siegel hält die Zeitstempel aller späteren Siegel der Kanzlei auf.

- Fundstelle: `apps/worker/src/jobs/fibu-zeitstempel.ts:190`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt): Eigene Probe apps/worker/src/\_\_pruefung_v5\_\_/laeufe.konsole.test.ts mit dem echten stempleTenant der Konsole, Dienst und TSA nachgebildet: Bei vier Siegeln, das erste abgewiesen, melden vier Läufe je offen=4, gestempelt=0, fehler=1.
- Abweichung vom ersten Prüfer: 'Dauerhaft' ist übertrieben: Beim Uhrensprung löst sich die Sperre, sobald die Uhr die Versiegelungszeit erreicht. Eine Ursache, die genau ein Siegel für immer sperrt, habe ich im Code nicht gefunden; die anderen Ablehnungsgründe träfen alle Siegel. Der Rückstand steht unter /staff/admin/jobs.
- Verhältnis zu bekannten Punkten: docs/operations/fibu-betrieb.md, Abschnitt 10, beschreibt die Ablehnung und nennt eine falsch gehende Uhr als übliche Ursache.

### FP-G2-N01

Drei fibu-Jobs teilen einen Lease und starten im selben Moment: Stammdaten- und Zeitstempel-Läufe fallen im Normalbetrieb oft still aus.

- Fundstelle: `apps/worker/src/jobs/fibu-stammdaten.ts:249`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Nachstellung scratchpad/w2/lease/versuch.mjs mit echtem fibu-Dienst über HTTP samt Signaturprüfung, echtem Client, echten Job-Kernen der Konsole, echten BullMQ-Zeitplänen und echter Sperre in PostgreSQL. Mit den Abständen der Konsole lagen die drei Termine 3 und 4 ms auseinander, auch nach erneuter Registrierung. Läufe mit belegter Sperre bei einem Tenant und Takt 1 s/2 s: Stammdaten 11 von 22 und 12 von 19, Zeitstempel 13 von 22 und 9 von 19, Abholung 18 von 44 und 16 von 39, längste Folge 6 (Stammdaten). Bei Takt 3 s/6 s: 4 von 7, 5 von 7 und 5 von 14. Bei vier Tenants entfielen je Tenant gerechnet 17 von 44 Stammdaten- und 25 von 56 Zeitstempelläufen. Protokollzeilen: keine. Gegenprobe mit festem Versatz: Ausfälle nur während des ersten Abgleichs von 150 Mandanten (2,8 s), danach keine.
- Abweichung vom ersten Prüfer: Befund bestätigt, Schwere niedriger. Es entsteht nur Verzögerung: Einrichtung, Freischaltung und Rahmendaten senden die Stammdaten in der Web-App direkt vorher, neue Mandanten sind also nicht blockiert. „Niemand sieht das“ gilt nicht ganz, weil doctor Siegel ohne Zeitstempel nach 36 Stunden meldet. Grenzen der Probe: verkürzter Takt, Tabellen der Konsole in einem kleinen eigenen Schema nachgebildet, keine offenen Siegel; die genaue Quote im Betrieb ist nicht gemessen.

### FP-G2-N03

fibu-stammdaten läuft bei ausgefallenem Dienst alle Mandanten ab und rückt trotz Fehlern weiter.

- Fundstelle: `apps/worker/src/jobs/fibu-stammdaten.ts:269`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): Beide Funktionen und die vorhandene Probe g2/lease/ausfall2.mjs gelesen, nicht selbst ausgeführt.
- Verhältnis zu bekannten Punkten: verwandt mit FP-A9-11 (Merker nur im Prozessspeicher).

## Buchungswerkbank und Einstellungen

### FP-A9-04

Auswahl „keine Steuer“ im klassischen Modus bucht trotzdem die Steuer des alten Zwecks.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/posting-components.tsx:86`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Echte Komponente BookingEditor in jsdom (scratchpad/v7/ui/lauf.mjs, Protokoll ui.log): Auswahl „keine Steuer“, gesendet `{"accountCode":"4925","grossAmount":"119.00","purposeCode":"INTERNET_COSTS"}` im Modus CLASSIC. Probe a9/anbindung auf fibu_v7 mit diesem Body: Regel DE_INPUT_19, netto 100,00, Steuer 19,00.
- Abweichung vom ersten Prüfer: Nicht völlig still: Eine Hinweiszeile zeigt weiter „Steuer: Vorsteuer 19 %“, und fehlende Rechnungsangaben werden angemahnt. Wer stattdessen die Regel „Nicht steuerbar / ohne Automatik“ wählt, bucht richtig.

### FP-A9-05

Sondervorauszahlung ist für neue Mandanten nicht berechenbar, weil das Formular die Vorjahressumme nicht abfragt.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/settings-forms.tsx:130`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe packages/service/src/\_\_pruefung_v7\_\_/umsatzsteuerjahr.test.ts, Protokoll scratchpad/v7/ustjahr.log: Abbruch mit „Für 2025 fehlen Voranmeldungen (Monate 1 … 12) … die Vorjahressumme mit Begründung erfassen“; die Dezember-Voranmeldung lässt Kz 39 leer und weist darauf hin. Mit Vorjahressumme 11000,00 über den Vertrag entsteht Kz 38 = 1000. FIBU-USTVA-001 (Zeile 220 ff.) sieht die Erfassung am Umsatzsteuerjahr vor.
- Abweichung vom ersten Prüfer: Der Vorgang scheitert mit klarer Meldung, ein falscher Betrag entsteht nicht. Die Echtübermittlung über ELSTER ist ohnehin gesperrt.

### FP-A9-06

Formular „Umsatzsteuerjahr“ belegt vorhandene Einstellungen nicht vor und überschreibt sie mit „Nur Jahreserklärung“.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/settings-forms.tsx:165`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt): Eigene Probe packages/service/src/\_\_pruefung_v7\_\_/umsatzsteuerjahr.test.ts mit den Werten des Formulars: vorher MONTHLY mit Dauerfrist und 7 Fristen, nach dem Speichern ohne Änderung ANNUAL ohne Dauerfrist und 4 Fristen.
- Abweichung vom ersten Prüfer: Wer nur die Dauerfristverlängerung ankreuzt, überschreibt nichts: Der Dienst lehnt ab (DAUERFRIST_OHNE_VORANMELDUNG). Dafür geht beim Wählen von „Monatlich“ ein gespeichertes Häkchen still verloren (6 Fristen).

### FP-A9-13

Im Januar schlägt die Steuerseite den laufenden Januar statt des letzten abgelaufenen Zeitraums vor.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/vorgaben.ts:71`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Funktionen aus vorgaben.ts unverändert ausgeführt (scratchpad/v7/ui/vorgaben.mjs): am 05.01.2027 Jahr 2027 und Vorgabe VAT_ADVANCE:2027-01; am 05.02.2027 ebenfalls 2027-01, dann richtig.
- Abweichung vom ersten Prüfer: Kopfkommentar und Test (steuern-vorgaben.test.ts, „neues Jahr ohne abgelaufenen Zeitraum“) legen dieses Verhalten fest. Es widerspricht aber FIBU-USTVA-001 (Abschnitt „Stand Voranmeldung-Oberfläche“): vorgewählt ist der letzte am Berliner Kalendertag abgelaufene Zeitraum.

### FP-L1-N05

Ausgewählter Beleg geht still verloren, wenn vor „Buchung speichern“ nicht „Übernehmen“ gedrückt wird.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/document-picker.tsx:46`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigener Lauf mit echter Werkbank: scratchpad/p3/ui/maske.tsx, maske.log. Auswahl 'Rechnung.pdf', Formular für den Browser gültig, gesendet \[\]. Gegenprobe mit 'Übernehmen': gesendet die Beleg-ID.
- Verhältnis zu bekannten Punkten: Nicht enthalten.

### FP-L1-N06

Buchungsmaske verwirft ungespeicherte Eingaben ohne Rückfrage beim Wechsel der Transaktion und bei jeder neuen Stapelversion.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/workbench.tsx:200`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigener Lauf scratchpad/p3/ui/maske.log: zwei Komponenten, Konto und Beleg erfasst, nach Wechsel hin und zurück eine leere Komponente, kein Beleg, 0 Dialoge. Den Fall der neuen Stapelversion habe ich im Code nachgelesen; ausgeführt ist er in l1 (maske.log, Fall C).
- Verhältnis zu bekannten Punkten: Nicht enthalten.

### FP-G2-N04

Fehlermeldungen der fibu-Oberfläche nennen englische Vertragsfelder statt der Feldbeschriftung.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/use-fibu-action.ts:47`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): use-fibu-action.ts und zustand.ts Z. 250-345 gelesen. Die Suche nach felder in den Aktionen fand keine Verwendung; das Muster ist an den Treffern in zustand.ts geprüft. Oberfläche nicht gestartet.
- Abweichung vom ersten Prüfer: Bei genau einem Prüfcode nennt die Sammelmeldung bereits den vollständigen deutschen Text, der Feldname steht dann nur zusätzlich in Klammern.

### FP-V4-N02

Exportformular der Konsole kann keinen Export über alle Betriebe anfordern.

- Fundstelle: `apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/request-forms.tsx:221`
- Nachweis (vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt): Gelesen: request-forms.tsx Z. 191-292, das Schema der Anforderung im Vertrag und die Regel FIBU-EXPORT-GOBD-001. Die Regel nennt unter „Benötigte Angaben“ ausdrücklich „Betrieb und Zeitraum“. Die Oberfläche lief nicht.
- Abweichung vom ersten Prüfer: Die Beobachtung stimmt, die Einordnung als Fehler ist für den GoBD-Export fraglich: Die Regel sieht die Anforderung je Betrieb vor, der Dienst erlaubt mehr als die Regel. Das ist ein Konflikt zwischen Katalog und Dienst. Es fehlt eine Bequemlichkeit, keine Daten; mit einer Anforderung je Betrieb kommt die Kanzlei an alle Buchungen.

## Portalmasken (taxone-ui)

### FP-L1-N01

Neuschrift nach Storno: Eigener Preis brutto wird als netto übernommen, wenn die Kundenart inzwischen geändert ist.

- Fundstelle: `packages/taxone-ui/src/document-editor.tsx:429`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe mit echter Komponente und echtem Kern in jsdom, andere Fälle als l1: scratchpad/p3/ui/preis.tsx, preis.log. A) Entwurf ohne Storno, Firma zu Privat: Kern vorher net/brutto 11900, nach bloßem Speichern gross/brutto 10000. B) Freie Position, Privat zu Firma: 11900 wird 14161. C) 'Noch einmal so' mit eigenem Preis: 11900 wird 14161; Gegenprobe ohne eigenen Preis bleibt 10710. D) Derselbe Entwurf ohne Editor ausgestellt bleibt brutto 11900. Der Betrag hängt also davon ab, ob der Editor geöffnet wurde.
- Abweichung vom ersten Prüfer: Die Gegenrichtung, in l1 nur gelesen, ist jetzt ausgeführt. Betroffen sind auch einfache Entwürfe ohne Storno und Duplikate.
- Verhältnis zu bekannten Punkten: Nicht in titel.txt, nicht unter D-29 bis D-98 und den K-Punkten.

### FP-L1-N04

Verbindungsabbruch in den meisten Portalmasken führt auf die Fehlerseite und verwirft alle Eingaben.

- Fundstelle: `packages/taxone-ui/src/drive-view.tsx:285`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe mit anderen Masken als l1: scratchpad/p3/ui/abbruch.tsx, abbruch.log. Fahrt von Hand (trip-form): eingegeben Datum, 12 km, 'Beratung vor Ort', Fehlerseite, nach 'Erneut versuchen' nur noch das heutige Datum. Frage an die Kanzlei (questions-view): Text weg. Gegenprobe mit { ok: false }: Eingaben bleiben, Meldung sichtbar. Die Tagesfrage kam in meiner Probe nicht bis zum Absenden; sie und die übrigen genannten Masken sind nur gelesen (kein catch). Next-Code und next.config gelesen.
- Abweichung vom ersten Prüfer: Die Liste der Masken mit catch ist etwas länger: Auch das Hochladen in inbound-view und der Assistent fangen Fehler ab. Am Befund ändert das nichts.
- Verhältnis zu bekannten Punkten: Nicht enthalten.

### FP-L1-N07

Eingangsbeleg zeigt „Von taxone gelesen“ mit leeren Feldern; „Nur speichern“ löscht die gelesenen Werte.

- Fundstelle: `packages/taxone-ui/src/inbound-detail.tsx:151`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): Code gelesen: inbound-detail.tsx, eingang/\[id\]/page.tsx, server/fibu/aktion.ts:331, inbound-service.ts (applyReading füllt nur leere Felder, readOne entfernt awaitsReading). Die Probe l1/ui/eingang.tsx durchgesehen: Sie nutzt echte Komponente und echten Kern mit demselben key wie die Seite; ihr Protokoll passt zum Code. Selbst nicht erneut ausgeführt.
- Verhältnis zu bekannten Punkten: Nicht enthalten. Verwandt: FP-A6-07 (Beleg bleibt dauerhaft 'wird gelesen').

## Betrieb und Wiederherstellung

### FP-L1-N02

Nach gescheitertem pg_restore gilt die leere Datenbank als Erstinstallation: deploy startet leere Bücher, der Zeitplan sichert sie als Erfolg.

- Fundstelle: `scripts/ops/fibu.sh:2222`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Probe mit echter fibu.sh gegen echtes PostgreSQL 18 (nur Datenbank fibu_p3; pg_dump, pg_restore und DROP/CREATE liefen wirklich): scratchpad/p3/ops/restore-echt.sh, restore-echt.log. Ausgang 6 Buchungen; pg_restore endet mit 'could not read from input file'; danach fehlt fibu_journal_entry. Die Zeitplan-Sicherung lädt einen Dump von 831 Bytes statt rund 926 KB hoch und schreibt den Stempel. deploy meldet 'Erster fibu-Start erkannt; Backup vor der Migration entfaellt.' und startet die API mit 0 Buchungen. Der Rückweg mit dem Vorab-Dump gelang und stellte die 6 Buchungen wieder her. Ersetzt waren Containerstart, Upload und das Migrate-Image (dieselben migration.sql per psql). Dass doctor FIBU_SIEGEL OK zeigt, ist aus dem rc 0 und dem Code gelesen.
- Abweichung vom ersten Prüfer: Der bisherige Stand bleibt im Vorab-Dump erhalten, und docs/operations/fibu-betrieb.md Abschnitt 11 nennt diesen Rückweg. Es fehlt die Sperre, nicht der Rückweg.
- Verhältnis zu bekannten Punkten: In G2 nur als gelesener Nebenpunkt vermerkt; FP-G2-N02 betrifft die umgekehrte Lage (Datenbank vor dem Restore beschädigt). Keine Dublette.

### FP-G2-N02

`fibu restore` verweigert die Wiederherstellung, wenn die vorhandene Datenbank beschädigt ist oder fehlt.

- Fundstelle: `scripts/ops/fibu.sh:2210`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigene Nachstellung scratchpad/w2/restore/nachstellung.sh: cmd_fibu_restore gegen ein echtes PostgreSQL 18 im eigenen Container ohne Netz. Echt waren Vorsicherung, Rollen, Neuanlage und pg_restore; ersetzt waren .env, Compose, Migration, Siegelring und Neustarts. Gesund: Exit 0, 2000 Zeilen wieder da. Leere Datenbank: Exit 0. Eine beschädigte Seite in einer Tabelle: pg_dump „invalid page in block 5“, „Restore verweigert“, Exit 1. Datenbank fehlt: „database fibu does not exist“, „Restore verweigert“, Exit 1; der Healthcheck meldet dabei weiter Bereitschaft. CREATE DATABASE scheitert nach dem DROP (offene Sitzung auf template1): Exit 1, die Wiederholung nach behobener Ursache wird ebenfalls verweigert. Umweg geprüft: beschädigte Datenbank umbenennen, leere Datenbank fibu anlegen, Restore wiederholen: Exit 0.
- Abweichung vom ersten Prüfer: Neu gegenüber dem Befund: Der Restore kann den Zustand „Datenbank fehlt“ nachweislich selbst erzeugen. Entlastend: Die Wiederherstellung auf einem neuen Host oder nach gescheitertem pg_restore ist nicht betroffen, weil dort eine leere Datenbank besteht, und mit zwei SQL-Befehlen kommt man weiter. Daten gehen nicht verloren.

### FP-L1-N09

Abbruch während der Schlüsselanlage macht jedes weitere fibu-Setup unmöglich, bis von Hand aufgeräumt wird.

- Fundstelle: `scripts/ops/fibu.sh:1068`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt, nur teilweise bestätigt): Eigene Probe mit echter fibu.sh: scratchpad/p3/ops/schluessel.sh, schluessel.log. Abbruch rc=130, erneutes setup 'DIE FIBU_ACTOR_KEY_ID fehlt oder ist ungueltig.', dann cmd_fibu_disable, danach 'Ed25519-Akteursschluessel fuer fibu erzeugt'. Schlüsselerzeugung, Ablage und Neustart der Container waren ersetzt.
- Abweichung vom ersten Prüfer: 'Unmöglich, bis von Hand aufgeräumt wird' stimmt nicht: 'fibu disable' leert alle Zugangswerte, danach gelingt setup.
- Verhältnis zu bekannten Punkten: Nicht enthalten.

### FP-L1-N10

Lokale fibu-Dumps wachsen unbegrenzt, solange der Upload der Zeitplan-Sicherung scheitert.

- Fundstelle: `scripts/ops/fibu.sh:2112`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Eigener Lauf mit echten Dumps aus PostgreSQL 18: scratchpad/p3/ops/restore-echt.log, Schritt 7. Zwei Dumps vorhanden, KEEP=1, drei Läufe mit gescheitertem Upload: 5 Dumps. Nach dem nächsten gelungenen Lauf 5 entfernt, 1 übrig.
- Verhältnis zu bekannten Punkten: Nicht enthalten.

### FP-G2-N05

Betriebs- und Entwicklungsdokumentation widerspricht dem Code bei Abholung nach Restore und Systemakteur-Guard.

- Fundstelle: `docs/operations/fibu-betrieb.md:626`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): Gelesen: docs/operations/fibu-betrieb.md Z. 626-628 gegen fibu-abholung.ts Z. 539-546 (vorhandene documentReferenceId: nur bestätigen). docs/development/fibu-anbindung.md Z. 196-197 nennt tcms-systemakteur-guard.test.ts; für fibu gibt es apps/worker/src/\_\_tests\_\_/fibu-systemakteur-guard.test.ts.
- Abweichung vom ersten Prüfer: Die Aussage gilt für einen Restore von fibu allein. Wird die Konsole auf einen älteren Stand zurückgesetzt, fehlt dort auch die Bindung; diesen Fall habe ich nicht geprüft.
- Verhältnis zu bekannten Punkten: Nur der fehlende Test nach einem Restore ist bekannt (K-T11, fibu-abschluss.md:329); der Widerspruch der Dokumentation nicht.

## Client, Laufzeit und Redundanz

### FP-A5-06

Fünf Fehler eines Mandanten sperren fibu in der Web-App 30 Sekunden für alle Kanzleien.

- Fundstelle: `packages/fibu-client/src/client.ts:239`
- Nachweis (mit eigener Probe des Gegenprüfers wiederholt): Probe a5/breaker nachgefahren und eigene Probe apps/api/src/\_\_pruefung_v7\_\_/breaker.test.ts, Protokoll scratchpad/v7/breaker2.log: Mandantin der Kanzlei X speichert fünfmal einen Entwurf mit Leistungsdatum 0000-01-01 (je status=500 INTERN). Danach scheitert Kanzlei Y mit grund=BREAKER, die Zahl gesendeter Anfragen bleibt bei 11.
- Abweichung vom ersten Prüfer: Jede erfolgreiche Antwort dazwischen setzt den Zähler zurück (in der Probe nach vier Fehlern gemessen). Dass 5xx als Ausfall zählt, ist laut Kommentar an `istAusfall` Absicht. Die Sperre endet von selbst, lässt sich aber wiederholt auslösen.

### FP-A9-14

Prüferseiten und Buchungsübersicht lösen vermeidbare Dienstaufrufe aus.

- Fundstelle: `apps/web/src/server/fibu/seite.ts:236`
- Nachweis (vom Gegenprüfer am Code nachvollzogen): Gelesen: Konsole apps/web/src/server/fibu/seite.ts:236; fibu packages/service/src/prueferzugang/lesen.ts:147–186; buchungen/page.tsx:103 und 122 (Aufrufe nacheinander); server/fibu/taxone/eingang.ts:168 und 248 (Datei zweimal eingelesen). Keine Zeitmessung.
- Abweichung vom ersten Prüfer: Die Abfrage läuft dank React `cache` nur einmal je Anfrage und dient der Zugriffsprüfung. In der Buchungsübersicht entscheidet das erste Ergebnis, ob die Buchhaltung eingerichtet ist; gleichzeitiges Laden wäre trotzdem möglich.

### FP-A9-15

Ausgeschlossene Dokumentklassen und Stammdatenregeln stehen in Web und Worker doppelt.

- Fundstelle: `apps/worker/src/jobs/fibu-belege.ts:93`
- Nachweis (vom Gegenprüfer am Code nachvollzogen, nur teilweise bestätigt): Gelesen: Konsole sperre.ts:33 (Web), apps/worker/src/jobs/fibu-belege.ts:93 und der SQL-Trigger, alle drei mit gleichem Inhalt.
- Abweichung vom ersten Prüfer: Bei den Stammdaten ist der Befund weitgehend entkräftet: Die Regel zur Steuerregion hat bereits eine Quelle in @taxtronik/tax (`steuerregionDesMandanten`, `leseKanzleiRegion`); doppelt ist nur die gleichlautende Abfrage der Steuerverbindungen. Der Trigger lehnt ausgeschlossene Klassen beim Verknüpfen ohnehin ab.
