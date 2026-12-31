---
id: GWG-SELF-ONBOARDING-001
title: Mandantendaten per gebundener Einladung nur als Prüfentwurf einreichen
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
    Der öffentliche Wizard bindet Uploads und Submit an eine gültige Einladung
    und einen unveränderten Mandanten- oder Entwurfsstand, validiert Personen-
    und Dokumentreferenzen und persistiert Einreichung, Snapshot, Audit und
    Einwilligung atomar. Die Einreichung aktiviert den Mandanten nicht und ist
    keine fachliche GwG-Freigabe. Der Gast nennt der Datenbank nur den Hash
    seines Tokens; Einladung, Kanzlei und Mandant bestimmt sie selbst.
sources:
  - kind: product_documentation
    citation: GwG-Pflichten und technische Umsetzung in TaxTronik
    path: docs/compliance/gwg.md
    checked_at: '2026-08-24'
    primary: true
  - kind: product_documentation
    citation: Anwenderdokumentation — erster Mandant und GwG-Onboarding
    path: docs/anwenderdoku/erste-schritte.md
    checked_at: '2026-08-24'
    primary: false
  - kind: official_law
    citation: §§ 10 bis 12 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/BJNR182210017.html
    checked_at: '2026-08-24'
    primary: false
code_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-data.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-invitation.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-model.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/natural-client-general.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/identity-assisted-note.tsx
  - apps/web/src/lib/domain-labels.ts
  - apps/web/src/app/gwg-onboarding/wizard-steps.tsx
  - apps/web/src/app/gwg-onboarding/person-steps.tsx
  - apps/web/src/app/gwg-onboarding/wizard-shared.tsx
  - apps/web/src/app/gwg-onboarding/wizard.tsx
  - apps/web/src/app/gwg-onboarding/wizard-uploads.ts
  - apps/web/src/app/gwg-onboarding/draft-sync.tsx
  - apps/web/src/app/gwg-onboarding/page.tsx
  - apps/web/src/server/gwg-onboarding/draft.ts
  - apps/web/src/server/gwg-onboarding/invite-lifecycle.ts
  - apps/web/src/server/gwg/open-invites.ts
  - apps/web/src/server/gwg-onboarding/owner-submission.ts
  - apps/web/src/server/gwg-onboarding/representative-submission.ts
  - apps/web/src/server/gwg-onboarding/service.ts
  - apps/web/src/server/gwg-onboarding/submission-master-data.ts
  - apps/web/src/server/gwg-onboarding/wizard-validation.ts
  - apps/web/src/server/clients/master-data.ts
  - apps/web/src/server/gwg-onboarding/migrate-invite-v2-audit.ts
  - apps/web/src/server/gwg-onboarding/manual-capture.ts
  - apps/web/src/server/gwg-onboarding/invitee.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/invite-section.tsx
  - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
  - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/gwg-step-forms.tsx
  - apps/web/src/server/gwg-onboarding/invite-identity.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
  - apps/web/src/lib/gwg/identity-viewport.ts
  - apps/web/src/app/gwg-onboarding/actions.ts
  - apps/web/src/server/gwg-onboarding/invite-binding.ts
  - apps/web/src/server/gwg-onboarding/invite-availability.ts
  - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/page.tsx
  - apps/web/src/server/gwg-onboarding/submission-validation.ts
  - apps/web/src/server/gwg-onboarding/ownership-share.ts
  - apps/web/src/server/gwg-onboarding/residence.ts
  - apps/web/src/server/gwg/snapshot-normalize.ts
  - apps/web/src/server/auth/token-hash.ts
  - apps/worker/src/jobs/upload-abschluss.ts
  - apps/web/src/lib/text-limits.ts
  - apps/web/src/server/gwg/reverification.ts
  - packages/db/prisma/migrations/20260801004100_onboarding_gwg_review_workflow/migration.sql
  - packages/db/prisma/migrations/20260819000000_gwg_onboarding_document_discard/migration.sql
  - packages/db/prisma/migrations/20261022190000_gwg_identity_assisted_fields/migration.sql
  - packages/db/prisma/migrations/20261022200000_gwg_onboarding_draft/migration.sql
  - packages/db/prisma/migrations/20261022203601_gwg_onboarding_draft_drop_on_invite_closed/migration.sql
  - packages/db/prisma/migrations/20261222112001_gwg_failed_upload_discard/migration.sql
  - packages/db/prisma/sql/functions/app.gwg_onboarding_draft_drop_on_invite_closed().sql
  - packages/db/prisma/sql/policies/gwg_onboarding_draft.gwg_onboarding_draft_staff_system.sql
  - packages/db/prisma/sql/triggers/gwg_onboarding_invite.gwg_onboarding_draft_drop_on_invite_closed.sql
  - packages/db/prisma/schema.prisma
  - packages/gwg/src/check-lifecycle.ts
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228150100_gwg_folgen_verborgene_zeilen/migration.sql
  - apps/web/src/server/gwg-onboarding/submission-transaction.ts
  - apps/web/src/server/gwg-onboarding/guest-files.ts
  - apps/web/src/server/gwg/identity-source.ts
  - packages/db/src/tenant-context.ts
  - packages/db/src/testing/portalrechte.ts
  - packages/db/prisma/migrations/20261231210000_gwg_einladung_bindung/migration.sql
  - packages/db/prisma/migrations/20261231210200_gwg_gast_einladung/migration.sql
  - packages/db/prisma/migrations/20261231210300_gwg_gast_dateien/migration.sql
  - packages/db/prisma/migrations/20261231210400_gwg_gast_einreichung/migration.sql
  - packages/db/prisma/sql/functions/app.gwg_guest_open().sql
  - packages/db/prisma/sql/functions/app.gwg_guest_draft_save(int4,jsonb).sql
  - packages/db/prisma/sql/functions/app.gwg_guest_submit(jsonb,inet,text).sql
  - packages/db/prisma/sql/functions/app.gwg_guest_apply_submission(public.gwg_onboarding_invite,jsonb,inet,text).sql
  - packages/db/prisma/sql/functions/app.gwg_invite_check_revision(uuid,text).sql
  - apps/web/src/server/gwg-onboarding/invite-uploads.ts
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/app/staff/(protected)/__tests__/abgelehnte-aktionen.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/owner-submission.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/representative-submission.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/service.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/wizard-validation.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-lifecycle.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/submission-master-data.test.ts
  - apps/web/src/server/gwg/__tests__/lifecycle-lock-call-sites.test.ts
  - apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-forms.test.tsx
  - apps/web/src/app/gwg-onboarding/__tests__/identity-source.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/manual-capture.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/invite-actions-access.test.ts
  - apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/onboarding-page.test.tsx
  - apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/invite-binding.test.ts
  - apps/web/src/server/onboarding/__tests__/completion-action.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-identity.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/submission-validation.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/bound-draft-submit.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/actions-expiry.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/wizard-flow.test.tsx
  - apps/web/src/server/gwg-onboarding/__tests__/wizard-person-issues.test.ts
  - apps/web/src/lib/__tests__/gwg-invite-status.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/draft-sync.test.tsx
  - apps/web/src/app/gwg-onboarding/__tests__/draft-action.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/draft.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/ownership-share.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/residence.test.ts
  - apps/web/src/app/gwg-onboarding/__tests__/einladung-db.test.ts
  - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
  - packages/db/src/__tests__/gwg-onboarding-draft.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/submission-transaction.test.ts
  - apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/invite-uploads.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/einladung-bindung-db.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/gast-gleichstand-db.test.ts
  - packages/db/src/__tests__/gwg-gastzugang.test.ts
  - packages/db/src/__tests__/gwg-gast-dateien.test.ts
  - packages/db/src/__tests__/gwg-gasteinreichung.test.ts
  - packages/db/src/__tests__/gwg-gast-ausweise.test.ts
  - apps/web/src/server/gwg-onboarding/__tests__/gast-upload.ts
  - apps/web/src/app/gwg-onboarding/__tests__/gast-datenbank.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
  - docs/anwenderdoku/erste-schritte.md
related_rules:
  - GWG-OCR-ASSIST-001
  - GWG-ACTIVATION-GATE-001
  - GWG-IDENTIFICATION-EVIDENCE-001
  - GWG-REPRESENTATIVE-AUTHORITY-001
  - GWG-BENEFICIAL-OWNERS-001
  - GWG-RISK-REVIEW-001
tags:
  - self-onboarding
  - einladung
  - submit
  - upload
---

# GWG-SELF-ONBOARDING-001 — Mandantendaten per gebundener Einladung nur als Prüfentwurf einreichen

## Kurzfassung

Der öffentliche GwG-Wizard erlaubt einer eingeladenen Person, Stammdaten,
wirtschaftlich Berechtigte, Vertreter, Identitätsbelege und Zusatzunterlagen
ohne Portal-Konto zu übermitteln. Jeder Schreibzugriff ist an den geheimen,
noch gültigen Link, den Mandanten und einen bei Einladungsausgabe gebundenen
Ausgangsstand gekoppelt.

Ein erfolgreicher Submit erzeugt oder aktualisiert ausschließlich einen
bearbeitbaren Prüfsnapshot. Er setzt weder `VERIFIED` noch `allowActive`; die
fachliche Prüfung und Freigabe bleiben bei Kanzleimitarbeitern und dem
zugeordneten Berufsträger.

## Wann gilt die Regel?

Die Regel gilt für den öffentlichen Pfad `/gwg-onboarding` von der
Einladungsausgabe bis zum einmaligen Submit. Eine ungebundene Einladung ist nur
vor der ersten GwG-Prüfung zulässig. Existiert bereits ein Entwurf, wird die
Einladung kryptografisch an genau dessen Revision gebunden.

Nach Ablauf, Widerruf, Ablösung durch eine neuere Einladung oder erfolgreichem
Submit sind weitere Uploads und erneute Einreichungen über denselben Link nicht
zulässig.

## Benötigte Angaben

- geheimer Einladungstoken und serverseitiger Token-Hash
- Tenant, Mandant und Mandantentyp der Einladung
- Ablaufzeit, Status und gegebenenfalls gebundene Entwurfsrevision
- Stammdaten des Mandanten
- wirtschaftlich Berechtigte und Vertreter einschließlich lokaler stabiler IDs
- invitegebundene Dokument-IDs und deren Zweckzuordnung
- Rechtsträgererklärung und Zusatznachweise
- angezeigte Datenschutzhinweise, Auswahl, Revisionshash und bestätigender Name
- IP-Adresse und User-Agent, soweit technisch verfügbar

## Entscheidungslogik

| Wenn                                                                         | Dann                                                                                                            | Begründung                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Token fehlt, ist falsch, abgelaufen, widerrufen oder bereits verbraucht      | Generische Ablehnung; keine Datenänderung                                                                       | Geheimnis- und Replay-Schutz                             |
| Einladung ist an einen veränderten oder nicht mehr neuesten Entwurf gebunden | Submit fail-closed ablehnen                                                                                     | Parallele Staff-Änderung darf nicht überschrieben werden |
| Mandat ist beendet oder anonymisiert                                         | Keine Einladung ausstellen; offene Einladungen widerrufen; Laden, Zwischenspeichern, Upload und Submit ablehnen | Kein Onboarding ohne laufendes Mandat                    |
| Datenschutzangaben der Kanzlei sind unvollständig                            | Keine Einladung ausstellen; Formular bleibt für bestehende Einladungen gesperrt                                 | Mandant stünde vor einem gesperrten Formular             |
| Anteil ist keine eindeutige Prozentangabe („1/3“, Betrag, Umschreibung)      | Im Wortlaut an der Person speichern und der Kanzlei zeigen; keinen Prozentwert ableiten                         | Kein geratener Anteil                                    |
| Angabe ist länger als zulässig                                               | Nicht speichern; Person, Feld und Höchstlänge nennen                                                            | Keine stille Kürzung                                     |
| Dokument wurde nicht über diese Einladung hochgeladen                        | Referenz ablehnen                                                                                               | Mandanten- und Einladungsscope                           |
| Dokument ist mehreren Personen oder Zwecken zugeordnet                       | Submit ablehnen                                                                                                 | Eindeutige Nachweiszuordnung                             |
| Pflichtangaben oder erforderliche Ausweisseiten fehlen                       | Submit ablehnen                                                                                                 | Unvollständiger Prüfentwurf                              |
| Noch nicht eingereichter Upload wird bewusst verworfen                       | Exakte Objektversion und DB-Verknüpfung kontrolliert entfernen                                                  | Mandant darf Vorab-Fehler korrigieren                    |
| Zwischenstand baut nicht auf der zuletzt gelesenen Revision auf              | Nicht speichern; Wizard bietet Neuladen an                                                                      | Zwei Geräte überschreiben sich nicht still               |
| Einreichung baut nicht auf dem aktuellen Zwischenstand auf                   | Nicht einreichen; Einladung und Zwischenstand behalten; Wizard bietet Neuladen an                               | Neuere Angaben eines anderen Geräts gehen nicht verloren |
| Derselbe Inhalt wird nach verlorener Antwort erneut gespeichert              | Erfolg mit der aktuellen Revision melden                                                                        | Eigener Stand ist keine fremde Änderung                  |
| Alle Prüfungen bestehen                                                      | Einladung einmalig claimen und alle Phasen in einer Transaktion ausführen                                       | Atomarer Submit                                          |
| Submit erfolgreich                                                           | Daten als `DRAFT` speichern, Risiko zurücksetzen, Audit/Einwilligung persistieren und Staff benachrichtigen     | Noch keine fachliche Entscheidung                        |

## Ausnahmen und Grenzfälle

- Bei einem verlorenen Commit-Acknowledgement rekonstruiert der Uploadpfad den
  persistenten Stand, statt einen bereits gebundenen Beleg zu löschen.
- Schlägt nur der interne Hinweis an die Kanzlei fehl, bleibt die Einreichung
  bestehen.
- Eine Person mit Doppelrolle als Vertreter und wirtschaftlich Berechtigter
  verwendet eine explizite lokale ID-Verknüpfung; der Name allein genügt nicht.
- Der Transparenzregisterauszug ist im Mandantenwizard bewusst kein Pflichtfeld;
  die Kanzlei muss ihn vor der finalen Freigabe beschaffen, soweit erforderlich.
- Die anonyme Einreichung ordnet dem Audit keinen authentifizierten
  Portal-Kontakt zu. Token, IP/User-Agent und eingegebener Name ersetzen keine
  verlässliche Personenidentität.
- Die verpflichtende Datenschutzanzeige ist ein eigener Rechtsbereich und
  keine GwG-Freigabe.

## Beispiele

### Normalfall

Eine GmbH erhält eine an ihren aktuellen Entwurf gebundene Einladung. Die
eingeladene Person ergänzt zwei wirtschaftlich Berechtigte, eine Vertreterin
und die zugehörigen Belege. Der Submit claimt die Einladung einmalig, speichert
alles atomar als Entwurf und benachrichtigt die Kanzlei. Der Mandant bleibt
inaktiv.

### Grenzfall

Während die Einladung offen ist, ändert ein Mitarbeiter denselben Entwurf.
Beim Submit stimmt der gebundene Revisionshash nicht mehr. TaxTronik lehnt die
Einreichung ab und überschreibt weder Personen noch Dokumentzuordnungen.

## Umsetzung in TaxTronik

Im Schritt Stammdaten haben Straße und Länderauswahl jeweils eine eigene
Zeile. Postleitzahl und Ort teilen sich die verfügbare Breite. Die Auswahl
übermittelt weiterhin den ISO-Ländercode. Der Server nimmt nur Codes der
Länderliste an und speichert sie in Großbuchstaben. Eine deutsche Postleitzahl
muss fünf Ziffern haben, wie in Akte, Mandantenanlage und Portal; das prüfen
Wizard und Server. Ein Name nur aus Leerzeichen gilt als fehlend.

Die Staff-Einladung ist ein eigener Darstellungsabschnitt mit unveränderten Statussperren und vorhandenen Kontakten/Einladungen. Die Seite verwendet direkt die tatsächlich sichtbaren Angaben der jüngsten Einladung; ein zuvor nur für eine ungenutzte Zusammenfassungsprojektion ausgeführter zusätzlicher Dokumentabruf entfällt.

Die Kanzleiansicht zeigt den wirksamen Status einer Einladung: Eine offene
Einladung, deren Gültigkeit abgelaufen ist, erscheint als „Abgelaufen“, zählt
nicht mehr als offen und bietet kein Zurückziehen mehr an – auch wenn der Link
nie wieder aufgerufen wurde und der gespeicherte Status deshalb noch auf
„Versendet“ oder „In Bearbeitung“ steht. Daten werden dabei nicht gelöscht.
Lehnt der Server das Zurückziehen ab oder bleibt seine Antwort aus, nennt die
Ansicht den Grund: Der Link kann dann weiter gelten.

Reicht eine natürliche Person ihre Selbstauskunft ein, sieht die Kanzlei die Angaben je
Person unter „Allgemeine Angaben“, auch Anteil, PEP-Status und die aus dem Ausweis
übernommenen Felder. Geburtsdatum, Geburtsort, Staatsangehörigkeit und PEP-Status kann
die Kanzlei dort nicht eintragen; eine Korrektur braucht eine erneute Selbstauskunft
(GWG-IDENTIFICATION-EVIDENCE-001). Eine Person kann dort auch von der Kanzlei stammen,
etwa nach einem Wechsel der Mandantenart. Die Ansicht heißt deshalb „Erfasste
Personenangaben“ und nennt die Selbstauskunft nur bei einem Anteil im Wortlaut als Herkunft.

Ist das Mandat beendet oder die Prüfung inzwischen eingereicht oder abgeschlossen, wird
keine Einladung versendet. Die GwG-Seite versendet auch dann keine, wenn der Entwurf
gewechselt hat; die Mandatsanlage bindet die Einladung an den aktuellen Entwurf. Die Ansicht
nennt den Grund und lädt den aktuellen Stand nach. Verschwindet dabei das Formular, steht
der Grund darüber.

Eine Einladung gibt es nur, solange der Mandant noch keine Prüfung hat oder die jüngste ein
offener, nicht vernichteter Entwurf ist. Server, Mandatsanlage und GwG-Seite fragen dafür
dieselbe Regel (`invite-availability.ts`). Dazu müssen die Datenschutzangaben der Kanzlei
(verantwortliche Stelle, Aufsichtsbehörde, Kontakt) vollständig sein: Ohne sie sperrt sich das
Formular, und der Mandant erfuhr es erst nach dem Öffnen des Links. Ist die Regel nicht erfüllt, zeigen beide Seiten statt
des Formulars den Grund und den nächsten Schritt. Einladungen einer vernichteten Prüfung
erscheinen nicht mehr. Bis zur Behebung vom 23.12.2026 bot die Mandatsanlage das Formular
auch bei eingereichter, abgelehnter, abgelaufener oder vernichteter Prüfung und nach dem Ende
des Mandats an, und das Senden schlug fehl. Die GwG-Seite bot beim Neustart einer Prüfung an, die Angaben direkt beim
Mandanten anzufordern, auch wenn das Mandat beendet war: Der Neustart gelang, die Einladung
nicht.

Das Formular zeigt je Person ihren aktuellen Ausweis, bei einer natürlichen Person als
Mandant auch den ihm selbst zugeordneten (GWG-IDENTIFICATION-EVIDENCE-001). Abgelöste
Nachweise zeigt es nicht, und der Server nimmt sie nicht mehr an. Hat eine Person in beiden
Rollen zusammen mehrere aktuelle Ausweise oder ein Ausweis mehr als zwei Dateien, wird keine
Einladung ausgestellt; die Seiten nennen den Grund. Im ersten Fall legt die Kanzlei zuerst
einen Ausweis als aktuell fest, im zweiten entfernt sie die Zuordnung der überzähligen Datei.
Bis zur Behebung vom 23.12.2026 zählte der abgelöste Ausweis mit: Die Einladung ging heraus,
ihr Link meldete aber sofort „Einladung ungültig oder nicht mehr verfügbar.“

Der Mandant kann die vorbelegten Ausweisdateien unverändert wieder einreichen, eine Seite oder
beide austauschen. Nach einem Austausch löst der neue Ausweis den bisherigen derselben Person
ab (GWG-IDENTIFICATION-EVIDENCE-001). Bis zur Behebung vom 23.12.2026 scheiterte das Absenden,
wenn nur eine Seite neu war.

Einladung und „In der Kanzlei erfassen“ sind gleichwertige Einstiege. Der
Kanzleiweg öffnet einen vorhandenen DRAFT-/IN_REVIEW-Stand unverändert oder
legt nach einem abgeschlossenen Stand einen neuen Entwurf an. Eine gültige
Berufsträgerfreigabe löst er nicht ab: Wurde die Prüfung freigegeben, während
die Mandatsanlage offen war, weist der Server ab. Bis zur Behebung vom
23.12.2026 begann er eine neue Prüfung und setzte den Mandanten inaktiv. Offene Links
werden unter dem Mandanten-Lifecycle-Lock mit Grund widerrufen und auditiert;
Kontakte, Aktivierungsbedingungen und Berufsträgerfreigabe werden nicht
übersprungen. Es erfolgt kein automatischer Versand eines Ersatzlinks.

Der Personenschritt des Wizards zeigt eine Übersicht mit dem Stand je Person
(Ausweis, Angaben, Beteiligung und PEP bzw. Rolle bei Vertretungen); bearbeitet
wird eine Person nach der anderen in diesen Abschnitten. Der Stand ist nur eine
Orientierung: Beim Weiter prüft der Wizard wie bisher alle Pflichtangaben nach
demselben Vertrag wie der Submit, und die Rollenentscheidung bei Vertretungen
bleibt ausdrücklich. Die Zusammenfassung nennt die erfassten Personen mit Namen
und erlaubt, vergessene Personen zu ergänzen: Der Wizard öffnet die neue Person
im Personenschritt und führt nach dessen Pflichtprüfung direkt zur
Zusammenfassung zurück; Nachweise und Datenschutzerklärung bleiben dabei
unverändert erhalten.

Beim Weiter nennt der Personenschritt alle offenen Angaben je Person auf einmal,
in Alltagssprache und ohne Normzitate, und springt von dort in den Abschnitt der
ersten Lücke; die Liste aktualisiert sich beim Ergänzen. Grundlage bleibt derselbe
Vertrag wie beim Submit: Fehlende Felder werden benannt, ungültige mit der
konkreten Begründung (z. B. Datum in der Zukunft). Der Browser fragt beim
Schließen oder Neuladen nur nach, solange Änderungen noch nicht
zwischengespeichert sind oder die Datenschutzerklärung schon abgegeben, aber
noch nicht übermittelt ist. Bleibt die Antwort auf das Übermitteln aus, meldet der
Wizard das neben den vollständig erhaltenen Angaben. Ausweisfotos lassen sich auf Touch-Geräten direkt mit der
Kamera aufnehmen; ein Vorschaubild zeigt die hochgeladene Seite, und vertauschte
Fotos lassen sich samt Seitenverweisen tauschen. Die Fortschrittsleiste behält
bereits geprüfte Schritte als erledigt. Länder werden als Auswahl mit deutschen
Namen erfasst und als ISO-Code gespeichert (Wohnsitz, Sitz); die
Staatsangehörigkeit erlaubt mehrere Einträge („DE, TR“) sowie „staatenlos“ und
„ungeklärt“. Ältere Freitextangaben bleiben als „bisherige Angabe“ sichtbar und
werden nicht still ersetzt. Mit der Einreichung geht je Person mit, welche Felder
aus der lokalen Ausweishilfe übernommen und nicht mehr geändert wurden
(GWG-OCR-ASSIST-001); der Server nimmt nur bekannte Feldnamen an.

Das Vorschaubild verwendet eine lokale Objekt-URL für die Dauer seiner
Anzeige. Beim Verlassen der Personenansicht oder beim Entfernen des Fotos gibt
der Browser die URL frei. Beim erneuten Öffnen derselben Person im laufenden
Wizard erzeugt er die Vorschau aus der noch gewählten Datei ohne erneuten Upload.

Der Anteil ist ein Freitextfeld. Als Prozentwert gilt nur eine Zahl von 0 bis
100 mit höchstens zwei Nachkommastellen, mit oder ohne Prozentzeichen. Jede
andere Angabe steht im Wortlaut in den Notizen der Person; die Kanzlei sieht sie
in der Rollenansicht als „Anteil laut Selbstauskunft“, und beim erneuten Öffnen
füllt sie das Feld unverändert vor. Notizen der Kanzlei bleiben daneben erhalten.
Eine gespeicherte Anschrift zerlegt der Wizard von hinten (Land, Postleitzahl und
Ort, Rest als Straße), damit ein Komma in der Straße oder ein Leerzeichen in der
Postleitzahl nichts verschiebt.

Das Formular fragt Geburtsdaten, Anschrift, Staatsangehörigkeit und PEP-Angabe
einer Vertretung nicht ab. Hat die Kanzlei sie schon erfasst, bleiben sie bei der
Einreichung je Vertreter-ID erhalten, solange der Name gleich bleibt (Schreibweise
und Leerraum zählen nicht). Nennt der Mandant dort einen anderen Namen, sind die
Angaben leer und die Kanzlei erfasst sie neu. Bei einer Doppelrolle stammen sie vom
verknüpften wirtschaftlich Berechtigten.

Formular und Server verwenden dieselben Höchstlängen (`lib/text-limits.ts`). Lehnt
der Server einen Zwischenstand wegen einer Eingabe ab, nennt der Wizard Person,
Feld und Grund und sendet erst nach einer Änderung erneut. Ist die Einladung nicht
mehr gültig, sagt er das und speichert nicht weiter. Nur bei anderen Fehlern
versucht er es nach zehn Sekunden erneut.

Zwischenstand und Gerätewechsel: Der Wizard speichert seinen Formularstand
kurz nach jeder Änderung je Einladung (`gwg_onboarding_draft`) und stellt ihn
beim Öffnen des Links wieder her – nach einem Neuladen oder auf einem anderen
Gerät. Am Rechner zeigt „Auf dem Smartphone fortsetzen“ auf Wunsch einen
QR-Code mit dem persönlichen Einladungslink, etwa um die Ausweisfotos mit der
Kamera aufzunehmen. Gespeichert werden nur Formularangaben, der Schritt und
Verweise auf bereits hochgeladene Dateien, keine Dateien. Beim Laden gelten nur
Verweise auf finalisierte Uploads dieser Einladung oder auf Belege des
gebundenen Prüfentwurfs; ein ungültiger Stand wird ignoriert. Datenschutz-
Bestätigung, Auswahl und Name werden nie gespeichert: Ein wiederhergestellter
Stand beginnt höchstens beim Schritt „Datenschutz“. Jeder Speichervorgang
prüft die offene, aktuelle Einladung unter demselben Lifecycle-Lock wie Upload
und Einreichung und schreibt nur auf die zuletzt gelesene Revision; hat ein
anderes Gerät inzwischen gespeichert, bleibt der fremde Stand erhalten und der
Wizard bietet das Neuladen an. Der Zwischenstand ist kein Teil des
Prüfentwurfs und für die Kanzlei nicht sichtbar.

Auch die Einreichung nennt die Revision des Zwischenstands, auf dem sie aufbaut
(0 = keiner). Der Server vergleicht sie in der Einreichungstransaktion unter
derselben Sperre. Weicht sie ab, rollt er alles zurück: Die Einladung bleibt offen
und der neuere Zwischenstand erhalten. Verweist die Einreichung auf eine Datei, die ein
anderes Gerät inzwischen ersetzt oder entfernt hat, scheitert schon die Vorprüfung; der
Server vergleicht dann ebenfalls die Revision und meldet den Konflikt. Der Wizard wartet vor dem Übermitteln ein
laufendes Speichern ab, speichert währenddessen nicht und sperrt das Übermitteln,
solange ein Konflikt besteht. Bis zur Behebung vom 26.12.2026 übermittelte ein
veraltetes Fenster seinen alten Stand und löschte den neueren.

Bleibt die Antwort auf ein Speichern aus, sendet der Wizard zuerst denselben Inhalt
noch einmal und erst danach neuere Eingaben. Ist genau dieser Inhalt schon
gespeichert, bestätigt der Server ihn mit der aktuellen Revision. Solange das nicht
geklärt ist, übermittelt der Wizard nicht, auch wenn die Wiederholung nur an einem
vorübergehenden Fehler scheitert. Bis zur Behebung
vom 26.12.2026 meldete der Wizard dann eine Änderung auf einem anderen Gerät und
speicherte nicht mehr. Ein ungültiger gespeicherter Stand zählt beim Speichern und
Einreichen wie beim Laden als nicht vorhanden.

Während eines Ausweis-Uploads ist die Auswahl für diese Seite gesperrt und „Wird
hochgeladen …“ sichtbar. Entfällt das Ziel vor der Antwort, weil die Person entfernt,
die Vertretung verknüpft oder die Seite anders belegt wurde, verwirft der Wizard die
Datei. Bis zur Behebung vom 26.12.2026 blieb sie ohne Zuordnung beim Mandanten
gespeichert.

Neu verlangt der Wizard nur den Personalausweis. Ein von der Kanzlei erfasster
Reisepass heißt im Ausweisabschnitt auch so und wird unverändert oder mit einer
einzeln ersetzten Seite als Reisepass übermittelt. Entfernt der Mandant beide Dateien,
gilt die Person als neuer Personalausweis; Nummer, Behörde und Daten des Passes sind
dann leer. Das gilt auch für einen Reisepass ohne Dateien in Prüfentwurf oder
Zwischenstand. Bis zur Behebung vom 26.12.2026 ging der neue Personalausweis mit den
Passdaten als Reisepass an die Kanzlei.

Lebensdauer (Produktentscheidungen vom 22.10.2026, fachliche und
datenschutzrechtliche Prüfung offen): Es gibt keine Löschung nach Zeitablauf;
eine abgelaufene, nie eingereichte Einladung bleibt samt Zwischenstand und
Uploads stehen und zeigt „Abgelaufen“. Der Zwischenstand endet mit der
Einreichung (in derselben Transaktion), sobald die Einladung widerrufen oder
abgelöst wird (Zurückziehen, neue Einladung, Einreichung einer anderen
Einladung, veraltete Revision, „In der Kanzlei erfassen“), bei der Vernichtung
der Prüfung und mit der Einladung selbst (Anonymisierung des Mandanten).
Widerruf, Ablösung und Vernichtung löscht ein Datenbank-Trigger auf die
Einladung, damit kein Pfad ihn vergisst; die Uploads einer widerrufenen
Einladung bleiben davon unberührt.

Beide Wege nutzen dieselbe lokale Ausweishilfe (GWG-OCR-ASSIST-001). Zwei
Seitenverweise dürfen dasselbe PDF-Original verwenden, wenn Version und
unterschiedliche Seiten/Ausschnitte gültig sind. Personenfremde oder mehrfach
verwendete Originale bleiben verboten. Öffentliche Einreichungen speichern
keine Identitätsbestätigung. Auch ohne OCR trägt jede Ausweisseite zwingend die
aktuelle saubere Quellversion. Vollständige manuelle Originalansichten benötigen
keine PDF-Dekodierung; explizite PDF-Seiten, Ausschnitte und Drehungen werden am
Original validiert. Ein veralteter Seitenverweis wird niemals still ersetzt.
Der koordinierte Versionswechsel widerruft alte
offene Einladungen; bereits eingereichte Daten und historische Hashes bleiben
erhalten. Details stehen in der Betriebsdokumentation zur Erweiterung.

Einladungsausgabe und -nutzung verwenden gehashte Tokens, Ablaufstatus,
Rate-Limits und einen Mandanten-Lifecycle-Lock. Uploads werden auf eine offene
Einladung gescopt und vor der Einreichung gescannt; fehlerhafte
Vorab-Uploads lassen sich vor der Einreichung verwerfen.
Die Zuordnung eines Uploads zur Einladung steht ausschließlich im
Fremdschlüssel `document.gwg_onboarding_invite_id`, den der Uploadpfad schon
beim Anlegen setzt; Referenzprüfung beim Submit, Verwerfen und GwG-Vernichtung
lesen nur diesen Fremdschlüssel. Die JSON-Liste `uploaded_document_ids` der
Einladung wird nicht mehr gelesen und nur noch für die Rollback-Verträglichkeit
mit dem Vorgänger-Release weitergeschrieben; sie entfällt im Contract-Schritt
eines Folgerelease (Expand/Contract nach `docs/operations/release.md`,
Abschnitt 4).

Das Setzen des Mandatsendes und der Abschluss des Offboardings widerrufen offene
Einladungen in derselben Transaktion mit dem Grund „Mandat beendet“. Zusätzlich
verlangen Ausstellung, Laden, Zwischenspeichern, Upload und Submit ein laufendes,
nicht anonymisiertes Mandat; nach einer Wiederaufnahme ist eine neue Einladung nötig (CLIENT-MANDATE-LIFECYCLE-001).

Ein Upload gilt erst als geprüft, wenn der Worker ihn auf Viren geprüft und mit seiner Frist
abgelegt hat (DOC-UPLOAD-JOURNAL-001, 30. Dezember 2026, ungeprüfter Entwurf). Das dauert meist
weniger als eine Sekunde; die Seite wartet bis zu acht Sekunden und zeigt danach „Virenprüfung
läuft“. Die Einreichung verlangt das Ergebnis für jede Datei. Beim Anzeigen einer Ausweisdatei prüft die Transaktion
Einladung und Quelle und protokolliert den Zugriff; die Bytes liest der Server
danach, damit ein langsamer Speicher Einladung und Verbindung nicht sperrt.

Der Submit validiert zuerst sämtliche Personen- und Dokumentreferenzen. Danach
claimt eine Datenbanktransaktion die Einladung, löst den gebundenen Entwurf auf,
speichert Stammdaten, Personen, Identitätssätze und Nachweise, schreibt Audit,
Benachrichtigung und den angezeigten Einwilligungssnapshot. Ein Fehler vor
Transaktionsabschluss rollt die fachlichen Datenänderungen zurück. Scheitert nur
der interne Hinweis, wird das protokolliert und verwirft die Einreichung nicht.

Ungeprüfter Entwurf (29. Dezember 2026): Öffnen, Zwischenspeichern, Hochladen, Verwerfen,
Rückbau und Einreichen laufen als Gast ohne Konto. Der Portalprozess nennt nur den Hash des
Tokens (`withGwgInviteContext`). Die Funktionen `app.gwg_guest_*` bestimmen daraus bei jedem
Schritt Einladung, Kanzlei und Mandant. An Tabellen hat der Gast kein Recht
(`ACCESS-TENANT-RLS-001`). Vorher las und schrieb die Anwendung diese Schritte als
Eigentümer der Datenbank oder als Systemprozess.

- Der Gast sieht, was das Formular zeigt: Stammdaten, Personen des gebundenen Entwurfs,
  deren aktuelle Ausweise, seine eigene Anteilsangabe und den Datenschutzhinweis. Weitere
  Notizen, Bestätigungen, Risikobewertung, Prüfstatus und abgelöste Nachweise gibt keine
  Funktion heraus.
- Ein unbekannter, abgelaufener, widerrufener oder eingereichter Token öffnet nichts, auch
  nicht, wenn er in derselben Transaktion auf einen gültigen folgt.
- Den Stand, an den eine Einladung gebunden ist, rechnen Kanzlei und Gast mit derselben
  Datenbankfunktion (`app.gwg_invite_check_revision`, `app.gwg_invite_client_revision`).
  Format und Ergebnis sind unverändert; offene Einladungen bleiben gültig.
- Die Einreichung ist ein einziger Aufruf (`app.gwg_guest_submit`). Personenbezüge, Dateien,
  Ausschnitte, Zwischenstand und Einwilligung prüft die Datenbank selbst; die Anwendung prüft
  weiter das Format der Angaben. Der Aufruf bestätigt keinen Ausweis, leert die
  Risikobewertung und setzt nie `VERIFIED` oder `allowActive`.
- Gilt der gebundene Stand nicht mehr, wird der Link dabei widerrufen, auch beim Hochladen
  einer Datei. Das bleibt bestehen, obwohl der Mandant eine Ablehnung sieht.
- Eine Datei legt der Gast ungeprüft an (`app.gwg_guest_upload`). Mandant, Klassifikation und
  Ordner bestimmt die Datenbank, Prüfergebnis und Frist (fünf volle Kalenderjahre) der Worker.
- Verwirft er sie vor der Einreichung, löst die Datenbank die Verknüpfung und merkt die Datei zum
  Löschen vor. Löschen kann sie nur der Worker.

Ungeprüfter Entwurf (28. Dezember 2026): Der Widerruf einer Einladung, die es nicht
gibt, meldet einen Fehler, statt ohne Hinweis zu enden. Ist sie schon zurückgezogen, bleibt es dabei
ohne weitere Meldung.

## Bekannte Abweichungen und Grenzen

Innerhalb des beschriebenen öffentlichen Einreichungspfads sind keine
bekannten technischen Abweichungen festgestellt. Der Pfad hat bewusst folgende
Grenzen:

- Er ist Datenerhebung und keine Identitätsfeststellung durch einen amtlichen
  oder beaufsichtigten elektronischen Identifizierungsdienst.
- Die Person hinter dem geheimen Link wird nicht als Portal-Kontakt
  authentifiziert.
- Registerabfragen, Echtheitsprüfung und fachliche Plausibilisierung erfolgen
  nicht automatisch.
- Eine Bestätigung der Datenschutzhinweise ist keine Aussage über die
  GwG-Richtigkeit der Angaben.
- Anteile, die vor dieser Änderung aus einem Bruch oder Betrag falsch als
  Prozentwert gespeichert wurden, sind nicht erkennbar und werden nicht
  korrigiert.
- Wer den QR-Code oder Link hat, sieht und ändert den Zwischenstand; der Link
  ist das einzige Zugangsmerkmal.
- Seitenzählung älterer PDF, Format der Angaben und den Wortlaut des Datenschutzhinweises
  liefert der Portalprozess. Wer ihn übernimmt und einen offenen Link kennt, kann in dieser
  einen Einladung einen anderen Hinweistext speichern. Freigeben oder bestätigen kann er nichts.
- Der Zwischenstand einer abgelaufenen, nie eingereichten Einladung wird nicht
  nach Zeitablauf gelöscht und ist nicht Teil des DSGVO-Exports (siehe
  Prüffragen).

## Fachliche Prüffragen

- Welche Person darf eine Einladung erhalten und wie wird die Berechtigung vor
  Versand geprüft?
- Reichen Tokenbindung und Auditdaten für das gewünschte Beweisniveau?
- Welche Belege darf der Mandant selbst liefern und welche muss die Kanzlei
  unabhängig beschaffen?
- Welche Angaben dürfen bei einem Re-Onboarding aus dem alten Entwurf
  vorausgefüllt werden?
- Wie lange dürfen Zwischenstand und Uploads einer nie eingereichten oder
  abgelaufenen Einladung gespeichert bleiben, und gehört der Zwischenstand in
  eine Auskunft nach Art. 15 DSGVO?
- Soll der Mandant statt des Personalausweises auch einen Reisepass einreichen und die
  Ausweisart selbst wählen dürfen?
- Wird ein Link ersetzt, während der Mandant absendet, sagt der Wizard, die Einladung sei
  abgeschickt, abgelaufen oder nicht mehr gültig, und nennt den neueren Link nicht. Genügt das?

## Technische Nachweise

`wizard-flow.test.tsx` verfolgt unter React Strict Mode die Objekt-URLs eines
hochgeladenen Ausweisfotos. Der Test prüft die Freigabe bei Rückkehr zur
Übersicht, beim Entfernen und beim Verlassen des Wizards sowie das erneute
Anzeigen ohne zweiten Upload. `draft-sync.test.tsx` prüft die gespeicherten
Dateiverweise einschließlich des Ausschlusses von lokaler Datei und Objekt-URL.

`page-render.test.tsx`: Der gerenderte Seitentest prüft die sichtbare jüngste Einladung und bestätigt, dass die nur noch für den Rollback gepflegte Upload-Liste der Einladung keinen weiteren Dokumentabruf auslöst.

Einladungsbindung, Preflight und Datenbanktests belegen Scope, Einmaligkeit und
Atomarität. Sie prüfen invitefremde und doppelte Dokumente, abgelaufene Links,
geänderte gebundene Entwürfe, stabile Personen-IDs und Upload-Cleanup. Sie
belegen keine fachliche Wahrheit der eingereichten Angaben.

Vier Suiten rufen die Gastfunktionen als `taxtronik_portal` auf. `gwg-gastzugang.test.ts`:
falscher, abgelaufener, widerrufener, eingereichter, abgelöster und fremder Token, Wechsel des
Tokens in derselben Transaktion, SQL ohne Token und unmittelbar auf Tabellen und innere
Funktionen, sowie was Formular, Datenschutzhinweis und Zwischenstand ausgeben.
`gwg-gast-dateien.test.ts`: Anlegen und Verwerfen mit eigenen und fremden Kennungen und
Ablageorten. `gwg-gasteinreichung.test.ts`: genau eine von zwei
gleichzeitigen Einreichungen, vollständige Rücknahme bei jedem Konflikt, fremde Kennungen,
Hinweis und Protokoll, und dass Prüfstatus, Risiko, Bestätigungen und Freigabe des Mandanten
sich nicht setzen lassen. `gwg-gast-ausweise.test.ts`: welcher Ausweis danach je Person gilt.
`einladung-bindung-db.test.ts` vergleicht den gebundenen Stand mit der Rechnung in TypeScript,
auch für v2-Einladungen, `gast-gleichstand-db.test.ts` Namensvergleich, Ausschnitte,
Stammdatenvergleich und Ordnernamen. `submission-transaction.test.ts` prüft, was
der Portalprozess übergibt.

`draft.test.ts`, `draft-action.test.ts` und `draft-sync.test.tsx` belegen für
den Zwischenstand: nur eigene Dateiverweise, Revision und Konflikt zwischen
zwei Geräten, Lock vor dem Schreiben, keine Speicherung für geschlossene
Einladungen, Wiederherstellen höchstens bis zum Datenschutz-Schritt und den
QR-Code mit dem Link der Seite. `bound-draft-submit.test.ts` belegt das Löschen
mit der Einreichung und die Meldung zu langer Angaben mit Person und Feld;
`draft-sync.test.tsx` prüft auch, dass eine abgelehnte Eingabe nicht wiederholt
gesendet wird, dass nach einer verlorenen Antwort zuerst derselbe Inhalt
hinausgeht und dass ein Konflikt oder eine ungeklärte Antwort das Übermitteln verhindert.
`gwg-onboarding-draft.test.ts` belegt gegen PostgreSQL die Mandantentrennung,
die Grenzen des Inhalts und das Löschen bei Widerruf, Ablösung, Vernichtung und
Löschung der Einladung, nicht aber bei Ablauf.

`ownership-share.test.ts` und `residence.test.ts` prüfen Prozentangaben, Brüche,
Beträge und Anschriften mit Komma in beide Richtungen. `gwg-einladung-db.test.tsx`
vergleicht für jeden Stand der jüngsten Prüfung, ob die Mandatsanlage das Formular genau
dann anbietet, wenn der Server die Einladung annimmt. `einladung-db.test.ts`
führt Einladung, Upload und Einreichung gegen PostgreSQL aus, die Schritte der Kanzlei als
`taxtronik_app`, die des Mandanten als `taxtronik_portal`:
Widerruf und Sperre beim Mandatsende auf beiden Wegen, Einreichung trotz
gescheitertem Hinweis, Anteil im Wortlaut, Angaben der Vertretung bei gleichem und bei
geändertem Namen und das Aufräumen gescheiterter Uploads. Für die erneute Selbstauskunft
mit den vorbelegten Dateien eines zweiseitigen Ausweises prüft die Suite unveränderte und
ausgetauschte Seiten je Rolle, eine andere Person unter derselben Kennung, den Ersatz durch
die Kanzlei vor der Einladung, mehrere aktuelle Ausweise, einen Ausweis mit zu vielen Dateien
und den Ausweis einer natürlichen Person als Mandant. `gwg-einladung-db.test.tsx`
vergleicht auch die GwG-Seite mit dem Server und belegt,
dass ohne vollständige Datenschutzangaben keine Einladung hinausgeht.
Sie belegt außerdem, dass eine Einreichung mit veralteter Revision Einladung und neueren
Zwischenstand unberührt lässt, auch nach einem auf dem anderen Gerät ersetzten Ausweisfoto,
und dass die Wiederholung desselben Inhalts keinen Konflikt
ergibt. `wizard-flow.test.tsx` prüft für wirtschaftlich Berechtigte und Vertretungen die
gesperrte Auswahl während eines Uploads, das Verwerfen nach dem Entfernen oder Verknüpfen
und den Wechsel vom vorbelegten Reisepass zum Personalausweis.
`actions-expiry.test.ts` belegt die Fälle, in
denen der Dokumentsatz stehen bleibt, `identity-source.test.ts` das Lesen der
Bytes nach dem Ende der Transaktion.
