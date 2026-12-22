# BWA, Hochrechnung und Planung

Dieses Kapitel beschreibt das tenantweise aktivierbare BWA-Modul für Kanzlei
und Mandantenportal. Bei deaktiviertem Modul sind Navigation, direkte Seiten
und serverseitige Aktionen gesperrt. Die fachliche Würdigung der BWA und der
Planannahmen bleibt Aufgabe der Kanzlei.

## 1. BWA importieren und prüfen

Im Mandantenprofil unter **BWA** können Mitarbeiter periodenbezogene Werte
importieren. Unterstützt werden die in der Oberfläche angebotenen strukturierten
Formate; Datei, Zeitraum und Mandant werden serverseitig erneut geprüft. Ein
Import ersetzt keine Buchführung und keine DATEV-Synchronisation. Prüfen Sie
nach dem Import insbesondere:

1. Mandant und Wirtschaftsjahr,
2. enthaltene Monate und Vorjahreswerte,
3. Umsatzerlöse, Gesamtleistung, Material-/Personalkosten, Betriebsergebnis,
   Ergebnis vor Steuern und vorläufiges Ergebnis,
4. auffällige Lücken oder Vorzeichen.

Beträge, die sich nicht sicher lesen lassen (z. B. „1,234.56“), fehlen im
Import. Eine Warnung nennt ihre Anzahl und den ersten Wert mit Position und
Periode. Ein nachgestelltes Minus („300,00-“) wird als negativer Betrag gelesen.

CSV-Dateien aus Addison dürfen in UTF-8 oder Windows-1252 (ANSI) gespeichert
sein. Eine Datei in UTF-16 lehnt der Import mit einem Hinweis auf den
Zeichensatz ab. Fehlt in der Kompaktform eine der Spalten Summe Erlöse,
Betriebseinnahmen, Summe Personalkosten, Summe der Kosten oder Vorläufiges
Ergebnis, nennt eine Warnung die fehlende Spalte; die übrigen Werte werden
importiert. Kommt eine Position in einer Periode mehrfach vor, wird nichts
importiert und die Meldung nennt Position und Periode.

Frühere Versionen haben Windows-1252-Dateien falsch gelesen: Der kompakten
Addison-BWA fehlt dann das vorläufige Ergebnis, Bezeichnungen enthalten
Ersatzzeichen. Bereits gespeicherte Zeiträume korrigiert das Update nicht, und
ein erneuter Import überspringt sie. Löschen Sie den betroffenen Zeitraum unter
**Alle Perioden** und importieren Sie die Datei noch einmal. Planungen, denen er
als Basis diente, bleiben mit ihren Beträgen erhalten.

Als aktueller Stand gilt der Zeitraum mit dem jüngsten Ende. Liegen Januar–Juni
und Januar–September vor, zeigt die Übersicht also den Stand September. Verglichen
wird mit demselben Zeitraum des Vorjahres; fehlt er, entfällt der Vergleich. Die
Jahresübersicht enthält nur volle Jahre, Teiljahre stehen unter **Weitere
Zeiträume**.

Die Periodenansicht zeigt Kennzahlen, Vergleiche und Liquiditätsindikatoren.
Portalnutzer sehen BWA-Daten nur, wenn das Portal-Feature **BWA-Ansicht** für
die Kanzlei aktiviert ist.

Für die unterstützte DATEV-Gliederung werden Umsatzerlöse (1020), Gesamtleistung
(1051), Betriebsergebnis (1300) und Ergebnis vor Steuern (1345) getrennt behandelt.
Fehlt die Umsatz- oder Vorsteuerposition, bleibt diese Kennzahl leer. Gesamtleistung
und Betriebsergebnis ersetzen sie nicht. Betriebliche Kosten umfassen Material-
und Wareneinkauf sowie die Kostenartensumme; fehlende Bestandteile werden nicht
als null Euro angenommen (`BWA-IMPORT-MAPPING-001`).

Der einfache Cashflow-Proxy addiert nur vorhandene Abschreibungen zum
vorläufigen Ergebnis (DATEV 1240, Addison 3100). Ohne bekannte Abschreibungen
bleibt der Proxy leer. Er berücksichtigt keine tatsächlichen Zahlungsbewegungen
und ist keine Liquiditätsrechnung.

## 2. Hochrechnung

TaxTronik stellt zwei Rechenwege nebeneinander dar:

- **Lineare Run-rate:** Beginn und Ende der verwendeten unterjährigen BWA
  müssen im angezeigten Kalenderjahr liegen. Das Dashboard wechselt um
  Berliner Mitternacht ins neue Jahr. Die jüngste passende Periode wird mit
  `12 / erfasste Monate` auf das Gesamtjahr fortgeschrieben. Die Spanne wird
  mit zunehmender Datenabdeckung enger; eine Saisongewichtung findet nicht
  statt.
- **Vorjahrestrend:** Die Regression verwendet mindestens zwei rechnerisch
  zwölfmonatige `YEAR`-Perioden, die vollständig vor dem Zieljahr enden.
  Zieljahr, Zukunftsjahre und jahresübergreifende Perioden, die erst im
  Zieljahr enden, werden nach `BWA-PROJECTION-001` ausgeschlossen.

Abweichende Ergebnisse sind kein technischer Fehler, sondern zeigen die
unterschiedlichen Annahmen. Die Oberfläche weist die Datenbasis als Zahl der
erfassten Monate (`N/12`) aus. Eine Projektion ist keine Steuer- oder
Liquiditätsgarantie.

Ohne vorhandenes Ergebnis vor Steuern werden weder dessen Hochrechnung noch
eine darauf aufbauende Steuerpauschale angezeigt. Auch die Steuerschätzung in
der Periodenansicht verwendet kein vorläufiges Nachsteuerergebnis als Ersatz
(`BWA-TAX-ESTIMATE-001`).

Für die Jahresschätzung benötigt die Periodenansicht eine BWA vom 1. Januar
bis zum 31. Dezember 2025 oder 2026. Bei Teilperioden, abweichenden
Wirtschaftsjahren und anderen Jahren zeigt die Karte den Grund für die
fehlende Schätzung. Bei gewerblicher Tätigkeit ist der Hebesatz der Gemeinde
einzugeben, im Modellbereich von 200 bis 900 Prozent; ohne ihn nennt die Karte
keine Beträge. Die ausgewiesene Summe umfasst die berechneten
Ertragsteuern und gegebenenfalls den Solidaritätszuschlag. Umsatzsteuerbeträge
stehen gesondert in der Tabelle.

## 3. Planungen und Szenarien

Unter **BWA → Planungen** können Kanzleimitarbeiter mehrere benannte
Jahresplanungen mit Gesamtwerten je Planachse anlegen und gegen Ist und die
bevorzugte verfügbare Hochrechnung vergleichen.
Mandanten können eigene Planungen nur erstellen, ändern und löschen, wenn
**BWA-Ansicht** und **BWA-Planung** im Portal aktiviert sind. Planungen der
Kanzlei sehen sie nur lesend. Ist die BWA-Planung abgeschaltet, gilt das auch
für ihre eigenen Planungen. Herkunft, Ersteller und Änderungszeitpunkt bleiben
sichtbar; eine Mandantenplanung überschreibt keine Kanzleiplanung.

Empfohlener Ablauf:

1. Ausgangsperiode und Szenarionamen festlegen.
2. Erlös-, sonstige Ertrags-, Kosten- und Steuerannahmen erfassen.
3. Plan gegen Ist und die bevorzugte verfügbare Hochrechnung vergleichen.
4. Annahmen mit dem Mandanten abstimmen und fachlich dokumentieren.
5. Veraltete Szenarien nicht als aktuelle Prognose weiterverwenden.

Als Planbasis stehen nur volle Jahre zur Auswahl, auch abweichende
Wirtschaftsjahre mit zwölf Monaten. Der Assistent nennt nicht angebotene
Teilperioden; ihre Werte sind keine Jahreswerte und werden nicht hochgerechnet.

Beim Vergleich mit der Hochrechnung ist die Planung für das Hochrechnungsjahr
vorausgewählt, eine finale vor einem Entwurf. Gilt die gewählte Planung für ein
anderes Jahr, steht darüber ein Hinweis mit beiden Jahren.

Eine automatische Vorbelegung steht nur für vollständige, zu den Planachsen
passende Ausgangswerte zur Verfügung. Fehlen Einzelpositionen oder stimmt die
Summe nicht centgenau mit dem Ergebnis vor Steuern überein, zeigt TaxTronik den
Grund und lässt die manuelle Planung zu. DATEV-Bestandsänderungen, aktivierte
Eigenleistungen und neutraler Aufwand können in den vorhandenen Planachsen
nicht getrennt vorbelegt werden; sie müssen für eine automatische Übernahme
ausdrücklich mit null Euro vorliegen. Ungeklärte Differenzen werden nicht als
sonstige Erträge eingefügt. Auch eine lesbare kompakte Addison-BWA kann deshalb
für eine vollständige automatische Planvorbelegung unzureichend sein.

Manuelle BWA-Daten haben keine automatische Positionszuordnung und werden deshalb nur manuell geplant. Im Dashboard und Planvergleich bleiben fehlende Werte ausdrücklich unbekannt; sie werden weder als null Euro noch als berechnetes Ergebnis ergänzt. Die Umsatzzeile vergleicht reine Umsatzerlöse ohne sonstige Erträge.

Bereits gespeicherte und manuell bearbeitete Planungen bleiben unverändert.
Die korrigierte Kennzahlzuordnung wird beim erneuten Lesen auch auf historische
BWA-Rohpositionen angewendet. Prüfen Sie frühere Planvorbelegungen gegen die
Original-BWA; insbesondere können zuvor Gesamtleistung als Umsatz oder
Betriebsergebnis als Vorsteuerergebnis übernommen worden sein. Diente ein
Quartal, ein Monat oder ein Teiljahr als Basis, stehen dessen Beträge
unverändert als Jahreswerte in der Planung.

## 4. Grenzen

- Kein Live-Banking und keine DATEV-API-Synchronisation.
- Keine automatische fachliche Freigabe von Annahmen.
- Ergebnisse hängen vollständig von importierten Daten und eingegebenen
  Szenarien ab.
- Die fest hinterlegten Positionsnummern gelten nur für die beschriebenen
  BWA-Schemata. Technisch richtige Kennzahlen sind keine steuerliche Überleitung;
  die USt-Pauschale berücksichtigt etwa keine gemischten oder steuerfreien Umsätze.
- Exporte und Screenshots müssen außerhalb von TaxTronik nach dem
  Berechtigungskonzept der Kanzlei behandelt werden.
