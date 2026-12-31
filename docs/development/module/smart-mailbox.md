# Smart-Mailbox: interner Eingangskorb

Das Modul `smartMailbox` wird standardmäßig deaktiviert ausgeliefert. Es verwendet den bestehenden Worker und BullMQ, unabhängig von der älteren n8n-Mailanbindung. `INBOUND_MAIL_MANAGE` ist zusätzlich zur Mitarbeiteranmeldung erforderlich; nur ADMIN/PARTNER dürfen Postfächer anlegen oder verbinden. Die Auswahl eines Mandanten ersetzt dessen Zugriffskontrolle nicht.

Der Worker fragt aktivierte Postfächer alle fünf Minuten ab. TLS-Zertifikate werden geprüft; Ordner werden read-only geöffnet. Es gibt keine MOVE-, DELETE- oder Seen-Operation. Postfachprofil, Ordner, UIDVALIDITY und UID bilden eine dauerhafte Empfangsidentität. Ein geänderter UIDVALIDITY-Wert pausiert das Profil und verlangt einen kontrollierten Neuabgleich über ein neues Profil. Ein Worker-Claim begrenzt parallele Abrufe, dauerhaft gespeicherte Empfangsnachweise fangen Wiederholungen ab. Ein Lauf sucht die neuen UIDs und lädt Kopfzeilen und Inhalte in Paketen zu zehn Nachrichten, bis der Rückstand abgebaut oder das Zeitbudget von vier Minuten verbraucht ist. Mehrere Postfächer teilen sich das Budget; nachfolgende Läufe setzen fort. Verweigert der Server bei bestehender Verbindung eine einzelne Nachricht, sperrt TaxTronik sie nach 24 Stunden und ruft die übrigen ab.

## Microsoft 365

Je Kanzlei ist eine eigene, auf deren Entra-Tenant begrenzte vertrauliche Web-App erforderlich. Ihre Redirect-URI ist die konfigurierte TaxTronik-Basis-URL plus `/api/staff/mailbox/oauth`. Das Client-Secret bleibt serverseitig verschlüsselt. Die Anmeldung verwendet Authorization Code mit PKCE und einen zeitlich begrenzten, verschlüsselten HttpOnly-State-Cookie, gebunden an die aktuell angemeldete Administration. Scope: delegierter IMAP-Zugriff sowie offline_access, openid und profile. Der MSAL-Token-Cache wird verschlüsselt gespeichert.

Nach dem Tokenaustausch prüft der Callback die aktuelle aktive Administration und
Modulfreigabe erneut unter Datenbanksperren. Bei zwischenzeitlichem Entzug wird
kein Cache gespeichert; der Callback kann nicht auf SYSTEM-Rechte zurückfallen.
Die reguläre stille Token-Erneuerung durch den Worker bleibt im Systemkontext.

Bei freigegebenen Postfächern steht deren Adresse im Postfachprofil; die Microsoft-Anmeldung erfolgt durch eine dort berechtigte Person. Widerrufene Autorisierung pausiert den Abruf. Ein gesperrtes IMAP-Protokoll wird nicht durch Basic Authentication oder das Abschalten von Sicherheitsrichtlinien umgangen. Die reale Entra-/Exchange-Integration muss mit einem Kanzlei-Testpostfach einschließlich Token-Erneuerung und Widerruf abgenommen werden.

## Anhänge und Ablage

Nachrichten sind unbestätigte Eingangsdaten. Absender, Empfänger, Alias und Betreff werden nicht als Mandantenauthentifizierung verwendet. HTML wird nicht ausgeführt; es wird nur Klartext angezeigt. Reine HTML-Nachrichten werden dafür in Text umgewandelt. Gespeichert werden höchstens 20.000 Zeichen; gekürzte oder nicht darstellbare Inhalte tragen einen Hinweis auf das Original im Mailprogramm. Exakte Übereinstimmungen mit aktiven Kontaktadressen zugänglicher Mandanten erzeugen ausschließlich Hinweise; die Auswahl bleibt leer bis zur ausdrücklichen Bestätigung. Empfängeralias-Adressen werden nur berücksichtigt, soweit sie als Kontaktadresse bekannt sind; es gibt keine geratenen Mandantennummern oder Wildcard-Zuordnungen.

Pro Nachricht gelten maximal 25 MiB und 50 Anhänge. Nur unterstützte, anhand der Originalbytes erkannte PDF-/Bild-/XML-Formate werden geprüft. Archive, Office-Container, unbekannte Dateitypen und erkannte verschlüsselte PDFs werden gesperrt; es findet keine automatische Entpackung statt. Ein Scannerausfall hält den Import offen und sperrt die Bereitstellung. Infizierte Bytes werden nicht bereitgestellt. Vorläufige Ablagepfade werden vor dem Object-Write gespeichert und anhand von Prüfsummen wieder aufgenommen.

Nachrichten zerlegt und PDF-Anhänge prüft der Lesedienst ([ADR 0024](../../adr/0024-lesedienst-fuer-fremde-dateien.md)). Ist er ausgefallen, hält der Abruf an der Nachricht an und nennt den Grund am Postfach.

Erst eine berechtigte Mitarbeiteraktion bestätigt Mandant und Dokumenttyp. Sie scannt erneut, verifiziert den Originalhash und verwendet die vorhandene wiederaufnehmbare Dokumentablage. Die Zuordnung wird beim ersten Archivierungsjournal fest gebunden. Wiederholungen erzeugen kein zweites Archivdokument. Es wird keine Portalfreigabe gesetzt. Die Liste zeigt 50 Nachrichten je Seite; der Filter „Anhang noch nicht zugeordnet“ zeigt nur Nachrichten mit geprüftem, noch nicht abgelegtem Anhang und nennt ihre Zahl. Ist ein bereits zugeordneter Mandant nicht mehr sichtbar, ist auch die zugehörige Nachricht über die Datenbankpolicy unsichtbar.

## Betrieb und Grenzen

MAIL-INBOX-001: Scanner schreiben nur atomar in noch ungebundene Anhänge der
Zustände PENDING/SCAN_ERROR. Ein nach Claim-Ablauf überlappender langsamer Poll
kann damit weder CLEAN/BLOCKED noch eine laufende oder abgeschlossene
Archivzuordnung zurücksetzen. Die Claim-Freigabe beim Logout verlangt weiterhin
den eigenen ursprünglichen Zeitwert; sie löscht keinen neueren Claim. Der
zehnminütige Claim wird nicht verlängert, daher bleibt doppelte Scanarbeit bei
sehr langen Läufen möglich. Cursor-/Statusänderungen verlangen ebenfalls den
eigenen Claim und ein weiterhin aktives Profil; alte Läufe überschreiben weder
neueren Cursor/Fehlerstatus noch pausieren sie einen neuen Claim. Die
dauerhaften Empfangsidentitäten verhindern einen neuen Import derselben UID.

Die App-Rolle darf Postfachprofile und ihre Empfangs- und Anhangsnachweise nicht
löschen. Die additive Migration `20260831290000_mailbox_receipt_delete_guard`
entzieht auch aus Bootstrap-Standardrechten geerbte DELETE-Rechte, damit bekannte
UIDs nicht durch Löschen ihrer Empfangsidentität erneut importiert werden.

Postfachstatus, letzter erfolgreicher Abruf und Fehler sind auf `/staff/mailbox` sichtbar; Warteschlange und Rückstände stehen in der bestehenden Betriebsansicht. Pausieren stoppt weitere Nachrichtenabrufe. Lehnt der Mailserver die Anmeldung ab, pausiert TaxTronik das Postfach nach diesem einen Versuch, damit wiederholte Fehlversuche das Konto nicht sperren. ADMIN/PARTNER hinterlegen unter „Zugangsdaten ersetzen“ das neue Passwort (bei Microsoft 365 das Client-Secret) und aktivieren den Abruf wieder; Profil und Empfangsnachweise bleiben bestehen. Ist der Server nur vorübergehend nicht erreichbar, läuft der Abruf beim nächsten Mal weiter. Es gibt keinen automatischen Aufbewahrungs-/Löschlauf für den neuen Eingangskorb; vor Produktivaktivierung ist dessen mandatsbezogene Aufbewahrung organisatorisch festzulegen. Der Eingangskorb ist kein unveränderbares Mailarchiv und kein Zustell- oder Antwortnachweis eines Mandanten.

Nachweise: `MAIL-INBOX-001`, `ACCESS-TENANT-RLS-001`, Transport-/Scanner-Regressionen in `packages/mail/src/__tests__/imap.test.ts`, Abruf gegen eine lokale IMAP-Attrappe und PostgreSQL in `packages/mail/src/__tests__/imap-abruf-db.test.ts` und echte App-RLS-Tests in `packages/db/src/__tests__/mailbox-rls.test.ts`. M365-Liveabnahme, beschädigte komplexe MIME-Beispiele, große reale Anhänge und organisatorische Aufbewahrung bleiben ausdrückliche Pilotvoraussetzungen.

## Dauerhafte Empfangslimits

MAIL-INBOX-001: Mehr als 50 Anhänge sperren den einzelnen Empfangsnachweis
terminal. Wie beim Größenlimit läuft der UID-Cursor anschließend weiter.
Nachfolgende zulässige Nachrichten werden weiterhin eingelesen; erneute Polls
verwenden die bestehenden Empfangsnachweise. Ebenso sperren beschädigtes MIME und
nachträglich abweichende Anhangsbytes nur die betroffene Nachricht. Steuerzeichen
in Betreff, Adressen, Dateinamen und Text werden vor dem Speichern entfernt. Scanner- und Transportausfälle
bleiben wiederholbar und geben keine ungeprüften Dateien frei.
