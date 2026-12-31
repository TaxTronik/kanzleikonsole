# Umbau, Etappe 2 (28. Dezember 2026)

- Auftrag: Etappe 2 des [Umbauplans](2026-12-27-strukturpruefung-und-umbauplan.md#umbauplan), Schritte 2.1 bis 2.4, dazu die in [Etappe 1](2026-12-28-umbau-etappe-1.md) offen gebliebenen Läufe mit Docker und PostgreSQL 18.
- Ausgangsstand: `e293d456`. Geprüfter Stand: der Commit, der diese Datei anlegt.
- Regeln: ACCESS-CLIENT-MODE-001, ACCESS-INTERNAL-DOCUMENT-001 (neu), ACCESS-STAFF-PERMISSION-001, ACCESS-TENANT-RLS-001, ACCESS-NOTIFICATION-RECIPIENT-001, AUDIT-HASH-CHAIN-001, BACKUP-DRILL-INTEGRITY-001, DOC-OBJECT-LOCK-001, DOC-VERSION-IMMUTABILITY-001, DSGVO-REQUEST-EVIDENCE-001, GWG-ACTIVATION-GATE-001, GWG-RISK-REVIEW-001, INV-LIFECYCLE-FREEZE-001, KNOWLEDGE-CONTEXT-001, PAYROLL-INTAKE-001, POA-LIFECYCLE-001, POA-SIGNING-SNAPSHOT-001, RISK-CONFIDENTIAL-ANALYSIS-001, WORKFLOW-DEPENDENCY-001. Alle bleiben ungeprüfte Entwürfe.
- Vorgehen: Umsetzung und Prüfung durch KI. Eine fachliche Freigabe ist damit nicht verbunden.

## Ergebnis

Alle vier Schritte sind umgesetzt und lokal geprüft, mit PostgreSQL 18, SeaweedFS und Browser. **Offen bleibt der erste echte Lauf in Forgejo.**

| Schritt | Wirkung                                                                                                                                                               |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1     | Jeder Testprozess hat eine eigene Datenbank. Die Datenbankschritte des Jobs `db` brauchen auf demselben Rechner 434 statt 1.520 s                                     |
| 2.2     | 447 Zugriffsfälle rufen jede Server Action mit Mandantenbezug als nicht zuständige Person auf. Sie fanden SP-10 und kleinere Fehler, alle behoben                     |
| 2.3     | Für 162 Tabellen steht fest, wer was darf und was davon zu viel ist. Festgeschriebene Vorgänge sind je Spalte geprüft, doppelte Regeln gegeneinander. SP-07 bis SP-09 |
| 2.4     | Vier Zugänge zum Objektspeicher. Der Webdienst erreicht die Sicherungen nicht mehr (SP-06)                                                                            |

## Beim Ausrollen beachten

- Drei neue Schlüssel in `.env` legen `./taxtronik update` und `deploy` selbst an. Nur wer Compose direkt aufruft, führt vorher mit dem neuen Stand `./taxtronik doctor --fix` aus; sonst bricht Compose ab und nennt diesen Befehl.
- Neue Migration `20261228100000_migrationsprotokoll_ohne_app_rechte`: ein `REVOKE`, ohne Sperre auf Fachtabellen.
- Neue Migration `20261228110000_vertrauliche_kanzleidokumente`: Sie sperrt `document` kurz und liest die Tabelle dabei einmal, um die neue CHECK-Bedingung zu prüfen.
- Neue Migration `20261228120000_workflow_vorleistung_benennen`: Sie legt eine Funktion an und ersetzt eine Triggerfunktion, ohne Sperre auf Fachtabellen. Vorhandene Hinweise ändert sie nicht. Neue Hinweise zu wieder geöffneten Vorleistungen nennen danach Mandant und Ansprechpartner, auch bei gesperrten Mandanten.
- Danach unter „Kanzlei-intern“ durchsehen, welche vorhandenen Dokumente vertraulich sind. Keines ist es von selbst, auch nicht beim Datei-Typ „Personal“.
- Die Hinweise aus [Etappe 1](2026-12-28-umbau-etappe-1.md#beim-ausrollen-beachten) gelten weiter, vor allem: Konsole und tcms gemeinsam.

## Checkliste

### Nachgeholt aus Etappe 1

- [x] Datenbanktests auf PostgreSQL 18, Image-Bau, Restore-Roundtrip mit älterem Stand, Upgrade-Pfad, `tcms-vertrag` und E2E (320 bestanden). Die Jobs liefen lokal mit den Befehlen aus `ci.yml`.
- [x] Update einer bestehenden Installation, siehe [Prüfläufe](#prüfläufe).
- [ ] Ein Lauf in Forgejo selbst und die Bedienprobe der neuen Tax-CMS-Anzeigen.

### 2.1 Aufbau für Datenbanktests (T2)

- [x] Jeder Testprozess arbeitet auf einer Kopie der migrierten Datenbank (`packages/db/src/testing/prozess-datenbanken.ts`). Rolleneinstellungen setzt der Aufbau je Kopie neu, und vor dem Löschen prüft er in jeder Kopie die Audit-Ketten.
- [x] Ein Aufruf für alle: Suiten beginnen mit `dbSuite(…)`. Zwölf Testdateien, die nur die Verdrahtung in der CI prüften, sind durch `db-suites-ci.test.mjs` ersetzt.
- [x] Zeiten auf demselben Rechner, vorher und nachher in Sekunden:

  | Schritt                        | Vorher | Nachher |
  | ------------------------------ | -----: | ------: |
  | `packages/db`                  |    203 |      56 |
  | Web                            |    809 |     206 |
  | Evidence                       |    109 |      34 |
  | Worker                         |    150 |      43 |
  | Mail                           |     28 |      28 |
  | Mandatsschritt, jetzt in „Web“ |     11 |       – |
  | Migrationsprotokoll und Drift  |    210 |      67 |

  Gemessen vor der [Gegenprüfung](#gegenprüfung). Der dort ergänzte Schritt der Zugriffsfälle kostet rund 2 s; eine Wiederholung neben fremder Last auf dem Rechner brauchte für „Web“ 266 s.

- [x] Rollen gelten für den ganzen Server. Suiten, die Attribute der Dienstrollen ändern, tun das unter einer gemeinsamen Sperre (`rollensperre.ts`) statt, wie im Plan vorgesehen, in einem eigenen seriellen Lauf. Gegenprobe: Mit gleichzeitigen Rollenänderungen waren ohne die Sperre 14 Tests rot („tuple concurrently updated“), mit ihr keiner.
- [ ] Die Zeiten auf dem Forgejo-Läufer sind nicht gemessen; dort laufen vier Prozesse auf weniger Kernen.

### 2.2 Zugriffstest je Action (T1)

- [x] 447 Fälle in 46 Dateien unter `apps/web/src/__tests__/zugriffsfaelle/`. Aufgerufen wird die echte Action mit der App-Rolle. Erwartet werden Ablehnung, kein Schreibzugriff und kein Audit-Eintrag. `mandantenzugriff-authz.test.ts` verlangt für jeden neuen Einstieg einen Fall.
- [x] Gegenprobe: Sind die Prüfungen in der Anwendung abgeschaltet, bleiben 69 Fälle grün, 38 davon, weil die Datenbank den Zugriff selbst abweist. Ohne beide Schutzschichten bleiben 32 grün; das sind Fälle, in denen Rolle oder Modul schon vorher sperren.
- [x] **Behoben, Ursache „Auskunft vor Prüfung“ (niedrig).** Bei Terminanfragen, Fristen (auch als Sammelaktion), Telefonnotizen, Mailversand und Analysen kam die Meldung über den Stand („bereits entschieden“) vor der Prüfung des Zugriffs. Wer die ID kannte, erfuhr den Stand eines gesperrten Vorgangs.
- [x] **Behoben, SP-10 (mittel, war ausnutzbar): Drei fibu-Aktionen schrieben ohne Mandantenprüfung.** Betroffen waren „Erneut übergeben“, „Beleg erledigt“ und „Auszugshinweis erledigt“. Fehlte in der Anfrage die Mandanten-ID, entfiel die Zugriffsprüfung, und Prisma ließ die Bedingung auf den Mandanten weg. Wer ein fibu-Recht hatte und die ID einer Belegübergabe kannte (eine UUID), konnte so den Vermerk eines gesperrten Mandanten setzen oder den Beleg erneut übergeben. Angaben des Mandanten gab kein Aufruf zurück, und jede Änderung steht im Audit-Protokoll. Nachgestellt durch Aufruf der Actions gegen PostgreSQL, nicht über HTTP.
  - Ursache: Eine Server Action bekommt ihre Argumente aus dem Browser, der Typ schützt also nicht. Prisma lässt `undefined` in einer Bedingung weg.
  - Behebung: App- und Owner-Client weisen solche Abfragen ab (`packages/db/src/bedingungen.ts`). Für fibu und Tax-CMS muss „ohne Mandant“ ausdrücklich `null` sein. Der Aufwand je Abfrage lag unter der Messgrenze.
  - Weitere Einstiege: Alle Zugriffsfälle mit einzelnen Angaben (254) liefen als nicht zuständige Person, wobei jeweils eine Angabe fehlte, zusammen 574 Aufrufe je Stand. Am alten Stand schrieben nur diese drei am fremden Mandanten. Elf weitere fibu-Aktionen verbrauchten die eigene erneute Anmeldung und brachen dann ab. Am neuen Stand blieb jeder Aufruf ohne Wirkung. Formulardaten sind nicht so geprüft; sie durchlaufen eine eigene Eingabeprüfung. Der Aufruf ohne Mandanten-ID gehört jetzt fest zu jedem Zugriffsfall mit eigener Mandanten-ID (190 Fälle).
- [ ] Ob SP-10 je genutzt wurde, zeigt nur die Installation selbst: Audit-Einträge `fibu.beleg.anfordern`, `fibu.beleg.erledigen` und `fibu.auszug.erledigen` von Personen ohne Zugriff auf den Mandanten.
- [x] **Behoben:** Eine abgewiesene GwG-Entscheidung meldete trotzdem alle Portalkontakte des Mandanten ab, weil der Widerruf in Redis vor der Entscheidung kam.
- [x] **Behoben:** Fälligkeit und Bearbeiter von Workflow-Schritten sowie Prompt-Vorlagen änderten sich ohne Audit-Eintrag. Ein abgebrochener Workflow nannte im Audit immer `ACTIVE` als vorherigen Status.
- [x] Geprüft und verworfen: Zeilensperren vor der Zugriffsprüfung (Lohn, GwG, Subsumtion), die Upload-Vormerkung bei Vollmachten (nur Leitung), `answerQuestion` in taxone, `documents/commit` mit fremdem Ordner. Unterschiedliche Meldungen für „nicht gefunden“ und „kein Zugriff“ verraten nur, dass eine zufällige UUID existiert; das bleibt so.
- [ ] Grenzen: Bei Actions der Leitung belegt der Fall nur die Rolle. IDs, die nur fibu oder Tax-CMS kennen, prüft allein der Dienst. Portal-Einstiege sind nicht enthalten.
- [x] Vier fachliche Fragen aus diesen Fällen hat die Kanzlei am selben Tag entschieden, siehe [Entscheidungen der Kanzlei](#entscheidungen-der-kanzlei).

### 2.3 Schutzklassen (B8, B6, B4)

**Rechte je Tabelle (B8).** `schutzprobe.ts` legt in einer Transaktion je Tabelle Zeilen für einen vertraulichen Mandanten an und versucht als acht verschiedene Personen, sie zu lesen, anzulegen, zu ändern und zu löschen. `schutzklassen.ts` nennt das Ziel je Tabelle und getrennt davon, was die Datenbank heute zu viel erlaubt. Der Test vergleicht beides exakt, in etwa drei Sekunden. Rechte, die nur an einzelnen Spalten hängen, zählen mit.

- [x] Alle 162 Tabellen sind eingeordnet: 98 je Mandant, 43 kanzleiweit, 9 je Person, 1 nur Leitung, 1 für alle Kanzleien, 10 ohne Zugriff für die Anwendung.
- [x] Die Trennung zwischen Kanzleien hält überall. Einzige gemeinsame Tabelle ist `tax_news_item` (Nachrichten der Finanzverwaltung); jede Kanzlei könnte sie in der Datenbank auch ändern.
- [x] Gegenprobe: Eine strengere Policy, eine zu weite Policy, eine neue Tabelle, eine neue Spalte an `invoice` und ein Recht an einer einzelnen Spalte machen die Tests rot.
- [ ] **Zwischen Mandanten derselben Kanzlei schützt überwiegend allein die Anwendung.** Bei 66 der 98 Tabellen je Mandant lässt die Datenbank auch nicht zuständige Personen zu, bei 59 auch einen Portalkontakt eines fremden Mandanten. Mit den kanzleiweiten Tabellen sind es für fremde Portalkontakte 100. Ein ausnutzbarer Weg ist nicht bekannt; das ist der Ausgangspunkt für Etappe 3. Behebung: 3.3 und 3.5.
- [x] **SP-07 (mittel): Die App-Rolle hatte alle Rechte am Migrationsprotokoll `_prisma_migrations`.** Wer Abfragen im Webprozess ausführen kann, hätte eine Migration als erledigt eintragen können. Ursache: `GRANT … ON ALL TABLES` und die Standardrechte erfassen jede Tabelle. Behebung: Migration mit `REVOKE`. Weitere Fälle dieser Ursache meldet jetzt der Test, weil jede neue Tabelle eine Klasse braucht.
- [x] Einzelrechte: Bei 19 Tabellen verlangt die Datenbank selbst ein Einzelrecht (Posteingang, Lohn, Portalpostfach, StBVV-Angebote). Der Test misst die zuständige Person deshalb auch ohne ihre Einzelrechte. Alle übrigen Einzelrechte prüft allein die Anwendung.
- [ ] Grenzen der Probe: Trigger, CHECK-Bedingungen und Fremdschlüssel sind abgeschaltet; was sie zusätzlich verhindern, zeigt sie nicht. Nicht gemessen sind auch die 72 Funktionen, die die Anwendungsrolle aufrufen darf und die mit den Rechten ihres Eigentümers laufen (SECURITY DEFINER), und Lohnunterlagen unter den Dokumenten. Die Portalrechte im Ziel stammen aus Code und aufgezeichneten Zugriffen, nicht aus einer Fachregel.

**Festschreibung je Spalte (B6).** `festschreibung-spalten.test.ts` versucht in 49 festgeschriebenen Zuständen jede Spalte zu ändern. In 34 davon ist für jede Spalte festgelegt, ob sie offen sein darf. In den 15 übrigen sind nur die benannten Spalten fest, der Rest sind Arbeitsdaten. Jede Tabelle mit sperrendem UPDATE-Trigger braucht einen Fall oder einen Grund.

- [ ] **SP-02 (erweitert, mittel):** An versendeten Rechnungen sind in der Datenbank auch `sent_at` und die Kennung änderbar, ebenso die Kennung abgeschlossener DSGVO-Anträge und beantworteter Rückfragen. Behebung: 3.6.
- [ ] **SP-08 (mittel): An einer freigegebenen GwG-Prüfung schützt die Datenbank nur Rechtsträger, Vertretung, wirtschaftlich Berechtigte und Ausweise.** Risikoangaben, Punktzahl, Stufe, Notizen, Prüfperson, Freigabezeitpunkt und Gültigkeit sind änderbar, der Status lässt sich zurücksetzen. Ursache wie SP-02: Der Trigger führt gesperrte Spalten auf, alles andere bleibt offen. Alle Schreibstellen sind geprüft: An einer freigegebenen Prüfung setzt die Anwendung nur `EXPIRED`, und die Vernichtung nach Fristablauf leert Angaben (`app.destroy_gwg_check`). Beide Wege muss 3.6 offen lassen. Regel: GWG-RISK-REVIEW-001. Behebung: 3.6.
- [ ] **SP-09 (mittel): Die Angaben der beschäftigten Person sind nach der Kanzleiprüfung in der Datenbank mit der Lohn-Rolle änderbar** (`payroll_employee_data.answers`). PAYROLL-INTAKE-001 verlangt Unveränderlichkeit. Die Anwendung bietet das nicht an. Behebung: 3.6.

**Regeln in TypeScript und SQL (B4).** Beide Fassungen beurteilen dieselben Fälle.

- [x] Mandantenzugriff (288 Kombinationen, fünf Fassungen), Einzelrechte, Rechnungsstatus, DSGVO-Status, Höchstzahl verknüpfter Leitfäden, Ressourcenarten im Mailversand und aktives Mandat bei der Abholung aus fibu.
- [ ] Drei Abweichungen stehen beim jeweiligen Fall: Prüferkonten in der Datenbankfunktion (SP-01, Behebung 3.1); die Datenbank erlaubt bei DSGVO-Anträgen `IN_PROGRESS` → `RECEIVED`; ein anonymisierter Mandant sperrt die Abholung nur in der Anwendung.
- [x] Verworfen: Die Nachweissperre ist nicht doppelt, TypeScript ruft dort die Datenbankfunktion auf. Klassifikationen von fibu, GwG-Freigabe, Bestandskraft und Aufbewahrung von Mails hatten schon gemeinsame Tests.

### 2.4 Zugänge zum Objektspeicher (S1, SP-06)

- [x] Vorprüfung: SeaweedFS setzt Rechte je Bucket und den GOVERNANCE-Bypass durch.
- [x] Zugänge `web`, `worker`, `init` und `betrieb` ([ADR 0005](../adr/0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-28-vier-zugänge-mit-eigenen-rechten)). Nachweis: `s3-zugaenge.ts` versucht 61 Vorgänge mit allen vier Zugängen am echten SeaweedFS und läuft im Job `deploy-readiness`. Policy und Ablaufregel versucht es an jedem Bucket, auch an denen, in die der Zugang schreiben darf.
- [x] **Im E2E-Lauf gefunden und behoben:** Der Entrypoint legte `/run/seaweedfs` nur für root lesbar an, SeaweedFS kam an seine Konfiguration nicht heran. Betroffen war allein der Start ohne das tmpfs aus der Compose-Datei, also die CI. Ein Test prüft die Reihenfolge.
- [ ] Der Webdienst darf die GwG-Sperre weiter aufheben, weil die Vernichtung in seinem Prozess läuft. Das Verlegen in den Worker ist noch nicht eingeplant.
- [ ] Der Worker darf Sicherungen löschen, weil er alte entfernt. Dagegen hilft nur eine Kopie außerhalb des Hosts mit Object-Lock (`BACKUP_OFFSITE_*`); das Ziel richtet der Betreiber ein.
- [ ] `setup.ps1` und `Start-TaxTronik.ps1` sind nur gelesen.

## Prüfläufe

Lokal, Node 24.24.0, PostgreSQL 18, am Endstand dieser Etappe. Ausnahmen stehen in der Zeile: Was „vor den Entscheidungen“ lief, kennt die [Entscheidungen der Kanzlei](#entscheidungen-der-kanzlei) und deren Migration `20261228110000` noch nicht.

| Prüfung                                                                | Ergebnis                                                                                                    |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Datenbanktests                                                         | 3.989 bestanden: `packages/db` 1.456, Web 2.084, Worker 319, Evidence 105, Mail 25                          |
| Unit-Tests                                                             | Web 11.521 bestanden, 51 übersprungen; Worker 737 bestanden, 7 übersprungen; Mail 280, Evidence 193, GwG 42 |
| Typprüfung, ESLint, Prettier, Guards, `docs:check`                     | ohne Fehler                                                                                                 |
| `pnpm fachkatalog:check`, `:diff` gegen `e293d456`                     | gültig, 98 Regeln; vier Ausnahmen (FK-EXC-20261228-004 bis -007)                                            |
| Ops-Tests und shellcheck                                               | vor den Entscheidungen grün, Skripte seither unverändert; `ops-fibu` nach der Korrektur unten 70 von 70     |
| Release-Smoke mit frisch gebauten Images                               | vor den Entscheidungen bestanden, alle Dienste betriebsbereit                                               |
| Job `e2e-paranoid`, Befehle aus `ci.yml`                               | 321 bestanden; vor den Entscheidungen dreimal 320                                                           |
| Jobs `fibu-vertrag` und `tcms-vertrag`, Befehle aus `ci.yml`           | vor den Entscheidungen grün; Vertragsprüfung (`guard:*-contract`) auch am Endstand                          |
| Job `db`, Befehle aus `ci.yml`                                         | grün, darunter Migrationsprotokoll, Schema- und RLS-Abgleich                                                |
| Job `deploy-readiness`, Befehle aus `ci.yml`                           | grün, darunter 61 Vorgänge mit den vier Zugängen                                                            |
| Update einer bestehenden Installation (Stand `32b33fb1`, vor Etappe 1) | vor den Entscheidungen bestanden, siehe unten                                                               |

- [x] **Update-Probe:** Eine Installation vom Stand `32b33fb1` mit Daten, Dokument und Sicherung wurde mit denselben Volumes auf den neuen Stand gehoben. Ohne die neuen Schlüssel bricht Compose ab, `doctor --fix` ergänzt sie und lässt den alten unverändert. Danach sind alle Dienste betriebsbereit, 354 Migrationen angewandt und Daten wie Dokument lesbar. Der Webdienst bekommt bei den Sicherungen 403, der Worker liest sie und sieht lokal nur noch `restore-drill`.
- [x] **Migration der Entscheidungen am Bestand:** Eine Datenbank vom Stand davor mit zehn Dokumenten, eines davon kanzleiintern, wurde mit den ersten beiden Migrationen dieser Etappe auf 355 gehoben. Für die Anwendungsrolle sind dieselben zehn Dokumente sichtbar, keines ist vertraulich. Die dritte kam danach und ändert keine Daten.
- [ ] Grenze der Probe: Sie wechselt die Images über Compose, nicht über `./taxtronik update`. Dieser Weg braucht ein signiertes Release; dass er die Schlüssel ergänzt, ist am Code nachgelesen (`continue_update_after_checkout`). **Nachtrag 31. Dezember 2026:** Dieser Weg ist geprüft, siehe [Umstieg und Rückweg](2026-12-31-umstieg-und-rueckweg.md).
- [x] **Ein E2E-Lauf dazwischen war rot, Ursache geklärt:** Der Läufer teilte sich das Netz des Rechners mit einem gleichzeitig gestarteten Job. Als dieser Netzwerkschnittstellen anlegte, brach Chromium drei Skripte mit `ERR_NETWORK_CHANGED` ab. Eine Anmeldeseite wurde deshalb nicht bedienbar, neun weitere Tests hingen daran. Die Aufzeichnung des Tests und das Kernelprotokoll zeigen dieselbe Sekunde; allein wiederholt war der Job grün.
- [x] **Schwankender Test behoben:** `ops-fibu` war einmal rot, während nebenan Images gebaut wurden. Ursache: Beim Austausch der Laufzeitdateien fehlt deren Verzeichnis einen Moment lang, und die Warteschleife des Tests nahm das für „geleert“. Mit einer Pause an dieser Stelle war die alte Schleife jedes Mal rot, die neue grün. Das Produkt war nicht betroffen. Eine zweite Schleife dieser Art gibt es in den Ops-Tests nicht.
- [x] **Zweiter schwankender Test behoben:** Bei der Wiederholung nach der Gegenprüfung war `schutzklassen.test.ts` im Job `db` einmal rot. Ursache: Die Probe legte ihre Audit-Zeile mit der Kennung 1 an. Hatte eine Suite im selben Prozess schon Audit-Einträge geschrieben, maß sie deren Zeile. Mit einer vorher belegten Kennung war der Test jedes Mal rot, jetzt ist er grün. `packages/db` lief danach mit 1, 2, 3, 4 und 6 Prozessen vollständig durch.

## Entscheidungen der Kanzlei

Am 28. Dezember 2026 vom Auftraggeber beantwortet und in derselben Etappe umgesetzt. Eine fachliche Freigabe der Regeln ist das nicht.

- [x] **Text aus einem Mandantendokument in eine Analyse mit niedrigerer Vertraulichkeit übernehmen (`importClientDoc`): erlaubt.** Keine Änderung am Code; festgehalten in RISK-CONFIDENTIAL-ANALYSIS-001.
- [x] **Prompt-Vorlagen löscht nur, wer sie angelegt hat, sonst Admin oder Partner.** Bisher konnten es alle mit Schreibrecht an einer Subsumtion. Vorlagen ohne gespeicherten Ersteller löscht nur die Leitung. Der Löschknopf erscheint nur, wo das Löschen erlaubt ist. Regel: ACCESS-STAFF-PERMISSION-001. Nachweis über die echten Actions: `prompt-vorlagen-db.test.ts`; dazu `prompt-templates-db.test.ts`, `eingabegrenzen.test.tsx`.
- [ ] **Offen dazu:** Die Antwort nannte nur „Admin“ und sprach von „zentral“. Partner sind eingeschlossen, weil beide Rollen sonst gleichgestellt sind. Gelöscht wird im Recherche-Dialog; eine eigene Verwaltungsseite für Vorlagen gibt es nicht.
- [x] **Kanzleiinterne Dokumente nehmen alle zur Kenntnis, vertrauliche nur Admin und Partner.** Ein Merkmal „vertraulich“ gab es dafür nicht. Es ist neu und gilt für das ganze Dokument: Wer es nicht quittieren darf, sieht es auch nicht. Die Datenbank setzt das durch, Titelsuche und Hinweise prüfen es zusätzlich selbst. Anhänge eines Vorgangs und Dateien aus Wissensartikeln lassen sich nicht kennzeichnen. Regel: ACCESS-INTERNAL-DOCUMENT-001. Nachweis: `document-internal-confidential.test.ts`, `vertraulich-db.test.ts`, `document-title-search-candidates.test.ts`, `confidential-marking.test.tsx`; im Browser mit zwei angemeldeten Personen `31-vertrauliche-dokumente.spec.ts`, Bildschirmfotos gesichtet.
- [x] **Kanzleiweite Zahlen sehen nur Admin und Partner (SO-2/S2-1/S2-2 aus Etappe 1).** Für alle übrigen zählen „Auswertungen“, Workflow-Vorlagen und Formularvorlagen nur Mandanten mit Zugriff. Regel: ACCESS-CLIENT-MODE-001. Nachweis: `kanzleiweite-zahlen-db.test.tsx` für Admin, Partner und Mitarbeitende in beiden Zugriffsmodi.
- [x] **Die Meldung über einen Kreis in den Workflow-Abhängigkeiten nennt die Schritte dazwischen mit Mandant und Ansprechpartnern, auch bei gesperrten Mandanten.** Die erste Antwort erlaubte nur den Hinweis, dass es einen verborgenen Schritt gibt. Nach einem Beispiel hat der Auftraggeber entschieden, dass die bearbeitende Person ihn namentlich kennen muss, um nachzusehen oder die Zuständigen zu fragen. Regeln: WORKFLOW-DEPENDENCY-001, ACCESS-CLIENT-MODE-001. Nachweis über Seite und Action: `abhaengigkeit-gesperrt-db.test.tsx`; Weg im Graphen: `model.test.ts`. Dieser Bericht nannte die Stelle zuerst falsch „Mandatsstruktur“.
- [x] **Dasselbe gilt für die Bereitschaftsanzeige und die Nachricht zu einer wieder geöffneten Vorleistung.** Auf Nachfrage am selben Tag entschieden. Die Anzeige nennt gesperrte Vorleistungen als „nicht einsehbar“, ohne ihren Stand. Regeln: zusätzlich ACCESS-NOTIFICATION-RECIPIENT-001. Den Text bildet für alle drei Stellen eine Datenbankfunktion (Migration `20261228120000`). Nachweis über Seite, Trigger und Hinweisliste: `abhaengigkeit-gesperrt-db.test.tsx`, dazu `workflow-dependencies.test.ts`, `client-access-filter-db.test.ts`.
- [ ] **Offen dazu:** Ist der abhängige Vorgang abgebrochen, nennen Anzeige und Nachricht die Vorleistung nicht. Das ist eine Auslegung der Umsetzung, die Entscheidung sagt dazu nichts.
- [x] **Weg des Hinweises:** Er erscheint nur in Glocke, Übersicht und Dashboard, steht in keinem Export und geht weder per E-Mail noch über n8n hinaus. Der Betrieb löscht ihn nach einem Jahr; anonymisiert wird ein Mandant frühestens zehn Jahre nach Mandatsende. Am Code gelesen, Stand vom 28. Dezember 2026: alle Leseabfragen auf `notification` (`latest.ts`, `unread-summary.ts`, `mark-read.ts`, im Worker nur zum Entdoppeln), Exportpaket, `dsgvo-retention.ts`, `client-retention.ts`.
- [x] **PS-2, Notiz zu einem Stammdaten-Antrag:** Das Feld heißt jetzt „Notiz an den Mandanten, im Portal sichtbar“, als feste Beschriftung statt als Platzhalter, der beim Tippen verschwindet. Nachweis: `notiz.test.tsx`.

## Gegenprüfung

Vier unabhängige Prüfläufe haben die fertige Änderung gelesen, vier weitere deren Befunde zu widerlegen versucht. 14 Befunde blieben, alle aus dieser Etappe. Am Verhalten des Produkts war nur eine fehlende Bezeichnung zu ändern. Behoben am selben Tag:

- [x] **Falsche Aussage zu SP-10.** Bericht und Changelog nannten keinen ausnutzbaren Weg, obwohl die eigenen Tests ihn am alten Stand gezeigt hatten.
- [x] **Lücken in Nachweisen:** Die Schutzprobe übersah Rechte an einzelnen Spalten und führte zwei Tabellen als nur lesbar. Einzelrechte maß sie gar nicht. Die S3-Probe versuchte Policy und Löschen nur an einem Bucket, an dem die Zugänge ohnehin kein Recht haben, und die Ablaufregel nie. Am echten SeaweedFS bleibt alles verboten, die Rechtevorlage ist unverändert.
- [x] **Fehler im Testaufbau:** gleichzeitige Rollenänderungen (siehe 2.1). Scheiterte das Löschen der Datenbankkopien, ging der Befund einer gebrochenen Audit-Kette verloren und der Lauf endete grün; beides zusammen nachgestellt, jetzt rot mit beiden Meldungen.
- [x] **Texte:** Kommentar der neuen Migration, Bezeichnung der Prompt-Vorlage im Audit-Protokoll, Meldung beim Widerruf einer GwG-Einladung, zwei veraltete Hinweise zum S3-Zugang in den Betriebsunterlagen, Zahlen und SP-08 in diesem Bericht.

### Gegenprüfung der Entscheidungen

Für die [Entscheidungen der Kanzlei](#entscheidungen-der-kanzlei) lief dasselbe Verfahren noch einmal: vier Prüfläufe, vier Widerlegungsversuche. Ein Zugang zu vertraulichen Inhalten für Unbefugte war nicht darunter. Behoben am selben Tag:

- [x] **Anhang einer internen Wiedervorlage ließ sich nachträglich als vertraulich kennzeichnen.** Die beteiligte Person hätte ihn ohne Meldung verloren. Ursache: Nur das Hochladen prüfte den Bezug zu einem Vorgang. Jetzt lehnt auch das nachträgliche Kennzeichnen ab, und die CHECK-Bedingung in der Datenbank schließt es für jeden Weg aus. Nachweis: `vertraulich-db.test.ts`, `document-internal-confidential.test.ts`.
- [x] **Löschknopf bei Prompt-Vorlagen erschien, obwohl das Löschen scheiterte.** Betroffen war, wer am geöffneten Mandanten nur eine Markierung zugewiesen hat. Ursache: Die Aktion verlangte zusätzlich Schreibrecht an diesem Mandanten. Jetzt entscheiden nur Urheberschaft und Rolle.
- [x] **Meldung bei Dateien aus Wissensartikeln** verlangte, den Anhang zu entfernen; das gibt es nicht. Die erste Korrektur riet, neu hochzuladen und die alte Datei zu löschen. Auch das half nicht, weil alle sie aus dem Papierkorb wiederherstellen können; eine zweite Prüfung nur der Korrekturen hat es gefunden. Jetzt nennt sie den Weg, der im Test funktioniert: Artikel löschen, dann kennzeichnen.
- [ ] **Offen:** Eine Datei aus einem nie gespeicherten Entwurf eines Wissensartikels lässt sich nicht kennzeichnen. Das Dokument steht unter „Kanzlei-intern“ für alle. Behebung: einzelne Anhänge entfernen können.
- [x] **Nachweise, die ohne den Schutz grün geblieben wären:** Download (ohne Datei geprüft), Wiederherstellen (am nicht gelöschten Dokument) und die Rolle beim Löschen fremder Vorlagen. Gegenproben: Ohne die Policy werden Download, Liste, Suche, Detailseite und Kenntnisnahme rot, mit fest gesetzter Rolle der Vorlagentest.
- [x] **Isolierter Browsertest der Dokumentenliste** kannte die neue Aktion nicht und wäre im Job `e2e-paranoid` gescheitert. Von den Prüfläufen nicht gemeldet, beim Schreiben des Bedientests gefunden.
- [x] **Texte** in drei Regeln, im Handbuch und in diesem Bericht.

Die Meldung bei einem Kreis und das umbenannte Notizfeld kamen danach. Zwei Prüfläufe und zwei Widerlegungsversuche nur dazu fanden keine Offenlegung über die entschiedene hinaus. Behoben am selben Tag:

- [x] **Wortwahl:** „wartet selbst schon“ war falsch, wenn der Schritt dazwischen schon erledigt ist. Es heißt jetzt „hängt selbst schon vom abhängigen Schritt ab“.
- [x] **Gelöschter Schritt:** Verschwand ein Schritt zwischen zwei Abfragen, erschien „Unerwarteter Fehler“. Jetzt bittet die Meldung um einen neuen Versuch.
- [x] **Lücken in Nachweisen:** Kein Test hielt fest, dass der Zugriff auf beide gewählten Schritte vor der Meldung geprüft wird; dazu fehlten Partner als Ansprechpartner und die Genehmigung ohne Notiz. Gegenproben: Ohne die vorgezogene Prüfung wird ein Test rot, ohne den Filter der Ansprechpartner werden es zwei.

Bereitschaftsanzeige und Nachricht kamen zuletzt dazu, wieder mit zwei Prüfläufen und zwei Widerlegungsversuchen; die Korrekturen prüfte danach ein weiterer Durchgang. Behoben am selben Tag:

- [x] **Abgebrochener Nachfolger:** Auch dann erschien der Name, obwohl niemand mehr wartet. Jetzt bleibt er weg, bis der Vorgang wiederhergestellt ist.
- [x] **Unnötige Zugriffsprüfungen:** Für jede gesperrte Vorleistung prüfte die Datenbank alle Personen der Kanzlei, nicht nur Zuständige und Leitung. Bei 60 Personen und 500 gesperrten Vorleistungen braucht die Abfrage jetzt 0,24 statt 1,3 Sekunden, mit demselben Text bei allen 500.
- [x] **Lücke im Nachweis:** Die Reihenfolge mehrerer Zuständiger prüfte kein Test.
- [x] **Schwankender Test behoben:** `outbox-hint-db.test.ts` war im vollen Lauf einmal rot. Ursache: Die Admin-Verbindung der Suiten wartete höchstens zwei Sekunden auf eine freie Verbindung. Mit einem drei Sekunden belegten Pool scheiterte sie jedes Mal mit derselben Meldung, mit der neuen Grenze von 20 Sekunden nicht. Das Produkt ist nicht betroffen.
- [x] **Texte** im Handbuch und in diesem Bericht.

## Übernommene offene Punkte

- [ ] Alle offenen Punkte aus [Etappe 1](2026-12-28-umbau-etappe-1.md#übernommene-offene-punkte), soweit hier nicht abgehakt.
- [x] Vor Etappe 3 zu entscheiden waren die Notiz zu Stammdaten-Anträgen (PS-2) und die kanzleiweiten Zahlen (SO-2). Beide sind [entschieden und umgesetzt](#entscheidungen-der-kanzlei).
- [ ] Fachliche Freigabe: Alle Regeln sind ungeprüft.

## Nachtrag 30. Dezember 2026: Vertretungssicht

- [x] **„0 offen“ trotz offener Anforderung:** Die Vertretungssicht der Abwesenheiten zählt gewollt nur Mandanten, auf die die
      Person Zugriff hat, sagte das aber nicht. Jetzt steht es über der Liste und in der leeren Meldung; Zahl und Abfrage sind
      unverändert. Regeln: ABSENCE-CALENDAR-001, ACCESS-CLIENT-MODE-001. **Nachweis:** „zählt nur zugängliche Mandanten und
      sagt es dazu“ in `abwesenheiten-db.test.tsx`.
