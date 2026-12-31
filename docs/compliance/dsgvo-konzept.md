# DSGVO — Lösch-, Aufbewahrungs- und Verarbeitungskonzept

Stand: 2026-09-03. Dieses Dokument beschreibt für taxtronik:

- Welche personenbezogenen Daten verarbeitet werden
- Welche Aufbewahrungsfristen gelten
- Wie und wann gelöscht oder anonymisiert wird
- Welche Betroffenenrechte (Auskunft, Berichtigung, Löschung) wie umgesetzt sind

> Adressat: Auftraggeber (Steuerkanzlei) zur Vorlage bei eigener
> Datenschutz-Auditierung und für die Antwort auf Betroffenen-Anfragen.

---

## 1. Verarbeitete Datenkategorien

### 1.1 Mitarbeiter der Kanzlei (`staff_user`)

| Feld                                                                                                                                                                               | Zweck                                                             | Rechtsgrundlage              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------- |
| `email`, `fullName`                                                                                                                                                                | Login + Identifikation                                            | Art. 6 (1) b DSGVO (Vertrag) |
| `passwordHash`, `totpSecretEnc`, `totpBackupCodes`                                                                                                                                 | Standard-Authentifizierung mit Passwort + TOTP                    | Art. 6 (1) b                 |
| `hardwareOnlyEnabledAt`, `authRevision`                                                                                                                                            | Anmeldemodus und Session-Invalidierung                            | Art. 6 (1) f                 |
| `staff_webauthn_credential` (Credential-ID, Public Key, Zähler, AAGUID, Geräte-/Transportdaten, Attestationsformat, Prüfzeitpunkt und attestierte Authenticator-/Firmware-Version) | optionale Authentifizierung mit attestiertem Sicherheitsschlüssel | Art. 6 (1) f                 |
| `roles`                                                                                                                                                                            | Zugriffssteuerung                                                 | Art. 6 (1) b                 |
| `lastLoginAt`                                                                                                                                                                      | Sicherheits-Monitoring                                            | Art. 6 (1) f                 |
| `lockedUntil`                                                                                                                                                                      | Brute-Force-Schutz                                                | Art. 6 (1) f                 |

Bei WebAuthn verbleibt der private Schlüssel auf dem Authentikator. Die
Anwendung speichert den öffentlichen Credential-Anteil und technische
Metadaten. Beim Enrollment wird eine vollständige `packed`-Attestation samt
Zertifikatskette geprüft; der aktuelle Anwendungspfad persistiert die rohe
Kette nicht, sondern AAGUID, Format, Prüfzeitpunkt und attestierte
Authenticator-/Firmware-Version. Die AAGUID kann die Modellfamilie offenlegen,
ist aber keine Seriennummer oder individuelle Gerätekennung. Ob und wie die
konkrete Kanzlei diese Daten sowie die
alternative Authentisierung in Informationspflichten, VVT, DSFA und
Löschkonzept abbildet, bleibt von ihr zu prüfen; diese Tabelle ersetzt keine
Einzelfallbewertung der Rechtsgrundlage.

### 1.2 Mandanten (`client`)

| Feld                               | Zweck                                    |
| ---------------------------------- | ---------------------------------------- |
| Firma, Anschrift, USt-ID           | Mandanten-Verwaltung + Rechnungsstellung |
| DATEV-/Addison-Nr.                 | Verknüpfung externe Systeme              |
| Stamm-Daten (`vatId`, `kind` etc.) | GwG-relevante Identifizierung            |

### 1.3 Mandanten-Kontakte (`client_contact`)

| Feld                   | Zweck                         |
| ---------------------- | ----------------------------- |
| `email`, `fullName`    | Portal-Zugang + Kommunikation |
| `lastLoginAt`          | Aktivitätsanzeige             |
| `notificationsEnabled` | Selbstbestimmung Mandant      |

### 1.4 GwG-Daten (besonders schutzbedürftig)

| Feld / Tabelle                                 | Zweck                         | Rechtsgrundlage               |
| ---------------------------------------------- | ----------------------------- | ----------------------------- |
| `gwg_check.*`                                  | Geldwäschegesetz-Prüfung      | Art. 6 (1) c DSGVO + § 11 GwG |
| `gwg_id_document` mit Ausweisbildern           | Identifizierung gem. § 12 GwG | Art. 6 (1) c                  |
| `gwg_beneficial_owner` (Geb.-Datum, Anschrift) | wirtschaftlich Berechtigte    | § 11 GwG                      |
| `gwg_risk_score`                               | Risikobewertung               | § 10 GwG                      |

### 1.5 Bewegungsdaten

- `time_entry` — Zeiterfassung pro Mandant
- `audit_log` — Hash-versiegelte Änderungshistorie (siehe § 3)
- `phone_note` — Telefonnotizen
- `request` + `request_response` — Anforderungen + Antworten
- `document` + `document_version` — Belege, Verträge
- `invoice` + `invoice_position` — Rechnungen
- `power_of_attorney` — Vollmachten mit Signatur-Audit
- `tax_notice` — Steuerbescheide

---

## 2. Aufbewahrungsfristen

### 2.1 Gesetzliche Aufbewahrungsfristen

| Datenklasse                                              | Frist                                                                                                                                      | Quelle                                 | Rechtsgrundlage                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------ |
| Steuer-/Handelsunterlagen                                | je Dokumentart **6, 8 oder 10 Jahre**; ggf. länger bei offenen Verfahren                                                                   | § 147 AO, § 14b UStG                   | Art. 6 (1) lit. c DSGVO                                            |
| Geschäftsbriefe, sonstige Unterlagen                     | 6 Jahre Mindestfrist                                                                                                                       | § 147 AO                               | Art. 6 (1) lit. c DSGVO i. V. m. § 147 AO                          |
| Lohnunterlagen                                           | 6 Jahre Mindestfrist                                                                                                                       | § 41 EStG                              | Art. 6 (1) lit. c DSGVO i. V. m. § 41 EStG                         |
| **GwG-Identifizierungs-Daten** (Ausweisbilder, wB-Daten) | grundsätzlich **5 Jahre** ab dem gesetzlichen Fristbeginn; andere Vorschriften können länger gelten, spätestens nach 10 Jahren Vernichtung | § 8 (4) GwG                            | Art. 6 (1) lit. c DSGVO i. V. m. § 8 GwG                           |
| GwG-Risikoanalysen                                       | 5 Jahre                                                                                                                                    | § 8 (4) GwG                            | Art. 6 (1) lit. c DSGVO i. V. m. § 8 GwG                           |
| Audit-Log + Hash-Chain                                   | 10 Jahre                                                                                                                                   | analog § 147 AO (Verfahrensintegrität) | Art. 6 (1) lit. f DSGVO (berechtigtes Interesse) + § 147 AO analog |

> ⚠ **§ 8 Abs. 4 GwG differenziert:** grundsätzlich fünf Jahre, soweit keine
> andere gesetzliche Vorschrift länger verpflichtet; spätestens nach zehn
> Jahren sind die Aufzeichnungen zu vernichten. taxtronik trennt deshalb
> GwG-Bilder vom GoBD-Bucket und führt das tatsächliche Fristende über eine
> fachliche Lösch-Review-Queue.

**Audit-Log-Rechtsgrundlage (B-2):** Der Audit-Log enthält personenbezogene
Daten (actor_id, ip, user_agent, optional before/after-Werte). Wir leiten die
10-Jahre-Aufbewahrung aus folgenden Grundlagen ab:

- § 147 AO analog: zur Sicherstellung der Verfahrensintegrität (siehe GoBD
  Rn. 102 ff. „Protokollierung"). Die Aufbewahrungsdauer entspricht der
  längsten anwendbaren Frist der protokollierten Geschäftsvorfälle.
- Art. 6 Abs. 1 lit. f DSGVO: berechtigtes Interesse der Kanzlei an
  Nachweisfähigkeit gegenüber Mandanten, Finanzverwaltung und Aufsichts-
  behörden. Diese Interessenabwägung setzt eine ereignisbezogene
  Datenminimierung voraus. Der Audit-Log enthält neben pseudonymen IDs je nach
  Aktion auch technische Metadaten und optionale `before`/`after`-Werte; eine
  pauschale Aussage „nur actor_id + IP/User-Agent“ oder „keine Inhalte“ wäre
  daher nicht zutreffend. Namen, Freitext und Geschäftsvorfallsinhalte sollen
  nicht dupliziert werden; wo ein Inhaltsbezug nötig ist, sind Statuscodes,
  boolesche Nachweise oder ein gebundener Hash vorzuziehen.

Die Kanzlei muss diese Begründung im eigenen Verzeichnis der Verarbeitungs-
tätigkeiten (Art. 30 DSGVO) entsprechend ausweisen.

**Audit-Log-Inhalts-Hygiene (B-3):** Der Audit-Log speichert pro Eintrag
optionale `before`/`after`-JSON-Felder. Die `evidenceService.record()`-
Aufrufe MÜSSEN sicherstellen, dass keine sensitiven Felder (passwordHash,
TOTP-Secret, OTP-Hash, Cookie-Token, Session-Token, WebAuthn-Challenge oder
rohe Registrierungs-/Assertion-Antwort) in den Audit-Log durchgereicht werden.
Credential-ID und Public Key sollen dort ebenfalls nicht dupliziert werden;
für Schlüsselereignisse genügen interne Ressourcen-ID, Label, Modus und
Gerätetyp. Pre-Pen-Test-Pflicht-Check: alle Aufrufer von
`evidenceService.record({ before, after })` auf sensitive Felder durch-
sehen — siehe [pen-test-vorbereitung.md](./pen-test-vorbereitung.md). Die
Bescheid-Ereignisse `tax_notice.create` und `tax_notice.status` speichern
deshalb keine Empfänger-/Behördennamen, Ortsangaben, Ereignisdaten oder
Begründungsfreitexte in `before`/`after`, sondern pseudonyme Referenzen,
Status-/Nachweismerkmale und einen an die Ressourcen-ID gebundenen
SHA-256-Fingerprint des Fachdatensatzes beziehungsweise der Fachänderung. Der Klartext bleibt im Fachobjekt mit
dessen eigener Aufbewahrungs- und Löschlogik. Diese Härtung ersetzt nicht die
weiterhin erforderliche Prüfung aller übrigen Audit-Aufrufer.

**Technische Durchsetzung (B-1, Round 13):**

| Klassifikation             | Bucket                 | Object-Lock    | Retention                                                        |
| -------------------------- | ---------------------- | -------------- | ---------------------------------------------------------------- |
| GoBD-Datei-Typen           | `gobd`                 | COMPLIANCE     | typabhängig 6/8/10 Jahre (Jahresende-Logik, § 147 AO/§ 14b UStG) |
| `GWG_EVIDENCE`             | `gwg` (separat!)       | **GOVERNANCE** | 5 Jahre + 1 Tag                                                  |
| `GENERAL`, `STAFF_PRIVATE` | jeweils eigener Bucket | —              | kein Lock, Lifecycle nach Bedarf                                 |

**Warum GOVERNANCE statt COMPLIANCE für GwG?** Der technische Upload-Lock
kann den ereignisabhängigen gesetzlichen Fristbeginn nicht abschließend
abbilden. GOVERNANCE erlaubt die kontrollierte Löschung am von der
Retention-Queue ermittelten tatsächlichen Fristende
(`s3:BypassGovernanceRetention`); für alle ohne dieses Recht bleibt die
fristgebundene Unveränderbarkeit erhalten. GoBD-Klassen bleiben COMPLIANCE
(keine Frühlöschung vorgesehen). Siehe `lockModeForTier()` in
[`packages/storage/src/service.ts`](../../packages/storage/src/service.ts).

`gwgRetentionUntil()` ist in [`packages/storage/src/service.ts`](../../packages/storage/src/service.ts)
implementiert. Vor Round 13 lagen GwG-Bilder im `gobd`-Bucket mit
10-Jahre-COMPLIANCE — Bestandsdaten aus dieser Zeit MÜSSEN von der Kanzlei
nach Ablauf der 5-Jahre-GwG-Frist manuell gelöscht werden (Object-Lock
verhindert das im `gobd`-Bucket aktuell — Operations-Eskalation an Vendor
erforderlich, falls Bestandsdaten existieren).

### 2.2 Maximale Aufbewahrungsdauer (Löschung)

| Datenklasse                                                                              | Max. Aufbewahrung                                                                                                          | Trigger                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client_contact.lastLoginAt`                                                             | 2 Jahre nach letztem Login                                                                                                 | Worker `dsgvo-retention` (täglich 04:00 UTC) — Feld wird genullt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Inactive `staff_user` (deaktiviert)                                                      | 6 Jahre nach Deaktivierung                                                                                                 | manuell durch Admin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `phone_note`                                                                             | 3 Jahre                                                                                                                    | Worker `dsgvo-retention` (täglich 04:00 UTC)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Anforderungen + Antworten                                                                | grundsätzlich 6 Jahre; bei verknüpften GoBD-Dokumenten längste einschlägige Typfrist (6/8/10 Jahre, Rechnung 8 Jahre)      | Worker `dsgvo-retention` (täglich 04:00 UTC)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Notifications                                                                            | 1 Jahr nach Erstellung                                                                                                     | Worker `dsgvo-retention` (täglich 04:00 UTC)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Pseudonyme Steuertermin-Versandhistorie nach Terminlöschung                              | spätestens 1 Jahr nach Archivierung; früher bei Löschung der verknüpften Anforderung                                       | Worker `dsgvo-retention` tenantgebunden; Fehlerklartext wird nicht archiviert, der App-Rolle fehlen Tabellenrechte                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| n8n-Outbox inkl. Event-Payload und Zustellungen (`DELIVERED`, `SKIPPED`, `UNROUTED`)     | 90 Tage nach letzter Änderung                                                                                              | Worker `n8n-retention` (täglich 03:45 UTC); löscht Outbox und kaskadierend alle Delivery-Reihen. Aktive `PENDING`-/`PROCESSING`-Zustellungen werden nie gelöscht.                                                                                                                                                                                                                                                                                                                                                                                          |
| n8n-Ausnahmehistorie inkl. Event-Payload und Zustellungen (`FAILED`, `PARTIAL`)          | 180 Tage nach letzter Änderung                                                                                             | Worker `n8n-retention` (täglich 03:45 UTC) für eine längere Fehlerdiagnose; vor dem Delete werden Status, Alter und fehlende aktive Zustellungen erneut geprüft.                                                                                                                                                                                                                                                                                                                                                                                           |
| n8n-Callback-Idempotenzbelege (nur Request-ID-Hash und technische IDs)                   | 180 Tage nach erfolgreichem Callback                                                                                       | Worker `n8n-retention` (täglich 03:45 UTC); der Beleg verhindert bis zur Löschung Doppelmutationen auch nach Redis-Neustarts.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Mail-Outbox-Versandaufträge im Endstatus (nur Metadaten, Empfänger und Inhalt entfernt)  | 1 Jahr nach dem letzten Statuswechsel (`FAILED`/`UNKNOWN`: Eskalation), wie die Steuertermin-Versandhistorie               | Worker `mail-outbox-retention` (täglich 04:15 UTC) je Kanzlei im Systemkontext über `app.mail_outbox_purge_terminal`. Metadaten: Anlass, Status, Zeitpunkte, Zähler, Vorgangs- und Mandantenbezug, Begründung eines Verwerfens; Empfänger und Inhalt entfernt der Zustell-Worker mit dem Endstatus (`FAILED`/`UNKNOWN` nach 30 Tagen). `QUEUED`, `RETRY_PENDING` und `SENDING` werden nie gelöscht.                                                                                                                                                        |
| `magic_link` (verbrauchte oder abgelaufene)                                              | 30 Tage                                                                                                                    | direkt nach Verbrauch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Auftrag für einen Anmeldelink (`login_link_request`: Adresse, auch unbekannte)           | offen aus dem Portal 15 Minuten, erledigt 1 Minute                                                                         | Worker `login-link-deliver` (je Anforderung, spätestens im Minutentakt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Sitzung am Portal (`portal_session`: Hash des Geheimnisses, Kontakt, Zeitpunkte)         | höchstens 24 Stunden; früher bei Abmelden, Sperre, neuer Adresse oder Mandatsende                                          | Trigger an `client_contact` und `client`; abgelaufene löscht die nächste Anmeldung. Sicherungen enthalten sie nicht                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| GwG-Belege + GwG-Aufzeichnungen beendeter Mandate                                        | Mandatsende-Jahresende + 5 Jahre (§ 8 (4) GwG)                                                                             | Review-Queue `/staff/admin/gwg-retention` — Vernichtung wird vom Berufsträger bestätigt (kein Auto-Delete); Worker `gwg-expiry-check` schickt täglich eine idempotente `GWG_DELETION_DUE`-Notification an ADMIN/PARTNER, sobald Einträge löschreif sind. Details in [gwg.md](./gwg.md)                                                                                                                                                                                                                                                                     |
| Mandanten-Stammdaten natürlicher Personen (`client`, `kind = NATPERS`) beendeter Mandate | Mandatsende-Jahresende + **10 Jahre** (§ 66 StBerG Handakte; daneben jeweils konkrete Steuer-/Handels-/GwG-Fristen prüfen) | Review-Queue `/staff/admin/dsgvo-retention` — Anonymisierung wird vom Berufsträger bestätigt (kein Auto-Anonymisieren). Name/Adresse/USt-ID/Notizen/DATEV-Addison-Nr. werden genullt, Custom-Feld-Werte gelöscht, verknüpfte `client_contact`s mit-anonymisiert. Skelett-Datensatz mit Vernichtungsvermerk (`client.anonymized_at`) bleibt. Vorbedingung: GwG-Belege/-Aufzeichnungen des Mandanten sind bereits vernichtet (GwG-Queue). Fristlogik: [`apps/web/src/server/dsgvo/client-retention.ts`](../../apps/web/src/server/dsgvo/client-retention.ts) |

> **Offene Retention für Fristen-Tagesabschlüsse:**
> `deadline_daily_review` ist app-seitig append-only. Der Eintragssnapshot ist
> per DB-Positivliste auf Quelle, technische Kontrollart, Fälligkeit und
> pseudonyme UUIDs begrenzt und
> enthält keine Namen oder Fachtitel; die freie Eskalationsnotiz kann dennoch
> personenbezogen sein. Eine Löschautomatik und allgemeine Höchstfrist sind
> noch nicht implementiert und müssen kanzleispezifisch freigegeben werden.
>
> Stand 2026-05-29: Der Worker `dsgvo-retention`
> ([apps/worker/src/jobs/dsgvo-retention.ts](../../apps/worker/src/jobs/dsgvo-retention.ts))
> setzt Notifications-, Phone-Note-, lastLoginAt- UND Anforderungs-Retention
> automatisch durch.
>
> **GoBD-Bezug bei Anforderungen**: Referenziert eine Antwort ein Dokument mit
> `documentType.tier = GOBD`, übernimmt der Request die längste dort gepflegte
> Typfrist (6, 8 oder 10 Jahre); für Altbestand ohne Typ gilt
> `GOBD_INVOICE` = 8 Jahre, `GOBD_CONTRACT` = 6 Jahre und `GOBD_TAX` = 10 Jahre. Der Worker
> berücksichtigt ausschließlich abgeschlossene/abgebrochene Requests und
> prüft neben deren Abschluss-/Abbruchdatum auch das Datum der jüngsten Antwort,
> damit weder offene Vorgänge noch spätere Antworten vorzeitig gelöscht werden.
> Beim Löschen wird der Rückverweis `tax_deadline.request_id` in derselben
> Transaktion geleert. `form_submission.request_id` behält dagegen die Kennung der
> gelöschten Anforderung: Ein nicht abgegebenes Formular bliebe sonst ohne Anforderung
> zurück und wäre im Portal wieder absendbar. Die Kennung allein nennt keine Person.
> Referenzierte Dokumente bleiben (eigene Object-Lock-Retention).

---

## 3. Sonderfall Audit-Log (Hash-Chain)

Das `audit_log` ist:

- **Insert-only** durch DB-Trigger erzwungen
- **Hash-verkettet** (jeder Eintrag hängt am Vorgänger via SHA-256)
- **Tagesversiegelt** mit RFC-3161-TSA-Stempel

Daraus folgt für die DSGVO-Löschung:

- Einzelne Audit-Einträge **können nicht gelöscht werden**, ohne die
  Hash-Chain zu brechen
- Eine nachträgliche **Pseudonymisierung einzelner Einträge ist nicht ohne
  Bruch der Hash-Chain möglich**. Personenbezogene Klarwerte müssen deshalb
  bereits beim Schreiben vermieden werden; Akteurs- und Ressourcenbezüge
  bleiben soweit möglich pseudonyme UUIDs.
- **Akzeptierter Konflikt:** Aufbewahrungspflicht (GoBD/AO) hat im
  Steuerberater-Kontext Vorrang vor Art. 17 DSGVO (s. Art. 17 (3) b);
  betroffene Mitarbeiter werden im Vertrag darauf hingewiesen
- Segmente werden wöchentlich als NDJSON in den Object-Store archiviert
  (`audit-rotate`, SOFT-Rotation). Die Löschung der DB-Einträge nach
  Ablauf der gesetzlichen 10 Jahre (HARD-Rotation) ist noch nicht
  implementiert — der Audit-Log wächst monoton (siehe gobd.md § 3)

---

## 4. Betroffenenrechte — Umsetzung

### 4.1 Auskunft (Art. 15 DSGVO)

**Implementiert** als DSGVO-Modul (`/staff/admin/dsgvo`). Den Paketaufbau
enthält
[`packages/db/src/dsgvo-contact-export.ts`](../../packages/db/src/dsgvo-contact-export.ts);
erzeugt wird das Paket seit Welle 15 (Folgepunkt P-11) im Worker
`dsgvo-export`
([`apps/worker/src/jobs/dsgvo-export.ts`](../../apps/worker/src/jobs/dsgvo-export.ts)):

- **Ablauf:** „JSON-Auskunft anfordern" (`requestContactExportAction`, nur
  ADMIN/PARTNER) legt in `dsgvo_export` einen Auftrag mit Status
  `REQUESTED` an, auditiert `dsgvo.export.requested` und stößt den Job an. Je
  Antrag ist höchstens ein Auftrag `REQUESTED`/`RUNNING` aktiv. Der Worker
  setzt `RUNNING`, baut das Paket als App-Rolle im SYSTEM-Kontext des Tenants
  (RLS; für die abgefragten Tabellen dieselbe Sicht wie ADMIN/PARTNER;
  Bekanntgaben, Ausfüllhilfen und Formularfassungen haben dafür eigene
  Leseregeln ohne Schreibrecht) mit
  120 s statt bisher 15 s Transaktionslimit, legt exakt die serialisierten
  Bytes im Object Store ab (allgemeiner Bucket, ohne Object Lock, bedingter
  PUT, Größe und SHA-256 gebunden) und schließt dann in einer Transaktion ab:
  Ergebnis-Hash am Antrag wie bisher, Auftrag `DONE`, Audit
  `dsgvo.export.contact` im Namen der anfordernden Person. Fehler enden als
  `FAILED` mit Meldung. Ein Auftrag, der 15 Minuten lang `REQUESTED` bzw.
  seit der Übernahme `RUNNING` bleibt (verlorener Job), gilt als
  hängengeblieben: Eine neue Anforderung schließt ihn als `FAILED` ab
  (`server/dsgvo/export-status.ts`). Die Oberfläche zeigt Angefordert/Läuft/Fertig/
  Fehlgeschlagen und aktualisiert sich selbst.
- **Kein synchroner Pfad:** Auch kleine Pakete laufen über den Worker; der
  frühere Pfad hatte keine Größenschwelle, und eine Schwelle müsste die
  Paketgröße vor dem Aufbau schätzen. Ist die Warteschlange nicht erreichbar,
  wird der Auftrag sofort `FAILED` und die Oberfläche meldet es.
- **Download** (`GET /api/staff/admin/dsgvo/<Antrag>/export`, nur
  ADMIN/PARTNER): ausschließlich das Paket, dessen Hash am Antrag als
  Ergebnis gebunden ist; die gespeicherte Objektversion wird vor der
  Auslieferung gegen Größe und SHA-256 geprüft, jeder Download auditiert
  (`dsgvo.export.download`). Dateiname wie bisher
  `dsgvo-auskunft-<Name>-<Datum>.json`, das Datum ist jetzt der
  Erzeugungstag statt des Klicktags.
- **Format:** Bestehende Schlüssel, ihre Reihenfolge, die Serialisierung
  (2 Leerzeichen Einrückung, Hash über die exakten UTF-8-Bytes) und die
  Audit-Felder entsprechen der Erzeugung vor Welle 15; ein DB-Test vergleicht
  sie bytegenau mit der eingefrorenen alten Fassung. Später ergänzte Klassen
  kommen als neue Schlüssel hinzu.
- **Speicherdauer:** Ein neues Paket ersetzt das alte; überholte Pakete
  desselben Antrags löscht der Worker. Das letzte Paket bleibt nach Abschluss
  des Antrags gespeichert (Löschfrist noch nicht festgelegt, siehe
  DSGVO-CONTACT-EXPORT-001). Die Art.-12-Abs.-3-Fristen des Antrags bleiben
  unverändert; der Auftrag beeinflusst sie nicht.
- Pro `client_contact` ein **JSON-Export** mit folgenden Datenklassen:
  - Kontakt-Stammdaten (E-Mail, Name, Mandant, Anlage-/Login-Zeitpunkte,
    Benachrichtigungs- und Darstellungseinstellungen)
  - Anforderungs-Antworten der Person (`request_response`)
  - **Dokument-Metadaten** der Dokumente, die dem Kontakt über den
    Audit-Trail direkt zugeordnet sind (Upload, Antwort) — bewusst NICHT
    alle Dokumente des Mandanten (bei mehreren Kontakten würden sonst
    Daten Dritter mit exportiert)
  - Vollmachten (`power_of_attorney`, via Signer-FK oder E-Mail-Match)
  - Terminanfragen (`appointment_request`)
  - Formular-Antworten (`form_submission` — die selbst eingegebenen
    Antworten, Art.-20-relevant) samt früheren eigenen Fassungen
    (`form_submission_revision`)
  - Einwilligungserklärungen (`client_consent`) und Anträge auf Änderung der
    Stammdaten (`client_master_change_request`)
  - **Mandantenpost:** eigene Nachrichten mit den Metadaten der abgesendeten
    Anhänge (Name, Typ, Größe, Entscheidung) sowie die Antworten der Kanzlei in
    Gesprächen, die der Kontakt selbst begonnen hat. Nachrichten anderer
    Kontakte und Antworten an sie sind nicht enthalten
  - Bekanntgaben und Feedback-Einladungen samt eigener Antwort
    (`client_interaction`)
  - Vorgänge der Ausfüllhilfen, die der Kontakt eingereicht oder bearbeitet hat
    (`client_assistance_case`, eigene Bearbeitungsstände)
  - selbst angelegte oder geänderte BWA-Planungen, weitere Datenschutzanfragen
    derselben Person, Übergaben mit Benachrichtigung an ihre E-Mail-Adresse und
    an sie versandte Workflow-E-Mails
  - Telefonnotizen (`phone_note`) per Heuristik „gleicher Mandant +
    Anrufername = Kontaktname" — kann Namensgleiche treffen bzw.
    abweichende Schreibweisen verfehlen; der Sachbearbeiter prüft den
    Export vor Herausgabe
  - Anmeldelinks (`magic_link`: Adresse und Zeitpunkte, ohne Token) und offene
    Aufträge dafür (`login_link_request`: Adresse, Stand und Zeitpunkt)
  - **Audit-Einträge** mit dem Kontakt als Akteur oder als Gegenstand
    (`auditTrail`), einschließlich `before`/`after`, IP-Adresse und User-Agent.
    Darunter sind Einträge von Mitarbeitenden, die den Kontakt bearbeitet haben
- **Prüfhinweise im Paket:** `coverage.manualReviewRequired` nennt, was vor der
  Herausgabe personell zu prüfen ist, darunter IP-Adressen, User-Agent und
  Akteur-IDs von Mitarbeitenden sowie Angaben Dritter in den Audit-Einträgen
- **Nicht enthalten:** `coverage.notIncluded` nennt jede bewusst ausgelassene
  Datenart mit Grund: Nachrichten anderer Kontakte samt Antworten an sie, fremde
  Bearbeitungsstände der Ausfüllhilfen, nicht abgesendete Formularentwürfe (ohne
  Angabe, wer sie ausgefüllt hat), Lesestände und Uploadentwürfe der Mandantenpost,
  TCMS-Portalmeldungen, Lohnerfassung, Geldwäscheprüfung, E-Mail-Eingang und
  Versandprotokoll, erzeugte Dateien der Ausfüllhilfen, technische Aufträge und
  Einstellungen sowie weitere Kontakte derselben Person bei anderen Mandanten.
  `CONTACT_DATA_REGISTER` ordnet jede Spalte mit Kontaktbezug einer Paketstelle
  oder einem dieser Gründe zu; ein DB-Test meldet neue Spalten ohne Zuordnung
- **Keine Datei-Downloads** im Export — Dokumente sind nur als Metadaten
  enthalten (Titel, Klassifikation, Datum); die Dateien selbst gibt die
  Kanzlei bei Bedarf separat heraus
- Jeder Export wird selbst auditiert (`dsgvo.export.contact`), ebenso
  Anforderung (`dsgvo.export.requested`) und Download
  (`dsgvo.export.download`)

### 4.2 Berichtigung (Art. 16)

- Stammdaten via Mandanten-Edit (`/staff/clients/[id]/edit`)
- Mandant kann eigene Notification-Setting im Portal ändern
- Berichtigung wird im Audit-Log mit `before`/`after` festgehalten

### 4.3 Löschung (Art. 17)

**Anonymisierung statt Löschung** (wegen Hash-Chain):

- `dsgvo.anonymize.contact`-Action setzt für `client_contact`:
  - `email` → `anonymized-<uuid>@taxtronik.local`
  - `fullName` → „Anonymisiert"
  - `phone`, `role` → null
  - `active` → false
- Zusätzlich werden offene Magic-Links der Person ungültig gemacht, Aufträge für
  neue gelöscht und
  alle aktiven Portal-Sessions sofort revoked
- **Teilschritt, keine vollständige Löschung:** Verknüpfte Daten bleiben
  unverändert, zum Beispiel Vollmachten mit Name und E-Mail-Adresse,
  Einwilligungsnachweise, Formular- und Anforderungsantworten, Mandantenpost,
  Bekanntgaben und Telefonnotizen. Die Person bleibt darüber
  **identifizierbar**. Jede dieser Datenklassen ist im Antrag gesondert zu
  prüfen: löschen, einschränken oder mit der einschlägigen Ausnahme begründen
- Audit-Log-Einträge bleiben unverändert (Hash-Chain): `actor_id` als UUID,
  `before`/`after` älterer Einträge können Namen und E-Mail-Adressen im Klartext
  enthalten. Das Ereignis `dsgvo.anonymize.contact` nennt nur die Kontakt-ID und
  den Zeitpunkt, keine Klardaten; auf wen sich ein Antrag bezog, belegt der
  Antrag selbst (`dsgvo_request`)

**Mandanten-Anonymisierung nach Fristablauf** (Klasse „Mandant", `client`):

- Gilt für natürliche Personen (`kind = NATPERS`) — bei juristischen
  Personen/Personengesellschaften sind die Firmen-Stammdaten keine
  personenbezogenen Daten; deren Ansprechpartner bleiben über die
  Contact-Anonymisierung oben einzeln anonymisierbar
- Trigger: Mandatsende + Ablauf ALLER Aufbewahrungsfristen (längste gewinnt:
  Handakte nach § 66 StBerG 10 J. ab Mandatsende-Jahresende; konkrete
  Steuer-/Handels-/GwG-Fristen zusätzlich prüfen, siehe § 2.2) — vorher hat die
  Aufbewahrungspflicht Vorrang (Art. 17 (3) b)
- Review-Queue `/staff/admin/dsgvo-retention` (ADMIN/PARTNER), Bestätigung
  durch den Berufsträger mit Zwei-Schritt-Dialog — kein Auto-Anonymisieren
- `confirmClientAnonymizationAction` setzt: `name` → „Anonymisiert";
  `street`/`postalCode`/`city`/`countryIso`/`vatId`/`invoiceEmail`/
  `internalNotes`/`datevNo`/`addisonNo` → null; `allowActive` → false;
  Custom-Feld-Werte (`client_custom_field_value`) und Stammdaten-
  Änderungsanträge (`client_master_change_request`, tragen die alten
  Stammdaten im Json) werden gelöscht; verknüpfte `client_contact`s werden
  mit-anonymisiert (geteilte Logik, inkl. Magic-Link-Invalidierung +
  Session-Revocation)
- Personentragende **Nebentabellen** werden in derselben Transaktion
  mitbehandelt (`anonymizeClientSideTablesInTx`, Zähler je Klasse im
  Audit-Event):
  - `power_of_attorney`: `signerName`/`signerEmail` → Platzhalter (NOT NULL),
    `signedByIp`/`signedByUserAgent` → null — nur die DB-Personenfelder;
    die Vollmachts-PDFs unterliegen der Dokument-Retention (Object-Lock)
  - `gwg_onboarding_invite`: gelöscht (inviteEmail/-Name, Submit-IP/UA;
    nach Mandatsende + Fristablauf zwecklos, keine eingehenden FKs)
  - `form_submission`: `name` → „Anonymisiert" (kann der freie Titel eines
    Workflow-Schritts sein), `answers` (freies Json) → `{ anonymized: true }`,
    `review_notes` → null; Metadaten (Template, Status, Zeitstempel) bleiben;
    erfasst Submissions über `clientId` ODER über `submittedByContact` der
    Mandanten-Kontakte
  - `form_submission_revision`: `answers` → `{ anonymized: true }`. Die Fassungen
    sind für die App-Rolle unveränderlich; ersetzt wird ausschließlich über die
    Datenbankfunktion `app.anonymize_client_form_revisions`, die Rolle,
    Anonymisierungsvermerk und Fristablauf selbst noch einmal prüft
  - `client_consent`: `signed_by_name` → „Anonymisiert", `note` → null; frei
    benannte Dritte und Spezialisten werden ersetzt. Umfang, Zeitpunkt,
    Hinweisfassung und Widerruf bleiben als Nachweis
  - `appointment`: `title` → „Anonymisiert", `notes`/`location` → null
    (Treffpunkt kann die Privatadresse sein); Zeiträume bleiben
  - `appointment_request`: gelöscht (vom Portal-Kontakt erstellt, nach der
    Anonymisierung zwecklos; `appointment.from_request_id` ist
    ON DELETE SET NULL — abgeleitete Termine bleiben)
  - `client_reminder`: `subject` → „Anonymisiert", `notes` → null;
    `client_reminder_note.body` (Diskussion) → „Anonymisiert"
  - `pending_binder`: `label` → „Anonymisiert", `contents` → null
  - `client_handover`: `label` → „Anonymisiert", `contents` und
    `notifiedContactEmail` (Klartext-Kopie der Kontakt-E-Mail) → null
  - `risk_analysis`: `sourceText` → leer, `sourceDoc` und `title` → null (der
    Lebenssachverhalt); `risk_marking.matchedText` → leer, `notiz`, `kontrolle`
    und `label` → null, der frei vergebene Begriff einer Markierung der Kanzlei →
    „Anonymisiert" (Katalogbegriffe bleiben); Analyse-Metadaten
    (Hash, Engine-/Katalog-Version, Archiv-Referenzen) bleiben
  - `risk_research_request`: `title` und `prompt` → null, `anonymized_payload` →
    `{ anonymized: true }`, `mapping` (Ersetzungstabelle mit Klarnamen) → leer;
    `risk_research_result`: `title` und `source` → null, `body` → „Anonymisiert".
    Auftrag, Freigabe und Zeitpunkte bleiben
  - `workflow_instance`, `workflow_item` und `workflow_item_comment`: Name, Titel
    und Kommentar → „Anonymisiert", Notizen und Beschreibungen → null,
    Schrittkonfiguration → leer; `workflow_email_recipient` und
    `workflow_n8n_dispatch` (Versandzeilen mit Empfänger und Inhalt) werden
    gelöscht
  - `request` mit Antworten und internen Kommentaren: nur **nicht
    abgeschlossene** Anforderungen; der Worker löscht nur abgeschlossene, offene
    blieben sonst dauerhaft stehen. Ausgenommen sind Anforderungen zu einer
    Bekanntgabe oder Jahreskampagne (feste Nachweise, siehe unten)
- **Vollständigkeit:** `apps/web/src/server/dsgvo/client-data-register.ts` führt
  jede Tabelle mit Mandanten- oder Kontaktbezug als ersetzt, gelöscht oder mit
  Grund ausgenommen. Ein DB-Test leitet die Tabellen aus dem Schema ab und
  schlägt fehl, wenn eine neue Tabelle oder eine neue Text-, Json- oder
  Adressspalte einer ersetzten oder wegen ihres Inhalts ausgenommenen Tabelle ohne
  Entscheidung hinzukommt. In einer als Ganzes ausgenommenen Tabelle gilt deren
  Grund auch für neue Spalten. Ein zweiter Test trägt in jede ersetzte Spalte
  einen Namen ein und findet ihn danach nicht mehr
- **Bestand:** Mandate, die vor einer Erweiterung dieser Feldliste anonymisiert
  wurden oder danach noch Angaben erhielten (etwa ein verspätetes
  Rechercheergebnis), werden nicht still nachbearbeitet. Sie erscheinen in
  `/staff/admin/dsgvo-retention` unter „Bereits anonymisiert, Angaben vorhanden"
  und zählen auf der Admin-Kachel mit. Der Nachlauf wird je Mandat bestätigt,
  läuft mit denselben Regeln, lässt `anonymizedAt` unverändert und schreibt das
  Ereignis `client.anonymize.followup` mit Zählern
- **Bewusst NICHT angefasst** (Rechtsgrundlage bzw. eigener Lösch-Pfad):
  - GoBD-pflichtige Objekte — `invoice`, `document` (Object-Lock-Retention),
    `tax_*`, `bwa_*`, `time_entry`: Handels-/Steuerbelege nach § 147 AO; sie
    haben eigene Fristen und gehören nicht zur Stammdaten-Anonymisierung. Ein
    automatischer Löschlauf nach Ablauf dieser Fristen fehlt noch. Der
    Archiv-Snapshot einer `risk_analysis` und ihr Engine-Rohergebnis zitieren den
    Sachverhalt; beide liegen im GoBD-Bucket, sind bis zum Ablauf ihres
    Object-Locks gesperrt und werden danach nicht automatisch gelöscht
  - `notification`, `phone_note`, abgeschlossene `request`,
    `client_contact.lastLoginAt`: löscht der zeitbasierte
    **dsgvo-retention-Worker** (§ 2.2) nach seinen kürzeren Fristen — in der
    Regel lange vor der Mandanten-Anonymisierung. `magic_link`,
    `login_link_request`, `mail_outbox` und `tcms_portal_report` haben eigene
    Aufräumjobs
  - **Feste Nachweise ohne festgelegte Löschfrist:** Mandantenpost
    (`portal_inbox_*`), Bekanntgaben (`client_interaction`), Ausfüllhilfen
    (`client_assistance_*`), Lohnerfassung (`payroll_*`), Mandatsübergabe,
    Struktur- und Mandatsunterlagen (`mandate_*`), Vollmachtsdatenbank
    (`vdb_record`), Sanktionslistenprüfung (`screening_*`) und Gebührenberechnung
    (`stbvv_quote`). Name und Freitext können dort weiter stehen. Über Nachweis
    und zugehörigen Vorgang entscheidet ein geprüfter Fachfallprozess gemeinsam
    (siehe Ergänzung 2026-08-31)
  - `inbound_message`: importierte E-Mails sind keinem Mandanten fest zugeordnet;
    eine Löschfrist ist noch nicht festgelegt. Übernommene Anlagen folgen der
    Frist ihres Dokuments
  - `dsgvo_request`: Rechenschaftsnachweis über Betroffenenanfragen. Das zuletzt
    erzeugte Auskunftspaket (`dsgvo_export`) bleibt ohne festgelegte Löschfrist im
    Object Store
  - `audit_log`: insert-only Hash-Chain. Der Akteursbezug ist eine UUID;
    `before`/`after` älterer Einträge können Namen, E-Mail-Adressen und Freitext
    enthalten und bleiben stehen
- Skelett-Datensatz bleibt: `id`, `kind`, `mandateEndedAt` und
  `anonymizedAt` als Vernichtungsvermerk (Nachweis, DASS anonymisiert wurde)
- Vorbedingung: GwG-Belege/-Aufzeichnungen des Mandanten sind bereits über
  die GwG-Queue vernichtet (eigene Vernichtungs-Semantik + Nachweise)
- Audit-Event `client.anonymize` — bewusst nur Zähler, keine Personendaten
  (die Hash-Chain ist insert-only; nach Fristablauf werden keine
  Personendaten erneut hineingeschrieben)

### 4.4 Einschränkung der Verarbeitung (Art. 18)

- `client_contact.active = false` setzt das Konto auf inaktiv (Login geblockt,
  keine neuen Mails) ohne Daten zu löschen
- Volle Sperrung würde via Tenant-Admin-Funktion erfolgen (manuell)

### 4.5 Datenübertragbarkeit (Art. 20)

- Datenexport via DSGVO-Modul liefert JSON in einem maschinenlesbaren Format
- Kein automatisierter Transfer zu Dritten — Mandant lädt herunter

### 4.6 Widerspruch (Art. 21)

- Mandant kann via Portal-Settings E-Mail-Benachrichtigungen abschalten
- Vollständiger Widerspruch gegen die Verarbeitung der GwG-Daten ist
  nicht möglich (Art. 21 (1) — gesetzliche Verarbeitungsgrundlage § 11 GwG)

---

## 5. Auftragsverarbeiter

Innerhalb von taxtronik werden folgende Auftragsverarbeiter eingesetzt:

| Anbieter                                                  | Zweck                                                                               | AV-Vertrag                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting-Provider (durch Kanzlei gewählt)                  | Server-Betrieb                                                                      | individuell                                                                                                                                                                                                                                                                                                                       |
| ClamAV (lokaler Container)                                | Virus-Scan                                                                          | kein externer Drittanbieter                                                                                                                                                                                                                                                                                                       |
| RFC-3161-TSA (z. B. D-Trust)                              | Audit-Versiegelung                                                                  | Adapter konfigurierbar                                                                                                                                                                                                                                                                                                            |
| FIDO Metadata Service (bei Hardware-only)                 | signierten MDS-BLOB für Attestations- und Modellstatusprüfung beziehen              | Der aktuelle Abruf übermittelt keine Staff-/Credential-ID oder AAGUID als Anwendungsparameter, erzeugt aber Server-IP-/Zeit-Verbindungsdaten; Providerrolle, Bedingungen, Region und Drittlandsbezug sind deploymentbezogen zu prüfen.                                                                                            |
| Zertifizierungsstellen-/CRL-Endpunkte (bei Hardware-only) | Widerrufsstatus bereits vertrauenswürdig aufgebauter Zertifikatsketten prüfen       | Der Abruf übermittelt keine Staff-/Credential-ID als Anwendungsparameter, erzeugt aber Server-IP-/Zeit- und Ziel-Verbindungsdaten; tatsächliche Betreiber, Bedingungen, Region und Drittlandsbezug sind deploymentbezogen zu prüfen.                                                                                              |
| n8n (lokaler Container)                                   | Workflow-Automatisierung                                                            | kein externer Drittanbieter — **Achtung**: Sobald die Kanzlei n8n.cloud oder einen externen n8n-Server nutzt, wird n8n zum Auftragsverarbeiter (Art. 28 DSGVO) und ein AVV ist Pflicht. taxtronik gibt das Compose-Setup für lokales n8n vor; die Kanzlei muss eine bewusste Entscheidung treffen, wenn sie davon abweicht (B-4). |
| Externer eIDAS-QES-Provider (nicht integriert)            | qualifizierte Signaturen, falls die Kanzlei hierfür einen separaten Dienst einsetzt | derzeit kein TaxTronik-Adapter; vor einer künftigen Anbindung Rollen, Vertrag und Datenflüsse gesondert bewerten                                                                                                                                                                                                                  |
| Mandanten-eigene Auftragsverarbeiter                      | im Verzeichnis `/staff/service-providers`                                           |

**Verzeichnis nach Art. 30 DSGVO** wird im Modul „Dienstleister (AVV)"
gepflegt.

---

## 6. Technisch-organisatorische Maßnahmen (Auszug)

### Vertraulichkeit

- Ende-zu-Ende-TLS (durch Reverse-Proxy)
- Staff standardmäßig mit Passwort + TOTP; optionales persönliches Opt-in nur
  für physische FIDO2-Sicherheitsschlüssel ab zwei registrierten Schlüsseln,
  dann ohne Passwort-, TOTP- oder Backup-Code-Fallback; direkte vollständige
  `packed`-Attestation, nichtleere Modell-AAGUID-Allowlist und FIDO MDS
  `strict`, bei MDS-/Netzfehlern fail-closed
- Magic-Link (Single-Use, 30 min Gültigkeit) für Mandanten
- Postgres-RLS pro Tenant (Defense in Depth gegen App-Bugs)
- Cookie-Trennung Staff/Portal (kein Cross-Surface-Login)

### Integrität

- Hash-verketteter Audit-Log mit RFC-3161-Stempel
- ClamAV-Scan jeder hochgeladenen Datei vor der ersten Nutzung
- Auswertung fremder Dateien in einem eigenen Dienst ohne Zugangsdaten und Internet
  ([ADR 0024](../adr/0024-lesedienst-fuer-fremde-dateien.md))
- DB-Trigger blocken UPDATE/DELETE auf `audit_log` und `audit_seal`
- SeaweedFS-Object-Lock: COMPLIANCE für GoBD-Klassen, GOVERNANCE für
  GwG-Belege (siehe § 2.1)

### Verfügbarkeit

- Täglicher Postgres-Dump um 01:00 UTC durch den Worker direkt in den
  S3-Backup-Bucket; zusätzliche manuelle Sicherung samt lokaler Kopie über
  `./taxtronik backup`; der Single-Tenant-Admin-Trigger startet einen
  zusätzlichen Lauf des Worker-Jobs (direkt nach S3, ohne lokale Kopie);
  jeder Lauf wird auditiert (`backup.run`) und als `BackupRecord` mit
  Status + SHA-256 erfasst, die Admin-Übersicht zeigt den letzten Stand.
  Dumps sind im Browser absichtlich nicht herunterladbar. Sie werden von der
  App nicht selbst verschlüsselt; verschlüsselter Datenträger und eine
  unveränderbare, getrennte Off-Site-Kopie sind Betreiberpflicht.
  Kein automatischer SeaweedFS-Sync durch die App — die Off-Site-
  Replikation des Object-Stores ist Operator-Aufgabe (siehe gobd.md § 5)
- Pre-Flight-Backup vor jeder Migration (`./taxtronik update`/`deploy`)

### Belastbarkeit

- Worker-Pool für Hintergrund-Jobs (BullMQ + Redis)
- Health-Endpoint `/api/health`
- Strukturierte Logs (pino)

---

## 7. Datenschutz-Folgenabschätzung (DSFA)

**Notwendig nach Art. 35 DSGVO**, weil GwG-Daten besonders schutzbedürftig
sind (Identitätsmerkmale + Risikoeinschätzung).

Die DSFA ist NICHT Teil dieses Dokuments — sie wird pro Kanzlei
individuell durchgeführt mit Vorlagen aus dem Bereich „Steuerberater

- DSGVO" (z. B. Vorlagen der Steuerberaterkammern).

---

## 8. Anhang — Mapping „Aktion → Daten-Auswirkung"

| Aktion                                           | Tabellen geschrieben                                                                                                                                                                                                                                                                                                                                                                                                   | Audit-Action                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Mandant anlegen                                  | `client`                                                                                                                                                                                                                                                                                                                                                                                                               | `client.created`                |
| Stammdaten bearbeiten (administrativ)            | `client`                                                                                                                                                                                                                                                                                                                                                                                                               | `client.update.administrative`  |
| Stammdaten bearbeiten (GwG-relevant)             | `client`, `gwg_check` (Freigabe → EXPIRED, neuer DRAFT)                                                                                                                                                                                                                                                                                                                                                                | `client.update.gwg_relevant`    |
| GwG-Onboarding-Submit                            | `client`, `gwg_check`, `gwg_beneficial_owner`, `gwg_id_document`, `document`                                                                                                                                                                                                                                                                                                                                           | `gwg.onboarding.submit`         |
| Dokument-Upload                                  | `document`, `document_version`                                                                                                                                                                                                                                                                                                                                                                                         | `document.upload`               |
| Rechnung erstellen                               | `invoice`, `invoice_position`                                                                                                                                                                                                                                                                                                                                                                                          | `invoice.create`                |
| DSGVO-Auskunft                                   | (read)                                                                                                                                                                                                                                                                                                                                                                                                                 | `dsgvo.export.contact`          |
| DSGVO-Anonymisierung                             | `client_contact` (Felder anonymisiert)                                                                                                                                                                                                                                                                                                                                                                                 | `dsgvo.anonymize.contact`       |
| Mandant anonymisiert (Art. 17, nach Fristablauf) | `client` (Stammdaten genullt + `anonymized_at`), Custom-Feld-Werte, Änderungsanträge, `gwg_onboarding_invite`, `appointment_request` und Workflow-Versandzeilen gelöscht, `client_contact` anonymisiert, Freitexte und Personenangaben der Nebentabellen aus Abschnitt 4.3 ersetzt (auch Formularfassungen, Wiedervorlagen-Diskussion, Recherche, Workflows und offene Anforderungen); Zähler je Klasse im Audit-Event | `client.anonymize`              |
| Anonymisierung nachgeholt (Bestand)              | dieselben Nebentabellen wie oben, sofern noch Angaben vorhanden sind; `client.anonymized_at` bleibt unverändert                                                                                                                                                                                                                                                                                                        | `client.anonymize.followup`     |
| Bescheid angelegt / Status nachgewiesen          | `tax_notice`; Audit nur mit pseudonymen Referenzen, Status-/Nachweismerkmalen und gebundenem Datensatz-/Änderungsfingerprint, ohne Namen oder Begründungsfreitext                                                                                                                                                                                                                                                      | `tax_notice.create` / `.status` |
| Fristen-Tagesabschluss                           | `deadline_daily_review` (append-only; Snapshot ohne Namen/Fachtitel, mit pseudonymen UUIDs und optionaler Eskalationsnotiz)                                                                                                                                                                                                                                                                                            | `fristen.daily_review.complete` |
| Mandant deaktiviert (GwG abgelaufen)             | `client.allowActive = false`                                                                                                                                                                                                                                                                                                                                                                                           | `gwg.expired` (Worker)          |
| GwG-Datei-Beleg vernichtet (§ 8 (4))             | `document` + `document_version` gelöscht, Bytes vernichtet                                                                                                                                                                                                                                                                                                                                                             | `gwg.evidence.destroy`          |
| GwG-Aufzeichnungen vernichtet (§ 8 (4))          | `gwg_beneficial_owner` gelöscht, `gwg_id_document` genullt, `gwg_check` anonymisiert + `destroyedAt`                                                                                                                                                                                                                                                                                                                   | `gwg.check.destroy`             |

# Ergänzung: deaktivierte Ausbau-Module (2026-08-31)

Persönliche Interaktions- und Jahreskampagnennachweise besitzen eigene feste
Fassungen. Ihre Anforderungen sind vom allgemeinen Request-Purge ausgenommen,
bis ein geprüfter Fachfallprozess über Nachweis und zugehörige Anforderung
gemeinsam entscheidet. Das ist kein allgemeines Legal-Hold-Modell und keine
neue gesetzliche Frist. Neue Posteingangs-, Personal-, Beleg-/Verfahrens-,
Struktur-, Screening- und Gebührenfassungen werden nicht durch das bloße
Aktivieren der Module einer erfundenen Standard-Löschfrist zugeordnet.
Die Kanzlei muss die zusätzlichen Datenklassen vor dem Produktivpilot in
Verarbeitungsverzeichnis und Aufbewahrungsorganisation aufnehmen. Bestehende
GwG-, Dokument- und DSGVO-Prüfungen laufen unverändert weiter.

## Ergänzung: sicherer Mandantenposteingang (2026-09-01)

Das standardmäßig deaktivierte Inbox-Modul ergänzt folgende Datenklassen:

- Thread-Metadaten und freie Nachrichtentexte,
- kontaktprivate Uploadentwürfe,
- Originaldateinamen, MIME-Typen, Größen, Hash-/Storageidentitäten,
- Scanner- und Kanzleientscheidungsstatus,
- kontaktbezogene Lesestände und interne Staff-Notifications.

Der 24-Stunden-Default gilt ausschließlich für noch offene Uploadentwürfe und
ist keine behauptete gesetzliche Frist. Für abgesendete Nachrichten,
abgelehnte oder blockierte Staging-Anlagen, Storagebytes und Lesestände wird
hier bewusst keine neue Aufbewahrungsdauer festgelegt. Vor dem Produktivpilot
müssen Zweck, Rechtsgrundlage, Löschereignis, mögliche Sperren und
Nachweisorganisation je Datenklasse im kanzleieigenen Verzeichnis und
Löschkonzept entschieden werden.

Vor ausdrücklicher Staff-Annahme entsteht kein `Document`. Eine angenommene
Anlage fällt erst nach getrennter Klassifikation unter die bestehenden
Dokument-/Object-Lock-Regeln und wird nicht automatisch portalgeteilt.
Abgelehnte Anlagen dürfen im Portal ausschließlich mit neutralem Reason-Code
und ungefährlichen Metadaten erscheinen; `REJECTED` und `BLOCKED` bleiben für
Downloads gesperrt, Scanner- und Storageinterna werden nicht offengelegt.

Die Inbox-Suche indexiert keinen Nachrichtentext und keinen Anlageninhalt.
Audit und Notifications sollen keine Betreffe, Nachrichtentexte,
Originaldateinamen, Mandantennamen, Suchbegriffe oder freien Ablehnungstexte
duplizieren. Die technischen Grenzen und offenen Betriebsentscheidungen sind in
`docs/development/module/portal-inbox.md` beschrieben.
