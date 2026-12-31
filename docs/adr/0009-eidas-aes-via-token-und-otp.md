# ADR 0009 — Elektronischer Vollmachtsnachweis via Token und E-Mail-Code

**Status**: Revidiert (Iteration 107; frühere AES-Einstufung zurückgenommen)

**Datum**: 2026-05-10, revidiert 2026-08-01, ergänzt 2026-12-29 (Entwurf, von der Kanzlei noch nicht geprüft)

**Kontext**: Vollmachtgeber sollen eine konkrete Vollmachtsfassung elektronisch
bestätigen können. Für eine fortgeschrittene elektronische Signatur verlangt
Art. 26 eIDAS unter anderem eine belastbare Identifizierung, alleinige Kontrolle
der Signaturerstellungsdaten und die Erkennbarkeit nachträglicher Änderungen.

## Entscheidung

Die Anwendung stellt einen elektronischen Bestätigungs- und Nachweisprozess
bereit, stuft ihn aber **nicht als AES oder QES** ein:

1. Ein 32-Byte-Zufallstoken wird gehasht gespeichert und als Magic-Link an die
   hinterlegte E-Mail-Adresse gesendet (TTL 72 Stunden).
2. Nach ausdrücklicher Bestätigung des angezeigten Inhalts wird ein
   sechsstelliger Code gehasht gespeichert und separat an dasselbe Postfach
   gesendet (TTL 10 Minuten).
3. Bereits beim Versand wird ein unveränderlicher JSON-Snapshot erzeugt. Bei
   PDF-Vollmachten enthält er die exakte Dokumentversions-ID und deren SHA-256;
   bei Textvollmachten den vollständigen angezeigten Text. Die öffentliche
   Ansicht liefert ausschließlich diesen Snapshot.
4. Beim Abschluss werden Token, Code, Snapshot-Hash, Zeitpunkt, IP und
   User-Agent geprüft beziehungsweise protokolliert. Statuswechsel und
   Evidence-Record erfolgen in derselben Datenbanktransaktion.

Magic-Link und Code gehen an dasselbe Postfach. Sie sind daher keine
unabhängigen Faktoren und ersetzen keine belastbare Identitätsfeststellung.

## Gleichzeitige Code- und Linkwechsel

`POA-SIGNING-CONFIRMATION-001` bindet jeden schreibenden Schritt an den weiterhin
aktuellen Link- und Codezustand. Die vorgelagerte Anzeige oder Prüfung reserviert
keinen Code. Wird zwischen Lesen und Schreiben ein neuer Code ausgegeben, darf
ein bereits laufender Signaturversuch mit dem alten Code nicht abschließen.

Eine erneute Linkausgabe beendet auch noch laufende Codeanforderungen und
Fehlversuche des alten Links: Sie dürfen weder einen Code überschreiben noch
die Zähler des neuen Links verändern. Erst nach dem Hinterlegen des Codes wird
eine Code-Mail versandt. Der Abschluss prüft Link, Code, Ablauf und
Fehlversuchsgrenzen; Statuswechsel und Evidence bleiben in derselben
Transaktion.

## Code im Worker, Prüfung in der Datenbank (29. Dezember 2026)

Der Weg mit Link läuft im Portalprozess, der aus dem Internet erreichbar ist. Bis dahin würfelte er
den Code selbst, zählte die Fehlversuche und las die Vollmacht mit Eigentümerrechten. Wer ihn
übernimmt, hätte damit ohne das Postfach unterschreiben können. Seither gilt:

- Der Worker erzeugt und versendet den Code. Der Portalprozess vermerkt nur die Anforderung und
  liest deren Stand; hinterlegen darf einen Code allein die Owner-Rolle.
- Link, Obergrenzen, Vergleich, Statuswechsel, Evidence und Hinweis liegen in Funktionen der
  Datenbank, die der Prozess als Gast mit `taxtronik_portal` aufruft.
- Eingabe und Ergebnis sind zwei Transaktionen. Die Datenbank vergleicht nur eine Eingabe, deren
  Zählung festgeschrieben ist. In einer Transaktion könnte der Aufrufer nach einem falschen Code
  zurückrollen und beliebig oft raten.

Verworfen wurde, den Vergleich dem Worker zu überlassen: Er bräuchte je Eingabe einen Auftrag, und
eine Störung des Workers hielte auch den Abschluss auf. Verworfen wurde auch, den Code im
Portalprozess zu erzeugen und nur zu versenden: Er wäre dort lesbar.

Der Preis: Fällt der Worker aus, kann niemand unterschreiben, der noch keinen Code hat. Die
Seite meldet den Versand dann als ungewiss. Eine Übernahme des Portalprozesses bleibt gefährlich,
solange jemand gerade unterschreibt: Link und Code gehen bei der Eingabe durch ihn hindurch.

Nachweise sind `apps/web/src/server/poa/__tests__/signing-link-db.test.ts` für Zählung,
Gleichzeitigkeit und Rechte gegen PostgreSQL sowie
`apps/worker/src/jobs/__tests__/poa-signing-code-db.test.ts` für den Versand. Die bestehenden
Snapshot- und Datenbanktests bleiben die Nachweise für Inhaltsbindung und Statusintegrität.

## Konsequenzen

**Vorteile**

- Exakte Bindung an die beim Versand angezeigte Text- oder PDF-Version
- Serverseitig zwingende ausdrückliche Inhaltsbestätigung
- Begrenzte Token-/Code-Laufzeit und begrenzte Fehlversuche
- Hash-verkettete Beweisspur für die abgegebene elektronische Erklärung

**Grenzen**

- Keine bestätigte fortgeschrittene oder qualifizierte elektronische Signatur
- Kompromittierung des E-Mail-Postfachs kann Link und Code offenlegen
- Rechtliche Formanforderungen des konkreten Vorgangs müssen außerhalb dieser
  technischen Funktion bewertet werden
- Für AES/QES ist ein entsprechend bewerteter Signaturdienst erforderlich

## Erweiterungspfad

Eine zukünftige Integration eines geeigneten Signaturdienstes muss dessen
Identitätsprüfung, Signaturdaten, Zertifikats-/Validierungsnachweise und die
Bindung an denselben Inhalts-Snapshot übernehmen. Eine solche Integration ist
derzeit nicht implementiert.

## Nicht gewählte Alternativen

- Nur Magic-Link ohne zusätzlichen Code
- Ungeprüfte Behauptung, zwei E-Mails an dasselbe Postfach seien zwei
  unabhängige Faktoren
- Produktzusage als AES/QES ohne externe fachliche Konformitätsbewertung
