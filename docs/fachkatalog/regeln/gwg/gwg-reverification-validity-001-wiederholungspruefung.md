---
id: GWG-REVERIFICATION-VALIDITY-001
title: Prüfungsablauf und relevante Änderungen lösen einen neuen Prüfzyklus aus
domain: gwg
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Geldwäscheprävention
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: implemented
  summary: >-
    TaxTronik befristet HIGH-Prüfungen auf 365 Tage und andere Stufen auf 1095
    Tage, warnt 90 und 30 Tage vor Ablauf und deaktiviert bei Ablauf ohne
    neueren gültigen Check. Änderungen definierter GwG-Stammdaten erzeugen einen
    neuen oder zurückgesetzten Entwurf und entwerten frühere Bestätigungen.
    Rein steuerliche Stammdaten sind hiervon ausgenommen; die v2-Prüfgrundlage
    enthält keine USt-ID.
sources:
  - kind: product_documentation
    citation: GwG-Pflichten und technische Umsetzung in TaxTronik
    path: docs/compliance/gwg.md
    checked_at: '2026-08-24'
    primary: true
  - kind: official_law
    citation: § 10 Abs. 1 Nr. 5 und Abs. 3a GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__10.html
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: § 11 Abs. 3 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__11.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
  - apps/web/src/components/gwg-submission-summary.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-model.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-status.tsx
  - apps/web/src/server/gwg/reverification.ts
  - apps/web/src/server/gwg/risk-score.ts
  - apps/web/src/server/gwg/review-snapshot.ts
  - apps/web/src/server/gwg/snapshot-normalize.ts
  - apps/web/src/server/gwg-onboarding/invite-draft-revision.ts
  - apps/web/src/server/tax-master-data/service.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/change-requests/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/actions.ts
  - apps/worker/src/jobs/gwg-expiry-check.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - apps/web/src/server/gwg/check-cycle.ts
  - apps/web/src/server/gwg/check-decisions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
  - packages/gwg/src/check-lifecycle.ts
  - packages/gwg/src/expiry.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx
  - apps/web/src/server/n8n/operations.ts
  - packages/db/src/portal-session-revocation.ts
  - packages/db/prisma/migrations/20261007100300_client_portal_session_revocation_pending/migration.sql
  - apps/web/src/server/clients/master-data.ts
  - apps/web/src/server/actions/country-iso.ts
  - apps/web/src/lib/countries.ts
  - apps/web/src/app/portal/(protected)/stammdaten/actions.ts
  - apps/web/src/server/gwg-onboarding/submission-master-data.ts
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/components/__tests__/gwg-submission-summary.test.tsx
  - apps/web/src/server/gwg/__tests__/reverification.test.ts
  - apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts
  - apps/web/src/server/gwg/__tests__/services-db.test.ts
  - apps/web/src/server/gwg/__tests__/review-snapshot.test.ts
  - apps/web/src/server/gwg/__tests__/snapshot-copy.test.ts
  - apps/web/src/server/gwg/__tests__/freigabe-gleichstand-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/risk-assessment-form.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/invite-draft-revision.test.ts
  - apps/web/src/server/tax-master-data/__tests__/service.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check-db.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/__tests__/actions.test.ts
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts
  - apps/web/src/server/n8n/__tests__/operations-db.test.ts
  - packages/gwg/src/__tests__/expiry.test.ts
  - packages/db/src/__tests__/portal-session-revocation-pending.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/laendercode-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/edit/__tests__/stammdaten-db.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/submission-master-data.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
related_rules:
  - GWG-ACTIVATION-GATE-001
  - GWG-IDENTIFICATION-EVIDENCE-001
  - GWG-RISK-REVIEW-001
  - GWG-RETENTION-DESTRUCTION-001
  - TAX-MASTER-DATA-001
tags:
  - wiederholungspruefung
  - ablauf
  - stammdaten
  - aktualisierung
---

# GWG-REVERIFICATION-VALIDITY-001 — Prüfungsablauf und relevante Änderungen lösen einen neuen Prüfzyklus aus

## Kurzfassung

TaxTronik versieht jede freigegebene GwG-Prüfung mit einer Produktgültigkeit:
365 Tage bei `HIGH`, sonst 1095 Tage. Der tägliche Worker warnt 90 und 30 Tage
vor Ablauf. Ist der Zeitpunkt erreicht und existiert kein neuerer gültiger
Prüfsnapshot, wird der alte Check `EXPIRED` und der Mandant deaktiviert.

Ändern sich definierte GwG-relevante Stammdaten, wird ebenfalls fail-closed ein
neuer Prüfzyklus erforderlich. Diese festen Zeiträume und Feldlisten sind eine
Produktpolicy und keine vollständige gesetzliche Definition eines angemessenen,
risikoorientierten Aktualisierungsabstands.

## Wann gilt die Regel?

Die Regel gilt nach jeder erfolgreichen Produktfreigabe und bei Änderungen an
Name, Mandantentyp, Straße, Postleitzahl, Ort oder Ländercode
über die Staff-Stammdatenmaske. Im Portal beantragte und von Staff übernommene
Änderungen an Name, Anschrift oder Land lösen dieselbe
Re-Verifikation aus.

USt-ID, Steuernummer, Finanzamt und die Auswahl einer Standard-Steuerverbindung
sind rein steuerliche Stammdaten. Ihre Änderung löst allein weder einen neuen
GwG-Zyklus noch die Entwertung einer Prüfung oder Einladung aus. Diese bewusste
Produktentscheidung ist keine Aussage, dass steuerliche Sachverhalte bei einer
individuellen Risikobeurteilung niemals relevant sein können.

Sie gilt außerdem für ausdrücklich gestartete neue Prüfzyklen und für neue
Self-Onboarding-Submits. Änderungen, die außerhalb dieser Pfade oder Felder
stattfinden, werden nicht automatisch erkannt.

## Benötigte Angaben

- Risikostufe der freigegebenen Prüfung
- Verifikationszeitpunkt und daraus berechnetes `validUntil`
- aktueller Zeitpunkt
- alle Prüfungen desselben Mandanten und deren Reihenfolge
- vor und nach der Änderung gespeicherte GwG-relevante Stammdaten
- Anlass des neuen Zyklus und Vorgänger-ID
- Gültigkeitsdaten vorhandener Identitätsdokumente
- zuständige Hauptbearbeiter, Berufsträger und Admin-/Partner-Fallbacks
- aktive Portal-Kontakte des Mandanten und ein noch offener Session-Widerruf
  aus einer früheren Deaktivierung

## Entscheidungslogik

| Wenn                                        | Dann                                                                                   | Begründung                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Risikostufe ist `HIGH`                      | Produktgültigkeit 365 Tage                                                             | Interne Produktpolicy                                                    |
| Risikostufe ist `LOW` oder `MEDIUM`         | Produktgültigkeit 1095 Tage                                                            | Interne Produktpolicy                                                    |
| Höchstens 90 Tage verbleiben                | Stufe-1-Warnung an Hauptbearbeiter, sonst Admin/Partner                                | Frühwarnung                                                              |
| Höchstens 30 Tage verbleiben                | Stufe-2-Warnung an Hauptbearbeiter und Berufsträger, sonst Fallback                    | Eskalation                                                               |
| `validUntil` ist erreicht                   | Check auf `EXPIRED`; ohne neueren gültigen Check Mandant deaktivieren                  | Freigabe nicht über Ablauf hinaus verwenden                              |
| Neuerer gültiger `VERIFIED`-Check existiert | Nur alten Check terminalisieren; Mandant aktiv lassen                                  | Aktuelle Freigabe trägt weiter                                           |
| Definiertes GwG-Stammdatum ändert sich      | Gültige Checks entwerten, Mandant deaktivieren und bearbeitbaren Entwurf bereitstellen | Grundlage hat sich geändert                                              |
| Nur Leerraum oder Schreibweise weicht ab    | Keine Änderung; Prüfung und Freigabe bleiben                                           | Die identifizierte Angabe ist dieselbe                                   |
| Nur steuerliche Stammdaten ändern sich      | Steuerdaten separat auditieren; GwG-Status und Freigabe unverändert lassen             | Eigener Steuerdatenbereich                                               |
| Alter Snapshot wird kopiert                 | Nur Arbeitsdaten übernehmen; Risiko und Identitätsbestätigungen nicht übernehmen       | Neue Prüfung muss eigenständig bestätigt werden                          |
| Ausweis läuft innerhalb von 60 Tagen ab     | Staff warnen; bei aktivem Mandanten idempotente Anforderung je Ausweis vorbereiten     | Dokumentaktualisierung                                                   |
| Mandat ist beendet oder anonymisiert        | Check bei Ablauf auf `EXPIRED`; keine Warnungen, Hinweise oder Anforderungen           | Keine Wiederholungsprüfung ohne Mandat                                   |
| Letzte Prüfung ist vernichtet               | Neuer Zyklus ohne übernommene Angaben; der Status der vernichteten zählt nicht         | Vernichtete Aufzeichnungen tragen nichts (GWG-RETENTION-DESTRUCTION-001) |

## Ausnahmen und Grenzfälle

- Das Ausweis-Ablaufdatum gilt einschließlich des Berliner Kalendertags; erst
  danach wird es als abgelaufen behandelt.
- Ein alter Check darf beim Ablauf nicht deaktivieren, wenn ein neuerer
  gültiger Check vorhanden ist.
- Ein nicht gespeichertes Land zeigen Kanzlei- und Portalformular leer an. Das
  unveränderte Speichern löst deshalb nichts aus; das Eintragen eines Landes ist
  eine Änderung.
- Ländercodes werden vor Vergleich und Speichern vereinheitlicht („ de“ und „DE“
  sind gleich) und müssen in der Länderliste stehen. Ein vor dieser Prüfung
  gestellter Portal-Antrag mit unbekanntem Code lässt sich nur ablehnen.
- Scheitert nach der Deaktivierung der Widerruf bestehender Portal-Sessions,
  etwa weil Redis nicht erreichbar ist, oder bricht der Lauf davor ab, bleibt
  ein Widerrufsmarker am Mandanten stehen. Der Lauf schlägt fehl; seine
  Wiederholung und jeder spätere Lauf holen den Widerruf vor allen anderen
  Schritten nach. Bis dahin weist das Portal Sessions des deaktivierten
  Mandanten bei jedem Request ab.
- Für ein beendetes (`mandateEndedAt`) oder anonymisiertes (`anonymizedAt`)
  Mandat setzt der Worker den Check bei Ablauf weiterhin auf `EXPIRED`. Die 90-
  und 30-Tage-Warnungen, der Ablaufhinweis, die Ausweiswarnung samt Anforderung,
  der Eintrag in der Dashboard-Kachel und die Lieferung an n8n („ablaufende
  GwG-Prüfungen“) entfallen. Nach einer Wiederaufnahme gelten sie wieder.
- Zu den kopierten Personendaten gehören auch Geburtsdaten, Wohnsitz,
  Staatsangehörigkeit und PEP-Angabe einer Vertretung. Ist der Mandant inzwischen eine
  natürliche Person, werden Vertretungen nicht übernommen
  (GWG-REPRESENTATIVE-AUTHORITY-001).
- Ein neuer Zyklus kopiert Struktur- und Personendaten als Arbeitshilfe, aber
  keine Risikobewertung oder bestätigte Identitätszuordnung.
- Ein verworfener oder paralleler Prüfzyklus wird durch mandantenbezogene
  Advisory Locks und Status-CAS abgesichert.
- Änderungen wirtschaftlich Berechtigter oder Vertreter innerhalb des
  GwG-Moduls entwerten die jeweils betroffenen Nachweise; externe Änderungen
  an Eigentumsverhältnissen erkennt das Produkt nicht von selbst.

## Beispiele

### Normalfall

Eine `MEDIUM`-Prüfung wird am 1. September 2026 freigegeben. TaxTronik speichert
eine Gültigkeit von exakt 1095 Tagen. Der Worker warnt innerhalb der letzten 90
und 30 Tage. Vor Ablauf wird ein neuer Check verifiziert; der alte läuft später
aus, ohne den Mandanten zu deaktivieren.

### Grenzfall

Der Sitzstaat eines aktiven Mandanten wird geändert. TaxTronik entwertet den
alten `VERIFIED`-Snapshot, deaktiviert den Mandanten und legt einen neuen
Entwurf mit kopierter Arbeitsgrundlage an. Frühere Ausweisbestätigungen und der
Risikoscore werden nicht als aktuelle Entscheidung übernommen.

## Umsetzung in TaxTronik

Die Staff-Einzelprüfung trennt den gespeicherten historischen Status von der aktuellen Nutzbarkeit. Sobald der gespeicherte Gültigkeitszeitpunkt erreicht ist (`validUntil <= jetzt`), werden auch vor dem nächsten Worker-Lauf ein Ablaufhinweis statt des grünen Freigabebanners und kein Onboarding-Fortsetzungslink angezeigt. Kopfstatus, Fortschritt und Statusbereich verwenden denselben beim Rendern ermittelten Zeitpunkt. Gespeicherter Status, Prüfsnapshot und serverseitige Aktivierungsgates bleiben unverändert.

`riskValidForDays` ist die gemeinsame Quelle für 365 beziehungsweise 1095
Tage. Die Verifizierungs-Action speichert `validUntil`; der Worker gruppiert
Warnungen in 90-, 30- und Ablaufstufe, auditiert Statuswechsel und berücksichtigt
neuere gültige Checks. Er überwacht zusätzlich Ausweisabläufe und erzeugt
idempotente Dokumentanforderungen nur für aktive Mandanten.

Vorder- und Rückseite in zwei Dateien sind ein Ausweis mit gemeinsamer
`documentSetId` (GWG-IDENTIFICATION-EVIDENCE-001): Je Satz entstehen eine
Anforderung und ein Hinweis je Empfänger, verknüpft mit der zuerst angelegten
Zeile. Eine offene Anforderung an der anderen Seite zählt, auch beim
Wiederöffnen einer früheren. Bis zum 26. Dezember 2026 entstand beides je Datei.
Offene Hinweise an der anderen Seite schließt der nächste Lauf; doppelt
angelegte offene Anforderungen bleiben bestehen und sind von der Kanzlei zu
schließen.

Statuswechsel, Deaktivierung, Audit und Ablaufhinweis stehen in derselben
Transaktion: Bricht der Lauf ab, bleibt entweder alles offen oder der Hinweis
ist gespeichert. Zuvor ging er verloren, weil die Wiederholung den abgelaufenen
Check nicht mehr fand. Ein Fehler an einem Check, einem Ausweis oder einer
Kanzlei hält die übrigen nicht auf; der Lauf endet danach als Fehler und wird
wiederholt.

Deaktiviert der Worker einen Mandanten, widerruft er nach dem Commit die
Portal-Sessions aller aktiven Kontakte (Redis, monoton und fail-closed). In
derselben Transaktion wie die Deaktivierung setzt er
`client.portal_session_revocation_pending_at`; erst ein bestätigter Widerruf
löscht diesen Marker, und zwar nur, solange er noch den gelesenen Wert trägt.
Offene Marker arbeitet jeder Lauf zuerst ab, auch für Tenants ohne Admin oder
Partner. Ein nicht bestätigter Widerruf lässt den Lauf nach allen Tenants
scheitern, damit die automatische Wiederholung ihn nachholt; vorher fand die
Wiederholung den abgelaufenen Check nicht mehr als Kandidaten und widerrief
nicht erneut. Ein nachgeholter Widerruf erfasst alle bis zu seinem Zeitpunkt
ausgestellten Sessions: Wer sich nach einer zwischenzeitlichen Reaktivierung
neu angemeldet hat, muss sich einmal erneut anmelden.

`requireGwgReverificationTx` serialisiert den Mandanten-Lifecycle, setzt
gültige Checks auf `EXPIRED`, deaktiviert den Mandanten und erstellt oder
reaktiviert einen `DRAFT`. Vorgängerbezug und Änderungsanlass bleiben erhalten;
übernommene persönliche Arbeitsdaten verlieren ihre Bestätigung.

Die technische Umstellung auf Hashversion 2 entfernt die USt-ID aus Review-
und Einladungsprojektionen und bindet gespeicherte Ausweisausschnitte ein.
Historische Freigaben, Prüfungen und Audit-Hashes werden nicht umgeschrieben.
Bereits eingereichte `IN_REVIEW`-Prüfungen behalten ihren Status und ihre
Einreichungsdaten: da kein Einreichungshash gespeichert war, besteht keine
zu migrierende Hashinvariante. Ein altes Entscheidungsformular wird abgewiesen;
nach Neuladen muss der Berufsträger den neu angezeigten v2-Snapshot ausdrücklich
bestätigen. Der Freigabenachweis speichert Hash und Version gemeinsam.

Seit Hashversion 3 gehören die allgemeinen Angaben der Vertretungen (Geburtsdaten,
Wohnsitz, Staatsangehörigkeit, PEP-Angabe) zum Review-Snapshot und zur Bindung der
Einladung an einen Entwurf. Für Entscheidungsformulare gilt dasselbe wie bei
Version 2: Nach dem Neuladen bestätigt der Berufsträger den v3-Snapshot. Ein
Abgleich nach GWG-SCREENING-001, der an den v2-Stand einer laufenden Einreichung
gebunden ist, ist zu wiederholen. Offene Einladungen mit v2-Bindung bleiben gültig;
der Server prüft sie weiter gegen die v2-Projektion.

Alte offene Einladungen mit v1-Bindung werden dagegen sichtbar widerrufen,
nicht neu gebunden. Eine SQL-Migrationsmarkierung hält betroffene IDs und den
tatsächlichen Umstellungszeitpunkt fest. Der idempotente Nachweislauf
`migrate-invite-v2-audit.ts --apply` ergänzt anschließend wahrheitsgemäße
SYSTEM-Ereignisse über die reguläre Hashkette; er legt offen, dass diese nach
dem SQL-Schritt erfasst wurden. Der Rollout stoppt alte Writer und führt den
Nachweislauf vor Wiederöffnung durch. Es werden keine E-Mails automatisch
erneut versandt.

## Bekannte Abweichungen und Grenzen

Innerhalb der beschriebenen Produktpolicy ist eine technische Grenze bekannt:
Bleibt der Session-Widerruf auch in allen automatischen Wiederholungen
unbestätigt, holt ihn erst der nächste tägliche Lauf nach. Wird der Mandant
vorher wieder aktiviert, gelten vor der Deaktivierung ausgestellte, noch nicht
abgelaufene Portal-Sessions (höchstens 24 Stunden ab Anmeldung) bis dahin
wieder. Die Policy deckt die gesetzliche laufende Überwachung jedoch nicht
vollständig ab:

- 365 und 1095 Tage sind feste Dauern, keine im Gesetz vorgegebenen
  Kalenderfristen und keine dynamische Einzelfallentscheidung.
- Die überwachte Feldliste ist abschließend; Änderungen außerhalb der
  vorgesehenen Staff-/Portalpfade werden nicht erkannt.
- Transaktionen, Geschäftstätigkeit, Mittelherkunft, PEP-Status und externe
  Registeränderungen werden nicht kontinuierlich automatisiert überwacht.
- `validUntil` wird als genauer Zeitpunkt aus 24-Stunden-Tagen berechnet, nicht
  als Ende eines fachlich bestimmten Kalendertags.
- Die Kanzlei muss den angemessenen Prüfungsabstand und anlassbezogene Kontrollen
  organisatorisch festlegen.

Bis zum 22. Dezember 2026 zeigte das Formular der Kanzlei bei fehlendem Land „DE“
an. Das unveränderte Speichern galt dadurch als Länderwechsel, entwertete die
Prüfung und deaktivierte den Mandanten; dasselbe geschah bei „de“ statt „DE“,
auch über einen Portal-Antrag. Klein geschriebene Altwerte werden nicht gesammelt
umgeschrieben, weil Prüf- und Einladungsnachweise den gespeicherten Wert binden.
Das nächste Speichern vereinheitlicht sie ohne neue Prüfung.

## Fachliche Prüffragen

- Sind die festen Intervalle je Risikostufe angemessen oder braucht es weitere
  Stufen und Einzelfalltermine?
- Welche Stammdaten- und externen Ereignisse müssen zwingend einen neuen Zyklus
  auslösen?
- Soll die Gültigkeit als Kalenderdatum statt als genauer Zeitstempel geführt
  werden?
- Welche laufende Transaktions- und Registerüberwachung erfolgt außerhalb des
  Produkts?

## Technische Nachweise

`page-render.test.tsx`: Der gerenderte Seitentest prüft einen gültigen VERIFIED-Check sowie genau erreichten und bereits überschrittenen Gültigkeitszeitpunkt einschließlich Kopfstatus und fehlendem Fortsetzungslink.

Reverifikations-Tests belegen Lifecycle-Lock, Entwertung, Deaktivierung,
Vorgängerlinie und das Kopieren ohne Bestätigungen. Worker-Tests prüfen
90-/30-Tage-Stufen, Ablauf, neueren Check, Ausweisdatum und idempotente
Anforderungen, gegen PostgreSQL auch für einen Ausweis aus zwei Dateien. Diese Tests bestätigen die Produktpolicy, nicht die fachliche
Angemessenheit des Zeitabstands.

Für den Session-Widerruf belegen die Worker-Tests den Marker aus der
Deaktivierungs-Transaktion, das Löschen erst nach bestätigtem Widerruf, das
Scheitern des Laufs und das Nachholen vor allen anderen Schritten in der
Wiederholung, auch für Tenants ohne Admin/Partner und nach einem Fehler beim
Löschen. `portal-session-revocation-pending.test.ts` prüft gegen PostgreSQL
als Worker-Rolle das Setzen in der Transaktion, das Compare-and-Set beim
Löschen, die Tenant-Bindung und das unveränderte `updated_at`.

`gwg-expiry-mandate-end-db.test.ts` prüft gegen PostgreSQL den Ablauf ohne
Hinweise und Anforderungen bei beendetem und anonymisiertem Mandat sowie den
gespeicherten Ablaufhinweis nach einem Abbruch hinter dem Statuswechsel.
`gwg-expiring-widget-db.test.ts` prüft dieselbe Abgrenzung in der
Dashboard-Kachel, `operations-db.test.ts` in der Abfrage für n8n.

Zusätzliche Regressionen belegen die USt-ID-unabhängigen v2-Hashes, die Bindung
geänderter Dokumentansichten und das Speichern rein steuerlicher Änderungen
ohne GwG-Statuswechsel. `snapshot-copy.test.ts` und `freigabe-gleichstand-db.test.ts`
belegen die Übernahme aller Angaben einer Vertretung in den neuen Zyklus,
`review-snapshot.test.ts` ihre Bindung im v3-Hash und `invite-draft-revision.test.ts`
die weitere Gültigkeit von v2-Einladungen. Sie ersetzen keine fachliche Prüfung des neuen
Prüfumfangs durch einen Berufsträger.

`laendercode-db.test.tsx` belegt gegen PostgreSQL mit den echten Formularen und
Actions: unverändertes Speichern ohne Land, „de“/„DE“ über Kanzlei und Portal ohne
neue Prüfung, „at“ vom Antrag bis zum gespeicherten „AT“ mit neuer Prüfung.
