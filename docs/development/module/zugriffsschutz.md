# Technische Modulbeschreibung: Zugriffsschutz und Benutzerverwaltung

## Zweck

Berufsträgerqualifikation und optionale DATEV-Beraternummer werden unabhängig
von technischen Rollen gepflegt. Die Qualifikation erhöht keine Admin-, Audit-
oder Abrechnungsrechte. Bei GwG-Entscheidungen werden aktives Konto, Qualifikation
und ausdrückliche Mandatszuordnung frisch aus der Datenbank geprüft. Ein Entzug
lässt historische Freigaben und Zuordnungen erhalten; die Benutzerverwaltung
zeigt dadurch unbesetzte Mandate. Migrationswerte aus vorhandenen ausdrücklichen
Berufsträgerzuordnungen bleiben bis zur manuellen Bestätigung als Altzuordnung
erkennbar. Die Beraternummer ist optionaler Text ohne DATEV-Synchronisation.

Zwei strikt getrennte Anmeldekontexte (Kanzlei/Staff und Mandanten/Portal),
rollenbasierte Berechtigungen, Mandantentrennung in Tiefenstaffelung
(App-Guards + Postgres-RLS) und vollständige Anmelde-Protokollierung.

Die Mandantenauswahl für neue Rechnungen und externe Rechnungsuploads verwendet
bereits beim Lesen den zentralen OPEN-/RESTRICTED-/Vertraulichkeitsfilter
(`ACCESS-CLIENT-MODE-001`). Das Rechnungsrecht allein reicht nicht aus;
die Actions prüfen den Zugriff beim Speichern nochmals. Ohne auswählbaren
Mandanten erläutern Rechnung, Vollmacht und Mandanten-Assistenten die fehlende
Voraussetzung, ohne einen kanzleiweiten Bestand zu behaupten. Die Mandantenliste
bleibt erreichbar; „Mandant aufnehmen“ wird nur mit `CLIENT_CREATE` angeboten.

## Authentifizierung

- **Staff, Standardmodus:** Passwort (argon2id, min. 12 Zeichen bei
  Anlage und Änderung) + **TOTP-Pflicht** (Self-Enrollment beim Erstlogin,
  60-min-Fenster, serverseitig erzeugter QR; Secret verschlüsselt; 8 einmalige
  zehnstellige Backup-Codes, argon2id-gehasht, atomarer Konsum; TOTP-Replay-Schutz
  via Redis SET NX, fail-closed). Ein Code gilt auch ein 30-Sekunden-Fenster
  davor und danach, damit ein Code kurz vor dem Wechsel und eine leicht
  abweichende Telefonuhr nicht scheitern; die Replay-Sperre deckt diese 90
  Sekunden ab. Das reguläre Loginfeld akzeptiert entweder
  sechs TOTP-Ziffern oder einen vollständigen Recovery-Code; Beschriftung,
  Formatprüfung und mobile Tastatur unterstützen beide Wege. Die Prüfung und
  der Einmalverbrauch erfolgen unverändert auf dem Server
  (`ACCESS-TENANT-RLS-001`).
- **Passwortschritt und Einmal-Ticket:** Die Passwortprüfung liegt allein im
  Staff-Login-Service (`server/auth/staff-login.ts`). Unbekannte Kanzlei,
  unbekannte, deaktivierte, gesperrte oder Hardware-only-Konten, Konten mit
  erschöpftem Passwortkontingent und falsche
  Passwörter erhalten dieselbe Meldung und kosten genau einen argon2id-Vergleich,
  notfalls gegen einen Dummy-Hash gleicher Kosten (S-09). Solange sich noch ein
  Konto mit einem früheren bcrypt-Hash anmelden kann, kommt bei jedem Versuch ein
  bcrypt-Vergleich dazu, auch bei unbekannten Konten; sonst fiele das alte Konto
  durch die längere Antwortzeit auf. Jede Ablehnung wartet nach dem Vergleich ein
  zufälliges Fenster von 250 bis 500 ms ab (`server/auth/anti-timing.ts`); es
  überdeckt Zähler und Protokolleintrag, die nur ein bestehendes Konto
  verursacht. Die Anmeldung ersetzt den alten Hash und hält
  das in der Prüfkette fest (`auth.password_hash.renew`). Backup-Codes mit altem
  Hash gelten bis zu ihrem Verbrauch. Verfahren und Parameter:
  [ADR 0025](../../adr/0025-passwort-hashes-argon2id.md). Der Vergleich
  läuft nicht im Haupt-Thread, sondern in einem begrenzten worker_threads-Pool
  (`server/auth/password-hash-pool.ts`, 2–4 Threads je nach
  `os.availableParallelism()`, höchstens 32 wartende Vergleiche). Ist die
  Warteschlange voll oder der Pool gestört, wird der Versuch sofort mit
  derselben Meldung abgewiesen, ohne Vergleich und ohne gezählten Fehlversuch;
  eine gedrosselte Warnung meldet die Sättigung. Unter Sättigung hängt die
  Antwortzeit von der Last und nicht vom Konto ab, der Timing-Seitenkanal ist
  dann gegenstandslos. Ein Backup-Code im zweiten Schritt wird im selben Pool
  stets mit allen gespeicherten Hashes verglichen (bis zu acht, ohne Abbruch
  beim ersten Treffer, alle Vergleiche gemeinsam oder gar nicht angenommen);
  Arbeit und Antwortzeit verraten so nicht, welcher Code passt. Ist der Pool
  ausgelastet oder gestört, gilt dasselbe wie beim Passwort: dieselbe Meldung,
  kein gezählter Fehlversuch, kein Verbrauch. Neue Hashes (Anlage, Änderung und
  Rücksetzen eines Passworts, die acht Backup-Codes der Einrichtung) und die
  Passwortabfragen im Profil und bei der Wiederherstellung laufen im selben
  Pool; ist er ausgelastet, bittet die Meldung um einen neuen Versuch. Serverdateien
  dürfen weder `bcryptjs` importieren noch argon2id selbst rechnen
  (`bcrypt-main-thread.test.ts`, `password-hash-main-thread.test.ts`). Nach dem
  Passwortschritt stellt der Server ein fünf Minuten gültiges Einmal-Ticket
  aus, gebunden an Konto, Tenant, Auth-Revision und Passwort-Hash; Redis
  speichert nur dessen Hash. TOTP/Backup-Code, Erst-Enrollment und der lokale
  DEV-Formularpfad lösen das Ticket atomar ein, statt das Passwort erneut zu
  prüfen. Ein zweiter Einsatz, eine geänderte Revision, ein geändertes
  Passwort oder Sperre/Deaktivierung/Hardware-only dazwischen führen zur
  Neuanmeldung (R-04).
- **TOTP-Erstsetup bei parallelen Änderungen:** Nach der Passwortprüfung wird
  der aktuelle Account an den geprüften Passwort-Hash und die ursprüngliche
  Auth-Revision gebunden. Ein neues Secret wird nur für ein weiterhin offenes
  Setup atomar gesetzt; ein inzwischen bestätigtes Enrollment bleibt erhalten.
  Vor der Secret-/QR-Ausgabe wird der unveränderte, aktive und ungesperrte
  Passwortmodus einschließlich Setup-Fenster erneut geprüft. Die Bestätigung
  bindet auch nach dem Backup-Code-Hashing denselben Passwort-/Revisionsstand.
  Passwortreset, Moduswechsel oder verlorener paralleler Claim führen zur
  Ablehnung ohne Secret-/Backup-Code-Ausgabe (`ACCESS-TENANT-RLS-001`).
- **Staff, optionaler Hardware-only-Modus:** Ein Mitarbeiter kann im eigenen
  Profil mindestens zwei geeignete physische FIDO2-Sicherheitsschlüssel
  registrieren und den Modus danach mit einer WebAuthn-Assertion bewusst
  aktivieren. Solange er aktiv ist, akzeptiert die Staff-Anmeldung
  ausschließlich einen registrierten Schlüssel; Passwort, TOTP und
  Backup-Code sind keine Fallback-Anmeldewege. Die Schlüsselliste bleibt bis
  zur ebenfalls schlüsselbestätigten Deaktivierung gesperrt.
- **Hardware-Policy:** Registrierung, Moduswechsel und Anmeldung verlangen
  User Verification. Die Registrierung fordert `cross-platform`, ein
  discoverable Credential und `singleDevice`; gesicherte Credentials werden
  abgelehnt. Zulässig sind ausschließlich gemeldete Hardware-Transporte USB,
  NFC, BLE oder Smartcard; `internal`, `hybrid` und `cable` werden abgelehnt.
  Die WebAuthn-Zeremonie ist fünf Minuten gültig, in Redis atomar einmalig
  konsumierbar und an Purpose, RP ID sowie Origin gebunden. Registrierung,
  Moduswechsel, Credential-Widerruf und Recovery binden zusätzlich die
  `authRevision` der signierten Staff-Session; ein zwischenzeitlicher
  Sicherheits- oder Moduswechsel macht die Zeremonie unbrauchbar.
- **Verbindliche Attestation:** Hardware-Enrollment setzt eine nichtleere
  `WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST` voraus. Die positive, monoton zu
  erhöhende `WEBAUTHN_HARDWARE_POLICY_REVISION` bindet den Aktivstatus und den
  kanonischen Hash der sortierten Allowlist clusterweit. Eine leere Allowlist
  bindet einen global deaktivierten Zustand; bei Änderungen ist die Revision
  zu erhöhen. Das Enrollment fordert
  `attestation: direct` und akzeptiert nur eine vollständige `packed`-
  Attestation mit Zertifikatskette. Der FIDO Metadata Service (MDS) wird aus
  einem selbst verifizierten signierten Gesamt-BLOB `strict` initialisiert.
  Der vollständige MDS-Eintrag muss einen aktuell wirksamen
  `FIDO_CERTIFIED*`-Status enthalten; außer `UPDATE_AVAILABLE` werden alle
  anderen oder unbekannten Statuswerte abgewiesen. Das aktuelle Metadata
  Statement muss die AAGUID, Attestation Roots, `basic_full`, Hardware- oder
  Secure-Element-Schlüsselschutz und einen externen Nicht-Plattform-Authentikator bestätigen;
  Software- und Remote-Handle-Klassifizierung werden abgelehnt. Vor jeder
  Assertion werden die aktuelle Deployment-Allowlist und das MDS-Statement
  erneut geprüft. Leere Allowlist, fehlende oder kompromittierte Metadaten und
  MDS-/Netzfehler sperren Enrollment beziehungsweise Assertion fail-closed.
- **Attestationsgrenzen und Modellbindung:** Noch vor einem Netzzugriff gelten
  feste Grenzen für Registrierungsantwort, Attestation-Objekt und die ein bis
  fünf Zertifikate der `x5c`-Kette. Die gesamte Registration-Verifikation ist
  auf 30 Sekunden begrenzt. Das nichtkritische AAGUID-Attribut im
  Attestationszertifikat ist verpflichtend und muss exakt zur signierten
  Authenticator-AAGUID passen.
- **Signer- und Firmware-Bindung:** Der geschützte MDS-JWT-Header muss `RS256`
  und eine eng freigegebene Blatt-/Intermediate-Identität für
  `mds.fidoalliance.org` enthalten, bevor SimpleWebAuthn die Signatur prüft.
  Ketten und Sperrlisten prüft TaxTronik selbst (`@taxtronik/crypto/certificate-path`);
  SimpleWebAuthn erhält dafür keine Wurzelzertifikate und greift nicht aufs
  Netz zu. Eine Kette muss vor jedem CRL-Abruf exakt an einer
  freigegebenen Root enden; CA-BasicConstraints, KeyUsage, Pfadlänge und
  kritische Extensions werden fail-closed validiert. CRLs werden an den
  tatsächlichen Issuer, Signatur, AKI/SKI und Gültigkeitszeitraum gebunden;
  Redirects sind gesperrt und der Cache ist begrenzt. Nur ein einzelner
  unpartitionierter Voll-CRL-Distribution-Point ist zulässig; mehrere Namen,
  Reason-/Issuer-Scope, Zertifikat-seitige Freshest-CRL-Verweise,
  Delta-/IDP-/Freshest-CRLs und unbekannte kritische CRL-Extensions werden
  abgewiesen. Aus dem
  Attestationszertifikat wird die FIDO-Firmware-Extension als uint32 gelesen.
  Der Wert muss die Mindestversionen aus
  Metadata Statement und wirksamem Zertifizierungsreport erfüllen, wird
  unveränderlich gespeichert und bei jeder Assertion erneut verglichen.
  Fehlende Bestandswerte sperren das Credential bis zur Neuregistrierung.
- **Grenze des Nachweises:** Die verifizierte Attestation ordnet ein
  Credential einer freigegebenen Authentikator-Modellfamilie zu. Eine AAGUID
  ist keine Seriennummer oder eindeutige Gerätekennung; zwei registrierte
  Credentials beweisen daher nicht kryptografisch zwei verschiedene physische
  Geräte. `authenticatorAttachment` und `response.transports` bleiben
  clientseitige Zusatzsignale. Beim Aktivieren wird nur ein Schlüssel frisch
  per Assertion bestätigt; mindestens zwei aktive Credentials müssen jedoch
  die aktuelle Allowlist-/MDS-/Provenienzprüfung bestehen. Die getrennte
  Funktionsprüfung und Verwahrung beider Schlüssel bleibt organisatorisch.
- **MDS-Betrieb und Datenschutz:** Den signierten MDS-BLOB lädt und prüft
  ausschließlich der Worker-Job `fido-mds-refresh` (alle 20 Minuten, nur bei
  aktivem Hardware-Zugang). Der Worker-Container benötigt dafür DNS, korrekte
  Systemzeit, eine gültige TLS-Vertrauenskette, HTTPS-Egress zum FIDO-MDS und
  eng begrenzten HTTP(S)-Egress zu den CRL-Endpunkten der MDS-Kette; der
  App-Container benötigt nur noch den CRL-Egress der Attestationsketten beim
  Enrollment. Beim Produktionsstart wird nur die lokale Policy-Revision samt
  Hash gegen die Datenbank gebunden; dabei erfolgt kein MDS-/CRL-Netzzugriff.
  Hardware-Zeremonien lesen nur den gespeicherten, signaturgeprüften Stand
  (Snapshot-Spalten des owner-only Ankers `fido_mds_trust_state`) und
  sperren fail-closed ohne Snapshot,
  nach einer Stunde ohne erfolgreiche Prüfung oder zum `nextUpdate`. Die
  Auswertung gegen die Allowlist ist prozesslokal. Nach kryptografischer
  BLOB-Prüfung wird die signierte Seriennummer dagegen clusterweit monoton
  verankert, bevor die lokale Allowlist-/Modellfilterung erfolgt. Auch ein gültiger neuer BLOB ohne lokal
  nutzbares Modell verdrängt damit alte Serien und sperrt den aktuellen
  Hardware-Vorgang fail-closed. Eine DB-Tabelle ohne App-Tabellenrechte hält
  Seriennummer, Policy-Revision und kanonischen Policy-Hash. Ein enger
  SECURITY-DEFINER-Guard vergleicht und share-lockt dieses exakte Tripel bei
  jeder sicherheitsrelevanten WebAuthn-Mutation bis zum Commit. Höhere
  Revisionen verdrängen ältere Replicas; dieselbe Revision mit abweichendem
  Hash und niedrigere Revisionen werden abgewiesen. Der MDS-Lock wird stets vor
  den Staff-Locks genommen (`MDS -> Staff`). Ein Ausfall erzeugt keinen
  Software-Fallback. Gespeichert werden
  AAGUID, Attestationsformat, Prüfzeitpunkt und
  attestierte Authenticator-/Firmware-Version, nicht die rohe
  Zertifikatskette; der MDS-Abruf hinterlässt beim externen Dienst
  Server-Verbindungsdaten. Betrieb, Signerwechsel und Datenschutzgrenzen
  stehen im [FIDO-MDS-Runbook](../../operations/fido-mds.md).
- **Portal:** ausschließlich Magic-Link (32-Byte-Token, nur SHA-256-Hash in
  DB, 30 min TTL, atomarer One-Time-Consume in einer Tx mit Audit,
  POST-Consume gegen Mail-Scanner-Prefetch, Versand-Throttle).
  Anti-Enumeration: Das Portal legt für jede Adresse denselben Auftrag ab
  (`login_link_request`) und antwortet innerhalb desselben Zufallsfensters
  von 250 bis 500 ms; Kontensuche, Token und Versand gehören dem Worker-Job
  `login-link-deliver`. Einladungen aus der Kanzlei gehen denselben Weg und
  warten den Versand bis zu 20 Sekunden ab.
- **Lockout/Rate-Limits:** IP-Limits je Login-Schritt; Kontosperre erst bei
  Fehlversuchen von ≥5 **distinkten** Quell-IPs (kein Fremd-Lockout).
  IPv6-Adressen zählen für Buckets und distinkte Quellen je /64-Präfix;
  fail-closed bei Redis-Ausfall in Produktion; X-Forwarded-For wird ohne
  `TRUST_PROXY_REQUIRED` nicht vertraut, mit Zusage zählt der
  `TRUST_PROXY_HOPS`-te Eintrag von rechts. Ohne Client-IP greifen
  kontogebundene Limits (Passwort, zweiter Faktor), Magic-Link-Anforderungen
  pro E-Mail-HMAC und je Endpunkt nur eine großzügige Sturm-Obergrenze;
  Konten werden dann nicht hart gesperrt.
- **Sessions:** `__Host-`-Cookies, getrennte Auth.js-Instanzen je Surface,
  per-Request-Revalidierung (aktiv? GwG-Freigabe? anonymisiert?). Staff-Tokens
  sind zusätzlich an `authRevision` und den zum Kontomodus passenden
  Authentisierungstyp gebunden. Expliziter Logout, Deaktivierung und
  Rollenänderungen nutzen zusätzlich die Redis-Revocation. Der Logout
  widerruft nur, wenn das vorgelegte Token noch eine gültige Sitzung trägt;
  ein widerrufenes oder überholtes Token löscht nur die Cookies. Sind Redis
  oder Datenbank nicht erreichbar, antwortet der Logout mit 503. Eigene
  Passwortänderung, reguläre Passwort-/TOTP-Sicherheitsresets,
  Hardware-Modusänderung und Hardware-Recovery verwenden dagegen die in
  derselben Datenbanktransaktion atomar erhöhte `authRevision` als
  autoritativen Cutoff; dadurch entsteht vor Lock, Zustandsvergleich und Audit
  kein externer Widerrufs-Seiteneffekt. Alte JWTs scheitern beim nächsten
  frischen DB-Abgleich. Lesen eines Redis-Widerrufszeitpunkts und Aktionen, die
  ihn ausdrücklich schreiben müssen, sind fail-closed; ein Redis-Ausfall kann
  Sessions weiterhin vorübergehend ablehnen.
- **Kontowiederherstellung:** Jeder Mitarbeiter kann sein Passwort im eigenen
  Benutzerprofil nach Prüfung des bisherigen Passworts ändern (Rate-Limit,
  Bestätigung, anschließender Logout auf allen Geräten). Dabei werden auch
  eigene, noch aktive Hardware-Credentials widerrufen, die im Passwortmodus
  bereits registriert, aber noch nicht für Hardware-only aktiviert waren.
  ADMIN können fremde PARTNER-/EMPLOYEE-Passwörter und -TOTP-Zuordnungen
  zurücksetzen, PARTNER nur die von EMPLOYEE. Diese Sicherheitsresets prüfen
  Actor und dessen erwartete `authRevision` frisch unter Datenbanklocks und
  widerrufen sämtliche noch aktiven Hardware-Credentials des Zielkontos,
  einschließlich ruhender Vorabregistrierungen. Secret, offenes Setup und
  Backup-Codes werden gemeinsam entfernt. Bei Verlust aller physischen
  Schlüssel gibt es bewusst keinen
  Passwort-, TOTP- oder Backup-Code-Bypass: Der getrennte Hardware-Recovery-
  Pfad folgt derselben Hierarchie. Ein Akteur im Passwort-/TOTP-Modus muss sein
  aktuelles Passwort und einen durch den Replay-Schutz frisch konsumierten
  echten TOTP vorlegen; Backup-Codes werden als Step-up nicht akzeptiert. Ein
  Hardware-only-Akteur bestätigt mit seinem eigenen registrierten Schlüssel.
  Die kurzlebige Einmal-Challenge bindet dabei Purpose, Tenant, Actor,
  Zielkonto und aktuelle Actor-`authRevision`.

  Nach erfolgreichen Vorabprüfungen ist die SECURITY-DEFINER-Prozedur der
  erste Datenbank-Lock-/Mutationsschritt. Sie nimmt Actor- und Target-Locks in
  deterministischer Reihenfolge und prüft Active-Status, Rollen,
  Zielhierarchie und Hardwaremodus unter den gehaltenen Locks frisch. Danach
  werden der Actor-Zustand per Compare-and-swap abgesichert und
  Schlüsselwiderruf, Deaktivierung von Hardware-only, neues Passwort, offenes
  TOTP-Enrollment, `authRevision` und Audit in derselben Datenbanktransaktion
  abgeschlossen. `authRevision` und der neue Modus verwerfen vorherige
  Hardware-Sessions beim nächsten Request. Ein Parallelkonflikt rollt diese
  Datenbankänderungen gemeinsam zurück, ohne davor einen separaten Redis-
  Logout des Zielkontos zu hinterlassen. ADMIN-Konten sind von den Web-Resets ausgeschlossen;
  Passwort, TOTP und Hardware-Zugang werden ausschließlich über
  `reset-admin-password` per Owner-CLI wiederhergestellt. `ADMIN_EMAIL` und
  `TENANT_SLUG` sind dabei verpflichtend; die CLI mutiert nur bei genau einem
  Treffer, erhöht die Auth-Revision und bricht sonst fail-closed ab. Reset,
  Schlüsselwiderruf und das tenantgebundene `SYSTEM`-Ereignis
  `staff.hardware_access.reset` liegen in derselben Datenbanktransaktion. Die
  Credential-Datei wird mit `O_EXCL` und No-follow-Schutz vor dem Commit
  angelegt. Das Klartextpasswort erscheint ausschließlich in dieser Datei,
  niemals auf `stdout`, `stderr` oder in Logs. Auf POSIX werden `0600`, Datei-
  `fsync` und anschließend `fsync` des Elternverzeichnisses erzwungen.
  Existierendes Ziel oder Ausgabefehler rollen den Reset zurück; eine nur von
  diesem Versuch erzeugte Teildatei wird gezielt entfernt. Scheitert erst der
  Datenbank-Commit, kann die bereits sicher geschriebene, aber unwirksame Datei
  zurückbleiben und muss anhand des CLI-Fehlers verworfen werden.
  Bekannte Hardware-Credentials erzeugen auch bei abgewiesener Anmeldung ein
  generisches `auth.login.failure`; Credential-ID, AAGUID, E-Mail und internes
  Verifikationsdetail werden nicht protokolliert. Für unbekannte Credentials
  entsteht mangels sicher bestimmbaren Tenants bewusst kein Audit-Ereignis.

## Autorisierung

- Rollen: ADMIN/PARTNER (= allgemeine Admin-Funktionen) / EMPLOYEE; min. 1
  Rolle, Selbständerung gesperrt. Kontowiederherstellung und Verwaltung der
  Recovery-Rollen folgen zusätzlich einer server- und datenbankseitigen
  Hierarchie: Kein Staff-Akteur darf eine ADMIN-Rolle entziehen; eine
  PARTNER-Rolle darf nur ein aktiver ADMIN desselben Tenants entziehen.
  PARTNER können keine ADMIN-Konten deaktivieren oder ADMIN-Rollen vergeben.
- **Einzelrechte (iter87):** `staff_permission` je Mitarbeiter —
  `CLIENT_CREATE` (Mandantenanlage),
  `PAYROLL_MANAGE` (gesondert geschützte Personalvorgänge),
  `INBOUND_MAIL_MANAGE` (interner Posteingang),
  `PORTAL_INBOX_MANAGE` (sicheren Mandantenposteingang bearbeiten),
  `INVOICE_MANAGE` (Rechnungen anlegen/bearbeiten, Zahlung/Storno),
  `INVOICE_SEND` (versenden = Festschreibung, EXTERNAL-Upload),
  `ABSENCE_DECIDE` (Urlaub entscheiden, Abwesenheitsmeldungen erhalten),
  `FIBU_AUDITOR_MANAGE` (Prüferkonten anlegen, sperren, Zugang neu vergeben;
  E18, `FIBU-AKTEUR-001`, zusätzlich per Trigger
  `staff_user_auditor_account_guard` in der Datenbank). Die fibu-Rechte
  `FIBU_BOOK`, `FIBU_POST` und `FIBU_ADMIN` wirken über die
  Akteursbestätigung an fibu (`docs/development/fibu-anbindung.md`).
  ADMIN/PARTNER implizit alles (`hasStaffPermission`); Durchsetzung im
  zentralen Gate (`staffActionGuard({ requirePermission })`), UI-Ausblendung
  ist nur Komfort. Vergabe/Entzug Admin-only, Selbständerung gesperrt,
  Entzug beendet Sitzungen sofort (Revocation + per-Request-Frischladung
  der Rechte aus der DB). Update-Migration verteilt `INVOICE_*` an alle
  Bestandsmitarbeiter (auch deaktivierte — sie behalten die Rechte bei
  späterer Reaktivierung; kein Verhaltensbruch), `ABSENCE_DECIDE` bleibt
  bei Admin/Partner bis zur expliziten Delegation.
- **Datenbank:** Rollen, Einzelrechte, Konten und Einstellungen schützen Policies
  und der Trigger `staff_user_column_guard` nach denselben Regeln
  (`ACCESS-STAFF-PERMISSION-001`). Eine neue Spalte in `staff_user` ist am eigenen
  Konto gesperrt, bis `app.staff_guard_account_columns` sie nennt. Eine neue
  Einstellung schreibt nur die Leitung oder der Systemprozess. Abweisungen tragen
  SQLSTATE 42501.

Der Mandantenposteingang kombiniert `PORTAL_INBOX_MANAGE` stets mit dem
aktuellen Mandantenzugriff. Das Einzelrecht allein erlaubt weder Liste, Suche,
Detail, Antwort, Anlage noch Notification. Ein Rechteentzug wirkt über RLS auch
auf bereits vorhandene Inbox-Notifications. Bestandsmitarbeiter erhalten das
neue Recht nicht automatisch; ADMIN/PARTNER erfüllen es im bestehenden
Rollenmodell implizit.

Interne Hinweise sind nur für die adressierte Person lesbar, kanzleiweite für alle
mit aktuellem Mandantenzugriff. Hinweise an andere Personen legt eine Staff-Action
deshalb nicht direkt an, sondern über `notify`/`notifyMany` und die write-only
Funktion `app.upsert_staff_notification`; `resolveNotificationsTx` schließt über
`app.resolve_staff_notifications` auch fremde offene Hinweise. Ein eigenes
`tx.notification.create` für eine andere Person weist die Datenbank ab
(`ACCESS-NOTIFICATION-RECIPIENT-001`).
Listen und Zähler lesen über `readLatestNotificationsTx` und
`readUnreadNotificationSummaryTx`: Eine Abfrage über eigene und kanzleiweite Hinweise
zugleich (`OR`) prüft je nach Verteilung den ganzen Bestand.
Einen kanzleiweiten Hinweis liest jede Person für sich (`notification_read`,
`markSharedReadTx`); `read_at` am Hinweis setzt dort nur der erledigte Vorgang.

- Mandantenzugriff: Policy OPEN (alle aktiven Staff außer vertrauliche
  Mandanten) oder RESTRICTED (nur Zuständige laut `ClientResponsibility`);
  zentral `canAccessClient(Tx)`, für Mengen `accessibleClientsWhereFor` samt
  `client-access-filter.ts`: eine kurze Liste der eigenen (RESTRICTED) oder der gesperrten
  vertraulichen Mandanten (OPEN), ab 1.000 Einträgen als Relationsfilter. Listen hängen sie
  mit `withClientAccess(where, …)` an; das prüft `client_id` direkt, statt zu jeder Zeile
  `client` samt dessen Policy erneut zu lesen.
- **RLS-Backstop:** App-Rolle `taxtronik_app` ohne BYPASSRLS; jede Query
  via `withTenantContext` (`set_config('app.current_tenant_id', …)`) gegen
  FORCE-RLS-Policies; Owner-Verbindung (`prismaOwner`) nur für die Token-Flows
  von GwG-Selbstauskunft und Vollmacht vor dem Tenant-Kontext, CLI und Wartungspfade (vollständige Liste im
  [Threat Model](../../assurance/threat-model.md), Abschnitt
  Datenbankrollen); mandantenbezogene Worker-Jobs und n8n-Callbacks
  laufen über die App-Rolle im SYSTEM-Kontext (`withSystemContext`, S-01), der
  iCal-Feed im Kontext des Kontakts; App-Client fail-closed ohne Owner-Fallback.
- **Vor der Kanzlei:** Personal- und Portalanmeldung, Kalenderabo, Anmeldeseite und Rückrufe fragen über
  `withEmptyContext` einzelne Funktionen, die mit gesetzter Kanzlei oder Person
  abweisen. Danach ist das Konto Akteur seiner eigenen Zeile
  (`withStaffAccount`), auch bei jeder Sitzungsprüfung.
- **Policies einmal je Anweisung:** Zugriffsfunktionen stehen in Policies als
  `(SELECT app.f())` ohne Spalten der Zeile, sonst laufen sie je gelesener Zeile.
  Den Mandanten der Zeile vergleicht `CASE (SELECT app.client_scope())` mit
  `app.client_scope_list()`; Vorlage ist `portal_inbox_thread_staff_update`. Bei
  `client_id` mit NULL gehört die Frage nach NULL davor: `NULL <> ALL ('{}')` ist
  wahr. `WITH CHECK` verlangt zusätzlich den Mandanten in `public.client`, weil die
  Liste einen in derselben Anweisung angelegten nicht kennt. Kontakte:
  `app.contact_client_id()` (aktiver Zugang), `app.contact_open_client_id()`
  (laufendes Mandat), `app.contact_inbox_client_id()` (Mandantenpost an).
  `policy-zugriffsfunktionen.test.ts` führt die Ausnahmen je Zeile mit Grund.
- **Mandantengrenze je Tabelle:** Jede Tabelle mit Mandantendaten hat eine Policy
  `<tabelle>_staff_system` und, wo das Portal sie braucht, `<tabelle>_contact_select`,
  `_insert`, `_update`, `_delete`. Permissive Policies ergänzen sich: Eine weitere breite
  hebt die engen auf. Kindtabellen fragen ihre Elternzeile mit `EXISTS`; fragt die
  Elterntabelle zurück, bricht PostgreSQL mit „infinite recursion“ ab. Eine neue Tabelle
  braucht eine Klasse in `packages/db/src/testing/schutzklassen.ts`, Portalrechte oder einen
  Platz in `PORTAL_ZU` (`packages/db/src/testing/portalrechte.ts`), mit `client_id` einen Eintrag
  in `rls-cross-tenant.test.ts` und eine Entscheidung zur Anonymisierung in
  `apps/web/src/server/dsgvo/client-data-register.ts`.
  Eine gesperrte Zeile fehlt ohne Fehler, auch bei `FOR UPDATE` und in Zählungen. Braucht
  ein Ablauf sie trotzdem, bekommt er eine enge Funktion oder einen begründeten
  `withSystemContext` nach der Zugriffsprüfung, keine weitere Policy. Zurück geht es mit
  `packages/db/prisma/rollback/`
  ([Disaster Recovery](../../operations/disaster-recovery.md), Abschnitt 9.3).
- **Owner ohne Superuser (S-01):** app und worker verbinden für den
  Owner-Client als `taxtronik_owner` (BYPASSRLS, nur DML, Audit-Tabellen
  append-only); der Superuser `taxtronik` bleibt Migrationen und der
  Operator-CLI vorbehalten, der Restore-Drill nutzt `taxtronik_drill`
  ([ADR 0002](../../adr/0002-rls-und-app-level-tenancy.md)).
- Maschinelle Guards: alle Server-Actions müssen ein Auth-Primitiv
  referenzieren (AST-Test), jede `new PrismaClient`-Stelle steht auf einer
  begründeten Allowlist.

## Protokollierung

`auth.login`(+Methode)/`auth.login.failure`/`auth.login.lockout`,
`auth.totp.enroll`, `auth.backup_code.consume`, `auth.magic_link.consume`,
`staff.create/.roles.update/.permissions.update/.activate/.deactivate/.skills.update`,
`staff.password.change/.password.reset/.totp.reset`,
`staff.security_key.register/.remove`, `staff.hardware_only.enable/.disable`,
`staff.hardware_access.reset`,
`client_contact.create/.update/.deactivate` — alle in der Hash-Chain.

## Traceability

| Anforderung                                       | Implementierung                            | Test                                                                                                              |
| ------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Cross-Tenant unmöglich (DB-Ebene)                 | RLS-Policies                               | `rls-cross-tenant.test.ts` (CI-Pflicht)                                                                           |
| Kein Owner-Fallback                               | db/client fail-closed                      | `client-fail-closed.test.ts`                                                                                      |
| Owner-Verbindung ohne Superuser (S-01)            | Rolle `taxtronik_owner` + Migration        | `owner-role-privileges.test.ts` + ops-Tests (`./taxtronik doctor`)                                                |
| Magic-Link-Lebenszyklus                           | auth/magic-link + Worker login-link        | `portal-anmeldung-db.test.ts` (Portalrolle) + `login-link-db.test.ts` + `magic-link.test.ts`                      |
| Lockout ohne Fremd-Aussperrung                    | auth/lockout                               | `lockout.test.ts`                                                                                                 |
| TOTP-Helfer                                       | auth/totp                                  | `totp.test.ts`                                                                                                    |
| TOTP-Setup und Reset-Rennen                       | login/actions.ts                           | `totp-setup-race.test.ts` + `totp-enrollment.test.ts`                                                             |
| Passwort-/2FA-Kontowiederherstellung              | profile + admin/users actions              | `profile/__tests__/actions.test.ts` + `admin/users/__tests__/account-actions.test.ts`                             |
| Physische WebAuthn-/MDS-Policy                    | auth/webauthn + DB-Policyanker + crypto    | `webauthn*.test.ts` + `simplewebauthn-crl-hardening.test.ts` + Config-/DB-/Supply-Chain-Tests                     |
| MDS-Abruf und gespeicherter Stand (P-23)          | Worker-Job fido-mds-refresh + DB-Snapshot  | `fido-mds-verify.test.ts` + `fido-mds-refresh.test.ts` + `fido-mds-snapshot.test.ts`                              |
| Hardware-Modus, Fallback und Recovery             | staff auth + profile/admin/Owner-CLI       | `staff-auth-state.test.ts` + `totp-enrollment.test.ts` + Profil-/Admin-Action-Tests + `admin-break-glass.test.ts` |
| Credential-Tenantgrenze (`ACCESS-TENANT-RLS-001`) | WebAuthn-Migration + FORCE RLS             | `staff-webauthn-migration.test.ts` + `staff-webauthn-rls.test.ts`                                                 |
| Audit-Kopplung (`AUDIT-HASH-CHAIN-001`)           | WebAuthn-/Modus-/Recovery-Actions          | `profile/__tests__/actions.test.ts` + `admin/users/__tests__/account-actions.test.ts`                             |
| Zugriffspolicy-Wahrheitstabelle                   | settings/access-policy                     | `access-policy.test.ts`                                                                                           |
| Einzelrechte (implizit/Grant/fail-closed)         | rbac.hasStaffPermission + decideStaffGuard | `rbac.test.ts` + `staff-action.test.ts` (Wahrheitstabellen)                                                       |
| Fehler ohne Internals                             | rbac.toActionError                         | `rbac.test.ts`                                                                                                    |
| Rücksprungziel nach der Anmeldung, beide Seiten   | lib/return-to + auth/login-path            | `return-to.test.ts` + `login-return-to.test.ts` + `staff-page.test.ts` + `anmeldeziel-guard.test.ts`              |
| GwG-Sperre Portal-Zugang                          | DB-Trigger + Session-Check                 | `gwg-allow-active.test.ts` + portal.ts-Revalidierung                                                              |
| Alle Actions geguarded                            | AST-Scan                                   | `server-action-authz.test.ts`                                                                                     |
| Mandantenzugriff in Actions und Routen            | Bestand der Prüfungen aus dem Syntaxbaum   | `mandantenzugriff-authz.test.ts`                                                                                  |
| Inbox-RLS und Rechteentzug                        | Inbox-Policies + Safe-Projection           | `portal-inbox-rls.test.ts`                                                                                        |

## Autorisierungsidentische Suche

Suchtreffer, Trefferzähler und Filter dürfen nur Objekte berücksichtigen, die
der Akteur im selben aktuellen Kontext öffnen darf. Für die Inbox bedeutet das:

- Portal: nur abgesendete Threads des eigenen Mandanten; offene Batches nur
  für ihren Ersteller.
- Staff: `PORTAL_INBOX_MANAGE`, Featurestatus und Mandantenzugriff gelten
  gemeinsam.
- Betreff und zugelassene Mandantenmetadaten sind suchbar; Nachrichtentext,
  Anlagenbytes, OCR- und Scannerinhalte sind es in Version 0.3 nicht.
- Der Deep-Link prüft den Zugriff erneut; ein alter Treffer ist keine
  Capability.
- Suchbegriffe werden nicht in Audit, Notification oder gewöhnliche Logs
  kopiert.

Der Trigramindex des Inbox-Moduls liegt ausschließlich auf dem Thread-Betreff.
Eine zukünftige Inhalts- oder Nachrichtenvolltextsuche erfordert eine neue
Datenklassen-, Scope-, Retention- und Missbrauchsprüfung nach
`ACCESS-SEARCH-SCOPE-001`.

Teilstringsuchen unter RLS laufen zweistufig (Review-Finding P-10): Prisma
übersetzt `contains` mit `insensitive` in `ILIKE`; der Operator ist nicht
LEAKPROOF, PostgreSQL wertet ihn erst nach den Policies aus und nutzt keinen
Trigramindex. Eine SECURITY-DEFINER-Funktion wählt deshalb Kandidaten-IDs über
den Index vor; Tenant und Akteur kommen nur aus dem Transaktionskontext, die
Funktion wendet die Teilbedingungen der Policies selbst an und liefert höchstens
eine feste Zahl IDs. Danach lädt die Anwendung nur diese IDs unter RLS mit dem
unveränderten Filter. So arbeiten die globale Suche
(`app.staff_search_candidates`), die Staff-Suche im Posteingang
(`app.portal_inbox_staff_search_candidates_v2`, die 500 jüngsten Treffer mit
Hinweis bei mehr), die Portalsuche im Posteingang
(`app.portal_inbox_contact_search_candidates`, Mandant nur aus dem Kontakt des
Kontexts) und die Titelsuche der Dokumentenseite
(`app.document_title_search_candidates`, eine Ebene: Mandant oder
Kanzlei-intern, ein Ordner, aktiv oder gelöscht).

Dokumente ohne Mandant lesen alle Mitarbeitenden. `document.vertraulich` begrenzt sie
auf Admin und Partner (ACCESS-INTERNAL-DOCUMENT-001, RESTRICTIVE-Policy
`document_internal_confidential_scope`). Wer Dokumente ohne RLS liest und Titel oder ID
an Personen weitergibt, muss `app.confidential_document_access` selbst prüfen, wie die
Titelsuche und `app.document_payroll_scope_allowed` (Hinweise).

Prisma maskiert `%`, `_` und den umgekehrten Schrägstrich in `contains` nicht.
Textfilter deshalb nur mit `containsIgnoringCase` oder `equalsIgnoringCase` aus
`@taxtronik/db/like-pattern` bauen; `suchbegriffe-guard.test.ts` meldet andere.

## Listen: Zähler, Filterformulare, Kennungen

- **Zähler je Zeile** mit `countsBy` aus `server/db/counts-by.ts`: ein `groupBy`,
  begrenzt auf die IDs der geladenen Seite. `_count` in `findMany` gruppiert bei
  jedem Aufruf die ganze Kindtabelle und ist per Guard gesperrt.
- **Filterformulare** mit `FilterForm`. Felder mit `defaultValue` behalten sonst
  nach „Zurücksetzen“ und nach „Zurück“ im Browser den alten Wert, während die
  Liste schon anders gefiltert ist.
- **Seiten mit Kennung in der Adresse** rufen zuerst `notFoundUnlessUuid` aus
  `lib/page-uuid.ts` auf; PostgreSQL weist eine ungültige UUID mit einem Fehler ab.
  `seiten-kennungen.test.ts` ruft jede dieser Seiten mit einer ungültigen Kennung
  auf. Ungültige Filter in der Adresse gelten als nicht gesetzt.
- **Audit-Ereignisse außerhalb der Leitung** nur mit dem Filter aus
  `server/audit/client-scope.ts` anzeigen (`ACCESS-CLIENT-MODE-001`).

## Bekannte Grenzen

Es gibt bewusst keinen automatischen Passwort-Ablauf und keine Passwort-
Historie. Ein Benutzer kann seine bestehende TOTP-Zuordnung nicht selbst
entfernen. Bei Verlust von Authenticator und Backup-Codes erfolgt der
auditierte Web-Reset durch eine übergeordnete Rolle; für ADMIN-Konten ist
bewusst ausschließlich die Operator-CLI vorgesehen.

Der Hardware-only-Modus ist phishing-resistenter als ein Passwort-/TOTP-Login.
Die vollständige `packed`-Attestation, die Deployment-Allowlist und FIDO MDS
`strict` grenzen die zulässigen Credentials auf geprüfte Modellfamilien ein.
Sie beweisen weder eine bestimmte Seriennummer noch, dass zwei Credentials von
zwei unterschiedlichen physischen Geräten stammen. Attachment und Transporte
bleiben nicht attestierte Clientangaben. Die Kanzlei muss beide Schlüssel daher
getrennt beschaffen, testen, kennzeichnen und verwahren.

MDS-, DNS-, TLS- oder Egress-Ausfall sowie eine leere Allowlist sperren jede
neue Hardware-Assertion fail-closed. Es gibt keinen automatischen Passwort-
oder TOTP-Fallback. Verlust aller registrierten Schlüssel oder ein anhaltender
MDS-Ausfall erfordert den hier dokumentierten hierarchischen Break-glass-
Prozess. Ein Wechsel von Hostname oder Origin ändert RP-Bindung beziehungsweise
Origin-Prüfung und muss deshalb vor einem produktiven Domainwechsel mit den
registrierten Schlüsseln getestet und in die Recovery-Planung aufgenommen
werden.

Schlüsselmodelle mit mehreren, partitionierten, indirekten oder Delta-CRLs
sind derzeit bewusst nicht kompatibel und werden statt einer unvollständigen
Sperrauskunft fail-closed abgewiesen. Die konkrete Herstellerkette ist deshalb
vor Aufnahme ihrer AAGUID in die Allowlist zu testen.

Der bei Registrierung attestierte Firmware-Wert ist kein Live-Telemetriekanal:
Eine spätere Firmware-Aktualisierung oder ein Downgrade wird durch eine normale
Assertion nicht neu attestiert. Hebt FIDO die MDS-Mindestversion an, bleibt ein
Credential mit älterem gespeicherten Wert deshalb gesperrt, bis der Schlüssel
mit einer aktuell passenden Attestation neu registriert wurde. Auch ein
MDS-Signer-/Intermediate-Wechsel kann wegen der engen Identitätsbindung einen
koordinierten Release vor dem externen Wechsel erforderlich machen.

## Sitzungswiderruf bei Cookie-Erneuerung

S-05: Je Oberfläche gibt es genau eine Session-Fabrik
(`server/auth/session-factory.ts` mit `staffSessionFactory` und
`portalSessionFactory`). Auth.js, die Server-Auth, die direkten Ausstellungen,
Logout und Layout lesen, schreiben und löschen Session-Cookies nur darüber; in
Production gilt ausschließlich der konfigurierte `__Host-`/`__Secure-`-Name.
Das Portal besitzt keinen Auth.js-Provider. Sessions enden absolut
24 h nach der ursprünglichen Anmeldung; ein Portal-Profilwechsel verlängert sie
nicht.

Auth.js hat keine Route: Anmeldung und Abmeldung rufen es auf dem Server auf
(Login-Actions, Logout-Routen), unter `/api/auth/` antwortet jeder Prozess mit 404. Fehler leiten auf die Anmeldeseite der Oberfläche.

ACCESS-TENANT-RLS-001: JWT-Erneuerung, Session-Callback und direkte Server-Auth
verwenden dieselbe laufende Konto-/Mandatsprüfung. Ein widerrufenes Token wird
vor dem Ausstellen eines Ersatzcookies verworfen. `sessionIssuedAt` bleibt als
signierter ursprünglicher Anmeldezeitpunkt über Erneuerungen erhalten. Ältere
Tokens ohne diesen Wert werden verworfen: Ihr `iat` kann durch die bisherige
Erneuerung bereits verschoben sein. Nach dem Deployment ist deshalb für
bestehende Staff- und Portal-Sitzungen einmalig eine neue Anmeldung nötig.
Auch ein parallel gesetzter Widerruf wird nicht durch ein frisches `iat` überholt.

Für neue Staff- und Portal-Sitzungen hält `sessionIssuedAtMs` den Abschluss der
Anmeldung millisekundengenau fest. Eine erneute Anmeldung eine Millisekunde
nach einem Widerruf ist gültig. Ein zeitgleicher oder späterer Widerruf sperrt
die Sitzung. Für Bestands-Cookies, die nur `sessionIssuedAt` in Sekunden
enthalten, gilt die gesamte Widerrufssekunde als gesperrt. Das Ausstellen
eines Ersatzcookies und der Profilwechsel übernehmen den ursprünglichen
Anmeldezeitpunkt einschließlich der vorhandenen Genauigkeit.
Web und Worker verwenden die Zeit der gemeinsamen Redis-Instanz. Beim
Widerruf liest das atomare Schreibskript `TIME` auf dem Redis-Server. Eine
einzelne Abfrage liefert der Sitzungsprüfung Vergleichszeit und Cutoff. Eine
auseinanderlaufende Uhr der Anwendungsprozesse kann dadurch keine bereits
widerrufene Sitzung wieder gültig machen. Ein vorgehender Redis-Server
führt bei einer gültigen Neuanmeldung nicht zu einem scheinbar zukünftigen
Anmeldezeitpunkt.

Die Portal-Sitzung gilt für alle Tabs. Portalaktionen, die etwas ohne Bezug auf
einen vorhandenen Datensatz anlegen oder umstellen, übergeben dem Gate deshalb den
angezeigten Mandanten (`shownClientId`, Feld `ShownClientField`). Nach einem
Profilwechsel in einem anderen Tab lehnt `portalAction` ab (ACCESS-TENANT-RLS-001).
Gehören die Angaben zur Person, kommt der Kontakt dazu (`shownContactId`, Feld
`SHOWN_CONTACT_FIELD`).

Jede Seite unter `portal/(protected)` endet mit `export default portalPage(Seite);`
(`components/portal-page.tsx`). Die Hülle nennt Mandant und Kontakt der Seite. Next
behält bei einem Klick das Layout; gilt es noch für ein anderes Profil, zeigt
`ShownClientPage` statt der Seite einen Hinweis zum Neuladen. Das gilt auch für
`notFound()` in der Seite. Render-Tests setzen die Seite mit `underPortalLayout` unter
das Layout. `shown-client-page.test.tsx` meldet eine Seite ohne die Hülle; ausgenommen
sind die Seiten von taxone (Modul fibu).

Der Portalprozess meldet sich als `taxtronik_portal` an (ACCESS-TENANT-RLS-001). Die Rolle
kann nie Personal oder System sein und hat nur die Rechte aus
`packages/db/src/testing/portalrechte.ts`. Portalcode fragt Personen der Kanzlei, Rollen, Rechte, Zuständigkeiten, Einstellungen,
Formularvorlagen und Kontakte anderer Mandanten nicht aus den Tabellen ab
(ACCESS-TENANT-RLS-001). Namen und Auswahl liefert `server/portal/staff.ts`, Empfänger
`server/notifications/client-recipients.ts`, Einstellungen `readTenantSettingValue`.
Gemeinsamer Code erkennt die Transaktion eines Kontakts mit `isContactTransaction`
(`@taxtronik/db/transaction-actor`). Eine Zeile, die der Kontakt nicht ändern darf, sperrt
nur eine Funktion wie `app.portal_lock_document`; `FOR UPDATE` und `FOR SHARE` fänden sie
ohne Fehler nicht.

Lesen läuft im Portal über gleichnamige Sichten im Schema `portal` (Suchpfad der Rolle). Sie zeigen
nur eigene Zeilen und geben Inhalte über `app.portal_value` heraus, damit `EXPLAIN ANALYZE` keine
verborgenen Werte verrät. Schreiben und Sperren läuft an den Tabellen. `WHERE` und `RETURNING` eines
`update` oder `create` nennen deshalb nur Spalten, die in `portalrechte.ts` für die Tabelle freigegeben
sind (Feld `t`); alles andere endet mit `permission denied`. Dasselbe gilt für Policies, sie laufen mit
den Rechten des Aufrufers. Eine neue Spalte, die das Portal lesen soll, kommt mit
`app.portal_view(…)` in die Sicht; ändert eine Migration den Typ einer Spalte, legt sie die Sicht neu an.

Braucht ein neuer Portalweg ein weiteres Recht, kommt es mit einer Migration und einem Eintrag
in `portalrechte.ts`. Bei einer Tabelle mit Spaltenliste braucht jeder Aufruf ein `select`,
auch `create`, `update` und `delete`: Prisma liest sonst alle Spalten zurück. Vorgabewerte des
Schemas (`@default`) schreibt Prisma mit und braucht dafür das Recht zum Anlegen. Eine neue
Funktion bekommt `REVOKE ALL … FROM PUBLIC` und nur die Rollen, die sie aufrufen.

Wer nur einen Link hat, ist Gast ohne Kanzlei und ohne Tabellenrechte. Für die
GwG-Selbstauskunft setzt `withGwgInviteContext` den Tokenhash, und jede Funktion
`app.gwg_guest_*` bestimmt daraus Einladung, Kanzlei und Mandant (GWG-SELF-ONBOARDING-001).
Dabei gilt:

- Kennungen aus dem Browser sind nur Parameter. Die Funktion prüft, ob sie zur Einladung
  gehören, und antwortet sonst wie bei einer unbekannten.
- Kanzlei und Akteurart stehen in der Definition der Funktion leer beziehungsweise auf
  `PORTAL_GAST`. So beginnt sie unabhängig vom Aufrufer, und was sie selbst setzt, endet mit ihr.
- Innere Hilfen bekommen kein `EXECUTE`, auch nicht für `taxtronik_app`.
- Eine zurückgestellte Prüfung (`DEFERRABLE`) liefe erst beim Commit und damit ohne Kanzlei.
  Die Funktion zieht sie mit `SET CONSTRAINTS … IMMEDIATE` vor.
- Was trotz einer Ablehnung gespeichert bleiben soll, etwa die Entwertung eines Links, meldet
  die Funktion als Ergebnis. Eine Ausnahme nähme es zurück.

Eine DB-Suite für das Portal importiert als Erstes `@taxtronik/db/testing/portalprozess`: Danach
meldet sich der App-Client als `taxtronik_portal` an, und `withTenantContext` lehnt `STAFF` und
`SYSTEM` ab. Schritte der Kanzlei im selben Test laufen in `imKanzleiprozess`. Handelt
überwiegend die Kanzlei, importiert die Suite `testing/zwei-prozesse` und stellt die
Portalschritte in `imPortalprozess`. `permission denied for table …` heißt: Das Recht fehlt in der
Liste, oder ein `select` fehlt.

Angaben im Browser: `LogoutForm` räumt vor dem Abmelden und beim Verlassen der Seite
`localStorage` und `sessionStorage` (`lib/browser-data.ts`). Was bleiben soll, steht
dort in `KEPT`; ein neuer Schlüssel fällt ohne Eintrag beim Abmelden weg.
`BrowserDataOwner` im Portal-Layout räumt außerdem, wenn ein anderer Kontakt oder ein
anderes Profil den Browser übernimmt, und hält offene Beleg-Editoren in anderen Tabs
an.

Redis- und DB-Ausfälle erlauben keine Erneuerung. Der reale Auth.js-HTTP-Pfad
wird in `session-renewal.test.ts` mit simulierten Persistenzgrenzen geprüft.

Auch der direkte Staff-Passwort-Formularpfad für den lokalen TOTP-Testmodus
und neue Portal-Magic-Link-Anmeldungen setzen `sessionIssuedAt` beim Ausstellen.
Andernfalls folgt auf einen erfolgreichen
Login sofort die Abweisung durch die Server-Auth. Die Regression prüft diese
echten Ausgabepfade einschließlich Cookie-Erneuerung und anschließendem
Widerruf; die Ablehnung alter Cookies ohne Claim bleibt unverändert.

CLIENT-MANDATE-LIFECYCLE-001: Auch unabhängige Kalenderabonnements prüfen das
aktuelle Mandatsende vor dem Laden von Terminen und Fristen.

ACCESS-TENANT-RLS-001: Portalsitzungen führt die Datenbank (`portal_session`, Migration
`20261231100050_portalsitzung`). `app.portal_login_link_redeem` stellt beim Anmelden ein
Geheimnis aus; das Cookie trägt es verschlüsselt. `withTenantContext` nennt es im
Portalprozess zu Beginn jeder Transaktion, die Quelle setzt `portal-session.ts`
(`setPortalSessionSource`). Ein Profilwechsel (`app.portal_profile_switch`) ändert die Zeile,
nicht das Cookie. Abmelden, Sperre, neue Adresse und Mandatsende löschen sie. Beim Update ist
einmalig eine neue Anmeldung nötig.

Die Redis-Cutoffs werden atomar monoton erhöht. Ein später eintreffender
älterer Widerruf setzt keinen neueren Cutoff zurück; beschädigte Werte bleiben
fail-closed. Kalender-Abos sind davon unabhängige Capabilities: Kontakt-E-Mail-
Wechsel, Deaktivierung und Wiederaktivierung erhöhen deshalb atomar deren
Tokenversion, einschließlich Einladung und Onboarding. Alte Kalender-URLs
werden bei erneuter Aktivierung nicht wieder gültig.
