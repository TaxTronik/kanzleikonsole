# Bedienproben zum Umbau (30. Dezember 2026)

- Auftrag: die beiden im Umbau zugesagten Bedienproben. Zwei Personen bearbeiten dieselbe GwG-Prüfung, auch nach „Zurück“ (Etappe 4, Rest von M33 aus der [Vollprüfung](2026-12-21-vollpruefung.md)); Anmeldelink des Portals in einem anderen Browser als Chromium.
- Geprüfter Stand: Produktionsbuild von `843683827` vor der Behebung und ein Build mit der Behebung aus `d82994f35`. Von diesem Commit wich er nur bei Regeltexten und beim Anlegen eines neuen Wissensartikels ab.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Browser: Chromium 159.0.8154.6 (Headless Shell) und Firefox 159.0, beide aus Playwright.
- Umgebung: Kanzlei, Portal und Worker wie im CI-Job `e2e-paranoid`, eigene PostgreSQL, Platzhalterdaten. „Zurück“ und Anmeldelink zusätzlich über einen TLS-Proxy, weil Browser Cookies und Speicherung über HTTPS anders behandeln.
- Regeln: GWG-RISK-REVIEW-001, GWG-IDENTIFICATION-EVIDENCE-001, GWG-BENEFICIAL-OWNERS-001, GWG-REPRESENTATIVE-AUTHORITY-001, CLIENT-OFFBOARDING-001
- Vorgehen: Umsetzung und Prüfung durch KI. Eine fachliche Freigabe ist damit nicht verbunden.

## Ergebnis

Die Hinweise bei zwei Bearbeitern und der Anmeldelink verhalten sich in beiden Browsern wie vorgesehen. „Zurück“ zeigte in Chromium einen Fehler, der vorhandene Angaben überschreiben konnte. Er ist behoben und in beiden Browsern nachgeprüft.

## Checkliste

### Zwei Personen, dieselbe Prüfung

Beide öffnen die Seite, Anna speichert, danach Erika mit einem anderen Wert. In allen fünf Masken bleibt Annas Wert gespeichert, und ein sichtbarer Hinweis erscheint.

- [x] Allgemeine Angaben: Erikas Eingabe bleibt im Feld, der Hinweis nennt Annas Wert.
- [x] Anteil: Erikas Eingabe bleibt im Feld, die Meldung sagt, dass nichts gespeichert wurde.
- [x] Rechtsträger-Angaben und Ausweis: Das Feld zeigt Annas Wert, der Hinweis nennt Erikas ersetzte Eingabe.
- [x] Risikobewertung: Erikas Auswahl bleibt stehen, Speichern ist gesperrt, bis sie „Gespeicherten Stand übernehmen“ wählt.
- [x] Danach gilt Erikas erneute Eingabe in allen fünf Masken.

### „Zurück“ und Neuladen

Anna lässt teils eine Eingabe offen und verlässt die Seite, Erika speichert, Anna kommt zurück und speichert.

- [x] Zurück innerhalb der Anwendung: Die Seite zeigt noch den alten Stand, der Server weist das Speichern ab. Erikas Wert bleibt.
- [x] **Behoben: Zurück auf eine neu geladene Seite.** Chromium setzte frühere Kreuze und Auswahlen in die neue Seite ein, neben die neue Revision. Drei Folgen, jeweils vor der Behebung beobachtet:
  - Ein altes „kein Registereintrag“ löschte Erikas neue Registernummer.
  - Die Bestätigung der Freigabe war wieder angekreuzt, obwohl sich der Prüfstand geändert hatte.
  - Die Risikobewertung zeigte die alte Auswahl und speicherte eine andere.
- [x] Ursache: Den Formularen fehlte `autoComplete="off"`. Einstellungen, Stammdaten und Listenfilter hatten es bereits. Es steht jetzt an allen Formularen der GwG-Prüfung.
- [x] Dieselbe Ursache an anderen Stellen: Bearbeiten eines Wissensartikels (in Chromium nachgestellt, der alte Titel überschrieb den neuen), Übergabe und Mandatsende, Zuständigkeiten einer Kontrolle im Tax-CMS. Die letzten beiden sind am gerenderten Formular geprüft, nicht im Browser.
- [x] Nachweis: `33-zurueck.spec.ts` (ohne Behebung in Chromium rot), `page-render.test.tsx`, `calendar-dates.test.tsx`, `kontrollen.test.tsx` (ohne Behebung zusammen 5 Tests rot).
- [x] Eigenes Speichern, weg, zurück, erneut speichern: kein falscher Konflikt, der gespeicherte Wert steht im Feld.
- [x] Regressionstests gegen PostgreSQL erneut ausgeführt: `zwei-bearbeiter-db`, `rollenbereich-db`, `mandantenart-db`, `mandatsorganisation-db`, `erfolgsmeldung-db`, `articles-db`, 165 Tests ohne Fehler.

### Anmeldelink des Portals

- [x] Link anfordern, aus der Mail öffnen, bestätigen: in Chromium und Firefox angemeldet.
- [x] Auch ohne JavaScript und bevor die Skripte geladen sind. Der Browser sendet die eigene Herkunft, der Server antwortet mit 303, und das Token steht nicht im Referer.
- [x] Gegenprobe: Mit der früheren Richtlinie `no-referrer` senden beide Browser `Origin: null`, und die Anmeldung scheitert mit 500.

### Offen

- [ ] **Safari (WebKit)** ist für beide Proben ungeprüft, es war lokal nicht verfügbar. Ausstehend: beide Proben einmal in Safari.
- [ ] Die Rückkehr aus dem Seitenspeicher des Browsers (Back/Forward Cache) trat in keinem der beiden Browser auf. Die Seite behielte dabei ihren alten Stand samt Revision, und der Server wiese das Speichern ab wie beim Zurück innerhalb der Anwendung. Belegt ist das nur für diesen Fall.
- [ ] Formulare, deren Auswahlfelder und Kreuze im Zustand der Seite liegen und die nicht zur GwG-Prüfung gehören, können in Chromium nach „Zurück“ etwas anderes zeigen, als sie senden. Ein Überschreiben folgt daraus nicht. Sie sind nicht einzeln geprüft. Teilweise überholt, siehe Nachtrag.

## Nachtrag vom 30. Dezember 2026: Gegenprüfung

Die Gegenprüfung fand denselben Fehler in weiteren Formularen. Anders als oben angenommen, konnten alte Eingaben auch dort neuere überschreiben. Regeln: DSGVO-REQUEST-EVIDENCE-001, CLIENT-ASSISTANCE-001, DSGVO-CONSENT-SNAPSHOT-001.

- [x] DSGVO-Antrag: Ein alter Antwortweg überschrieb den neueren, und der Prüfhaken stand an einem Paket, das niemand geprüft hatte.
- [x] Eigen- und Bewirtungsbelege: Ein alter Entwurf überschrieb die neuere Fassung, in der Kanzlei und im Portal. Die Prüfbestätigung für Fassung 2 stand an Fassung 4.
- [x] Einwilligungserfassung der Kanzlei: Das Kreuz zeigte etwas anderes, als gespeichert wurde.
- [x] Ursache: `autoComplete="off"` musste jedes Formular selbst setzen. Jetzt setzt es die gemeinsame Formularhülle (`components/action-form.tsx`) für alle Formulare, die sie verwenden; die einzelnen Angaben dort entfallen. Damit gilt es auch für Länderstände, Kenntnisnahmen und Kontrollaufgaben im Tax-CMS. Diese drei sind nicht im Browser geprüft.
- [x] Nachweis: `33-zurueck.spec.ts` gegen zwei Produktionsbuilds in Chromium 159.0.8154.6 und Firefox 159.0. Ohne die Behebung (`36cd61aeb`) scheitern in Chromium alle sechs neuen Fälle, mit ihr bestehen alle neun Fälle in beiden Browsern. `action-form.test.tsx` prüft die Hülle.
- [x] Folge für die Bedienung: Ungespeicherte Eingaben sind nach „Zurück“ auf eine neu geladene Seite oder nach dem Neuladen verworfen, auch beim Anlegen neuer Einträge. Felder mit eigener Angabe, etwa Adresse und Kennwort der Anmeldung, füllt der Browser weiter aus.
- [ ] Offen: Eingaben ohne diese Hülle, zum Beispiel die Vorlagen-Editoren der Verwaltung und die Zuweisung im Posteingang. Sie können in Chromium nach „Zurück“ noch eine alte Auswahl zeigen. Sie sind nicht einzeln geprüft.

## Nachtrag vom 30. Dezember 2026: Listen mit Obergrenze und Vertretung

Produktionsbuild von `bf5665728` in Chromium, mit mehr Einträgen, als die Seiten laden. Regeln: ACCESS-TENANT-RLS-001,
PAYROLL-INTAKE-001, ABSENCE-CALENDAR-001.

- [x] „Angezeigt werden die … neuesten von …“ steht mit richtigen Zahlen an Anforderung und Postfach (Kanzlei und Portal),
      Terminanfragen (Kalender und Akte), BWA-Planungen (zwei Seiten der Kanzlei, eine des Portals) und Lohnanlagen der Kanzlei.
      Bei 390 Pixeln Breite nur an der Anforderung im Portal angesehen.
- [x] **Behoben: Hinweis an den BWA-Planungen.** Er sagte „die der Kanzlei zuerst“, die Liste ist aber nach Jahr geordnet, und
      die Planung der Kanzlei stand unten. Jetzt heißt es „Planungen der Kanzlei gehen vor“.
      **Nachweis:** `portalmengen-db.test.tsx`, `listen-umfang-db.test.tsx`. Im Browser am Stand `fd4d51692` bestätigt.
- [x] Vertretung: Die Beschränkung auf zugängliche Mandanten steht über der Liste und in der leeren Meldung.
- [ ] Die Seite eines Anliegens in der Kanzlei (`/staff/inbox/…`) hat keinen Rand zum Menü. In `main` ist die
      Stelle im Quelltext gleich; hier nicht geändert.

Den Belegexport und die Verbindungen zu anonymisierten Mandanten beschreibt
[ein eigener Bericht](2026-12-30-belegexport-und-anonymisierte-verbindungen.md#nachtrag-30-dezember-2026-bedienprobe).
