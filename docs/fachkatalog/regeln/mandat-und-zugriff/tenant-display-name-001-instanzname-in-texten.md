---
id: TENANT-DISPLAY-NAME-001
title: Die betreuende Stelle in Texten mit dem Namen der Instanz statt mit „Kanzlei“ bezeichnen
domain: mandat-und-zugriff
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Produktverantwortung Mandantenkommunikation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand 18.12.2026 (ungeprüfter Entwurf, E21): Eine zentrale Funktion macht
    aus tenant.name den angezeigten Namen der Instanz (Steuer- und Bidi-Zeichen
    entfernt, Leerraum zusammengezogen, höchstens 80 Zeichen, Rückfall
    „Kanzlei“). Mandanten-E-Mails erhalten ihn als Platzhalter {{tenant.name}};
    Ersatztexte und unveränderte Standardvorlagen nennen ihn statt „Ihre
    Kanzlei“ bzw. „Ihre Steuerkanzlei“. Die Kernseiten des Mandantenportals
    und die E-Mail-Vorlagenverwaltung zeigen ihn. Offen: Tax-CMS-Bereich des
    Portals, öffentliche Mandantenseiten (GwG-Erfassung, Vollmacht,
    Personalfragebogen), Staff-Bereich, PDFs, Prüferansicht und Worker-Texte.
sources:
  - kind: product_documentation
    citation: >-
      Prüfbericht E21 vom 18.12.2026 mit der Entscheidung von Rey Koxha
      (fibu-Bericht D-53, Präzisierung „es sollte einfach der Mandantenname
      kommen“)
    path: docs/reviews/2026-12-18-instanzname-e21.md
    checked_at: '2026-12-18'
    primary: true
code_refs:
  - packages/db/src/instanz-name.ts
  - apps/web/src/server/settings/instanz-name.ts
  - apps/web/src/server/settings/layout-settings.ts
  - apps/web/src/components/instanz-name.tsx
  - packages/mail/src/dispatch.ts
  - apps/web/src/server/workflows/execute-step.ts
  - packages/db/prisma/migrations/20261218120000_instanzname_mail_vorlagen/migration.sql
  - packages/mail/src/request-opened.ts
  - packages/mail/src/tcms-vorlagen.ts
  - apps/web/src/server/appointments/client-mail.ts
  - apps/web/src/server/auth/magic-link.ts
  - apps/web/src/server/inbox/client-notification.ts
  - apps/web/src/app/portal/(protected)/layout.tsx
  - apps/web/src/app/api/portal/ical/[token]/route.ts
  - apps/web/src/app/portal/(protected)/appointments/request-form.tsx
  - apps/web/src/app/portal/(protected)/bwa/page.tsx
  - apps/web/src/app/portal/(protected)/forms/page.tsx
  - apps/web/src/app/portal/(protected)/forms/[id]/page.tsx
  - apps/web/src/app/portal/(protected)/inbox/page.tsx
  - apps/web/src/app/portal/(protected)/interactions/actions.ts
  - apps/web/src/app/portal/(protected)/invoices/page.tsx
  - apps/web/src/app/portal/(protected)/requests/page.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/page.tsx
  - apps/web/src/app/portal/(protected)/requests/[id]/response-form.tsx
  - apps/web/src/app/portal/(protected)/settings/actions.ts
  - apps/web/src/app/portal/(protected)/steuer/page.tsx
  - apps/web/src/app/staff/(protected)/clients/[id]/requests/actions.ts
  - apps/web/src/app/staff/(protected)/invoices/actions.ts
test_refs:
  - apps/web/src/server/settings/__tests__/instanz-name.test.ts
  - packages/mail/src/__tests__/dispatch-instanzname.test.ts
  - apps/web/src/server/workflows/__tests__/execute-step.test.ts
  - apps/web/src/server/appointments/__tests__/client-mail.test.ts
  - apps/web/src/app/__tests__/error-pages.test.tsx
  - apps/web/src/app/api/portal/ical/[token]/__tests__/route.test.ts
  - apps/web/src/app/portal/(protected)/dashboard/__tests__/page.test.tsx
  - apps/web/src/app/staff/(protected)/admin/email-templates/__tests__/editor.test.tsx
  - apps/e2e/tests/29-instanzname.spec.ts
  - apps/web/src/app/portal/(protected)/requests/[id]/__tests__/internal-comment-visibility.test.ts
  - apps/web/src/server/privacy/__tests__/consent-policy-ui.test.ts
feature_refs:
  - docs/anwenderdoku/erste-schritte.md
related_rules:
  - MAIL-OUTBOX-001
  - ACCESS-TENANT-RLS-001
tags:
  - instanzname
  - mandantenkommunikation
  - mandantenportal
  - e-mail
  - mandantenfähigkeit
---

# TENANT-DISPLAY-NAME-001 — Die betreuende Stelle in Texten mit dem Namen der Instanz statt mit „Kanzlei“ bezeichnen

## Kurzfassung

Eine Instanz der Konsole ist eine betreuende Stelle; sie ist nicht immer eine
Steuerkanzlei. Texte an Mandantinnen bezeichnen diese Stelle deshalb nicht mit
dem Gattungswort „Kanzlei“, sondern mit dem Namen der Instanz aus `tenant.name`
(„Muster Steuerberatung hat geantwortet“ statt „Ihre Kanzlei hat geantwortet“).
Fehlt der Name, steht weiter „Kanzlei“. Diese Regel ist eine
Produktentscheidung zur Darstellung; sie trifft keine fachliche oder rechtliche
Aussage über die Stelle.

## Wann gilt die Regel?

Die Regel gilt für sichtbare Texte, die die betreuende Stelle als Ganzes
bezeichnen: Seiten und Hinweise im Mandantenportal, Ersatztexte und
Standardvorlagen der E-Mails an Mandantinnen, Beschreibungen im Kalender-Feed
des Portals und Texte der Verwaltung, die die Instanz meinen.

Sie gilt nicht für feste Begriffe: Rollen- und Akteursbezeichnungen (etwa
„Kanzleiperson“ oder die Akteursart `KANZLEI` im Vertrag mit fibu), Namen von
Vorlagen in der Verwaltung, Code-Bezeichner, Rechtstexte und versionierte
Hinweisfassungen mit eigenem Nachweis (Datenschutzhinweise, Vollmachtstext,
Einwilligungskatalog), Fachkatalog und Berichte. Sie ersetzt keinen frei
gewählten Begriff und nicht den Anzeigenamen des Brandings.

## Benötigte Angaben

- `tenant.name` des eigenen Tenants (RLS-Policy `tenant_self_read`)
- der Text, in dem die Stelle genannt wird, und seine Ausgabeform (React-Text,
  Markdown-Mail, Betreff, iCalendar)

## Entscheidungslogik

| Wenn                                                                      | Dann                                                                                     | Begründung                                                     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `tenant.name` ist gesetzt und nach der Bereinigung nicht leer             | angezeigt wird der bereinigte Name                                                       | Entscheidung E21: „es sollte einfach der Mandantenname kommen“ |
| `tenant.name` fehlt, ist leer oder enthält nur Leerraum und Steuerzeichen | angezeigt wird „Kanzlei“                                                                 | klarer Rückfall, bisheriges Wort                               |
| der Name enthält Zeilenumbrüche, Tabulatoren oder geschützte Leerzeichen  | sie werden zu einem Leerzeichen zusammengezogen, Ränder getrimmt                         | Betreff und Fließtext bleiben einzeilig                        |
| der Name enthält Steuer-, Bidi- oder Nullbreite-Zeichen                   | sie werden entfernt                                                                      | keine verdeckte oder umgedrehte Anzeige                        |
| der Name ist länger als 80 Zeichen (Unicode-Codepunkte)                   | er wird auf 79 Zeichen gekürzt, Leerraum am Ende entfernt, „…“ angehängt                 | Betreff, Schaltflächen und Kopfzeilen bleiben lesbar           |
| eine Mail-Vorlage enthält `{{tenant.name}}`                               | der Versand setzt den zentral bereinigten Namen ein, auch gegen einen Wert des Aufrufers | eine Quelle, gleiche Regeln in Web-App und Worker              |
| der Name wird in Markdown-Mails, HTML oder iCalendar ausgegeben           | er wird als Text escapt (Markdown-Escape, React-Text, iCalendar-Escape)                  | Name ist Datenwert, kein Markup                                |
| eine gespeicherte Standardvorlage ist unverändert                         | Betreff bzw. Text werden auf die Fassung mit `{{tenant.name}}` umgestellt                | Kanzlei-Änderungen bleiben unberührt                           |
| die Kanzlei hat Betreff oder Text einer Vorlage geändert                  | diese Fassung bleibt, auch wenn sie „Kanzlei“ enthält                                    | keine stille Änderung eigener Texte                            |

## Ausnahmen und Grenzfälle

Der Name ist der Name des Tenants, nicht der Name eines Mandanten der Instanz
und nicht der frei pflegbare Anzeigename des Brandings. Das Branding fällt ohne
eigenen Eintrag ebenfalls auf `tenant.name` zurück; mit eigenem Eintrag können
Sidebar und Texte verschiedene Namen zeigen. `tenant.name` ist in der
Oberfläche nicht änderbar; er stammt aus der Einrichtung (`TENANT_NAME`).

Ein Eigenname braucht keinen Artikel. Sätze sind deshalb so gebaut, dass der
Name als Subjekt oder nach einer Präposition steht („Nachricht an Muster
Steuerberatung“, „Rechnungen von Muster Steuerberatung“), nicht im Genitiv
(„Ihrer Kanzlei“). Der Rückfall „Kanzlei“ liest sich in diesen Sätzen wie ein
Name.

Fachliche Hinweise bleiben inhaltlich gleich; nur die Bezeichnung der Stelle
ändert sich (etwa „Ihre Rückmeldung wird von Muster Steuerberatung geprüft. Sie
legt keinen Einspruch ein …“). Logs, Audit-Einträge und n8n-Ereignisse werden
nicht um den Namen ergänzt.

## Beispiele

### Normalfall

`tenant.name` ist „Muster Steuerberatung“. Das Portal zeigt „Übersicht über
offene Anforderungen von Muster Steuerberatung.“, die Schaltfläche heißt
„Nachricht an Muster Steuerberatung“, und der Login-Link endet mit „Mit
freundlichen Grüßen / Muster Steuerberatung“.

### Grenzfall

`tenant.name` ist leer. Das Portal zeigt „Nachricht an Kanzlei“; Mails grüßen
mit „Kanzlei“. Hat die Kanzlei die Vorlage „Antwort auf Anforderung“ früher
selbst geändert, bleibt ihr Text mit „Ihre Kanzlei“ stehen, bis sie ihn
anpasst.

## Umsetzung in TaxTronik

`instanzAnzeigename` in `packages/db/src/instanz-name.ts` ist die einzige
Stelle, die aus dem gespeicherten Namen den angezeigten macht;
`leseInstanzNameTx` liest ihn in einer bestehenden Transaktion. Die Web-App
liest ihn über die Layout-Einstellungen (`readInstanzName`, request-scoped,
Tenant-Name im 60-Sekunden-Branding-Cache) bzw. `readInstanzNameTx` in
Server-Actions; Client-Komponenten bekommen ihn als Prop oder im Portal über
`InstanzNameProvider`. Der Mail-Versand (`sendTemplateMail`) liest Vorlage und
Name im selben Systemkontext und setzt `tenant.name`; Workflow-Mails setzen
ihn beim Rendern der Empfänger-Snapshots. Die Migration
`20261218120000_instanzname_mail_vorlagen` stellt 15 Standardvorlagen nur dann
um, wenn Betreff bzw. Text noch genau dem geseedeten Standard entsprechen.

## Bekannte Abweichungen und Grenzen

Teilweise umgesetzt (erster Pull-Request). Noch mit dem Gattungswort: der
Tax-CMS-Bereich des Portals einschließlich der gemeinsamen Zustands- und
Statustexte, die öffentlichen Mandantenseiten der GwG-Erfassung, der
Vollmachtssignatur und des Personalfragebogens, die Prüf-Link-Seite, der
Staff-Bereich, PDFs, die Prüferansicht, Fehlermeldungen in Server-Actions
außerhalb der umgestellten Portalseiten und Texte des Workers. Der
Autor-Rückfall „Kanzlei“ in der Mandantenpost und „Kanzleidokument“ sind als
Grenzfälle offen. Von der Kanzlei geänderte Vorlagen behalten ihren Text. Ein
geänderter `tenant.name` erscheint in der Web-App erst nach Ablauf des
Branding-Caches.

## Fachliche Prüffragen

- Ist der Name des Tenants in jeder Instanz der richtige Name gegenüber
  Mandantinnen, oder braucht es einen eigenen, gepflegten Namen?
- Soll der Rückfall „Kanzlei“ bleiben, wenn die Instanz keine Kanzlei ist?
- Sollen von der Kanzlei geänderte Vorlagen einen Hinweis auf
  `{{tenant.name}}` bekommen?

## Technische Nachweise

Die Unit-Tests der zentralen Funktion belegen Rückfall, Bereinigung,
NFC-Normalisierung, die Grenze von 80 Zeichen ohne getrennte Ersatzpaare und
den Leseweg über tenant.name statt Branding samt Cache. Die Versandtests
belegen `{{tenant.name}}` in Vorlage und Ersatztext, das Überschreiben eines
Aufruferwerts, Rückfall, Kürzung, Markdown-Escape und das unveränderte
n8n-Ereignis; der Workflow-Test die Variablen der Empfänger-Snapshots. Der
Terminmail-Test belegt, dass die Migration genau den alten Standard auf den
Ersatztext umstellt. Seiten-, Fehlerseiten-, iCalendar- und Editor-Tests
belegen die Texte. Die E2E-Probe belegt am laufenden System Portal, Login-Mail
und Vorlagenverwaltung mit dem Namen aus der Datenbank.
