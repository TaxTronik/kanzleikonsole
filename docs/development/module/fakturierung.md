# Technische Modulbeschreibung: Fakturierung

Aufbauprüfungs-Grundlage für das Scope-Modul Rechnungen (Aktualisierung bei
jeder funktionalen Änderung Pflicht).

## Zweck und Modi

Rechnungsstellung an Mandanten in zwei Betriebsmodi (Tenant-Einstellung
`invoiceMode`, serverseitig in jeder Action erzwungen): `IN_APP`
(Positionen, Beträge, E-Rechnung in TaxTronik) oder `EXTERNAL`
(PDF-Ablage + Mandanten-Zustellung für Fremdsystem-Rechnungen); `OFF`
deaktiviert das Modul.

## Datenmodell (packages/db/prisma/schema.prisma)

- `Invoice` — Kopf (number tenant-unique, Beträge als Decimal(12,2), Status
  DRAFT/SENT/PAID/OVERDUE/CANCELLED, Format PDF/XRECHNUNG/ZUGFERD,
  `documentId` → GoBD-Archivkopie); `InvoicePosition` (Cascade am Entwurf,
  trägt seit iter86 den USt-Satz je Position — § 14 Abs. 4 Nr. 8 UStG);
  `InvoiceCategory` (EXTERNAL: Mail-Template-Zuordnung über `emailTemplateId`;
  die frühere Spalte `email_template_slug` bleibt bis zum nächsten Release für den
  Rückweg stehen und wird nicht mehr gelesen);
  `InvoiceNumberSeq` (tenantId+year → lastNo, Nummernkreis).
- USt-Logik zentral in `server/invoicing/vat.ts`: Gruppierung je Satz,
  Rundung je Satz-Gruppe (nicht je Position), EN-16931-Kategorien S/Z/E/AE
  gemäß den unten dokumentierten Steuerregeln;
  `invoice.vatRate` ist nur noch informativ (einheitlicher Satz oder NULL
  bei Mischsätzen/EXTERNAL).

## Programminterne Kontrollen

| Kontrolle         | Umsetzung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Eingabekontrollen | zod-Schemas je Action (`invoices/actions.ts`, `billing/actions.ts`): Pflichtfelder, Wertebereiche (USt 0/7/19 %, Positionsgrenzen), Datumsformate; Beträge werden serverseitig berechnet/gerundet, nie vom Client übernommen. Vor der Nummernvergabe prüft `checkDraftInvoice` (`server/invoicing/create-draft.ts`) das Rechnungsjahr (laufendes Jahr ± 1, vom Product Owner am 2026-10-07 bestätigt) und mit `dueDateError` die Fälligkeit nicht vor dem Rechnungsdatum; dieselbe Prüfung und Meldung („Rechnungsdatum und Fälligkeit sind ungültig.“) gelten für manuelle Rechnung, Stundenabrechnung, StBVV-Übernahme und EXTERNAL-Upload (vor der Object-Lock-Ablage). Kein DB-CHECK, damit Altbestand spätere Status- und Archivänderungen nicht sperrt (`INV-NUMBER-ALLOCATION-001`) |
| Belegnummern      | automatische, lückenlose Vergabe je Tenant+Jahr (`server/invoicing/number.ts` über `app.invoice_number_allocate`: Advisory-Lock + `invoice_number_seq` in der Anlage-Tx; Rollback erzeugt keine Lücke; Initialisierung aus Bestands-MAX); DB-Unique `(tenantId, number)`; EXTERNAL: Fremdnummer, nur Unique-Schutz                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Festschreibung    | DB-Trigger `invoice_protect_update/_delete`, `invoice_position_protect` (Migration iter85): nach DRAFT sind Geschäftsfelder/Positionen unveränderlich (auch Owner), DELETE nur für Entwürfe; führbar bleiben status und paidAt, documentId und xrechnungDocumentId einmal nachtragbar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Ablaufsteuerung   | Status-Matrix doppelt: App (`isValidInvoiceTransition`, klare Meldungen) + identische Trigger-Matrix als Backstop; `PAID → CANCELLED` ist für einen ordnungsgemäßen Korrekturbeleg zulässig, `CANCELLED` ist terminal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| GwG-Schranke      | DB-Trigger blockt Rechnungsanlage für nicht-aktive Mandanten (init/iter5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Archiv-Pflicht    | `markSentAction`: GoBD-Archivkopie (s. u.) MUSS vor dem Statuswechsel existieren (außer PDF/EXTERNAL: not_applicable); verlorener DRAFT→SENT-CAS wird nur bei tatsächlich bereits ausgeliefertem Status als idempotenter Erfolg behandelt. Archivverknüpfung und Entwurfsstorno teilen einen Advisory-Lock; nie versendete Entwurfsarchive werden gelöst und soft-deleted.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Zugriff           | Staff-Session-Guard je Action; seit iter87 Einzelrechte: Anlegen/Bearbeiten/Zahlung/Storno nur mit `INVOICE_MANAGE`, Versand (= Festschreibung) und EXTERNAL-Upload nur mit `INVOICE_SEND` (ADMIN/PARTNER implizit, Vergabe auditiert); RESTRICTED-Mandanten in Liste/Detail/Downloads gefiltert; Portal sieht gemäß `INV-PORTAL-SHARING-001` nur eigene ausgestellte Rechnungen sowie `CANCELLED` mit Versandnachweis (`sentAt`)                                                                                                                                                                                                                                                                                                                                                          |
| Protokollierung   | Audit-Events `invoice.create/.create.from_time/.send/.paid/.cancel/.upload/.overdue/.archive.zugferd`, `invoice.xrechnung.download`/`zugferd.download` (mit IP/UA), `invoices.export.csv` — alle in der Hash-Chain                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## Verarbeitung / Schnittstellen

- **Datumsvorschläge bei manueller Anlage (`INV-NUMBER-ALLOCATION-001`):**
  Das Rechnungsdatum ist mit dem Berliner Kalendertag vorbelegt, die Fälligkeit
  im Modus `IN_APP` mit 30 und im Modus `EXTERNAL` mit 14 Kalendertagen danach.
  Die Stundenabrechnung aus der Mandantenakte verwendet denselben Stichtag
  und das Zahlungsziel von 30 Kalendertagen. Die Datumsfelder sind editierbar.
- **E-Rechnung:** XRechnung (UN/CEFACT CII, Profil XRechnung 3.0.2,
  `server/invoicing/xrechnung.ts`) und ZUGFeRD (PDF mit eingebettetem
  Factur-X-XML, EN 16931, `zugferd.ts`); Steuerblock je Satz-Gruppe (BG-23),
  Käuferreferenz (BT-10), Verkäufer-Kontakt (BG-6), optionaler
  Leistungszeitraum (BG-14/BT-73/BT-74; ohne Zeitraum gilt das
  Rechnungsdatum, beim Korrekturbeleg das des Originals), Steuerbefreiung
  Kategorie E mit BT-120 und Reverse Charge
  Kategorie AE; Pflichtfeld-Validierung vor Erzeugung —
  Verkäufer-Anschrift inkl. E-Mail + Telefon (BG-6-Pflicht), Käufer-Anschrift.
  Die PDF trägt dieselben Angaben wie die XML: Befreiungsgrund und
  Steuerschuldnerschaft aus `vatGroupReason`, USt-IdNr. des Empfängers,
  Leistungsdatum bzw. -zeitraum und beim Korrekturbeleg die Nummer des Originals
  ohne Fälligkeit und Zahlungsblock (`INV-VAT-TOTALS-001`,
  `INV-STORNO-REFERENCE-001`).
- **GoBD-Archiv:** `server/invoicing/archive.ts` — byte-stabile Ablage bei
  Versand (Object-Lock COMPLIANCE, 8 Jahre ab dem einschlägigen Jahresende),
  idempotent, als geteiltes
  Mandanten-Dokument (Portal- und Staff-Direktdownload streamen dieselben
  Bytes). Bei der erstmaligen Generierung fließen ein PNG-/JPEG-Branding-Logo und
  `branding.letterhead` in die menschenlesbare PDF ein; die eingebettete XML
  verwendet weiterhin die fachlichen Verkäufer-Stammdaten. Bestehende Archive
  werden nicht neu gerendert; EXTERNAL-PDFs bleiben unverändert.
- **Worker:** `invoice-overdue-check` (täglich 07:15 Europe/Berlin): SENT + überfällig
  → OVERDUE + Audit (SYSTEM) + interne Notification an den Ersteller, solange er
  aktiv und für den Mandanten berechtigt ist; sonst an die aktiven, berechtigten
  ADMIN/PARTNER (gemeinsamer Empfängerfilter `notification-recipients.ts` wie bei
  GwG- und Vollmachtswarnungen, `INV-DUE-OVERDUE-001`). Bei ausgeschaltetem
  Rechnungsmodul entfällt nur die Notification.
- **Überfälligkeitsanzeige (`INV-DUE-OVERDUE-001`):** Staff- und Portalübersicht
  vergleichen `dueDate` als `@db.Date` mit `berlinTodayUtcMidnight()` aus
  `@taxtronik/tax`. Nur als SENT gespeicherte Originalrechnungen erscheinen ab dem
  folgenden Berliner Kalendertag als überfällig, ohne dabei Status oder Audit zu
  schreiben. Die Staff-Seitenregression prüft Tagesgrenzen, Zeitumstellungen und
  unterschiedliche Serverzeitzonen mit dem echten gemeinsamen Helper.
- **Zustellung (`MAIL-OUTBOX-001`):** `sent-mail.ts` legt für Versand, Storno und
  EXTERNAL-Upload in der Transaktion der Ausstellung je Empfänger einen Auftrag an:
  Rechnungsadresse des Mandanten und aktive Kontakte mit Opt-in, je Adresse einmal
  (`mail-recipients.ts`); EXTERNAL mit PDF-Anhang. Vorlage: die des Rechnungstyps,
  sonst `invoice-sent`, für Korrekturbelege `invoice-storno`. Standardtexte stehen in
  `packages/mail/src/rechnung-vorlagen.ts`; einen Begleittext in den
  Moduleinstellungen gibt es nicht mehr. Nach dem Commit entsteht je Rechnung ein
  n8n-Ereignis: `invoice.due`, für Korrekturbelege `invoice.storno`.
- **Storno (`INV-STORNO-REFERENCE-001`):** Suche und partieller Unique-Index
  berücksichtigen nur nicht abgebrochene Korrekturbelege. Nach dem Abbruch eines
  Korrekturentwurfs ist ein erneuter Storno möglich. In Portal und Auswertung zählen
  Korrekturbelege nicht als offene Forderung. Der Jahresumsatz (`reports/data.ts`)
  zählt ab dem 1. Januar des Berliner Kalenderjahres und lässt Entwürfe, stornierte
  Originale und Korrekturbelege aus.
- **Rechnungsliste:** Sortierung nach Rechnungsdatum und ID absteigend; der Cursor
  enthält beide Werte (`list-cursor.ts`).
- **Zeitabrechnung (`INV-TIME-ENTRY-CLAIM-001`):** Der Leistungszeitraum
  verwendet den Berliner Kalendertag des frühesten Beginns und spätesten Endes.
  Nur diese Datumsfelder werden normalisiert; Stunden und Beträge beruhen
  weiterhin auf der tatsächlich verstrichenen Zeit, auch bei Zeitumstellungen.
- **Betragseingabe (`INV-VAT-TOTALS-001`):** Menge, Einzelpreis, Stundensatz und
  externer Bruttobetrag kommen als eingegebener Text an. Formular und Action
  lesen ihn mit demselben Parser (`lib/betrag.ts`, `server/actions/betrag-schema.ts`);
  mehrdeutige Schreibweisen werden abgewiesen.
- **StBVV-Übernahme (`STBVV-CALCULATION-001`):** Neue Kalkulationsübernahmen
  erhalten das unterstützte In-App-Format `XRECHNUNG`. Der normale Versand
  erzeugt XML und PDF-Archiv; `PDF` bleibt der externe Upload-Pfad.
  Interne Angaben der Kalkulation erreichen `notes` und Positionstexte nicht, weil
  beide Felder gedruckt und in die XML geschrieben werden.

## Traceability (Anforderung → Implementierung → Test)

| Anforderung                               | Implementierung                                                                           | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lückenlose automatische Nummernvergabe    | `number.ts` + `invoice_number_seq`                                                        | `invoicing/__tests__/number.test.ts` (Format); `rechnungsnummern-db.test.ts` (Start, parallele Vergabe, Rollback, Rechte); Unique via P2002-Mapping                                                                                                                                                                                                                                                                                                                                         |
| Fälligkeit nicht vor Rechnungsdatum       | `create-draft.ts` (`dueDateError`), Actions in `invoices/`, `billing/`, `stbvv/`          | `create-draft.test.ts` (Service, manuell, Stunden, StBVV-Service), `invoice-actions.test.ts` (manuell, EXTERNAL vor Object-Lock), `stbvv/__tests__/actions.test.ts` (StBVV-Action, gemeinsame Meldung)                                                                                                                                                                                                                                                                                      |
| Unveränderlichkeit nach Versand           | iter85-Trigger                                                                            | `packages/db/src/__tests__/invoice-festschreibung.test.ts` (6 Fälle inkl. Owner-Pfad, Positionen, DELETE)                                                                                                                                                                                                                                                                                                                                                                                   |
| Status-Matrix nur vorwärts                | `number.ts` + Trigger                                                                     | `number.test.ts` (14 Matrix-Fälle) + Festschreibungs-Test                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Archivkopie vor Festschreibung            | `markSentAction` + `archive.ts`, `send-claim.ts`, `draft-archive.ts`                      | `invoicing/__tests__/archive.test.ts` (Idempotenz, Cancel-vor-Link-Race, Validierungscodes), `archive-lock-call-sites.test.ts` (Lock-Reihenfolge in Versand/Storno/Archiv), `send-claim.test.ts` (CAS-Verlierer), `draft-archive.test.ts` (Cancel-nach-Link, EXTERNAL unverändert)                                                                                                                                                                                                          |
| Überfälligkeit automatisch + auditiert    | Worker + `notification-recipients.ts`                                                     | `apps/worker/.../invoice-overdue-check.test.ts` (Statuswechsel, Audit, Idempotenz, Empfänger-Fallback auf aktive ADMIN/PARTNER)                                                                                                                                                                                                                                                                                                                                                             |
| Mandantentrennung                         | RLS + tenant-Filter                                                                       | `rls-cross-tenant.test.ts` (Invoice-Fälle)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Portal-Sichtbarkeit ausgestellter Belege  | `portalInvoiceVisibilityWhere`                                                            | `invoicing/__tests__/portal-visibility.test.ts` (`INV-PORTAL-SHARING-001`: kein Entwurf und kein nie versendeter Storno)                                                                                                                                                                                                                                                                                                                                                                    |
| Auth auf jeder Action                     | staffActionGuard/withStaff                                                                | `server-action-authz.test.ts` (AST-Guard)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| USt je Position, Rundung je Satz-Gruppe   | `vat.ts` (iter86)                                                                         | `invoicing/__tests__/vat.test.ts` (5 Fälle)                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| XRechnung-Konformität (Schema + BR-DE)    | `xrechnung.ts` (Abbildung), Generator aus `@taxone/core` (`buildCiiXml`, seit 16.12.2026) | `xrechnung.test.ts` (Struktur, Abbildung, Steuergruppen) + CI-Job `e-rechnung`: KoSIT-Validator gegen den Beispielsatz aus `cli/generate-sample.ts` (Konsole: Mischsätze mit Z, Kleinunternehmer E, Reverse Charge AE, Storno, Leitweg-ID), je XRechnung und eingebettete `factur-x.xml`; Prüfbericht als Artefakt                                                                                                                                                                          |
| Korrekturbeleg für In-App-Rechnung        | `cancelInvoiceAction` + `xrechnung.ts`                                                    | `storno.test.ts` (negative Positionen) und `xrechnung.test.ts` (TypeCode 384/Vorgängerreferenz, Positionsumkehr bis tatsächliches CII); `archive.test.ts` erhält ausgestellte Altarchive unverändert. `rechnungsversand-db.test.tsx`: Versand, Storno, Abbruch, erneuter Storno und Mails beider Wege mit den echten Actions gegen PostgreSQL (Speicher und Anmeldung als Doubles); `zugferd-beleginhalt.test.ts`: PDF-Text gleich XML; `korrekturbeleg-db.test.tsx`: Portal und Auswertung |
| Berliner Leistungsdatum aus Zeiteinträgen | `billing/actions.ts` + `berlinCalendarDate`                                               | `billing/__tests__/actions.test.ts`: Sommer, Winter, beide Zeitumstellungen und Jahreswechsel bis zum CII-Datum, mit DB-Double                                                                                                                                                                                                                                                                                                                                                              |
| StBVV-Entwurf kann archiviert werden      | `stbvv/service.ts` + `archive.ts`                                                         | `archive.test.ts`: tatsächliche Übernahme und Archiv-Orchestrierung mit DB-/Storage-/PDF-Doubles; kein vollständiger Versand-E2E-Test                                                                                                                                                                                                                                                                                                                                                       |
| Leistungszeitraum/Befreiung/§ 13b         | `actions.ts`, `xrechnung.ts`, `zugferd.ts`                                                | `xrechnung.test.ts` für BG-14, Kategorie E/BT-120 und Kategorie AE; Action-Eingabevalidierung ist nicht als vollständig direkt abgedeckt auszuweisen                                                                                                                                                                                                                                                                                                                                        |
| Nicht darstellbare Zeichen benannt (C5)   | `zugferd.ts` (Vorabprüfung), `archive.ts`, Storno/Versand, Downloadrouten                 | `zugferd.test.ts` (Zeichen, Felder, höchstens zehn, jedes gezeichnete Feld, nur Gezeichnetes), `archive.test.ts` (unverpackt durchgereicht), `invoice-actions.test.ts` (Storno- und Versandmeldung), Routen-Tests (HTTP 422 `unsupported_text`)                                                                                                                                                                                                                                             |

## Bekannte Grenzen (dokumentiert, bewusst)

- `EXTERNAL` übernimmt die fachliche Rechnungserstellung nicht: TaxTronik
  archiviert und versendet das bereitgestellte PDF, erfasst aber keinen
  USt-Split und erzeugt keinen Korrekturbeleg. Korrekturen müssen zuerst im
  führenden Fremdsystem erstellt und anschließend dokumentiert werden.
- Für In-App-Rechnungen erzeugt Storno einen eigenen negativen
  Korrekturbeleg mit neuer Nummer, TypeCode 384 und Vorgängerreferenz. Eine
  tatsächliche Rückzahlung bereits bezahlter Rechnungen wird nicht automatisch
  ausgeführt; sie bleibt ein gesonderter Zahlungsvorgang.
- `INV-STORNO-REFERENCE-001` korrigiert die frühere Kombination von TypeCode
  381 mit negativen Beträgen entsprechend der [amtlichen Erläuterung zu
  Rechnungskorrekturen](https://e-rechnung-bund.de/faq/wie-sind-gutschriften-und-rechnungskorrekturen-anzugeben/).
  Dies betrifft neu erzeugte Belege. Bereits ausgestellte Archivfassungen werden
  nicht umgeschrieben; ihr etwaiger Korrekturbedarf ist im Einzelfall zu prüfen.
- Ohne erfassten Leistungszeitraum verwendet die E-Rechnung das
  Rechnungsdatum als Leistungsdatum. Das ist eine bewusste Eingabekonvention,
  keine Behauptung, jeder reale Leistungszeitraum entspreche diesem Datum.
- ZUGFeRD-PDFs betten nur Noto Sans Regular/Bold ein. Zeichen außerhalb dieser
  Schrift, etwa Emoji oder CJK, sperren Kontrollvorschau, Versand und Storno
  weiterhin (Produktentscheidung C5: abweisen, bis Bedarf besteht). `zugferd.ts`
  prüft vor dem Zeichnen alle gezeichneten Angaben; `UnsupportedInvoiceTextError`
  nennt bis zu zehn unterschiedliche Zeichen mit Unicode-Codepunkt und die
  betroffenen Felder (z. B. „Mandant – Name“, „Position 2 – Beschreibung“).
  Versand und Storno zeigen diese Meldung, die Downloadrouten antworten mit
  HTTP 422 `unsupported_text`. Zeichen werden nicht still ersetzt.

Seit iter86 entfallen: USt je Position (vorher nur Kopfsatz) und die
fehlende KoSIT-Prüfung — der CI-Job `e-rechnung` validiert jeden Lauf
gegen Schema + Schematron (inkl. BR-DE) der XRechnung 3.0.2.

## E-Rechnung aus dem taxone-Fachkern (seit 16.12.2026)

Seit dem 16.12.2026 schreibt der Generator von taxone die E-Rechnung der
In-App-Rechnungen: `buildCiiXml` aus `@taxone/core` (vendorte Kopie, siehe
[taxone-Fachkern](taxone.md), taxone TX1-ERE-002). Damit gibt es für XRechnung
und ZUGFeRD nur eine Implementierung; der frühere eigene Generator der Konsole
ist entfallen. taxone hat dafür die Kategorien Z und AE, einen Betreff (AAI) und
einen eigenen Text der Zahlungsbedingung ergänzt.

- `xrechnung.ts` bildet die gespeicherte Rechnung auf das Modell des
  Generators ab (`xrechnungInvoiceData`). Summen, Steuergruppen und Kategorien
  kommen unverändert aus `vat.ts` und der gespeicherten Rechnung.
- `zugferd.ts` zeichnet die PDF weiter selbst (Briefkopf, Logo, C5, lange
  Beschreibungen). Einbettung der XML und PDF/A-3b-Kennzeichnung kommen aus
  `@taxone/core/pdf` (`attachInvoiceXml`, `finalizePdfA`, TX1-ERE-003). Die PDF
  bettet wie bisher genau die XRechnung-XML ein.
- Der Reparaturpfad für Altbestände liest die eingebettete XML weiter mit
  `extractFacturXXml`. Der Leser von taxone (`readEmbeddedXml`) ist für fremde
  PDFs gebaut und meldet Unstimmigkeiten als „nichts gefunden“; für eigene,
  hashgeprüfte Archivfassungen, die laut scheitern müssen, passt er nicht.
  `zugferd.test.ts` prüft, dass beide dieselbe Datei finden.
- Geänderte Ausgabe gegenüber dem früheren eigenen Generator: Einzelpreis
  (BT-146) mit vier Nachkommastellen, Menge ohne überflüssige
  Nachkommastellen, Verwendungszweck (BT-83) mit der Rechnungsnummer,
  Kontoinhaber (BT-85) mit dem Namen aus den Kanzlei-Stammdaten statt des
  Banknamens, IBAN und BIC ohne Leerzeichen, im Korrekturbeleg keine
  Zahlungsbedingung und kein Verwendungszweck (TX1-STO-001). In XML 1.0
  unerlaubte Steuerzeichen (etwa aus Word kopiert) entfernt der Generator; der
  frühere schrieb sie unverändert und damit als ungültiges XML. Die PDF trägt
  die Kennung PDF/A-3b mit sRGB-Ausgabeprofil, Verfasser und Dokument-ID; Betreff
  und Stichwörter stehen nicht mehr im Info-Wörterbuch.
- Nachweise und offene Punkte: [Prüfbericht](../../reviews/2026-12-16-konsole-erechnung-elster-namen.md).
  Ein Beispielsatz ist mit dem KoSIT-Validator (CI-Job `e-rechnung`) und mit
  veraPDF (PDF/A-3b, nur lokal) geprüft, nicht jede mögliche Ausgabe.
- Bekannte Lücken, vorbestehend: Ohne Rechnungs-E-Mail des Mandanten fehlt
  BT-49, ohne USt-IdNr. der Kanzlei (nur Steuernummer) eine Kennung nach
  BR-CO-26. Der Validator lehnt die XRechnung dann ab. Die Detailseite nennt
  fehlende Angaben am Entwurf vor dem Versand (`einvoice-gaps.ts`); gesperrt wird
  der Versand deshalb nicht. Eine Leitweg-ID kennt
  der Generator (`XRechnungBuyer.reference`), die Mandantenstammdaten führen
  aber keine.
