# Befunde Niedrig

Einzelnachweise zur [Vollprüfung vom 21. Dezember 2026](../2026-12-21-vollpruefung.md), Stand
`743580e6`. Die Texte stammen aus der Gegenprüfung. Zeilennummern gelten für diesen Stand.

## Niedrig

### N1

**Doppelprüfung bei der Mandantenanlage nennt den Namen vertraulicher Mandanten.**

Sicherheit. Nachgestellt.

Wer Mandanten anlegen darf, erfährt über die Doppelwarnung der Schnellanlage den Namen eines
vertraulichen Mandanten, sobald die eingegebene Rechnungs-E-Mail übereinstimmt. Die Suche läuft über
die ganze Kanzlei, die Meldung nennt den Treffer ohne Zugriffsprüfung.

**Nachweis.**

EMPLOYEE mit CLIENT_CREATE, ohne Zugriff auf den vertraulichen Mandanten, Anlage unter anderem Namen
mit dessen Rechnungs-E-Mail: „{ok:false, Möglicher Doppel-Mandant („Geheime Probe GmbH"). Bitte
prüfen ...}“. Regeltext ACCESS-CLIENT-MODE-001 enthält keine Ausnahme für die Doppelprüfung; an
vergleichbarer Stelle (Rechnungsauswahl) verlangt er, das Vorhandensein vertraulicher Mandate nicht
zu behaupten. Randfall: Einzelrecht nötig, E-Mail muss bekannt sein.

**Behebung.** Weiter kanzleiweit suchen, den Namen aber nur bei Mandantenzugriff nennen und sonst
neutral warnen; Test mit vertraulichem Treffer.

**Stellen.**
[new/actions.ts:130](<../../../apps/web/src/app/staff/(protected)/clients/new/actions.ts>) ·
[new/actions.ts:115](<../../../apps/web/src/app/staff/(protected)/clients/new/actions.ts>) ·
[ACCESS-CLIENT-MODE-001](../../fachkatalog/regeln/mandat-und-zugriff/access-client-mode-001-zugriffsmodus.md)

### N2

**Gespeichertes SMTP-Passwort geht beim Anbieterwechsel an den neuen Server.**

Sicherheit. Nachgestellt.

Wechselt ein Administrator den SMTP-Anbieter, etwa per Schnellwahl, und lässt „Passwort beibehalten“
an, meldet sich TaxTronik mit dem alten Passwort beim neuen Server an, beim Test wie nach dem
Speichern. Ein Vergleich von Host und Benutzer mit der gespeicherten Konfiguration fehlt; beim
n8n-Schlüssel ist genau das gesperrt.

**Nachweis.**

Gespeichert für smtp.alt.example, dann sendTestMailAction mit host smtp.neu.example, user „anderer“
und keepPassword=on: Übergabe an den Versand {host:„smtp.neu.example“, user:„anderer“,
password:„gb-Klartext-77“}. saveSmtpAction mit neuem Host und keepPassword übernimmt das alte
Passwort ebenfalls. applyPreset (smtp-form.tsx:52) ändert nur Host, Port und secure. Für den
n8n-Schlüssel gibt es die Sperre storedApiKeyLeavesInstance (validation.ts:132). Nur ADMIN/PARTNER,
die das Ziel selbst wählen.

**Behebung.** Bei geändertem Host oder Benutzer keepPassword in Test und Speichern mit
Klartextmeldung ablehnen, die Schnellwahl „beibehalten“ ausschalten lassen und beides in einem
Action-Test festhalten.

**Stellen.**
[mail-actions.ts:154](<../../../apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts>) ·
[mail-actions.ts:85](<../../../apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts>) ·
[smtp-form.tsx:52](<../../../apps/web/src/app/staff/(protected)/admin/settings/smtp-form.tsx>)

### N3

**Anonymisierung lässt eingereichte Formularantworten in form_submission_revision im Klartext.**

Sicherheit. Nachgestellt.

Bei der Mandanten-Anonymisierung bleiben Formularantworten im Klartext erhalten, wenn die Kanzlei
das Formular zuvor zur Korrektur zurückgegeben hat. Die dabei angelegte unveränderliche Kopie wird
nicht behandelt und im Löschkonzept nicht genannt. Wegen der Aufbewahrungsfristen wirkt sich das
frühestens ab 2037 aus.

**Nachweis.**

anonymizeClientSideTablesInTx direkt aufgerufen (nicht über die Bestätigungsaktion):
form_submission.answers = {„anonymized“:true}, form_submission_revision.answers unverändert im
Klartext. Update und Delete als App-Rolle: 42501 permission denied. Das DSGVO-Konzept 4.3 nennt die
Revisionen nicht. Herabgestuft, weil die Tabelle erst seit Ende August 2026 existiert und die
Anonymisierung frühestens zehn Jahre nach dem Jahr des Mandatsendes greift; betroffen wäre sie
praktisch ab 2037.

**Behebung.** Eine eng begrenzte DB-Ausnahme zum Anonymisieren der Revisionen nach Fristablauf
schaffen, das Konzept ergänzen und den Fall mit vorhandener Revision testen.

**Zu entscheiden.** Sollen die Revisionen nach Fristablauf anonymisiert oder als bewusste Ausnahme
dokumentiert werden?

**Stellen.**
[anonymize-client-data.ts:130](../../../apps/web/src/server/dsgvo/anonymize-client-data.ts) ·
[year-end-return.ts:111](../../../apps/web/src/server/workflows/year-end-return.ts) ·
[dsgvo-konzept.md:321](../../../docs/compliance/dsgvo-konzept.md) ·
[DSGVO-MANDATE-ANONYMIZATION-001](../../fachkatalog/regeln/datenschutz/dsgvo-mandate-anonymization-001-mandatsende.md)

### N4

**Offene GwG-Einladung bleibt nach dem Mandatsende nutzbar.**

Sicherheit. Nachgestellt.

Eine offene GwG-Einladung bleibt nach dem Mandatsende bis zum Ablauf nutzbar und zeigt weiter die
Mandantendaten; auch neue Einladungen lassen sich ausstellen. Das Beenden des Mandats widerruft
offene Einladungen nicht, und die Einladungspfade prüfen es nicht. Portalsitzungen und Kalender-Abos
sind dagegen gesperrt.

**Nachweis.**

Einladung ausgestellt und das Mandat über setMandateEndAction beendet: Die Einladung bleibt PENDING,
loadInviteByRawToken liefert ok:true samt Mandantenstammdaten und setzt sie auf STARTED; eine neue
Einladung lässt sich ebenfalls ausstellen. Das Absenden nach Mandatsende habe ich nicht ausgeführt,
claimCurrentGwgInviteSubmitTx prüft das Mandatsende laut Code nicht. Herabgestuft, weil der Link nur
bis zu 14 Tage gilt und beim eingeladenen Empfänger liegt, der die Daten seines eigenen Mandats
sieht. Die Lebenszyklusregel nennt die fehlende zentrale Sperre als bekannte Grenze.

**Behebung.** Offene Einladungen beim Mandatsende über cancelOpenGwgInvitesTx widerrufen, beim
Laden, Absenden und Ausstellen ein laufendes Mandat verlangen und beides testen.

**Zu entscheiden.** Soll das Mandatsende offene Einladungen automatisch widerrufen, und darf die
Kanzlei danach noch bewusst einladen?

**Stellen.**
[invite-lifecycle.ts:13](../../../apps/web/src/server/gwg-onboarding/invite-lifecycle.ts) ·
[gwg-onboarding/service.ts:318](../../../apps/web/src/server/gwg-onboarding/service.ts) ·
[invite-binding.ts:24](../../../apps/web/src/server/gwg-onboarding/invite-binding.ts) ·
[edit/actions.ts:361](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[offboarding.ts:304](../../../apps/web/src/server/mandate-expansion/offboarding.ts) ·
[GWG-SELF-ONBOARDING-001](../../fachkatalog/regeln/gwg/gwg-self-onboarding-001-einreichung.md) ·
[CLIENT-MANDATE-LIFECYCLE-001](../../fachkatalog/regeln/mandat-und-zugriff/client-mandate-lifecycle-001-mandatsende.md)

### N5

**Antwort per eingehender Mail umgeht die Kontaktbindung persönlicher Anfragen.**

Sicherheit. Nachgestellt.

Beantwortet ein anderer Kontakt desselben Mandanten eine persönliche Rückmeldungsanfrage per
eingehender Mail, gilt sie als beantwortet, und der eingeladene Kontakt kann nicht mehr antworten.
Der Mailweg übernimmt die Kontaktprüfung des Portals nicht und löst auch das Ereignis
request.responded nicht aus.

**Nachweis.**

Eigener DB-Lauf mit aktivem Modul inboundMail und Feedback-Einladung an Kontakt A:
handleInboundRequestEmail mit Absender Kontakt B desselben Mandanten → {status:200}, Anforderung
RESPONDED, request.responded +0; die Antwort von A scheitert danach mit P0001 „Interaction request
is closed“. Der Portalweg prüft app.interaction_request und löst request.responded aus.
Voraussetzung sind ein eigener n8n-Mailablauf und die Kenntnis der Anforderungs-ID;
Bescheid-Rückfragen nicht nachgestellt.

**Behebung.** Im Mailweg Anforderungen mit client_interaction ablehnen und request.responded wie im
Portal auslösen; DB-Test mit fremdem Kontakt.

**Stellen.** [operations.ts:174](../../../apps/web/src/server/n8n/operations.ts) ·
[\[id\]/actions.ts:113](<../../../apps/web/src/app/portal/(protected)/requests/[id]/actions.ts>)

### N6

**Automatische Anforderung gilt schon am Morgen des Fälligkeitstags als überfällig.**

Fristen, Bescheide und Kalender. Nachgestellt.

Automatische Anforderungen speichern die Fälligkeit als UTC-Mitternacht, die
n8n-Überfälligkeitsliste vergleicht sie mit der aktuellen Uhrzeit. Die Anforderung gilt deshalb
schon am Morgen des Fälligkeitstags als überfällig, mit „0 Tagen“.

**Nachweis.**

Automatische Anforderung mit dueAt 2027-01-11T00:00Z. getOverdueRequestsForTenant: am 10.01. leer,
am 11.01. um 09:00 Berliner Zeit bereits enthalten mit daysOverdue 0, am 12.01. mit 1. Herabgestuft:
ein Tag zu früh, milder Text, n8n-Vorlage standardmäßig inaktiv.

**Behebung.** Überfälligkeit wie im Kontrollbuch am Berliner Kalendertag messen (dueAt vor heutigem
Tagesbeginn); Test mit Uhr am Fälligkeitstag 09:00 und am Folgetag.

**Stellen.** [operations.ts:23](../../../apps/web/src/server/n8n/operations.ts) ·
[materialize.ts:399](../../../packages/tax/src/materialize.ts) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md)

### N7

**Arbeitstagezählung verliert bei der Herbstumstellung den letzten Urlaubstag.**

Fristen, Bescheide und Kalender. Nachgestellt.

Reicht ein Urlaubsantrag über die Herbstumstellung, zählt countWorkdays einen Werktag zu wenig. Die
Schleife rechnet mit lokaler Zeit auf UTC-Mitternachtswerten und liegt nach der Umstellung über dem
Enddatum. Der falsche Wert steht im Antrag, im Hinweis und im Audit.

**Nachweis.**

createVacationRequestAction mit TZ=Europe/Berlin (wie in beiden Produktions-Dockerfiles):
19.10.–30.10.2026 ergibt 9 statt 10, 23.10.–26.10.2026 ergibt 1 statt 2, 25.10.–05.11.2027 ergibt 9
statt 10. Gegenproben ohne Herbstumstellung (23.03.–03.04.2026, 21.12.2026–01.01.2027) ergeben 10.
Der Wert wird nur gespeichert und angezeigt, kein Urlaubskonto rechnet damit.

**Behebung.** Mit getUTCDay und setUTCDate zählen; Test mit TZ=Europe/Berlin über beide Umstellungen
(die CI läuft mit TZ=UTC und sieht den Fehler nicht).

**Zu entscheiden.** Ob Feiertage bei der Zählung abgezogen werden sollen; derzeit zählen sie als
Werktage.

**Stellen.**
[absences/actions.ts:47](<../../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
[ABSENCE-CALENDAR-001](../../fachkatalog/regeln/mandat-und-zugriff/absence-calendar-001-wochenfenster.md)

### N8

**Beenden einer Abwesenheit kurz nach Mitternacht speichert den Vortag.**

Fristen, Bescheide und Kalender. Nachgestellt.

Beendet jemand eine Abwesenheit zwischen Mitternacht und 1 Uhr (Sommerzeit 2 Uhr), speichert die
Aktion den Vortag als Ende, weil sie new Date() in eine reine Datumsspalte schreibt.

**Nachweis.**

endAbsenceAction mit Uhr 2026-12-20T23:30Z (21.12., 00:30 Berlin): gespeichertes endDate ist
2026-12-20.

**Behebung.** berlinTodayUtcMidnight() wie in coverage.ts verwenden; Test mit Uhr 23:30 UTC.

**Stellen.**
[absences/actions.ts:330](<../../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
[ABSENCE-CALENDAR-001](../../fachkatalog/regeln/mandat-und-zugriff/absence-calendar-001-wochenfenster.md)

### N9

**Vertretungssicht zeigt deaktivierte Personen dauerhaft als abwesend.**

Fristen, Bescheide und Kalender. Nachgestellt.

Die Vertretungssicht filtert nicht nach aktiven Personen. Wer mit offener Abwesenheit deaktiviert
wird, erscheint dort dauerhaft als abwesend, weil die Deaktivierung die Abwesenheit nicht beendet.

**Nachweis.**

Deaktivierte Person mit offener Abwesenheit seit 01.06.2026 angelegt: loadAbsenceCoverage liefert
sie als „absent“ mit until null. Einzige Stelle, die eine Abwesenheit ändert, ist endAbsenceAction;
die Benutzerverwaltung schließt sie beim Deaktivieren nicht.

**Behebung.** In beiden Abfragen staff: { active: true } ergänzen; Test mit einer deaktivierten
Person und offener Abwesenheit.

**Stellen.** [coverage.ts:45](../../../apps/web/src/server/absences/coverage.ts) ·
[coverage.ts:49](../../../apps/web/src/server/absences/coverage.ts) ·
[ABSENCE-CALENDAR-001](../../fachkatalog/regeln/mandat-und-zugriff/absence-calendar-001-wochenfenster.md)

### N10

**Wiedervorlage aus Telefonnotiz trägt das Übernahmedatum statt des Notizdatums.**

Fristen, Bescheide und Kalender. Nachgestellt.

Die aus einer Telefonnotiz erzeugte Wiedervorlage nennt als Datum der Notiz den Tag der Übernahme,
weil der Text mit new Date() statt mit dem Erstellungsdatum gebildet wird.

**Nachweis.**

Telefonnotiz mit createdAt 14.12.2026 am 21.12.2026 über phoneNoteToReminderAction übernommen: Die
Wiedervorlage beginnt mit „Telefonnotiz vom 21.12.2026“.

**Behebung.** createdAt der Notiz mitladen und einsetzen; Test mit einer älteren Notiz.

**Stellen.**
[phone-notes/actions.ts:417](<../../../apps/web/src/app/staff/(protected)/phone-notes/actions.ts>) ·
[REMINDER-TICKET-001](../../fachkatalog/regeln/mandat-und-zugriff/reminder-ticket-001-verweise-und-archiv.md)

### N11

**Fehler in einem Tenant bricht Steuertermin- und Vollmachtslauf für alle folgenden ab.**

Fristen, Bescheide und Kalender. Am Code nachgelesen.

Scheitert der Steuertermin-, Vollmachts- oder GwG-Ablauflauf bei einem Tenant, bricht die Schleife
ab und alle folgenden Tenants bleiben in diesem Lauf unbearbeitet. reminders-daily behandelt
denselben Fall bereits je Tenant. Betroffen sind nur Installationen mit mehreren Tenants.

**Nachweis.**

Die Schleifen über alle Tenants in tax-deadline-materialize.ts:57 und poa-expiry-check.ts:119 haben
kein try/catch, ebenso gwg-expiry-check.ts:258 (die catch-Blöcke dort betreffen nur den
Sitzungswiderruf). reminders-daily.ts:887 fängt je Tenant ab, sammelt die Fehler und läuft weiter.

**Behebung.** Muster aus reminders-daily (Fehler je Tenant sammeln, am Ende den Job scheitern
lassen) übernehmen; Test mit zwei Tenants, von denen der erste scheitert.

**Weiterer Fund zur selben Ursache.** Scheitert in der Fälligkeitsprüfung der Rechnungen, im
Aufräumen des Eingangskorbs, bei den Steuernews-Hinweisen oder beim Seitenzahl-Nachtrag die
Verarbeitung einer Kanzlei, werden alle folgenden Kanzleien in diesem Lauf übersprungen. Ursache wie
bei N11 und M97: Die Schleife über die Kanzleien fängt Fehler nicht je Kanzlei ab. Ein konkreter
dauerhafter Auslöser ist nicht belegt.
[invoice-overdue-check.ts:128](../../../apps/worker/src/jobs/invoice-overdue-check.ts) ·
[portal-inbox-cleanup.ts:247](../../../apps/worker/src/jobs/portal-inbox-cleanup.ts) ·
[tax-news-fetch.ts:57](../../../apps/worker/src/jobs/tax-news-fetch.ts) ·
[tax-news-fetch.ts:159](../../../apps/worker/src/jobs/tax-news-fetch.ts) ·
[pdf-page-count-backfill.ts](../../../apps/worker/src/jobs/pdf-page-count-backfill.ts)

**Weiterer Fund zur selben Ursache.** In mehreren Worker-Jobs beendet ein Datenbankfehler bei einem
Datensatz oder Tenant die Schleife, sodass die folgenden in diesem Lauf nicht bearbeitet werden,
etwa die übrigen Steuertermine samt Überfällig-Markierung. Bei vorübergehenden Fehlern holt die
Wiederholung oder der nächste Lauf das nach. Ausgeführt nachgewiesen ist es für den GwG-Ablauf und
die n8n-Verbindungsprüfung, sonst aus dem Code gelesen.
[materialize.ts:260](../../../packages/tax/src/materialize.ts) ·
[gwg-expiry-check.ts:431](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[n8n-connection-probe.ts:205](../../../apps/worker/src/jobs/n8n-connection-probe.ts) ·
[tax-deadline-notification.ts:136](../../../apps/worker/src/jobs/tax-deadline-notification.ts) ·
[tax-deadline-notification.ts:628](../../../apps/worker/src/jobs/tax-deadline-notification.ts) ·
[workflow-n8n-dispatch.ts:258](../../../apps/worker/src/jobs/workflow-n8n-dispatch.ts)

**Stellen.**
[tax-deadline-materialize.ts:57](../../../apps/worker/src/jobs/tax-deadline-materialize.ts) ·
[poa-expiry-check.ts:119](../../../apps/worker/src/jobs/poa-expiry-check.ts) ·
[gwg-expiry-check.ts:258](../../../apps/worker/src/jobs/gwg-expiry-check.ts) ·
[reminders-daily.ts:887](../../../apps/worker/src/jobs/reminders-daily.ts) ·
[TAX-DEADLINE-AUTOREQUEST-001](../../fachkatalog/regeln/fristen-und-bescheide/tax-deadline-autorequest-001-automatische-anforderung.md)

### N12

**Wiedervorlagen aus Risiko-Delegation und Quantenlos liegen zwischen 0 und 2 Uhr einen Tag zu
früh.**

Fristen, Bescheide und Kalender. Nachgestellt.

Wiedervorlagen aus der Risiko-Delegation ohne eigenes Datum und aus Quantenlos-Stichproben liegen
einen Tag zu früh, wenn sie zwischen 0 und 1 Uhr (Sommerzeit 2 Uhr) angelegt werden, weil der
Zeitpunkt als UTC-Datum gespeichert wird. Exportdateien aus dieser Zeit tragen den Vortag im Namen.
Es sind interne Wiedervorlagen, keine gesetzlichen Fristen.

**Nachweis.**

Eigene DB-Kopie: Wiedervorlage mit Ausgangszeit 2026-07-14T22:30Z (15.07., 00:30 Uhr Berlin) plus 14
Tage über Prisma gespeichert, gelesen 2026-07-28 statt 2026-07-29. Nachgestellt ist die Speicherung
des Werts, die Funktionen selbst nur gelesen: delegate.ts:91 rechnet mit Date.now(), los.ts:667 mit
setDate auf new Date(). Die zehn genannten Exportnamen und los.ts:904 stimmen als Fundstellen;
betroffen ist nur der Vortag im Dateinamen bzw. die Tagesgrenze in UTC.

**Behebung.** berlinTodayUtcMidnight plus Tage verwenden, für Dateinamen berlinYmd; Test mit einer
Uhrzeit kurz nach Berliner Mitternacht.

**Stellen.** [delegate.ts:91](../../../apps/web/src/server/risk/delegate.ts) ·
[los.ts:667](../../../apps/web/src/server/risk/los.ts) ·
[los.ts:904](../../../apps/web/src/server/risk/los.ts) ·
[export/route.ts:141](../../../apps/web/src/app/api/staff/admin/audit/export/route.ts) ·
[export/route.ts:88](../../../apps/web/src/app/api/staff/invoices/export/route.ts) ·
[export-download.ts:44](../../../apps/web/src/server/dsgvo/export-download.ts)

### N13

**PDF-Rechnung: langer Betreff wird abgeschnitten, Summenblock kann in die Fußzeile laufen.**

Rechnungen, BWA und Lohn. Nachgestellt.

Ein langer Betreff läuft in der Rechnungs-PDF ohne Umbruch über den rechten Seitenrand. Bei
bestimmten Positionszahlen (im Test 29 und 32) steht eine Summenzeile unterhalb des Inhaltsbereichs,
teils auf der Fußzeilenlinie, weil vor „Netto“ und „Brutto“ keine Platzprüfung erfolgt.

**Nachweis.**

PDFs mit 10 bis 45 einzeiligen Positionen erzeugt und Textlagen gelesen (Inhaltsgrenze 58,
Fußzeilenlinie 43): n=29 „Brutto“ bei y=49, n=32 „Netto“ bei y=43, also auf der Linie. Betreff mit
200 Zeichen endet bei x=599 (Seitenbreite 595, rechter Rand 545); wie viel verloren geht, hängt von
der Zeichenbreite ab.

**Behebung.** Betreff mit der vorhandenen Umbruchfunktion setzen und den Platz für den ganzen
Summenblock vorab reservieren; Test über mehrere Positionszahlen gegen die Inhaltsgrenze.

**Stellen.** [zugferd.ts:635](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:686](../../../apps/web/src/server/invoicing/zugferd.ts) ·
[zugferd.ts:698](../../../apps/web/src/server/invoicing/zugferd.ts)

### N14

**Übernommene StBVV-Kalkulation führt nach Storno weiter zur stornierten Rechnung.**

Rechnungen, BWA und Lohn. Am Code nachgelesen. Teilweise bestätigt.

Wird eine aus einer StBVV-Kalkulation erzeugte Rechnung storniert, verweist die Kalkulation ohne
Statushinweis weiter auf sie. Für die Neuausstellung muss die Kalkulation neu erfasst werden. Die
einmalige Übernahme selbst ist dokumentiert gewollt.

**Nachweis.**

Entkräftet: Die Rückgabe derselben Rechnung ist gewollt. anwenderdoku/rechnungen.md: „wiederholtes
Übernehmen öffnet dieselbe Rechnung“; stbvv/service.test.ts prüft auch für Status CANCELLED das
Ergebnis existing: true. Der beschriebene zweite Übernahmeversuch ist in der Oberfläche nicht
erreichbar, weil stbvv/page.tsx:63 nach der Übernahme statt des Formulars nur den Link „Übernommene
Rechnung“ zeigt. Es bleibt: kein Statushinweis am Link und kein Weg zur Neuausstellung aus derselben
Kalkulation.

**Behebung.** Am Link den Rechnungsstatus anzeigen und, falls gewünscht, „Als neue Kalkulation
kopieren“ anbieten; Test für die Anzeige bei stornierter Rechnung.

**Zu entscheiden.** Soll nach einem Storno eine Neuausstellung aus derselben Kalkulation möglich
sein (Kopie oder zweiter Export)?

**Stellen.**
[stbvv/page.tsx:63](<../../../apps/web/src/app/staff/(protected)/clients/[id]/stbvv/page.tsx>) ·
[stbvv/service.ts:172](../../../apps/web/src/server/stbvv/service.ts) ·
[STBVV-CALCULATION-001](../../fachkatalog/regeln/rechnungen/stbvv-calculation-001-gebuehrenkatalog.md)

### N15

**Plan-Ist-Vergleich stellt standardmäßig die Planung des Folgejahres der Hochrechnung des laufenden
Jahres gegenüber.**

Rechnungen, BWA und Lohn. Nachgestellt. Teilweise bestätigt.

Gibt es neben dem Plan des laufenden Jahres schon einen finalen Plan für das Folgejahr, vergleicht
der Plan-Ist-Vergleich diesen standardmäßig mit der Hochrechnung des laufenden Jahres. Das Planjahr
steht in der Auswahl und lässt sich umstellen, ein Hinweis auf die verschiedenen Jahre fehlt.

**Nachweis.**

PlanVsProjection mit je einem FINAL-Plan 2027 (1.200.000 €) und 2026 (930.000 €) und der
Hochrechnung 2026-01-2026-09 gerendert: vorausgewählt „Planung 2027 · 2027“, Zeile „Erlöse |
1.200.000 € | 933.333 € | -266.667 € | -22,2 %“. Das Verhalten stimmt. Der Code beschreibt den
Standard aber ausdrücklich als „neuester FINAL-Plan, sonst neuester Plan“ (Zeilen 30-35), und Name
und Jahr stehen sichtbar in der Auswahl. Das Jahr der Hochrechnung wird dabei nicht berücksichtigt.

**Behebung.** Bei der Vorauswahl zuerst einen FINAL-Plan mit dem Jahr der Hochrechnung nehmen;
Komponententest mit Plänen für zwei Jahre.

**Zu entscheiden.** Soll die Vorauswahl dem Jahr der Hochrechnung folgen statt dem neuesten finalen
Plan?

**Stellen.**
[plan-vs-projection.tsx:30](../../../apps/web/src/components/bwa/plan-vs-projection.tsx) ·
[BWA-PROJECTION-001](../../fachkatalog/regeln/bwa-und-planung/bwa-projection-001-szenariorechnung.md)

### N16

**Personalfragebogen und Vorgangsnachweise drucken interne Codes und UTC-Zeitstempel ins PDF.**

Rechnungen, BWA und Lohn. Nachgestellt.

Die PDF-Ausgaben von Personalfragebogen und Mandanten-Assistent drucken interne Codes wie MINIJOB,
STATUTORY oder SUBMITTED statt der deutschen Bezeichnungen aus der Oberfläche. Zeitangaben werden
ohne Umrechnung in deutsche Zeit und Schreibweise ausgegeben.

**Nachweis.**

Beide PDFs mit eigenen Eingaben erzeugt und den Text ausgelesen. Personalfragebogen enthält
„Beschäftigungsart MINIJOB“, „Vergütungsbasis MONTHLY“, „Krankenversicherung STATUTORY“,
„NOT_ASSIGNED“, „NOT_REQUIRED“, „2027-02-01“ und den übergebenen Zeitstempel
„2026-12-21T23:30:00.000Z“ unverändert. Vorgangsnachweis: „Bearbeitungsstand SUBMITTED · Fassung 1 ·
2026-12-21T23:30:00.000Z“. Deutsche Bezeichnungen gibt es nur in payroll-fields.tsx. Den Zeitstempel
habe ich selbst vorgegeben; in welchem Format der gespeicherte Personal-Snapshot die Zeiten enthält,
ist nicht geprüft.

**Behebung.** Die Bezeichnungen aus payroll-fields.tsx in ein gemeinsames Modul ziehen, im PDF
verwenden und Zeiten für Europe/Berlin formatieren; PDF-Texttest mit einem Zeitpunkt kurz vor
Mitternacht UTC.

**Stellen.** [pdf.ts:64](../../../apps/web/src/server/payroll/pdf.ts) ·
[report.ts:24](../../../apps/web/src/server/client-assistance/report.ts) ·
[payroll-fields.tsx](../../../apps/web/src/components/payroll-fields.tsx)

### N17

**Rechnungstyp lässt sich nicht löschen, sobald eine versandte Rechnung ihn nutzt, obwohl der Dialog
es zusagt.**

Rechnungen, BWA und Lohn. Nachgestellt.

Ein Rechnungstyp lässt sich nicht löschen, sobald eine versandte oder stornierte Rechnung ihn nutzt;
es erscheint nur „Datenbankfehler.“. Der Löschdialog sagt das Gegenteil zu. Der Fremdschlüssel will
den Typ an der Rechnung leeren, die Festschreibung verbietet das.

**Nachweis.**

Echte deleteInvoiceCategoryAction mit Admin-Sitzung; Rechnungen über die App-Rolle als Entwurf mit
Rechnungstyp angelegt und per Statuswechsel weitergeführt, Trigger aktiv.

- Entwurf: {ok:true}
- SENT: {ok:false, „Datenbankfehler.“}, Log 23001 „Festschreibung: Rechnung … ist nach dem Versand
  unveränderlich.“
- CANCELLED: ebenso.

Zusage im Dialog editor.tsx:39 und ON DELETE SET NULL in der Migration (Zeile 41) wie zitiert.
Herabgestuft auf niedrig: Es geht nichts verloren, der Typ bleibt erhalten, und Deaktivieren steht
im selben Editor bereit. Falsch sind Zusage und Meldung, wie beim gleichartigen N45.

**Behebung.** Vor dem Löschen festgeschriebene Rechnungen mit diesem Typ zählen, mit Hinweis auf
Deaktivieren abweisen und den Dialogtext anpassen; DB-Test mit einer versandten Rechnung.

**Stellen.**
[invoice-categories/actions.ts:91](<../../../apps/web/src/app/staff/(protected)/admin/invoice-categories/actions.ts>) ·
[editor.tsx:39](<../../../apps/web/src/app/staff/(protected)/admin/invoice-categories/editor.tsx>) ·
[migration.sql:41](../../../packages/db/prisma/migrations/20260622000000_iter41_invoice_categories/migration.sql) ·
[app.invoice_protect_update().sql:19](<../../../packages/db/prisma/sql/functions/app.invoice_protect_update().sql>)

### N18

**Lohnbogen: Ein nicht abgeschlossener Kanzleiupload blockiert die Abgabe durch Arbeitgeber oder
Arbeitnehmer ohne erkennbaren Grund.**

Rechnungen, BWA und Lohn. Nachgestellt.

Hängt ein Upload der Kanzlei zu einem Personalvorgang, scheitert die abschließende Abgabe des
Arbeitgebers mit einer allgemeinen Meldung. Die App prüft nur offene Arbeitgeberanlagen, der Trigger
aber alle, auch die für den Arbeitgeber unsichtbaren der Kanzlei. Erst wenn die Kanzlei den Upload
mit derselben Datei abschließt, geht es weiter; für die Abgabe durch den Arbeitnehmer gilt das laut
Code ebenso.

**Nachweis.**

Echtes saveEmployer(„portal“, …) mit submit=1, Arbeitnehmerteil bereits eingereicht:

- ohne offene Anlage: OK, Status SUBMITTED.
- mit einer PENDING-Anlage audience STAFF: P0001 „Finish pending payroll source uploads before
  submission“, Meldung im Portal „Der Vorgang konnte nicht gespeichert werden. Bitte neu laden oder
  die Lohnbearbeitung kontaktieren.“

Die Policy payroll_attachment_employer_read zeigt dem Arbeitgeber nur eigene EMPLOYER-Anlagen. Der
Arbeitnehmerweg (app.payroll_guest_save prüft nur EMPLOYEE) ist gelesen, nicht ausgeführt. Mildernd:
Die Meldung verweist an die Lohnbearbeitung, und die Kanzlei sieht die Anlage als „Upload offen“ mit
Wiederaufnahme (staff/payroll/page.tsx:265). Der Migrationskommentar begründet das Warten auf offene
Uploads allgemein, nicht die fehlende Rückmeldung.

**Behebung.** Kanzleianlagen im Trigger erst beim Übergang nach REVIEWED verlangen oder die Abgabe
mit eigener Meldung abweisen und der Kanzlei das Verwerfen offener Uploads erlauben; DB-Test mit
offener STAFF-Anlage.

**Zu entscheiden.** Soll eine offene Kanzleianlage die Abgabe überhaupt aufhalten oder erst die
Kanzleiprüfung?

**Stellen.** [payroll/service.ts:157](../../../apps/web/src/server/payroll/service.ts) ·
[app.payroll_guard_pending_sources().sql:9](<../../../packages/db/prisma/sql/functions/app.payroll_guard_pending_sources().sql>) ·
[action-result.ts:29](../../../apps/web/src/server/payroll/action-result.ts) ·
[payroll/page.tsx:265](<../../../apps/web/src/app/staff/(protected)/payroll/page.tsx>) ·
[PAYROLL-INTAKE-001](../../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md)

### N19

**Speichern ohne Änderung kann die GwG-Prüfung zurücksetzen und den Mandanten sperren.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Bei einem Mandanten ohne gespeichertes Land zeigt das Formular „DE“ an. Speichert jemand die
GwG-Stammdaten unverändert, gilt das als Änderung: Die gültige Prüfung läuft ab und der Mandant wird
deaktiviert. Dasselbe geschieht, wenn der Ländercode klein geschrieben wird („de“ statt „DE“), im
Formular wie bei einem übernommenen Portal-Antrag.

**Nachweis.**

Echte Aktionen: Mandant ohne Land, VERIFIED, allowActive true; saveGwgFieldsAction mit den
Formularvorbelegungen (Land „DE“) ergibt countryIso „DE“, allowActive false, Prüfungen EXPIRED +
DRAFT. Mandant mit „DE“, Eingabe „de“: gleiches Ergebnis über das Formular und über
decideChangeRequestAction, gespeichert wird „de“. Richtigstellung: Auch „Neuer Mandant“ speichert
bei geleertem Land null (clients/new/actions.ts:145 „countryIso || null“). Die Regel verlangt bei
Änderung des Ländercodes bewusst eine neue Prüfung; hier hat aber niemand etwas geändert bzw. nur
die Schreibweise.

**Behebung.** Leeres Land leer anzeigen, Ländercodes vor Vergleich und Speichern in Großbuchstaben
umwandeln (Formular, Antrag, Portal) und das unveränderte Speichern sowie „de“/'DE' als
Regressionstest zu GWG-REVERIFICATION-VALIDITY-001 aufnehmen.

**Stellen.**
[edit/page.tsx:301](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/page.tsx>) ·
[edit/actions.ts:162](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[change-requests/actions.ts:128](<../../../apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts>) ·
[stammdaten/actions.ts:17](<../../../apps/web/src/app/portal/(protected)/stammdaten/actions.ts>) ·
[GWG-REVERIFICATION-VALIDITY-001](../../fachkatalog/regeln/gwg/gwg-reverification-validity-001-wiederholungspruefung.md)

### N20

**GwG-Assistent zerlegt gespeicherte Anschrift mit zusätzlichem Komma falsch.**

GwG, Datenschutz und Vollmachten. Am Code nachgelesen.

Enthält die Straße ein zusätzliches Komma, etwa „Musterstr. 5, 3. OG“, füllt der GwG-Assistent
Postleitzahl, Ort und Land beim erneuten Öffnen falsch vor. Die Anschrift wird als ein Text
gespeichert und beim Laden an festen Kommapositionen zerlegt.

**Nachweis.**

Schreibseite ausgeführt: „Musterstr. 5, 3. OG“ wird als „Musterstr. 5, 3. OG, 10115 Berlin, DE“
gespeichert. Leseseite gelesen: splitResidence trennt am Komma und liest feste Positionen; daraus
folgen Straße „Musterstr. 5“, PLZ „3.“, Ort „OG“, Land „10115 Berlin“.

**Behebung.** Die Anschrift von hinten zerlegen (Land, PLZ und Ort, Rest als Straße) oder getrennt
speichern und einen Hin- und Rückwandlungstest mit Komma in der Straße ergänzen.

**Stellen.** [gwg-onboarding/service.ts:130](../../../apps/web/src/server/gwg-onboarding/service.ts) ·
[owner-submission.ts:80](../../../apps/web/src/server/gwg-onboarding/owner-submission.ts) ·
[GWG-SELF-ONBOARDING-001](../../fachkatalog/regeln/gwg/gwg-self-onboarding-001-einreichung.md)

### N21

**PEP-Angabe der Vertretung ist Pflicht, bleibt aber ohne Wirkung.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Für Vertretungen ist die PEP-Angabe Pflicht, hat aber keine Wirkung: Ein Check mit „PEP: ja“ bei der
Vertretung und verneintem PEP-Risikofaktor wird ohne Hinweis freigegeben. Das Gate vergleicht die
Angabe nur bei wirtschaftlich Berechtigten, und die Fachregel ist an dieser Stelle nicht eindeutig.

**Nachweis.**

Reine Vertretung mit PEP ja erfasst, PEP-Faktor mit 0 beantwortet: Einreichen ok, Freigabe ok,
VERIFIED mit Gültigkeit bis 20.12.2029. Das Gate wertet isPep nur bei wirtschaftlich Berechtigten
aus. GWG-RISK-REVIEW-001 ist uneinheitlich: Die Kurzfassung nennt jede PEP-Angabe, Eingaben und
Entscheidungstabelle nur die der Berechtigten.

**Behebung.** Nach fachlicher Klärung Regeltext und Gate angleichen, mindestens vor der Freigabe auf
den Widerspruch hinweisen, und den Fall einer PEP-Vertretung mit PEP-Faktor 0 testen.

**Zu entscheiden.** Ein Berufsträger muss klären, ob die PEP-Angabe einer Vertretung die Risikostufe
beeinflusst.

**Stellen.** [verification.ts:400](../../../apps/web/src/server/gwg/verification.ts) ·
[verification.ts:403](../../../apps/web/src/server/gwg/verification.ts) ·
[GWG-RISK-REVIEW-001](../../fachkatalog/regeln/gwg/gwg-risk-review-001-risikobewertung-und-freigabe.md) ·
[GWG-REPRESENTATIVE-AUTHORITY-001](../../fachkatalog/regeln/gwg/gwg-representative-authority-001-vertretung.md)

### N22

**DSGVO-Konzept beschreibt Kontaktpaket und Kontaktanonymisierung anders als der Code.**

GwG, Datenschutz und Vollmachten. Am Code nachgelesen.

Das DSGVO-Konzept weicht an zwei Stellen vom Code ab. Das Auskunftspaket enthält die Audit-Einträge
samt IP-Adresse und Akteur-ID, obwohl das Konzept das verneint, und die mitgelieferte Prüfliste
weist nicht darauf hin. Nach der Kontakt-Anonymisierung bleibt die Person etwa in Vollmachten
namentlich erkennbar, obwohl das Konzept sie als nicht mehr identifizierbar beschreibt.

**Nachweis.**

Konzept 4.2: Audit-Einträge „werden nicht inline gedumpt“. dsgvo-contact-export.ts lädt auditLog mit
before, after, ip, userAgent und actorId und gibt alles als auditTrail aus, auch Einträge anderer
Akteure zum Kontakt; manualReviewRequired nennt diesen Abschnitt nicht. Konzept 4.3: „nicht mehr
identifizierbar“. anonymize-contact.ts ändert nur client_contact und entwertet Magic-Links; Namen in
Vollmachten und Einladungen bleiben stehen.

**Behebung.** Konzept an das tatsächliche Verhalten anpassen, auditTrail in manualReviewRequired
aufnehmen und den Hinweis im Export-Test prüfen.

**Zu entscheiden.** Gehören Audit-Einträge mit Akteur-IDs von Mitarbeitenden in das Auskunftspaket?

**Stellen.** [dsgvo-konzept.md:297](../../../docs/compliance/dsgvo-konzept.md) ·
[dsgvo-konzept.md:321](../../../docs/compliance/dsgvo-konzept.md) ·
[dsgvo-contact-export.ts:327](../../../packages/db/src/dsgvo-contact-export.ts) ·
[anonymize-contact.ts:47](../../../apps/web/src/server/dsgvo/anonymize-contact.ts) ·
[DSGVO-CONTACT-EXPORT-001](../../fachkatalog/regeln/datenschutz/dsgvo-contact-export-001-kontaktpaket.md)

### N23

**Verfahrensdokumentation nennt eine andere Zeitstempelstelle als die tatsächlich genutzte.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Ist die Zeitstempelstelle nur über TIMESTAMP_AUTHORITY_URL gesetzt, nennt die
Verfahrensdokumentation trotzdem GlobalSign, während der Worker die Adresse aus der Umgebung nutzt.
Ursache: readTsaConfig liefert ohne gespeicherte Einstellung bereits GlobalSign, der ENV-Wert kommt
nicht mehr zum Zug.

**Nachweis.**

Eigener Lauf gegen eine Datenbankkopie ohne Einstellung evidence.tsa mit gesetzter abweichender
TIMESTAMP_AUTHORITY_URL: readTsaConfig liefert {providerId:„globalsign“}, das Dokument schreibt
„\*\*GlobalSign\*\*“. selectTsaUrl im Worker (tsa-port.ts:51-68) und checkTsaForTenant
(checks.ts:355-369) nehmen in diesem Fall die ENV-Adresse; docs/compliance/eidas-tsa.md nennt
dieselbe Reihenfolge. Präzisierung: Der ENV-Zweig im Dokument wird nur erreicht, wenn readTsaConfig
einen Fehler wirft; dann folgt bei leerer ENV die Aussage „Self-Timestamp“ (diesen Teil nur
gelesen). Mit der mitgelieferten .env.example (GlobalSign) stimmt die Angabe.

**Behebung.** Die Auflösung Einstellung, ENV, GlobalSign in eine gemeinsame Funktion legen und im
Dokument verwenden, bei Lesefehler „nicht ermittelbar“ ausgeben; Test mit gesetzter ENV ohne
Einstellung.

**Stellen.** [verfahrensdoku.ts:89](../../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
[tsa.ts:26](../../../apps/web/src/server/settings/tsa.ts) ·
[tsa-port.ts:51](../../../apps/worker/src/tsa-port.ts) ·
[GOBD-VERFAHRENSDOKU-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/gobd-verfahrensdoku-001-ist-dokument.md)

### N24

**Fehlgeschlagene Sicherung steht in der Verfahrensdokumentation ohne Warnung als „Letzte
Sicherung“.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Ist der jüngste Sicherungslauf fehlgeschlagen oder läuft er noch, steht er in der
Verfahrensdokumentation als „Letzte Sicherung ... (FAILED)“ bzw. „(RUNNING)“. Der von der Regel
verlangte Warnhinweis fehlt, ebenso die letzte brauchbare Sicherung. Ursache: Es wird nur der
jüngste Eintrag ohne Blick auf den Status geladen.

**Nachweis.**

Eigener Lauf mit SUCCESS am 19.12. und FAILED am 20.12.: „- Letzte Sicherung: 20.12.2026, 02:00:00
(FAILED)“; nach einem weiteren Eintrag RUNNING: „- Letzte Sicherung: 21.12.2026, 02:00:00
(RUNNING)“. Kein Warnsatz, keine Angabe zur letzten erfolgreichen Sicherung. Die
Entscheidungstabelle der Regel verlangt bei „Backup oder Drill fehlt/fehlschlägt“ einen deutlichen
Warnhinweis. Der vorhandene Test deckt nur das fehlende Backup und den fehlgeschlagenen Drill ab.
Der Status steht immerhin in Klammern, deshalb niedrig.

**Behebung.** Letzte erfolgreiche Sicherung und letzten Lauf getrennt laden und bei FAILED einen
Warnsatz wie beim Drill ausgeben; Builder-Test für FAILED und RUNNING.

**Stellen.** [verfahrensdoku.ts:75](../../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
[verfahrensdoku.ts:159](../../../apps/web/src/server/compliance/verfahrensdoku.ts) ·
[GOBD-VERFAHRENSDOKU-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/gobd-verfahrensdoku-001-ist-dokument.md)

### N25

**Selbstauskunft stürzt ab, wenn ein angehakter Ausweisvorschlag vorher von Hand gleichlautend
eingetragen wurde.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Hakt ein Mandant in der Selbstauskunft den ausgelesenen Namen an, tippt ihn dann gleichlautend
selbst ein und übernimmt die angehakten Angaben, stürzt der Assistent ab. Ursache: Das Feld wird
nicht mehr angeboten, bleibt aber ausgewählt und wird als undefined in die Person geschrieben.

**Nachweis.**

Eigener jsdom-Test mit echtem OnboardingWizard und echter IdentityCapture (ersetzt nur Bild laden
und Texterkennung): Vorderseite ausgelesen, Name und Ausweisnummer angehakt. Ohne Handeingabe klappt
die Übernahme. Mit vorher getipptem „Erika Mustermann“ ist nur noch ein Vorschlag sichtbar, der
Knopf bleibt aktiv, der Klick wirft 'TypeError: Cannot read properties of undefined (reading
„trim“)' und die Seite ist leer. Das Namensfeld steht im Kopf des Editors über dem Ausweisabschnitt,
der Ablauf ist also in einem Schritt möglich. Für das Onboarding gibt es keine eigene error.tsx, es
greift app/error.tsx. add-id-doc-form.tsx:460 prüft auf undefined. Zum Erhalt des Zwischenstands
habe ich nichts geprüft.

**Behebung.** In SuggestionChoices beim Übernehmen nur Felder übergeben, die noch in offered stehen,
und den Knopf nach diesen Feldern freischalten; Test mit Handeingabe zwischen Anhaken und
Übernehmen.

**Stellen.** [identity-capture.tsx:178](../../../apps/web/src/components/gwg/identity-capture.tsx) ·
[person-steps.tsx:125](../../../apps/web/src/app/gwg-onboarding/person-steps.tsx) ·
[person-steps.tsx:939](../../../apps/web/src/app/gwg-onboarding/person-steps.tsx) ·
[GWG-OCR-ASSIST-001](../../fachkatalog/regeln/gwg/gwg-ocr-assist-001-lokale-ausweishilfe.md)

### N26

**Leere Zeile bei Empfängern oder Spezialdienstleistern verhindert das Speichern der
Einwilligungen.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Eine leer gelassene Zeile bei Empfängern oder Spezialdienstleistern verhindert das Speichern der
Einwilligungen mit der unspezifischen Meldung „Einwilligungsdaten konnten nicht gelesen werden.“,
obwohl die Oberfläche sagt, dass nur Zeilen mit Empfänger zählen. Ursache: Das Schema verlangt
mindestens ein Zeichen und läuft vor dem Filter für leere Zeilen.

**Nachweis.**

Eigener jsdom-Test mit echtem Editor: Klick auf „+ Empfänger“, das erzeugte consentsJson fällt durch
ConsentSelectionsSchema mit Fehler an „thirdParties.0.recipient“; mit einem einzelnen Leerzeichen
als Empfänger ist es gültig. saveConsentAction prüft das Schema vor resolveConsentSelectionsTx,
dessen Filter (consent-catalog.ts:236-237) leere Zeilen eigentlich entfernen soll. Auch der
Kommentar in consent-fields.tsx („leere werden serverseitig ohnehin ... verworfen“) und der
Oberflächentext „Nur Zeilen mit Empfänger zählen.“ beschreiben das andere Verhalten. Beim
Spezialdienstleister gilt dasselbe min(1) (gelesen).

**Behebung.** Leere Zeilen schon beim Erzeugen von consentsJson entfernen oder im Schema vor min(1)
herausfiltern; Action-Test mit leerer Zeile.

**Weiterer Fund zur selben Ursache.** Eine versehentlich leer gelassene Zeile bei Empfängern oder
Spezialdienstleistern verhindert das Speichern der Einwilligung mit der Meldung „Einwilligungsdaten
konnten nicht gelesen werden.“, obwohl das Formular leere Zeilen für unschädlich erklärt. Ursache
ist die Schemaprüfung mit Mindestlänge 1, die vor dem Filter für leere Zeilen läuft.
[consent.ts:311](../../../apps/web/src/server/privacy/consent.ts) ·
[consent.ts:320](../../../apps/web/src/server/privacy/consent.ts) ·
[consent-fields.tsx:206](../../../apps/web/src/components/consent-fields.tsx) ·
[consent-fields.tsx:223](../../../apps/web/src/components/consent-fields.tsx) ·
[consent-catalog.ts:236](../../../apps/web/src/server/privacy/consent-catalog.ts) ·
[privacy/actions.ts:51](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts>)

**Stellen.** [consent.ts:311](../../../apps/web/src/server/privacy/consent.ts) ·
[consent.ts:320](../../../apps/web/src/server/privacy/consent.ts) ·
[privacy/actions.ts:52](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/actions.ts>) ·
[consent-catalog.ts:236](../../../apps/web/src/server/privacy/consent-catalog.ts) ·
[DSGVO-CONSENT-SNAPSHOT-001](../../fachkatalog/regeln/datenschutz/dsgvo-consent-snapshot-001-einwilligungsnachweis.md)

### N27

**DSGVO-Liste zeigt unter „Eingegangen“ das Erfassungsdatum statt des Eingangsdatums.**

GwG, Datenschutz und Vollmachten. Am Code nachgelesen.

Die Liste der DSGVO-Anfragen zeigt unter „Eingegangen“ den Tag der Erfassung statt des erfassten
Eingangsdatums. Bei nacherfassten Anfragen passen Eingang und Frist in der Liste nicht zusammen, die
Detailseite zeigt das richtige Datum.

**Nachweis.**

admin/dsgvo/page.tsx gibt unter der Spaltenüberschrift „Eingegangen“ {fmtDateShort(r.createdAt)}
aus. Die Detailseite zeigt unter „Eingegangen“ req.receivedAt und getrennt davon „Im System erfasst“
req.createdAt. receivedAt ist ein eigenes Pflichtfeld der Erfassung (new/page.tsx:133), darf in der
Vergangenheit liegen und bestimmt die Frist (actions.ts:66-70). Die Frist selbst ist richtig.

**Behebung.** In der Liste r.receivedAt ausgeben; Rendertest mit abweichendem Eingangs- und
Erfassungsdatum.

**Stellen.**
[dsgvo/page.tsx:112](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/page.tsx>) ·
[\[id\]/page.tsx:115](<../../../apps/web/src/app/staff/(protected)/admin/dsgvo/[id]/page.tsx>) ·
[DSGVO-REQUEST-DEADLINE-001](../../fachkatalog/regeln/datenschutz/dsgvo-request-deadline-001-monatsfrist.md)

### N28

**GwG-Onboarding: Der Fang um die Benachrichtigung ist wirkungslos, ein DB-Fehler verwirft trotzdem
die ganze Einreichung.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Scheitert beim Absenden des GwG-Onboardings der interne Hinweis an einem Datenbankfehler, wird trotz
des Fangs die gesamte Einreichung zurückgerollt. Der Fang liegt in derselben Transaktion, die
PostgreSQL nach dem Fehler bereits abgebrochen hat. Ein Auslöser im Normalbetrieb ist nicht bekannt.

**Nachweis.**

Nachgestellt ist die Abfolge, nicht die komplette Einreichung: echtes notifyMany und echtes
lockConsentCatalogTx in einer withSystemContext-Transaktion, dazwischen derselbe Fang wie im Code.
Der Hinweis scheiterte künstlich (zufällige, nicht vorhandene Einladungs-Id als Bezug):
`Foreign key constraint violated`, gefangen; die folgende Sperre ergab
`25P02 current transaction is aborted`, die vorherige Änderung war zurückgerollt. Im Code folgt auf
den Fang (Z. 598) in Z. 621 genau diese Sperre. Einen Auslöser im Normalbetrieb habe ich nicht
gefunden, da Empfänger und Einladung aus demselben Mandanten stammen. Ohne den Fang wäre das
Ergebnis ebenfalls ein Rollback.

**Behebung.** Hinweis nach dem Commit in eigener Transaktion oder unter einem Savepoint schreiben;
DB-Test mit scheiterndem Hinweis, bei dem die Einreichung erhalten bleibt.

**Stellen.**
[submission-transaction.ts:588](../../../apps/web/src/server/gwg-onboarding/submission-transaction.ts) ·
[submission-transaction.ts:621](../../../apps/web/src/server/gwg-onboarding/submission-transaction.ts)

### N29

**DSGVO-Export: Geht die Commit-Bestätigung verloren, löscht der Worker das Paket eines als fertig
gebuchten Auftrags.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Geht beim DSGVO-Export die Bestätigung des letzten Commits verloren, löscht der Worker das fertige
Paket, obwohl der Auftrag als fertig gebucht ist. Die Fehlerbehandlung löscht das Objekt, ohne
vorher den gespeicherten Status zu prüfen.

**Nachweis.**

processDsgvoExport gegen eigene DB, eigener TCP-Proxy unterdrückte die Antwort auf das letzte
COMMIT. Ergebnis: outcome FAILED, Objektspeicher leer, Auftragszeile aber DONE mit objectDeletedAt
null und gesetzter Prüfsumme. Ursache: `stored = null` (Z. 274) steht erst nach der
Abschlusstransaktion, und fail() löscht das Objekt (Z. 162), ohne vorher den Status zu lesen. Die
Regel nennt nur ein verwaistes Objekt nach Worker-Abbruch, nicht den umgekehrten Fall.

**Behebung.** In fail() vor dem Löschen den Auftragsstatus lesen und bei DONE das Objekt behalten;
Regressionstest mit Verbindungsabbruch nach dem Commit.

**Stellen.** [dsgvo-export.ts:162](../../../apps/worker/src/jobs/dsgvo-export.ts) ·
[dsgvo-export.ts:274](../../../apps/worker/src/jobs/dsgvo-export.ts) ·
[DSGVO-CONTACT-EXPORT-001](../../fachkatalog/regeln/datenschutz/dsgvo-contact-export-001-kontaktpaket.md)

### N30

**Vollmacht lässt sich nach Umklassifizierung ihrer PDF nicht mehr erneut versenden.**

GwG, Datenschutz und Vollmachten. Nachgestellt.

Wird die PDF einer schon versandten Vollmacht auf einen Typ mit längerer Aufbewahrung
umklassifiziert, entsteht eine neue Dokumentversion, und „Erneut senden“ scheitert danach immer. Das
erneute Senden nimmt stets die neueste Version, der Snapshot des ersten Versands ist aber
unveränderlich. Anders als beim Hochladen einer neuen Version fehlt der Umklassifizierung die
Sperre.

**Nachweis.**

Mit den echten TypeScript-Funktionen ausgeführt (im Erstbefund nur SQL); ersetzt war allein der
Objektspeicher in runJournaledUpload, check und commitTx liefen echt:

- claimPoaForSignatureTx: Versand OK, erneutes Senden OK (Gegenprobe).
- retagDocument von „Vertrag / Geschäftsbrief“ (6 Jahre) auf „GoBD Steuer“ (10 Jahre): {ok:true,
  changed:true}, danach Versionen 1 und 2.
- erneutes Senden: 23001 „PoA-Versand-Snapshot ist nach dem ersten Versand unveränderlich.“

lockRetagDocument prüft nur die Bindung an Tax-CMS und fibu; die Upload-Route sperrt gebundene
Dokumente mit PoaDocumentLockedError. create-poa.ts legt Vollmachts-PDFs als GOBD_CONTRACT ab, der
Ausgangszustand ist also der Normalfall. Die Regel behandelt eine spätere Version nur für Anzeige
und Bestätigung über den bestehenden Link.

**Behebung.** Beim erneuten Senden die bereits gebundene signingDocumentVersionId verwenden; Test:
versenden, umklassifizieren, erneut senden.

**Stellen.** [send-for-signature.ts:102](../../../apps/web/src/server/poa/send-for-signature.ts) ·
[retag.ts:507](../../../apps/web/src/server/documents/retag.ts) ·
[commit/route.ts:197](../../../apps/web/src/app/api/staff/documents/[id]/new-version/commit/route.ts) ·
[app.poa_protect_integrity().sql:210](<../../../packages/db/prisma/sql/functions/app.poa_protect_integrity().sql>) ·
[POA-SIGNING-SNAPSHOT-001](../../fachkatalog/regeln/vollmachten-und-signaturen/poa-signing-snapshot-001-versandsnapshot.md)

### N31

**GwG-Onboarding: Aufräumen nach gescheitertem Upload kann den leeren Dokumentsatz nie löschen.**

GwG, Datenschutz und Vollmachten. Nachgestellt. Teilweise bestätigt.

Scheitert beim GwG-Onboarding die Finalisierung eines hochgeladenen Ausweises und wird das Objekt
daraufhin gelöscht, soll auch der leere Dokumentsatz verschwinden. Das lehnt die Datenbank immer ab,
weil die Version schon im Zustand PENDING als unveränderlich gilt. Es bleibt ein Dokument ohne Datei
und ein Logeintrag.

**Nachweis.**

Echtes createPendingDocumentWithVersion (Stufe GWG) und danach dasselbe deleteMany wie in
actions.ts:572 im SYSTEM-Kontext mit der App-Rolle: 23001 „document_version ist immutable und darf
nicht geloescht werden“, das Dokument ist noch da. Keine der drei Ausnahmen im Trigger (Vernichtung,
Verwerfen über app.discard_open_gwg_onboarding_document, Ablehnung im Postfach) passt auf diesen
Weg.

Nicht richtig beschrieben ist der Auslöser: objectPhysicallyAbsent wird nur in Zeile 549 gesetzt,
also nach erfolgreichem PUT, gescheiterter Finalisierung und erfolgreichem Löschen des Objekts.
Scheitert schon der PUT, versucht der Code das Aufräumen gar nicht; auch dann bleibt der
PENDING-Satz stehen, aber nicht wegen des Triggers.

**Behebung.** Im Trigger das Löschen einer Version mit scan_status PENDING und ohne
storage_version_id für die Einladungskompensation zulassen (enge SECURITY-DEFINER-Funktion wie beim
Postfach) und mit einem DB-Test statt gemocktem deleteMany absichern.

**Stellen.** [gwg-onboarding/actions.ts:572](../../../apps/web/src/app/gwg-onboarding/actions.ts) ·
[gwg-onboarding/actions.ts:549](../../../apps/web/src/app/gwg-onboarding/actions.ts) ·
[app.protect_immutable_document_version().sql:135](<../../../packages/db/prisma/sql/functions/app.protect_immutable_document_version().sql>) ·
[src/service.ts:921](../../../packages/storage/src/service.ts) ·
[DOC-UPLOAD-JOURNAL-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/doc-upload-journal-001-zweiphasiger-upload.md)

### N32

**Steuerseite zeigt Saldo 0,00 Euro trotz erwarteter Nachzahlung.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Trägt die Kanzlei bei der Erstattung 0 und zusätzlich eine Nachzahlung ein, zeigt die Steuerseite im
Portal „Saldo: 0,00 €“ in Grün. Die eingetragene 0 verdrängt die Nachzahlung in der Berechnung; die
Kanzleiübersicht rechnet genauso.

**Nachweis.**

Erklärung mit Erstattung 0 und Nachzahlung 500 gerendert: „Erwartete Erstattung 0,00 € Erwartete
Nachzahlung 500,00 € Saldo: 0,00 €“, Saldo in Grün. Ursache: refundNum ?? -payNum behandelt 0 als
vorhandenen Wert. Herabgestuft, weil die richtigen Einzelwerte direkt daneben stehen und der Fehler
nur auftritt, wenn die Kanzlei eine 0 einträgt statt das Feld leer zu lassen.

**Behebung.** Den Saldo als Erstattung minus Nachzahlung in einer gemeinsamen Hilfsfunktion
berechnen und die Fälle 0/500, leer/500 und 500/leer testen.

**Stellen.** [steuer/page.tsx:91](<../../../apps/web/src/app/portal/(protected)/steuer/page.tsx>) ·
[filings-section.tsx:141](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/filings-section.tsx>)

### N33

**Signaturseite meldet Code gesendet, obwohl der Mailversand scheiterte.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Scheitert der Versand des Signaturcodes, meldet die Signaturseite trotzdem, der Code sei gesendet.
Das Ergebnis des Mailversands wird verworfen. Wiederholte Versuche verbrauchen das begrenzte
Kontingent.

**Nachweis.**

Mailversand im Test auf {ok:false} gestellt: Die Code-Anforderung liefert trotzdem {„ok“:true}. Das
Ergebnis von sendTemplateMail wird nicht ausgewertet. Ein erneuter Versuch ist möglich, aber
begrenzt (3 in 15 Minuten, 10 je Link).

**Behebung.** Das Versandergebnis auswerten, bei Fehlschlag eine neutrale Fehlermeldung zeigen und
den Fall ok:false testen.

**Stellen.**
[sign-actions.ts:237](<../../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
[POA-SIGNING-CONFIRMATION-001](../../fachkatalog/regeln/vollmachten-und-signaturen/poa-signing-confirmation-001-token-und-email-code.md)

### N34

**Mandanten-Assistenten: ältere Vorgänge jenseits der neuesten 100 sind nicht erreichbar.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Bei mehr als 100 Assistenten-Vorgängen einer Art sind die älteren weder über die Liste noch über den
Direktlink erreichbar. Der ausgewählte Vorgang wird nur unter den 100 zuletzt geänderten gesucht.

**Nachweis.**

101 Vorgänge angelegt und die Seite mit direkter ID aufgerufen: Der neueste wird angezeigt, der
älteste endet in notFound. Der ausgewählte Vorgang wird nur in den geladenen 100 gesucht. Die
Überschrift nennt die Grenze („neueste 100“), einen anderen Zugang gibt es nicht.

**Behebung.** Den ausgewählten Vorgang gezielt per ID laden, die Liste blättern und einen Test mit
dem 101. Vorgang ergänzen.

**Stellen.**
[assistance-page.tsx:135](../../../apps/web/src/components/client-assistance/assistance-page.tsx) ·
[CLIENT-ASSISTANCE-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/client-assistance-001-versionierte-mandantenangaben.md)

### N35

**Offene Mandantenpost einer deaktivierten Person erscheint in keinem Arbeitskorb.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Wird eine Person deaktiviert, bleibt ihr die offene Mandantenpost zugewiesen. Die Vorgänge fehlen
dann unter „Meine“, im Teamkorb und im Arbeitskorb der übrigen Personen und sind nur unter „Alle“ zu
finden, bis der Mandant erneut schreibt.

**Nachweis.**

Thread einer Person mit PORTAL_INBOX_MANAGE zugewiesen und diese mit der echten setActiveAction
deaktiviert ({ok:true}). Danach: noch_zugewiesen=true, active=false. Aus Sicht des Admins: Liste
mine 0, team 0, all 1; Arbeitskorb mine 0, team 0. Die Eingangsliste öffnet standardmäßig mit „mine“
(inbox/page.tsx:57). PORTAL-INBOX-SUBMISSION-001 beschreibt das Neuzuweisen erst bei einer späteren
Mandantennachricht; für die Zeit bis dahin ist nichts vorgesehen. Sichtbar bleibt der Vorgang unter
„Alle“, deshalb niedrig.

**Behebung.** Beim Deaktivieren offene Threads auf „nicht zugewiesen“ setzen oder Zuweisungen an
inaktive Personen im Teamkorb mitzählen; DB-Test über setActiveAction und die Teamabfrage.

**Stellen.**
[users/actions.ts:1009](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
[queries.ts:287](../../../apps/web/src/server/inbox/queries.ts) ·
[work-extension.ts:16](../../../apps/web/src/server/inbox/work-extension.ts) ·
[PORTAL-INBOX-SUBMISSION-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md)

### N36

**Unterbrochene Übernahme einer Portal-Anlage lässt sich nach dem Neuladen nur mit exakt demselben
Titel und Typ fortsetzen; die Meldung verschweigt das.**

Mandantenportal, Postfach und Assistenten. Am Code nachgelesen.

Wurde die Übernahme einer Portal-Anlage unterbrochen, gelingt die Fortsetzung nach dem Neuladen nur
mit exakt demselben Titel und Dokumenttyp wie beim ersten Versuch. Das Formular merkt sich beides
nicht. Bei Abweichung erscheint weiter nur die Meldung, die Übernahme könne sicher fortgesetzt
werden.

**Nachweis.**

accept-attachment.ts:256-262 sucht das angefangene Dokument mit resumeWhere {clientId, title:
input.title, documentTypeId, …}; ohne Treffer wirft resumable-upload.ts:158-160
RESUME_NOT_RESUMABLE. inbox/actions.ts bildet jeden ResumableDocumentUploadError auf „Die Übernahme
wurde unterbrochen und kann sicher fortgesetzt werden.“ ab. Nach dem Neuladen steht im Titel wieder
der Originalname (inbox/\[id\]/page.tsx:148), der Dokumenttyp ist leer. Ohne Neuladen bleiben die
Eingaben erhalten, und Ablehnen bleibt möglich. Nicht ausgeführt.

**Behebung.** Titel und Typ des angefangenen Dokuments im Formular vorbelegen und sperren oder die
Abweichung als eigene Meldung ausgeben; Test mit geändertem Titel beim zweiten Versuch.

**Stellen.** [accept-attachment.ts:256](../../../apps/web/src/server/inbox/accept-attachment.ts) ·
[inbox/actions.ts:225](<../../../apps/web/src/app/staff/(protected)/inbox/actions.ts>) ·
[\[id\]/page.tsx:148](<../../../apps/web/src/app/staff/(protected)/inbox/[id]/page.tsx>) ·
[resumable-upload.ts:158](../../../apps/web/src/server/documents/resumable-upload.ts) ·
[DOC-UPLOAD-JOURNAL-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/doc-upload-journal-001-zweiphasiger-upload.md)

### N37

**Ländercode in Kleinbuchstaben wird bei Stammdatenänderungen ungeprüft übernommen und landet so in
der E-Rechnung.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Portal-Änderungsantrag und Kanzleiformular übernehmen das Länderkürzel in beliebiger Schreibweise;
„at“ stand nach der Freigabe unverändert in den Stammdaten. Von dort geht der Wert ohne Umwandlung
in die E-Rechnung.

**Nachweis.**

Echte Portal-Action mit countryIso „at“ eingereicht ({ok:true}) und mit der echten Kanzlei-Action
freigegeben ({ok:true}); danach client.country_iso=„at“ in PostgreSQL. Beide Eingabewege prüfen nur
die Länge 2, nur die Mandantenanlage wandelt in Großbuchstaben um (clients/new/actions.ts:40).
Weiterer Weg gelesen: archive.ts:139 „client.countryIso ?? DE“ → xrechnung.ts:250 ohne Umwandlung;
zugferd.ts:444 und 506 vergleichen mit „DE“, bei „de“ würde das Kürzel also im PDF gedruckt. Ob ein
Validator die Rechnung ablehnt, habe ich nicht geprüft.

**Behebung.** Eine gemeinsame Eingaberegel (trimmen, Großbuchstaben, zwei Buchstaben) in Portal-,
Freigabe- und Bearbeitungsweg verwenden; Test mit „at“ bis zum gespeicherten Wert.

**Stellen.**
[stammdaten/actions.ts:17](<../../../apps/web/src/app/portal/(protected)/stammdaten/actions.ts>) ·
[change-requests/actions.ts:88](<../../../apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts>) ·
[edit/actions.ts:118](<../../../apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts>) ·
[archive.ts:139](../../../apps/web/src/server/invoicing/archive.ts) ·
[xrechnung.ts:250](../../../apps/web/src/server/invoicing/xrechnung.ts) ·
[zugferd.ts:444](../../../apps/web/src/server/invoicing/zugferd.ts)

### N38

**Portal-Stammdaten versprechen eine Nachricht nach der Prüfung, es wird aber keine verschickt.**

Mandantenportal, Postfach und Assistenten. Nachgestellt.

Das Portal kündigt nach einer Stammdatenänderung an: „Sie erhalten eine Nachricht, sobald sie
geprüft wurde.“ Weder Freigabe noch Ablehnung lösen eine Mail oder Benachrichtigung aus. Das
Ergebnis steht nur im Verlauf der Stammdatenseite.

**Nachweis.**

Einreichen, Freigeben und Ablehnen mit den echten Actions gegen PostgreSQL. notification stieg nur
bei den beiden Einreichungen (1, dann 2) und blieb nach Freigabe und nach Ablehnung unverändert;
mail_outbox und n8n_outbox blieben durchgehend 0. In change-requests/actions.ts gibt es keinen
Versandaufruf. Mildernd: Die Portalseite zeigt unter „Verlauf“ Status und Begründung.

**Behebung.** Nach der Entscheidung eine Benachrichtigung versenden oder den Text auf den Verlauf
verweisen lassen; Action-Test für Freigabe und Ablehnung.

**Zu entscheiden.** Nachricht an den Mandanten einführen oder nur den Text anpassen?

**Stellen.**
[stammdaten/form.tsx:122](<../../../apps/web/src/app/portal/(protected)/stammdaten/form.tsx>) ·
[change-requests/actions.ts](<../../../apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts>)

### N39

**Ungelesene Telefonzettel fallen hinter gelesene und aus der Liste.**

Workflows, Anforderungen und n8n. Nachgestellt.

Ungelesene Telefonzettel stehen immer hinter den gelesenen, weil PostgreSQL NULL bei aufsteigender
Sortierung ans Ende stellt. Ab 20 gelesenen offenen Zetteln fehlt ein neuer im Dashboard-Widget, ab
100 auch auf der Telefonzettel-Seite.

**Nachweis.**

100 gelesene offene Zettel und ein neuer ungelesener: „Z8 Seite 100 neuer dabei false“, „Z8 Widget
neuer dabei false“ (beide echt gerendert, Zugriffsfilter leer). notifications/page.tsx:28 verwendet
für dieselbe Lage nulls: „first“ mit Begründung im Kommentar. Einstufung niedrig: Das Widget gehört
nicht zum Standard-Layout, und der KPI-Zähler offener Zettel bleibt richtig.

**Behebung.** An beiden Stellen readAt: { sort: „asc“, nulls: „first“ } verwenden; Test mit mehr als
20 bzw. 100 gelesenen Zetteln.

**Stellen.**
[phone-notes/page.tsx:32](<../../../apps/web/src/app/staff/(protected)/phone-notes/page.tsx>) ·
[list-widgets.tsx:291](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx>)

### N40

**Formularprüfung setzt jeden Status auf REVIEWED, auch einen Entwurf.**

Workflows, Anforderungen und n8n. Nachgestellt.

Die Formularprüfung setzt jeden Status auf „Geprüft“, auch einen Entwurf oder ein bereits geprüftes
Formular, dessen Prüfer und Notiz dabei überschrieben werden. Auf einer veralteten Seite kann so ein
zurückgegebenes Formular für den Mandanten gesperrt werden. Außerdem hinterlässt keine
Formularprüfung einen Audit-Eintrag.

**Nachweis.**

Echte Action gegen eigene DB: PENDING, DRAFT, SUBMITTED und REVIEWED ergeben jeweils „{ok:true}
REVIEWED ... Audit neu 0“; bei REVIEWED werden Prüfer und Notiz der ersten Prüfung überschrieben
(„Notiz null“). Kein Trigger auf form_submission begrenzt den Statuswechsel. Grenzen: Die Seite
zeigt das Prüfformular nur bei SUBMITTED, der falsche Übergang braucht also eine veraltete Seite;
eine Rückgabe auf DRAFT wurde nur im Jahresend-Ablauf gefunden (year-end-return.ts). Folge im Portal
gelesen: actions.ts:57 lehnt SUBMITTED/REVIEWED ab.

**Behebung.** updateMany mit status = „SUBMITTED“ und Meldung bei count 0, dazu ein Audit-Eintrag;
Test für DRAFT, REVIEWED und den Audit-Eintrag.

**Stellen.** [forms/actions.ts:320](<../../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
[\[id\]/page.tsx:172](<../../../apps/web/src/app/staff/(protected)/forms/submissions/[id]/page.tsx>) ·
[\[id\]/actions.ts:57](<../../../apps/web/src/app/portal/(protected)/forms/[id]/actions.ts>)

### N41

**Erneut versuchen und Jetzt zuordnen hängen bei Redis-Ausfall; die Zustellung kann danach bis zu
sieben Tage liegen bleiben.**

Workflows, Anforderungen und n8n. Nachgestellt.

Ist Redis nicht erreichbar, hängt „Erneut versuchen“ ohne Meldung, während die Zustellung schon als
wartend gespeichert ist; „Jetzt zuordnen“ wartet laut Code ebenso unbegrenzt. Geht der Auftrag durch
einen Neustart des Webprozesses verloren, kann der automatische Abgleich ihn nach Codelage nicht neu
einplanen, solange der alte fehlgeschlagene Job (bis zu sieben Tage) unter derselben Kennung liegt.

**Nachweis.**

Eigener Lauf gegen toten Redis-Port: emitN8nEvent kehrt nach 2,05 s zurück (withTimeout),
retryN8nDelivery hängt nach 20 s noch, die Zustellung steht bereits auf PENDING. BullMQ: Ein zweites
add mit der Job-ID eines fehlgeschlagenen Jobs löst keinen Lauf aus (Läufe 2 → 2, Zustand failed).
Reconcile nutzt für PENDING die Job-ID delivery-&lt;id>, removeOnFail ist 7 Tage. „Jetzt zuordnen“
nur gelesen (Zeile 323, ebenfalls ohne withTimeout). Der Verlust über einen Prozessneustart ist aus
dem Code abgeleitet, nicht als Gesamtablauf nachgestellt.

**Behebung.** Beide Queue-Aufrufe mit withTimeout begrenzen und im Reconcile für manuell
zurückgesetzte Zustellungen eine eigene Job-ID verwenden; Test mit nicht antwortender Queue.

**Stellen.** [deliveries.ts:191](../../../apps/web/src/server/n8n-settings/deliveries.ts) ·
[deliveries.ts:323](../../../apps/web/src/server/n8n-settings/deliveries.ts) ·
[n8n-deliver.ts:504](../../../apps/worker/src/jobs/n8n-deliver.ts) ·
[routing.ts:376](../../../packages/n8n-shared/src/routing.ts)

### N42

**Workflow-Übersicht zählt höchstens 200 Vorgänge und blendet ältere ohne Hinweis aus.**

Workflows, Anforderungen und n8n. Nachgestellt.

Ab mehr als 200 laufenden Workflows zeigt die Übersicht höchstens 200 an, lässt die ältesten ohne
Hinweis weg und zählt deren offene und überfällige Schritte nicht mit. Die Kennzahlen werden aus der
begrenzten Liste berechnet.

**Nachweis.**

Eigene gerenderte Seite mit 206 aktiven Workflows: „Laufende Workflows|200|Mir zugewiesen,
offen|0|Überfällig|0“. Der älteste Vorgang mit einem mir zugewiesenen Schritt, der allein noch 1/1/1
ergab, fehlt in Liste und Kennzahlen; ein Hinweis auf weitere Vorgänge erscheint nicht.

**Behebung.** Kennzahlen mit eigenen Zählabfragen ermitteln und die Liste blättern oder die
Begrenzung anzeigen; Test mit mehr als 200 Vorgängen.

**Stellen.**
[workflows/page.tsx:76](<../../../apps/web/src/app/staff/(protected)/workflows/page.tsx>) ·
[workflows/page.tsx:94](<../../../apps/web/src/app/staff/(protected)/workflows/page.tsx>)

### N43

**Workflow-Start kurz nach Mitternacht setzt alle Schrittfristen einen Tag zu früh.**

Workflows, Anforderungen und n8n. Nachgestellt.

Wird ein Workflow zwischen Mitternacht und 1 Uhr (Sommer: 2 Uhr) Berliner Zeit gestartet, liegen
alle aus der Vorlage berechneten Schrittfristen einen Tag zu früh. Gespeichert wird der UTC-Tag
statt des Berliner Kalendertags.

**Nachweis.**

Eigener DB-Lauf von startInstanceAction mit Uhr auf 2026-12-20T23:30Z (21.12., 00:30 Uhr in Berlin):
Schritt mit 0 Tagen → 2026-12-20, mit 14 Tagen → 2027-01-03. Code: new Date(startedAt.getTime() +
dueAfterDays\*24\*60\*60\*1000) in eine DATE-Spalte.

**Behebung.** Die Frist mit berlinYmdAfterDays aus dem Berliner Kalendertag berechnen; Test mit Uhr
auf 23:30 UTC.

**Stellen.**
[workflows/actions.ts:123](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>)

### N44

**Workflow-Detailseite: pausierter Vorgang mit grünem Haken und Rohtext „PAUSED“, Notizen mit
UTC-Zeit und Personen-UUID.**

Workflows, Anforderungen und n8n. Nachgestellt.

Die Workflow-Detailseite zeigt einen pausierten Vorgang mit grünem Haken und dem Rohtext „PAUSED“,
auch ein abgebrochener trägt den grünen Haken. Vermerke zu Pause, Abbruch und Wiederherstellung
stehen in UTC, kurz nach Mitternacht also mit dem Vortag; beim Abbruch steht statt des Namens die
Personen-UUID. Ursache: isCompleted bedeutet nur „nicht ACTIVE“, und die Vermerke verwenden
toISOString() und staffId.

**Nachweis.**

Eigene Datenbank, echte Aktionen und echte Detailseite gerendert: nach pauseInstanceAction
badge-green mit Häkchen und Text „PAUSED“, Notiz „\[Pausiert am 2026-12-21 22:32\]“ bei Berliner
Zeit 23:32. Nach cancelInstanceAction badge-green mit Häkchen „Abgebrochen“. Mit Uhr
2026-07-14T22:30Z (15.07., 00:30 Berlin) lautet die Notiz „\[Abgebrochen am 2026-07-14 22:30 von
d69c0f34-0ed3-4aa5-9798-251549f6ccc9\] Testgrund“. Die Liste (workflow-section.tsx:83) zeigt
„pausiert“ dagegen richtig.

**Behebung.** Eigene Abzeichen für PAUSED und CANCELLED, Vermerke mit dem vorhandenen Berliner
Datumsformat und dem Namen schreiben; Test mit Uhr zwischen 0 und 2 Uhr Berliner Zeit.

**Stellen.**
[\[instanceId\]/page.tsx:98](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/[instanceId]/page.tsx>) ·
[\[instanceId\]/page.tsx:138](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/[instanceId]/page.tsx>) ·
[workflows/actions.ts:373](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[workflows/actions.ts:419](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>) ·
[workflows/actions.ts:481](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/actions.ts>)

### N45

**Formularvorlage mit Jahresabschluss-Kampagne: Löschen scheitert mit irreführender Meldung.**

Workflows, Anforderungen und n8n. Nachgestellt.

Eine Formularvorlage mit einer noch nicht verteilten Jahresabschluss-Kampagne lässt sich nicht
löschen, und die Meldung „Referenz auf nicht existierenden Datensatz.“ beschreibt das Gegenteil der
Ursache. Die Vorprüfung zählt nur Einreichungen, nicht Kampagnen. Da Kampagnen nicht löschbar sind,
bleibt nur das Deaktivieren.

**Nachweis.**

Echte Actions mit Admin-Sitzung: createCampaignAction {ok:true}, danach deleteFormTemplateAction
{ok:false, „Referenz auf nicht existierenden Datensatz.“}, Log 23503
year_end_campaign_template_id_fkey. Gegenprobe ohne Kampagne: {ok:true}. Suche nach
yearEndCampaign.delete/.update in apps und packages/db/src: nur Anlegen, kein Löschen im
Produktivcode.

**Behebung.** In deleteFormTemplateAction auch Kampagnen zählen und mit Hinweis auf Deaktivieren
abweisen; Test mit einer Kampagne ohne Einreichungen.

**Stellen.** [forms/actions.ts:119](<../../../apps/web/src/app/staff/(protected)/forms/actions.ts>) ·
[year-end/actions.ts:58](<../../../apps/web/src/app/staff/(protected)/year-end/actions.ts>) ·
[to-action-error.ts:38](../../../apps/web/src/server/actions/to-action-error.ts)

### N46

**n8n-Verbindungsprüfung: NUL-Zeichen in einer Fehlerantwort beendet den Lauf für alle folgenden
Routen.**

Workflows, Anforderungen und n8n. Nachgestellt.

Enthält die Fehlerantwort eines n8n-Ziels ein NUL-Zeichen, scheitert das Speichern des
Prüfergebnisses und der Lauf endet. Die Ergebnisse aller folgenden Routen, auch anderer Kanzleien,
bleiben auf dem alten Stand, solange das Ziel so antwortet.

**Nachweis.**

Antwortet ein n8n-Ziel mit einem HTTP-Fehler und enthält der Antworttext ein NUL-Zeichen, übernimmt
webhookVerificationError (packages/n8n-shared/src/probe.ts:54-61) den Text ungefiltert in die
Meldung. Das Speichern scheitert dann mit `22021 invalid byte sequence for encoding "UTF8": 0x00`.
Weil die Schleife ab Z. 205 keinen Fang hat, bricht der Lauf ab, und die Prüfergebnisse aller
folgenden Routen, auch anderer Tenants, bleiben auf dem alten Stand. Das wiederholt sich, solange
das Ziel so antwortet. Nachgestellt mit den echten Funktionen findN8nProbeTargets, pingN8nRoute,
recordN8nProbeResult und runN8nConnectionProbe gegen eine eigene Datenbank, nur die HTTP-Antwort war
ersetzt: ohne NUL probed 2, mit NUL Ausnahme und unveränderter Prüfzeitpunkt beider Routen. Die
Schleife ohne Fang ist in N11 bereits genannt; neu ist der konkrete, dauerhaft wiederkehrende
Auslöser. Verwandt mit N97 und M60 (NUL-Zeichen aus fremden Quellen). Niedrig, weil eine solche
Antwort selten ist und nur die Statusanzeige der Verbindungen betroffen ist.

**Behebung.** NUL-Zeichen aus der Fehlermeldung entfernen und Fehler je Route abfangen; Test mit
einer NUL-Antwort und einer zweiten Route.

**Stellen.** [n8n-connection-probe.ts:217](../../../apps/worker/src/jobs/n8n-connection-probe.ts) ·
[probe.ts:54](../../../packages/n8n-shared/src/probe.ts)

### N47

**Reine HTML-Mails erscheinen leer, lange Mails werden ohne Hinweis gekürzt.**

Dokumente und E-Mail. Nachgestellt.

Mails, die nur aus HTML bestehen, erscheinen im Kanzleipostfach ohne Text, und lange Texte werden
bei 20.000 Zeichen kommentarlos abgeschnitten. Die Umwandlung von HTML in Text ist abgeschaltet,
einen Hinweis zeigt die Oberfläche nicht.

**Nachweis.**

Echter Abruf: Eine reine HTML-Mail wird COMPLETE mit leerem bodyText gespeichert; ein Text mit
30.000 Zeichen wird ohne Hinweis auf 20.000 gekürzt. imap.ts:404 „skipHtmlToText: true“, imap.ts:245
'(parsed.text ?? `''`).slice(0, 20000)'. Die Postfachseite zeigt nur bodyText.

**Behebung.** HTML begrenzt in Text umwandeln oder „nur HTML, bitte im Mailprogramm öffnen“ anzeigen
und Kürzungen kennzeichnen; Test mit reiner HTML-Mail und überlangem Text.

**Stellen.** [imap.ts:404](../../../packages/mail/src/imap.ts) ·
[imap.ts:245](../../../packages/mail/src/imap.ts) ·
[mailbox/page.tsx:220](<../../../apps/web/src/app/staff/(protected)/mailbox/page.tsx>) ·
[MAIL-INBOX-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/mail-inbox-001-bestaetigte-ablage.md)

### N48

**DATEV-Belegexport: Zeitraum in UTC, negative Beträge als Text, Manifest nennt eine nicht
vorhandene Audit-Aktion.**

Dokumente und E-Mail. Nachgestellt.

Der DATEV-Belegexport zieht die Zeitraumgrenzen in UTC, schreibt das Datum im Index aber in
Kanzleizeit; Belege um Mitternacht am Jahreswechsel landen im falschen Zeitraum. Außerdem sind
negative Beträge als Text mit Apostroph ausgegeben, und das Manifest nennt eine Protokollaktion, die
es so nicht gibt.

**Nachweis.**

Export für 2025 über die echte Route: Ein Beleg mit createdAt 2025-12-31T23:30Z ist enthalten, steht
im Index aber mit 1.1.2026. Ein Beleg mit 2024-12-31T23:30Z (in Berlin 1.1.2025) fehlt. Der
Stornobetrag erscheint als '-119 mit führendem Apostroph und ohne Nachkommastellen. Das Manifest
verweist auf audit_log.action = document.commit, geschrieben werden document.upload und
document.version.add.

**Behebung.** Grenzen über den Berliner Tagesbeginn bilden, Beträge mit zwei Nachkommastellen und
ohne Formelschutz ausgeben und die Aktionsnamen im Manifest berichtigen; Test mit Uhrzeit 23:30 UTC
am 31.12. und Stornorechnung.

**Stellen.**
[datev-belege-export/route.ts:113](../../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts) ·
[datev-belege-export/route.ts:315](../../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts) ·
[datev-belege-export/route.ts:392](../../../apps/web/src/app/api/staff/clients/[id]/datev-belege-export/route.ts)

### N49

**Abgelehnte IMAP-Anmeldung wird nicht erkannt: Microsoft-Postfach pausiert nie, falsches Passwort
wird alle fünf Minuten wiederholt.**

Dokumente und E-Mail. Nachgestellt.

Nach einer Passwortänderung meldet sich der Postfachabruf alle fünf Minuten mit dem alten Kennwort
an, ohne das Postfach anzuhalten oder die falschen Zugangsdaten zu benennen. Das kann beim Anbieter
eine Kontosperre auslösen. Ursache: mailboxErrorState prüft nur den Meldungstext und nicht das Feld
authenticationFailed.

**Nachweis.**

Der Testserver beantwortet LOGIN mit NO \[AUTHENTICATIONFAILED\]: vier Läufe ergeben vier
Anmeldeversuche, enabled bleibt true, gemeldet wird nur der allgemeine Sammeltext. mailboxErrorState
wertet nur error.message aus, imapflow setzt dagegen das Feld authenticationFailed. Den
Microsoft-365-Teil habe ich nur gelesen: imapflow meldet dort „Command failed“ (imap-flow.js:1140),
worauf der Ausdruck in imap.ts nicht passt.

**Behebung.** error.authenticationFailed auswerten, das Postfach wie bei Microsoft anhalten und
„Zugangsdaten prüfen“ anzeigen; Test mit abgelehnter Anmeldung für beide Anbieterarten.

**Stellen.** [imap.ts:454](../../../packages/mail/src/imap.ts) ·
[MAIL-INBOX-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/mail-inbox-001-bestaetigte-ablage.md)

### N50

**Ein hängengebliebener Versandauftrag ohne Vorgang stoppt die Mail-Outbox aller Kanzleien.**

Dokumente und E-Mail. Nachgestellt. Teilweise bestätigt.

Scheitert der interne Hinweis zu einer einzigen hängengebliebenen Mail, bricht der ganze Versandlauf
ab und keine weitere Mail geht hinaus, weil escalateStrandedSending Fehler nicht je Zeile abfängt.
Die Blockade ist nachgestellt, der nötige Auslöser (gelöschter Bezug innerhalb von 30 Minuten) aber
praktisch kaum zu erwarten.

**Nachweis.**

Hängengebliebene SENDING-Zeile mit nicht mehr vorhandenem Bezug plus normaler Auftrag: Beide Läufe
brechen mit einem Fremdschlüsselfehler aus notification.createMany ab, die Zeilen bleiben SENDING
und QUEUED mit attemptCount 0. Einschränkung: Der Auslöser ist im Betrieb kaum erreichbar. Gelöscht
werden Bezüge nur bei der manuellen Mandanten-Anonymisierung (anonymize-client-data.ts:125, 146)
oder nach mindestens sechs Jahren (dsgvo-retention.ts:347), und das müsste vor der
30-Minuten-Eskalation geschehen.

**Behebung.** Eskalation je Zeile absichern und protokollieren, danach normal weiterversenden; Test
mit einer defekten SENDING-Zeile und einem normalen Auftrag.

**Stellen.** [mail-outbox.ts:233](../../../apps/worker/src/jobs/mail-outbox.ts) ·
[notification.ts:275](../../../packages/db/src/notification.ts) ·
[MAIL-OUTBOX-001](../../fachkatalog/regeln/mandat-und-zugriff/mail-outbox-001-mandantenmail-zustellung.md)

### N51

**Lange Titel verlieren im ZIP-Download die Dateiendung.**

Dokumente und E-Mail. Nachgestellt.

Im Sammeldownload verlieren Dokumente mit Titeln ab etwa 97 Zeichen die Dateiendung, weil der
ZIP-Name erst nach dem Anhängen der Endung auf 100 Zeichen gekürzt wird.

**Nachweis.**

createZipEntryPathAllocator mit einem 116 Zeichen langen Namen samt .pdf liefert „Schreiben an das
Finanzamt wegen Aussetzung der Vollziehung zum Einkommensteuerbescheid und Folgebes“ ohne Endung,
beim zweiten gleichen Namen „…\_1“ ebenfalls ohne Endung. zip.ts:626 kürzt den ganzen Namen auf 100
Zeichen. Titel dürfen bis 500 Zeichen lang sein (documents/commit/route.ts:71). Der DATEV-Export
kürzt den Titel vor dem Anhängen der Endung und ist nicht betroffen.

**Behebung.** Nur den Namensteil kürzen und die Endung erhalten; Test mit einem Titel über 100
Zeichen, auch bei Namensgleichheit.

**Stellen.** [zip.ts:626](../../../apps/web/src/server/export/zip.ts) ·
[zip.ts:646](../../../apps/web/src/server/export/zip.ts)

### N52

**Höherstufung nach GoBD schützt nur die neueste Version, ältere bleiben ohne Sperre.**

Dokumente und E-Mail. Nachgestellt. Teilweise bestätigt.

Wird ein Dokument mit mehreren Versionen nachträglich als GoBD-Beleg eingestuft, erhält nur die
neueste Version den Löschschutz; ältere bleiben ungeschützt. Die Fachregel führt das als offene
Frage, das Handbuch verspricht den Schutz aber ohne diese Einschränkung.

**Nachweis.**

Echte retagDocument gegen PostgreSQL (Speicher als Attrappe), Dokument mit zwei ungeschützten
Versionen auf GOBD_INVOICE umklassifiziert: Ergebnis ok, Version 2 ist unveränderbar und neu
abgelegt, Version 1 bleibt immutable=false am alten Speicherort. Entkräftend: Die Regel nennt diese
Grenze ausdrücklich („Die Historie eines ungeschützten Dokuments wird beim ersten Retagging nicht
zwingend als eigene alte Dokumentversion konserviert“) und führt sie als offene Fachfrage. Das
Handbuch (dokumente.md, Abschnitt 1) sagt für GoBD-Dokumente dagegen ohne Einschränkung zu, dass
Versionen von niemandem löschbar sind.

**Behebung.** Bis zur Entscheidung das Handbuch einschränken; sollen ältere Fassungen mitgeschützt
werden, alle Versionen beim Umklassifizieren sichern und mit einem Zwei-Versionen-Test belegen.

**Zu entscheiden.** Müssen bei einer Höherstufung auch die älteren, bisher ungeschützten Fassungen
gesichert werden?

**Stellen.** [retag.ts:172](../../../apps/web/src/server/documents/retag.ts) ·
[retag.ts:198](../../../apps/web/src/server/documents/retag.ts) ·
[DOC-VERSION-IMMUTABILITY-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/doc-version-immutability-001-geschuetzte-versionen.md)

### N53

**Excel-Vorschau: Datumsbasis 1904 ignoriert und altes DM-Zahlenformat als Datum gelesen.**

Dokumente und E-Mail. Nachgestellt.

Die Excel-Vorschau zeigt Datumswerte aus Mappen mit 1904-Datumsbasis 1462 Tage zu früh, weil
date1904 nicht ausgewertet wird. Beträge im alten DM-Buchhaltungsformat (\_D_M\_) erscheinen als
Datum, weil die Formaterkennung die Platzhalter \_x und \*x nicht entfernt.

**Nachweis.**

Eigene Mappen mit readXlsx: Serienwert 44561 ergibt mit und ohne &lt;workbookPr date1904="1"/>
2021-12-31, Soll bei 1904-Basis 2026-01-01. Betrag 1500.5 mit Format „\_-\* #,##0.00\\ \_D_M\_-;...“
→ 1904-02-08T12:00Z; dasselbe Format mit \_€ und das Format „„DM““ in Anführungszeichen liefern
korrekt 1500.5. Kein Vorkommen von „1904“ in Code und Doku. Der Leser wird außer in der Vorschau
auch in server/bwa/datev-parser.ts:123 genutzt; einen Fehlerfall dort habe ich nicht geprüft.

**Behebung.** date1904 aus xl/workbook.xml lesen und 1462 Tage addieren, FORMAT_LITERAL um `_.` und
`\*.` erweitern; beide Fälle in read-xlsx.test.ts aufnehmen.

**Stellen.** [read-xlsx.ts:442](../../../packages/lesedienst/src/xlsx/read-xlsx.ts) ·
[read-xlsx.ts:218](../../../packages/lesedienst/src/xlsx/read-xlsx.ts) ·
[read-xlsx.ts:424](../../../packages/lesedienst/src/xlsx/read-xlsx.ts)

### N54

**Vorschau-Auge für Textdateien öffnet nur „Keine Inline-Vorschau“.**

Dokumente und E-Mail. Nachgestellt.

Bei Textdateien (etwa als Ticket-Anhang) wird ein Vorschau-Auge angeboten, der Dialog zeigt aber nur
„Keine Inline-Vorschau für text/plain“. Ursache: canPreviewInline meldet text/plain als darstellbar,
der Vorschaudialog hat dafür keinen Zweig. Der Kommentar an derselben Stelle nennt genau das als
unerwünscht.

**Nachweis.**

canPreviewInline(„text/plain“,„notiz.txt“) = true; echter DocumentPreviewModal mit
preview-url-Antwort text/plain zeigt „Keine Inline-Vorschau für text/plain. Herunterladen“.
Einschränkung zur Meldung: canPreviewInline steuert das Auge nur in DocumentActions (Ticket-Anhänge,
Rechnungen). Dokumentdetailseite, Portal-Dokumentliste und Dokument-Explorer bieten die Vorschau
ohne diese Prüfung für jeden Typ an. document-preview-inline.test.ts:9 schreibt nur den Rückgabewert
fest; der Server liefert text/plain ausdrücklich inline aus.

**Behebung.** Im Dialog einen Zweig für text/plain ergänzen (Inhalt als Textknoten in &lt;pre>) und
die Darstellung testen, oder text/plain aus canPreviewInline und dem Test entfernen.

**Stellen.**
[document-preview-kind.ts:25](../../../apps/web/src/components/document-preview-kind.ts) ·
[document-preview.tsx:161](../../../apps/web/src/components/document-preview.tsx) ·
[document-actions.tsx:32](../../../apps/web/src/components/document-actions.tsx) ·
[ticket-context.tsx:101](<../../../apps/web/src/app/staff/(protected)/reminders/[id]/ticket-context.tsx>)

### N55

**Prüfen und Schreiben ohne Sperre: gegenseitiges Verschieben erzeugt einen Ordnerzyklus,
Doppelstart zwei laufende Timer.**

Dokumente und E-Mail. Nachgestellt. Teilweise bestätigt.

Verschieben zwei Personen gleichzeitig zwei Ordner in einen Unterordner des jeweils anderen,
entsteht ein Zyklus, und beide Ordner sind von der Wurzel aus nicht mehr erreichbar. Wird ein
Zielordner während des Verschiebens gelöscht, verschwindet der verschobene Ordner samt Unterordnern;
die Dokumente bleiben ohne Ordner erhalten. Zwei gleichzeitige Timer-Starts derselben Person ergeben
zwei laufende Zeiteinträge.

**Nachweis.**

Echte Server Actions parallel gegen eigene DB. Der gemeldete Ablauf A nach B und B nach A erzeugt
KEINEN Zyklus: 6 von 6 Läufen verhindert (1x `Zielordner liegt im eigenen Unterbaum.`, 5x
Deadlock-Abbruch 40P01, Meldung `Datenbankfehler.`). moveDocumentItemsAction sperrt die bewegten
Ordner (lockFolderRows, Z. 366) und das Ziel (FOR KEY SHARE, Z. 377); die SQL-Nachstellung des
Erstprüfers ließ das aus. Liegen die Ziele in Unterordnern des jeweils anderen (A nach B1, B nach
A1), entsteht der Zyklus in 6 von 6 Läufen, beide Aktionen melden Erfolg. Die nur abgeleitete
Nebenstelle ist jetzt belegt: Wird der Zielordner gelöscht, während M dorthin verschoben wird,
melden beide Erfolg; M und Unterordner M1 sind gelöscht, das Dokument darin bleibt ohne Ordner
erhalten. Dafür habe ich das Zeitfenster per gehaltener Audit-Sperre verlängert. Timer: 10 von 10
parallelen Doppelstarts ergaben zwei laufende Einträge, Stopp beendete nur einen; der nächste Start
räumt den zweiten auf.

**Behebung.** Ordneränderungen je Mandant bzw. Tenant mit einer Advisory-Sperre serialisieren und
für time_entry einen partiellen Unique-Index auf (staff_id) bei ended_at IS NULL anlegen; DB-Tests
für die drei parallelen Abläufe.

**Stellen.**
[folder-actions.ts:236](<../../../apps/web/src/app/staff/(protected)/documents/folder-actions.ts>) ·
[folder-actions.ts:173](<../../../apps/web/src/app/staff/(protected)/documents/folder-actions.ts>) ·
[time/actions.ts:48](<../../../apps/web/src/app/staff/(protected)/time/actions.ts>)

### N56

**Aufruf eines Wissensartikels ändert dessen „Aktualisiert“-Datum und die Sortierung.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Schon das Ansehen eines Wissensartikels setzt sein Datum „Aktualisiert“ auf heute und schiebt ihn an
den Anfang der Liste, weil der Aufrufzähler über ein Prisma-Update mit @updatedAt läuft. Wie alt der
Inhalt ist, lässt sich danach nicht mehr erkennen.

**Nachweis.**

Artikel „Alt“ mit updated_at 2025-01-01: „Z7 Liste vorher \[Frisch, Kassenfuehrung, Alt\]“, nach
einem Seitenaufruf „updatedAt 2026-12-21T22:01:18.766Z, viewCount 1, Liste nachher \[Alt, Frisch,
Kassenfuehrung\]“. Ursache kbArticle.update mit @updatedAt; keine DB- oder Schema-Gegenmaßnahme.

**Behebung.** Zähler per $executeRaw nur auf view_count erhöhen und testen, dass updatedAt nach dem
Aufruf unverändert ist.

**Stellen.**
[\[id\]/page.tsx:47](<../../../apps/web/src/app/staff/(protected)/knowledge/[id]/page.tsx>) ·
[knowledge/page.tsx:38](<../../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>) ·
[knowledge/page.tsx:188](<../../../apps/web/src/app/staff/(protected)/knowledge/page.tsx>)

### N57

**Rechercheergebnis: Einreichen ohne Prüfung von Zuständigkeit und Archivstand.**

Recherche, Subsumtion und Wissen. Nachgestellt. Teilweise bestätigt.

submitResearchResultAction prüft weder die Zuweisung noch den Erledigt-Stand der Wiedervorlage noch
die Archivierung der Analyse. Nachweisbar lässt sich zu einer erledigten Wiedervorlage ein weiteres
Ergebnis und zu einer archivierten Analyse ein nachträgliches Ergebnis einreichen; Letzteres führt
RISK-ARCHIVE-SNAPSHOT-001 als offene Frage. Das Einreichen durch Unbeteiligte zu Aufträgen anderer
scheitert derzeit noch an einem RLS-Fehler der Benachrichtigung und würde mit dessen Behebung
möglich.

**Nachweis.**

Nicht zugewiesene Person, Auftrag von anderer Person angelegt: „{ok:false, Datenbankfehler.}
Ergebnisse 0 erledigt false“ (RLS-Fehler beim Anlegen der Benachrichtigung, Rollback). Selbst
angelegter Auftrag: „{ok:true} Ergebnisse 1 erledigt true“, auch bei archivierter Analyse. Zweites
Einreichen auf dieselbe, schon erledigte Wiedervorlage: „{ok:true} Ergebnisse 2“. Entkräftet: Selbst
angelegte Aufträge setzen in der Anwendung Schreibrecht voraus (delegateAction), und mit
Schreibrecht erlaubt decideSubsumtionAction die Recherche ohnehin. Die fehlende Archivsperre für
Folgeobjekte führt RISK-ARCHIVE-SNAPSHOT-001 ausdrücklich als offen.

**Behebung.** Vor dem Anlegen decideSubsumtionAction(..., „recherche“, markingId) und doneAt prüfen;
Tests für nicht zugewiesen und bereits erledigt.

**Zu entscheiden.** Umgang mit Ergebnissen, die nach der Archivierung eingehen (offene Prüffrage der
Regel).

**Stellen.**
[reminders/actions.ts:486](<../../../apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts>) ·
[reminders/actions.ts:511](<../../../apps/web/src/app/staff/(protected)/clients/[id]/reminders/actions.ts>) ·
[subsumtion-rights.ts:39](../../../apps/web/src/lib/subsumtion-rights.ts) ·
[risk-archive-snapshot-001-archivstand.md:243](../../../docs/fachkatalog/regeln/subsumtion-und-tcms/risk-archive-snapshot-001-archivstand.md) ·
[RISK-ARCHIVE-SNAPSHOT-001](../../fachkatalog/regeln/subsumtion-und-tcms/risk-archive-snapshot-001-archivstand.md)

### N58

**Wissensartikel: gleichzeitige Bearbeitung überschreibt still.**

Recherche, Subsumtion und Wissen. Am Code nachgelesen.

Bearbeiten zwei Personen denselben Wissensartikel, überschreibt das spätere Speichern das frühere
ohne Hinweis. Der überschriebene Text steht auch nicht im Audit-Ereignis, das nur Titel und
Veröffentlichungsstatus festhält.

**Nachweis.**

updateArticleAction lädt den Artikel per findUnique und schreibt title/body ohne erwarteten Stand;
in der Datei gibt es weder updatedAt noch eine Revisionsprüfung. Das Audit-Ereignis enthält vorher
nur title und published.

**Behebung.** updatedAt als erwarteten Stand im Formular mitgeben und per updateMany mit diesem
Stand schreiben, bei count 0 zum Neuladen auffordern; Test mit zwei aufeinanderfolgenden
Speicherungen vom selben Stand.

**Stellen.**
[knowledge/actions.ts:207](<../../../apps/web/src/app/staff/(protected)/knowledge/actions.ts>)

### N59

**Mandantenstruktur wird gesperrt, sobald ein verknüpfter Mandant anonymisiert ist.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Wird ein verknüpfter Mandant anonymisiert, lässt sich die Beteiligungsstruktur des anderen Mandanten
weder anzeigen noch neu speichern, auch nicht ohne die Verknüpfung. Das Speichern lädt den Vorstand
und bricht dort ab. Die Regel begründet die Vollsperre nur mit fehlendem Zugriff, nicht mit
Anonymisierung.

**Nachweis.**

Struktur von Mandant A mit verknüpftem Mandanten B gespeichert (ok), B anonymisiert: loadStructureTx
und saveStructureTx (auch ohne B) scheitern beide mit „Verknüpfte Akte nicht verfügbar.“.
saveStructureTx lädt den Vorstand über dieselbe Funktion. Das GwG-Panel fängt den Fehler ohne
Meldung ab.

**Behebung.** Beim Speichern nur Revision und Hash des Vorstands prüfen und anonymisierte
Verknüpfungen beim Laden als neutralen Knoten ausgeben; DB-Test: Struktur speichern, verknüpften
Mandanten anonymisieren, laden und ohne ihn speichern.

**Zu entscheiden.** Wie ein anonymisierter Mandant in bestehenden Strukturversionen erscheinen soll;
der Knotenname bleibt dort derzeit gespeichert, was die Regel als nicht zugesagte Löschung benennt.

**Stellen.**
[mandate-expansion/service.ts:72](../../../apps/web/src/server/mandate-expansion/service.ts) ·
[mandate-expansion/service.ts:118](../../../apps/web/src/server/mandate-expansion/service.ts) ·
[gwg-structure-panel.tsx:34](../../../apps/web/src/components/mandate-expansion/gwg-structure-panel.tsx) ·
[MANDATE-STRUCTURE-001](../../fachkatalog/regeln/mandat-und-zugriff/mandate-structure-001-versionierte-struktur.md)

### N60

**Persönliche Katalog-Kuratierung entfällt bei „Neu analysieren“ und KI-Vertiefung.**

Recherche, Subsumtion und Wissen. Am Code nachgelesen.

Die Erstanalyse übergibt die auslösende Person, damit deren persönliche Katalog-Kuratierung greift.
„Neu analysieren“ und die KI-Vertiefung im Worker lassen diese Angabe weg und laufen daher ohne
persönliche Kuratierung.

**Nachweis.**

run-analysis.ts übergibt nutzer: input.staffId mit dem Kommentar „personal-scoped
Katalog-Kuratierung greift“. reanalyze.ts ruft c.analyse({ text, mitLLM: false }) und der Worker
client.analyse({ text, mitLLM: true, optionen }) ohne nutzer auf. Die Wirkung in der Engine wurde
nicht ausgeführt.

**Behebung.** nutzer in reanalyze.ts aus ctx.actorId und im Worker aus dem Job übergeben; Test, dass
alle drei Aufrufe dieselbe Person an analyse() weiterreichen.

**Stellen.** [reanalyze.ts:40](../../../apps/web/src/server/risk/reanalyze.ts) ·
[risk-analyse-llm.ts:145](../../../apps/worker/src/jobs/risk-analyse-llm.ts) ·
[run-analysis.ts:50](../../../apps/web/src/server/risk/run-analysis.ts)

### N61

**Word-Import der Subsumtion löst HTML-Entitäten doppelt auf; die Korrektur gibt es nur im
RSS-Paket.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Der Word-Import der Subsumtion löst HTML-Entitäten doppelt auf: Steht im Dokument sichtbar
„&amp;lt;Betrag&amp;gt;“, kommt „&lt;Betrag>“ an. Eine ungültige Zeichenreferenz im Text lässt die
Aufbereitung mit einem RangeError abbrechen. Die korrigierte Fassung gibt es bereits im RSS-Paket.

**Nachweis.**

htmlToText(„&lt;p>&amp;amp;lt;Betrag&amp;amp;gt; &amp;amp;amp; Co&lt;/p>“) ergibt „&lt;Betrag>
&amp;amp; Co“; mit „&amp;amp;#9999999999;“ kommt „RangeError: Invalid code point 9999999999“.
extract-text.ts löst &amp;amp; vor &amp;lt;/&amp;gt; und den Zahlencodes auf,
packages/rss/src/index.ts tut das bewusst zuletzt und sichert ungültige Codes ab. Den vollen Import
über eine Word-Datei habe ich nicht ausgeführt. Der Text ist laut Dateikopf nur eine Vorlage, die
der Berater bearbeitet.

**Behebung.** Die Dekodierung aus @taxtronik/rss als gemeinsame Hilfsfunktion nutzen und Tests für
doppelt maskierten Text und ungültige Zeichencodes ergänzen.

**Stellen.** [extract-text.ts:118](../../../apps/web/src/server/risk/extract-text.ts) ·
[src/index.ts:60](../../../packages/rss/src/index.ts)

### N62

**Export einer großen Teilauswahl von Markierungen scheitert an der URL-Länge.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Beim Export einer Teilauswahl ab etwa 400 Markierungen lehnt der Server die Anfrage mit 431 ab,
bevor die Route läuft; der Export aller Markierungen funktioniert. Ursache: Jede ausgewählte UUID
steht in der GET-Adresse, Node nimmt höchstens 16 KB Kopfdaten an, die Route rechnet dagegen mit bis
zu 1000 IDs.

**Nachweis.**

Eigener Node-Server (v24.15.0, maxHeaderSize 16384) mit der echten Pfadform: 436 IDs → 200, 445 →
431, 1000 → 431; mit 1500 Byte Cookie schon 400 IDs → 431. Next startet den Server mit
http.createServer(requestListener) ohne eigene Grenze
(next/dist/server/lib/start-server.js:229-232); in infra, scripts und apps/web ist keine angehobene
Grenze gesetzt. Die Route rechnet mit bis zu 1000 IDs (.slice(0, 1000)). Nicht im laufenden Stack
und nicht hinter nginx geprüft; die nginx-Vorlage setzt large_client_header_buffers nicht, dort
dürfte die Grenze früher liegen.

**Behebung.** Auswahl per POST senden (oder bei großer Auswahl nur die abgewählten IDs übertragen)
und mit 1000 IDs testen.

**Stellen.**
[export-panel.tsx:127](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/export-panel.tsx>) ·
[export/route.ts:110](../../../apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route.ts)

### N63

**Gewählte Farbe einer eigenen Markierung hat keine Wirkung.**

Recherche, Subsumtion und Wissen. Nachgestellt.

Die beim Anlegen einer eigenen Markierung gewählte Farbe wird gespeichert, hat aber keine Wirkung:
Die Markierung erscheint immer in der Standardfarbe für eigene Markierungen. Ursache: markColor
wertet nur „streitig“ und die Herkunft aus.

**Nachweis.**

Echter Workspace mit Markierung farbe=„#10b981“, herkunft BERATER: markColor liefert „#14b8a6“, im
Editor-DOM steht rgb(20, 184, 166), das gewählte Grün kommt nicht vor. Suche nach „farbe“ in
subsumtion/ und server/risk: nur Formular, Schema, Speichern, Laden (page.tsx:225) und Typ, keine
Darstellung. Kein Kommentar begründet das.

**Behebung.** m.farbe in markColor bei eigenen Markierungen berücksichtigen (streitig weiterhin
zuerst) oder die Farbauswahl entfernen; Fall in marking-style.test.ts ergänzen.

**Zu entscheiden.** Soll die eigene Farbe die Herkunftsfarbe übersteuern (Legende) oder die Auswahl
entfallen?

**Stellen.**
[marking-style.ts:35](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-style.ts>) ·
[new-marking-panel.tsx:18](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx>)

### N64

**Lange Kommentare mit Zeilenumbrüchen: Kanzlei schneidet das Ende still ab, Portal weist ab.**

Tax-CMS. Nachgestellt.

Lange Kommentare mit Zeilenumbrüchen werden bei der Übertragung länger, weil aus jedem Umbruch zwei
Zeichen werden. Nahe der Grenze von 4000 Zeichen kürzt die Kanzleiseite das Ende ohne Hinweis,
während das Portal eine im Feld zugelassene Eingabe abweist.

**Nachweis.**

Eigener Lauf: Text mit 3998 Zeichen und 40 Umbrüchen hat nach der Multipart-Übertragung
(Node-Implementierung, kein Browser) 4038 Zeichen; die Portal-Aktion antwortet mit VALIDATION_ERROR
„Höchstens 4.000 Zeichen.“ Kanzleiseite gelesen: `tcmsKuerzen(text(formData, feld).trim(), max)`
ohne Meldung, obwohl der Kommentar darüber „nie still geändert“ sagt.

**Behebung.** Zeilenumbrüche vor der Längenprüfung in beiden Parsern auf ein Zeichen
vereinheitlichen und zu langen Text auf der Kanzleiseite als Feldfehler melden; Test mit Umbrüchen
an der Grenze.

**Stellen.** [formular.ts:50](../../../apps/web/src/server/tcms/durchfuehrung/formular.ts) ·
[\[id\]/actions.ts:62](<../../../apps/web/src/app/portal/(protected)/tcms/aufgaben/[id]/actions.ts>) ·
[aufgabe.ts:29](../../../apps/web/src/server/tcms/portal/aufgabe.ts)

### N65

**Schreibzugriff mit 5xx: Oberfläche rät zum Wiederholen, obwohl der Ausgang offen ist.**

Tax-CMS. Nachgestellt. Teilweise bestätigt.

Bei einer 5xx-Antwort auf einen Schreibzugriff rät die Oberfläche zum Wiederholen, obwohl der Code
denselben Fall beim Nachweis als offenen Ausgang behandelt. Leitfaden und Test legen diesen Text
fest, die Regel TCMS-DIENST-001 verlangt dagegen den Hinweis auf den offenen Ausgang. Beim Upload
behauptet der Text auch nach einem Zeitlimit, die Datei sei nicht angehängt.

**Nachweis.**

Eigener Aufruf: STATUS 504 ergibt eindeutigAbgelehnt=false, der Text lautet aber „derzeit nicht
erreichbar. Bitte versuchen Sie es in einigen Minuten erneut.“ Beim Upload mit ZEITLIMIT: „… nicht
als Nachweis angehängt. … prüfen Sie, ob die Änderung übernommen wurde.“ Einschränkung: Für 5xx ist
„nicht erreichbar“ im Leitfaden (tcms-oberflaechen.md:285) und in zustand.test.ts bewusst
festgelegt. Dem widerspricht TCMS-DIENST-001 („bei Schreibzugriffen ohne verlässliche Antwort“
Hinweis auf offenen Ausgang). Doppelte Einträge sind nicht nachgewiesen.

**Behebung.** Nach Klärung 5xx bei Schreibzugriffen wie ein Zeitlimit behandeln, den Upload-Text bei
offenem Ausgang neutral fassen und Regel, Leitfaden und zustand.test.ts angleichen.

**Zu entscheiden.** Gilt eine 5xx-Antwort auf einen Schreibzugriff als offener Ausgang (Regel) oder
als „nicht erreichbar, erneut versuchen“ (Leitfaden und Test)?

**Stellen.** [zustand.ts:378](../../../apps/web/src/server/tcms/zustand.ts) ·
[nachweis-aktion.ts:409](../../../apps/web/src/server/tcms/durchfuehrung/nachweis-aktion.ts) ·
[tcms-oberflaechen.md:285](../../../docs/development/tcms-oberflaechen.md) ·
[zustand.test.ts:264](../../../apps/web/src/server/tcms/__tests__/zustand.test.ts) ·
[TCMS-DIENST-001](../../fachkatalog/regeln/subsumtion-und-tcms/tcms-dienst-001-werkzeug.md)

### N66

**Hashketten-Prüfung beginnt bei „erneut starten“ immer wieder von vorn.**

Tax-CMS. Nachgestellt.

Überschreitet die Prüfung der Hashkette das Zeitbudget, fordert die Meldung zum erneuten Start auf,
der aber wieder beim ersten Eintrag beginnt. Bei einer so langen Kette erreicht die Oberfläche die
späteren Einträge nie, weil die Fortsetzungsposition nicht zurückgegeben wird.

**Nachweis.**

Eigener Lauf mit Attrappe (20 s je Aufruf): 1. Start sendet \[{}, {ab:1000}, {ab:2000}\] und meldet
„Prüfung nach 3000 Einträgen nicht abgeschlossen. Bitte erneut starten.“; der 2. Start sendet
dieselben drei Aufrufe ab Anfang. `let ab` lebt nur im Aufruf, `_vorher` und `_formData` sind
ungenutzt. Ab welcher Kettenlänge das real eintritt, ist nicht gemessen.

**Behebung.** Fortsetzungsposition und bisherige Zahl im Ergebnis zurückgeben und beim nächsten
Start aus dem vorherigen Zustand übernehmen; Test mit zwei Starts.

**Stellen.**
[audit/actions.ts:39](<../../../apps/web/src/app/staff/(protected)/tcms/audit/actions.ts>)

### N67

**Portal-Meldung: erneutes Absenden nach automatischer Klärung erzeugt doppelte Anlagen und eine
falsche „ungeklärte Anlage“.**

Tax-CMS. Nachgestellt.

Nach einer Portalmeldung mit Anhang und unklarem Ausgang fordern Hinweistext und Anwenderdoku zum
erneuten Absenden auf. Ist die Meldung inzwischen geklärt, endet das erneute Absenden mit einem
Konflikt statt mit der vorhandenen Vorgangsnummer und hinterlässt der Kanzlei eine zusätzliche
ungeklärte Anlage. Ursache: neuBeginnenTx berücksichtigt nur offene Anhänge ohne Ereignis-ID und
erkennt den schon geklärten Vorgang nicht.

**Nachweis.**

Eigener DB-Test (App-Rolle, nachgebildeter Dienst), Meldung mit Anhang. Sowohl bei verlorener
Antwort nach der Anlage als auch bei Fehler vor der Anlage: 1. Absenden „offen“, Klärung „angenommen
2026-T-0401“, 2. Absenden „TcmsKonflikt IDEMPOTENZ_ABWEICHUNG“, 3. Absenden „abgelaufen“. Danach
bestehen zwei Anhangsreferenzen (eine ohne Ereignis-ID und nicht freigegeben) und eine zusätzliche
ungeklärte Anlage, aber nur ein Ereignis. Ohne Anhang liefert das erneute Absenden korrekt dieselbe
Vorgangsnummer. Nur niedrig: Nötig sind Dienststörung, Anhang und erneutes Absenden, obwohl die
Klärungskarte bereits „eingegangen“ und „nicht erneut melden“ anzeigt; keine Daten gehen verloren,
ein Administrator kann die Anlage zuordnen oder freigeben. Echter Dienst und Browserablauf nicht
ausgeführt.

**Behebung.** Vor dem Neubeginn prüfen, ob der Meldevorgang bereits angenommen ist, und dann die
vorhandene Vorgangsnummer zurückgeben; dazu ein DB-Test „offen, geklärt, erneut gesendet“ mit
Anhang.

**Stellen.** [meldevorgang.ts:247](../../../apps/web/src/server/tcms/portal/meldevorgang.ts) ·
[texte.ts:132](../../../apps/web/src/components/tcms/portal/texte.ts) ·
[tax-cms.md:567](../../../docs/anwenderdoku/tax-cms.md) ·
[tax-cms.md:641](../../../docs/anwenderdoku/tax-cms.md) ·
[TCMS-NACHWEIS-001](../../fachkatalog/regeln/subsumtion-und-tcms/tcms-nachweis-001-dokumentbindung.md)

### N68

**§-153-Folgeentscheidung ist nach „Weitere Klärung“ mit der alten Entscheidung vorbelegt.**

Tax-CMS. Nachgestellt.

Nach der Entscheidung „Weitere Klärung“ bleibt das Formular zur § 153-Würdigung mit Auswahl,
Begründung und Datum ausgefüllt, obwohl die Anwenderdoku Optionen ohne Vorauswahl beschreibt. Ein
weiterer Klick sendet dieselbe Entscheidung erneut; nach dem gelesenen Dienstcode entsteht dadurch
eine zweite Wiedervorlage.

**Nachweis.**

Eigener jsdom-Test mit Re-Render: Vor der ersten Entscheidung ist nichts gewählt. Nach „Weitere
Klärung“ bleiben Auswahl, Begründung und Datum stehen, der Knopf ist aktiv; ein zweiter Klick sendet
dieselbe Entscheidung mit bisher=WEITERE_KLAERUNG. Laut Dienstcode (feststellungen.ts:274, nur
gelesen) wird das angenommen und legt eine weitere Wiedervorlage samt Protokolleintrag an.
tax-cms.md:417 beschreibt „vier gleichrangige Optionen ohne Vorauswahl“. Ursache: useState im
P153Block mit zuruecksetzen:false und ohne key.

**Behebung.** P153Block mit einem key aus dem gespeicherten Entscheidungsstand versehen und per
Re-Render-Test prüfen, dass nach „Weitere Klärung“ nichts vorausgewählt ist.

**Stellen.**
[formulare.tsx:1010](../../../apps/web/src/components/tcms/feststellungen/formulare.tsx) ·
[ansicht.tsx:674](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/feststellungen/[fid]/ansicht.tsx>) ·
[tax-cms.md:417](../../../docs/anwenderdoku/tax-cms.md)

### N69

**TCMS-Detailbereiche und Risikofreigabe: Erfolgsmeldung steht beim falschen Objekt oder
verschwindet.**

Tax-CMS. Nachgestellt.

Erfolgsmeldungen zu einem Risiko oder einer Kontrolle bleiben nach dem Wechsel zum nächsten Eintrag
stehen. Umgekehrt verschwindet die Rückmeldung der Sammelfreigabe, einschließlich der übersprungenen
Einträge, sobald die Liste neu geladen ist. Ursache ist Meldungszustand in Komponenten ohne key
beziehungsweise in einer Komponente, die nach der Freigabe nicht mehr gerendert wird.

**Nachweis.**

Eigener jsdom-Test mit echten Seiten: (a) Nach dem Wechsel von Risiko A zu B steht unter B weiter
„Übersteuerung für A beantragt.“, bei Kontrollen ebenso „Zuständigkeiten von A gespeichert.“ unter
B. (b) Nach der Sammelfreigabe wird FreigabeAuswahl beim Neuladen ausgehängt; die Rückmeldung mit
dem Teil „Übersprungen“ ist weg. Den entsprechenden Fall in der Ereignis-Triage habe ich nur
gelesen.

**Behebung.** Detailbereiche mit der ID des gewählten Eintrags als key versehen, die
Freigaberückmeldung oberhalb der bedingt gerenderten Auswahl halten und beides mit Re-Render-Tests
absichern.

**Stellen.** [aktion.tsx:79](../../../apps/web/src/components/tcms/bereich-b/aktion.tsx) ·
[uebersicht.tsx:128](../../../apps/web/src/components/tcms/risiken/uebersicht.tsx) ·
[risiken/page.tsx:272](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/page.tsx>) ·
[kontrollen/page.tsx:256](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/kontrollen/page.tsx>) ·
[risiken/actions.ts:276](<../../../apps/web/src/app/staff/(protected)/clients/[id]/tcms/risiken/actions.ts>)

### N70

**Terminanfrage im Portal: „Diesen Wunsch entfernen“ entfernt immer den letzten Wunsch.**

Formulare und Oberfläche. Nachgestellt.

In der Terminanfrage des Portals entfernt der Papierkorb bei „Wunsch 2“ immer den letzten Wunsch;
der unerwünschte Termin bleibt stehen und wird mitgesendet. Zusätzlich ist die Bestätigung „Anfrage
verschickt“ nach dem Senden nicht zu sehen, weil sie im gerade geschlossenen Formular liegt.

**Nachweis.**

jsdom mit echter AppointmentRequestForm (Datumsfeld durch einfaches input ersetzt): drei Wünsche,
Papierkorb bei Wunsch 2, gesendet slot0=WUNSCH-1, slot1=WUNSCH-2, slot2 fehlt. Zeile 165 verringert
nur slotCount. Nach dem Senden ist „Anfrage verschickt“ nicht im Dokument, weil die Meldung im Block
{open && ...} liegt und setOpen(false) ihn schließt. Herabgestuft: Das falsche Entfernen ist sofort
sichtbar, es gehen keine gespeicherten Daten verloren.

**Behebung.** Die Wünsche als Liste mit stabilen IDs führen und nach ID entfernen, die
Erfolgsmeldung außerhalb des Formulars zeigen; Test: mittleren Wunsch entfernen und FormData prüfen.

**Stellen.**
[request-form.tsx:165](<../../../apps/web/src/app/portal/(protected)/appointments/request-form.tsx>) ·
[request-form.tsx:155](<../../../apps/web/src/app/portal/(protected)/appointments/request-form.tsx>) ·
[request-form.tsx:254](<../../../apps/web/src/app/portal/(protected)/appointments/request-form.tsx>)

### N71

**Anforderungen gesammelt schließen: Auswahl bleibt über Seiten- und Filterwechsel unsichtbar
bestehen.**

Formulare und Oberfläche. Nachgestellt.

Beim gesammelten Schließen von Anforderungen bleibt die Auswahl über Seiten- und Filterwechsel
bestehen, ohne dass Häkchen sie zeigen. Wer auf Seite 2 eine weitere Anforderung anhakt, schließt
die nicht sichtbaren von Seite 1 mit; nur die Anzahl im Dialog weist darauf hin.

**Nachweis.**

jsdom mit echter BulkToolbar: zwei Haken auf Seite 1, Rerender mit den Zeilen von Seite 2: „2
ausgewählt“ bei 0 gesetzten Häkchen; nach einem weiteren Haken gesendet {ids:\[„a1“,„a2“,„b1“\]}.
requests/page.tsx:319 rendert die Leiste ohne key; dass Next die Seite beim Wechsel der
Suchparameter montiert lässt, habe ich an der Filterseite geprüft. Dämpfend: Die Anzahl steht in
Leiste und Bestätigungsdialog, bulk-actions.ts:108 verlangt ADMIN/PARTNER.

**Behebung.** Die BulkToolbar über die schließbaren IDs oder die Suchparameter keyen, sodass ein
Listenwechsel die Auswahl verwirft; Test mit Rerender auf andere IDs.

**Stellen.**
[bulk-toolbar.tsx:20](<../../../apps/web/src/app/staff/(protected)/requests/bulk-toolbar.tsx>) ·
[requests/page.tsx:319](<../../../apps/web/src/app/staff/(protected)/requests/page.tsx>) ·
[requests/page.tsx:253](<../../../apps/web/src/app/staff/(protected)/requests/page.tsx>)

### N72

**Workflow-Schritt zeigt nach einer Übergabe weiter die bisher zuständige Person.**

Formulare und Oberfläche. Nachgestellt.

Nach „Schritt übergeben“ zeigt das Auswahlfeld weiter die bisher zuständige Person, obwohl die neue
gespeichert ist. Auch eine Erledigung durch Kollegen erscheint nach dem Aktualisieren nicht.
Ursache: assignee, done und started werden nur beim ersten Aufbau der Zeile aus den Serverdaten
übernommen.

**Nachweis.**

Mini-Next-App mit echter WorkflowItemRow und echtem HandoverButton samt revalidatePath und
router.refresh, Chromium und Firefox: gespeichert „b“, Auswahlfeld zeigt „a“. jsdom: Nach Rerender
mit doneAt und neuer Zuständigkeit bleibt auch „erledigt“ unverändert. useState übernimmt die Props
nur beim Mount (Zeile 251-253).

**Behebung.** Die Werte aus den Props ableiten und nur während der Aktion per useOptimistic
überlagern; Test: Übergabe auslösen, neu rendern, Anzeige prüfen.

**Stellen.**
[item-row.tsx:251](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[item-row.tsx:347](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/item-row.tsx>) ·
[handover-button.tsx:40](<../../../apps/web/src/app/staff/(protected)/clients/[id]/workflows/handover-button.tsx>)

### N73

**Portalantwort mit Anlage lädt die Datei bei jedem neuen Versuch erneut hoch.**

Formulare und Oberfläche. Nachgestellt.

Gelingt im Portal der Upload einer Anlage, scheitert aber das Speichern der Antwort, lädt jeder
weitere Klick auf „Antwort senden“ die Datei erneut hoch. In der Akte entstehen Dubletten, und das
erste Dokument bleibt ohne Bezug zur Anforderung.

**Nachweis.**

jsdom mit echter PortalResponseForm, erster Speicherversuch der Antwort abgelehnt: zwei Uploads,
gesendete documentId erst d1, dann d2. Im Handler ist documentId eine lokale Variable (Zeile 34) und
geht im Fehlerfall verloren. document-upload-button.tsx nur gelesen: Wirft onUploaded, bleibt die
Datei gewählt und ein weiterer Klick lädt erneut hoch.

**Behebung.** Die documentId zur gewählten Datei merken, beim nächsten Versuch wiederverwenden und
bei Dateiwechsel verwerfen; Test: zwei Versuche, ein Upload.

**Stellen.**
[response-form.tsx:32](<../../../apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx>) ·
[document-upload-button.tsx:121](../../../apps/web/src/components/document-upload-button.tsx)

### N74

**Dashboard-Kacheln zählen gesperrte Mandanten mit, die verlinkten Listen blenden sie aus.**

Formulare und Oberfläche. Nachgestellt.

Die Dashboard-Kacheln für Telefonzettel, Workflows, Mandanten und Dokumente zählen auch Mandanten
mit, auf die die Person keinen Zugriff hat; die verlinkten Listen blenden sie aus. Im Test meldete
die Kachel 99 offene Telefonzettel, die Liste enthielt keinen. Inhalte werden nicht sichtbar, nur
Anzahlen.

**Nachweis.**

Echtes renderWidget für eine Person ohne Sonderrechte bei 99 vertraulichen Mandanten mit je einem
Telefonzettel und einem Workflow. Kacheln: Mandanten 3.007, Offene Telefonzettel 99, Laufende
Workflows 101. Dieselben Zählungen mit dem Zugriffsfilter der Zielseiten: 2.908, 0 und 2.
phone-notes/page.tsx:26 und workflows/page.tsx filtern ausdrücklich. Für Mandanten und Dokumente
nennt die Beschreibung „Anzahl aller Mandanten“ und „Gesamtzahl Dokumente“, dort kann die Gesamtzahl
gewollt sein.

**Behebung.** Telefonzettel mit optionalClientAccessFilter und Workflows mit clientAccessFilter auf
ctx.clientAccess zählen; Test mit vertraulichem Mandanten, der Kachel und Liste vergleicht.

**Zu entscheiden.** Sollen die Kacheln Mandanten und Dokumente die Gesamtzahl der Kanzlei zeigen
oder nur den für die Person sichtbaren Bestand?

**Stellen.** [widgets.tsx:89](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
[widgets.tsx:104](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
[widgets.tsx:62](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
[widgets.tsx:81](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>)

### N75

**Ausweisformular und Start des GwG-Prüfzyklus springen nach einer Ablehnung auf die Ausgangswerte
zurück.**

Formulare und Oberfläche. Nachgestellt. Teilweise bestätigt.

Nach einer abgelehnten Speicherung springen im Ausweisformular Ausweistyp und Person sowie beim
Start eines GwG-Prüfzyklus Einladungshaken und Empfängeranzeige auf die Ausgangswerte zurück. Ein
sofortiger zweiter Klick sendet den Ausweis mit falschem Typ und falscher Person bzw. startet den
Zyklus ohne Einladung; wird der Haken neu gesetzt, zeigt die Auswahl einen anderen Empfänger an, als
gesendet wird. Ursache ist das Zurücksetzen nativer Action-Formulare durch React (wie M80).

**Nachweis.**

Echte Komponenten, Chromium und Firefox gleich. Ausweis: vor dem Speichern REISEPASS/owner:2, nach
abgelehnter Action zeigt das Formular PERSONALAUSWEIS/owner:1, ein unmittelbarer zweiter Klick
sendet genau das. Entkräftet sind aber die genannten Auslöser: Bei einem Datumsfehler muss ein Feld
korrigiert werden, und schon diese Eingabe stellt beide Auswahlfelder wieder auf REISEPASS/owner:2;
bei einem Revisionskonflikt bleibt expectedRevision gleich, der zweite Klick wird erneut abgelehnt.
Falsch gespeichert wird nur nach einer vorübergehenden Ablehnung ohne weitere Eingabe, und „Als
geprüft markieren“ ist ein eigener Schritt, der die gespeicherten Angaben zeigt. Prüfzyklus: erster
Klick sendet sendInvite=on, der zweite nach Ablehnung ohne sendInvite; der Haken ist sichtbar aus.
Setzt man ihn erneut, zeigt die Auswahl „Anna Muster — a@example.test“, gesendet wird b@example.test
(der zuerst gewählte Kontakt). Die übrigen Stellen sind Wiederholungen: ZustaendigkeitFormular =
M77, consent-editor = M79 / M79; Ursache insgesamt wie M80.

**Behebung.** Beide Formulare auf den vorhandenen Submit-Handler ohne Reset (Muster ActionForm)
umstellen und testen, dass nach abgelehnter Action Anzeige und zweite gesendete Formulardaten
unverändert sind.

**Stellen.**
[identity-document-review.tsx:769](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx>) ·
[identity-document-review.tsx:749](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-document-review.tsx>) ·
[start-check-cycle-form.tsx:107](<../../../apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx>) ·
[zustaendigkeit.tsx:49](../../../apps/web/src/components/tcms/kontrollen/zustaendigkeit.tsx) ·
[consent-editor.tsx:26](<../../../apps/web/src/app/staff/(protected)/clients/[id]/privacy/consent-editor.tsx>) ·
[GWG-IDENTIFICATION-EVIDENCE-001](../../fachkatalog/regeln/gwg/gwg-identification-evidence-001-identitaet-und-nachweis.md)

### N76

**Längengrenzen gelten nur im Server-Schema: „Bitte prüfen Sie die markierten Angaben.“ ohne
Markierung oder dauerhaft scheiterndes Zwischenspeichern.**

Formulare und Oberfläche. Nachgestellt. Teilweise bestätigt.

Einige Längengrenzen kennt nur der Server: Wird in der Subsumtion eine Textstelle mit mehr als 200
Zeichen markiert, scheitert das Speichern des vorbelegten Begriffs mit „Bitte prüfen Sie die
markierten Angaben.“, ohne dass ein Feld markiert ist. Im GwG-Onboarding verhindert ein zu langer
Freitext, etwa ein Anteil über 50 Zeichen, das Zwischenspeichern dauerhaft, während die Anzeige nur
einen baldigen neuen Versuch ankündigt.

**Nachweis.**

Echte addManualMarkingAction mit 250 Zeichen Begriff: {ok:false, error:„Bitte prüfen Sie die
markierten Angaben.“, fieldErrors:{begriff:\[„Höchstens 200 Zeichen.“\]}}. NewMarkingPanel belegt
den Begriff mit dem ganzen markierten Text vor, das Feld hat kein maxLength, und angezeigt wird nur
r.error. OnboardingDraftPayloadSchema lehnt einen Anteil mit 60 Zeichen ab (owners.0.sharePercent
too_big), mit „25“ nicht; das Freitextfeld hat kein maxLength (wizard-shared.tsx Field), und
useDraftSync setzt jede Ablehnung ohne Konflikt auf „error“ mit neuem Versuch nach 10 s und dem Text
„wir versuchen es gleich erneut“ (gelesen). Portal-Stammdaten: maxLength 255 für PLZ und Ort, Schema
20 und 100, Meldung nur „Validierungsfehler.“ (gelesen). Gestrichen: Beim Bescheid (reviewNotes)
nennt die Meldung die Grenze, eigener Lauf: „… Höchstens 10.000 Zeichen.“. Nicht belegt:
Rechnungsbeschreibung (Aufruf endete an der Modulsperre) und die einzelnen Grenzen in
research-composer und subsumtion-compose.

**Behebung.** Grenzen als gemeinsame Konstanten in Schema und maxLength verwenden, die
Begriff-Vorbelegung auf 200 Zeichen kürzen, Feldfehler anzeigen und beim Zwischenspeichern
Eingabefehler von Verbindungsfehlern trennen; Tests mit 201 Zeichen Begriff und 51 Zeichen Anteil.

**Stellen.**
[new-marking-panel.tsx:94](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/new-marking-panel.tsx>) ·
[subsumtion/actions.ts:405](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts>) ·
[wizard-shared.tsx:71](../../../apps/web/src/app/gwg-onboarding/wizard-shared.tsx) ·
[person-steps.tsx:671](../../../apps/web/src/app/gwg-onboarding/person-steps.tsx) ·
[draft-sync.tsx](../../../apps/web/src/app/gwg-onboarding/draft-sync.tsx) ·
[draft.ts](../../../apps/web/src/server/gwg-onboarding/draft.ts) ·
[stammdaten/form.tsx](<../../../apps/web/src/app/portal/(protected)/stammdaten/form.tsx>) ·
[stammdaten/actions.ts](<../../../apps/web/src/app/portal/(protected)/stammdaten/actions.ts>)

### N77

**Urlaubsantrag ablehnen: Für den Ablehnungsgrund fehlt das Eingabefeld.**

Formulare und Oberfläche. Am Code nachgelesen. Teilweise bestätigt.

Beim Entscheiden über einen Urlaubsantrag fehlt ein Eingabefeld für die Begründung, obwohl
Speicherung, Benachrichtigung und Anzeige eines Entscheidungsvermerks vorgesehen sind; der Vermerk
bleibt daher immer leer. Derzeit scheitert die Entscheidung ohnehin an H7.

**Nachweis.**

Bestätigt durch Lesen: Beide Formulare (page.tsx:200 und :208) senden nur requestId und approve;
decideVacationAction speichert parsed.data.note || null als decisionNote und als Text der
Benachrichtigung, page.tsx:262 würde den Vermerk anzeigen; weitere Aufrufer der Action gibt es
nicht. Nicht bestätigt ist die beschriebene Folge: Im eigenen Lauf der echten Action mit den
Formularwerten (Entscheidung über den Antrag einer anderen Person, App-Rolle, PostgreSQL) kommt
{ok:false, error:„Datenbankfehler.“} (42501 auf notification), der Antrag bleibt PENDING und es
entsteht keine Benachrichtigung. Das ist der bekannte Befund H7 und verdeckt diesen Punkt derzeit.
FEATURES.md und docs nennen keine Begründungspflicht.

**Behebung.** Beim Ablehnen ein optionales Textfeld „Begründung“ (Name note, gleiche Höchstlänge wie
im Schema) ergänzen und testen, dass decisionNote und Benachrichtigungstext gesetzt sind, nachdem H7
behoben ist.

**Zu entscheiden.** Soll beim Ablehnen eine Begründung angeboten (optional oder Pflicht) oder das
ungenutzte Vermerkfeld samt Anzeige entfernt werden?

**Stellen.**
[absences/page.tsx:208](<../../../apps/web/src/app/staff/(protected)/absences/page.tsx>) ·
[absences/page.tsx:200](<../../../apps/web/src/app/staff/(protected)/absences/page.tsx>) ·
[absences/page.tsx:262](<../../../apps/web/src/app/staff/(protected)/absences/page.tsx>) ·
[absences/actions.ts:171](<../../../apps/web/src/app/staff/(protected)/absences/actions.ts>) ·
[absences/actions.ts:193](<../../../apps/web/src/app/staff/(protected)/absences/actions.ts>)

### N78

**Kennzahl „Antwortrate (90 Tage)“ rechnet über den gesamten Bestand; zwei Abfragen ohne
Verwendung.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Die Kachel „Antwortrate (90 Tage)“ rechnet über alle Anforderungen seit Beginn; im Versuch zeigte
sie 82 % statt 0 %. Der Statuszählung fehlt der Zeitfilter, den die Antwortzeit daneben hat. Zwei
weitere Abfragen der Seite (requestsLast30, timeEntriesMonth) werden berechnet, aber nie angezeigt.

**Nachweis.**

Neun geschlossene Anforderungen von 2025 und zwei offene aus den letzten 90 Tagen, echte
Berichtsseite: „\[„Antwortrate (90 Tage)“,„82 %“,„9 von 11 Anforderungen“\]“; im Zeitraum liegen 2
Anforderungen, beide unbeantwortet, richtig wären 0 %. data.ts:125 groupBy ohne where.
requestsLast30 und timeEntriesMonth kommen laut Suche nur in data.ts vor.

**Behebung.** Für die Quote eine eigene Statuszählung mit createdAt >= ninetyDaysAgo verwenden, die
zwei ungenutzten Abfragen entfernen und mit alten und neuen Anforderungen testen.

**Zu entscheiden.** Ob die Quote auf 90 Tage begrenzt oder die Beschriftung geändert wird und ob
stornierte Anforderungen im Nenner zählen.

**Stellen.** [data.ts:125](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
[reports/page.tsx:73](<../../../apps/web/src/app/staff/(protected)/reports/page.tsx>) ·
[data.ts:135](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>) ·
[data.ts:147](<../../../apps/web/src/app/staff/(protected)/reports/data.ts>)

### N79

**Erneutes Einladen eines Ansprechpartners löscht Telefon und Rolle.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Wer einem vorhandenen Ansprechpartner erneut einen Login-Link schickt, muss das Anlegeformular
benutzen; bleiben Telefon und Rolle leer, werden die gespeicherten Werte ohne Hinweis gelöscht. Der
Audit-Eintrag enthält keinen Vorher-Stand.

**Nachweis.**

Kontakt mit Telefon „030 123“ und Rolle „Prokura“ angelegt, danach dieselbe E-Mail mit leeren
optionalen Feldern erneut eingeladen: Ergebnis {ok:true}, Datenbank danach {phone:null, role:null};
Audit client_contact.update mit before:null und after.phone/role null. actions.ts:47-60 überschreibt
bedingungslos. Eine eigene Aktion „Link erneut senden“ gibt es nicht, requestMagicLink hat nur drei
Aufrufer. Der gleiche Zweig im Onboarding schreibt nur { onboarding: true } ins Audit (gelesen).

**Behebung.** Bei vorhandenem Kontakt leere optionale Felder nicht übernehmen, den Vorher-Stand ins
Audit schreiben (auch im Onboarding) und das mit einem Action-Test für die erneute Einladung
absichern.

**Weiterer Fund zur selben Ursache.** Wiederholung von N79. Ergänzend belegt: Legt jemand einen
Ansprechpartner mit bereits vorhandener E-Mail an, wird auch der Name überschrieben und ein
deaktivierter Kontakt ohne Hinweis wieder aktiviert.
[contacts/actions.ts:45](<../../../apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts>)

**Stellen.**
[contacts/actions.ts:47](<../../../apps/web/src/app/staff/(protected)/clients/[id]/contacts/actions.ts>) ·
[\[id\]/actions.ts:86](<../../../apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts>)

### N80

**Weiterleitung zur Anmeldung verliert die Query-Parameter des Ziels.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Ohne Sitzungscookie leitet der Proxy zur Anmeldung um, übernimmt in returnTo aber nur den Pfad. Nach
der Anmeldung fehlen Filter und Tabs; Links auf /staff/tax-deadlines/group mit den Pflichtangaben
kind und period enden auf „nicht gefunden“.

**Nachweis.**

proxy() direkt aufgerufen: 307 nach
„/staff/login?kind=EST_VZ&period=2026-Q4&returnTo=%2Fstaff%2Ftax-deadlines%2Fgroup“ und
„/portal/login?tab=dateien&returnTo=%2Fportal%2Frequests%2F1“.
safePortalReturnTo(„/portal/requests/1?tab=dateien“) lässt die Query durch, das Ziel dürfte sie also
tragen. group/page.tsx:86 ruft ohne kind und period notFound() auf (gelesen).

**Behebung.** returnTo aus pathname + search bilden, die übrige Query der Anmelde-URL leeren
(Portal-Grenze 500 Zeichen beachten) und den Proxy-Test um einen Pfad mit Query ergänzen.

**Stellen.** [proxy.ts:168](../../../apps/web/src/proxy.ts) ·
[group/page.tsx:86](<../../../apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx>) ·
[materialize.ts:337](../../../packages/tax/src/materialize.ts) ·
[steuertermine.ts:87](../../../apps/web/src/server/fristen/quellen/steuertermine.ts)

### N81

**Nicht entschlüsselbares SMTP-Passwort wird beim Speichern anderer Felder still geleert.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Ist das SMTP-Passwort nach einem Schlüsselwechsel nicht entschlüsselbar, zeigt die Oberfläche keinen
Hinweis. Speichert ein Administrator dann nur ein anderes Feld, überschreibt das den Geheimtext mit
einem leeren Wert; er ist auch mit dem alten Schlüssel nicht mehr aus der Einstellung zu retten. Der
Versand arbeitet danach ohne Passwort, statt mit „nicht entschlüsselbar“ abzubrechen.

**Nachweis.**

Geheimtext in der eigenen Datenbank verfälscht: Die Seite liefert password `''`, saveSmtpAction mit
neuem replyTo und keepPassword=on ergibt {ok:true} und gespeichert „passwordEncrypted“:"".
readSmtpConfig gibt bei Entschlüsselungsfehlern laut Kommentar bewusst leer zurück und loggt nur.
Danach greift die Schutzprüfung in passwordForSend nicht mehr, weil ein leerer Geheimtext als „kein
Passwort“ gilt (gelesen). n8n: readN8nConfig nutzt dieselbe Leseweise, effectiveConnectionSecrets
übernimmt previous.apiKey/hmacSecret (nur gelesen).

**Behebung.** „Nicht lesbar“ als eigenen Zustand an die Oberfläche geben, bei „beibehalten“ den
vorhandenen Geheimtext unverändert lassen (auch bei n8n) und das mit einem Test mit verfälschtem
Geheimtext absichern.

**Stellen.**
[mail-actions.ts:85](<../../../apps/web/src/app/staff/(protected)/admin/settings/mail-actions.ts>) ·
[smtp-settings.ts:91](../../../packages/mail/src/smtp-settings.ts) ·
[smtp-settings.ts:171](../../../packages/mail/src/smtp-settings.ts) ·
[validation.ts:144](../../../apps/web/src/server/n8n-settings/validation.ts) ·
[n8n.ts:193](../../../apps/web/src/server/settings/n8n.ts)

### N82

**Audit-Archiv zeigt ab 51 Segmenten falsche Gesamtzahlen.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Die Audit-Archiv-Seite summiert Segmente, Einträge und Größe nur über die 50 jüngsten Zeilen,
beschriftet sie aber als Gesamtwerte; ab dem 51. Segment sind sie zu niedrig. „Im DB-Log offen“ ist
eine Differenz von IDs und fällt bei Lücken in der Sequenz zu hoch aus. Das Archiv selbst ist nicht
betroffen.

**Nachweis.**

61 Segmente mit 6.001 Einträgen eingefügt und die echte Seite gerendert: Kacheln „50“, „4.901“,
Fußzeile „50 Segmente · 50.00 MB gesamt“; Datenbank 61 / 6.001. „Im DB-Log offen“ stimmte zunächst
(16 = 16); nach fünf abgebrochenen Transaktionen mit verbrauchten IDs und einem weiteren Eintrag
zeigte die Seite 22 bei 17 tatsächlich offenen. page.tsx:22 take: 50, Summen in :29-30, ID-Differenz
in :32.

**Behebung.** Gesamtwerte per aggregate/count ermitteln, offene Einträge über id > lastArchivedTo
zählen, die Tabelle als „letzte 50“ kennzeichnen und die Seite mit 51 Segmenten und einer ID-Lücke
testen.

**Stellen.**
[archive/page.tsx:29](<../../../apps/web/src/app/staff/(protected)/admin/archive/page.tsx>) ·
[archive/page.tsx:32](<../../../apps/web/src/app/staff/(protected)/admin/archive/page.tsx>)

### N83

**Mehrere Listensuchen behandeln % und \_ als Platzhalter.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

In mehreren Mitarbeiterlisten wirken % und \_ im Suchfeld als Platzhalter: Die Suche nach „\_“
liefert in der Mandantenliste alle Mandanten, Begriffe mit Unterstrich liefern unpassende Treffer.
Prisma maskiert diese Zeichen in contains nicht; globale Suche, Mandantenauswahl und Portal-Listen
tun es selbst. Zugriffsgrenzen sind nicht berührt.

**Nachweis.**

clientListWhere gegen die Datenbank: q=„%“ 7 von 7 Mandanten, q=„\_“ 7 von 7, q=„Muster_ann“ findet
„Mustermann GmbH“. Der Zugriffsfilter bleibt per AND verknüpft, also kein Leck. Maskierung gibt es
in picker.ts:65 und portal/list-query.ts:15; die genannten contains-Filter verwenden sie nicht (alle
Stellen gelesen). Nur für die Dokumentsuche ist das Verhalten kommentiert, und zwar als bewusst
gleich zur Liste („LIKE-Metazeichen wirken wie dort“), nicht als gewünschte Platzhaltersuche.

**Behebung.** Einen gemeinsamen Maskierungshelfer in allen contains-Filtern verwenden, die
Datenbankfunktion document_title_search_candidates gleichzeitig anpassen und Listen- sowie
Dokumentsuche mit „%“, „\_“ und Backslash testen.

**Stellen.** [list-query.ts:81](<../../../apps/web/src/app/staff/(protected)/clients/list-query.ts>) ·
[_data.ts:509](<../../../apps/web/src/app/staff/(protected)/clients/[id]/_data.ts>) ·
[tax-deadlines/page.tsx:84](<../../../apps/web/src/app/staff/(protected)/tax-deadlines/page.tsx>) ·
[group/page.tsx:102](<../../../apps/web/src/app/staff/(protected)/tax-deadlines/group/page.tsx>) ·
[query.ts:73](../../../apps/web/src/server/audit/query.ts) ·
[title-search.ts:76](../../../apps/web/src/server/documents/title-search.ts) ·
[search.ts:13](../../../apps/web/src/server/inbox/search.ts) ·
[queries.ts:93](../../../apps/web/src/server/reminders/queries.ts) ·
[list-filters.ts:49](../../../apps/web/src/server/requests/list-filters.ts) ·
[migration.sql:82](../../../packages/db/prisma/migrations/20261012120100_document_title_search_candidates/migration.sql)

### N84

**Meldungen zu Rechnungen und Vollmachten laufen bei abgeschaltetem Modul weiter und verlinken auf 404.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Steht der Rechnungs- oder Vollmachtenmodus auf „Aus“, melden die täglichen Jobs weiterhin
überfällige Rechnungen und ablaufende Vollmachten. Der Link in der Meldung führt auf „nicht
gefunden“, weil die Seiten bei abgeschaltetem Modul gesperrt sind. Ursache: Beide Jobs prüfen den
Modus nicht, der Modulschalter des Workers kennt nur die booleschen Module.

**Nachweis.**

In der eigenen Datenbank invoiceMode und poaMode auf OFF gesetzt, eine versendete überfällige
Rechnung und eine signierte Vollmacht (noch 10 Tage) angelegt und beide echten Job-Prozessoren
ausgeführt: {updated:1, notified:1} und {soon:1, expired:0}, Meldungen „Rechnung GB-1 überfällig (3
Tage)“ mit href /staff/invoices/&lt;id> und „Vollmacht läuft in 10 Tagen ab“ mit href
/staff/poa/&lt;id>. isModuleRouteEnabled liefert bei OFF für beide Pfade false (Standard: true), das
Staff-Layout ruft dann notFound() auf. In den Regeldateien zu Überfälligkeit und Vollmachten keine
Aussage zum abgeschalteten Modul gefunden.

**Behebung.** Den Modus im Worker lesen, bei „Aus“ je nach Entscheidung die Meldungen unterdrücken
oder ohne Link senden und beide Jobs mit invoiceMode/poaMode OFF testen; Regeln und Nachweise im
selben Commit nachziehen.

**Zu entscheiden.** Sollen bei abgeschaltetem Modul Statuswechsel (OVERDUE, EXPIRED) und Hinweise
weiterlaufen, nur die Statuswechsel oder nichts davon?

**Stellen.** [invoice-overdue-check.ts:42](../../../apps/worker/src/jobs/invoice-overdue-check.ts) ·
[poa-expiry-check.ts:99](../../../apps/worker/src/jobs/poa-expiry-check.ts) ·
[module-gate.ts:23](../../../apps/worker/src/module-gate.ts) ·
[module-registry.ts:126](../../../apps/web/src/lib/module-registry.ts) ·
[layout.tsx:62](<../../../apps/web/src/app/staff/(protected)/layout.tsx>) ·
[INV-DUE-OVERDUE-001](../../fachkatalog/regeln/rechnungen/inv-due-overdue-001-ueberfaelligkeitsstatus.md) ·
[POA-LIFECYCLE-001](../../fachkatalog/regeln/vollmachten-und-signaturen/poa-lifecycle-001-statusmaschine.md)

### N85

**Parallele Änderung einer n8n-Route wird still überschrieben, die vorhandene Konfliktprüfung greift
nicht.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Ändert ein Administrator die Ziel-URL einer n8n-Route und deaktiviert ein zweiter sie aus einer
älteren Seite heraus, wird die alte URL ohne Hinweis wiederhergestellt. Ursache: Der Schalter sendet
den ganzen Routeninhalt, und die Konfliktprüfung kennt den im Browser geladenen Stand nicht.

**Nachweis.**

Eigener DB-Test: A speichert https://n8n-neu.example.com/webhook/ping (ok), B speichert mit altem
Stand und enabled=false (ok, „Workflow-Route gespeichert.“), danach steht wieder
https://n8n.example.com/webhook/ping. routeToggleFormData (n8n-form-state.ts:365-382) sendet alle
Felder der geladenen Route und keinen Versionsstand; updateN8nEndpointTx vergleicht updatedAt nur
mit dem Wert aus derselben Transaktion. Die weiteren im Befund genannten Einstellungs-Actions habe
ich nicht geprüft und aus der Kurzfassung gestrichen.

**Behebung.** updatedAt der geladenen Route mitsenden und in der Konfliktprüfung verwenden, die
Schalter auf enabled beziehungsweise testMode beschränken und mit einem DB-Test für den veralteten
Stand absichern.

**Stellen.** [endpoints.ts:87](../../../apps/web/src/server/n8n-settings/endpoints.ts) ·
[n8n-form-hooks.ts:259](<../../../apps/web/src/app/staff/(protected)/admin/settings/n8n-form-hooks.ts>) ·
[n8n-form-state.ts:365](<../../../apps/web/src/app/staff/(protected)/admin/settings/n8n-form-state.ts>)

### N86

**Nach Rotation des n8n-Rückkanal-Tokens ordnet der Vorlagenimport weiter das alte Credential zu und
meldet keine Warnung.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Wurde das Rückkanal-Token rotiert und das Credential in n8n nicht wie beschrieben von Hand
aktualisiert, bindet ein späterer Vorlagenimport neue Workflows ohne Warnung an das Credential mit
dem ungültigen Token. Ursache: Das Credential wird nur am Namen mit der gleichbleibenden Key-ID
erkannt.

**Nachweis.**

Eigener DB-Test mit nachgebildetem n8n-Client: Import 1 legt Credential c1 an, dessen Token zum
gespeicherten Hash passt; nach rotateN8nCallbackAccess bindet Import 2 wieder c1, warning=undefined,
Token passt nicht mehr. Mildernd: Die Oberfläche (n8n-callback-credentials-section.tsx:70) und
n8n-automatisierungen.md:410-412 verlangen, das Credential nach der Rotation selbst zu
aktualisieren. Falsch wird es nur, wenn das unterbleibt. Die Abweisung eines Rückrufs habe ich nicht
ausgeführt.

**Behebung.** Bei der Rotation das verwaltete Credential wie beim Signatur-Secret nachziehen oder
beim Import nach einer Rotation warnen; dazu ein Test „Import, Rotation, Import“.

**Stellen.**
[callback-import-setup.ts:62](../../../apps/web/src/server/n8n/callback-import-setup.ts) ·
[connection.ts:253](../../../apps/web/src/server/n8n-settings/connection.ts) ·
[callback-credentials.ts:22](../../../apps/web/src/server/n8n/callback-credentials.ts)

### N87

**Rechnungsexport (CSV) gibt Rechnungs- und Fälligkeitsdatum mit erfundener Uhrzeit aus.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Der CSV-Rechnungsexport gibt Rechnungs- und Fälligkeitsdatum mit einer nicht vorhandenen Uhrzeit
aus, etwa „01.07.26, 02:00:00“. Ursache: Reine Datumswerte laufen durch die gemeinsame Formatierung
für Zeitpunkte in Berliner Zeit.

**Nachweis.**

Eigene Ausführung von escapeCsvCell: 2026-07-01 → „01.07.26, 02:00:00“, 2026-12-01 → „01.12.26,
01:00:00“; toCsv liefert dieselbe Zelle. schema.prisma:1543-1544: issueDate und dueDate sind
@db.Date; die Route gibt r.issueDate und r.dueDate unverändert weiter. Der Kalendertag stimmt. Route
selbst nicht aufgerufen; Auswirkungen in Tabellenprogrammen und den Vergleich mit dem Fristenexport
habe ich nicht geprüft und gestrichen.

**Behebung.** In der Exportroute issueDate und dueDate mit dem Datumsformatierer ohne Uhrzeit
ausgeben und die beiden Zellen für ein Sommer- und ein Winterdatum testen.

**Stellen.** [export/route.ts:66](../../../apps/web/src/app/api/staff/invoices/export/route.ts) ·
[export/route.ts:67](../../../apps/web/src/app/api/staff/invoices/export/route.ts) ·
[csv.ts:44](../../../apps/web/src/server/export/csv.ts) ·
[schema.prisma:1543](../../../packages/db/prisma/schema.prisma)

### N88

**Betriebsanleitung verspricht weiterhin, neue n8n-Routen würden immer deaktiviert gespeichert.**

Anmeldung, Zugriff und Verwaltung. Nachgestellt.

Die Betriebsanleitung sagt zu, neue und geänderte n8n-Routen würden immer deaktiviert gespeichert
und erst nach erfolgreichem Test aktivierbar. Tatsächlich übernimmt der Code den gewählten
Aktivstatus sofort; bei erkannten, in n8n aktiven Workflows ist er vorbelegt. Zwei Doku-Stellen
wurden beim Nachtrag zu ADR 0013 nicht angepasst.

**Nachweis.**

day-2-operations.md:705-711: „Neue Routen ... werden immer als deaktivierter Entwurf gespeichert.“
Im eigenen DB-Test wurde eine neue, ungeprüfte Route mit enabled=true gespeichert und anschließend
als aktive Route im Alarm gezählt. n8n-form-state.ts:334 belegt enabled bei erkannten Workflows mit
workflowActive vor. Der Nachtrag in ADR 0013 (ab Zeile 193) erklärt die Implementierung für
maßgeblich. Auch die Fehlertabelle in n8n-automatisierungen.md:504 nennt noch den alten Ablauf,
während day-2-operations.md:849 das heutige Verhalten richtig beschreibt.

**Behebung.** day-2-operations.md:705-711 und die Zeile „Route bleibt deaktiviert“ in
n8n-automatisierungen.md an den Nachtrag in ADR 0013 angleichen; das Codeverhalten sichert
n8n-settings-db.test.ts bereits ab.

**Zu entscheiden.** Laut ADR 0013 ist offen, ob der Test vor der Aktivierung wieder technisch
erzwungen werden soll; bei Ja wäre der Code statt der Dokumentation zu ändern.

**Stellen.** [day-2-operations.md:705](../../../docs/operations/day-2-operations.md) ·
[n8n-automatisierungen.md:504](../../../docs/anwenderdoku/n8n-automatisierungen.md) ·
[0013-workflow-spezifische-n8n-ziele.md:193](../../../docs/adr/0013-workflow-spezifische-n8n-ziele.md) ·
[n8n-form-state.ts:334](<../../../apps/web/src/app/staff/(protected)/admin/settings/n8n-form-state.ts>)

### N89

**Nicht auflösbarer TSA-Host gilt beim Verankern als Infrastrukturfehler: kein Fehlerstatus, kein
Backoff, neuer Versuch bei jedem Takt.**

Betrieb, Worker und Audit. Nachgestellt.

Lässt sich der Name des Zeitstempeldienstes nicht auflösen, versucht der Anker-Job es bei jedem Takt
erneut, ohne Wartezeit und ohne gespeicherten Fehlerstatus. Ursache ist die Host-Prüfung vor der
Lease-Logik, deren Fehler nur geloggt wird. Bei HTTP-Fehlern desselben Dienstes arbeiten Wartezeit
und Status richtig.

**Nachweis.**

Eigener Lauf mit NODE_ENV=production und nicht auflösbarem TSA-Host, 4 Takte: beide Tenants in jedem
Takt fällig, 8 DNS-Abfragen, Statuszeile leer, im Log nur „audit-anchor: tenant skipped“. Gegenprobe
HTTP 503: ein Versuch je Tenant, danach Status DELAYED mit Fehlertext und nextRetryAt. Die
Host-Prüfung (timestampPortFor) läuft vor dem Lease, ihr Fehler landet im allgemeinen catch. Die
Regel verlangt gespeicherten Fehler und wachsenden Abstand und nimmt nur DB-/Pool-Fehler aus.
health-alert meldet überfällige Anker, aber ohne Ursache und nur mit OPS_ALERT_EMAIL.

**Behebung.** Fehler der Host-Prüfung wie tsa-failed behandeln und über persistAttempt speichern;
Test mit nicht auflösbarem Host über zwei Takte.

**Stellen.** [audit-anchor.ts:210](../../../apps/worker/src/jobs/audit-anchor.ts) ·
[audit-anchor.ts:222](../../../apps/worker/src/jobs/audit-anchor.ts) ·
[AUDIT-RFC3161-ANCHOR-001](../../fachkatalog/regeln/audit-und-assurance/audit-rfc3161-anchor-001-externe-zeitanker.md)

### N90

**Steuernews-Widget zeigt veraltete Uhrzeit „aktualisiert“, wenn kein Beitrag jünger als 14 Tage
ist.**

Betrieb, Worker und Audit. Am Code nachgelesen.

Liefert kein Feed einen Eintrag der letzten 14 Tage, aktualisiert der Abruf den Zeitstempel „zuletzt
abgerufen“ nicht, obwohl er lief. Ursache ist ein früher Rücksprung vor dem Schreiben des Markers,
entgegen dem Kommentar im selben Job.

**Nachweis.**

tax-news-fetch.ts kehrt bei leerer Trefferliste (etwa Zeile 133) vor der Marker-Schleife (etwa Zeile 213)
zurück; dort steht „Bewusst auch bei 0 neuen Items schreiben“. Nötig ist, dass kein aktiver Feed der
ganzen Installation einen Eintrag der letzten 14 Tage oder ohne Datum liefert. Den globalen Marker
schreibt nur der Worker; der manuelle Abruf schreibt einen eigenen Marker je Person (fetcher.ts:113)
und kann die Anzeige für diese Person überdecken.

**Behebung.** Marker auch vor dem frühen Rücksprung schreiben und einen Test mit leerer Trefferliste
ergänzen.

**Zu entscheiden.** Soll der Marker auch gesetzt werden, wenn alle Feeds mit Fehler endeten?

**Stellen.** [tax-news-fetch.ts:133](../../../apps/worker/src/jobs/tax-news-fetch.ts) ·
[tax-news-fetch.ts:213](../../../apps/worker/src/jobs/tax-news-fetch.ts) ·
[fetcher.ts:113](../../../apps/web/src/server/tax-news/fetcher.ts)

### N91

**AUDIT_ARCHIVE\_\* sind dokumentiert, erreichen den Worker im Compose-Betrieb aber nicht.**

Betrieb, Worker und Audit. Nachgestellt.

Die dokumentierten Einstellungen AUDIT_ARCHIVE_MIN_AGE_DAYS und AUDIT_ARCHIVE_MODE wirken im
Compose-Betrieb nicht, der Worker läuft immer mit den Standardwerten. Ursache: Die Compose-Datei
reicht sie nicht an den Container weiter.

**Nachweis.**

„docker compose config worker“ mit Basis- und App-Datei und einer .env mit
AUDIT_ARCHIVE_MIN_AGE_DAYS=30, AUDIT_ARCHIVE_MODE=HARD und OPS_ALERT_EMAIL: Die Worker-Umgebung
enthält OPS_ALERT_EMAIL, aber keine AUDIT_ARCHIVE\_\*. Der Dienst hat kein env_file; in infra/ und
.env.example kommen die Namen nicht vor. Gelesen werden sie in audit-rotate.ts:75-77. Dokumentiert
sind MIN_AGE_DAYS (day-2-operations.md:538) und MODE=HARD (gobd.md:128); die BATCH-Variable steht
nur in Codekommentaren.

**Behebung.** Variablen in Compose, .env.example und Env-Schema aufnehmen oder als Konstanten führen
und die Doku anpassen; Test, der die gelesenen Variablen gegen die Worker-Umgebung in Compose
abgleicht.

**Zu entscheiden.** Sollen Mindestalter und Archivmodus im Betrieb einstellbar sein oder feste Werte
bleiben?

**Stellen.** [audit-rotate.ts:75](../../../apps/worker/src/jobs/audit-rotate.ts) ·
[docker-compose.app.yml:248](../../../infra/compose/docker-compose.app.yml) ·
[day-2-operations.md:538](../../../docs/operations/day-2-operations.md) ·
[AUDIT-ARCHIVE-001](../../fachkatalog/regeln/audit-und-assurance/audit-archive-001-segmentarchiv.md)

### N92

**`./taxtronik up` lädt die .env anders als deploy: SMTP-Passwort mit `$` oder ` #` wird
abgeschnitten.**

Betrieb, Worker und Audit. Nachgestellt.

Enthält das SMTP-Passwort ein „$“ oder „ #“, übergibt „./taxtronik up“ einen gekürzten Wert, während
deploy den richtigen nutzt. Ursache: Der Kurzbefehl lässt Compose die .env selbst auswerten, deploy
lädt sie vorher wörtlich. Neu erstellte Container können dann keine Mails mehr senden.

**Nachweis.**

Kleine Compose-Datei mit SMTP_PASSWORD und der .env-Zeile „SMTP_PASSWORD=Pa$Word7 #x“: ohne load_env
liefert „docker compose config“ den Wert „Pa“ (Warnung zu „Word7“), mit dem echten load_env aus
scripts/ops/env.sh den vollen Wert. Der Zweig up|down|restart in taxtronik:124-125 ruft kein
load_env auf. set_env schreibt das bei der Einrichtung abgefragte Passwort ohne Anführungszeichen.
Dass die Container danach mit falschem Passwort laufen, ist daraus gefolgert, nicht am laufenden
Stack geprüft.

**Behebung.** load_env auch im Compose-Kurzbefehl aufrufen oder Werte beim Schreiben für Compose
quotieren; Test, dass beide Wege für Werte mit „$“ und „ #“ dasselbe Ergebnis liefern.

**Stellen.** [provision.sh:374](../../../scripts/ops/provision.sh) ·
[env.sh](../../../scripts/ops/env.sh)

### N93

**Zwei Testdateien der Lieferkette laufen in keinem Job.**

Betrieb, Worker und Audit. Nachgestellt.

Zwei Testdateien laufen in keinem CI-Job: der Red-Team-Test zur Übernahme des TCMS-Vertrags und die
Python-Tests zum Laden des Signal-Sprachmodells. Der Symlink-Fall des ersten ist durch einen
laufenden Test abgedeckt. Die Prüfsummen-, Archiv- und Rollback-Tests des Modell-Downloads laufen
dagegen nirgends automatisch.

**Nachweis.**

Weder sync-contract-redteam.test.mjs noch test_provision_signal_llm.py werden in package.json oder
einem Workflow aufgerufen; pytest kommt dort nicht vor. Beide sind lauffähig: der Node-Test besteht,
die 16 Python-Fälle bestehen mit einer eigenen kleinen pytest-Ersatzschicht (pytest war nicht
installiert). Einschränkung zum Node-Test: Dieselbe Regel deckt check-tcms-contract-vendor.test.mjs
ab, das über „pnpm lint“ läuft. Nach Entfernen der Modusprüfung auf einer Kopie schlugen dort zwei
weitere Fälle fehl, darunter der Symlink-Fall, während der Red-Team-Test grün blieb. Für
provision-signal-llm.py habe ich keinen anderen Test gefunden.

**Behebung.** Python-Tests in den Ops-Job aufnehmen, den Red-Team-Test einhängen oder als doppelt
entfernen und einen Guard ergänzen, der nicht aufgerufene Testdateien unter scripts/tests meldet.

**Stellen.** [test_provision_signal_llm.py:1](../../../scripts/tests/test_provision_signal_llm.py) ·
[sync-contract-redteam.test.mjs:1](../../../scripts/tests/sync-contract-redteam.test.mjs) ·
[package.json:22](../../../package.json)

### N94

**verify:chain meldet „Kette intakt“, ohne die TSA-Token der Tagessiegel und Anker zu prüfen, wenn
TIMESTAMP_AUTHORITY_URL leer ist.**

Betrieb, Worker und Audit. Nachgestellt. Teilweise bestätigt.

Ist TIMESTAMP_AUTHORITY_URL leer und die Zeitstempelstelle nur in der Oberfläche oder per
Vorgabewert bestimmt, prüft pnpm verify:chain die Token der Tagessiegel und Anker nicht. Im
Produktivmodus endet der Lauf dann mit der irreführenden Meldung, es würden nur Selbst-Zeitstempel
verwendet; außerhalb davon meldet er „Kette intakt“ bei ausgewiesenem Modus „local“.

**Nachweis.**

Eigene Datenbank mit einem Audit-Eintrag und einem Tagessiegel, dessen Token ungültig ist; echte CLI
dreimal gestartet. NODE_ENV=development ohne URL: „TSA-Modus: local ... Kette intakt“, rc=0.
NODE_ENV=production ohne URL: „POLICY: Self-Timestamp (LocalTimestampAdapter) im Produktivmodus
unzulässig“, rc=1. Mit URL: „TSA-Bruch am 2026-12-21“, rc=1. Der gemeldete Ablauf (Exit 0) tritt im
Produktivbetrieb also nicht auf: pnpm verify:chain lädt die .env, doctor und die Operator-Skripte
verlangen dort NODE_ENV=production. Außerhalb davon ist das Verhalten im Kommentar in timestamp.ts
dokumentiert („ohne gesetzte TIMESTAMP_AUTHORITY_URL ist der Seal-Check in verify:chain
gegenstandslos“) und in der Ausgabe als „local, kein Drittnachweis“ ausgewiesen. Bestehen bleibt:
Die CLI wertet anders als Worker, Web und eidas-tsa.md weder die Einstellung der Kanzlei noch den
GlobalSign-Vorgabewert aus. .env.example und doctor --fix setzen die Adresse, deshalb Randfall.

**Behebung.** Für Siegel und Anker denselben RFC-3161-Prüfer wie für Archivsegmente verwenden,
sobald Token vorhanden sind; CLI-Test mit vorhandenem Token und leerer ENV.

**Stellen.** [verify.ts:182](../../../packages/evidence/src/cli/verify.ts) ·
[timestamp.ts:74](../../../packages/evidence/src/ports/timestamp.ts) ·
[src/service.ts:315](../../../packages/evidence/src/service.ts)

### N95

**RFC-3161-Prüfung lehnt gültige Zeitstempel ab, deren ESSCertIDv2 mit SHA-384 oder SHA-512 gebildet
ist.**

Betrieb, Worker und Audit. Nachgestellt.

Zeitstempel einer TSA, deren Zertifikatsbindung mit SHA-384 oder SHA-512 gebildet ist, werden als
mögliche Zertifikatsfälschung abgelehnt, obwohl OpenSSL sie als gültig prüft. Eine solche Stelle ist
damit nicht nutzbar. Ursache: Der Prüfer kennt nur SHA-1 und rechnet alles andere als SHA-256.

**Nachweis.**

Eigene Test-CA und Test-TSA mit OpenSSL 3.5.7, drei Antworten mit ess_cert_id_alg sha256, sha384 und
sha512. openssl ts -verify meldet für alle drei „Verification: OK“. verifyTimestampResponse: 256
valid true; 384 und 512 valid false mit „ESS certHash bindet nicht an den Signer-Cert
(Cert-Substitution?)“. Codezeile: const algo = hashOid === SHA1_OID ? „sha1“ : „sha256“. Das
Verhalten akzeptiert nichts Falsches. Ob eine der voreingestellten Zeitstempelstellen betroffen ist,
ist nicht geprüft.

**Behebung.** Die OID auf sha256, sha384 und sha512 abbilden und unbekannte Algorithmen mit eigener
Meldung ablehnen; Test mit je einem selbst erzeugten Token.

**Stellen.** [rfc3161-verify.ts:152](../../../packages/evidence/src/ports/rfc3161-verify.ts)

### N96

**Deploy-Readiness meldet „put→get→delete ok“, auch wenn das Löschen im Speicher abgelehnt wurde.**

Betrieb, Worker und Audit. Nachgestellt.

Die Bereitschaftsprüfung vor dem Deploy meldet „put→get→delete ok“, auch wenn der Speicher das
Löschen ablehnt. Ein fehlendes Löschrecht fällt so erst im Betrieb auf, und das Testobjekt bleibt
liegen. Ursache: Der Löschfehler wird verworfen, der Erfolgstext steht schon vorher fest.

**Nachweis.**

Eigenes Skript mit echtem checkDeployReadiness und ersetztem s3.send, DeleteObjectCommand wirft
AccessDenied: {„name“:„storage:roundtrip“,„status“:„ok“,„detail“:„put→get→delete ok (general)“},
Aufrufe Put, Get, Delete. Das leere catch ist mit „nur relevant fürs Aufräumen“ begründet, der
Dateikopf sagt aber zu, dass der Lauf Schreiben, Lesen und Löschen mit den konfigurierten
Zugangsdaten beweist, und der Ausgabetext behauptet den Löscherfolg.

**Behebung.** Das Löschen in den Erfolgsweg ziehen und einen Fehler als warn oder fail ausweisen;
Test mit abgelehntem DeleteObject.

**Stellen.** [deploy-readiness.ts:189](../../../packages/storage/src/deploy-readiness.ts) ·
[deploy-readiness.ts:191](../../../packages/storage/src/deploy-readiness.ts)

### N97

**Ein Feed-Eintrag mit &amp;#0; verhindert das Speichern des ganzen 250er-Stapels neuer
Steuernews.**

Betrieb, Worker und Audit. Nachgestellt.

Enthält ein Feed-Eintrag die Zeichenreferenz `&#0;`, wird der ganze Stapel neuer Steuernews nicht
gespeichert, auch nicht die Einträge anderer Feeds. Steht sie in der Eintragskennung (guid), bricht
der gesamte Lauf ab. Der Parser reicht das NUL-Zeichen durch, PostgreSQL lehnt es ab.

**Nachweis.**

Echter Job und echter Parser gegen eigene DB, nur der Netzabruf ersetzt. Ohne NUL: 2 Einträge, 2
Hinweise. Mit `&#0;` im Titel: `22021 invalid byte sequence for encoding "UTF8": 0x00`, 0 Einträge;
auch der gute Eintrag des anderen Feeds fehlt, der Job endet trotzdem als erfolgreich und schreibt
nur eine Warnung. Zusätzlich gefunden: Steht `&#0;` in der guid, wirft schon das findMany in Z. 88,
das außerhalb des Fangs liegt; der ganze Job schlägt fehl und speichert nichts. fromCodePointSafe
lässt Codepunkt 0 durch. Bleibt niedrig: Das Zeichen ist in XML ungültig, und die Feeds wählt die
Kanzlei aus.

**Behebung.** In fromCodePointSafe Codepunkt 0 durch das Ersatzzeichen ersetzen und rohe NUL-Zeichen
entfernen; Regressionstest mit `&#0;` in Titel und guid.

**Stellen.** [src/index.ts:54](../../../packages/rss/src/index.ts) ·
[tax-news-fetch.ts:103](../../../apps/worker/src/jobs/tax-news-fetch.ts) ·
[tax-news-fetch.ts:88](../../../apps/worker/src/jobs/tax-news-fetch.ts)

### N98

**Trigger beim Anlegen von Benachrichtigungen vergleicht die ID als Text und umgeht den
Primärschlüssel.**

Performance. Nachgestellt.

Jede neue Benachrichtigung mit Ressourcenbezug durchsucht die Zieltabelle vollständig, weil die
beiden Ableitungs-Trigger id::TEXT = resource_id vergleichen und damit den Primärschlüssel umgehen.
Bei 200.000 Dokumenten kostet das gemessen rund 22 ms je Zeile statt unter 0,1 ms. Migration
20261004120000 hat dasselbe Muster nur in den Lesefunktionen behoben.

**Nachweis.**

Eigene DB mit 200.000 Dokumenten: ein INSERT in notification dauert 22 ms (2.692 Puffer). Die
Triggerabfrage mit id::text ergibt „Seq Scan on document ... Rows Removed by Filter: 200007 ...
Execution Time: 25.559 ms“, mit id = ...::uuid „Index Scan using document_pkey ... 0.045 ms“. Beide
Trigger hängen an notification (pg_trigger). Eine Abfrage über pg_proc findet das Muster in beiden
Triggerfunktionen und zusätzlich in app.mandate_artifact_sources_valid; dort begrenzt der Join über
mandate_artifact_source die Zeilen, das ist unkritisch. Kein Kommentar begründet die Auslassung in
Migration 20261004120000.

**Behebung.** In beiden Triggerfunktionen einmal app.canonical_uuid_or_null(NEW.resource_id)
berechnen und gegen id vergleichen; LOOKUP_FUNCTIONS in rls-resource-uuid-lookup.test.ts um beide
Funktionen erweitern.

**Stellen.**
[app.notification_derive_client_scope().sql:34](<../../../packages/db/prisma/sql/functions/app.notification_derive_client_scope().sql>) ·
[app.notification_derive_portal_inbox_scope().sql:25](<../../../packages/db/prisma/sql/functions/app.notification_derive_portal_inbox_scope().sql>) ·
[rls-resource-uuid-lookup.test.ts:17](../../../packages/db/src/__tests__/rls-resource-uuid-lookup.test.ts) ·
[ACCESS-NOTIFICATION-RECIPIENT-001](../../fachkatalog/regeln/mandat-und-zugriff/access-notification-recipient-001-benachrichtigungsscope.md)

### N99

**Backup-Code-Hashes blockieren beim TOTP-Setup den Web-Prozess.**

Performance. Nachgestellt.

Beim Abschluss der TOTP-Einrichtung rechnet der Web-Prozess acht bcrypt-Hashes parallel im
Haupt-Thread. In der Messung dauerte das gut zwei Sekunden, mit Pausen der Event-Loop von rund 0,8
Sekunden für alle anderen Anfragen. Der vorhandene Worker-Pool bietet nur Vergleiche.

**Nachweis.**

Eigene Messung mit bcryptjs 3.0.3 unter Node 24.15 auf dem geteilten Rechner: ein Hash 299 ms mit
längster Pause 105 ms; acht parallel 2303 ms mit längster Pause 809 ms. login/actions.ts:353 ruft
Promise.all(backupCodes.map((c) => hash(c, 12))) im Haupt-Thread auf, password-hash-pool.ts kennt
nur Vergleiche. Der Pfad verlangt ein gültiges Ticket und einen gültigen Code und fällt je Konto
selten an. Zu den Nebenstellen: Hashes stehen in profile/actions.ts:193 und users/actions.ts:158,
360, 977; an profile/actions.ts:186, 283 und users/actions.ts:710 stehen Vergleiche, ebenfalls im
Haupt-Thread.

**Behebung.** Den Pool um hash erweitern und für Backup-Codes sowie Passwortänderung und -reset
nutzen, abgesichert durch einen Pool-Test (Hash passt zum Vergleich) und einen Guard gegen direkte
bcryptjs-Aufrufe in Server Actions.

**Stellen.** [login/actions.ts:353](<../../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
[password-hash-pool.ts:28](../../../apps/web/src/server/auth/password-hash-pool.ts) ·
[profile/actions.ts:193](<../../../apps/web/src/app/staff/(protected)/profile/actions.ts>) ·
[users/actions.ts:158](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
[users/actions.ts:360](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>) ·
[users/actions.ts:977](<../../../apps/web/src/app/staff/(protected)/admin/users/actions.ts>)

### N100

**Formularliste im Portal lädt alle Einreichungen samt Antworten und Schema.**

Performance. Am Code nachgelesen.

Die Formularliste im Portal lädt bei jedem Aufruf alle Einreichungen des Mandanten samt Antworten
und Formularschema, obwohl sie beides nicht anzeigt. Auswahl und Begrenzung fehlen.

**Nachweis.**

formSubmission.findMany mit where: { clientId } und include, ohne select und ohne Begrenzung. Die
Seite verwendet answers und schemaSnapshot nicht. Eine Laufzeitmessung habe ich nicht gemacht.

**Behebung.** Nur die angezeigten Spalten auswählen und die Liste blättern, mit einem Test, der die
geladenen Felder festhält.

**Stellen.** [forms/page.tsx:36](<../../../apps/web/src/app/portal/(protected)/forms/page.tsx>)

### N101

**Traefik-Uploadpuffer von 64 MB: drei gleichzeitige große Uploads enden mit HTTP 500.**

Performance. Nachgestellt.

Im verwalteten Traefik-Modus scheitern drei gleichzeitige 25-MB-Uploads alle mit HTTP 500, zwei
gelingen. Der Zwischenspeicher /tmp ist auf 64 MB begrenzt, und es fehlt eine Grenze für
gleichzeitige Uploads.

**Nachweis.**

Gleicher Traefik-Aufbau wie bei M100, 25-MB-Uploads parallel: 2 ergeben zweimal 200; 3 ergeben
dreimal 500; 4 ergeben viermal 500. Traefik-Log: „write /tmp/temp-multibuf-...: no space left on
device“. Der Compose-Kommentar nennt die Begrenzung paralleler Puffer als Absicht; das Ergebnis ist
aber ein 500 für alle beteiligten Uploads statt Warten oder einer klaren Ablehnung. Nur Anfragen
über 1 MB nutzen den Plattenpuffer.

**Behebung.** /tmp passend zur gewünschten Zahl paralleler Uploads vergrößern und weitere per
inFlightReq sauber abweisen; Test des Verhältnisses von Puffergröße und Parallelität in der
Konfiguration.

**Stellen.** [docker-compose.traefik.yml:29](../../../infra/compose/docker-compose.traefik.yml) ·
[traefik.sh:66](../../../scripts/ops/traefik.sh)

### N102

**PostgreSQL-JIT ist im Auslieferungsstand aktiv und verlangsamt mehrere häufig genutzte Seiten um
das Zwei- bis Vierfache.**

Performance. Nachgestellt. Teilweise bestätigt.

PostgreSQL übersetzt bei großem Dokumentbestand (Messung mit 570.000 Dokumenten) kurze Abfragen
jedes Mal neu und verlangsamt dadurch einzelne Seiten um das 1,3- bis 3,8-Fache, am stärksten die
Wiedervorlagen. Bei 210.000 Dokumenten war der Effekt nicht messbar, und er trifft vor allem die
Zählabfragen aus M103.

**Nachweis.**

Gleiches Postgres-Image wie in der Compose-Datei, dort ist JIT verfügbar und aktiv; die
Compose-Datei setzt kein jit. Bei 570.019 Dokumenten, Median JIT an gegen aus: Wiedervorlagen 622
gegen 162 ms, Dokumentzählung 313 gegen 163 ms, Fristenkontrollbuch 1.385 gegen 1.026 ms,
Mandantenliste nur 1.605 gegen 1.237 ms. Anforderungsliste und Glocke zeigten keinen klaren
Unterschied. EXPLAIN der Wiedervorlagen: 227 von 386 ms für das Übersetzen, Inlining und
Optimization true. Bei 210.000 Dokumenten war kein Nachteil messbar.

**Behebung.** -c jit=off in den postgres-Aufruf der Compose-Datei aufnehmen und in
day-2-operations.md für Bestandsinstallationen nennen; Compose-Test auf den Parameter.

**Stellen.** [docker-compose.yml:59](../../../infra/compose/docker-compose.yml)

### N103

**Fristenkontrollbuch zählt offene Einträge je Quelle bis zu dreimal über die gesamte Historie.**

Performance. Nachgestellt.

Das Fristenkontrollbuch zählt die offenen Einträge je Quelle dreimal getrennt und liest dabei jedes
Mal auch die erledigte Historie. Bei 180.000 Steuerterminen dauert die Seite rund 1 s, etwa die
Hälfte davon entfällt auf diese Zählungen. Die angezeigten Zahlen sind richtig.

**Nachweis.**

Echte loadKontrollbuchSeite bei 180.000 Steuerterminen, 120.001 Anforderungen und 90.000
Wiedervorlagen: 1.056 ms (JIT aus). Die drei Zählungen der offenen Einträge kosten bei
Steuerterminen 97, 74 und 69 ms, bei Anforderungen 80, 59 und 63 ms, bei Wiedervorlagen 44, 25 und
31 ms, zusammen etwa die Hälfte der Seite. EXPLAIN: rund 171.000 erledigte Termine werden gelesen
und verworfen. Alle drei Werte in einer Abfrage kosten so viel wie eine einzelne (20 statt 23 ms),
mit Teilindex 1 ms. Die Gesamtseite mit Abhilfe habe ich nicht gemessen.

**Behebung.** Die drei Werte je Quelle in einer Abfrage mit count(\*) FILTER bilden und Teilindizes
auf offene Zeilen ergänzen, ohne eine untere Datumsgrenze einzuführen; vorhandene Vergleichstests
Seite gegen Gesamtliste weiterlaufen lassen.

**Stellen.** [kontrollbuch.ts:259](../../../apps/web/src/server/fristen/kontrollbuch.ts) ·
[steuertermine.ts:36](../../../apps/web/src/server/fristen/quellen/steuertermine.ts) ·
[anforderungen.ts:58](../../../apps/web/src/server/fristen/quellen/anforderungen.ts)

### N104

**GwG-Kontrollliste lädt für jede Seite alle Mandanten samt vollständigen Prüfungen und blättert im
Speicher.**

Performance. Nachgestellt.

Die GwG-Kontrollliste lädt bei jedem Seitenwechsel und jeder Suche alle sichtbaren Mandanten samt
vollständiger Prüfung einschließlich Risikoantworten, die sie nicht anzeigt, und blättert erst im
Speicher. Bei 3.000 Mandanten sind das rund 0,3 s je Aufruf.

**Nachweis.**

Echte loadGwgControlListTx bei 3.007 Mandanten mit je einer Prüfung: 294 bis 342 ms im Median je
Aufruf für 3.007 Zeilen, geblättert wird erst danach in gwg/page.tsx. Vergleich der Ladeabfrage
(vereinfacht, ohne Ausweise): include der ganzen Prüfung 214 bis 237 ms, select weniger Felder 74
bis 77 ms. Die Testprüfungen enthielten künstlich gefüllte Risikoantworten. Die Obergrenze von
10.000 Zeilen ist bewusst gesetzt.

**Behebung.** Bei gwgChecks nur die verwendeten Felder per select laden; vorhandene Listen- und
Exporttests bestätigen gleiche Ausgabe. Seitenweises Laden wegen der Personengruppen getrennt
planen.

**Stellen.** [control-list.ts:150](../../../apps/web/src/server/gwg/control-list.ts) ·
[gwg/page.tsx:39](<../../../apps/web/src/app/staff/(protected)/gwg/page.tsx>) ·
[GWG-CONTROL-EXPORT-001](../../fachkatalog/regeln/gwg/gwg-control-export-001-kontrollliste.md)

### N105

**Seite Rückmeldungen überträgt alle Mandantenkontakte zweimal als Auswahloptionen.**

Performance. Am Code nachgelesen.

Die Seite Rückmeldungen überträgt bei eingeschalteten Modulen sämtliche aktiven Mandantenkontakte
zweimal als Auswahlliste und gibt alle Mandanten-IDs als lange Liste in fünf Abfragen. Bei mehreren
tausend Kontakten wird die Auswahl unhandlich.

**Nachweis.**

interactions/page.tsx:23 lädt alle sichtbaren Mandanten ohne Begrenzung, :28 alle aktiven Kontakte.
contactOptions wird einmal gebildet und in beiden Formularen eingesetzt (:122 und :167). clientIds
geht als IN-Liste in die Abfragen :29, :36, :46, :56 und :70. Beide Formulare erscheinen nur bei
eingeschalteten Modulen, die Optionen werden auch bei zugeklapptem Bereich übertragen. Größe und
Laufzeit habe ich nicht gemessen.

**Behebung.** Kontakte erst nach Wahl des Bescheids oder Workflows für dessen Mandanten laden und
die ID-Listen durch clientAccessFilter ersetzen; Test, dass nur Kontakte des gewählten Mandanten
angeboten werden.

**Stellen.**
[interactions/page.tsx:28](<../../../apps/web/src/app/staff/(protected)/interactions/page.tsx>) ·
[interactions/page.tsx:122](<../../../apps/web/src/app/staff/(protected)/interactions/page.tsx>) ·
[interactions/page.tsx:167](<../../../apps/web/src/app/staff/(protected)/interactions/page.tsx>)

### N106

**GwG-Onboarding liest die Ausweisdatei aus dem Objektspeicher in offener Transaktion mit gesperrter
Einladung.**

Performance. Am Code nachgelesen.

Beim GwG-Onboarding wird die Ausweisdatei innerhalb der offenen Transaktion aus dem Objektspeicher
gelesen. Bei langsamem Speicher bleiben Datenbankverbindung und Einladung so lange gesperrt, und
nach 15 s bricht der Abruf ab, obwohl der Speicherclient länger warten würde.

**Nachweis.**

actions.ts:674 „const bytes = await readIdentitySourceBytes(source);“ steht im Callback von
withSystemContext, vor dem Protokolleintrag. Zuvor nimmt revalidateOpenGwgInviteRevisionTx die
Lebenszyklus-Sperre und die Einladungszeile FOR UPDATE (invite-lifecycle.ts:23-33).
TX_OPTIONS.timeout ist 15.000 ms, der Speicherclient erlaubt 30.000 ms Inaktivität. Die
Mitarbeiterroute liest erst nach der Transaktion. Ein Ratenlimit von 60 Abrufen in 10 Minuten
begrenzt die Wirkung. Eine Begründung für den Abruf in der Transaktion fehlt.

**Behebung.** Wie in der Mitarbeiterroute Berechtigung, Quelle und Protokolleintrag in der
Transaktion erledigen und die versionsgebundenen Bytes danach lesen; Test, dass der Speicherabruf
erst nach Transaktionsende beginnt.

**Stellen.** [gwg-onboarding/actions.ts:674](../../../apps/web/src/app/gwg-onboarding/actions.ts) ·
[identity-source/route.ts:53](../../../apps/web/src/app/api/staff/gwg/identity-source/route.ts) ·
[tenant-context.ts:116](../../../packages/db/src/tenant-context.ts) ·
[GWG-SELF-ONBOARDING-001](../../fachkatalog/regeln/gwg/gwg-self-onboarding-001-einreichung.md)

### N107

**Dashboard-Kachel „Dokumente“ zählt bei jedem Aufruf und alle zwei Minuten den gesamten
Dokumentbestand.**

Performance. Nachgestellt.

Die Dashboard-Kachel „Dokumente“ zählt bei jedem Aufruf und alle zwei Minuten je sichtbarem
Dashboard den gesamten Dokumentbestand. Bei 570.000 Dokumenten kostet das jedes Mal 0,16 bis 0,31 s
Datenbankzeit für eine Zahl, die sich kaum ändert.

**Nachweis.**

document.count({ deletedAt: null }) als taxtronik_app: bei 210.000 Dokumenten 55 bis 60 ms, bei
570.019 Dokumenten 163 ms (JIT aus) und 313 ms (JIT an). Die Kachel gehört zum Standardlayout
(server/dashboard/widgets.ts:270), das Mitarbeiterlayout bindet AutoRefresh mit 120 s ein,
allerdings nur bei sichtbarem Tab.

**Behebung.** Die Zahl kurz zwischenspeichern oder die Kachel aus dem Standardlayout nehmen; beim
Zwischenspeichern die Sichtbarkeit aus N74 beachten.

**Stellen.** [widgets.tsx:81](<../../../apps/web/src/app/staff/(protected)/dashboard/widgets.tsx>) ·
[widgets.ts:270](../../../apps/web/src/server/dashboard/widgets.ts)

### N108

**app.portal_inbox_guard enthält tote Zweige für Thread und Anhang, deren Regeln in den
v2-Funktionen weiterlaufen.**

Redundanz. Nachgestellt.

app.portal_inbox_guard enthält noch die alten Regeln für Threads und Anhänge, obwohl diese Tabellen
seit Migration 20260901006000 über eigene v2-Funktionen geprüft werden. Rund 200 von 377 Zeilen sind
toter Code und weichen inhaltlich bereits von v2 ab; eine Änderung dort bliebe wirkungslos.

**Nachweis.**

pg_trigger in der migrierten DB: portal_inbox_thread → portal_inbox_thread_guard_v2,
portal_inbox_attachment → portal_inbox_attachment_guard_v2; portal_inbox_guard hängt nur noch an
portal_inbox_message, portal_inbox_read und portal_inbox_upload_batch. Die Zweige Z. 24-87 und Z.
210-345 sind damit unerreichbar (rund 200 von 377 Zeilen). Der Diff zeigt inhaltliche Abweichung:
Der alte Zweig verlangt beim Anlegen assigned_staff_id IS NULL, v2 setzt die Zuweisung über
portal_inbox_unique_assignee. Keine Wirkung zur Laufzeit.

**Behebung.** Beide Zweige und die nur dort genutzten Variablen per Vorwärtsmigration samt
kanonischer SQL-Quelle entfernen; die vorhandenen Posteingang-DB-Tests decken das Verhalten ab.

**Stellen.**
[app.portal_inbox_guard().sql:24](<../../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
[app.portal_inbox_guard().sql:210](<../../../packages/db/prisma/sql/functions/app.portal_inbox_guard().sql>) ·
[app.portal_inbox_thread_guard_v2().sql:1](<../../../packages/db/prisma/sql/functions/app.portal_inbox_thread_guard_v2().sql>) ·
[app.portal_inbox_attachment_guard_v2().sql:1](<../../../packages/db/prisma/sql/functions/app.portal_inbox_attachment_guard_v2().sql>) ·
[PORTAL-INBOX-SUBMISSION-001](../../fachkatalog/regeln/dokumente-und-aufbewahrung/portal-inbox-submission-001-technischer-eingang.md)

### N109

**Schutz gegen offene Weiterleitung dreifach kopiert, dazu ungenutzte Hilfsfunktionen.**

Redundanz. Am Code nachgelesen.

Der Schutz gegen offene Weiterleitungen ist auf der Mitarbeiterseite dreimal eigenständig kopiert,
das Portal hat ein gemeinsames Modul. Die drei Fassungen verhalten sich derzeit gleich.
requireClientIp und MissingClientIpError sind ungenutzt, resolvePortalProfileSwitch wird nur in
einem Test verwendet.

**Nachweis.**

Drei eigenständige Funktionen safeStaffReturnTo mit denselben Prüfungen (Pfad beginnt mit „/“, nicht
„//“, beginnt mit „/staff/“, kein Backslash): login/actions.ts:426, login/page.tsx:23,
login/password/route.ts:11. Das Portal nutzt zentral safe-return-to.ts. Suche über apps und
packages: requireClientIp und MissingClientIpError nur in rate-limit/index.ts,
resolvePortalProfileSwitch nur an der Definition und in portal-profiles.test.ts. Ein aktueller
Fehler besteht nicht.

**Behebung.** Eine gemeinsame Funktion mit Oberflächen-Präfix samt Test für Staff und Portal
verwenden und die ungenutzten Exporte entfernen.

**Stellen.** [login/actions.ts:426](<../../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
[login/page.tsx:23](<../../../apps/web/src/app/staff/(auth)/login/page.tsx>) ·
[password/route.ts:11](<../../../apps/web/src/app/staff/(auth)/login/password/route.ts>) ·
[rate-limit/index.ts:458](../../../apps/web/src/server/rate-limit/index.ts) ·
[rate-limit/index.ts:470](../../../apps/web/src/server/rate-limit/index.ts) ·
[portal-profiles.ts:110](../../../apps/web/src/server/auth/portal-profiles.ts)

### N110

**Workflow-Mails geben Markdown aus denselben Vorlagen als Rohtext aus.**

Redundanz. Nachgestellt.

E-Mails aus Workflow-Schritten wandeln nur Absätze und Zeilenumbrüche um. Fettdruck erscheint beim
Mandanten als Sternchen, Listen als Bindestrichzeilen, Links sind nicht als solche ausgezeichnet,
obwohl dieselbe Vorlage im zentralen Versand richtig gerendert wird. Ursache ist ein eigener
Umsetzer neben renderSafeMarkdown.

**Nachweis.**

executeWorkflowStep mit CLIENT_EMAIL und einer E-Mail-Vorlage ausgeführt, an sendMail übergeben:
„&lt;p>Bitte bis \*\*15.01.2027\*\* einreichen:&lt;/p>&lt;p>- Belege&lt;br>-
Kassenbuch&lt;/p>&lt;p>https://portal.example.test/x&lt;/p>“. renderSafeMarkdown mit demselben Text
liefert „&lt;strong>15.01.2027&lt;/strong>“. Der Kommentar an markdownToInlineHtml begründet die
einfache Umwandlung damit, dass Vorlagen „meist Plaintext“ seien; das Vorlagenfeld heißt aber
„Mail-Text (Markdown)“ (email-templates/editor.tsx:271), und der zentrale Versand rendert dieselben
Vorlagen vollständig. Kein Sicherheitsproblem, &, &lt; und > werden maskiert.

**Behebung.** Im Workflow-Versand renderSafeMarkdown samt Maskierung der eingesetzten Variablen aus
packages/mail nutzen, markdownToInlineHtml entfernen und den gespeicherten bodyHtml-Stand mit
Fettdruck, Liste und Link testen.

**Stellen.** [execute-step.ts:949](../../../apps/web/src/server/workflows/execute-step.ts) ·
[execute-step.ts:205](../../../apps/web/src/server/workflows/execute-step.ts) ·
[editor.tsx:271](<../../../apps/web/src/app/staff/(protected)/admin/email-templates/editor.tsx>)

### N111

**Alarm der GwG-Object-Lock-Verlängerung fehlt in /api/health/detail.**

Redundanz. Am Code nachgelesen.

Liegt die Verlängerung der GwG-Object-Locks über der Alarmschwelle, meldet /api/health/detail
trotzdem keinen Alarm. Ursache ist eine eigene Jobliste im Web, in der dieser Job fehlt.
Jobübersicht, Benachrichtigung und Mail zeigen den Alarm.

**Nachweis.**

MAINTENANCE_QUEUES im Web enthält nur auditRotate und storageOrphanCleanup, der Test schreibt genau
diese zwei fest. Der Worker meldet den Rückstand auch für gwgObjectLockExtend
(gwg-object-lock-extend.ts:261); sein Kopfkommentar nennt /api/health/detail als Leser aller
Rückstände. Der Kopf der Route nennt selbst nur die zwei Jobs. Das Handbuch nennt für diesen Job
Jobübersicht, Benachrichtigung und Mail; diese drei Wege funktionieren, daher niedrig. Der
Nebenhinweis der Dublette zu checkTcms ist dokumentiert (docs/development/tcms-anbindung.md:310) und
kein Befund.

**Behebung.** Gemeinsame Liste der Jobs mit Rückstandsmeldung in packages/config führen und testen,
dass Worker und Web dieselbe Liste nutzen.

**Stellen.** [maintenance-backlog.ts:24](../../../apps/web/src/server/jobs/maintenance-backlog.ts) ·
[gwg-object-lock-extend.ts:261](../../../apps/worker/src/jobs/gwg-object-lock-extend.ts) ·
[maintenance-backlog.test.ts:91](../../../apps/web/src/server/jobs/__tests__/maintenance-backlog.test.ts)

### N112

**Tote Vertrauensausnahme semver@6.3.1 in trustPolicyExclude.**

Redundanz. Am Code nachgelesen.

Die Vertrauensausnahme für semver@6.3.1 ist überflüssig, weil ein Override diese Version seit dem
16.12. durch 6.3.2 ersetzt. Workspace-Datei und Supply-Chain-Guard führen sie weiter. Praktische
Folgen hat das derzeit nicht.

**Nachweis.**

pnpm-workspace.yaml:33 nimmt semver@6.3.1 von der Vertrauensprüfung aus,
check-pnpm-supply-chain.sh:162 schreibt das als Sollwert fest. Der Override semver@6 zwingt seit dem
16.12. auf 6.3.2, und das Lockfile enthält aus der 6er-Linie nur noch 6.3.2. Die beiden anderen
Ausnahmen (next-auth, tinyexec) stehen weiter im Lockfile. Die Ausnahme gilt nur für genau diese
Version, eine Lücke entsteht derzeit nicht.

**Behebung.** Eintrag in pnpm-workspace.yaml und in der Soll-Liste des Guards gemeinsam entfernen
und den Guard um die Prüfung ergänzen, dass jede Ausnahme im Lockfile vorkommt.

**Stellen.** [pnpm-workspace.yaml:33](../../../pnpm-workspace.yaml) ·
[check-pnpm-supply-chain.sh:162](../../../scripts/check-pnpm-supply-chain.sh) ·
[pnpm-workspace.yaml:209](../../../pnpm-workspace.yaml)

### N113

**„Zuständige Berufsträgerin“ wird an drei Stellen verschieden bestimmt.**

Redundanz. Nachgestellt.

Verliert eine zugeordnete Person die Berufsträger-Eigenschaft und bleibt ihre ältere Zuordnung
bestehen, nennen Portal und Ereignis-Triage weiter diese Person, während Einrichtung und
Beschreibung die neue Berufsträgerin führen. Drei Abfragen bestimmen dieselbe Zuständigkeit mit
verschiedenen Bedingungen.

**Nachweis.**

Eigener DB-Test mit zwei Zuordnungen BERUFSTRAEGER (ältere Person später isProfessional=false,
jüngere true): Triage „Alt“, Portal „Alt“, Programm/Einrichtung „Neu“. tcmsZustaendigkeitTx verlangt
active, isProfessional und eine Rolle; die beiden anderen Abfragen prüfen nur active.

**Behebung.** Die Bedingung aus tcmsZustaendigkeitTx in eine gemeinsame Funktion ziehen und in
Triage und Portal verwenden; Test mit entzogener Berufsträger-Eigenschaft.

**Stellen.** [personen.ts:96](../../../apps/web/src/server/tcms/ereignisse/personen.ts) ·
`ansprechpartner.ts:23` (seit der Behebung entfernt) ·
[zustaendigkeit.ts:65](../../../apps/web/src/server/tcms/programm/zustaendigkeit.ts)

### N114

**TCMS-Health-Check existiert, wird aber nirgends aufgerufen.**

Redundanz. Am Code nachgelesen. Teilweise bestätigt.

Der Health-Check für das Tax-CMS ist fertig und getestet, wird aber von keiner Seite und keinem
Health-Endpunkt aufgerufen. Die Entwicklerdokumentation führt das als offenen Punkt; ein Ausfall
oder ein falsches Dienst-Token erscheint dort bis dahin nicht.

**Nachweis.**

Eigene Suche: checkTcms aus server/health/checks.ts:264 wird nur in
health/\__tests_\_/checks.test.ts verwendet (die gleichnamige Funktion in packages/config prüft
Umgebungswerte). checkFibu ist dagegen in /api/health und /api/health/detail eingebunden. Kein
übersehener Fehler, sondern dokumentierter offener Punkt: tcms-anbindung.md:310-314 „Noch in keine
Seite und nicht in /api/health/detail eingebunden (Betrieb bzw. Stufe 3)“.

**Behebung.** checkTcms wie checkFibu in /api/health/detail und die Integrationsseite einbinden, mit
Routentest für „nicht konfiguriert“, „ok“ und „Fehler“.

**Stellen.** [checks.ts:264](../../../apps/web/src/server/health/checks.ts) ·
[tcms-anbindung.md:310](../../../docs/development/tcms-anbindung.md)

### N115

**Dateiauslieferung zu TCMS-Verweisen doppelt umgesetzt, Fehlerverhalten schon verschieden.**

Redundanz. Am Code nachgelesen.

Die Auslieferung von Dateien zu Tax-CMS-Verweisen ist zweimal umgesetzt. Bei nicht erreichbarem
Objektspeicher liefert der Nachweis der Kanzlei eine klare 503-Antwort, Ereignis- und Portal-Anlagen
enden als allgemeiner Serverfehler.

**Nachweis.**

nachweis-download.ts:133 fängt Fehler um documentDownloadResponse ab und antwortet mit 503
„SPEICHER“. auslieferung.ts:129 wartet ohne catch darauf; eine Suche nach „catch“ in beiden
aufrufenden Routen ergibt keinen Treffer. Mandant, Zugriff, SHA-256 und Größe prüfen beide
Fassungen. Auch die gewöhnlichen Dokument-Downloads fangen den Speicherfehler nicht ab; die
Kanzlei-Nachweise sind also der bessere Sonderfall.

**Behebung.** nachweisAusliefern auf tcmsVerweisAusliefern umstellen und dort den Speicherfehler als
eigenes Ergebnis (503) abbilden; Test je Route mit werfendem Objektspeicher.

**Stellen.** [auslieferung.ts:129](../../../apps/web/src/server/tcms/abruf/auslieferung.ts) ·
[nachweis-download.ts:133](../../../apps/web/src/server/tcms/durchfuehrung/nachweis-download.ts) ·
[anlage/route.ts](../../../apps/web/src/app/api/staff/clients/[id]/tcms/ereignisse/anlage/route.ts) ·
[\[nachweisId\]/route.ts](../../../apps/web/src/app/api/portal/tcms/aufgaben/[id]/anlagen/[nachweisId]/route.ts)

### N116

**BWA-Import Addison und DATEV: fast gleicher Transaktionsblock doppelt.**

Redundanz. Am Code nachgelesen.

Der Addison- und der DATEV-Import der BWA enthalten denselben Transaktionsblock zweimal; nur Quelle
und Anteilswert unterscheiden sich. Korrekturen am Import müssen an beiden Stellen erfolgen.

**Nachweis.**

Beide Transaktionsblöcke in bwa/actions.ts gelesen: Zugriffsprüfung, Mandantenprüfung, Überspringen
vorhandener Perioden, bwaPeriod.create mit Positionen, Audit bwa.import und Zählung sind gleich.
Unterschiede: source „ADDISON“ bzw. „DATEV“ (auch im Audit) und sharePct: p.sharePct bzw. null.

**Behebung.** Gemeinsame Funktion für das Speichern geparster Perioden einführen (Quelle als
Parameter) und beide Importwege über die vorhandenen Tests absichern.

**Stellen.**
[bwa/actions.ts:157](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/actions.ts>) ·
[bwa/actions.ts:59](<../../../apps/web/src/app/staff/(protected)/clients/[id]/bwa/actions.ts>) ·
[BWA-IMPORT-MAPPING-001](../../fachkatalog/regeln/bwa-und-planung/bwa-import-mapping-001-strukturimport.md)

### N117

**Arbeitgeberteil speichern prüft Zugang und Schreiblimit doppelt und verbraucht das Kontingent
zweifach.**

Redundanz. Nachgestellt.

Jedes Speichern des Arbeitgeberteils zählt zweimal gegen das Schreiblimit des Kontakts, weil
saveEmployerAction Zugang und Limit nach dem gemeinsamen Wrapper erneut prüft. „Zu viele Aktionen“
erscheint dort nach 30 statt 60 Speicherungen in zehn Minuten.

**Nachweis.**

Aufrufe von checkPortalWriteLimit je Action gezählt: saveEmployerAction (ok:true) 2,
issueEmployeeInviteAction 1. Beide Aufrufe verwenden dieselbe Kontakt-ID; bei 60 Schreibvorgängen je
10 Minuten bleiben 30 Speicherungen.

**Behebung.** Die zweite Guard- und Limitprüfung in saveEmployerAction samt unnötiger Importe
entfernen; Test auf genau einen Limitaufruf je Speichern.

**Stellen.**
[payroll/actions.ts:32](<../../../apps/web/src/app/portal/(protected)/payroll/actions.ts>) ·
[payroll/actions.ts:20](<../../../apps/web/src/app/portal/(protected)/payroll/actions.ts>) ·
[rate-limit/index.ts:76](../../../apps/web/src/server/rate-limit/index.ts) ·
[PAYROLL-INTAKE-001](../../fachkatalog/regeln/mandat-und-zugriff/payroll-intake-001-getrennter-personalfragebogen.md)

### N118

**Manueller Nachrichtenabruf dupliziert den Worker und erzeugt je bekanntem Eintrag einen
fehlschlagenden INSERT.**

Redundanz. Am Code nachgelesen.

Der manuelle Nachrichtenabruf legt jeden Feed-Eintrag einzeln in eigener Transaktion an und verlässt
sich bei bekannten Einträgen auf den Unique-Fehler. Bei wiederholtem Abruf scheitert so für jeden
bekannten Eintrag ein INSERT; der Worker löst dieselbe Aufgabe bereits gebündelt.

**Nachweis.**

fetcher.ts öffnet je Feed-Eintrag eine eigene Transaktion mit taxNewsItem.create und übergeht nur
P2002. Der Worker entfernt Dubletten, fragt vorhandene Schlüssel ab und nutzt createMany mit
skipDuplicates in Blöcken.

**Behebung.** Einfügelogik des Workers als gemeinsame Funktion auslagern und im manuellen Abruf
verwenden; Test, dass ein zweiter Abruf ohne fehlschlagende INSERTs 0 neue Einträge meldet.

**Stellen.** [fetcher.ts:80](../../../apps/web/src/server/tax-news/fetcher.ts) ·
[tax-news-fetch.ts:103](../../../apps/worker/src/jobs/tax-news-fetch.ts)

### N119

**Doppelte Markierungsabbildung und ungenutzte Exporte in Subsumtion und Vollmacht.**

Redundanz. Am Code nachgelesen.

Die Abbildung der Engine-Markierungen auf Datenbankfelder steht doppelt in Web und Worker, obwohl
marking-data.ts sich als einzige Quelle bezeichnet. Dazu kommen sechs Exporte ohne produktiven
Aufrufer, zwei leere Importe und eine zweite hashToken-Funktion im Vollmachtsablauf.

**Nachweis.**

Suche über apps und packages: guardAnalysis kommt nur in Kommentaren vor, guardMarking und
guardResult werden nur in Tests aufgerufen, suggestMarkingsForResult, runLlmAnalysis und
fetchRawResult haben keinen Aufrufer. Der Worker schreibt die Feldabbildung aus marking-data.ts
nochmals aus. poa/sign-actions.ts:13-14 enthält zwei leere Importe, poa/sign/document/route.ts:35
eine eigene hashToken-Kopie neben server/poa/signing-token.ts.

**Behebung.** markingKey und markingCreateFields in ein gemeinsames Paket verschieben, ungenutzte
Exporte und leere Importe entfernen, hashToken aus signing-token.ts importieren; ein Test der
gemeinsamen Abbildung genügt.

**Stellen.** [risk-analyse-llm.ts:194](../../../apps/worker/src/jobs/risk-analyse-llm.ts) ·
`marking-data.ts` (seit der Behebung entfernt) ·
[_guards.ts:131](<../../../apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/_guards.ts>) ·
[research.ts:549](../../../apps/web/src/server/risk/research.ts) ·
[run-analysis.ts:74](../../../apps/web/src/server/risk/run-analysis.ts) ·
[raw-store.ts:70](../../../apps/web/src/server/risk/raw-store.ts) ·
[sign-actions.ts:13](<../../../apps/web/src/app/staff/(protected)/poa/sign-actions.ts>) ·
[document/route.ts:35](../../../apps/web/src/app/poa/sign/document/route.ts)

### N120

**Listen und Bezeichnungen der Termin- und Bescheidarten mehrfach gepflegt.**

Redundanz. Am Code nachgelesen.

Termin- und Bescheidarten sowie ihre Bezeichnungen werden an mehreren Stellen von Hand gepflegt; die
Zeitleiste nennt dieselbe Art anders als die übrigen Seiten. Eine neue Art muss an allen Stellen
nachgetragen werden.

**Nachweis.**

timeline/events.ts:302 und :318 enthalten eigene Bezeichnungen neben NOTICE_KIND_LABELS
(lib/domain-labels.ts:59) und SCHEDULE_LABELS (packages/tax/src/engine.ts:318), teils mit anderem
Wortlaut („USt-VA“ statt „USt-Voranmeldung“). KIND_VALUES steht gleichlautend in
notices/actions.ts:40 und notices/filings/actions.ts:25; auch tax-schedule/actions.ts und
tax-deadlines/group/page.tsx führen eigene Artenlisten. Eine inhaltliche Abweichung der Artenlisten
habe ich nicht gefunden.

**Behebung.** Artenlisten aus einer gemeinsamen Quelle ableiten und die Zeitleiste auf
SCHEDULE_LABELS und NOTICE_KIND_LABELS umstellen; Test, dass jede Enum-Art eine Bezeichnung hat.

**Stellen.** [events.ts:302](../../../apps/web/src/server/timeline/events.ts) ·
[events.ts:318](../../../apps/web/src/server/timeline/events.ts) ·
[domain-labels.ts:59](../../../apps/web/src/lib/domain-labels.ts) ·
[engine.ts:318](../../../packages/tax/src/engine.ts) ·
[notices/actions.ts:40](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/actions.ts>) ·
[filings/actions.ts:25](<../../../apps/web/src/app/staff/(protected)/clients/[id]/notices/filings/actions.ts>)

### N121

**Vier Formularhüllen mit gleichem Zweck und unterschiedlichem Verhalten.**

Redundanz. Am Code nachgelesen. Teilweise bestätigt.

Vier Formularhüllen lösen dieselbe Aufgabe mit unterschiedlichem Verhalten: ActionForm behält
Eingaben nach Fehlern, mandate-expansion/ActionForm verliert sie; Verbindungsfehler fangen nur
ExpansionForm und PayrollActionForm ab. Zwei der Hüllen heißen gleich.

**Nachweis.**

Alle vier Dateien gelesen. Falsch ist, dass nur ExpansionForm Verbindungsfehler abfängt:
PayrollActionForm hat ebenfalls try/catch („Aktion fehlgeschlagen. Bitte erneut versuchen.“). Ohne
catch sind ActionForm und mandate-expansion/ActionForm. Der Name ActionForm ist doppelt vergeben,
der Kommentar in mandate-expansion/action-form.tsx verweist für allgemeine Formulare ausdrücklich
auf die andere. Einbindungen: mandate-expansion 6, ExpansionForm 5, PayrollActionForm 5 Dateien.

**Behebung.** Auf eine Hülle mit Optionen (Reset nach Erfolg, Aktualisieren, Beschriftung,
Ergebnisdarstellung) zusammenführen und Eingabeerhalt, Doppelklick und Verbindungsfehler dort einmal
testen.

**Stellen.** `action-form.tsx:9` (seit der Behebung entfernt) ·
[action-form.tsx:117](../../../apps/web/src/components/action-form.tsx) ·
`expansion-form.tsx:4` (seit der Behebung entfernt) ·
[payroll-action-form.tsx:11](../../../apps/web/src/components/payroll-action-form.tsx)

### N122

**Toter Code: rund 60 ungenutzte Exporte, darunter abgelöste Schutzfunktionen mit eigenen Tests,
dazu eine ungenutzte Abhängigkeit und tote Spalten.**

Redundanz. Nachgestellt.

Mehrere Dutzend Exporte haben keinen Aufrufer in der Anwendung, darunter ältere Schreibfunktionen
der Einstellungen und zwei Funktionen, die nur noch Tests verwenden: lockGwgOnboardingUploadTx und
meldungsAnlagenZuordnen. Grüne Tests belegen dort Code, der zur Laufzeit nicht läuft. Auch die
Abhängigkeit xmlbuilder2 in apps/web ist ungenutzt.

**Nachweis.**

Eigene wortgenaue Suche von gut 50 Namen über die versionierten Dateien: im Anwendungscode kein
Aufrufer außerhalb der Definitionsdatei; bei rund 25 Exporten zusätzlich geprüft, dass der Name dort
nur in der Definition steht. lockGwgOnboardingUploadTx nur in reverification.test.ts, der Upload
nutzt revalidateOpenGwgInviteRevisionTx (gwg-onboarding/actions.ts:328 ff.). meldungsAnlagenZuordnen
nur in Tests und Regeltext TCMS-NACHWEIS-001. Vorsicht beim Löschen: createDocumentVersion,
ladeElsterUebermittlung und meldungsAnlagenZuordnen stehen im Fachkatalog, invalidateLicenseCache in
docs/operations/lizenz.md, checkTcms in docs/development/tcms-anbindung.md. xmlbuilder2 wird in
apps/web/src nicht importiert. Die Zeilenschätzungen habe ich nicht nachgerechnet, einzelne Namen
(z. B. in step-up-catalog.ts:27) nicht geprüft.

**Behebung.** In einem eigenen Commit zuerst die beiden abgelösten Funktionen samt Tests und
Katalogverweisen entfernen, danach die ungenutzten Schreibfunktionen und xmlbuilder2; als
Regressionsprüfung Typprüfung, Web-Tests und Fachkatalog-Prüfung laufen lassen.

**Stellen.** [reverification.ts:327](../../../apps/web/src/server/gwg/reverification.ts) ·
[verweis.ts:286](../../../apps/web/src/server/tcms/durchfuehrung/verweis.ts) ·
[modules.ts:120](../../../apps/web/src/server/settings/modules.ts) ·
[n8n.ts:268](../../../apps/web/src/server/settings/n8n.ts) ·
[privacy/service.ts:59](../../../apps/web/src/server/privacy/service.ts) ·
[state.ts:67](../../../apps/web/src/server/license/state.ts) ·
[package.json:83](../../../apps/web/package.json) ·
[schema.prisma:3336](../../../packages/db/prisma/schema.prisma)

### N123

**Gleichlautende Hilfsfunktionen und Tabellen, die bisher nicht auseinanderlaufen.**

Redundanz. Am Code nachgelesen.

Mehrere kleine Hilfsfunktionen und Beschriftungstabellen sind kopiert und liefern heute gleiche
Ergebnisse. Sicherheitsrelevant ist die dreifache Prüfung des Rücksprungziels nach der Anmeldung:
Eine Verschärfung an einer Stelle würde die beiden anderen nicht erreichen.

**Nachweis.**

Selbst verglichen: safeStaffReturnTo dreimal mit gleichen Bedingungen (login/actions.ts:426,
login/page.tsx:23, login/password/route.ts:11), hashToken dreimal SHA-256 hex,
parseListPage/clampListPage gleichwertig, findFreeSlot ohne Unterschied im diff, Tabellen für
DSGVO-Typ, Vollmachtstatus, Rolle und Akteurstyp textgleich, ebenso die beiden Blöcke in
attachment-delivery.ts. Einschränkungen: In bundled-workflows.ts ist nur der Rahmen gleich, die
Knotenprüfung unterscheidet sich; normalized() in invite-draft-revision.ts behandelt zusätzlich
bigint und Uint8Array. Die Schätzung von 200 bis 250 Zeilen habe ich nicht geprüft.

**Behebung.** safeStaffReturnTo in ein eigenes Modul mit Test ziehen und hashToken sowie
lib/list-page.ts gemeinsam nutzen; die übrigen Tabellen bei Gelegenheit nach lib/domain-labels.ts
verschieben.

**Stellen.** [login/actions.ts:426](<../../../apps/web/src/app/staff/(auth)/login/actions.ts>) ·
[login/page.tsx:23](<../../../apps/web/src/app/staff/(auth)/login/page.tsx>) ·
[password/route.ts:11](<../../../apps/web/src/app/staff/(auth)/login/password/route.ts>) ·
[document/route.ts:35](../../../apps/web/src/app/poa/sign/document/route.ts) ·
[signing-token.ts:16](../../../apps/web/src/server/poa/signing-token.ts) ·
[magic-link.ts:18](../../../apps/web/src/server/auth/magic-link.ts) ·
[_list-data.ts:32](<../../../apps/web/src/app/staff/(protected)/tax-deadlines/_list-data.ts>) ·
[attachment-delivery.ts:90](../../../apps/web/src/server/inbox/attachment-delivery.ts)

### N124

**Toter Upload- und Einstellungscode, darunter ein Schreibweg ohne Vorab-Journal.**

Redundanz. Am Code nachgelesen.

Mehrere exportierte Funktionen in Speicher- und Einstellungsmodulen haben keinen produktiven
Aufrufer mehr. Sie halten einen zweiten, ungenutzten Schreibweg am Leben und werden nur noch durch
Tests oder Re-Exporte berührt.

**Nachweis.**

Wortsuche im ganzen Repo: commitDocumentFromBytes kommt nur als Export, in Kommentaren, in einer ADR
und in Testattrappen vor. getBucketForClassification hat nur den Export und einen Test,
writePortalInboxRetention keinen Aufrufer (genutzt wird die Tx-Variante). writeSmtpConfig,
deleteSmtpConfig und writeMailDispatch werden nur re-exportiert und in settings-atomicity-db.test.ts
aufgerufen.

**Behebung.** Ungenutzte Exporte samt Attrappen und Verweisen entfernen und die Einstellungstests
auf die tatsächlich genutzten Tx-Varianten umstellen.

**Stellen.** [src/service.ts:1148](../../../packages/storage/src/service.ts) ·
[client.ts:81](../../../packages/storage/src/client.ts) ·
[retention-settings.ts:44](../../../apps/web/src/server/inbox/retention-settings.ts) ·
[smtp-settings.ts:190](../../../packages/mail/src/smtp-settings.ts) ·
[smtp-settings.ts:219](../../../packages/mail/src/smtp-settings.ts) ·
[dispatch-settings.ts:45](../../../packages/mail/src/dispatch-settings.ts)

### N125

**Stundensatz je Zeiteintrag ist ungenutzt: Feld wird nirgends gesetzt.**

Redundanz. Am Code nachgelesen.

FEATURES.md sagt einen Stundensatz je Zeiteintrag zu, die Anwendung bietet aber keine Eingabe dafür
und setzt das Feld nirgends. Die Spalte in der Abrechnung zeigt daher immer „Default“, und der Zweig
für den eigenen Satz wird nie erreicht.

**Nachweis.**

Suche nach hourlyRate in apps, packages und scripts: gelesen in billing/actions.ts:122
(`e.hourlyRate ? … : data.hourlyRate`) und angezeigt in billing/page.tsx:137; geschrieben wird das
Feld außerhalb von Tests nirgends. startTimerAction, der einzige Anlageweg für Zeiteinträge, setzt
es nicht. FEATURES.md:726 sagt `Stundensatz pro Eintrag` zu, die Regel nennt einen individuellen
oder vorgegebenen Stundensatz. Hängt mit die widerlegte Meldung zusammen, das genau deshalb
widerlegt wurde, weil das Feld nie gesetzt wird.

**Behebung.** Entweder Eingabe beim Zeiteintrag ergänzen und die Vorschau darauf abstimmen oder
Spalte, Zweig und Zusage in FEATURES.md und Regel entfernen; Test entsprechend der Entscheidung.

**Zu entscheiden.** Soll es individuelle Stundensätze je Zeiteintrag geben, oder entfällt die
Zusage?

**Stellen.**
[billing/actions.ts:122](<../../../apps/web/src/app/staff/(protected)/clients/[id]/billing/actions.ts>) ·
[billing/page.tsx:137](<../../../apps/web/src/app/staff/(protected)/clients/[id]/billing/page.tsx>) ·
[time/actions.ts:53](<../../../apps/web/src/app/staff/(protected)/time/actions.ts>) ·
[FEATURES.md:726](../../../FEATURES.md) ·
[INV-TIME-ENTRY-CLAIM-001](../../fachkatalog/regeln/rechnungen/inv-time-entry-claim-001-zeiteintraege.md)
