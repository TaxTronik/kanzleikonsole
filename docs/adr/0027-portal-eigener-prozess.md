# ADR 0027 — Portal als eigener Prozess mit eigener Datenbankrolle

**Status**: Vorschlag, von der Produktverantwortung noch zu bestätigen
**Datum**: 2026-12-29

**Kontext**: Kanzlei und Mandantenportal liefen in einem Webprozess. Wer ihn über das
Portal übernahm, hatte alles, was die Kanzlei hat: die Verbindung zur Datenbank mit den
Rechten des Personals, den Schlüssel für deren Sitzungen, die Secret-Box, Mailversand,
Lizenz und Schnittstellen. Das Portal steht offen im Internet, und seine Anmeldung
verlangt nur Zugriff auf ein Postfach. Die Mandantentrennung in der Datenbank
([ADR 0002](0002-rls-und-app-level-tenancy.md)) half dagegen nur begrenzt, weil der
Prozess selbst angibt, für wen er handelt.

## Entscheidung

1. **Zwei Prozesse aus einem Image.** `TAXTRONIK_PROZESS` wählt `kanzlei` (Dienst `app`)
   oder `portal` (Dienst `portal`). Welche Seiten und Routen zu welchem Prozess gehören,
   steht in `apps/web/src/lib/prozess-routen.ts`. Der Build kürzt je Prozess die Manifeste
   von Next.js: Fremde Seiten, Routen und Server-Actions gibt es dort nicht (404). Am
   gebauten Server prüft das `scripts/ci/check-prozesstrennung.mjs`.
2. **Eigene Datenbankrolle.** Das Portal verbindet als `taxtronik_portal`. Die Datenbank
   erkennt es an der Anmeldung: Personal oder Systemprozess kann die Rolle nicht sein,
   gleich welchen Kontext der Prozess setzt. Sie hat Rechte nur an einzelnen Tabellen,
   Spalten und Funktionen (`ACCESS-TENANT-RLS-001`). Weder Kanzlei noch Portal haben eine
   Verbindung mit BYPASSRLS; Schritte vor der Anmeldung sind Datenbankfunktionen für
   genau einen Schritt.
   - **Sitzungen.** Beim Einlösen des Anmeldelinks stellt die Datenbank ein zufälliges
     Geheimnis aus und speichert dessen SHA-256. Kanzlei, Kontakt und Mandant bestimmt sie
     daraus, je Anweisung neu. Abmelden, Sperre und Mandatsende wirken in derselben
     Transaktion ([ADR 0010](0010-session-strategie-und-cookie-scope.md)).
   - **Lesen über Sichten.** Inhalte liest das Portal nur im Schema `portal`. Ein Leserecht an
     der Tabelle genügte, um mit `EXPLAIN ANALYZE` Werte fremder Zeilen abzufragen.
   - **Anhängen und Löschen über Funktionen.** Die Prüfkette schreibt eine Datenbankfunktion
     mit eigener Uhr und eigenem Vorgänger. Kein Tabellenrecht des Portals erlaubt ein
     `LOCK TABLE`, das die Kanzlei anhält.
   - **Grenzen für das, was bleibt.** Größe und Form jeder Zeile und jedes Eintrags sind
     begrenzt, am engsten bei Zeilen, die in Listen der Kanzlei stehen. Diese Listen laden nur die
     neuesten und nennen die Gesamtzahl. Deploy, Update und Restore setzen Passwort,
     Verbindungsgrenze, Einstellungen und Default-Privilegien der Dienstrollen zurück.
3. **Eigene Zugänge.** Das Portal hat einen eigenen Sitzungsschlüssel
   (`PORTAL_AUTH_SECRET`), ein eigenes Redis
   ([ADR 0019](0019-redis-zugaenge-ausgangsnetze-prozessgrenzen.md#nachtrag-2026-12-30-eigenes-redis-für-das-portal)),
   einen S3-Zugang, der Dokumente liest und nur in den Eingang schreibt
   ([ADR 0005](0005-storage-seaweedfs-objectlock-clamav.md#addendum-2026-12-30-das-portal-liest-und-legt-im-eingang-ab)),
   und eigene Zugänge zu fibu und Tax-CMS. Keine Secret-Box, kein SMTP, kein n8n, kein ELSTER,
   kein ClamAV, keine Lizenz. Jeder Prozess prüft vor dem Start Umgebung und Datenbankrolle
   (`apps/web/start.ts`, `apps/worker/src/start.ts`) und bricht ab, wenn ein Zugang gesetzt ist, der
   einem anderen gehört. Den Schlüssel, mit dem Next.js Argumente von Server-Actions verschlüsselt,
   leitet er aus seinem Sitzungsschlüssel ab. Die Vorschau von Next.js ist abgeschaltet: Ihre
   Schlüssel lägen im veröffentlichten Image, und wer sie kennt, beendet mit einer Anfrage den Server.
4. **Der Worker handelt.** Anmeldelink und Unterschriftscode erzeugt und verschickt er. Das
   Ergebnis der Virenprüfung und die Aufbewahrungsfrist eines Uploads trägt er ein. Das Portal
   hinterlässt eine Zeile in der Datenbank und setzt einen Schalter.
5. **Getrennte Domains sind in Produktion Pflicht.** Browser trennen Cookies nach dem Host,
   nicht nach dem Port. `./taxtronik doctor`, `deploy` und `update` und der Start der
   Dienste lehnen gleiche Hosts ab. Unter der Portaladresse bedient die Kanzlei nur den
   Prüflink `/audit-verify`, und den nur lesend.
6. **Beide wechseln zusammen.** `deploy`, `update` und `rollback` starten Kanzlei und
   Portal aus demselben Image-Digest und warten auf beide. Dem Reverse-Proxy genügt ein
   eigenes Netz zum Portal.

## Konsequenzen

- `PORTAL_AUTH_SECRET` lässt sich rotieren, ohne TOTP, Secret-Box oder Sitzungen der
  Kanzlei zu berühren.
- Ein Container mehr: 1 GiB Speichergrenze, bis zu 10 Datenbankverbindungen, ein zweiter
  Host-Port (`127.0.0.1:3001`).
- Bestehende Installationen mit einer gemeinsamen Adresse brauchen vor dem Update eine
  zweite Domain und eine Proxy-Regel. Kontakte melden sich einmal neu an, Kalender-Abos
  müssen neu abonniert werden
  ([Umstieg](../operations/subdomain-trennung.md#umstieg-von-einem-webdienst)).

## Was die Grenze leistet

Maßstab ist ein vollständig übernommener Portalprozess, der eigenes SQL ausführt.

**Verhindert** wird, dass er Daten anderer liest oder ändert, Nachweise fälscht oder etwas
hinterlässt, das nach dem Anhalten des Portals weiterwirkt: eine unlesbare Prüfkette, übergroße
oder massenhafte Zeilen, an denen Seiten der Kanzlei oder des Portals scheitern, unbrauchbare
Sicherungen, Wiederherstellungen oder Exporte, veränderte Rollen. Ausgenommen sind:

- die volle Platte (unten),
- das Auskunftspaket eines Kontakts. Es lädt seinen ganzen Bestand auf einmal und entsteht nicht, wenn
  unter seinem Namen mehr als rund 32.000 Gespräche liegen oder das Paket größer als 25 MiB wird
  (Texte, Angaben und Protokoll, ohne Dateien; Upload-Grenze `MAX_UPLOAD_BYTES`). Die Kanzlei stellt
  die Auskunft dann von Hand zusammen.
- ein einzelner Tag mit mehr als 40.000 Belegen eines Mandanten oder über 24 MiB Titeln und
  Dateiangaben. Der DATEV-Belegexport lehnt ihn ab, bevor er etwas lädt, und kleiner als ein Tag ist
  kein Zeitraum. Alle anderen Tage lassen sich exportieren: Das Anlagedatum setzt die Datenbank.

**Nicht verhindert** wird, dass er PostgreSQL überlastet, solange er läuft: mit offenen
Transaktionen, einer vollen Sperrtabelle, Speicher, WAL oder Verbindungen, die sich nie anmelden.
PostgreSQL kennt dafür keine Grenze, die eine Rolle nicht selbst aufheben könnte. Abhilfe ist
`./taxtronik compose stop portal`. Der Befehl beendet auch zurückgebliebene Datenbanksitzungen des
Portals; PostgreSQL bemerkt den Verlust eines Clients sonst erst am Ende der laufenden Anweisung.
Gemessen arbeitet die Kanzlei danach in unter einer Sekunde wieder, auch wenn PostgreSQL während der
Überlast neu gestartet ist. Einzelne Anweisungen lassen sich nicht unterbrechen, etwa ein
aufwendiges `xpath`. Ihren Prozess beendet der Befehl nach fünf Sekunden mit `KILL`. PostgreSQL
trennt dann alle Verbindungen und stellt sich wieder her; Kanzlei und Worker verbinden sich neu.
Gemessen schreibt die Kanzlei nach sieben Sekunden wieder.

**Nicht verhindert** wird auch, dass er die Platte füllt, über die Prüfkette gemessen rund 50 MB je Sekunde.
PostgreSQL kennt keine Mengengrenze je Rolle. Das Anhalten beendet das Wachsen, schafft aber keinen
Platz, und die Einträge bleiben: Die Prüfkette lässt sich nicht kürzen. Die Kanzlei arbeitet weiter,
sobald jemand Platz schafft, ohne Neustart von PostgreSQL. Eine Mengengrenze in der Anwendung hülfe
nicht, weil der übernommene Prozess eigenes SQL ausführt.

Anzeichen und Vorgehen für beides:
[Betrieb](../operations/day-2-operations.md#das-portal-überlastet-die-datenbank).

Gegen eine Transaktion, die nur aus Versehen hängt, stehen Zeitgrenzen an der Rolle (`lock_timeout`
5 s, `idle_in_transaction_session_timeout` 4 s, `transaction_timeout` 20 s). An der Prüfkette steht
höchstens eine Transaktion des Portals vor der Kanzlei.

**Was ein übernommener Portalprozess kann:**

- Er handelt für die Kontakte, deren Sitzung er sieht: wer sich während der Übernahme anmeldet
  oder eine Seite aufruft. Mit einer Kennung allein erreicht er niemanden. Gastwege
  (Personalfragebogen, GwG-Einladung, Vollmacht) hängen ebenso am Geheimnis ihres Links.
- An fremden Zeilen liest er Kennungen und welche Zeilen zusammengehören, bei einigen Vorgängen
  Status, Fristen, Zähler und Herkunft (Feld `t` in `packages/db/src/testing/portalrechte.ts`),
  dazu die ungefähre Zeilenzahl. Titel, Dateinamen, Speicherorte, Prüfsummen, Beträge, Namen,
  Adressen und Texte nicht.
- Er liest Dokumente, deren Speicherort er kennt, auch die anderer Mandanten. Speicherorte enthalten
  eine zufällige Kennung; auflisten kann er sie nicht, und die Datenbank nennt ihm nur die der
  angemeldeten Kontakte.
- Er belegt zwei von drei Plätzen im Lesedienst; einer bleibt der Kanzlei. ClamAV erreicht er nicht.
- Den Code beider Oberflächen findet er in seinem Container. Die Trennung im Build hält Aufrufe ab,
  nicht jemanden, der im Prozess Code ausführt; dagegen wirken Rolle und Zugänge.

Der Host kennt alle Geheimnisse; gegen ihn hilft die Trennung nicht.

## Alternativen verworfen

- **Nur eine zweite Datenbankrolle im selben Prozess**: Der Prozess hielte beide
  Zugänge; wer ihn übernimmt, wählt den stärkeren.
- **Eigenes Image oder eigenes Paket für das Portal**: trennt auch den Code, verdoppelt
  aber Build, Signatur und Update. Die gekürzten Manifeste erreichen dieselbe Grenze für
  Aufrufe von außen.
- **Ein Host mit zwei Pfaden**: Beide Oberflächen teilten Cookies und Ursprung. Eine
  Skriptlücke im Portal handelte dann im Browser der Kanzlei.
- **Unterschriebener Kontext statt Sitzungstabelle**: Der Prozess müsste den Schlüssel
  kennen, und Abmelden wirkte in der Datenbank nicht.
- **Lesen nur über Funktionen**: ersetzte Prisma im ganzen Portal. Sichten leisten dasselbe;
  Abfragen und Policies bleiben, wie sie sind.
- **Einträge des Portals über eine eigene Kette oder den Worker**: hielte die Prüfkette ganz frei,
  trennte aber den Nachweis vom Vorgang, zu dem er gehört.
- **Überlast durch das Portal abfangen** (hängende Sitzungen laufend beenden, Verbindungen
  vorhalten, ein Vermittler, der Verbindungen je Dienst zählt): Jede Abhilfe deckt einen Weg, der
  nächste bleibt. Das Portal anzuhalten wirkt gegen alle.
- **Vergleiche in der Datenbank als nicht leckfrei kennzeichnen**: änderte den
  Systemkatalog für alle Rollen, kostete die Kanzlei ihre Indizes und überstünde kein Upgrade.
- **Schalter für den alten Betrieb mit einem Prozess**: hielte zwei Wege am Leben, von
  denen einer die Trennung aufhebt.
