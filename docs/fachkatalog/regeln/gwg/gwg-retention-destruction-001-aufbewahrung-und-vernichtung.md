---
id: GWG-RETENTION-DESTRUCTION-001
title: GwG-Aufzeichnungen fristgerecht aufbewahren und vollständig vernichten
domain: gwg
rule_type: statute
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
  status: partial
  summary: >-
    TaxTronik berechnet Fünf- und Zehnjahresstichtage, schützt Dateiobjekte und
    bietet eine manuell bestätigte zweistufige Vernichtung. Die
    Zehnjahresgrenze wird jedoch nicht automatisch durchgesetzt; außerdem
    bleiben minimale Skelett- und Auditdaten bestehen, deren weitere
    Rechtsgrundlage und Löschfrist fachlich noch nicht geklärt sind.
sources:
  - kind: official_law
    citation: § 8 Abs. 1 bis 5 GwG
    url: https://www.gesetze-im-internet.de/gwg_2017/__8.html
    checked_at: '2026-11-20'
    primary: true
code_refs:
  - packages/config/src/retention-calendar.ts
  - packages/db/prisma/migrations/20261120120000_berlin_retention_year/migration.sql
  - packages/db/prisma/sql/functions/app.retention_until_from_utc(timestamp,int4).sql
  - packages/db/prisma/sql/functions/app.assert_gwg_document_destruction_due(uuid).sql
  - packages/db/prisma/sql/functions/app.destroy_gwg_check_locked_impl(uuid).sql
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-model.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-status.tsx
  - packages/db/prisma/migrations/20260831260000_gwg_structure_binding/migration.sql
  - apps/web/src/server/gwg/retention.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/id-document-actions.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/actions.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/page.tsx
  - apps/worker/src/jobs/gwg-expiry-check.ts
  - packages/storage/src/service.ts
  - packages/db/prisma/migrations/20260801004300_gwg_identity_subjects_and_document_sets/migration.sql
  - packages/db/prisma/migrations/20260823170000_gwg_open_first_check_retention/migration.sql
  - packages/db/prisma/migrations/20260824213000_gwg_evidence_supersession/migration.sql
  - packages/db/prisma/migrations/20260831101000_gwg_person_links/migration.sql
  - apps/web/src/server/gwg/identity-document-links.ts
  - packages/gwg/src/retention.ts
  - packages/gwg/src/check-lifecycle.ts
  - apps/web/src/server/gwg/check-mutation.ts
  - apps/web/src/server/gwg/check-cycle.ts
  - apps/web/src/server/gwg/check-decisions.ts
  - apps/web/src/server/gwg/reverification.ts
  - apps/web/src/server/gwg/professional-review.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/start-check-cycle-form.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/gwg-page-overview.tsx
  - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/page.tsx
  - apps/web/src/server/gwg-onboarding/invite-availability.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/cockpit-cards.tsx
  - apps/web/src/app/staff/(protected)/clients/onboarding/[id]/actions.ts
  - apps/web/src/server/gwg/screening-gate.ts
  - apps/web/src/server/n8n/operations.ts
  - apps/web/src/app/staff/(protected)/dashboard/widgets/list-widgets.tsx
  - packages/mail/src/outbox-relevance.ts
  - packages/gwg/src/review-queue.ts
  - packages/db/prisma/migrations/20261020100000_tcms_document_reference_gwg_destruction/migration.sql
  - packages/db/prisma/migrations/20261021150000_tcms_gwg_evidence_tax_retention/migration.sql
  - apps/web/src/server/tcms/durchfuehrung/sperre.ts
  - packages/db/prisma/migrations/20261021171000_tcms_gwg_evidence_retention_lock/migration.sql
  - packages/db/prisma/migrations/20261021171100_notification_kind_gwg_object_lock/migration.sql
  - packages/db/prisma/migrations/20261021171200_gwg_object_lock_extension/migration.sql
  - packages/storage/src/object-lock-extension.ts
  - packages/storage/src/index.ts
  - apps/worker/src/jobs/gwg-object-lock-extend.ts
  - apps/worker/src/maintenance-backlog.ts
  - packages/config/src/job-queues.ts
  - packages/db/prisma/migrations/20261222121003_gwg_evidence_protected_copy/migration.sql
  - packages/db/prisma/migrations/20261222132001_gwg_destroyed_document_folder/migration.sql
  - packages/db/prisma/migrations/20261222134000_gwg_document_set_final_state/migration.sql
  - packages/db/prisma/migrations/20261222135000_gwg_identity_confirmation_unchanged/migration.sql
  - packages/db/prisma/migrations/20261222136000_gwg_client_kind_change/migration.sql
  - packages/db/prisma/migrations/20261228130200_gwg_pruefung_festschreibung/migration.sql
  - packages/db/prisma/sql/functions/app.protect_verified_gwg_representative().sql
  - packages/db/prisma/migrations/20261228150000_gwg_waechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261228150100_gwg_folgen_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261230234500_gwg_vernichtung_nur_leitung/migration.sql
  - packages/db/prisma/migrations/20261228150200_bindungswaechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261231350000_gwg_vernichtung_loest_verweise/migration.sql
  - packages/db/prisma/sql/functions/app.destroy_gwg_document_versions(uuid).sql
test_refs:
  - packages/db/src/__tests__/gwg-open-first-check-retention.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/page-render.test.tsx
  - apps/web/src/server/mandate-expansion/__tests__/service-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/gwg/__tests__/actions.test.ts
  - packages/db/src/__tests__/gwg-destruction.test.ts
  - packages/db/src/__tests__/gwg-vernichtung-verweise.test.ts
  - packages/db/src/__tests__/gwg-identity-assignment.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/folder-hidden-documents-db.test.ts
  - packages/db/src/__tests__/gwg-person-links.test.ts
  - apps/web/src/server/gwg/__tests__/retention.test.ts
  - apps/web/src/server/gwg/__tests__/vernichtete-pruefung-db.test.ts
  - apps/web/src/app/staff/(protected)/clients/onboarding/__tests__/gwg-einladung-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/__tests__/gwg-expiry-warning.test.tsx
  - apps/web/src/server/gwg/__tests__/professional-review.test.ts
  - apps/web/src/server/gwg/__tests__/reverification.test.ts
  - packages/gwg/src/__tests__/check-lifecycle.test.ts
  - packages/mail/src/__tests__/outbox-relevance.test.ts
  - apps/web/src/server/n8n/__tests__/operations-db.test.ts
  - apps/web/src/app/staff/(protected)/dashboard/__tests__/gwg-expiring-widget-db.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-mandate-end-db.test.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions.test.ts
  - apps/worker/src/jobs/__tests__/gwg-expiry-check.test.ts
  - packages/gwg/src/__tests__/retention.test.ts
  - packages/gwg/src/__tests__/review-queue.test.ts
  - packages/db/src/__tests__/gwg-retention-count.test.ts
  - packages/db/src/__tests__/gwg-retention-visibility.test.ts
  - apps/web/src/app/staff/(protected)/admin/gwg-retention/__tests__/actions-db.test.ts
  - packages/db/src/__tests__/tcms-document-reference-guards.test.ts
  - packages/db/src/__tests__/tcms-gwg-aufbewahrung.test.ts
  - packages/db/src/__tests__/redteam-gwg-retention-rt3d-db.test.ts
  - packages/storage/src/__tests__/object-lock-extension.test.ts
  - apps/worker/src/jobs/__tests__/gwg-object-lock-extend.test.ts
  - apps/worker/src/jobs/__tests__/gwg-object-lock-extend-db.test.ts
  - apps/web/src/server/documents/__tests__/retag-db.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/angriff-personal-funktionen.test.ts
feature_refs:
  - FEATURES.md
  - docs/compliance/gwg.md
  - docs/anwenderdoku/dokumente.md
related_rules:
  - MANDATE-STRUCTURE-001
  - GWG-IDENTIFICATION-EVIDENCE-001
  - GWG-BENEFICIAL-OWNERS-001
  - GWG-SELF-ONBOARDING-001
  - GWG-PERSON-LINKS-001
  - GWG-REVERIFICATION-VALIDITY-001
  - TCMS-NACHWEIS-001
tags:
  - aufbewahrung
  - vernichtung
  - zehnjahresgrenze
  - object-lock
---

# GWG-RETENTION-DESTRUCTION-001 — GwG-Aufzeichnungen fristgerecht aufbewahren und vollständig vernichten

## Kurzfassung

GwG-Aufzeichnungen und -Belege sind grundsätzlich fünf Jahre aufzubewahren,
soweit andere gesetzliche Vorschriften nicht länger verpflichten, und
spätestens nach zehn Jahren zu vernichten. Bei einer Geschäftsbeziehung beginnt
die Frist mit dem Schluss des Kalenderjahres ihres Endes, in übrigen Fällen mit
dem Schluss des Jahres der jeweiligen Feststellung.

TaxTronik unterstützt diese Kontrolle durch einen geschützten GwG-Bucket, eine
Review-Queue und eine zweistufige Vernichtung von Dateiobjekten und
Datenbankaufzeichnungen. Der derzeitige Stand unterstützt den Ablauf nur
teilweise und darf nicht als vollständige §-8-Erfüllung ausgegeben werden.

## Wann gilt die Regel?

Die Regel gilt für die nach § 8 GwG aufzuzeichnenden Identitäts-,
Berechtigten-, Risiko-, Geschäftsbeziehungs- und Transaktionsinformationen
sowie die dazugehörigen Belege. Im Produkt betrifft sie insbesondere
`GWG_EVIDENCE`, GwG-Prüfsnapshots, wirtschaftlich Berechtigte,
Vertreterdatensätze, Identitätsdokumente und Onboarding-Einladungsdaten.

Andere gesetzliche Aufbewahrungspflichten müssen je Datensatz geprüft werden.
Die Produktklassifikation `GWG_EVIDENCE` entscheidet nicht allein, welche Norm
im konkreten Fall die zulässige oder erforderliche Speicherdauer bestimmt.

## Benötigte Angaben

- Art und Inhalt der Aufzeichnung oder des Belegs
- Datum der jeweiligen Feststellung
- ob und wann eine Geschäftsbeziehung begründet wurde
- verlässliches Ende der Geschäftsbeziehung beziehungsweise `mandateEndedAt`
- andere gesetzliche Aufbewahrungsgründe
- regulärer Fünfjahresstichtag und absolute Zehnjahresgrenze
- Object-Lock-Ende jeder physischen Version
- offene Referenzen aus Prüfungen, Einladungen und Identitätsdatensätzen
- offene Verweise des Tax-CMS auf das Dokument (Nachweis oder Anlage,
  TCMS-NACHWEIS-001)
- berechtigter bestätigender Mitarbeiter und Auditnachweis

## Entscheidungslogik

| Wenn                                                                               | Dann                                                                                                                             | Begründung                                                                                      |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Geschäftsbeziehung wurde beendet                                                   | Fristbeginn ist der Schluss dieses Kalenderjahres                                                                                | § 8 Abs. 4 GwG                                                                                  |
| Keine Geschäftsbeziehung kam zustande                                              | Fristbeginn ist der Schluss des Jahres der jeweiligen Feststellung                                                               | Übriger Fall nach § 8 Abs. 4 GwG                                                                |
| Fünf Jahre sind noch nicht vollständig abgelaufen                                  | Vernichtung blockieren                                                                                                           | Mindestaufbewahrung                                                                             |
| Andere gesetzliche Pflicht verlangt längere Aufbewahrung                           | Bis zu deren Ende aufbewahren, absolute Zehnjahresgrenze fachlich prüfen                                                         | Kollisionsprüfung erforderlich                                                                  |
| Reguläre Frist ist abgelaufen                                                      | Eintrag in manuelle Review-Queue aufnehmen                                                                                       | Kontrollierte Vernichtungsentscheidung                                                          |
| Zehnjahresgrenze ist erreicht                                                      | Späteste Vernichtung ist fällig                                                                                                  | § 8 Abs. 4 Satz 2 GwG                                                                           |
| Datei-Beleg ist fällig, Object Lock abgelaufen und keine neue Referenz entstanden  | Vernichtungsabsicht committen, exakte Objektversionen löschen und DB-Abschluss setzen                                            | Zweiphasige physische Vernichtung                                                               |
| Datei-Beleg ist im Tax-CMS verknüpft (Altbestand)                                  | Vernichtung blockieren, keine Bytes löschen, bis die Verknüpfung frei ist                                                        | Nachweisbezug (TCMS-NACHWEIS-001)                                                               |
| Datei-Beleg ist oder war als Nachweis im Tax-CMS verknüpft (Altbestand)            | Aufbewahrungsende auf die GoBD-Frist der Steuerunterlage anheben; fällig erst nach Ablauf beider Fristen, auch nach der Freigabe | Produktentscheidung (Rey Koxha, 21.10.2026): zugleich steuerliche Unterlage; fachlich ungeprüft |
| Datei-Beleg war an fibu gebunden (nur Altbestand)                                  | wie nach einem Verweis des Tax-CMS: anheben, fällig erst nach Ablauf beider Fristen                                              | ungeprüfter Entwurf, von der Kanzlei zu entscheiden                                             |
| Aufbewahrungsende (`retention_until`) des Belegs liegt in der Zukunft              | nicht löschreif: nicht in Queue, Kachel und Hinweis; Aktion und Claim weisen ab                                                  | eine längere Aufbewahrung geht vor (Maximum)                                                    |
| Beleg ist auch steuerliche Unterlage, Mandat endet                                 | Aufbewahrungsende zusätzlich auf das Ende der GwG-Frist anheben; ein späteres Zurücknehmen oder Vordatieren verkürzt nicht       | Frist hängt nicht an später änderbaren Angaben (RT3D-K-01)                                      |
| Steuerliche Unterlage: Änderung an Anlagedatum, Mandant, Klasse oder früheres Ende | für jede Rolle abweisen; Aufbewahrungsende nur anheben                                                                           | Steuerfrist und GwG-Frist dürfen nicht unterlaufen werden (RT3D-K-01)                           |
| Noch ein nicht vernichteter Datei-Beleg zum Check existiert                        | Vernichtung der strukturierten Check-Aufzeichnungen blockieren                                                                   | Reihenfolge und Nachweisbezug                                                                   |
| Alle Datei-Belege sind vernichtet und DB-Fristprüfung besteht                      | Personen- und Inhaltsdaten des Checks vernichten; Abschluss protokollieren                                                       | Zweite Vernichtungsstufe                                                                        |

## Ausnahmen und Grenzfälle

- Ohne gepflegtes Mandatsende kann die Software das Ende einer tatsächlich
  beendeten Geschäftsbeziehung nicht erkennen.
- Bei einer nie zustande gekommenen Beziehung können unterschiedliche Angaben
  zu verschiedenen Zeiten festgestellt worden sein. Der aktuelle
  Aggregatansatz verwendet konservative Sammelzeitpunkte und bildet nicht jede
  Einzelaufzeichnung mit eigener Frist ab.
- Ein während einer laufenden Beziehung alter Beleg wird nicht allein wegen
  seines Alters löschreif; der Fristbeginn wartet grundsätzlich auf das
  Beziehungsende.
- Object Lock verhindert nur verfrühte Byte-Löschung. Die rechtliche
  Fristprüfung muss unabhängig davon stattfinden.
- Andere Rechtsgrundlagen können längere Speicherung verlangen; ob und wie sie
  mit der absoluten GwG-Vernichtungspflicht zusammenwirken, ist fachlich zu
  prüfen.
- Ein GwG-Beleg, der als Nachweis im Tax-CMS gebunden ist oder war (nur
  Altbestand vor RT3B-K-01), gilt nach der Produktentscheidung (Rey Koxha,
  21.10.2026) zugleich als steuerliche Unterlage. Es greift die nächsthöhere
  Klasse des Aufbewahrungsmodells: GoBD mit dem Intervall der Steuerunterlage
  (zehn Jahre ab dem Anlagejahr, Stichtag 1. Januar des Folgejahres; Anlage
  2019 → 1. Januar 2030). Vernichtet wird erst nach Ablauf beider Fristen, auch
  nach der Freigabe der Verknüpfung; die absolute Zehnjahresgrenze der GwG-Frist
  kann dadurch überschritten werden.
- Ungeprüfter Entwurf (30. Dezember 2026): Für einen GwG-Beleg, der an fibu gebunden war
  (FIBU-NACHWEIS-001), gilt bis zu einer Entscheidung der Kanzlei dieselbe Steuerfrist mit
  demselben Schutz. Eine verfrühte Vernichtung ließe sich nicht zurücknehmen.

## Beispiele

### Normalfall

Das Mandat endet am 15. März 2026. Die Fünfjahresfrist läuft ab dem Schluss des
Jahres 2026; die Review-Queue darf ab dem 1. Januar 2032 eine Vernichtung
zulassen. Zuerst werden alle physischen Versionen der GwG-Belege kontrolliert
vernichtet, danach die personenbezogenen Check-Aufzeichnungen.

### Grenzfall

Ein Self-Onboarding wird 2026 begonnen, aber nie zu einer Geschäftsbeziehung.
Die Angaben wurden zuletzt 2027 ergänzt. Die konkrete Feststellung und damit
der Fristbeginn müssen je Aufzeichnung bestimmt werden. TaxTronik verwendet für
den Check einen konservativen letzten Aggregatzeitpunkt; das ersetzt keine
fachliche Einzelprüfung.

## Umsetzung in TaxTronik

Mandatsende (`timestamptz`) und Feststellungen (als UTC gespeicherte
Zeitstempel) werden dem Kalenderjahr in Europe/Berlin zugeordnet. Das
technische Fristende bleibt am 1. Januar um 00:00 UTC. Queue, Zähler und
Vernichtung prüfen diese Grenze auch für vorhandene Fälle. Bisher setzten
Code und einzelne Tests bereits um 23:00 UTC am deutschen Neujahrsbeginn
noch das Vorjahr an. Satz 3 und 4 des § 8 Abs. 4 GwG benennen die beiden
Fristanker. Die Prüfung zur Durchführung der Vernichtung bleibt manuell.

Ein mit `destroyedAt` markiertes Prüfskelett erscheint in der Staff-Einzelprüfung ausdrücklich als vernichtet. Historische Status-/Verlaufsdaten begründen keinen grünen Freigabehinweis und keinen Onboarding-Fortsetzungslink. Personen-, Register-, Nachweis-, Risiko-, Einladungs- und Entscheidungsbereiche werden nicht aus dem Skelett oder aktuellen Mandantenstammdaten rekonstruiert. Die Kopierlogik übernimmt aus vernichteten Quellen keine Identifizierungsdaten.

Ein vernichtetes Skelett behält seinen Status, auch `DRAFT`, `IN_REVIEW` oder `VERIFIED`, und lässt sich nicht mehr ändern oder entscheiden. Es gilt weder als offene noch als gültige Prüfung: nicht für den Start eines neuen Zyklus, die Selbstauskunft, Stammdatenänderungen, Übergabe und Freigabe, die Mandatsanlage, den Sanktionslistenabgleich, Ablaufwarnungen, Mails und n8n. Eine neue Prüfung beginnt leer (GWG-REVERIFICATION-VALIDITY-001). Die GwG-Karte der Mandantenakte zeigt „Vernichtet“ mit Datum statt des früheren Status. Auch der Prüfverlauf zeigt „Vernichtet“ und nennt den früheren Status nur im Text; bis zum 23.12.2026 stand dort bei einer freigegebenen Prüfung weiter ein grünes „Verifiziert“. Mandatsanlage und GwG-Seite nennen die Vernichtung als Grund, warum erst eine neue Prüfung zu beginnen ist.

Die Vernichtung einer Prüfung scheiterte bis zur Migration `20261222134000` am Satzwächter (GWG-IDENTIFICATION-EVIDENCE-001), wenn der Ausweis einer wirtschaftlich berechtigten Person aus Vorder- und Rückseite bestand, bestätigt oder nicht. Bei einer Person in beiden Rollen galt das auch für einen bestätigten Ausweis an der Vertretung. `gwg-destruction.test.ts` prüft alle acht Fälle.

Bis zur Migration `20261222135000` scheiterte auch die Vernichtung eines bestätigten Ausweises, wenn eine natürliche Person als Mandant seit der Bestätigung umbenannt oder in eine andere Mandantenart geändert worden war. Die Dateien waren dann schon gelöscht, Name und Ausweisnummer blieben gespeichert, und die Prüfung ließ sich nicht vernichten. Die Datenbank prüft den Namen seitdem nur noch beim Zuordnen, Umbenennen und Bestätigen. Nach dem Update lässt sich ein so hängen gebliebener Vorgang wiederholen. `actions-db.test.ts` vernichtet in beiden Fällen Beleg und Prüfung.

Bis zur Migration `20261222136000` ließ sich eine Prüfung mit Doppelrolle nicht vernichten, wenn der Mandant inzwischen eine natürliche Person war. Die Vernichtung löscht zuerst die wirtschaftlich Berechtigten und löst damit den Verweis der Vertretung; der Wächter verlangte dafür einen Rechtsträger und brach ab. Er prüft die Mandantenart jetzt nur noch beim Erfassen und inhaltlichen Ändern einer Vertretung. `actions-db.test.ts` vernichtet solche Prüfungen mit Status VERIFIED, REJECTED und EXPIRED.

Seit der Migration `20261228130200` lässt die Datenbank die Vernichtung einer Prüfung nur in genau einer Form zu: Risikoantworten und Aufschlüsselung, Notizen, Ablehnungsgrund, Rechtsform, Registerangaben, Eigentümerstruktur und Vertreternamen sind danach leer; Status, Freigabe, Risikostufe, Punktzahl, Gültigkeit und Einreichung bleiben, wie sie waren. Vorher war während der Vernichtung jede Änderung der Prüfung möglich. `gwg-destruction.test.ts` belegt das mit sechs Abweichungen vom Zielmuster.

Bis zum 22.12.2026 stand hier: „Für nichtterminale vernichtete Skelette wird keine zusätzliche Wiederaufnahmeentscheidung eingeführt.“ In der Umsetzung zählte ein solches Skelett aber als offene Prüfung, die sich nicht bearbeiten ließ. Neue Prüfung, GwG-relevante Stammdatenänderung und Selbstauskunft scheiterten für diesen Mandanten dauerhaft. Ob nach einer Vernichtung eine neue Prüfung beginnen darf, ist damit nur technisch beantwortet; die fachliche Bestätigung steht aus.

`retention.ts` berechnet den regulären Stichtag als 1. Januar nach fünf vollen
Kalenderjahren und eine entsprechende Zehnjahresgrenze. Beendete Mandate und
nie etablierte Erstprüfungen erscheinen in einer Admin-Review-Queue; ein
täglicher Worker erinnert Admins und Partner. Es gibt bewusst kein stilles
Auto-Delete.

Admin-Kachel, Review-Queue und Worker-Hinweis zählen dieselben Filter und
dieselben Einträge: Datei-Belege und Aufzeichnungen. Kachel und Queue laufen mit
der App-Rolle im Kontext des Betrachters (RLS) und zeigen die für ihn sichtbaren
Einträge; die Kachel ist entsprechend als „für Sie sichtbar“ beschriftet. Der
Worker zählt Datei-Belege dagegen kanzleiweit mit dem Owner-Client ohne RLS. Die
RLS blendet dabei für ADMIN/PARTNER und den SYSTEM-Kontext gleichermaßen nur
Ausgabedokumente von Mandatsartefakten aus, in der Praxis Übergabeprotokolle und
-archive der Klasse `GWG_EVIDENCE`, deren übergebene Quelldokumente nicht mehr
vollständig sind (gelöscht, vernichtet oder zur Vernichtung angefordert) oder
deren Mandant anonymisiert ist (`document_mandate_artifact_scope`). Solche Belege
bleiben löschreif, erscheinen aber nicht in der Queue und lassen sich dort nicht
vernichten. Der Worker-Hinweis nennt ihre Anzahl deshalb gesondert, ohne sie zu
bezeichnen; Titel und Gesamtzahl bleiben kanzleiweit. Der gemeinsame Filter nennt die
Mandantenbedingung zusätzlich als eigenes Glied, damit PostgreSQL bei den wenigen
infrage kommenden Mandanten beginnt; die Treffermenge bleibt gleich.

Dateien liegen als `GWG_EVIDENCE` in einem eigenen Bucket mit Governance Object
Lock. Die Action committtet zuerst eine Vernichtungsabsicht, lädt danach die
gesperrte Versionsliste neu, löscht jede konkrete Storage-Version und setzt
einen DB-Abschluss. Ältere Fassungen, die eine frühere Höherstufung ungeschützt im
nicht versionierten Bucket ließ, löscht sie unter der Nullversion; eine geschützte
Fassung ohne Storage-Version bleibt ein Fehler. Erst anschließend darf eine SECURITY-DEFINER-Funktion die
strukturierten Checkdaten bereinigen. Datenbankprüfungen und Lifecycle-Locks
sollen zu frühe oder konkurrierende Vernichtung verhindern.

Vernichten dürfen auch in der Datenbank nur Leitung (ADMIN, PARTNER) und Systemprozesse
(Migration `20261230234500_gwg_vernichtung_nur_leitung`, ungeprüfter Entwurf; die Oberfläche
verlangt ADMIN). Bis dahin fragten `app.destroy_gwg_check` und der Claim nur nach Kanzlei und
Akteursart: Mit eigenen Datenbankbefehlen hätten auch eine Person ohne Zugriff auf den
Mandanten, ein Prüferkonto und bei vorgemerkten Belegen ein gesperrtes Konto fällige Unterlagen
vernichten können. Allen anderen antworten beide jetzt wie zu einem unbekannten Vorgang.

Ein Dokument kann Nachweis einer Vollmachtsmeldung, Quelle oder Ausgabe des Belegassistenten,
Datei eines eingereichten Formulars oder Beleg für fibu gewesen sein, bevor es GwG-Beleg wurde.
Der DB-Abschluss löst solche Verweise auf die Dokumentversion (Migration
`20261231350000_gwg_vernichtung_loest_verweise`, ungeprüfter Entwurf). Vollmachtsmeldung,
Vorgang und Fassungen des Assistenten behalten ihre Zeile samt Prüfsumme und verlieren nur den
Verweis; die Zeile einer Ausgabe, einer Formulardatei oder einer freigegebenen Bindung an fibu
samt dem Stand ihrer Abholung geht mit der Datei. Bis dahin hielten die Fremdschlüssel die Version fest: Die Dateien waren
gelöscht, der Abschluss scheiterte, auch bei jeder Wiederholung. Ein so hängender Beleg lässt
sich jetzt mit einer erneuten Bestätigung abschließen. Außerhalb der Vernichtung schützen die
Fremdschlüssel und Trigger die Verweise unverändert.

Den DB-Claim `app.assert_gwg_document_destruction_due` (Rückgabe `void`) liest
die Action als Text (`::text`): Prisma 7 kann eine Spalte vom Typ `void` nicht
lesen, und bis zur Behebung von RT3B-K-02 scheiterte daran jede
Datei-Vernichtung – fail-safe, aber § 8 Abs. 4 GwG und die darauf aufbauende
DSGVO-Anonymisierung waren blockiert. Ein Guard
(`apps/web/src/__tests__/raw-void-funktionen.test.ts`) verbietet solche
Lesezugriffe im ganzen Repository. Ein im Tax-CMS verknüpftes Dokument
(TCMS-NACHWEIS-001) vernichtet die Action nicht (RT3B-K-01): Sie prüft die
Verknüpfung vor der Vormerkung und vor jedem Object-Store-Löschen, der Claim
weist es unter der Dokumentsperre mit SQLSTATE 23001 ab (Migration
`20261020100000`), und damit auch `app.destroy_gwg_document_versions`. Ein
gebundenes Dokument kann seit dieser Migration nicht mehr zum GwG-Beleg
werden; betroffen ist nur Altbestand. Für ihn gilt seit der Migration
`20261021150000` die Steuerfrist: Die Migration hebt das Aufbewahrungsende
jedes GwG-Belegs mit offenem oder freigegebenem Verweis auf
`app.tcms_gwg_evidence_tax_retention_until(Anlage)` an (nie herab, nicht bei
leerem Aufbewahrungsende, nicht bei vorgemerkten oder vernichteten Belegen),
ebenso ein Trigger bei jeder künftigen Bindung. Der Claim weist einen solchen
Beleg vor diesem Stichtag unabhängig vom Aufbewahrungsende ab, die Action nennt
den Grund vorher mit festem Text, und `app.destroy_gwg_document_versions`
entfernt freigegebene Verweise vor den Versionen (deren Fremdschlüssel ließ
den DB-Abschluss nach dem Löschen der Bytes sonst scheitern). Löschreif ist
ein Beleg für Kachel, Queue und Worker erst nach seinem Aufbewahrungsende
(`gwgAufbewahrungAbgelaufen`, `dueGwgDeletionDocsWhere`) – dieselbe Grenze wie
in Action und Claim; ein Beleg ohne Aufbewahrungsende bleibt sichtbar.

Ob ein Dokument auch steuerliche Unterlage ist, entscheidet allein
`app.steuerliche_unterlage` (Migration `20261228150200`): Es ist oder war im Tax-CMS
verknüpft oder an fibu gebunden. Anheben, Schutz der Fristangaben, Claim, Action und die
Verlängerung des Object-Locks fragen diese Funktion; die folgenden Absätze gelten deshalb
auch für früher an fibu gebundene Belege (ungeprüfter Entwurf). Ihre Enden hebt die Migration
an. Wie das Tax-CMS sperrt fibu das Löschen seiner Bindungen
(`fibu_document_reference_no_delete`).

Seit dem Angriffsdurchlauf 3d (RT3D-K-01, Migration
`20261021171000`) lässt sich die Frist eines solchen Belegs ab der ersten
Bindung von keiner Rolle mehr senken; vorher waren `created_at` (Anker der
Steuerfrist) und `retention_until` unter der App-Rolle bis zum Vormerken frei
änderbar. Der Trigger `document_tcms_retention_guard`
(`app.guard_tcms_referenced_document_retention`) hält `created_at` und
`tenant_id` jedes Dokuments mit Verweis fest, einen GwG-Beleg mit Verweis in
seiner Klasse und bei seinem Mandanten, und sein Aufbewahrungsende sinkt nie,
wird nie leer, ein fehlendes ersetzt nur ein Ende ab der Steuerfrist (SQLSTATE
23001). Verweise werden nie gelöscht, nur freigegeben
(`tcms_document_reference_no_delete`; Ausnahmen: Tenant-Kaskade und die
freigegebenen Verweise in `app.destroy_gwg_document_versions`); die App-Rolle hat
ohnehin kein `DELETE` (Restore-Invariante). `app.raise_tcms_gwg_evidence_retention`
hebt bei beendetem Mandat zusätzlich auf das Ende der GwG-Frist (1. Januar des
sechsten Jahres nach dem Mandatsende, mindestens nach deutschem Kalenderjahr),
der Trigger `client_tcms_gwg_evidence_retention` bei jedem neuen Mandatsende und
`document_tcms_gwg_evidence_retention`, wenn ein früherer Nachweis zum GwG-Beleg
wird. Ein später zurückgenommenes oder früher eingetragenes Mandatsende verkürzt
die Aufbewahrung dieser Belege damit nicht mehr. Einen Wartungsweg gibt es
nicht; kein Anwendungspfad ändert diese Spalten so. Als zweite Linie verlängert
der Worker-Job `gwg-object-lock-extend` (stündlich, Migration
`20261021171200`) den GOVERNANCE-Lock jeder Objektversion eines solchen Belegs
im GwG-Bucket bis zu seinem Aufbewahrungsende
(`extendObjectLockRetention`, `packages/storage/src/object-lock-extension.ts`:
exakte Version, nur verlängern, nie mit Bypass, nachlesen); den Stand je Version
hält die Owner-only-Tabelle `gwg_object_lock_extension`, ein Fehlschlag kommt im
nächsten Lauf wieder und alarmiert ab der Schwelle der Wartungsjobs
(`SYSTEM_GWG_OBJECT_LOCK_BACKLOG`, Mail an `OPS_ALERT_EMAIL`,
`maintenance` in `/api/health/detail`). Den Altbestand
verlängert der erste Lauf nach dem Update. Die Vernichtungsaktion übersteuert den
Lock eines solchen Belegs nicht mehr (`bypassGovernanceRetention: false`);
nach Ablauf beider Fristen ist er abgelaufen, vorher weist der Speicher das
Löschen ab und der Vorgang bleibt vorgemerkt.

Beim Ersetzen eines Nachweises bleibt die abgelöste Prüfzuordnung ausdrücklich
als historische `GwgIdDocument`-Zeile erhalten. Das Lösen einer irrtümlichen
Zuordnung entfernt dagegen nur diese Verknüpfungszeile; das Dokument und seine
Object-Store-Versionen verbleiben bis zum kontrollierten Vernichtungspfad in
der Mandantenakte.

Der Eintrag eines vernichteten Belegs bleibt unveränderlich. Ausgenommen sind der
Änderungszeitpunkt und seit Migration `20261222132001` der Ablageordner: Er gehört
nicht zum Nachweis der Vernichtung, und ein Ordner mit einem solchen Eintrag ließ
sich sonst nicht löschen. `folder-hidden-documents-db.test.ts` belegt das Löschen,
`gwg-destruction.test.ts` die übrige Sperre.

Trägt ein zugeordneter Nachweis noch ungeschützte ältere Versionen, sichert die
erneute Wahl des Datei-Typs sie unter Object-Lock (DOC-VERSION-IMMUTABILITY-001,
Migration `20261222121003`). Die Datenbank lässt dafür nur die geschützte Kopie
derselben Bytes zu, nicht während einer Vernichtung. `retag-db.test.ts` belegt
beides.

Technische mandatsübergreifende Personenverbindungen werden bei Anonymisierung
des Mandanten getrennt. Beim Abschluss der kontrollierten GwG-Vernichtung
entfallen Verbindungen zu lokalen Personenankern ohne lebende Prüfreferenz;
vollständig unreferenzierte Anker werden gelöscht. Noch aufzubewahrende
Fachsnapshots werden allein durch diese Bereinigung nicht verändert. Die
Verbindungen speichern keine gemeinsamen Namen, Ausweise oder Freigaben.

## Bekannte Abweichungen und Grenzen

- Die Zehnjahresgrenze wird nur in der Queue hervorgehoben. Bleibt die manuelle
  Entscheidung aus, vernichtet TaxTronik die Daten nicht spätestens zu diesem
  Zeitpunkt.
- Der Check-Skelettdatensatz behält unter anderem Status, Risikostufe/-score,
  Gültigkeits- und Freigabedaten sowie Personalreferenzen; auch der
  insert-only Auditnachweis bleibt dauerhaft. Ob und in welchem Umfang diese
  Restdaten selbst von § 8 Abs. 4 GwG erfasst sind oder eine andere Grundlage
  tragen, ist nicht fachlich geklärt.
- Fristen werden auf Aggregat- statt Einzelaufzeichnungsebene berechnet.
- Die physische Löschung aus Backups und wiederhergestellten Altständen ist
  kein Bestandteil des interaktiven Vernichtungspfads.
- Ein GwG-Beleg, der als Altbestand im Tax-CMS verknüpft ist oder war, wird
  erst nach der Freigabe der Verknüpfung und nach Ablauf auch der Steuerfrist
  vernichtet (Produktentscheidung); die Zehnjahresgrenze wird dabei bewusst
  überschritten. Neben der Datenbank hält seit RT3D-K-01 der verlängerte
  GOVERNANCE-Lock die Frist (Job `gwg-object-lock-extend`); scheitert das
  Verlängern, hält sie bis zur Behebung allein die Datenbank (Alarm). Dass der
  eingesetzte Object Store das Verlängern je Objektversion umsetzt, ist nur
  gegen eine Speicherschicht-Attrappe getestet.

Der Implementierungsstatus ist deshalb **teilweise**.

## Fachliche Prüffragen

- Welche minimalen Vernichtungsnachweise dürfen nach der Zehnjahresgrenze noch
  bestehen bleiben und auf welcher Rechtsgrundlage?
- Wie werden konkurrierende längere Aufbewahrungspflichten dokumentiert und
  aufgelöst?
- Muss die Zehnjahresgrenze technisch erzwingbar sein, statt nur zu erinnern?
- Braucht jede Einzelaufzeichnung einen eigenen Feststellungs- und Fristbeginn?
- Wie werden Backups, Replikate und Auditdaten in die vollständige Vernichtung
  einbezogen?
- Wer bestätigt und kontrolliert `mandateEndedAt`?
- Bindung als Nachweis im Tax-CMS: durch Produktentscheidung (Rey Koxha,
  21.10.2026) ersetzt – der Beleg gilt zugleich als steuerliche Unterlage,
  vernichtet wird nach Ablauf beider Fristen. Fachlich zu prüfen bleibt
  (ungeprüft): § 8 Abs. 4 Satz 1 GwG verweist auf andere gesetzliche
  Aufbewahrungspflichten, Satz 2 verlangt die Vernichtung nach spätestens
  zehn Jahren. Wie ist eine zugleich steuerlich benötigte Unterlage nach
  Ablauf dieser Höchstfrist rechtmäßig zu behandeln?
  Sind zehn Jahre (Steuerunterlage) ab der Dokumentanlage das richtige Maß?
- Gilt ein GwG-Beleg, der an fibu gebunden war, ebenfalls als steuerliche Unterlage, auch wenn
  fibu ihn nicht angenommen hat? Wenn ja, acht Jahre wie ein Buchungsbeleg oder zehn?

## Technische Nachweise

`gwg-expiry-check.test.ts` prüft die tatsächlichen Abfragegrenzen des
Worker-Hinweises für Belege und Aufzeichnungen. Das Ankerjahr 2021 beginnt
am 31.12.2020 um 23:00 UTC. Der frühere Testwert lag eine Stunde später.

`page-render.test.tsx`: Gerenderte Regressionen decken vernichtete VERIFIED-, DRAFT- und IN_REVIEW-Skelette sowie verbliebene Vertreter-/WB-/Dokumentdaten ab: keine Bearbeitungs- oder Freigabebereiche und keine erneut sichtbaren Personen-/Dokumentdetails.

`gwg-vernichtung-verweise.test.ts` vernichtet als App-Rolle je Fremdschlüssel auf
`document_version` einen fälligen Beleg und prüft, was aus der verweisenden Zeile wird. Ein neuer
Fremdschlüssel ohne Eintrag macht den Test rot, auch einer auf die Zeilen, die dabei entfallen.
Er belegt außerdem die Steuerfrist eines Belegs, der im Tax-CMS verknüpft oder an fibu gebunden war.
Für beide Herkünfte belegen `actions-db.test.ts` Löschliste, Zurückdatieren und den nicht
übersteuerten Object-Lock, `tcms-gwg-aufbewahrung.test.ts` den Schutz der Fristangaben, das
Mandatsende und den Datenschritt der Migration, `gwg-object-lock-extend-db.test.ts` die Verlängerung.

Retention-Helfer und Tests belegen die Datumsberechnung, laufende Beziehungen,
nie etablierte Onboardings und die Queue. `actions-db.test.ts` führt die
Datei-Vernichtung gegen PostgreSQL aus (nicht gemockt): vollständige
Vernichtung eines fälligen Belegs in der Reihenfolge Claim → Commit → Bytes →
DB-Abschluss, Rücknahme der Vormerkung bei abgelehntem Claim und Abweisung
eines im Tax-CMS verknüpften Dokuments ohne Vormerkung, Audit und Bytes;
`tcms-document-reference-guards.test.ts` den Claim und die DB-Vernichtung bei
gebundenem Altbestand. Die Steuerfrist belegen
`tcms-document-reference-guards.test.ts` (Anheben, Migration, Trigger, Claim
auch ohne angehobenes Aufbewahrungsende, DB-Vernichtung samt freigegebener
Verweise), `actions-db.test.ts` (Abweisung nach der Freigabe, vollständige
Vernichtung nach Ablauf beider Fristen, Stichtag gleich der GoBD-Höherstufung)
und `gwg-retention-count.test.ts` (löschreif erst nach dem Aufbewahrungsende,
Queue und Zählung gleich). RT3D-K-01 belegen `tcms-gwg-aufbewahrung.test.ts`
(jede Regel des Triggers für App-Rolle, Owner-Rolle und Superuser samt
Gegenprobe ohne Verweis, Löschsperre der Verweise mit Tenant-Kaskade und
vorgetäuschtem Vernichtungskontext, Mandatsende samt Zurücknehmen, Vordatieren
und Jahreswechsel, Umklassifizierung zum GwG-Beleg, Datenschritt der Migration)
und `redteam-gwg-retention-rt3d-db.test.ts` (der Angriff: Umschreiben abgewiesen,
Vernichtung vor der Steuerfrist gesperrt); jede Regel ist durch eine Mutation in
der Datenbank belegt. Den verlängerten Object-Lock belegen
`object-lock-extension.test.ts` (Speicherschicht-Attrappe: nur verlängern, ohne
Bypass, Modus bleibt, Nachlesen, exakte Version), `gwg-object-lock-extend-db.test.ts`
(Auswahl, Buchführung, Wiederholung, Nachlauf nach angehobenem Ende, Kaskade bei
der Vernichtung), `gwg-object-lock-extend.test.ts` (Ablauf, Keyset, Zeitbudget,
Protokoll ohne Speicherangaben), `tcms-gwg-aufbewahrung.test.ts` (Rechte, CHECKs
und RLS der Tabelle) und `actions.test.ts`/`actions-db.test.ts` (kein Bypass bei
einem Beleg mit Verweis). Action- und DB-Tests prüfen
Object-Lock, zweiphasigen Claim, konkrete Storage-Versionen, Tenant- und
Fristgrenzen sowie die geplante Bereinigung von Personen- und Checkdaten. Der
DB-Test bestätigt dabei auch, dass der kontrollierte
`destroyed_at`-Übergang über den zugehörigen Purge-Trigger die stabilen
Vertreterdatensätze entfernt. Nicht technisch nachgewiesen ist, dass die
verbleibenden Minimal- und Auditdaten fachlich über die absolute Grenze hinaus
gespeichert werden dürfen.

### Ergänzung: GwG-Bindung einer allgemeinen Mandatsstruktur

Beim bestehenden kontrollierten destroyed_at-Übergang des GwG-Checks löst ein Trigger die Referenz auf die separat geführte allgemeine Strukturversion und entfernt den gebundenen Hash und Übernahmevermerk. Der minimale Bindungsnachweis behält Prüfreferenz, Übernahmerevision, handelnde Person sowie Erstellungs- und Vernichtungszeit; deren weitere Aufbewahrung bleibt Teil der oben beschriebenen offenen Skelett-/Auditfrage. Es entsteht kein neuer Löschscheduler, keine Wiederherstellung gelöschter Bindungsinhalte und keine pauschale Vernichtung der eigenständig geführten allgemeinen Mandatsstruktur.
