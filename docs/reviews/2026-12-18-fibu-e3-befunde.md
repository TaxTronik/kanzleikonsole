# Behebung der Befunde E3.1 bis E3.6 aus dem Abschluss F8, am 18. Dezember 2026

Auftrag der Koordination nach Reys Freigaben vom 18.12.2026 zu den Befunden des
[Abschlussberichts F8](2026-12-17-fibu-abschluss.md) (Kennungen `K-…`) und des Abschnitts
„Abschluss F8“ der fibu-Checkliste (Kennungen `D-…`). Keine Regel ist freigegeben, kein
`approved`, `reviewer`, `reviewed_at` oder `reviewed_content_hash`; neues Verhalten steht als
ungeprüfter Entwurf in den Regeln. Keine echten Daten, keine ELSTER-Übermittlung, Demodaten nur
mit Platzhalternamen.

**Reys Freigaben, im Wortlaut (über die Koordination):**

- „E3.1 – muss gefixt werden. Hier auch E-Mail Notification an die Betreuung vorbereiten.“
- „E3.2 fixen.“, „E3.3 fixen.“, „E3.4 fixen.“, „E3.5 fixen.“
- „E3.6 fixen; ebenfalls in das ACP der kanzleikonsole einbauen.“

**Geprüfter Stand:** Konsole `main` `92fbe1de`, Branch `claude/fibu-e3-befunde`; fibu `main`
`f652ddb`, Branch `e3-befunde` (Vertragsänderungen, eigener Pull-Request). Den vendorten Vertrag
nennt der Abschnitt [Vertrag](#vertrag-aus-fibu).

## Übernommene Punkte

| Freigabe | Befund                                                                                                                            | Herkunft                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| E3.1     | K-T01 Rückfragen ohne Portal-Thread; K-R03 Portal-Postfach                                                                        | [Abschluss, Technik](2026-12-17-fibu-abschluss.md#offen-technik), [Rey](2026-12-17-fibu-abschluss.md#offen-rey)             |
| E3.2     | K-T14 Portal 200 statt 404; K-R04 Prüferseiten bei ausgeschaltetem Modul, Sperrseite nach dem Widerruf                            | ebenda                                                                                                                      |
| E3.3     | K-R02 abgewiesene Eingaben bei `UNGUELTIG`; fibu D-83 (Grund-Codes, `ExportZeile.error`, `KEIN_ZUGRIFF` ohne Grund); K-R01 bleibt | ebenda; fibu, Abschluss F8, D-83                                                                                            |
| E3.4     | K-T03 Belegfluss Upload → Konsole-Worker → fibu nicht im E2E                                                                      | ebenda                                                                                                                      |
| E3.5     | K-T02 Herkunft der Beleg-IDs als Feld am Dokument                                                                                 | ebenda; [F7, Nachtrag 2](2026-12-17-fibu-uebernahme-konsole.md#nachtrag-2-17-dezember-2026-entscheidung-a-zu-den-beleg-ids) |
| E3.6     | fibu D-64 Lebenszeichen des Workers; Lebenszeichen des Konsole-Workers im Admin-Bereich (K-T11, Teil)                             | fibu, Abschluss F8, D-64; Abschluss K-T11                                                                                   |

Entfallen nach Nachtrag der Koordination (Rey, 18.12.2026: „Zur Übernahme – wir brauchen rein gar
nichts davon. Weiterhin alles Greenfield.“): der Quittungsweg der Übernahme im E2E (Teil von K-T03)
und ein Herkunftswert „Übernahme“ am Dokument (Teil von K-T02). Die Übernahme-Funktion der Konsole
hat F7 entfernt (`824ce0f7`, Basis dieses Pull-Requests nach dem Rebase).

## Checkliste

- [x] **E3.1 Rückfragen über das Postfach (K-T01, K-R03).** Die Mandantin stellt eine Frage im
      Portal: Die Konsole prüft Nachrichtenfach, Kontakt und Mandat, ruft `portalFrageStellen` nur
      mit dem Belegbezug, legt unter der zurückgegebenen ID den Thread mit der Frage als erster
      Nachricht an und plant die E-Mail an die Betreuung ein; scheitert der Thread, nimmt sie die
      Frage in fibu zurück. Die Kanzlei antwortet in der Mandantenakte: fibu vermerkt die ID der
      Nachricht, die die Konsole danach in den Thread schreibt; eine Rücknahme endet mit einem
      festen Vermerk im Thread. fibu erhält keinen Text (Vertrag aus fibu, siehe unten).
      Nachweise: `taxone/__tests__/aktionen.test.ts` beider Bereiche (Rückfragen-Blöcke),
      `server/fibu/taxone/__tests__/rueckfragen.test.ts`, E2E `27-fibu-taxone` Schritt 5 (Frage,
      Thread, eingeplante E-Mail ohne Text, Antwort der Kanzlei, Anzeige im Portal).
- [x] **E3.1 E-Mail an die Betreuung.** Über die Mail-Outbox (Anlass `taxone-rueckfrage`, je
      Empfänger ein Auftrag), ohne Fragetext und Mandantennamen, nur Name und Link auf die
      Fragen der Mandantenakte. Empfänger: Zuständigkeiten des Mandanten, aktive Personen der
      Kanzlei mit aktuellem Zugriff, sonst ADMIN/PARTNER; vor jedem Versand erneut geprüft.
      Nachweise: `benachrichtigung.test.ts` (7), `outbox-relevance.test.ts`, `resend.test.ts`,
      `mail-outbox.test.ts` (Worker).
- [x] **E3.2 Portal: 404 statt 200 (K-T14).** Ursache war `portal/(protected)/loading.tsx`: Die
      Suspense-Grenze schickte Status 200, bevor eine Seite `notFound()` rief. Die Datei ist
      entfernt (der Platzhalter aus Review-Befund P-07 entfällt im Portal). Weitere betroffene
      Einstiege gesucht: kein weiteres `loading.tsx` und keine Suspense-Grenze über einer Seite
      im Portal oder in der Prüferansicht. Nachweise: Struktur-Guard
      `src/__tests__/seiten-statuscodes.test.ts`, E2E `28-statuscodes.spec.ts` (unbekannter Pfad,
      Anforderung, Verlauf je 404; Startseite 200).
- [x] **E3.2 Prüferseiten bei ausgeschaltetem Modul (K-R04).** 404 statt „Kein Zugriff“, mit und
      ohne Freigabe. Nachweis: `seite.test.ts` („Modul aus: 404“); 404 als HTTP-Status ergibt sich,
      weil über `/staff/pruefer` keine Suspense-Grenze liegt (Struktur-Guard).
- [x] **E3.2 Sperrseite nach dem Widerruf.** Eine Freigabe, die die Konsole nicht mehr als nutzbar
      führt, war schon 404; neu ist 404 auch, wenn fibu beim Lesen `FREIGABE_NICHT_GUELTIG`
      meldet (bisher „Kein Zugriff“ mit 200). Nachweis: `seite.test.ts` („Freigabe in fibu
      widerrufen“), Gegenprobe mit anderem Grund.
- [x] **E3.3 Feste Fehlercodes (K-R02, D-83).** fibu nennt bei `UNGUELTIG` je Feldpfad Prüfcodes
      aus `UNGUELTIG_GRUENDE` (111). Die Konsole zeigt je Code den festen Text aus
      `server/fibu/ungueltig-texte.ts` (vollständig, `satisfies`), mit Zeilennummer aus dem Pfad;
      Werte, die kein Code sind, nie. Nachweis: `zustand.test.ts` (Codes, Zeile, ganze Anfrage,
      fremder Wert, Vollständigkeit).
- [x] **E3.3 `ExportZeile.error` (D-83).** Statt Freitext der Fehlercode aus `AUFTRAG_FEHLERCODES`;
      der Jahresabschluss zeigt dazu einen festen Text. Nachweis: `zustand.test.ts`
      (`auftragFehlerText`).
- [x] **E3.3 `KEIN_ZUGRIFF` ohne Grund (D-83).** Der Hinweis „Kein Zugriff“ nennt den festen Text
      zum Verweigerungsgrund des Dienstes. Nachweis: `zustand.test.ts`, `seite.test.ts`.
- [x] **E3.3 K-R01 bleibt.** Die bereinigte Meldung bei `TAXONE_ABGELEHNT` bleibt die einzige
      Ausnahme; die Aktionstests der Rückfragen prüfen sie erneut („zu viele offene Fragen“).
- [ ] **E3.4 Belegfluss im E2E (K-T03).** Der Job `e2e-paranoid` startet einen Konsole-Worker;
      `27-fibu-taxone` prüft Herkunft des Dokuments, Annahme durch fibu (Bindung mit
      Annahmezeitpunkt) und den Eintrag im Eingang. Offen bis zum ersten grünen CI-Lauf (lokal
      nicht gelaufen, siehe Prüfläufe).
- [x] **E3.5 Eingangsweg am Dokument (K-T02).** Migration `20261218100000_document_origin`: Spalte
      `origin` (`STAFF_UPLOAD`, `PORTAL_UPLOAD`, `FIBU_PICKUP`, `OTHER`) mit Trigger
      `document_origin_immutable`; Nachtrag für den Bestand über die Bindung (Abholung). Gesetzt in
      Kanzlei-Upload, Portal-Upload, Formular-Upload, taxone-Eingang, Mandantenpost, Anlage im
      Tax-CMS-Portal und Abholung. Kein Wert „Übernahme“ und keine Herkunft der ID: Die Übernahme
      entfällt (Nachtrag der Koordination, Rey: „Weiterhin alles Greenfield.“); die ID vergibt immer
      die Konsole. Nachweise: `document-origin.test.ts` (DB), `fibu-abholung-db.test.ts`, E2E
      `27-fibu-taxone` (Portal-Upload).
- [x] **E3.6 Lebenszeichen (D-64, K-T11).** fibu: Lebenszeichen in der Datenbank, `GET /v1/health`
      mit `worker`. Konsole: Redis-Schlüssel je Worker-Prozess; `/staff/admin/jobs` zeigt beide mit
      festen Texten; Healthcheck des fibu-Workers in `docker-compose.fibu.yml` über das Alter der
      Datei des Lebenszeichens, doctor zeigt `FIBU_worker_leben`. Die `FROM`-Zeilen der Dockerfiles
      sind unverändert. Nachweise: `worker-lebenszeichen.test.ts` (Web), `lebenszeichen.test.ts`
      (Worker), `fibu-compose.test.mjs`, `ops-fibu.test.sh` (doctor).

## Vertrag aus fibu

Die Vertragsänderungen (Punkte 1, 3 und 6) stehen in TaxTronik/fibu#22; die Konsole vendort sie mit
`scripts/fibu/sync-contract.mjs --commit` aus dessen Kopf `1e844d7` (`guard:fibu-contract` grün).
Gegenüber dem zuerst vendorten `7f1278f` ändert sich am Vertrag nichts: `3dc2ea6` korrigiert den
Healthcheck des API-Images, den die E2E dieses Pull-Requests über `scripts/fibu/dienst-lib.sh`
(„running healthy“) und die Compose für `fibu-api` nutzen (CI-Lauf 2196 in fibu, Nachtrag dort).

## Konflikte und Abweichungen (gemeldet, nicht still aufgelöst)

- **Wer die Thread-ID vergibt.** Der Auftrag nennt „fibu erhält nur die Thread-ID“. Der vendorte
  taxone-Kern vergibt die ID einer Frage selbst und verlangt einen Text; eine ID von außen
  bräuchte eine Änderung in taxone. fibu vergibt deshalb die ID, die Konsole legt ihren Thread
  darunter an. Den Text erhält fibu nicht.
- **Antworten direkt im Posteingang.** Eine Antwort unter `/staff/inbox` setzt den Vermerk in fibu
  nicht; die Frage gilt dort weiter als offen. Antworten mit Vermerk nur in der Mandantenakte.
- **Recht für Mandantenpost.** Das Postfach verlangt `PORTAL_INBOX_MANAGE` (Datenbank). Wer nur ein
  fibu-Recht hat, sieht in der Mandantenakte die Frage ohne Text und kann nicht antworten (fester
  Text); die E-Mail erhält er als Zuständiger trotzdem.
- **Ladezustand im Portal.** Ohne `loading.tsx` wartet die Navigation im Portal, bis die Seite fertig
  ist (Review-Befund P-07 im Portal zurückgenommen). Der Kanzleibereich behält seinen Platzhalter
  und damit dieselbe 200-Antwort bei `notFound()` (neuer offener Punkt unten).
- **Fragetexte im Betreff.** Der Betreff des Threads beginnt mit „Frage: “ und dem Anfang der Frage,
  wie es fibu für das Postfach vorsah; der Betreff ist Teil des Threads und für die Kanzlei sichtbar.

## Offen

- [ ] E2E-Belegfluss (E3.4): erster grüner Lauf von `e2e-paranoid` mit Konsole-Worker.
- [ ] Kanzleibereich: `staff/(protected)/loading.tsx` antwortet bei `notFound()` ebenfalls mit 200
      (gleiche Ursache wie K-T14, nicht Teil des Auftrags).
- [ ] Prüferansicht: ein E2E mit echtem Prüferkonto und Widerruf (K-T07) fehlt weiter; der Status
      404 ist über Unit-Test und Struktur-Guard belegt, nicht gegen den laufenden Server.
- [ ] Antworten aus dem Posteingang an fibu melden; Auswahl der Empfänger zusätzlich nach dem Recht
      für Mandantenpost (Entscheidung offen).
- [ ] Systemvorlage `taxone-rueckfrage-betreuung` per Migration anlegen (bis dahin der Ersatztext).
- [ ] Nachrichten aus fibu an die Mandantin (Abholung `NACHRICHT`) bleiben ohne Erzeuger in fibu
      und im Worker zurückgestellt.
- [ ] Fachliche Freigabe der geänderten Regeln (alle `unreviewed`).

## Prüfläufe

Geprüfter Stand: Konsole `44d9985b` (Basis `92fbe1de`), vendorter Vertrag fibu `7f1278f`
(TaxTronik/fibu#22). Linux-Container `node:24.24.0-bookworm` mit LF-Export des Stands, eigene
PostgreSQL 18 je Lauf (Dev-Stack nicht berührt).

| Prüfung                                                                                        | Ergebnis                   |
| ---------------------------------------------------------------------------------------------- | -------------------------- |
| `pnpm install --frozen-lockfile`, Prisma-Client                                                | 0                          |
| `pnpm lint` (mit `guard:paranoid-e2e`, `guard:demo-namen`)                                     | 0                          |
| `pnpm test:ops`                                                                                | 0                          |
| `pnpm fachkatalog:check` (94 Regeln), `fachkatalog:diff` gegen PR- und Branch-Basis `92fbe1de` | 0, 35 Fachpfade zugeordnet |
| Typecheck Web und Worker                                                                       | 0                          |
| Unit: Web 7701, Worker 625, Mail 199, Config 191                                               | bestanden                  |
| Migrationen (`db:migrate:deploy`), `verify:migration-ledger`, `db:sql:check`                   | 0                          |
| DB-Suiten: `@taxtronik/db` 1051, Worker 177, Mail 3, Web 346                                   | bestanden                  |
| gitleaks 8.29.0 über `92fbe1de..44d9985b`                                                      | kein Fund                  |

Lint und Unit-Tests liefen auf dem Stand unmittelbar vor dem Nachtrag „keine Übernahme“; nach ihm
liefen Lint, Typecheck (Web, Worker), Fachkatalog und alle DB-Suiten erneut auf `44d9985b`.
Im ersten DB-Lauf wichen die von Hand geschriebene kanonische Triggerdatei und die Erwartung
der CHECK-Namen von PostgreSQL ab (`db:sql:check`, `document-origin.test.ts`); beides ist
vor dem Commit behoben.

Nicht lokal gelaufen: `e2e-paranoid` (Belegfluss, Rückfrage, Statuscodes) und der Vertragstest.
Beide bauen fibu aus dem vendorten Commit und brauchen ihn auf einem öffentlichen Zweig; sie
folgen mit der CI dieses Pull-Requests nach dem Fast-Forward von TaxTronik/fibu#22.

### Nachtrag 18.12.2026: neuer Kopf von TaxTronik/fibu#22

Der Commit nach `fd937cef` vendort fibu `1e844d7` statt `7f1278f`; nur `VENDOR.json` ändert sich
(Guard grün).
Die Prüfläufe oben bleiben gültig, weil die 28 Vertragsdateien gleich sind. Grund und Nachweise
stehen im Abschnitt „Vertrag aus fibu“ und im fibu-Bericht (Nachtrag E3, Prüfläufe).

### Nachtrag 18.12.2026: Rebase auf `824ce0f7`

Basis jetzt Konsole main `824ce0f7` (F7: Übernahme-Funktion der Konsole entfernt); fibu main ist
`1e844d7` mit TaxTronik/fibu#22. Konflikte nur in `CHANGELOG.md` (beide Einträge unter
„Geändert“ behalten) und im erzeugten `fachkatalog-voll.json` (neu erzeugt). `FIBU-NACHWEIS-001`
vereinte sich ohne Konflikt: Abschnitt „Übernahme von Altbeständen entfällt“ aus F7 und
„Eingangsweg am Dokument“ aus E3 stehen nebeneinander.

Erneut geprüft auf dem rebasten Arbeitsbaum (Baum `d76bb480`, Linux-Container, eigene PostgreSQL 18):
`pnpm lint` 0, `fachkatalog:check` 0 (94 Regeln), Diff-Gate gegen PR- und Branch-Basis `824ce0f7`
erfüllt (35), Typecheck Web und Worker 0; Unit: Web 7701, Worker 625, Mail 199 bestanden;
Migrationen, Ledger und `db:sql:check` 0; DB-Suiten `@taxtronik/db` 1051, Worker 168 (ohne die
mit F7 entfernte Suite der Übernahme), Web 346 bestanden. Der erste Unit-Lauf im Container scheiterte,
weil mein Skript die Testumgebung erst nach den Unit-Schritten setzte (Ladefehler „ENV-Validierung
fehlgeschlagen“); der Lauf mit der Umgebung war grün.

### Nachtrag 18.12.2026: erste CI von TaxTronik/kanzleikonsole#36

Stand `51d3786b`. build-images 2228 bestanden. ci 2229 mit drei roten Jobs, security 2230 rot:

- **Format, Guards, Fachkatalog:** `prettier --check` beanstandete `27-fibu-taxone.spec.ts` und
  `ungueltig-texte.ts`. Ursache: lokal liefen `pnpm lint` und `fachkatalog:check`, nicht
  `pnpm format:check`. Behoben mit `prettier --write`; alle 67 gegenüber main geänderten Dateien
  danach ohne Befund.
- **E2E Paranoid:** 262 bestanden, 2 rot, beide Fehler der neuen Tests, nicht der Funktion.
  `27-fibu-taxone` Schritt 5 prüfte die Antwort der Kanzlei in der Datenbank, sobald ihr Text
  sichtbar war; sichtbar war aber schon der Text im Eingabefeld, die Aktion lief noch (Screenshot:
  Schaltfläche „Antworten“ im Wartezustand). Jetzt wartet der Test per `expect.poll` auf die
  gespeicherte Nachricht, lädt neu und prüft, dass kein Antwortfeld mehr da ist und die Antwort
  angezeigt wird. `28-statuscodes` rief `/portal` als Gegenprobe auf; das ist keine Seite (404),
  die Übersicht ist `/portal/dashboard`. Die übrigen Schritte von `27` liefen durch: Belegfluss
  Upload → Konsole-Worker → fibu (Bindung mit Annahmezeitpunkt, Eingang im Portal), Frage als Thread,
  E-Mail an die Betreuung ohne Text. fibu startete aus `1e844d7` gesund.
- **Migrations, RLS, Drift:** `staff-search-candidates.test.ts` (`packages/db`) mit „Hook timed
  out in 10000ms“; von dieser Änderung nicht berührt, lokal bestanden (1051); als Last des Runners
  bewertet, der nächste Lauf prüft es erneut.
- **security.yml:** Job „Produktionsimages und ClamAV-Engine“ rot wegen `n8nio/n8n:3.4.5` (2
  blockierende CRITICAL), wie auf main; nicht Teil dieses Auftrags.

Nach der Korrektur: ESLint der geänderten Dateien, `guard:paranoid-e2e` und Typecheck von
`apps/e2e` grün. Die E2E selbst prüft erst der nächste CI-Lauf.
