# Portal-Upload: Worker und Absenden blockierten sich (30. Dezember 2026)

- Anlass: `18-portal-inbox.spec.ts:198` („Anlagen kommen mit neuem Anliegen und Antwort an und lassen sich übernehmen“)
  war in zwei Läufen des Jobs `e2e-paranoid` rot. `beleg-1.pdf` blieb auf „Virenprüfung läuft“.
- Ausgangsstand: `5ec1b295f`. Geprüfter Stand: `9bdeebb36`; danach kam nur dieser Bericht hinzu.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regeln: DOC-UPLOAD-JOURNAL-001, DOC-OBJECT-LOCK-001, PORTAL-INBOX-SUBMISSION-001. Alle bleiben ungeprüfte Entwürfe.
- Gelesen: [Umbau, Etappe 2](2026-12-28-umbau-etappe-2.md), [Wacklige CI-Tests](2026-12-19-wacklige-ci-tests.md) und die
  [Vollprüfung vom 1. Oktober](2026-10-01-vollpruefung.md), in der dieselbe Fehlerart bei Rechnungen behoben wurde.

## Ursache

Der Worker trägt das Prüfergebnis an der Anlage ein. PostgreSQL sperrt dabei zuerst die Anlage, danach sperrt ihr Trigger
`app.portal_inbox_attachment_guard_v2` den Entwurf. Das Absenden im Portal sperrt zuerst den Entwurf, dann die Anlagen.
Überschneiden sich beide, bricht PostgreSQL nach einer Sekunde einen Vorgang ab (`40P01`):

- Trifft es das Portal, scheitert das Absenden.
- Trifft es den Worker, sperrte er die Datei eine Minute. Mandant und Kanzlei sahen so lange „Virenprüfung läuft“.

Beides kann es geben, seit der Worker statt des Portals das Ergebnis einträgt (`0cdc1cd71`, `b1dac8169`).

**Nachweis:** Am Ausgangsstand lief der Test 40-mal gegen die gebaute Anwendung. Dreimal brach PostgreSQL den Worker ab,
jedes Mal gegen das Absenden. Die drei Dateien wurden erst nach rund 62 s fertig. Einmal war es `beleg-1.pdf`, und dieser
Lauf war rot; zweimal war es `beleg-2.pdf`, die der Test nicht übernimmt.

## Befunde

- [x] **Mandantenpost:** Der Worker sperrt den Entwurf vor der Anlage.
      **Nachweis:** „wartet auf das Absenden, ohne die Anlage festzuhalten“ in `upload-abschluss-db.test.ts`.
- [x] **Dokumente aus Formularen, Anforderungen und Selbstauskunft:** dieselbe Umkehrung zwischen Fassung und Dokument, wenn
      der Mandant die Datei währenddessen verwirft. Der Worker sperrt das Dokument zuerst.
      **Nachweis:** „wartet auf das Verwerfen, ohne die Fassung festzuhalten“, ebenda.
- [x] **Abgewiesene Dateien:** Der Worker schrieb den Audit-Eintrag vor dem Hinweis an die Kanzlei. Die Audit-Kette ist bis
      zum Commit gesperrt, und der Hinweis sperrt den Verlauf; eine Antwort im Postfach geht umgekehrt vor. Der Hinweis
      kommt jetzt zuerst.
      **Nachweis:** „meldet eine Abweisung, ohne die Prüfkette festzuhalten“, ebenda.
- [x] **Umzug interner Dateien** (`interne-ablage-umzug`): dieselbe Umkehrung beim gleichzeitigen Umklassifizieren.
      **Nachweis:** „wartet auf eine Umklassifizierung, ohne die Fassung festzuhalten“ in `interne-ablage-umzug-db.test.ts`.
- [x] **Ein einzelner Fehler sperrte eine Datei sofort eine Minute.** Jetzt versucht es derselbe Lauf gleich noch einmal,
      danach nach 1, 2, 4 … Minuten, höchstens nach einer Stunde. Eine Datei, an der der Virenscanner hängt, hält die anderen
      damit einmal mehr auf als bisher, nicht in jeder Runde.
      **Nachweis:** „versucht es nach einem einzelnen Fehler im selben Lauf noch einmal“ und „lässt bei einem Ausfall die
      Datei offen und die anderen weiterlaufen“.
- [x] **Protokoll in der CI:** Der Job zeigte nur die letzten 80 Zeilen des Workers, die Ursache stand davor. Jetzt zeigt er
      zusätzlich alle Warnungen und Fehler.
- [x] **Lohnanlagen:** nicht betroffen. Ihr Trigger sperrt den Lohnbogen nur für Portal und Kanzlei, nicht für den Worker.
      **Nachweis:** nur am Code und an den Zugriffsregeln der Datenbank gelesen.
- [x] **Übrige Worker und die Übernahme durch die Kanzlei:** nicht betroffen. Übernehmen und Ablehnen sperren beide zuerst die
      Anlage. **Nachweis:** nur gelesen, Trigger und Schreibwege verglichen.

Gegenprobe: Ohne die Änderungen an den beiden Jobs sind sieben Tests rot, vier davon mit `deadlock detected`.

## Prüfung

Lokal, mit echtem PostgreSQL 18; die Browserläufe mit den Schritten aus `ci.yml` gegen die gebaute Anwendung:

| Prüfung                                                            | Ergebnis                                    |
| ------------------------------------------------------------------ | ------------------------------------------- |
| Der betroffene Test, 40-mal am Ausgangsstand                       | 1 rot, dreimal `40P01`                      |
| Der betroffene Test, 100-mal mit der Behebung                      | alle grün, kein `40P01`, kein Worker-Fehler |
| `e2e-paranoid` vollständig, zweimal                                | je 331 bestanden                            |
| Datenbanktests `packages/db`, Web, Worker                          | 2750, 2660 und 415 bestanden                |
| `pnpm lint`, `docs:check`, `fachkatalog:check`, `fachkatalog:diff` | grün                                        |

Der Browsertest selbst ist unverändert.

## Offen

- [ ] **CI-Lauf in Forgejo** mit diesem Stand. Lokal sind alle Jobs grün ([Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).
- [ ] Fachliche Freigabe: Die genannten Regeln sind ungeprüft.

## Nachtrag 30. Dezember 2026: sehr viele fehlende Dateien

Die Gegenprüfung der Portalgrenze ([ADR 0027](../adr/0027-portal-eigener-prozess.md)) fand denselben Lauf an einer weiteren
Stelle blockiert. Regeln: DOC-UPLOAD-JOURNAL-001, ACCESS-TENANT-RLS-001.

- [x] **Ab 32.768 wartenden Dateien nahm der Worker gar keine mehr an.** Ein übernommenes Portal kann Dateien eintragen, die
      nie eintreffen; jede wartet bis zu einer Stunde. Ursache: Die Abfrage schloss jede wartende Datei mit einem eigenen Wert
      aus, und mehr als 32.767 nimmt eine Abfrage nicht. Jetzt gehen die Kennungen als ein Wert an die Datenbank. Die Liste
      wird nicht gekürzt, jede Datei kommt nach ihrer Pause wieder dran.
      **Nachweis:** „nimmt andere Dateien an, während 33.000 warten, und danach auch die wartende“ in
      `upload-abschluss-db.test.ts`; mit der alten Abfrage rot.
- [x] **Übrige Listen dieser Art im Worker:** `storage-orphan-cleanup`, `mail-outbox` und `fibu-abholung` schließen nur aus, was
      im selben Lauf scheiterte; die Listen enden mit dem Lauf. **Nachweis:** nur gelesen.

## Nachtrag 31. Dezember 2026: Hinweis bei nicht abgegebenem Formular

- [x] **Die Kanzlei bekam einen Hinweis zu Dateien, die der Mandant noch gar nicht abgegeben hatte.** Ursache: Der Worker
      unterschied bei Formularen nicht nach dem Stand, bei der Mandantenpost schon. Bei `DRAFT` und `PENDING` meldet er jetzt
      nichts. Gibt der Mandant im selben Augenblick ab, sieht entweder er die Abweisung oder der Lauf die Abgabe; dafür
      sperrt der Worker das Formular vor dem Dokument. Regel: DOC-UPLOAD-JOURNAL-001 Nr. 5.
      **Nachweis:** `upload-abschluss-db.test.ts`, 26 Tests grün.
- [x] **Der Mandant sieht die Abweisung im offenen Formular und kann so nicht abgeben;** die Kanzlei hat keinen Hinweis.
      **Nachweis:** „Vor der Abgabe sieht nur der Mandant, dass seine Datei abgewiesen ist“ in
      `34-abgewiesene-datei.spec.ts` am Produktionsbuild, grün.
