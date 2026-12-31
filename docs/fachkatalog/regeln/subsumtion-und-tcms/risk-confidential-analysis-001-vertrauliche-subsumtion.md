---
id: RISK-CONFIDENTIAL-ANALYSIS-001
title: Vertrauliche Subsumtionen nur der vollen Stufe und Zugewiesenen auszugsweise zeigen
domain: subsumtion-und-tcms
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Verschwiegenheit und Subsumtion
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Seite, Liste, Zeitleiste, Dokumente und automatisch erzeugte Wiedervorlagen
    einer vertraulichen Subsumtion geben Titel und Inhalt nur der vollen Stufe
    preis; Zugewiesene sehen ihre Textstelle unter neutralem Titel. Von Hand
    geschriebene Texte, Workflow-Bezeichnungen und das Ausgangsdokument in der
    Mandantenakte prüft die Software nicht.
sources:
  - kind: product_documentation
    citation: Anwenderdokumentation Subsumtion, TCMS und Quantenlos, Vertrauliche Subsumtionen
    path: docs/anwenderdoku/subsumtion-tcms-quantenlos.md
    checked_at: '2026-12-22'
    primary: true
code_refs:
  - apps/web/src/lib/subsumtion-redaction.ts
  - apps/web/src/lib/subsumtion-rights.ts
  - apps/web/src/server/risk/rights.ts
  - apps/web/src/server/risk/delegate.ts
  - apps/web/src/server/risk/delegate-notes.ts
  - apps/web/src/server/risk/los.ts
  - apps/web/src/server/timeline/build.ts
  - apps/web/src/server/timeline/events.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/[analysisId]/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/actions.ts
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/marking-panel.tsx
  - apps/web/src/app/api/staff/clients/[id]/subsumtion/[analysisId]/export/route.ts
  - packages/db/prisma/migrations/20261222119000_confidential_analysis_documents/migration.sql
  - packages/db/prisma/migrations/20261222119001_confidential_analysis_reminders/migration.sql
  - packages/db/prisma/migrations/20261222132000_document_folder_reparent_hidden/migration.sql
  - apps/web/src/app/staff/(protected)/documents/folder-actions.ts
  - packages/db/prisma/migrations/20261228150300_vorgangswaechter_verborgene_zeilen/migration.sql
  - packages/db/prisma/migrations/20261230233300_analysen_und_stapel_je_anweisung/migration.sql
  - packages/db/prisma/rollback/20261230233300_analysen_und_stapel_je_anweisung.sql
test_refs:
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/vertrauliche-analyse-db.test.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/subsumtion/__tests__/workspace-views.test.tsx
  - apps/web/src/server/risk/__tests__/delegate-notes.test.ts
  - apps/web/src/server/risk/__tests__/los-db.test.ts
  - apps/web/src/server/timeline/__tests__/timeline-vertraulich.test.ts
  - apps/web/src/app/staff/(protected)/documents/__tests__/folder-hidden-documents-db.test.ts
  - packages/db/src/__tests__/risk-confidential-documents.test.ts
  - packages/db/src/__tests__/document-title-search-candidates.test.ts
  - packages/db/src/__tests__/verborgene-zeilen.test.ts
  - packages/db/src/__tests__/kennungslisten.test.ts
feature_refs:
  - docs/anwenderdoku/subsumtion-tcms-quantenlos.md
  - docs/development/module/timeline.md
related_rules:
  - ACCESS-CLIENT-MODE-001
  - ACCESS-TENANT-RLS-001
  - RISK-ARCHIVE-SNAPSHOT-001
  - RISK-EXTERNAL-ANONYMIZATION-001
  - TCMS-SAMPLE-PROOF-001
tags:
  - vertraulichkeit
  - subsumtion
  - zugriffsschutz
  - aktenregal
  - wiedervorlage
---

# RISK-CONFIDENTIAL-ANALYSIS-001 — Vertrauliche Subsumtionen nur der vollen Stufe und Zugewiesenen auszugsweise zeigen

## Kurzfassung

Eine Subsumtion lässt sich als vertraulich kennzeichnen. Ihren Inhalt sieht dann
nur, wer volle Bearbeitungsrechte am Mandanten hat. Wer eine einzelne Markierung
zur Recherche zugewiesen bekam, sieht nur diese Textstelle. Titel und
Dokumenttitel zählen zum Inhalt, weil sie den Fall bereits benennen.

## Wann gilt die Regel?

Sie gilt für Kanzleipersonen, die den Mandanten sehen dürfen, bei Subsumtionen mit
dem Kennzeichen „vertraulich“, auch nach der Archivierung. Wer den Mandanten nicht
sehen darf, ist schon nach `ACCESS-CLIENT-MODE-001` ausgeschlossen. Ohne
Kennzeichen bleiben Subsumtion, Aktenregal und Wiedervorlagen wie bisher für alle
mit Mandantenzugriff lesbar. Freigaben an den Mandanten im Portal regelt sie nicht.

## Benötigte Angaben

- Kennzeichen „vertraulich“ der Subsumtion
- Rolle der Person (Admin, Partner) oder Zuständigkeit am Mandanten als
  Berufsträger oder Hauptbearbeiter
- Zuweisung an einer Markierung dieser Subsumtion oder an der Wiedervorlage ihres
  Rechercheauftrags

## Entscheidungslogik

| Wenn                                                       | Dann                                                                                                     | Begründung                                               |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Person hat volle Rechte am Mandanten                       | alles anzeigen                                                                                           | sie verantwortet den Fall                                |
| Person ist nur an Markierung oder Wiedervorlage zugewiesen | nur diese Textstelle, ihre Aufträge und Ergebnisse, neutraler Titel, kein Aktenregal                     | für die Recherche genügt die Stelle                      |
| Person ist unbeteiligt                                     | Seite nicht vorhanden, kein Eintrag in der Liste, in der Zeitleiste neutrales Ereignis ohne Link         | der Titel würde den Fall verraten                        |
| Dokument liegt im Aktenregal der vertraulichen Subsumtion  | in Dokumentenliste, Suche und Abruf nur für die volle Stufe                                              | Rechercheergebnisse tragen den Fall im Titel             |
| Markierung einer vertraulichen Subsumtion wird delegiert   | Wiedervorlage mit neutralem Betreff, Verweisen und Auftragstext, ohne Begriff, Normanker und Zitat       | Wiedervorlagen lesen alle mit Mandantenzugriff           |
| bestehende Subsumtion wird als vertraulich gekennzeichnet  | erzeugte Angaben in vorhandenen Aufträgen, Folgestufen und Stichproben entfernen und Zahl protokollieren | das Kennzeichen darf nicht erst für neue Aufträge wirken |
| Kennzeichen wird aufgehoben                                | Seite, Titel und Dokumente wieder für alle mit Mandantenzugriff; Wiedervorlagen bleiben neutral          | entfernte Angaben stehen weiterhin an der Markierung     |

## Ausnahmen und Grenzfälle

Wird ein Rechercheauftrag an der Wiedervorlage umverteilt, bleibt die Markierung
bei der ersten Person. Die neu zuständige Person liest die Textstelle und reicht
ihr Ergebnis über die Wiedervorlage ein. Einen externen Rechercheauftrag darf sie
nicht auslösen; das erfordert die Zuweisung an der Markierung.

Die Benachrichtigung an die zugewiesene Person nennt den Begriff der Markierung,
weil sie diese Stelle ohnehin sieht. Der Auftragstext der Delegation ist frei
geschrieben und bleibt für alle mit Mandantenzugriff lesbar; das Formular weist
darauf hin.

Löscht eine unbeteiligte Person einen Ordner, in dem auch ein Dokument einer
vertraulichen Subsumtion liegt, wandert es wie der übrige Inhalt in den
übergeordneten Ordner. Weder die Rückmeldung noch das Auditprotokoll nennt es.

Ein Ausgangsdokument, aus dem der Sachverhalt übernommen wurde, liegt in der
Mandantenakte und nicht im Aktenregal der Subsumtion. Es bleibt dort sichtbar.
Soll auch der Mandant als solcher nur wenigen zugänglich sein, ist der Mandant
vertraulich zu kennzeichnen.

Der Text eines Mandantendokuments darf in jede Subsumtion desselben Mandanten
übernommen werden, auch in eine nicht vertrauliche (Entscheidung der Kanzlei vom 28. Dezember 2026, ungeprüfter Entwurf). Voraussetzung ist, dass die übernehmende
Person das Dokument selbst lesen darf. In einer nicht vertraulichen Subsumtion lesen
den Text danach alle mit Mandantenzugriff.

## Beispiele

### Normalfall

Eine Partnerin kennzeichnet die Subsumtion „Selbstanzeige“ als vertraulich und
weist Max Beispiel eine Markierung zu. Er sieht „Vertrauliche Subsumtion“ mit
seiner Textstelle. Eine dritte Person findet weder Eintrag noch Dokument und
liest in den Wiedervorlagen „Risiko-Recherche: Vertrauliche Subsumtion“.

### Grenzfall

Die Subsumtion war offen, und eine Wiedervorlage enthält bereits ein Zitat. Mit
dem Kennzeichnen entfällt es dort. Hat jemand den Inhalt vorher von Hand in eine
andere Wiedervorlage oder in eine Workflow-Bezeichnung geschrieben, bleibt er
stehen und ist manuell zu bereinigen. Der Verweis auf die Subsumtion bleibt in
der Wiedervorlage; für Unbeteiligte führt er auf „nicht gefunden“.

## Umsetzung in TaxTronik

Die Detailseite antwortet Unbeteiligten mit „nicht gefunden“ und kürzt für
Zugewiesene Text, Markierungen, Aufträge und Ergebnisse auf deren Stelle. Eine
einschränkende Datenbankregel auf Dokumenten verlangt für das Aktenregal
vertraulicher Subsumtionen die volle Stufe; die Titelsuche wiederholt sie, weil
sie ohne Zeilenregeln läuft. Beim Kennzeichnen bereinigt eine Datenbankfunktion
die vorhandenen Wiedervorlagen in derselben Transaktion. Bereits vertrauliche
Subsumtionen wurden mit der Migration einmalig bereinigt. Beim Löschen eines
Ordners hängt der Datenbanktrigger `document_folder_reparent_documents` alle
Dokumente um, auch die der löschenden Person verborgenen.

Ungeprüfter Entwurf (28. Dezember 2026): Schreibende Aktionen prüfen zuerst den
Mandantenzugriff und melden erst danach den Stand der Analyse, etwa dass sie archiviert ist.

Ungeprüfter Entwurf (28. Dezember 2026): Die Bereinigung erfasst auch Wiedervorlagen, die
der handelnden Person verborgen sind. Sie wirkt nur bei gesetztem Kennzeichen und nur für
Kanzleipersonen mit Zugriff auf den Mandanten.

Seit `20261230233300_analysen_und_stapel_je_anweisung` bestimmt die Datenbank die für die Person
sichtbaren Analysen einmal je Anweisung (`app.visible_risk_analysis_ids()`); die Policy auf
`document` und die Titelsuche fragen dieselbe Funktion. Der Kreis der Berechtigten bleibt gleich.
Gehört die Analyse zu einem verborgenen oder gelöschten Mandanten, bleibt auch ihr Dokument
verborgen. Dokumente einer Analyse ohne Mandant sieht wie die Analyse nur die Leitung
(`ACCESS-CLIENT-MODE-001`), gleich ob die Kanzlei vertrauliche Mandanten hat: Den Bezug verliert
eine Analyse nur, wenn ihr Mandant endgültig gelöscht wird, und ob er vertraulich war, ist dann
nicht mehr bekannt. Personal kann die Funktion selbst aufrufen; sie nennt deshalb nur Sichtbares
(`kennungslisten.test.ts`).

## Bekannte Abweichungen und Grenzen

Die Umsetzung ist teilweise. Frei geschriebene Texte in Wiedervorlagen,
Wortmeldungen und Workflows werden nicht auf vertrauliche Inhalte geprüft. Auch
Unbeteiligte erfahren über die Zeitleiste, dass es eine vertrauliche Subsumtion
gibt. Auditprotokolle behalten Begriff und Titel; sie sehen nur
Admins und Partner.

## Fachliche Prüffragen

- Genügt für Zugewiesene die einzelne Textstelle, oder brauchen sie weiteren
  Kontext?
- Soll die Zeitleiste für Unbeteiligte auch das neutrale Ereignis weglassen?
- Soll ein Ausgangsdokument mit der Subsumtion vertraulich werden?

## Technische Nachweise

Die Datenbanksuite der Webanwendung ruft Seite, Liste, Zeitleiste und
Dokumentenliste als unbeteiligte, zugewiesene und voll berechtigte Person auf und
prüft Delegation sowie nachträgliches Kennzeichnen. Die Suiten in `packages/db`
prüfen die Dokumentregel für Lesen, Ändern und Anlegen mit der App-Rolle und die
Übereinstimmung der Titelsuche. `folder-hidden-documents-db.test.ts` löscht
Ordner mit je einem verborgenen Dokument als Person ohne Recht daran. Sie belegen
keine fachliche Freigabe.
