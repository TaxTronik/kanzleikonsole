# Vollmachten: Unterschrift über den Link und technischer Ablaufworker

## Unterschrift über den Link

Der Weg `/poa/sign` läuft im Portalprozess ohne Sitzung (`POA-SIGNING-CONFIRMATION-001`).
`server/poa/signing-link.ts` ruft als Gast (`withEmptyContext`) Datenbankfunktionen auf und nennt
ihnen den SHA-256 des Linktokens:

| Schritt          | Funktion                                                  | Ergebnis                                                |
| ---------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| Anzeige          | `app.poa_signing_open`                                    | versandter Inhalt, Kanzleiname                          |
| Dokument         | `app.poa_signing_document`                                | Speicherort der versandten Fassung                      |
| Code anfordern   | `app.poa_signing_request_code`                            | Kennung der Anforderung, Wartezeit oder Grenze erreicht |
| Stand abfragen   | `app.poa_signing_code_status`                             | `REQUESTED` bis `SENT`, `UNCERTAIN` oder `FAILED`       |
| Code hinterlegen | `app.poa_signing_issue_code`, nur Worker                  | Mailauftrag                                             |
| Versand melden   | `app.poa_signing_finish_code`, nur Worker                 | entwertet den Code nach sicherem Fehlschlag             |
| Unterschreiben   | `app.poa_signing_submit_code`, `app.poa_signing_complete` | gezählt; danach unterschrieben oder nicht               |

Das Portal setzt nur einen Schalter ohne Inhalt. Der Job `poa-signing-code` liest die Anforderung
aus der Datenbank, übernimmt sie höchstens einmal und nur in den ersten zwei Minuten. Bricht er beim Versand ab, bleibt
der Stand `SENDING`; ein zweiter Lauf versendet nicht noch einmal. Die Seite fragt den Stand 25 Sekunden
lang ab und meldet den Versand danach als ungewiss. Den Code gibt der Worker nur in die Mail; in
Protokoll oder Fehlertext gehört er nicht.

`poa_signing_code` hält je Anforderung den Stand und die gezählten Eingaben. Die Tabelle ist für
jede Anwendungsrolle geschlossen. Codehash, Ablauf und Zähler stehen weiter an der Vollmacht; der
Worker löscht Anforderungen nach sieben Tagen (`magic-link-cleanup`).

Eingabe und Vergleich müssen zwei Transaktionen bleiben: `app.poa_signing_complete` wertet nur eine
Eingabe aus einer festgeschriebenen anderen Transaktion. In einer gemeinsamen Transaktion ist die
Antwort immer „falsch“.

## Hinweis zur Unterschrift

`app.poa_signing_complete` schreibt Status, Protokolleintrag und den Hinweis `POA_SIGNED` in einer
Transaktion. Empfänger ist die anlegende Person. Ist sie inaktiv oder ohne Zugriff auf den Mandanten,
geht er an Berufsträger und Hauptbearbeiter mit Zugriff, sonst an die Leitung und zuletzt an alle
Berechtigten (`ACCESS-NOTIFICATION-RECIPIENT-001`). Bei ausgeschaltetem Vollmachtsmodul entfällt er.
Mit ausgewähltem Ansprechpartner (`signerContactId`) steht dieser als Akteur im Protokoll, sonst
`SYSTEM`. `sign-contact-db.test.ts` und `signing-link-db.test.ts` belegen das gegen PostgreSQL.

## Ablaufworker

`apps/worker/src/jobs/poa-expiry-check.ts` verarbeitet ausschließlich signierte
Vollmachten mit gesetztem `validUntil`. Das Datum gilt einschließlich des
Berliner Kalendertags; erst am Folgetag ist der technische Ablauf fällig.
Das Warnfenster bleibt bei 30 Tagen. Maßgeblich ist `POA-LIFECYCLE-001`;
materiell-rechtliche Wirkung und außerhalb des Produkts erklärte Widerrufe
werden dadurch nicht bewertet.

Der Worker lädt zunächst nur Kandidatenkennungen. Eine Transaktion pro
Vollmacht sperrt die Fachzeile und liest ihren aktuellen Zustand erneut.
Widerrufene, gelöschte oder nicht mehr fällige Kandidaten erzeugen keine
veralteten Hinweise. Der gemeinsame Accessfilter prüft aktuelle aktive
Verantwortliche, hilfsweise ADMIN/PARTNER (`ACCESS-NOTIFICATION-RECIPIENT-001`).

EXPIRED, Auflösung der bisherigen Ablaufwarnung, `poa.expire` und neue Hinweise
liegen in derselben Transaktion. Schlägt ein Hinweis fehl, bleibt der Vorgang
SIGNED und ist vollständig wiederholbar. Ohne Empfänger werden Status und
Evidence trotzdem geschrieben; eine persönliche Nachricht kann dann nicht
entstehen. Bei ausgeschaltetem Vollmachtsmodul, beendetem Mandat oder
anonymisiertem Mandanten entfallen nur die Hinweise.
Scheitert eine Vollmacht oder eine Kanzlei, bearbeitet der Lauf die übrigen und
endet danach als Fehler. Die Ergebniszähler `soon`/`expired` zählen weiterhin Empfängerhinweise,
nicht Statuswechsel. Kein SMTP- oder n8n-Aufruf erfolgt in diesem Job.

Die Worker-Tests prüfen inklusive Datumsgrenzen, Zuständigkeiten, gemeinsamen
Transaktionskontext, verlorenen Status-Claim sowie Rollback/Retry im synthetischen
Transaktionsmodell. Ein ergänzender isolierter PostgreSQL-18-Lauf am 07.09.2026
hat vier Fälle mit echten SQL-Schreiboperationen geprüft: ein nach dem
Notification-Insert ausgelöster SQL-Fehler rollt Status, Audit und Hinweis
zurück; Retry und Wiederholung erzeugen sie genau einmal. Ohne aktive Empfänger
bleibt der Status-/Auditfortschritt erhalten. Zwei konkurrierende Widerrufe
(Ablauf und Warnung) belegen über `pg_blocking_pids` das tatsächliche Warten auf
den Row-Lock und das anschließende Verwerfen des überholten Kandidaten. Der
Test ruft den echten Prozessor mit abgefangenem BullMQ-Start auf; er prüft keinen
Queue-Transport oder externen Versand.
