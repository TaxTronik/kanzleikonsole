# Benutzerhandbuch: Administration (Benutzer, Audit, Backup)

Dieses Kapitel richtet sich an Administratoren/Partner. Alle hier
beschriebenen Bereiche erfordern die Rolle ADMIN oder PARTNER.

## 1. Benutzerverwaltung (Kanzlei-Mitarbeiter)

**Administration → Benutzer:** Tabelle aller Mitarbeiter-Konten mit Rollen,
Tätigkeitsbereichen, Anmeldemodus/2FA-Status, letztem Login und Aktiv-Status.

- **Anlegen:** Name, E-Mail, Startpasswort (mindestens 12 Zeichen). Rollen:
  _Mitarbeiter_ (immer), optional _Partner_ und/oder _Admin_ (beide erreichen
  den Administrationsbereich). Nur ein bestehender ADMIN kann die ADMIN-Rolle
  vergeben; kein angemeldeter Staff-Akteur kann eine bestehende ADMIN-Rolle
  entziehen. Eine PARTNER-Rolle kann nur ein aktiver ADMIN derselben Kanzlei
  entziehen. PARTNER können ADMIN-Konten auch nicht deaktivieren. Mindestens
  eine Rolle ist Pflicht; die eigenen Rollen und der eigene Aktiv-Status sind
  nicht änderbar (Selbstschutz).
- **Berechtigungen (Einzelrechte):** Für Mitarbeiter ohne Admin-/Partner-
  Rolle steuern drei Schalter, was sie zusätzlich dürfen: _Rechnungen
  anlegen/bearbeiten_, _Rechnungen versenden_ (löst die unveränderliche
  Festschreibung aus; umfasst auch den PDF-Upload im Extern-Modus) und
  _Urlaub entscheiden_ (entscheidet Urlaubsanträge und erhält Urlaubs-/
  Abwesenheitsmeldungen). Admin/Partner haben immer alle Rechte. **Neu
  angelegte Mitarbeiter starten ohne Rechnungs-Rechte**; bestehende
  Mitarbeiter behalten beim Update ihre bisherigen Möglichkeiten und
  können danach gezielt eingeschränkt werden. Jede Änderung steht im
  Prüfprotokoll; ein Rechteentzug beendet die Sitzungen der betroffenen
  Person sofort. Ist der dafür erforderliche Redis-Widerruf nicht verfügbar,
  wird die Änderung nicht als erfolgreich gemeldet. Auch die Sessionprüfung
  lehnt bei einem Redis-Lesefehler fail-closed ab. Erweiterungen werden bei der
  nächsten Sessionprüfung aus der Datenbank wirksam, ohne zwingend auszuloggen.
- **Prüferkonten:** Anmeldekonten externer Prüferinnen und Prüfer für den
  Lesezugang zur Finanzbuchführung legt nur an, wer das Recht _Prüferkonten_
  hat. Admin/Partner haben es immer; anderen Mitarbeitern weist die Leitung
  es hier zu. Das Recht _FiBu verwalten_ allein genügt nur noch, um einem
  vorhandenen Prüferkonto einen weiteren Prüferzugang zu erteilen. Sperren,
  Entsperren und _Zugang neu vergeben_ (neues erstes Passwort, Einmalcode wird
  neu eingerichtet) stehen unter _Prüferkonten_ im Menü; in dieser Liste
  erscheinen Prüferkonten nur gekennzeichnet mit einem Verweis dorthin. Nach
  dem Update hat zunächst nur die Leitung das Recht.
- **Standardanmeldung mit Passwort + TOTP:** Beim ersten Login richtet jede
  Person ihre Authenticator-App selbst ein (QR-Code wird lokal erzeugt, kein
  externer Dienst) und erhält **einmalig acht Backup-Codes** — sicher
  verwahren! Das Einrichtungsfenster beträgt 60 Minuten.
- **Optional nur physische Sicherheitsschlüssel:** Im eigenen Profil kann eine
  Person bis zu zehn geeignete FIDO2-Schlüssel registrieren. Erst mit zwei
  aktiven und aktuell MDS-vertrauenswürdigen Schlüsseln lässt sich „Nur
  Sicherheitsschlüssel“ einschalten; die
  Aktivierung muss mit einem registrierten Schlüssel bestätigt werden. Danach
  funktionieren Passwort, Authenticator-App und Backup-Codes ausdrücklich
  **nicht** als Login-Fallback. Schlüssel können im aktiven Modus weder
  hinzugefügt noch entfernt werden; auch die Rückkehr zu Passwort + TOTP muss
  mit einem registrierten Schlüssel bestätigt werden. Den zweiten Schlüssel
  getrennt und sicher verwahren.
- **Geeignete Schlüssel:** TaxTronik verlangt WebAuthn-Benutzerverifikation,
  einen `cross-platform`-Authenticator, ein gerätegebundenes `singleDevice`-
  Credential ohne Backup-Eignung oder -Status und einen gemeldeten
  Hardware-Transport über USB, NFC, BLE oder Smartcard. Integrierte
  Plattform-Authentikatoren sowie `hybrid`/`cable` werden abgewiesen.
- **Attestierte Modellfreigabe:** Vor der Nutzung muss der Betreiber
  `WEBAUTHN_HARDWARE_AAGUID_ALLOWLIST` mit mindestens einer geprüften
  Modell-AAGUID sowie die dazugehörige
  `WEBAUTHN_HARDWARE_POLICY_REVISION` konfigurieren. Bei jeder Änderung der
  Allowlist oder Vertrauenspolicy muss die Revision erhöht werden; eine leere
  Allowlist mit höherer Revision deaktiviert den Zugang clusterweit. Enrollment
  fordert eine direkte, vollständige `packed`-Attestation und prüft sie mit
  FIDO MDS im Modus `strict`. Login und Moduswechsel prüfen die aktuelle
  Allowlist, den signierten MDS-Eintrag und dessen positiven
  `FIDO_CERTIFIED*`-Status erneut. Widerrufene,
  nichtzertifizierte, selbstdeklarierte, unbekannte oder kompromittierte
  Statusdaten, eine leere Liste oder ein MDS-/Netzausfall blockieren die
  Hardware-Assertion; es gibt keinen Passwort-/TOTP-Fallback.
- **Keine Aussage über zwei Geräte:** Die AAGUID bezeichnet eine Modellfamilie,
  nicht die Seriennummer oder eine individuelle Schlüsselinstanz. Auch zwei
  registrierte Credentials beweisen deshalb nicht kryptografisch, dass zwei
  verschiedene physische Geräte vorliegen. Bei der Aktivierung wird ein
  Schlüssel frisch bestätigt; der zweite muss aktiv sein und die aktuelle
  Allowlist-/MDS-Prüfung ebenfalls bestehen, wird in diesem Schritt aber nicht
  erneut kryptografisch präsentiert. Beide Schlüssel
  vor dem Opt-in einzeln testen, kennzeichnen und getrennt verwahren.
- **Betrieb und Datenschutz:** Der Worker-Container benötigt HTTPS-Zugriff auf
  den FIDO Metadata Service; der Hintergrund-Job `fido-mds-refresh` prüft und
  speichert die FIDO-Metadaten alle 20 Minuten, Anmeldungen lesen nur diesen
  gespeicherten Stand. Liegt die letzte erfolgreiche Prüfung länger als eine
  Stunde zurück, ist die Hardware-Anmeldung bis zum nächsten erfolgreichen
  Lauf gesperrt. Beim Produktionsstart wird nur die Policy an die Datenbank
  gebunden. TaxTronik speichert AAGUID,
  Attestationsformat und Prüfzeitpunkt, nicht die rohe Zertifikatskette. Der
  externe Abruf erzeugt Server-Verbindungsdaten. Allowlist-Änderungen,
  Monitoring, Ausfall und Datenschutz sind vor dem Rollout nach dem
  [FIDO-MDS-Runbook](../operations/fido-mds.md) zu planen.
- **Deaktivieren** beendet sofort alle aktiven Sitzungen der Person; ebenso
  erzwingt jede Rollenänderung eine Neuanmeldung. Bei Redis-Ausfall schlägt die
  Aktion sichtbar fehl, statt einen nicht durchgesetzten Widerruf zu melden.
  Offene Wiedervorlagen, Workflow-Schritte, Telefonzettel, künftige Termine,
  Mandatszuständigkeiten und Markierungen in Subsumtionen bleiben der Person
  zugewiesen. Die Rückfrage nennt ihre Anzahl; danach stehen sie über der Liste,
  jeweils mit Link zur Stelle, an der sie umverteilt werden. Der Hinweis
  verschwindet, wenn alles umverteilt ist. Zugewiesene Portalnachrichten gehen von
  selbst in den Teamkorb. Zuständigkeiten im Tax-CMS stehen nicht in der Liste;
  bitte in den betroffenen Mandanten prüfen.
- **Kontowiederherstellung:** ADMIN können Passwort und TOTP von
  PARTNER-/Mitarbeiterkonten zurücksetzen; PARTNER dürfen dies ausschließlich
  für Mitarbeiterkonten. Der Reset wird an die aktuelle Auth-Revision der
  handelnden Person gebunden und widerruft auch Hardware-Credentials, die das
  Zielkonto bereits im Passwortmodus registriert, aber noch nicht für
  Hardware-only aktiviert hatte. Eine eigene Passwortänderung widerruft
  entsprechend die eigenen noch aktiven Vorabregistrierungen. Für ein Konto im
  Modus „Nur Sicherheitsschlüssel“
  sind die normalen Passwort-/TOTP-Resets absichtlich gesperrt. Stattdessen
  sperrt **Hardware-Zugang wiederherstellen** alle registrierten Schlüssel,
  deaktiviert den Modus, setzt ein neues Startpasswort und erzwingt beim
  nächsten Login ein neues TOTP-Setup. Der Reset folgt derselben Hierarchie.
  Vor der Freigabe muss die handelnde Person ihre Identität erneut bestätigen:
  Im Standardmodus sind das das aktuelle eigene Passwort und ein frischer
  sechsstelliger TOTP aus der Authenticator-App; ein Backup-Code ist hier
  ausdrücklich nicht zulässig. Nutzt die handelnde Person selbst
  Hardware-only, bestätigt sie mit ihrem eigenen registrierten Schlüssel. Die
  dafür erzeugte Einmal-Anfrage ist an handelnde Person, Zielkonto und aktuelle
  Auth-Revision gebunden.

  Schlüsselwiderruf, Rückkehr in den Passwort-/TOTP-Modus, Erhöhung der
  Auth-Revision und Prüfprotokoll-Eintrag werden unter den Datenbanklocks
  gemeinsam ausgeführt. Die Auth-Revision macht alle vorherigen Hardware-
  Sessions beim nächsten Request ungültig. Parallel geänderte Rollen oder
  Anmeldezustände brechen die Recovery ohne Teiländerung ab; insbesondere wird
  davor kein separater Redis-Widerruf ausgeführt, der trotz DB-Rollback als
  Logout bestehen bleiben könnte.
  ADMIN-Konten sind von allen Web-Recovery-Aktionen ausgenommen und werden bei
  Verlust von Passwort, TOTP oder Sicherheitsschlüsseln ausschließlich über
  `ADMIN_EMAIL=… TENANT_SLUG=… pnpm --filter @taxtronik/db reset-admin-password`
  wiederhergestellt. Die CLI deaktiviert Hardware-only, sperrt registrierte
  Schlüssel, erhöht die Auth-Revision und startet Passwort/TOTP-Onboarding
  neu. Reset, Schlüsselwiderruf und ein `SYSTEM`-Eintrag im Prüfprotokoll
  werden gemeinsam abgeschlossen. Das Klartextpasswort erscheint
  ausschließlich in der gewählten Credential-Datei, niemals im Terminal oder
  in Logs. Die CLI legt die Datei exklusiv (`O_EXCL`) mit No-follow-Schutz neu
  an (POSIX: `0600`) und committet den Reset erst nach vollständigem
  Datei-`fsync` und anschließendem `fsync` des POSIX-Elternverzeichnisses. Eine
  vorhandene Datei oder ein Symlink wird nicht überschrieben; ein Ausgabefehler
  lässt den Reset zurückrollen und entfernt nur eine in diesem Versuch
  entstandene Teildatei. Scheitert erst der Datenbank-Commit, kann die bereits
  geschriebene, aber unwirksame Datei zurückbleiben; sie muss anhand des
  CLI-Fehlers verworfen werden. Beide Auswahlwerte sind Pflicht. Gibt es keinen
  oder wider Erwarten
  mehrere Treffer, bricht sie ohne Änderung ab; sie setzt niemals mehrere
  Admin-Konten gesammelt zurück.

- **Fehlversuche:** Wiederholte Fehlanmeldungen werden begrenzt
  (Wartezeiten); ein Konto wird erst gesperrt, wenn Fehlversuche von
  mehreren verschiedenen Quelladressen kommen — eine einzelne Person kann
  fremde Konten nicht aussperren. Fehlversuche mit einem bekannten
  Hardware-Credential stehen tenantgebunden und ohne Schlüssel-ID, E-Mail oder
  internes Prüfdetail im Prüfprotokoll. Unbekannte Konten oder Credentials
  erzeugen bewusst keinen tenantlosen Eintrag.

**Mandanten-Zugänge (Portal):** werden in der jeweiligen Mandantenakte
unter _Kontakte_ gepflegt (einladen, bearbeiten, deaktivieren — letzteres
beendet die Portal-Sitzung sofort). Mandanten melden sich ausschließlich
per E-Mail-Anmeldelink an (30 Minuten gültig, einmal verwendbar); Mandanten
ohne GwG-Freigabe erhalten keinen Zugang.

**Zugriffssteuerung auf Mandanten:** Unter Einstellungen wählbar: _Offen_
(jeder aktive Mitarbeiter sieht alle nicht-vertraulichen Mandanten) oder
_Eingeschränkt_ (nur zuständige Mitarbeiter laut Zuständigkeitsliste);
Administratoren sehen immer alles.

## 2. Prüfprotokoll (Audit)

**Administration → Audit:**

- **Hash-Chain-Status:** Karte mit dem Ergebnis der täglichen
  Integritätsprüfung (02:45 UTC) — grün „intakt" mit Anzahl geprüfter
  Einträge und Tagesversiegelungen, rot mit der ersten gebrochenen
  Eintrags-ID. **Jetzt prüfen** stößt eine sofortige Prüfung an (der Anstoß
  selbst wird protokolliert). Bei einem Bruch erhalten alle Administratoren
  zusätzlich eine Benachrichtigung.
- **Einträge durchsuchen:** Filter nach Aktion, Akteurstyp
  (Mitarbeiter/Mandant/System), Ressourcentyp und Zeitraum; die Detailseite
  zeigt Vorher/Nachher-Werte und prüft den Hash des Einzeleintrags live.
- **CSV-Export:** inklusive der Hash-Werte; mengenbegrenzt (Kürzung wird im
  Export vermerkt) und ratenlimitiert; jeder Export wird protokolliert. Die
  Spalte „Details“ nennt bei ZIP-Downloads und DATEV-Belegexporten Anzahl und
  IDs der ausgegebenen Dokumente.
- **Prüfer-Link:** Ein zeitlich begrenzter, signierter Link erlaubt einem
  externen Prüfer die reine Chain-Verifikation **ohne** Datenzugriff. Er führt
  auf die Adresse des Mandantenportals. Bei
  großen Ketten zeigt die Seite zuerst den Fortschritt, dann das Ergebnis.
  Einzel-Widerruf ist nicht möglich (nur über Schlüsselrotation) — Links
  sparsam vergeben.
- **Zeitstempel (TSA):** Unter Einstellungen → Beweissicherung wird der
  RFC-3161-Anbieter gewählt (kostenlose oder kommerzielle Presets; eigener
  öffentlich auflösbarer Endpunkt möglich). Private/interne Ziele werden als
  SSRF-Schutz abgelehnt. Anbieter wie D-Trust bieten qualifizierte Dienste an;
  TaxTronik leitet die Qualifikation des konkret genutzten Dienstes jedoch
  nicht allein aus dem Preset ab. Vertrag, Endpunkt, Zertifikat und
  EU-Vertrauensliste sind durch den Betreiber zu prüfen.
  Produktion verlangt einen externen Anbieter und verwendet einheitlich in
  Worker und Statusprüfung die Reihenfolge Tenant-Einstellung →
  `TIMESTAMP_AUTHORITY_URL` → GlobalSign. Ohne eigene Auswahl nennt die Seite
  die tatsächlich genutzte Stelle; gilt die Vorgabe der Betriebsumgebung, ist
  kein Anbieter vorausgewählt. Für Nicht-GlobalSign-Anbieter muss
  der Betreiber den zugehörigen Trust Anchor über `TSA_TRUSTED_ROOTS_FILE`
  bereitstellen und prüfen. Ein nicht qualifizierter Stempel bleibt ein externer Nachweis,
  besitzt aber nicht die gesetzliche Vermutungswirkung eines qualifizierten
  Zeitstempels. Ob diese benötigt wird, entscheidet die Kanzlei für ihren
  Prozess; Details stehen in `docs/compliance/eidas-tsa.md`.
- **Archivierung:** Wöchentlich werden ältere Protokollsegmente als
  unveränderliche Dateien (10 Jahre, schreibgeschützt) in den Object-Store
  ausgelagert; die Datenbank-Einträge bleiben zusätzlich erhalten.

## 3. Backup und Wiederherstellungstest

**Administration (Startseite), Karte „Letztes Backup":**

- zeigt Zeitpunkt, Status und Größe der letzten **Datenbanksicherung** sowie das
  Ergebnis des **monatlichen Restore-Tests** (1. des Monats): „erfolgreich
  (N Audit-Einträge verifiziert)" bedeutet, dass das letzte Backup real in
  eine Prüfdatenbank eingespielt und die Audit-Kette darauf verifiziert
  wurde. Ein Fehlschlag erzeugt eine Benachrichtigung an alle
  Administratoren und erfordert sofortige Klärung. Die Karte ist kein Nachweis
  über den Stand eines Full- oder Offsite-Backups.
- **Tägliche Datenbanksicherung:** Der Worker erstellt um 01:00 UTC
  automatisch einen Postgres-Dump im S3-Backup-Bucket. Der Betreiber muss
  Ausführung und Restore-Tests überwachen und zusätzlich lokale beziehungsweise
  externe Kopien vorsehen: `./taxtronik backup` erzeugt die lokale
  Operator-Kopie. Diese normalen DB-Dumps werden von TaxTronik nicht selbst
  verschlüsselt; `update`/`deploy` sichern außerdem vor jeder
  Datenbankmigration.
- **„Backup starten“** (nur Single-Tenant-Installation): reiht sofort einen
  zusätzlichen Lauf dieser Tagessicherung beim Worker ein — direkt in den
  S3-Backup-Bucket, **ohne lokale Kopie** auf dem Server. Die lokale Kopie
  unter `backups/` erstellt der Betreiber auf dem Server mit
  `./taxtronik backup`.
- **Full-Backup (Betreiber-Aufgabe):** `./taxtronik backup-full` erzeugt in
  einem Wartungsfenster einen gemeinsamen Wiederanlaufpunkt aus TaxTronik- und
  n8n-Datenbank, Cold-Snapshots der SeaweedFS-, Redis- und n8n-Volumes sowie der
  Recovery-Konfiguration. Das Klartext-Staging wird anschließend gelöscht; das
  Ergebnis ist ein age-verschlüsseltes Archiv mit signiertem SHA-256-Manifest.
  Ein getrennt administriertes, versionsfähiges Offsite-Ziel mit Object Lock
  ist für den Standortausfall vorzusehen. `backup-files` ist nur eine
  ergänzende Byte-Kopie der Dokument-Buckets und kein Ersatz für diesen
  Recovery Point.
- **Grenze des Monats-Tests:** Der automatische Drill stellt nur den
  Datenbank-Dump wieder her und prüft die Audit-Kette. Er entschlüsselt kein
  Full-Backup, restauriert keine Cold-Volumes und prüft weder n8n-Credentials
  noch Login oder Dokumentabruf. Ein regelmäßig dokumentierter Full-Restore auf
  einem **isolierten Zielsystem** bleibt Betreiberpflicht.
- Installationsweite Datenbank- und Full-Backups sind aus dem Browser bewusst
  nicht herunterladbar. Verifikation, Offsite-Kopie und Wiederherstellung
  erfolgen durch den Server-Betreiber. Verfahren und Kurzbefehle stehen in den
  Runbooks [Day-2 Operations](../operations/day-2-operations.md) und
  [Disaster Recovery](../operations/disaster-recovery.md).

## 4. n8n-Automatisierung

Unter **Administration → Einstellungen → n8n-Automatisierung** wird n8n nicht mehr als
eine einzige, globale Webhook-URL behandelt. Administratoren verbinden dort
optional die n8n-Instanz zur Workflow-Verwaltung und erfassen anschließend pro
Workflow dessen exakte Production-Webhook-URL plus abonnierte Events. Mehrere
Ziele für dasselbe Event sind möglich und werden unabhängig zugestellt.

Der Status unterscheidet deshalb:

- die optionale n8n-API-Verbindung für Import und Verwaltung,
- Aktivstatus und Prüfnachweis jedes einzelnen Workflow-Ziels: Ob ein Ziel aktiv
  ist, wählen Sie beim Speichern; ein Test vor dem Aktivieren wird empfohlen.
  URL- oder Eventänderungen verwerfen den Prüfnachweis, ändern aber nicht den
  Aktivstatus. Ein neues Signatur-Secret deaktiviert alle Ziele,
- den Zustellstatus je Ziel sowie das aggregierte Ergebnis eines Events,
- und die bewusste Entscheidung **Deaktiviert**, wenn die Kanzlei n8n nicht
  einsetzen möchte.

Das Outbound-HMAC-Secret, der optionale n8n-Management-API-Key und das
tenantgebundene Callback-Credential sind drei unterschiedliche Zugangsdaten.
Das Callback-Token wird nur bei seiner Erzeugung angezeigt und besitzt
explizite Lese-/Schreib-Scopes. Secrets werden nach dem Speichern nicht erneut
angezeigt. Ist ein gespeichertes Secret nicht mehr lesbar, weist die Seite darauf
hin; bis zur Neueingabe bleibt es beim Speichern anderer Felder erhalten. Die separat gespeicherte **TaxTronik-Adresse aus n8n** ist beim
mitgelieferten Compose-Betrieb in Produktion normalerweise
`http://app:3000`, im lokalen Dev-Stack
`http://host.docker.internal:3000`; eine externe n8n-Instanz benötigt
stattdessen die aus ihrer Laufzeit erreichbare TaxTronik-Adresse.
Einrichtung, eigene Workflows, Eventkatalog, Datenschutz und Fehlerdiagnose
stehen im Kapitel
[n8n-Automatisierungen](n8n-automatisierungen.md). Secret-Rotation und
Netzwerkbetrieb bleiben Betreiberaufgaben.

## 5. Datenschutz-Einwilligungen und Dienstleister

Unter **Administration → Datenschutz** pflegt die Kanzlei neben dem Text der
Datenschutzhinweise auch die Datenschutzoptionen, die in der
internen Erfassung und im öffentlichen GwG-Onboarding angeboten werden.

- **Zwingend:** Die Kanzlei entscheidet für jede aktive Option, ob sie für den
  Abschluss des öffentlichen Onboardings bestätigt werden muss. Das gilt für
  Standardoptionen wie Telefon und E-Mail ebenso wie für Kanzleiinformationen
  und eigene Optionen. Fehlende Pflichtauswahl verhindert den Abschluss;
  sämtliche Optionen starten trotzdem ungekreuzt.
- Die Kenntnisnahme der Datenschutzhinweise bleibt immer erforderlich.
  Die interne Erfassung kann auch eine unvollständige Erklärung dokumentieren.
- „Zwingend“ bestimmt den Abschluss des Onboardings, keine Widerrufssperre.
  Kommunikations- und Marketingeinwilligungen bleiben auch mit dieser Vorgabe
  widerrufbar. Eigene Pflichtbestätigungen im Bereich **Weitere Optionen** bleiben
  beim Widerruf als Nachweis erhalten. Separate Einstellungen für
  E-Mail-Benachrichtigungen werden durch die Auswahl nicht ersetzt.
- Standardoptionen wie Fax oder Newsletter können deaktiviert und später
  wieder aktiviert werden. Das verändert keine bereits abgegebenen
  Erklärungen.
- Eigene Optionen erhalten eine Bezeichnung, eine optionale Erläuterung und
  einen Bereich. „Entfernen“ deaktiviert eine bereits gespeicherte Option;
  historische Nachweise behalten dadurch ihren eingefrorenen Wortlaut.
- Eine Option kann mit einem unter **Dienstleister** erfassten Anbieter
  verknüpft werden. Der Nachweis friert dessen Namen, Kategorie,
  Datenzugriffskennzeichen und erfassten AVV-/Vertragszeitraum zum Zeitpunkt
  der Erklärung ein. Die Verknüpfung ersetzt keinen erforderlichen Vertrag
  nach Art. 28 DSGVO.
- Ein verknüpfter Dienstleister kann erst gelöscht werden, nachdem die
  Verknüpfung im Einwilligungskatalog entfernt wurde. Bei historischen,
  bereits fehlenden Anbietern zeigt die Administration einen Reparaturhinweis
  und verlangt eine neue Auswahl oder „keiner“.
- Gleichzeitige Änderungen in zwei Admin-Sitzungen werden nicht still
  überschrieben. Die zweite Sitzung muss die Seite neu laden und ihren Stand
  erneut prüfen. Ein beschädigter Katalog sperrt neue Erfassungen
  vorsichtshalber, kann aber auf derselben Admin-Seite kontrolliert durch einen
  vollständig validierten Katalog ersetzt werden.

Die Einwilligungen eines Mandanten erfasst die Kanzlei in der Mandantenakte
unter **Datenschutz**. Wurde der Stand seit dem Öffnen des Formulars geändert,
etwa durch einen Widerruf im Portal, lehnt TaxTronik das Speichern ab. Laden Sie
die Seite dann neu und prüfen Sie die Auswahl. Ganz leere Zeilen bei Empfängern
und Spezialdienstleistern werden nicht gespeichert.

Die Kanzlei verantwortet Zweck und Zulässigkeit ihrer Vorgaben. Die Einstellung
bestätigt keine Rechtsgrundlage oder Wirksamkeit einer Einwilligung.
Auftragsverarbeitungsverträge, Löschfristen und die tatsächliche technische
Einbindung eines Dienstleisters bleiben unabhängig davon zu prüfen.

## 6. Weitere Admin-Bereiche (Verweise)

Kanzlei-Stammdaten, Erscheinungsbild, Briefkopf, rechtliche Links, SMTP-Zugang,
n8n-Verbindung, Datenschutzangaben, Module, Portal-Funktionen und das Layout des
Mandanten-Cockpits speichert TaxTronik nur auf dem Stand, den die Seite geladen
hat. Hat eine andere Sitzung sie inzwischen geändert, weist die
Meldung darauf hin: Seite neu laden und die eigene Änderung erneut eintragen.
Dasselbe gilt für E-Mail-, Anforderungs-, Formular- und Workflow-Vorlagen,
Rechnungstypen, eigene Mandantenfelder, Datei-Typen, Tätigkeitsbereiche sowie
Rollen, Einzelrechte und berufliche Angaben einer Person.

- **Datei-Typen & Schutzstufen**, **GwG-Pflichtlöschung** → Kapitel
  [Dokumente](dokumente.md)
- **DSGVO-Anfragen:** Das Auskunftspaket eines Kontakts enthält auch
  Audit-Einträge mit IP-Adressen und Kennungen von Mitarbeitenden. Prüfen Sie es
  vor der Herausgabe anhand der Hinweise unter `coverage`; dort stehen auch die
  bewusst ausgelassenen Datenarten. Bestätigen Sie die Prüfung nach jedem
  Austausch des Ergebnisses neu.
- **DSGVO-Anonymisierung (Mandanten):** listet beendete Mandate natürlicher
  Personen nach Fristablauf. Unter „Bereits anonymisiert, Angaben vorhanden“
  stehen früher anonymisierte Mandate, in denen noch Freitexte liegen;
  bestätigen Sie dort den Nachlauf je Mandat. Mandantenpost, Bekanntgaben,
  Lohnerfassung und Übergabenachweise bleiben unverändert und sind gesondert zu
  prüfen.
- **E-Mail-Vorlagen**: Texte aller E-Mails an Mandanten, auch zu Rechnungen,
  Korrekturbelegen und Vollmachten. Ist ein mitgelieferter Text noch nicht
  angepasst, zeigt die Seite ihn mit **Text anpassen** an
- **Rechnungstypen** (Extern-Modus): wählen eine eigene E-Mail-Vorlage der
  Kategorie „Rechnung“ → Kapitel [Rechnungen](rechnungen.md)
- **Verfahrensdokumentation (GoBD)** → erzeugt ein datiertes Dokument aus
  dem IST-Zustand des Systems (Quick-Link auf der Admin-Startseite); bei
  wesentlichen Konfigurationsänderungen neu erzeugen und ablegen.
- **Updates:** Die Karte „Versionen/Updates" zeigt die installierte Version
  und verfügbare Releases (signiertes Update-Manifest) mit dem Zeitpunkt der
  letzten Prüfung. Der Hintergrunddienst prüft alle sechs Stunden; ein
  Ergebnis, das älter als zwei Tage ist, wird als veraltet markiert. Eingespielt
  wird ausschließlich vom Server-Betreiber.

## 7. Zustellstatus von Mandanten-E-Mails

Mandanten-E-Mails, die ein Vorgang auslöst (neue Anforderung, Kanzlei-Antwort,
Formular, GwG-Einladung und -Freischaltung, Terminentscheidung, auf Wunsch
Terminänderung und -absage, Rechnungsversand, Abholbereitschaft), speichert
TaxTronik zusammen mit dem
Vorgang als Versandauftrag; der Hintergrunddienst stellt sie danach zu. Am
Vorgang zeigt eine Statuszeile den Stand:

| Anzeige                                      | Bedeutung                                                                                                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| wird zugestellt                              | Der Auftrag ist gespeichert, der Versand läuft.                                                                                                                                                |
| erneuter Zustellversuch geplant              | Der letzte Versuch ist eindeutig gescheitert (ausdrückliche Ablehnung, Mailserver nicht erreichbar oder SMTP-Konfiguration nicht lesbar); TaxTronik versucht es mit wachsendem Abstand erneut. |
| vom Versanddienst angenommen                 | Technische Annahme durch den Versanddienst; kein Zugangs- oder Kenntnisnahmenachweis.                                                                                                          |
| nur teilweise angenommen                     | Nicht alle Empfänger wurden angenommen; wegen des Doppelversandrisikos kein automatischer Neuversand.                                                                                          |
| nicht versendet – kein bestätigter Kontakt … | Kein aktiver, per Portal-Login bestätigter Kontakt mit eingeschalteten Benachrichtigungen.                                                                                                     |
| Versand fehlgeschlagen                       | Nach sechs eindeutig gescheiterten Versuchen beendet; die Kanzlei erhält eine Benachrichtigung.                                                                                                |
| Versandstatus unklar                         | Der Ausgang ist nicht bestimmbar; wegen des Doppelversandrisikos kein automatischer Neuversand.                                                                                                |
| nicht versendet – Vorgang nicht mehr aktuell | Vor dem Versand war der Vorgang erledigt, zurückgezogen oder abgesagt; der Hinweis an der Statuszeile nennt den Grund.                                                                         |

Vor jedem Versandversuch, auch vor jeder Wiederholung, prüft TaxTronik, ob die
Mail noch gewollt ist. Nicht versendet werden insbesondere eine GwG-Einladung,
die zurückgezogen, eingereicht oder abgelaufen ist, eine Terminbestätigung für
einen abgesagten, erledigten, bereits begonnenen oder seitdem verschobenen
Termin, eine Terminänderung, wenn der Termin seitdem erneut geändert, abgesagt,
erledigt oder begonnen wurde, eine Terminabsage für einen bereits begonnenen
Termin, die Abholbenachrichtigung für bereits abgeholte oder nicht mehr
abholbereite Unterlagen, die Mail zu einer neuen Anforderung, die nicht mehr
offen ist, die Mail zu einem bereits eingereichten Formular, die Begrüßung nach
einer zurückgenommenen Freischaltung sowie jede Mail an einen anonymisierten
Mandanten. Rechnungsmails bleiben gewollt, solange die Rechnung im
Mandantenportal sichtbar ist; eine Kanzlei-Antwort bleibt gewollt, solange die
Anforderung nicht storniert wurde. Eine Prüfung unmittelbar vor dem Versand
schließt nicht aus, dass sich der Vorgang danach noch ändert.

Bei „Versand fehlgeschlagen" und „Versandstatus unklar" bietet die Statuszeile
**Erneut senden** an. Die Schaltfläche setzt den Versandauftrag für den
Hintergrunddienst zurück; die Seite selbst sendet nichts. Sie verlangt dieselbe
Berechtigung wie die Aktion, die die Mail ausgelöst hat (etwa das Einzelrecht
für den Rechnungsversand, das jeweilige Modul und den Zugriff auf den
Mandanten; die Begrüßungsmail nach der GwG-Freischaltung darf nur der
zugeordnete Berufsträger erneut senden), prüft vorher den Vorgang wie oben und
wird im Prüfprotokoll festgehalten. Ist der Vorgang nicht mehr aktuell, wird die
Mail mit Begründung verworfen statt gesendet. Bei unklarem Status fragt
TaxTronik vorher nach, weil die Mail möglicherweise bereits zugestellt wurde
und der Mandant sie dann doppelt erhält. Den dafür nötigen Inhalt des
Versandauftrags bewahrt TaxTronik nach dem Fehlschlag 30 Tage auf, bei
anonymisierten Mandanten nicht; danach steht „Erneut senden" nicht mehr zur
Verfügung.

Wurde TaxTronik aus einer Sicherung wiederhergestellt, stehen auch Mails auf
„Versandstatus unklar", die beim Sichern noch warteten. Jede davon erscheint als
Hinweis. Klären Sie vor „Erneut senden" mit dem Mandanten, ob sie angekommen ist.

Die Versandaufträge selbst enthalten nach dem Abschluss nur noch Anlass,
Status, Zeitpunkte und den Bezug zum Vorgang. Ein Jahr nach dem letzten
Statuswechsel löscht TaxTronik auch diese Angaben (wie die Versandhistorie der
Steuertermin-Anforderungen); danach zeigt der Vorgang für diese Mail keinen
Zustellstatus mehr. Wartende oder laufende Versandaufträge werden nicht
gelöscht.

Die Bestätigungs- oder Absagemail einer Terminanfrage zeigt der Kanzleikalender
unter „Entschiedene Terminanfragen" (14 Tage nach der Entscheidung), Mails zu
Terminänderungen und -absagen unter „Mandanten-Mails zu Terminänderungen"
(14 Tage, je Termin die jüngste Mitteilung), die Begrüßungsmail nach der
GwG-Freischaltung die GwG-Seite des Mandanten.
