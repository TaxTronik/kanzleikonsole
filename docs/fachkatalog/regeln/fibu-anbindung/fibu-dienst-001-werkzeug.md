---
id: FIBU-DIENST-001
title: fibu als Dienst – fachliche Entscheidungen der Buchführung trifft der Dienst, die kanzleikonsole zeigt an und schaltet
domain: fibu-anbindung
rule_type: product_rule
jurisdiction: DE
validity:
  valid_from: null
  valid_until: null
professional_owner_role: Berufsträger Finanzbuchführung und Kanzleiorganisation
professional_review:
  status: unreviewed
  reviewer: null
  reviewed_at: null
  reviewed_content_hash: null
implementation:
  status: partial
  summary: >-
    Stand F5 (ADR 0016) – Die Finanzbuchführung läuft im eigenen Dienst fibu
    mit eigener Datenbank, Prüfkette und eigenem Fachkatalog. Die
    kanzleikonsole ruft ihn nur, wenn der Tenant das Modul fibu eingeschaltet
    hat und der Betrieb ihn bereitstellt (FIBU_DEPLOYMENT managed oder
    external); sonst gibt es weder Aufruf noch Seite. Sie übernimmt Antworten
    und Fehlergründe des Dienstes aus dem vendorten Vertrag mit festen Texten
    und rechnet keine fachlichen Ergebnisse nach. Konfiguration, Dienst-Token
    und Signaturschlüssel werden beim Start geprüft; Meldungen nennen weder
    Inhalt noch Pfad. Der Gesundheitscheck meldet den Zustand des Dienstes.
    Stand F6 – Seiten und Navigation (Arbeitsliste, Reiter Finanzbuchführung
    und taxone der Mandantenakte, „Mein Betrieb“ im Portal) erscheinen nur bei
    eingeschaltetem Modul und bereitgestelltem Dienst; eine direkt
    aufgerufene Seite zeigt ohne Dienst einen festen Hinweis und ruft nichts
    auf. Mit bereitgestelltem Dienst zählt der Gesundheitscheck in der Kanzlei zur
    Bereitschaft von /api/health. Einrichtung, Freischaltung von taxone,
    Rahmendaten und Betriebe übermitteln vorher die Stammdaten des Mandanten
    nach derselben Regel wie der Worker; ein nicht zugelassener oder
    anonymisierter Mandant wird nicht übertragen, die Aktion endet dann mit
    fester Meldung. Der Worker meldet anonymisierte Mandanten mit dem Merkmal
    anonymisiert an fibu. Bei TAXONE_ABGELEHNT zeigen die taxone-Bereiche die
    bereinigte Meldung des Dienstes (Entscheidung F6, beibehalten mit Reys Freigabe E3.3 vom 18.12.2026); alle
    übrigen Gründe bleiben feste Texte.
    Stand E3 (ungeprüfter Entwurf) – Abgewiesene Eingaben (400) zeigen den
    festen Text zum Prüfcode des Vertrags, mit Zeile aus dem Feldpfad; ein
    Hinweis „Kein Zugriff“ nennt den festen Text zum Verweigerungsgrund;
    gescheiterte Exportaufträge zeigen den festen Text zum Fehlercode. Portal
    und Prüferansicht antworten auf nicht vorhandene Seiten mit HTTP 404, die
    Prüferansicht auch bei ausgeschaltetem Modul und bei einer Freigabe, die
    fibu nicht mehr gelten lässt. Rückfragen der Mandantin führt das
    Postfach der Konsole; fibu erhält nur Thread- und Nachrichten-ID. Der
    Admin-Bereich zeigt das Lebenszeichen der Worker von Konsole und fibu.
    Stand E13 (ungeprüfter Entwurf) – Die Konsole stempelt die Tagessiegel
    von fibu: Der Worker-Job fibu-zeitstempel holt als Systemakteur die
    Siegel ohne Zeitstempel, stempelt ihren Stempelwert mit der TSA aus den
    Einstellungen, prüft die Antwort gegen die Vertrauensanker der Konsole und
    liefert nur dann ab; ein lokaler Entwicklungsstempel liefert nichts ab.
    Fehler beenden den Lauf des Tenants, der nächste Lauf versucht erneut.
    Für fibu richtet der Betrieb keinen Zeitstempeldienst mehr ein; doctor
    warnt bei Siegeln ohne Zeitstempel nach 36 Stunden.
    Stand 22. Dezember 2026 (FP-L1-N02, FP-G2-N02, ungeprüfter Entwurf) – Die
    Wiederherstellung der fibu-Datenbank ersetzt die bisherige erst nach
    Einspielen und Prüfung der Siegelschlüssel. Ohne gültigen Stand sperrt ein
    Merker Start, Migration, Rotation und Sicherung von fibu. Eine leere Datenbank gilt
    nur dann als erster Start, wenn weder Sicherungsstempel noch Dump noch ein
    Full-Backup mit fibu-Dump belegt ist (nachweislich leere Dumps zählen nicht); es entstehen keine
    neuen Bücher neben gesicherten, auch nicht durch einen Neustart von Hand. Vorhandene Daten erkennt der Betrieb auch in
    einem von Hand angelegten Volume; liegen sie unter anderem Namen, endet
    jeder Lauf mit Fehler statt ohne Sicherung oder mit neuem Siegelschlüssel. Wiederherstellung, deploy, Rotation und
    Sicherung laufen nie gleichzeitig; Anzeigen und Protokolle aus einem zweiten
    Terminal stören sie nicht. Signale beenden die Wiederherstellung an
    jeder Stelle; Bücher, die sich nicht sichern lassen, ersetzt sie nur nach
    ausdrücklicher Bestätigung und hebt sie auf, und
    fibu-api startet erst, wenn der neue Stand geprüft und der Merker entfernt
    ist. Das Full-Backup der Konsole lehnt bei offenem Merker ab, bevor es
    Dienste anhält, und enthält den Sicherungsstempel, damit auch ein neuer Host
    keine leeren Bücher beginnt. Ein Stempel, der nachweislich nur eine leere
    Datenbank belegt, bleibt draußen. Verweigert die Datenbank fibu nur die
    Verbindung, gilt sie nicht als beschädigt. Mit dem Merker verlieren die
    fibu-Dienste ihre Datenbankverbindung sofort; noch laufende stoppt der Abbruch. Die tägliche Sicherung
    (FP-L1-N10) entsteht lokal auch ohne Object Store, meldet dann einen Fehler
    und lässt immer die eingestellte Zahl brauchbarer Dumps stehen. Ein Schreibfehler,
    etwa auf voller Platte, ersetzt nie Zugangsdaten oder Siegelschlüssel durch
    unvollständige Dateien.
    Stand 22. Dezember 2026 (FP-A5-06, ungeprüfter Entwurf) – Fehler eines
    Mandanten sperren fibu nicht für andere: Aufrufe ohne Antwort pausieren nur ihn, alle erst, wenn fibu
    fünf verschiedenen Mandanten in Folge gar nicht antwortet. Auf Vorgänge mit PDF-Druck wartet die
    Konsole bis zu 45 Sekunden, beim Download einer Vorschau bis zu 60 (FP-A4-02). Einstellungen → Integrationen zeigt
    anhaltende Störungen des fibu-Workers und weist darauf hin, wenn er sich nicht mehr meldet.
    Stand 22. Dezember 2026 (FP-A5-02, FP-A9-11, FP-G2-N03, ungeprüfter
    Entwurf) – Der Worker meldet nicht zugelassene Mandanten als ruhend und
    nach der Zulassung wieder als aktiv. Hat fibu den zuletzt angenommenen
    Stand nicht mehr (Wiederherstellung aus einer Sicherung), sendet er alle
    Mandanten erneut; ein verlorener Merker kostet nur Anfragen. Fällt fibu
    aus, endet der Lauf nach wenigen Anfragen, und der nächste prüft denselben
    Abschnitt. Lehnt fibu den Zeitstempel eines Siegels ab, stempelt der Lauf
    die übrigen weiter (FP-A9-12); erst fünf Ablehnungen in Folge beenden ihn.
    Stand 23. Dezember 2026 (FP-A5-01, ungeprüfter Entwurf) – Bricht fibu einen
    Schritt an seinem Zeitlimit ab (503 ZEITLIMIT), sagt die Oberfläche, dass
    nichts geändert ist und der Schritt sofort wiederholt werden kann.
    Stand 23. Dezember 2026 (FP-A4-02, ungeprüfter Entwurf) – Antwortet beim
    Speichern ein Proxy statt fibu mit 502, 503 oder 504, sagt die Oberfläche,
    dass der Ausgang offen ist und zuerst der Stand zu prüfen ist. Dasselbe
    gilt für jedes 500 von fibu selbst.
    Stand 23. Dezember 2026 (Nachtrag zu FP-A9-11, ungeprüfter Entwurf) –
    Scheitert die Abfrage, ob fibu den zuletzt angenommenen Stand noch hat,
    sendet der Worker nichts und fragt im nächsten Lauf erneut, zuerst
    Mandanten, zu denen fibu zuletzt geantwortet hat.
    Stand 23. Dezember 2026 (Nachtrag zu FP-G2-N03 und FP-A9-12, ungeprüfter
    Entwurf) – Ein Mandant, an dem fibu immer scheitert, hält die Stammdaten der
    übrigen nicht mehr auf; der nächste Lauf versucht ihn zuletzt. Dasselbe
    gilt für die Zeitstempel der Siegel.
    Stand 23. Dezember 2026 (FP-A9-04, ungeprüfter Entwurf) – „Keine Steuer“
    im klassischen Modus geht ausdrücklich an fibu und bucht nicht mehr die
    Steuer des vorher gewählten Zwecks.
    Stand 24. Dezember 2026 (Prüfung der Runde 2, ungeprüfter Entwurf) – Die
    manuelle Buchung nimmt Privatnutzung, Entnahmen und privat bezahlte
    Ausgaben mit Art, Tag und Nachweis der Bewertung an.
    Stand 26. Dezember 2026 (Vertragsstand fibu 4dfb2b3, ungeprüfter Entwurf) –
    Passt ein Schritt nicht zum Bearbeitungsstand, nennt die Oberfläche die
    Ursache des Dienstes mit festem Text statt einer Liste möglicher Gründe.
    Eine Neubuchung übernimmt den Text des Originals unverändert, die
    AfA-Buchung schlägt die Konten vor, die fibu am Anlagegut nennt.
    Stand 28. Dezember 2026 (ADR 0017, ungeprüfter Entwurf) – fibu nennt seinen
    Vertragsstand; Verbindungsprüfung, doctor und fibu status sagen, ob fibu oder
    die Konsole älter ist. Transport und Ablauf von Seite, Aktion und Route teilt
    fibu mit dem Tax-CMS. Scheitert eine mehrstufige Aktion nach dem ersten
    Schreibzugriff, lädt die Seite den Stand neu.
    Stand 29. Dezember 2026 (ungeprüfter Entwurf) – fibu führt Dienst-Token und
    Schlüssel je Aufrufer (Kanzlei, Portal). Weist fibu einen Zugang deshalb ab,
    zeigt die Konsole „derzeit nicht erreichbar“ und nennt Token und Schlüssel
    in der Verbindungsprüfung; als fehlendes Recht der Person gilt das nie. Der
    Betrieb legt für Kanzlei und Portal je einen eigenen Zugang an, erneuert sie
    getrennt und stellt die Listen einer bestehenden Anlage beim Wechsel der Images
    um. Die Bereitschaft des Portals hängt nicht an fibu.
sources:
  - kind: product_documentation
    citation: ADR 0016 – Finanzbuchführung als eigener Dienst fibu, Entscheidungen 1, 2 und 6
    path: docs/adr/0016-fibu-als-eigener-dienst.md
    checked_at: '2026-12-16'
    primary: true
  - kind: product_documentation
    citation: Betrieb des fibu-Dienstes (Einrichtung, Betriebsarten, Sicherung)
    path: docs/operations/fibu-betrieb.md
    checked_at: '2026-12-16'
    primary: false
code_refs:
  - 'apps/web/src/app/staff/(protected)/fibu/page.tsx'
  - apps/web/src/server/fibu/dienst.ts
  - apps/web/src/server/fibu/zustand.ts
  - apps/web/src/server/fibu/ungueltig-texte.ts
  - apps/web/src/server/fibu/ursache-texte.ts
  - apps/web/src/server/fibu/taxone/rueckfragen.ts
  - apps/web/src/server/fibu/taxone/fragen.ts
  - apps/web/src/server/fibu/taxone/fragenstand.ts
  - apps/web/src/server/fibu/taxone/kontofrage.ts
  - apps/worker/src/jobs/taxone-rueckfrage.ts
  - 'apps/web/src/app/portal/(protected)/taxone/_aktionen/fragen.ts'
  - 'apps/web/src/app/portal/(protected)/taxone/_aktionen/rahmen.ts'
  - apps/web/src/server/fibu/taxone/sichten.ts
  - apps/web/src/server/rate-limit/index.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/jahresabschluss/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/rueckmeldung.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/euer-wirkung.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/zuordnung.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/posting-components.tsx'
  - apps/web/src/server/health/worker-lebenszeichen.ts
  - 'apps/web/src/app/staff/(protected)/admin/jobs/page.tsx'
  - 'apps/web/src/app/staff/(protected)/admin/settings/integrations/page.tsx'
  - 'apps/web/src/app/staff/(protected)/admin/settings/integrations/presentation.ts'
  - apps/web/src/server/fibu/aktion.ts
  - apps/web/src/server/fibu/portal-aktion.ts
  - apps/web/src/server/fibu/seite.ts
  - apps/web/src/server/fibu/portal-seite.ts
  - apps/web/src/server/fibu/seitenabruf.ts
  - apps/web/src/server/fibu/route.ts
  - apps/web/src/server/fibu/portal-route.ts
  - apps/web/src/server/fibu/routenabruf.ts
  - packages/config/src/env-schema.ts
  - packages/db/src/tenant-modules.ts
  - apps/web/src/lib/module-registry.ts
  - apps/web/src/server/settings/modules.ts
  - 'apps/web/src/app/staff/(protected)/admin/settings/modules-actions.ts'
  - apps/web/src/server/health/bereitschaft.ts
  - apps/web/src/server/health/checks.ts
  - .forgejo/workflows/ci.yml
  - scripts/fibu/vertragstest.sh
  - scripts/fibu/dienst-lib.sh
  - packages/tax/src/steuerregion.ts
  - apps/worker/src/jobs/fibu-stammdaten.ts
  - apps/worker/src/jobs/fibu-stammdaten-abgleichen.ts
  - apps/worker/src/jobs/fibu-stammdaten-deps.ts
  - apps/worker/src/fibu/ausfall.ts
  - apps/worker/src/fibu/systemakteur.ts
  - apps/worker/src/scheduler.ts
  - apps/worker/src/jobs/fibu-zeitstempel.ts
  - apps/worker/src/jobs/fibu-zeitstempel-stempeln.ts
  - apps/worker/src/fibu/dienst.ts
  - apps/worker/src/tsa-port.ts
  - packages/config/src/job-queues.ts
  - scripts/ops/fibu.sh
  - scripts/ops/dienst.sh
  - scripts/ops/compose.sh
  - scripts/ops/betrieb.mts
  - apps/web/src/server/fibu/stammdaten.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/einrichtung.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/_aktionen/taxone.ts'
  - apps/web/src/server/fibu/taxone/aktion.ts
  - apps/web/src/components/fibu/zustand.tsx
  - apps/web/src/lib/navigation-registry.ts
  - 'apps/web/src/app/staff/(protected)/layout.tsx'
  - 'apps/web/src/app/portal/(protected)/layout.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/page.tsx'
  - apps/web/src/app/api/health/route.ts
  - apps/web/src/app/api/health/detail/route.ts
  - packages/fibu-client/src/client.ts
  - packages/fibu-client/src/datei.ts
  - apps/web/src/server/fibu/anbindung.ts
  - apps/worker/src/module-gate.ts
  - packages/http-utils/src/dienst-client/index.ts
  - packages/http-utils/src/dienst-client/fehler.ts
  - packages/http-utils/src/dienst-client/antwort.ts
  - packages/http-utils/src/dienst-client/ziel.ts
  - packages/http-utils/src/mandanten-schutzschalter.ts
  - apps/web/src/server/dienstanbindung/dienst.ts
  - apps/web/src/server/dienstanbindung/seite.ts
  - apps/web/src/server/dienstanbindung/aktion.ts
  - apps/web/src/server/dienstanbindung/route.ts
  - scripts/vendor/sync-kern.mjs
  - scripts/ops/tcms.sh
  - scripts/ops/doctor.sh
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/einstellungen/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/feldnamen.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/ungespeichert.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/use-fibu-action.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/entwurfsstand.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/belege.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/document-picker.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/document-search.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/correction-prefill.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/manual-entry-dialog.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/manual-lines.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/free-transactions.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/befuellung.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/free-in-period.tsx'
  - apps/web/src/server/fibu/blaettern.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/listen-seiten.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/belege/titelsuche.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/buchungen/[batchId]/_workbench/reference-field.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/pruefung/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/feld.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/gesellschafter.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/gesellschafter/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/gesellschafter/personen-formulare.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/gesellschafter/personen.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_aktionen/anlagen.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/bestand.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/neu/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/[anlageId]/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/[anlageId]/angaben.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/[anlageId]/aendern/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/anlage-form.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/anlage-angaben.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/anlage-dialoge.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/berichtigung.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/rueckmeldung.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/afa-plan.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/anlagen/afa-buchen.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/vat-year-form.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/umsatzsteuerjahr.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/uebersicht-hinweise.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/steuerdaten.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/steuern/_components/steuer-hinweise.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/export-form.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/jahresabschluss/pruefungsbestaende.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/beginnmonat.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/betreuung/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/_components/bankkonten.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/konten/page.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/konten/filter.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/pruefung/pruefungsfall.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/_components/bezeichnungen.ts'
  - apps/web/src/server/fibu/taxone/pfade.ts
test_refs:
  - apps/worker/src/__tests__/fibu-ausfall.test.ts
  - apps/web/src/server/fibu/__tests__/zustand.test.ts
  - apps/web/src/server/fibu/__tests__/seite.test.ts
  - apps/web/src/server/dienstanbindung/__tests__/portalseite-db.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/rueckfragen.test.ts
  - apps/worker/src/jobs/__tests__/taxone-rueckfrage.test.ts
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/aktionen.test.ts'
  - apps/web/src/server/fibu/taxone/__tests__/fragen-ohne-verlauf.test.tsx
  - apps/web/src/server/rate-limit/__tests__/portal-kontingente.test.ts
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/seiten.test.tsx'
  - 'apps/web/src/app/portal/(protected)/taxone/__tests__/kontofragen.test.tsx'
  - apps/web/src/server/fibu/taxone/__tests__/sichten.test.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/__tests__/aktionen.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/buchungen-seiten.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/posting-components.test.tsx'
  - apps/web/src/server/health/__tests__/worker-lebenszeichen.test.ts
  - apps/web/src/__tests__/seiten-statuscodes.test.ts
  - apps/web/src/__tests__/seiten-kennungen.test.ts
  - apps/e2e/tests/28-statuscodes.spec.ts
  - packages/config/src/__tests__/env-fibu.test.ts
  - apps/web/src/server/fibu/__tests__/dienst.test.ts
  - apps/web/src/server/fibu/__tests__/aktion.test.ts
  - apps/web/src/server/fibu/__tests__/route.test.ts
  - apps/web/src/server/health/__tests__/checks.test.ts
  - 'apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/page-signal-embedding.test.tsx'
  - 'apps/web/src/app/staff/(protected)/admin/settings/integrations/__tests__/presentation.test.ts'
  - apps/web/src/lib/__tests__/module-registry.test.ts
  - packages/fibu-client/src/__tests__/client.test.ts
  - packages/http-utils/src/__tests__/mandanten-schutzschalter.test.ts
  - packages/http-utils/src/__tests__/dienst-aktiv.test.ts
  - apps/web/src/__tests__/dienstrouten-einstieg.test.ts
  - scripts/tests/check-fibu-contract-vendor.test.mjs
  - packages/fibu-client/src/__tests__/vertrag-dienst.test.ts
  - packages/fibu-client/src/__tests__/vertrag-pruefer.test.ts
  - packages/tax/src/__tests__/steuerregion.test.ts
  - apps/worker/src/jobs/__tests__/fibu-stammdaten-db.test.ts
  - apps/worker/src/jobs/__tests__/fibu-zeitstempel.test.ts
  - apps/worker/src/__tests__/fibu-systemakteur-guard.test.ts
  - apps/worker/src/__tests__/scheduler.test.ts
  - scripts/tests/fibu-compose.test.mjs
  - apps/web/src/lib/__tests__/navigation-registry.test.ts
  - apps/web/src/app/__tests__/protected-layouts.test.tsx
  - apps/web/src/app/api/health/__tests__/route.test.ts
  - apps/web/src/app/api/health/detail/__tests__/route.test.ts
  - apps/web/src/server/fibu/taxone/__tests__/aktion.test.ts
  - apps/e2e/tests/25-fibu.spec.ts
  - apps/e2e/tests/27-fibu-taxone.spec.ts
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/seiten-einstellungen.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/feldnamen.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/werkbank-eingaben.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/belege-suchen.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/werkbank-belege.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/manuelle-buchung.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/werkbank-stapel.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/freie-umsaetze.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/listen-blaettern.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/gesellschafter.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/gesellschafter-anlagen-aktionen.test.ts'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/anlagen.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/anlagen-afa.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/anlagen-berichtigung.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/werkbank-zuordnung.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/umsatzsteuerjahr-formular.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/uebersicht.test.tsx'
  - 'apps/web/src/app/staff/(protected)/fibu/__tests__/arbeitsliste.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/steuern-seite.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/jahresabschluss-seite.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/taxone/__tests__/portal-settings.test.tsx'
  - 'apps/web/src/app/staff/(protected)/clients/[id]/fibu/__tests__/pruefungsfall.test.tsx'
feature_refs:
  - docs/adr/0016-fibu-als-eigener-dienst.md
related_rules:
  - TCMS-DIENST-001
  - FIBU-AKTEUR-001
  - TAX-DEADLINE-WORKDAY-001
  - AUDIT-RFC3161-ANCHOR-001
tags:
  - fibu
  - dienst
  - modulschalter
  - werkzeug
---

# FIBU-DIENST-001 — fibu als Dienst – fachliche Entscheidungen der Buchführung trifft der Dienst, die kanzleikonsole zeigt an und schaltet

## Kurzfassung

Die Finanzbuchführung entscheidet der Dienst fibu: Buchungen, Festschreibung, Steuer- und
Anlagenrechnung, Exporte und Prüfkette. Die kanzleikonsole ruft ihn nur bei eingeschaltetem Modul
und bereitgestelltem Dienst, zeigt Ergebnisse und Fehlergründe mit festen Texten an und rechnet
nichts fachlich nach. Ist der Dienst nicht erreichbar, bleibt die Funktion gesperrt.

## Wann gilt die Regel?

Für alle Funktionen der Finanzbuchführung in der kanzleikonsole (Profi-, Prüfer- und
Mandantenoberfläche). Nicht für die Ablage von Dateien (`FIBU-NACHWEIS-001`) und das
Übermittlungsprotokoll (`FIBU-ELSTER-USTVA-001`), die in der kanzleikonsole entstehen.

## Benötigte Angaben

- Modulschalter `fibu` des Tenants
- `FIBU_DEPLOYMENT` (`managed`, `external` oder `disabled`) mit Adresse, Dienst-Token,
  Schlüsselkennung und Signaturschlüssel

## Entscheidungslogik

| Wenn                                                                                  | Dann                                                                                                                  | Begründung                                         |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Modul aus oder `FIBU_DEPLOYMENT=disabled`                                             | Kein Aufruf, kein Menüpunkt; Seite 404 (Modul aus) bzw. fester Hinweis (Dienst nicht bereitgestellt)                  | Modul nur bei Bedarf und Bereitstellung            |
| Konfiguration unvollständig oder ungültig                                             | Start bricht ab (managed, external)                                                                                   | Kein stiller Halbzustand                           |
| `external` in Produktion ohne https                                                   | Start bricht ab                                                                                                       | Transport nur verschlüsselt                        |
| Dienst antwortet mit Grund aus dem Vertrag                                            | Fester Text je Grund                                                                                                  | Keine fachliche Bewertung in der Konsole           |
| Konfliktgrund `TAXONE_ABGELEHNT` in einer taxone-Aktion (F6)                          | Bereinigte `meldung` des Dienstes (ohne Steuer- und Richtungszeichen, höchstens 500 Zeichen), sonst fester Text       | Vertrag beschreibt sie als Text für die Mandantin  |
| Dienst nicht erreichbar oder Antwort passt nicht zum Schema                           | Funktion gesperrt, Meldung ohne Inhalte                                                                               | Im Zweifel geschlossen                             |
| fibu lässt Token oder Schlüssel des Prozesses nicht zu (`ZUGANG_NICHT_ZUGELASSEN`)    | Wie nicht erreichbar, nie „Kein Zugriff“; Warnung im Log; ein Worker-Lauf endet, ohne einen Beleg abzuweisen          | Fehler der Einrichtung, kein Recht der Person      |
| Zugelassener, nicht anonymisierter Mandant, Modul an                                  | Name und Steuerregion an fibu (Systemakteur)                                                                          | fibu braucht den Mandanten vor der Einrichtung     |
| Einrichtung, Freischaltung von taxone, Rahmendaten oder Betriebe mit „verwalten“ (F6) | Stammdaten unmittelbar vorher an fibu (handelnde Person); nicht zugelassen oder anonymisiert: Abbruch mit festem Text | Einrichtung wartet nicht auf den nächsten Lauf     |
| Anonymisierter Mandant, Modul an (F6)                                                 | Name der Konsole, Steuerregion und `anonymisiert` an fibu (Systemakteur); 404 gilt als erledigt                       | fibu sperrt danach Mandantin und Prüfer            |
| Nicht zugelassener, nicht anonymisierter Mandant, Modul an (FP-A5-02)                 | Name, Steuerregion und `zustand: ruht` an fibu; 404 gilt als erledigt; nach der Zulassung wieder ohne `zustand`       | fibu plant nichts, was die Konsole nicht annimmt   |
| fibu hat einen angenommenen Stand nicht mehr (FP-A9-11)                               | Alle Mandanten erneut senden                                                                                          | Nach einem Restore fehlen dort neuere Änderungen   |
| Steuerverbindung mit gültigem Land vorhanden                                          | Steuerregion = Land der ersten (primäre zuerst)                                                                       | Sitz des Finanzamts ist maßgeblich                 |
| Keine solche Verbindung, Einstellung `tax_region` der Instanz                         | Steuerregion = Einstellung der Instanz                                                                                | Standardkalender der Kanzlei                       |
| Weder Verbindung noch Einstellung                                                     | Steuerregion `null`                                                                                                   | Nur bundeseinheitliche Feiertage, Frist nie später |
| Tagessiegel von fibu ohne Zeitstempel, Modul an (E13)                                 | Stempelwert mit der TSA der Konsole stempeln, gegen die Vertrauensanker prüfen, erst dann an fibu abliefern           | fibu ruft keine TSA; Nachweis der Zeit für Dritte  |
| Nur lokaler Entwicklungsstempel oder Antwort nicht verankert (E13)                    | Nichts abliefern; Siegel bleiben offen, der nächste Lauf versucht erneut                                              | Kein lokaler „Zeitstempel“ als Nachweis            |

## Ausnahmen und Grenzfälle

Ein Wert und eine Datei für dasselbe Geheimnis gleichzeitig sind unzulässig. Token und Schlüssel
von fibu dürfen nicht denen des Tax-CMS gleichen.

`TAXONE_ABGELEHNT` (Entscheidung F6, in F5 offen gelassen; laut Koordination mit Rey Koxhas Freigabe E3.3 vom 18.12.2026 beibehalten, K-R01,
Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`, „Entscheidungen für Rey“): Nur bei
diesem Konfliktgrund und nur in den taxone-Aktionen beider Bereiche zeigt die Oberfläche die
`meldung` des Dienstes, weil der Vertrag sie als Text für die Mandantin beschreibt und der
Quellstand `76ca3380` sie ebenso zeigte. Sie wird bereinigt (Steuer-, Nullbreiten- und
Richtungszeichen entfernt, Leerraum zusammengefasst, höchstens 500 Zeichen) und nur als Text
ausgegeben; ist sie leer, gilt der feste Text. Protokolliert wird weiter nur die Klassifikation.
Alle anderen Gründe und Fehlerarten (400, 403, 404, übrige 409) bleiben feste Texte.

## Beispiele

### Normalfall

Der Tenant schaltet das Modul `fibu` ein, der Betrieb hat `FIBU_DEPLOYMENT=managed` eingerichtet.
Die Seite der Mandantenakte ruft den Dienst und zeigt seine Antwort.

### Grenzfall

Der Betrieb setzt `FIBU_DEPLOYMENT=external` ohne Dienst-Token. Web und Worker starten nicht und
melden das fehlende Feld ohne Inhalt.

## Umsetzung in TaxTronik

`getFibuConfig()` in `@taxtronik/config` liest und prüft die Konfiguration, `fibuAktivTx` in
`server/fibu/dienst.ts` verbindet sie mit dem Modulschalter (`istDienstAktiv`, dieselbe Regel wie im
Worker). `zustand.ts` bildet
die Gründe des Vertrags auf feste Texte ab. Seit F6 zählt der Gesundheitscheck `checkFibu` bei
bereitgestelltem Dienst zur Bereitschaft von `/api/health` (nach außen nur der Gesamtstatus), seit
dem 29. Dezember 2026 nur im Prozess der Kanzlei (Nachtrag „Zugang je Aufrufer“);
`/api/health/detail` zeigt `services.fibu` mit festen Texten. Ohne Dienst (`disabled`) gibt es
keinen Aufruf, und beide Antworten bleiben wie zuvor.

### Seiten und Navigation (Nachtrag 17. Dezember 2026, F6)

Die Navigation zeigt die Arbeitsliste `/staff/fibu` (Modul, bereitgestellter Dienst und eines der
Rechte FIBU_BOOK, FIBU_POST, FIBU_ADMIN), die Reiter Finanzbuchführung und taxone der Mandantenakte
und „Mein Betrieb“ im Portal nur mit bereitgestelltem Dienst (`dienst: 'fibu'` in
`lib/navigation-registry.ts`, wie beim Tax-CMS); der Bereich `fibu` der Modul-Registry umfasst
zusätzlich `/staff/clients/[id]/taxone`. Die Ausnahmeliste `OHNE_NAVIGATION` ist leer. Kann eine
Seite keine Daten zeigen (Dienst nicht bereitgestellt, kein Zugriff, Dienst nicht erreichbar,
Anfrage ungültig), zeigt `components/fibu/zustand.tsx` einen festen Hinweis. Was eine Person sieht
und darf, entscheidet fibu anhand der Akteursbestätigung (`FIBU-AKTEUR-001`).

Eine Mandanten- oder Portalseite liest vom Mandanten nur Kennung und Name. Mehr braucht sie nicht,
und die Mandantennummer darf der Portalprozess nicht lesen (ACCESS-TENANT-RLS-001). Nachweis mit
der Portalrolle: `portalseite-db.test.ts`.

Einrichtung, Freischaltung von taxone, Rahmendaten und Betriebe übermitteln die Stammdaten des
Mandanten unmittelbar vor dem eigentlichen Aufruf (`server/fibu/stammdaten.ts`, dieselbe Regel und
derselbe Leser wie der Worker), aber nur mit dem Recht „verwalten“, das diese Endpunkte ohnehin
verlangen; ohne das Recht entscheidet fibu. Ein nicht zugelassener oder anonymisierter Mandant
wird nicht übertragen; die Aktion endet mit fester Meldung, fibu wird nicht gerufen.

### Stammdaten an fibu (Nachtrag 17. Dezember 2026)

Der Worker-Job `fibu-stammdaten` gleicht alle 15 Minuten je Tenant mit eingeschaltetem Modul
Name und Steuerregion der Mandanten mit fibu ab (zugelassene seit F5, anonymisierte seit F6,
nicht zugelassene als ruhend seit FP-A5-02, siehe unten;
`PUT /v1/mandanten/:mandantId` als Systemakteur ohne Mandanten-Claim, unter dem Lease des
Systemakteurs). Die Steuerregion folgt dem Quellstand des Moduls (`76ca3380`,
`apps/web/src/server/fibu/calendar.ts`, Befund M1): Bundesland der ersten aktiven
Steuerverbindung mit gültigem Land (primäre zuerst, dann die älteste), sonst die Einstellung
`tax_region` der Instanz, sonst `null`. Das Bundesland wird nie aus der Steuernummer geraten. Die
Regel liegt in `@taxtronik/tax` (`steuerregion.ts`); dort liest auch die Fristen-Engine die
Einstellung der Instanz, und die Web-App nutzt denselben Leser. Einen USt-Status überträgt die Konsole
nicht (Entscheidung im F3b-Nachzug); der umsatzsteuerliche Status gehört zur Einrichtung der
Buchhaltung in fibu. fibu schreibt bei unverändertem Stand nichts; der Worker sendet nur
Änderungen (Prüfsumme je Mandant im Speicher des Prozesses, nach einem Neustart einmal alles;
nach einer Wiederherstellung von fibu siehe unten).

Seit F6 liest der Job zusätzlich jeden anonymisierten Mandanten und meldet ihn mit
`anonymisiert: true`, dem Namen, den die Konsole nach dem Anonymisieren führt, und der Steuerregion
nach derselben Regel (die Länder der Steuerverbindungen entfernt die Anonymisierung, also
Einstellung der Instanz oder `null`). Nach dem Vertrag (fibu `1d1881a`) vermerkt fibu das einmalig und
unumkehrbar und lässt danach weder Mandantin noch Prüfer zu; einen Mandanten, den fibu nie kannte,
legt es dafür nicht an (404, hier als erledigt gemerkt). Ein 409, wenn fibu den Mandanten als
anonymisiert kennt, die Konsole aber nicht (etwa nach Wiederherstellung einer älteren Sicherung),
zählt als Fehler und wird im nächsten Lauf erneut versucht. Je Tenant und Lauf liest der Job
höchstens 500 Mandanten in der Reihenfolge der ID; der nächste Lauf setzt dahinter fort und
beginnt nach dem letzten wieder vorn (vorher las er immer dieselben ersten 500). Im Log stehen nur
Zähler (`anonymisiert`, `unbekannt`), nie Namen oder IDs.

### Ruhende Mandanten, Restore und Ausfall (Nachtrag 22. Dezember 2026)

Ungeprüfter Entwurf. Befunde: `docs/reviews/2026-12-21-fibu-anbindung-pruefung.md`.

- **Ruhende Mandanten (FP-A5-02, FP-A9-02).** Nicht zugelassene, nicht anonymisierte Mandanten meldet
  der Worker mit `zustand: 'ruht'`. fibu plant dann für sie keine Prüfungen und Abrufe und nimmt
  ihre Dateien aus der Abholliste. Einen Mandanten, den fibu nicht kennt, legt die Meldung nicht an
  (404, erledigt). Nach der Zulassung meldet der Worker den Mandanten ohne `zustand`; das hebt die
  Ruhe auf. Die Abholung meldet abweichende Zustände selbst, bevor sie die Liste liest
  (`FIBU-NACHWEIS-001`). Bücher und Zugang ändert der Zustand nicht.
- **Wiederherstellung von fibu (FP-A9-11).** Der Merker des Workers gilt nur, solange fibu den Stand
  noch hat. Bevor ein Lauf etwas sendet, und sonst bei jedem Lauf nach zehn Minuten, fragt er den
  Mandanten mit der jüngsten Änderung ab (derselbe PUT, der bei gleichem Stand nichts schreibt).
  Nennt fibu einen anderen Änderungszeitpunkt oder kennt es den Mandanten nicht mehr, sendet der
  Worker alle Mandanten erneut, auch die Anonymisierungen. Scheitert die Abfrage an einer
  Störung, fragt er den Mandanten mit der nächstjüngeren Änderung, höchstens fünf (23. Dezember
  2026). Antwortet fibu gar nicht oder bestätigt keiner den Stand, sendet er in diesem Lauf nichts, denn
  jede neue Änderung würde einen Verlust verdecken. Der nächste Lauf fragt zuerst Mandanten, zu denen
  fibu zuletzt geantwortet hat (W12; vorher fragte jeder Lauf denselben, und fiel fibu nur zu ihm aus,
  wartete die Kanzlei bis zu 24 Stunden). Bestätigt einer den Stand, sendet der Lauf auch die
  gestörten erneut, denn ihre Änderungen können jünger sein als die geprüfte. Sind die zuletzt
  geänderten Mandanten in der Konsole alle schon wieder geändert, prüft er den nächsten; vorher sendete
  er dann ohne Prüfung und verdeckte einen Verlust älterer Änderungen. Eignet sich nur ein gestörter
  Mandant zur Abfrage, wartet die Kanzlei, bis fibu zu ihm antwortet, höchstens 24 Stunden: Danach
  sendet der Worker jeden Mandanten ohnehin erneut.
- **Ausfall (FP-G2-N03).** Antwortet fibu nicht, endet der Lauf des Tenants beim ersten Fehler,
  bei 5xx-Antworten nach drei in Folge. Der nächste Lauf prüft denselben Abschnitt erneut, die
  zuletzt gescheiterten Mandanten am Ende. Endet er an einem davon, sind die übrigen versorgt, und
  der folgende Lauf geht zum nächsten Abschnitt über (23. Dezember 2026; vorher begann jeder Lauf mit
  denselben Mandanten, und ein dauerhaft gestörter hielt bei mehr als 500 alle späteren auf). Eine
  Ablehnung (400, 409) und ein einzelner Ausfall betreffen nur den einen Mandanten. Nicht übertragene
  Mandanten des Abschnitts zählt der Lauf als Rückstand (`/staff/admin/jobs`).
- **Gemeinsamer Lease (FP-G2-N01).** Abholung, Stammdaten und Zeitstempel teilen sich den Lease je
  Tenant. Ihre Zeitpläne haben einen festen Versatz und starten nie im selben Moment (bis dahin
  lagen die Starts wenige Millisekunden auseinander; in der Nachstellung mit verkürztem Takt
  entfiel etwa die Hälfte der Läufe).
  Stammdaten und Zeitstempel warten bis zu drei Minuten auf einen belegten Lease; die Abholung wartet
  nicht, sie läuft nach einer Minute erneut. Übersprungene Läufe und gescheiterte Freigaben stehen
  im Log.
- **Nachweise.** `fibu-stammdaten-db.test.ts` gegen PostgreSQL und einen nachgebildeten fibu-Dienst
  mit dem echten Client, Antworten über die Schemas des vendorten Vertrags; Versatz der Zeitpläne in
  `job-queues.test.ts` und `scheduler.test.ts`.

## Bekannte Abweichungen und Grenzen

- Konflikt (gemeldet, nicht aufgelöst; Prüfbericht `docs/reviews/2026-12-17-fibu-oberflaeche.md`):
  Der Quellstand `76ca3380` (E2E `24-fibu`) richtete eine Buchhaltung auch für einen Mandanten
  ohne GwG-Freigabe ein. In F6 verlangt die Einrichtung einen zugelassenen (`allowActive`), nicht
  anonymisierten Mandanten, weil fibu nur Mandanten kennt, die der Stammdatenabgleich aus F5
  überträgt. Ob das fachlich so gewollt ist, ist zu entscheiden; die E2E nutzen zugelassene
  Fixture-Mandanten aus dem Seed.
- Konflikt (gemeldet, aufgelöst durch die Entscheidung im F3b-Nachzug): Plan und
  Vertragskommentar sahen einen USt-Status vor, „wie die Konsole ihn am Mandanten führt“; die
  Konsole führt keinen. Die doppelte Kleinunternehmer-Angabe im taxone-Kern bleibt fachlich offen.
- Bei `UNGUELTIG` zeigte die Konsole bis E3 nur einen allgemeinen festen Text, sodass der Grund
  einer abgewiesenen Buchung nicht sichtbar war (Befund der Bedienprobe F6). Entschieden (Rey,
  18.12.2026, Freigabe E3.3): feste Prüfcodes im Vertrag, feste Texte in der Konsole (Abschnitt
  E3 unten); die Meldung des Dienstes bleibt verborgen.
- Die Entscheidung zu `TAXONE_ABGELEHNT` bleibt laut Koordination mit Rey Koxhas Freigabe E3.3 vom 18.12.2026 bestehen (K-R01, siehe Ausnahmen); eine fachliche Freigabe der Regel ist das nicht.
- Die Token-Regeln folgen dem Tax-CMS; der Abgleich mit der Konfiguration des Dienstes (F3b) steht
  aus.

### Nachtrag E3 (18. Dezember 2026): Prüfcodes, Statuscodes, Rückfragen, Lebenszeichen

Ungeprüfter Entwurf; Freigaben E3.1 bis E3.6 von Rey Koxha vom 18.12.2026 zu den Befunden des
Abschlussberichts (`docs/reviews/2026-12-17-fibu-abschluss.md`), Prüfbericht
`docs/reviews/2026-12-18-fibu-e3-befunde.md`.

- **Abgewiesene Eingaben (K-R02, fibu D-83).** Jedes `UNGUELTIG` von fibu nennt in `felder` je
  Feldpfad Prüfcodes aus `UNGUELTIG_GRUENDE` (vendorter Vertrag). `zustand.ts` zeigt je Code
  den festen Text aus `ungueltig-texte.ts` (vollständig über alle Codes, `satisfies`), am Feld
  und mit Zeilennummer, wenn der Pfad eine Zeile nennt (`lines.2.…` → „Zeile 3: …“). Genau ein
  Code ergibt seinen Text als Meldung, mehrere die Sammelmeldung; der Pfad `_` (ganze Anfrage)
  nur die Meldung. Ein Wert, der kein Code ist (älterer Dienst), wird nie gezeigt, sondern der
  Standardtext.
- **Kein Zugriff mit Grund (D-83).** Ein 403 des Dienstes auf einem Lesepfad behält seinen
  Verweigerungsgrund; der Hinweis „Kein Zugriff“ nennt zusätzlich den festen Text des Grundes
  (etwa „nicht freigeschaltet“).
- **Betroffene Buchungen (FP-V2-N01, 22. Dezember 2026).** Scheitern Einreichen oder Festschreiben an
  Buchungen des Stapels, nennt fibu jede unter `buchungen.<ID>`. Das sind keine Eingabefelder: Bei
  mehreren Prüfcodes erscheint die allgemeine Meldung, nicht „Bitte prüfen Sie die markierten Angaben“.
  Darunter nennt die Werkbank jede betroffene Buchung mit Belegnummer, Datum und dem festen Text
  ihres Prüfcodes (höchstens 20, danach die Anzahl der weiteren). Die Prüfung der EÜR-Zuordnung und der
  Anlagen beim Festschreiben (`BUCHUNG_UNGUELTIG`) nennt keine Buchung; dann nennt die Meldung die Konten,
  die zuerst zu prüfen sind (Nachtrag 24. Dezember 2026).
- **EÜR-Wirkung (Nachtrag 24. Dezember 2026).** Eine unbare manuelle Buchung auf einem Erlös- oder
  Aufwandskonto weist fibu ab, weil der Betrag in der EÜR fehlte (im Dienst FIBU-EUER-001). Die Maske
  nennt solche Zeilen vor dem Speichern und beide Wege: bei einer Zahlung „zum Zahlungstag“, bei
  Privatnutzung, Entnahmen und privat bezahlten Ausgaben „unbar, angesetzt“. Diese Auswahl
  (`NON_CASH_RECOGNIZED`) verlangt Art des Vorgangs, Tag und Nachweis der Bewertung, alles ohne Vorgabe;
  der Tag liegt im Kalenderjahr der Buchung und nicht nach dem Buchungsdatum. Bei einer Entnahme ohne
  Leistungsdatum nimmt fibu diesen Tag. Welche Konten und Seiten zur Art gehören, prüft fibu. Eine
  Neubuchung übernimmt die Auswahl des Originals, die Angaben dazu nicht, weil fibu sie nicht nennt.
  Lehnt fibu Konten und EÜR-Wirkung ab (`ZUSTAND_UNPASSEND`), sagt die Meldung das für jede Auswahl der
  manuellen Buchung und für die AfA je mit ihrem Ausweg (`manuelle-buchung.test.tsx`,
  `anlagen-afa.test.tsx`).
- **Hinweise zur gespeicherten Buchung (FP-S2-N05, 22. Dezember 2026).** Nach dem Speichern zeigt die
  Werkbank die `taxWarnings` und fehlenden Pflichtangaben der Antwort als Warnung, zuerst
  `POSTING_BLOCKED` (so lässt sich die Buchung nicht festschreiben). Diese Texte gehören zur
  erfolgreichen Antwort und sind zur Anzeige bestimmt; `meldung` eines Fehlers bleibt verborgen.
- **Angaben je Buchungszeile (FP-A4-03, FP-A9-03, FP-L1-N08, 22. Dezember 2026).** Auf Privat- und
  Anlagekonten (Merkmale im Buchungskatalog) verlangt die Werkbank Gesellschafter bzw. Inhaber oder
  Anlagegut, bei OSS den Satz des Bestimmungslands. Ohne gültigen Betrag in jeder Komponente lässt
  sich nicht speichern. Ob die Angaben gelten, entscheidet fibu.
- **Steuerregel im klassischen Modus (FP-A9-04, 23. Dezember 2026).** Das Feld zeigt immer die Regel,
  die beim Speichern gilt, auch die Vorgabe des Buchungszwecks. „Keine Steuer“ ist eine eigene Wahl
  und geht als Regel `NO_TAX` an fibu; eine leere Angabe füllte fibu mit der Steuer des Zwecks. Eine
  gespeicherte Regel, die der Katalog des Jahres nicht kennt, bleibt sichtbar
  (`posting-components.test.tsx`).
- **Feldbezeichnungen in Fehlermeldungen (FP-G2-N04, 23. Dezember 2026).** Eine abgewiesene Eingabe nennt
  das Feld, wie es in der Maske heißt, bei Zeilen und Komponenten mit Nummer („Komponente 2, Betrag
  brutto“). Ein Feld ohne Beschriftung erscheint ohne Namen, nie mit dem aus dem Vertrag. Die Tabelle
  (`feldnamen.ts`) prüft `feldnamen.test.ts` gegen alle Felder, die der Bereich an fibu sendet.
- **Ungespeicherte Eingaben der Buchungsmaske (FP-L1-N06, 23. Dezember 2026).** Wer mit offenen
  Eingaben die Transaktion wechselt, den Stapel einreicht oder festschreibt, wird gefragt, ebenso vor
  jedem Link, der die Seite innerhalb der Konsole wechselt; beim Neuladen, Schließen und Verlassen der
  Konsole warnt der Browser. Dasselbe gilt für die manuelle Buchung und die Angaben eines Anlageguts
  (`ungespeichert.ts`). Ohne Rückfrage bleiben „Zurück“ im Browser und ein Treffer der globalen Suche;
  sie gehört nicht zu diesem Bereich und wechselt die Seite ohne Link. Eine neue Stapelversion lässt die
  Eingaben stehen. Hat inzwischen jemand dieselbe Buchung geändert, sperrt die Maske das Speichern, bis
  sich die Person für den gespeicherten Stand oder ihre Eingaben entscheidet (`entwurfsstand.ts`,
  `werkbank-eingaben.test.tsx`). Was während des Speicherns und bis zum Neuladen getippt wird, bleibt als
  ungespeicherte Eingabe stehen und gilt nicht als fremde Änderung. Fehlt die gewählte Transaktion nach
  dem Zurückstellen oder war der Stapel beim Öffnen leer, wählt die Maske die nächste offene; auch diese
  Wahl bleibt nach dem Buchen bestehen (26. Dezember 2026). Der nächste Schritt im Stapel nimmt
  die Version der letzten eigenen Antwort, auch wenn die Seite noch nicht neu geladen ist.
- **Belege zuordnen und suchen (FP-L1-N05 und Nachträge A4 und A5, 23. Dezember 2026).** „Zuordnen“
  wirkt sofort auf den Entwurf der Buchung; der frühere zweite Schritt „Übernehmen“ ist entfallen.
  Belege aus dem Kontoabgleich (`origin: SETTLEMENT`) sind mit der Rechnungsnummer gekennzeichnet,
  gelöste Belege sind nicht vorausgewählt. Der Stapel enthält die neuesten Belege; ältere findet
  `belegeSuchenAction`: fibu blättert nach Eingangstag und Referenz (`belegeLesen`), nach dem Titel
  sucht die Konsole unter ihren angenommenen Bindungen, weil fibu keine Titel kennt. Geblättert wird mit
  dem Filter der angezeigten Treffer; geänderte Felder gelten erst für die nächste Suche
  (`werkbank-belege.test.tsx`, 26. Dezember 2026). Solche Aktionen
  setzen `nurLesen`: Der Helfer lässt nur lesende Endpunkte zu und lädt die Seite nicht neu.
- **Manuelle Buchung und Neubuchung (Nachtrag A1, 23. Dezember 2026).** Jede Zeile bietet neben dem
  Steuerschlüssel die Steuerregel (`taxRuleCode`) und, wo sie nötig ist, den Satz des Bestimmungslands
  (`taxRate`); wechselt die Steuer, fällt der Satz weg. Belege lassen sich zuordnen (`documentIds`); eine
  Neubuchung ohne Auswahl übernimmt den Beleg des Originals. „ohne“ bleibt vorbelegt, weil Umbuchungen
  keine Steuer brauchen; auf Erlös- und Aufwandskonten nennt die Maske die Zeile vor dem Speichern. Bei
  einer Neubuchung stehen die Zeilen des Originals daneben und lassen sich samt Steuer
  und Rechnungsangaben übernehmen. Trägt ein Konto mehrere Sätze des Bestimmungslands, bekommt jede
  Zeile den ihrer Steuerkomponente; lässt sie sich nicht zuordnen, bleibt der Satz offen, und fibu
  verlangt ihn (`manuelle-buchung.test.tsx`). Die Neubuchung ist auch möglich, wenn der Stapel des
  Stornos schon festgeschrieben ist; sie bekommt dann einen eigenen Stapel. Vorher nennt der Kopf des
  Stapels Stornos ohne Neubuchung, ebenso die Rückfrage vor dem Festschreiben; gesperrt wird nicht,
  weil ein Storno auch ohne Neubuchung richtig sein kann (`werkbank-stapel.test.tsx`).
- **Zurückstellen, Löschen, Konflikte (Nachtrag A2, 23. Dezember 2026).** Die Werkbank stellt eine
  offene Transaktion in einen eigenen Stapel zurück (`arbeitspositionAuslagern`) und löscht einen Entwurf,
  der höchstens Systembuchungen eines Geldtransits enthält (`stapelLoeschen`). Eine weitere Neubuchung
  zum selben Original sendet `confirmAdditionalCorrection` erst nach einer Rückfrage; ist das Storno
  festgeschrieben, heißt ihr Stapel „Weitere Neubuchung“ mit der Belegnummer. Ein 409 trägt
  seinen Grund bis in die Oberfläche (`FibuFehlschlag.konflikt`, `conflictKeys`): Scheitert das
  Festschreiben an einer nötigen Berichtigung, öffnet die Leitung deren Bestätigung mit den Zeiträumen
  der Ablehnung. Danach verlangt der Kopf sie für diesen Stand des Stapels nicht noch einmal, wenn sie
  alle betroffenen Zeiträume nennt; nach dem Neuladen der Seite steht der Hinweis wieder da, weil fibu
  die Bestätigung nicht im Stapel nennt (Nachtrag 24. Dezember 2026). Passt die erwartete Version nicht mehr, lädt die Ansicht den aktuellen Stand, ohne
  Eingaben zu verwerfen. Angezeigt werden weiter nur feste Texte der Konsole.
- **Transaktionen ohne Stapel (Nachtrag A3, 23. Dezember 2026).** `freeTransactions` steht in Übersicht,
  Arbeitsliste, Stapelliste und Werkbank. Der Monatslink wählt im Formular Wirtschaftsjahr und Zeitraum
  vor; nach dem Festschreiben entsteht ein Nachtragsstapel desselben Betriebs und Zeitraums. Ob der
  Zeitraum festgeschrieben ist, liest die Seite unabhängig von Statusfilter und Seite der Liste
  (`freie-umsaetze.test.tsx`, 26. Dezember 2026). Was eine
  Befüllung nicht übernommen hat (`skippedUnassigned`, `remaining`, `transfersWithPostedLeg`), nennt die
  Rückmeldung mit dem nächsten Schritt. `includeUnassigned` wird nur auf ausdrücklichen Wunsch gesendet.
  Vielleicht doppelt eingelesene Transaktionen (`possibleDuplicates`) stehen gesondert: Die Mandantin
  muss im Portal antworten, vorher bucht sie niemand.
- **Seitenweise Listen (FP-A9-09 und Nachtrag A4, 23. Dezember 2026).** Stapelliste, Belege, Kontoblatt,
  Prüfungen und Exporte blättern über die Adresse (`seite`). Zeigt eine Liste nicht alles, steht der
  Umfang darüber und das Blättern darunter; Filter und Auswahl bleiben dabei erhalten. Eine Seite hinter
  dem Ende zeigt die letzte (`vorhandeneSeiteLesen`), sonst sähe ein gefüllter Bestand leer aus. Das
  Kontoblatt nennt ab der zweiten Seite den Übertrag; Summen und Endsaldo gelten für das ganze
  Wirtschaftsjahr. Belege lassen sich nach Eingangstag eingrenzen; nach dem Titel sucht die Konsole
  selbst (`belegeNachTitelTx`). Den Eingangstag kennt nur fibu: Bei der Titelsuche gelten Anzeige und
  Filter für den Tag, an dem die Konsole die Übernahme vermerkt hat. Er liegt um Mitternacht oder nach
  einem Ausfall später; die Seite sagt das, und „Zuordnung ansehen“ grenzt die Liste nur nach oben ein
  (`listen-blaettern.test.tsx`, 26. Dezember 2026).
- **Belegnummer eines Bankumsatzes (Nachtrag A5, 23. Dezember 2026).** Die Kennung eines Bankumsatzes ist
  keine Belegnummer. Ohne Rechnung aus dem Kontoabgleich bleibt das Feld leer, ist Pflicht und nennt, was
  einzutragen ist; Leerzeichen allein nimmt keine Maske an (`reference-field.tsx`).
- **Überholte Voranmeldungen (Nachtrag A6, 23. Dezember 2026).** Ändert das Festschreiben den Zeitraum
  einer geprüften oder abgegebenen Voranmeldung (`outdatedReturns`), nennt die Rückmeldung sie mit
  Zeitraum und Stand und führt zu ihrer Neuberechnung. Eine Sperre ist das nicht: Die Voranmeldung
  sperrt ihren Zeitraum nicht (im Dienst FIBU-USTVA-001).
- **Gesellschafter und Inhaber (Nachtrag C1, 23. Dezember 2026).** Der Bereich „Gesellschafter/Inhaber“
  zeigt die Personen, denen Zeilen auf Privatkonten zuzurechnen sind (`gesellschafterLesen`). Wer
  verwalten darf, erfasst sie, berichtigt sie bis zur ersten Buchung und trägt den Austritt ein; dieser
  gilt einmalig und wird deshalb mit dem Datum zurückgefragt. Den Beginn gibt die Kanzlei an, die Seite
  schlägt nur das nächste freie Kürzel vor. Auch bei einem Einzelunternehmen steht eine Person hier.
  Fehler stehen am Feld (`feld.tsx`), ein 409 nennt den Grund für diesen Schritt
  (`gesellschafter.test.tsx`).
- **Anlagegüter (Nachtrag C2, 23. Dezember 2026).** Das Verzeichnis filtert und blättert über die Adresse
  und führt zum Anlegen und zu jedem Anlagegut mit seinem AfA-Plan. Beweglichkeit, selbständige
  Nutzbarkeit und Methode haben keine Vorgabe; „noch nicht geklärt“ ist eine eigene Antwort und macht
  das Anlagegut prüfpflichtig. `anlageAendern` ersetzt alle Angaben, deshalb gehen Ursprungsbeleg,
  Inbetriebnahme und AfA früherer Jahre beim Ändern wieder mit. Hat inzwischen jemand anderes das
  Anlagegut geändert, speichert die Konsole nicht: Sie liest vorher den Stand und vergleicht ihn mit dem
  geladenen (`standDer`). Gleichzeitiges Speichern verhindert das nicht, dafür fehlt dem Vertrag eine
  Version (Nachtrag 24. Dezember 2026). Nicht abgezogene AfA früherer Jahre
  (`omitted`) steht als Hinweis am Anlagegut: Der Plan holt sie nicht nach, ob und wie das geschieht,
  entscheidet der Berufsträger. Abgang, Widerruf und Löschen bietet die Seite nur im passenden Stand
  an; der Tag des Abgangs hat keine Vorgabe (`anlagen.test.tsx`).
- **AfA buchen (Nachtrag C3, 23. Dezember 2026).** Am Anlagegut bucht die Kanzlei offene Zeilen des Plans
  bis zu einem gewählten Monat: unbar, genau auf ihre Summe und mit ihren Kennungen
  (`depreciationLineIds`). Vorbelegt sind das älteste offene Wirtschaftsjahr und der letzte offene
  Monat bis heute (Berliner Tag), der laufende Monat eingeschlossen; das vorgeschlagene Buchungsdatum ist
  dessen Monatsende und kann noch bevorstehen. AfA-Konto und Anlagekonto sind mit den
  Konten vorbelegt, die fibu am Anlagegut nennt; ohne Angabe wählt die Person sie, und die Seite rät keines
  (Nachtrag 26. Dezember 2026). Die EÜR nimmt die AfA aus dem Plan, auch ohne Buchung (`anlagen-afa.test.tsx`).
- **Berichtigung an Anlagegütern (Nachtrag C4, 23. Dezember 2026).** Berührt ein Schritt am Anlagegut eine
  geprüfte oder abgegebene EÜR (409 `BERICHTIGUNG_NOETIG`), fragt derselbe Dialog die Leitung nach
  einer Begründung und wiederholt ihn mit erneuter Anmeldung (`FIBU_PERIOD_CORRECTION`). Das gilt für
  Anlegen, Ändern, Löschen, Abgang und Widerruf. Andere Personen erhalten nur den Hinweis auf die
  Leitung. Nach dem Speichern verfällt die Begründung (`anlagen-berichtigung.test.tsx`).
- **Wege aus der Werkbank (Nachtrag C5, 23. Dezember 2026).** Fehlt beim Buchen die Person, führt das
  Auswahlfeld in einem neuen Tab zum Erfassen; ohne das Recht zu verwalten nennt es, wer das kann. Am
  Anlagegut steht der Weg zum Anlegen immer, weil jeder Kauf ein eigenes braucht; er nennt den Betrieb
  des Stapels. „Liste neu laden“ holt das Angelegte, ohne Eingaben zu verwerfen. Ist nur eine Person
  erfasst, wählen Konto und Buchungszweck sie auf Privatkonten vor; die Wahl bleibt änderbar, und ob
  die Person am Buchungstag beteiligt war, prüft fibu (`werkbank-zuordnung.test.tsx`). Den Weg von
  Inhaber und Entnahme über Kauf, AfA, Abgang und Widerruf geht `25-fibu.spec.ts` im Browser.
- **Umsatzsteuerjahr (FP-A9-05, FP-A9-06, 23. Dezember 2026).** Das Formular zeigt die gespeicherten Angaben
  des gewählten Jahres, auch nach dem Wechsel des Jahres, und fragt vor einer Änderung mit altem und neuem
  Stand nach; für ein neues Jahr ist der Voranmeldungszeitraum ausdrücklich zu wählen. Monatszahler mit
  Dauerfristverlängerung erfassen dort die Vorjahressumme der Sondervorauszahlung mit Begründung (im Dienst
  FIBU-USTVA-001). Entfällt die Voraussetzung, entfernt das Speichern die Summe. Nach der Einrichtung führt
  die Rückmeldung solche Mandanten dorthin. Hinweise des Dienstes zu vorhandenen Entwürfen (`warnings`)
  stehen in der Rückmeldung (`umsatzsteuerjahr-formular.test.tsx`).
- **Fehlende Umsatzsteuerjahre und Stand der Prüfkette (FP-A2-09, FP-A4-06, 23. Dezember 2026).** Nennt der
  Dienst Kalenderjahre ohne Umsatzsteuerjahr, stehen sie in der Übersicht bei den Fristen, mit einem Link
  zur Anlage. Nach dem Anlegen eines Wirtschaftsjahres fragt die Oberfläche jedes fehlende Umsatzsteuerjahr
  gleich ab. Eine ungültige oder nicht prüfbare Prüfkette steht mit dem Satz des Dienstes oben in der
  Übersicht; gesperrt wird dadurch nichts (im Dienst FIBU-AUDIT-TRAIL-001). Sonst nennt die Übersicht den
  Zeitpunkt der letzten Prüfung (`uebersicht.test.tsx`, `umsatzsteuerjahr-formular.test.tsx`).
- **Jahr der Steuern-Seite (FP-A9-13, 23. Dezember 2026).** Ohne Jahr in der Adresse öffnet die Seite das
  Jahr des letzten abgelaufenen Voranmeldungszeitraums, wie es FIBU-USTVA-001 im Dienst beschreibt: Anfang
  Januar das Vorjahr mit Dezember, bei Quartalszahlern bis Ende März das vierte Quartal. Sie sagt das dazu
  und verlinkt das laufende Jahr; ein gewähltes Jahr bleibt. OSS, ZM und VOEC beginnen mit dem letzten
  abgelaufenen Quartal (`steuern-seite.test.tsx`, `steuern-vorgaben.test.ts`).
- **Steuern: überholte und unvollständige Meldungen (FP-S1-N05, FP-S2-N02, FP-A1-05, FP-A1-13, 23. Dezember
  2026).** Liste und Detail einer Voranmeldung nennen, wie viele Buchungen seit der Berechnung
  festgeschrieben wurden, und verlangen eine Neuberechnung. Nicht festgeschriebene Transaktionen stehen je
  Zeitraum und für das Jahr als Hinweis mit Link zu den Stapeln; sie sperren nichts. Entwürfe, die nach
  einem Wechsel des Voranmeldungszeitraums nicht mehr in die Liste passen, stehen darunter. Arbeitsstände
  zeigen die Hinweise ihrer Berechnung, und ausgelassene ältere Revisionen sind gezählt. Ohne
  Umsatzsteuerjahr führt die Liste zur Anlage; bei Dauerfristverlängerung ohne Vorjahressumme steht, woraus
  die Sondervorauszahlung berechnet wird (`steuern-seite.test.tsx`).
- **Exporte über alle Betriebe und Prüfungsbestand für das Dossier (FP-V4-N02, 23. Dezember 2026).**
  Datenträgerüberlassung und Prüfdossier lassen sich über alle Betriebe anfordern; bei mehreren Betrieben
  ist die Wahl ausdrücklich zu treffen. Der DATEV-Buchungsstapel bleibt je Betrieb. FIBU-EXPORT-GOBD-001 im
  Dienst nennt „Betrieb und Zeitraum“ als Angaben; der Dienst nimmt die Anforderung ohne Betrieb an. Ob das
  fachlich gewollt ist, ist offen. Für das Dossier lässt sich ein abgelegter Prüfungsbestand wählen; die
  Kennung kommt aus der Bindung der Konsole (FIBU-NACHWEIS-001), ob er passt, prüft fibu. Zur Wahl stehen
  die 100 jüngsten Bestände; gibt es ältere, sagt es das Formular (`jahresabschluss-seite.test.tsx`).
- **Beginnmonat eines Betriebs (FP-G1-N01, 23. Dezember 2026).** Die Betreuung erklärt, dass sich der Beginn
  des Wirtschaftsjahres ändern lässt, solange zum Betrieb nichts erfasst ist, und dass angelegte
  Wirtschaftsjahre dann mitziehen; eine Ablehnung zeigt die Begründung des Dienstes. Beginnt ein
  Wirtschaftsjahr in einem anderen Monat als sein Betrieb, nennt der Jahresabschluss vor der Sperre Jahr,
  Beginn und den einzustellenden Monat (`jahresabschluss-seite.test.tsx`, im Dienst FIBU-UNIT-001).
- **Betrieb am Bankkonto (FP-A2-13, 23. Dezember 2026).** Hat der Mandant mehrere aktive Betriebe, lässt
  sich je Bankkonto der Betrieb wählen, dem seine Umsätze gehören, und die Zuordnung zurücknehmen; andere
  Änderungen am Bankkonto lassen sie stehen. Einen inzwischen stillgelegten Betrieb nennt die Seite mit
  eigenem Text. Die Regel dazu steht im Dienst unter FIBU-BANK-001 und FIBU-UNIT-001
  (`portal-settings.test.tsx`).
- **Kontenliste je Wirtschaftsjahr und Betrieb (FP-A2-14, FP-A9-09, 23. Dezember 2026).** Kontenliste und
  Kontoblatt gelten für dasselbe gewählte Wirtschaftsjahr und nennen es mit seinem Betrieb; ohne Auswahl ist
  es das Jahr des Berliner Tags, Jahre aktiver Betriebe zuerst. Die Konsole übergibt es als
  `wirtschaftsjahrId`. Statt nach 400 Konten abzuschneiden, blättert die Liste zu 200 Konten; `kontenLesen`
  liefert höchstens 20.000 Konten und kennzeichnet eine Kürzung (`truncated`, 26. Dezember 2026; `listen-blaettern.test.tsx`, im Dienst
  FIBU-CHART-001).
- **Prüfungsfälle (FP-V4-N01, FP-A3-06, FP-A4-06, 23. Dezember 2026).** Erledigte Hinweise stehen zugeklappt
  unter den offenen; die Zahl gewechselter oder nicht aufgeführter Hinweise steht als Angabe zum Fall, nicht
  als Hinweis. Eine ungültige Prüfkette steht voran. Bei einer Schnellprüfung sagt der Fall, dass Belege,
  Steuerdaten, Meldungen und Anlagen nicht gelesen wurden; ohne vermerkte Art sagt er auch das. Maßgeblich
  sind seit dem 26. Dezember 2026 die Zahlen je Bestand (`sourceCoverage`). Eine laufende oder gescheiterte Prüfung heißt
  nicht mehr „Keine Befunde“ (`pruefungsfall.test.tsx`, im Dienst FIBU-BP-SIM-001).
- **Offener Ausgang nach 500 (FP-A4-02, 23. Dezember 2026).** Nennt fibu bei `500 INTERN` eine Meldung, riss
  die Datenbankverbindung beim Speichern. Ohne Meldung sagt der Code über den Ausgang nichts: Der Fehler kann
  auch nach dem COMMIT aufgetreten sein. Nach beiden sagen schreibende Aktionen, dass erst der Stand zu
  prüfen ist; bisher forderten sie zur Wiederholung auf. Scheitert schon ein Lesezugriff, bevor die Aktion
  etwas gesendet hat, das ändert, bleibt es wie bei jedem Lesen bei „nicht erreichbar“. Rückfragen im Portal
  lesen nach einem 500 wie nach jeder verlorenen Antwort nach, ob die Frage angelegt ist
  (`zustand.test.ts`, `aktion.test.ts`, `aktionen.test.ts`).
- **Kontoart in Worten, kein Code der Betriebsart (FP-A2-14, FP-G1-N01, 23. Dezember 2026).** Die
  Kontenliste nennt die Art des Kontos deutsch statt als Code. Die Betreuung speichert die Art eines
  Betriebs als Code und nennt sie dort in Worten; die Einstellungen zeigen nur eine frei eingegebene Art und
  verweisen für den Rest auf die Betreuung (`listen-blaettern.test.tsx`, `seiten-einstellungen.test.tsx`).
- **Zeitlimit je Endpunkt (FP-A4-02, 22. Dezember 2026).** Nennt das Register des Vertrags für einen
  Endpunkt ein eigenes Zeitlimit (60 Sekunden für Stapelvorgänge, die Gesamtprüfung und alles, was
  eine PDF druckt), wartet die Konsole so lange, sonst zehn Sekunden; Wiederholungen eines
  Lesezugriffs zählen mit. Bräche sie früher ab, als der Dienst fertig sein kann, wüsste die Person
  nicht, ob der Stapel festgeschrieben oder die Rechnung ausgestellt ist. Ohne eigene
  Einstellung beendet nginx eine Anfrage nach 60 Sekunden; die Vorlage der Konsole setzt 300. Eine Server-Action wartet deshalb insgesamt höchstens
  45 Sekunden auf solche Aufrufe (`server/dienstanbindung/aktion.ts`): Die Person sähe sonst „fehlgeschlagen“
  statt „bitte prüfen, ob die Änderung übernommen wurde“. Eine Seite wartet insgesamt höchstens
  50 Sekunden und zeigt dann „nicht erreichbar“ (`server/dienstanbindung/seite.ts`, 23. Dezember 2026). Bricht
  die Verbindung des Browsers ab, sagt die Buchungsoberfläche ebenfalls, dass die Bestätigung fehlt,
  und fordert keinen zweiten Versuch (`client.test.ts` in `packages/fibu-client`, `aktion.test.ts`,
  `seite.test.ts` und `route.test.ts`).
- **Rückstand der Shop-Belege (FP-A6-02, 23. Dezember 2026).** Die Einstellungen der Buchhaltung nennen
  bei der Shop-Anbindung, zu wie vielen Rechnungen Belege fehlen, seit wann die älteste wartet, wie
  viele beim nächsten Abruf an der Reihe sind und wie viele der Shop mit abweichender Prüfsumme,
  Größe oder abweichendem Dateityp geliefert hat (`seiten-einstellungen.test.tsx`).
- **Zeitlimit im Dienst (FP-A5-01, 23. Dezember 2026).** Endet eine Anfrage in fibu an einem Zeitlimit
  der Datenbank, antwortet fibu 503 mit `ZEITLIMIT` und hat nichts geändert. Der Client erkennt diesen
  Umschlag, und die Oberfläche sagt, dass der Schritt nicht ausgeführt ist und sofort wiederholt werden
  kann. Von selbst wiederholt die Konsole Schreibendes nicht. Läuft dagegen das Zeitlimit der Konsole
  ab, bleibt der Ausgang offen (`client.test.ts`, `zustand.test.ts`).
- **Antwort eines Proxys statt von fibu (FP-A4-02, 23. Dezember 2026).** 502, 503 und 504 ohne den
  Umschlag des Dienstes stammen von einem Proxy, etwa bei `FIBU_DEPLOYMENT=external`. fibu kann vorher
  gespeichert haben, und Schreibaufrufe tragen keinen Schlüssel, an dem fibu eine Wiederholung
  erkennt. Schreibende Aktionen fordern deshalb dazu auf, den Stand zu prüfen, statt es erneut zu
  versuchen. Beim Lesen bleibt es bei „nicht erreichbar“, ebenso in der Pause nach mehreren Ausfällen,
  in der die Konsole nichts sendet (`zustand.test.ts`).
- **Ausfall und Fehler eines Mandanten (FP-A5-06, 22. Dezember 2026).** Antwortet fibu nicht,
  wartet nicht jeder Aufruf bis zum Zeitlimit: Nach fünf solchen Aufrufen eines Mandanten in Folge
  sendet die Konsole für ihn 30 Sekunden nichts. Für alle Mandanten und Kanzleien gilt die Pause
  erst, wenn fibu fünf verschiedenen Mandanten nacheinander gar nicht antwortet (Verbindung,
  Zeitlimit, 502 oder 504 eines Proxys) und dazwischen niemandem. Ein Mandant zählt dabei einmal.
  Fehler, die fibu selbst meldet, sperren andere nie, auch nicht bei vielen Mandanten: Ein 500
  pausiert auch den Mandanten nicht, ein 503 (Zeitlimit der Datenbank, zu viele gleichzeitige
  Vorgänge) nach fünf in Folge nur ihn (`mandanten-schutzschalter.ts`, für beide Dienste).
- **Listen im Portal (23. Dezember 2026, fibu `fd8688c`).** Belege, Fahrten, Kontofragen und der
  Belegstapel kommen seitenweise von fibu; Seite und Filter stehen in der Adresse, ungültige Angaben
  fallen weg. Kunden sucht und blättert die Oberfläche über eine Aktion, damit kein Name in der
  Adresse steht. Solche Aktionen (`nurLesen` in `server/dienstanbindung/aktion.ts`) rufen nur lesende
  Endpunkte, laden die Seite nicht neu und melden einen Ausfall als „nicht erreichbar“, nicht als
  offenen Ausgang. Wie viele Einträge es gibt und welche Seite gilt, sagt fibu. Der Monatslauf läuft
  in Blöcken bis zu Ende; dafür gilt ein eigenes Limit je Kontakt. Die Gesamtprüfung der Startseite
  lädt getrennt; scheitert sie, sagt das nur ihre Karte, nie „alles in Ordnung“.
- **Fragen am Stück beantworten (23. Dezember 2026).** Kontofragen und Belegstapel kommen eine nach der
  anderen, jede Antwort ist ein eigener Aufruf. Dafür gelten je Kontakt 300 Vorgänge in zehn Minuten,
  gezählt neben dem allgemeinen Schreiblimit des Portals von 60; ein langer Auszug sperrt damit weder die
  Antworten noch das Schreiben von Rechnungen (`portal-kontingente.test.ts`, `aktionen.test.ts` des
  Portals).
- **Exportaufträge (D-83).** Eine Exportzeile nennt statt Freitext den Fehlercode aus
  `AUFTRAG_FEHLERCODES`; der Jahresabschluss zeigt dazu einen festen Text.
- **Statuscodes (K-T14, K-R04).** Unter `/portal` und `/staff/pruefer` gibt es kein
  `loading.tsx`, damit `notFound()` HTTP 404 ergibt (Struktur-Guard
  `seiten-statuscodes.test.ts`, E2E `28-statuscodes.spec.ts`). Die Prüferansicht antwortet bei
  ausgeschaltetem Modul mit 404 statt „Kein Zugriff“ (wie jede Seite eines ausgeschalteten
  Moduls, siehe Entscheidungslogik) und ebenso, wenn fibu die Freigabe beim Lesen nicht mehr gelten
  lässt (`FREIGABE_NICHT_GUELTIG`, etwa nach dem Widerruf). Ohne bereitgestellten Dienst bleibt
  der feste Hinweis. Eine ungültige Kennung in der Adresse ergibt immer 404, auch wenn der Dienst
  fehlt oder nicht antwortet (22. Dezember 2026, `seiten-kennungen.test.ts`). Die taxone-Layouts
  geben die Seite deshalb auch bei Störung aus; den Hinweis zeigt die Seite. Eine Kennung, die
  erst der Vertrag nicht zulässt, wertet `fibuLesen` ohne Anfrage als nicht gefunden.
- **Rückfragen (K-T01, K-R03).** Die Mandantin stellt eine Frage im Portal; die Konsole prüft
  Nachrichtenfach, Kontakt und Mandat, ruft `portalFrageStellen` nur mit dem Belegbezug und legt
  unter der zurückgegebenen ID den Thread mit der Frage an; scheitert das, nimmt sie die Frage in
  fibu zurück. Eine neue Frage benachrichtigt die Betreuung per E-Mail ohne Text
  (`ACCESS-NOTIFICATION-RECIPIENT-001`, `MAIL-OUTBOX-001`). Die Antwort der Kanzlei in der
  Mandantenakte vermerkt fibu nur mit der ID der Nachricht, die die Konsole danach in den Thread
  schreibt; antworten darf nur, wer das Recht für Mandantenpost hat. Antworten direkt im Postfach
  (`/staff/inbox`) setzen den Vermerk in fibu nicht. Gelingt die Rücknahme in fibu nicht oder
  scheitert nach einer gespeicherten Antwort der Hinweis an die Kontakte, steht das mit den IDs und
  der Fehlerklasse im Log, ohne Text und Adressen (K-N03); die Antwort bleibt gesendet.
- **Frage zu einer Kontobuchung und verlorene Antwort (K-T01, 23. Dezember 2026, ungeprüfter Entwurf).**
  „Ihre Kanzlei fragen“ zu einer Buchung vom Kontoauszug ist eine Frage wie jede andere: Sie steht mit
  Buchungstag, Betrag, Gegenseite und Verwendungszweck im Postfach, und die Betreuung bekommt die
  E-Mail. fibu legt diese Frage selbst an und nennt ihre ID nicht. Die Konsole liest die Fragenliste
  davor und danach und legt den Thread unter der einen neuen Frage an, die noch keinen hat. Ist sie
  nicht eindeutig oder scheitert der Thread, löst die Konsole die Buchung in fibu wieder; damit ist
  auch die Frage zurückgenommen, und die Mandantin sieht, dass nichts gespeichert ist. Geht die
  Antwort von fibu auf eine Frage verloren, sucht die Konsole ebenso nach der neuen Frage; findet sie
  keine eindeutige, bleibt der Ausgang offen. Löst die Mandantin die Buchung später, endet der Thread
  mit dem Vermerk der Rücknahme (`kontofrage.ts`, `fragenstand.ts`, `aktionen.test.ts` des Portals,
  E2E `27-fibu-taxone.spec.ts`).
- **Fragen ohne lesbaren Verlauf (K-T01, 23. Dezember 2026, ungeprüfter Entwurf).** Wer den Verlauf
  einer Frage nicht lesen kann, sieht den Grund statt einer leeren Frage: in der Mandantenakte ohne
  das Recht für Mandantenpost, im Portal bei ausgeschaltetem Nachrichtenfach, auf beiden Seiten bei
  einer Frage ohne Verlauf. Genannt sind Tag, Bezug und ob die Frage beantwortet ist; ein Antwortfeld
  gibt es dort nicht. Im Portal bleibt eine offene Frage in der Liste und lässt sich zurücknehmen.
  Vermerkt fibu eine Antwort, deren Nachricht im Verlauf fehlt, steht die Frage als offen da, und die
  Kanzlei kann die Antwort erneut senden (`fragen.ts`, `fragen-ohne-verlauf.test.tsx`).
- **Lebenszeichen (fibu D-64).** `/staff/admin/jobs` zeigt den Stand der Konsole-Worker (Redis)
  und des fibu-Workers (`GET /v1/health`, Feld `worker`) mit festen Texten.
- **Störungen des fibu-Workers (22. Dezember 2026).** Einstellungen → Integrationen zeigt fibu wie das
  Tax-CMS. Meldet der Dienst unter `worker.stoerungen` einen anhaltend scheiternden Bereich (Planung
  oder Ausführung von Aufträgen), steht dort statt „Erreichbar“ der Hinweis „Worker gestört“ mit
  Beginn, Fehlversuchen in Folge, Zahl betroffener Kanzleien und Fehlercode, bei
  `DATENBANK_GESTOERT` und `ZEITLIMIT` auch mit der Ursache in Worten (23. Dezember 2026). Welche
  Kanzlei betroffen ist, nennt nur das Protokoll des Dienstes. Hat sich kein Worker innerhalb der
  Frist des Vertrags (120 Sekunden) gemeldet oder liegt gar kein Lebenszeichen vor, steht dort „Worker
  meldet sich nicht“ mit der letzten Meldung (23. Dezember 2026): Ein stehender Worker meldet keine
  Störung und erschien bis dahin als „Erreichbar“. Die Bereitschaft in `/api/health` ändert sich nicht.

### Nachtrag 29. Dezember 2026: Zugang je Aufrufer

Ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen.

- **Bindung.** fibu führt jedes Dienst-Token und jeden Schlüssel unter einem Aufrufer. Die Schlüssel der
  Kanzlei bestätigen `KANZLEI`, `PRUEFER` und `SYSTEM`, die des Portals nur `MANDANT`. Token und Schlüssel
  verschiedener Aufrufer taugen nicht miteinander; das Token des Portals öffnet keinen Endpunkt ohne Akteur.
  fibu prüft das nach der Signatur und bevor es etwas ändert.
- **Anzeige.** Der Client nennt den Fall eigens (`FibuNichtZugelassen`). Seiten und Aktionen zeigen „derzeit
  nicht erreichbar“ und schreiben eine Warnung ins Log, die Verbindungsprüfung nennt Dienst-Token und
  Schlüssel (`client.test.ts`, `zustand.test.ts`, `checks.test.ts`).
- **Worker.** Der Lauf endet sofort; kein Beleg gilt deshalb als abgewiesen (`fibu-ausfall.test.ts`).
- **Grenze.** Ein Prozess der Konsole hat je Dienst einen Zugang. Mit dem der Kanzlei weist fibu die
  Portalseiten von taxone ab; sie brauchen einen eigenen Prozess mit dem Zugang des Portals.
- **Einrichtung.** `fibu setup managed`, `deploy`, `update` und `doctor --fix` legen dem Portal einen eigenen
  Zugang an, soweit er fehlt. app und worker bekommen ihn nicht, das Portal bekommt den der Kanzlei nicht. Ein
  ungültiger Wert wird genannt und nie still ersetzt. Bei `external` nennt die CLI die Einträge beider
  Aufrufer für den fremden Betreiber, von Tokens nur den Ablageort; bis er den Zugang des Portals
  hinterlegt, weist fibu nur das Portal ab.
- **Rotation.** `rotate-token` und `rotate-key` erneuern den Zugang genau eines Aufrufers (`--aufrufer portal`,
  sonst die Kanzlei) und starten nur dessen Dienste und `fibu-api` neu. Ein angehaltenes Portal bleibt dabei
  aus, ebenso bei `setup` und `disable`; es liest den neuen Zugang beim nächsten Start.
- **Bestehende Anlagen.** Ältere Images kennen keine Aufrufer. Die CLI schreibt die Listen vor dem Start von
  `fibu-api` in der Form, die dessen Vertragsstand liest, auch beim `rollback`; Token und Schlüssel der Kanzlei
  bleiben gleich. Das gilt für jeden Aufruf, der den Container von `fibu-api` neu erzeugt, auch von Hand
  über `./taxtronik compose`. Ein Abbruch schadet nicht, der nächste Lauf setzt fort. Der `rollback` auf einen solchen
  Stand ist gesperrt, solange eine Rotation des Portals offen ist.
- **Bereitschaft des Portals.** `GET /v1/health` steht dem Zugang des Portals nicht offen. Sein Prozess ruft
  `checkFibu` deshalb nicht auf; mit dem Aufruf wäre er bei gesundem fibu dauerhaft nicht bereit. Fällt fibu
  aus, bleibt das Portal bereit, und nur die taxone-Seiten melden „derzeit nicht erreichbar“. Die Kanzlei
  prüft fibu unverändert (`route.test.ts` unter `api/health`, beide Prozesse).

### Nachtrag 28. Dezember 2026: gemeinsamer Client und Vertragsstand (ADR 0017)

Ungeprüfter Entwurf, von der Kanzlei noch zu bestätigen.

- **Vertragsstand.** fibu nennt in `GET /v1/health` den Inhaltshash seines Vertrags. Weicht er von der
  Kopie der Konsole ab, nennen Einstellungen → Integrationen, `/api/health/detail`, `doctor`
  (`FIBU_VERTRAG`) und `fibu status` die ältere Seite und was zu aktualisieren ist. Ein Dienst ohne diese
  Angabe ist älter. Solange die Antwort lesbar ist, bleibt es ein Hinweis; eine unlesbare Antwort gilt
  weiter als Störung und wird nie teilweise übernommen (`client.test.ts`, `checks.test.ts`,
  `presentation.test.ts`, `ops-fibu.test.sh`).
- **Gemeinsamer Client und Ablauf.** Transport, Frist, Schutzschalter und Fehlerklassen sowie der Ablauf
  von Seite, Aktion und Route stehen für fibu und Tax-CMS einmal. Akteur und Texte bleiben je Dienst
  getrennt. Issuer, Audience, Header und Akteursarten nennt jeder Dienst selbst; einen Vorgabewert gibt es
  nicht.
- **Teilerfolg.** Hat fibu in einer mehrstufigen Aktion schon etwas angenommen und scheitert ein späterer
  Schritt, lädt die Seite neu. Bisher zeigte sie den alten Stand, wie beim Tax-CMS schon geregelt
  (`aktion.test.ts`).

### Nachtrag 26. Dezember 2026: Vertragsstand fibu 4dfb2b3

Ungeprüfter Entwurf.

- **Ursache eines unpassenden Stands.** Ein 409 `STATUS_UNPASSEND` nennt in `felder.ursache` einen Code
  aus `STATUS_URSACHEN`, bei einzelnen Buchungen des Stapels zusätzlich je Buchung. `ursache-texte.ts`
  hat je Code einen festen Text (vollständig über alle Codes, `satisfies`). Die Texte je Schritt, die
  mehrere mögliche Gründe aufzählen, gelten nur noch ohne bekannte Ursache (älterer Dienst). Beim
  Ändern eines Anlageguts sagt der Text zusätzlich, dass Buchungen nur den Wechsel in den oder aus dem
  Sammelposten sperren. Je Buchung steht der Grund nur, wenn ihn die Meldung nicht schon nennt. Im Log
  steht nur der Code (`zustand.test.ts`, `werkbank-stapel.test.tsx`, `anlagen.test.tsx`,
  `gesellschafter.test.tsx`, `jahresabschluss-seite.test.tsx`).
- **Neubuchung.** Der Text kommt aus `reversalOfDescription`, nicht mehr aus dem Text des Stornos: Text
  oder Grund mit „ – “ ergaben sonst einen falschen Text (`buchungen-seiten.test.tsx`).
- **Anlagegüter.** Der Plan zeigt je Monat, ob die AfA im Entwurf, in Prüfung oder festgeschrieben ist,
  mit dem Weg zum Stapel. Stehen ältere Buchungen auf einem anderen Anlagekonto, sagt es die Seite. Nach
  dem Löschen unterscheidet die Liste „entfernt“ und „stillgelegt“. Eine nötige Berichtigung nennt ihre
  Zeiträume (`anlagen.test.tsx`, `anlagen-afa.test.tsx`).
- **Steuern.** Überholt ist eine Voranmeldung auch, wenn die Gestattung der Ist-Versteuerung nach der
  Berechnung endete; durch eine geänderte Gestattung verschobene Buchungen heißen nicht mehr „neu
  festgeschrieben“. Eine Sondervorauszahlung bleibt übermittelbar, wenn sich das Vorjahr ändert, und
  bekommt nur einen Hinweis. Fehlt einer Gestattung der Nachweis, sagen es Übersicht, Arbeitsliste und
  Steuerseite, weil Umsätze ihres Zeitraums bis dahin nicht festzuschreiben sind (`steuern-seite.test.tsx`,
  `vat-return-state.test.ts`, `uebersicht.test.tsx`, `arbeitsliste.test.tsx`).
- **Prüfungsfall.** Welche Bestände gelesen wurden, folgt aus den Zahlen des jüngsten Bestands
  (`sourceCoverage`), ohne sie aus der Art. Die Steuerwirkung nennt zuerst die der offenen Hinweise
  (`pruefungsfall.test.tsx`).
- **Große Stapel und Kontenlisten.** Der Client nimmt JSON-Antworten über 8 MiB nur an, wo das
  Endpunktregister es erlaubt (`antwortMaxBytes`, `client.test.ts`). Liefert fibu nicht alle Konten eines
  Jahres, sagt es die Kontenliste (`listen-blaettern.test.tsx`).
- **Offen.** Gestattungen erfassen, beenden und mit Nachweis ergänzen sowie DATEV-Nummern eines
  bestehenden Betriebs ändern kann der Dienst; die Konsole bietet dafür noch keine Masken.

### Nachtrag E13 (18. Dezember 2026): Zeitstempel der Tagessiegel

Entscheidung Reys vom 18.12.2026 (fibu D-63/E13, ADR 0016, Nachtrag): Die Konsole stempelt die
Tagessiegel von fibu mit ihrer TSA aus den Einstellungen; fibu ruft keine TSA.

- **Ablauf.** Der Worker-Job `fibu-zeitstempel` (alle 15 Minuten, ohne BullMQ-Wiederholung) läuft
  je Tenant mit Modul `fibu` unter dem Lease des Systemakteurs wie Abholung und Stammdaten. Er holt
  bis zu 50 Siegel ohne Zeitstempel (`siegelOffenLesen`); ohne offene Siegel löst er keine TSA auf.
  Die TSA wählt `resolveTsa(tenantId, 'stamp')` (Einstellung `evidence.tsa`, dann
  `TIMESTAMP_AUTHORITY_URL`, dann GlobalSign). Je Siegel stempelt er die UTF-8-Bytes des
  Stempelwerts `fibu:audit-seal-timestamp:v1:<Siegel-Hash>`, prüft die Antwort mit
  `verifyDetailed` gegen die Vertrauensanker (AUDIT-RFC3161-ANCHOR-001) und liefert sie nur bei
  `trustAnchored` als Base64 ab (`zeitstempelAbliefern`), mit der Adresse der TSA ohne
  Zugangsdaten, Query und Fragment.
- **Fehler und Wiederholung.** Lokaler Entwicklungsstempel: nichts abgeliefert, Zähler
  `ohneTsa`. TSA-Fehler, Antwort ohne Token oder nicht verankert oder Störung von fibu: Zähler
  `fehler`, Lauf des Tenants endet, der nächste Lauf versucht es erneut. Eine Ablehnung durch fibu
  (400 mit Prüfcode, Zähler `abgelehnt`), 409 `VORGANG_ABGESCHLOSSEN` (anderer Lauf war schneller)
  und 404 betreffen nur das Siegel; der Lauf fährt mit dem nächsten fort. Fünf Ablehnungen in Folge
  beenden ihn, dann liegt es nicht am einzelnen Siegel; abgelehnte Siegel kommen im nächsten Lauf
  zuletzt dran (FP-A9-12, 22. Dezember 2026; bis dahin beendete die erste Ablehnung den Lauf, und
  spätere Siegel blieben ohne Zeitstempel). Dasselbe gilt für ein Siegel, an dem die TSA oder fibu
  ausgefallen ist (23. Dezember 2026): Scheitert fibu an ihm immer, hält es die späteren nicht auf. Dieselbe Antwort erneut ist in fibu idempotent. Im Log stehen nie Mandanten-IDs,
  Siegel-Hashes, Tokens oder die Adresse der TSA.
- **Texte.** Die drei neuen Prüfcodes `ZEITSTEMPEL_UNGUELTIG`, `ZEITSTEMPEL_FREMDER_WERT` und
  `ZEITSTEMPEL_ZEIT_UNPLAUSIBEL` haben feste Texte (`ungueltig-texte.ts`); eine Person sieht sie
  nicht, weil nur der Systemakteur abliefert.
- **Betrieb.** `./taxtronik fibu setup` richtet für fibu keinen Zeitstempeldienst mehr ein und
  weist `--tsa-url`, `--tsa-ca` und `--tsa-kette` mit Hinweis ab; die Materialien `tsa-ca` und
  `tsa-kette`, die doctor-Zeile `FIBU_TSA_URL` und die TSA-Variablen in
  `docker-compose.fibu.yml` entfallen. doctor meldet Siegel ohne Zeitstempel nach 36 Stunden
  (`FIBU_ZEITSTEMPEL`) mit Verweis auf den Job und die TSA der Konsole.
- **Nachweise.** `fibu-zeitstempel.test.ts` (echter Client gegen einen Fake-fibu-Server, Attrappen
  von TSA und Lease), `fibu-systemakteur-guard.test.ts`, `ops-fibu.test.sh`,
  `redteam-ops-fibu.test.sh`, `fibu-compose.test.mjs`, Scheduler- und Queue-Tests.

### Nachtrag FP-L1-N02 und FP-G2-N02 (22. Dezember 2026): Wiederherstellung ohne leere Bücher

Technische Absicherung im Betrieb, keine neue fachliche Aussage. Befunde:
`docs/reviews/2026-12-21-fibu-anbindung-pruefung.md`.

- **Tausch erst nach der Prüfung.** `./taxtronik fibu restore` spielt in eine neue Datenbank ein,
  prüft dort Tabellen und Schlüssel-IDs der Siegel gegen den Ring und benennt beide Datenbanken in
  einer Transaktion um.
- **Kein Ersatz ohne Sicherung.** Scheitert die Sicherung der bisherigen Datenbank, endet der Restore
  mit dem bisherigen Stand. Ob ein Schaden, ein Neustart des Servers, ein verweigerter Zugriff oder
  die Ablage die Ursache ist, entscheidet nicht die CLI: Erst mit `--confirm-ohne-sicherung` setzt sie
  die Datenbank unter anderem Namen beiseite. Nur eine fehlende oder leere ersetzt sie ohne Rückfrage.
- **Ein Vorgang zur Zeit.** Restore, deploy, update, Rollback, Einrichtung, Rotation und Sicherung
  schließen einander von Anfang bis Ende aus, damit keine Buchung zwischen Sicherung und Tausch
  verlorengeht. Startet jemand `fibu-api` oder `fibu-worker` von Hand, endet der Restore vor dem Tausch.
  Eine Sicherung, die auf die Sperre wartet, liest danach die Konfiguration neu: Es gelten
  Aufbewahrungszahl und Ablage zu diesem Zeitpunkt, ein inzwischen abgeschaltetes fibu bleibt in Ruhe.
  Jeder Compose-Aufruf der CLI, auch `logs` und `ps`, stellt die Laufzeitdateien bereit; das tut immer
  nur einer zugleich, damit ein zweites Terminal weder Restore noch deploy abbricht. `fibu disable`
  löscht sie unter derselben Sperre; ein Aufruf von vorher legt keine Zugangsdaten wieder an.
- **Abgebrochener Start.** Endet ein Start vorzeitig (Strg-C, abgerissene Verbindung), während Compose
  einen Container ersetzt, bleibt der neue ungestartet unter vorläufigem Namen zurück. Der
  nächste startende Aufruf der CLI räumt ihn seit dem 23. Dezember 2026 auf. Zuvor hielt er den laufenden
  Dienst an, startete keinen und meldete Erfolg, auch der Befehl, den ein abgebrochener Restore nennt.
  Nach `start` oder `restart` liefen zwei `fibu-worker` oder zwei Datenbankserver auf denselben
  Dateien, was die Bücher beschädigen kann. Erzeugt ein Aufruf in einem zweiten Terminal den Container
  gerade erst, wartet die CLI höchstens zwei Minuten auf dessen Ende und endet sonst mit Fehler.
- **Kein stiller Halbzustand.** Gibt es keinen gültigen Stand, sperrt der Merker `restore-offen` in
  der Ablage deploy, update, Rollback, Rotation und Sicherung, und die fibu-Dienste erhalten keine
  Datenbankverbindung, auch nicht über Dateien aus dem abgebrochenen Lauf; doctor meldet `FEHLT`. Vom
  Merker bis zum Abschluss bekommt sie nur `fibu-migrate`. Hat jemand inzwischen einen Dienst von Hand
  gestartet, stoppt ihn das Ende mit offenem Merker: In die ungeprüfte Datenbank bucht niemand.
  Jedes Ende, das die CLI noch bemerkt, nennt den geltenden Stand. Auch wenn SIGHUP (abgerissene
  Verbindung) oder Strg-C zweimal kurz nacheinander eintrifft, entfällt das Aufräumen nicht mehr
  (seit dem 23. Dezember 2026), ebenso bei Sicherung und Migrationsschritt. Ein zweites SIGTERM beendet
  das Aufräumen von Restore und Migrationsschritt mit Absicht: Merker und Bücher stimmen, die Meldung
  kann fehlen. `fibu-api` startet erst nach dem
  Entfernen des Merkers; ein verlangter zweiter Restore verwirft deshalb keine Buchungen.
- **Keine leeren Bücher.** Eine Datenbank ohne Schema gilt nur ohne Sicherungsstempel, ohne Dump
  in den Ablagen der CLI und ohne Full-Backup mit fibu-Dump als erster Start und wird nie als
  Sicherung abgelegt. Letzteres hält der Host seit dem 23. Dezember 2026 in einem eigenen Beleg fest:
  Hatte er nur Full-Backups, begannen nach einem Volumeverlust leere Bücher. Lesbare Dumps ohne
  jede Tabelle und ein Stempel, der einen solchen nennt, sind kein Beleg für frühere Bücher. Ein
  volles temporäres Verzeichnis macht aus einem guten Dump keinen leeren (23. Dezember 2026). Migriert
  wird nur, nachdem die CLI das geklärt hat: Compose startet `fibu-migrate` bei keinem Neustart mit,
  auch nicht nach `restart fibu-db`, und außerhalb des Migrationsschritts findet er keine
  Datenbankverbindung vor, auch nicht nach einem gescheiterten oder abgebrochenen Start. Sonst begännen nach einem Datenverlust leere Bücher, und deren Sicherungen
  verdrängten die guten.
- **Vorhandene Daten sind nie „noch keine Daten“.** Die CLI erkennt sie am Container und am Namen des
  Volumes, das Compose verwendet, auch wenn es von Hand angelegt wurde. Liegen sie unter einem anderen
  Projektnamen oder gibt Docker keine Auskunft, enden Sicherung, Start, Restore und das Anlegen des
  Siegel-Schlüsselrings mit Fehler, bevor Compose ein leeres Volume daneben anlegt; ein laufendes
  `fibu-db` wird weiter gesichert. Auch doctor nennt den Fund neben einer eigenen, leeren oder fehlenden
  Datenbank und rät dort weder zu `deploy` noch zum Restore; läuft `fibu-db` nicht, steht er dort als
  Hinweis. Fehlt die Datenbank fibu im eigenen Volume ganz, nennen ihn seit dem 23. Dezember 2026 auch
  `deploy` und die Sicherungen statt des Restores: Der ältere Dump träte sonst an die Stelle der neueren
  Bücher. Fehlt das Volume, obwohl es Sicherungen gibt, meldet auch die tägliche Sicherung den Verlust.
- **Neuer Host.** Ohne Last-Good-Stand löst der Restore den signierten Release-Vertrag selbst auf;
  `deploy` und Restore sperren sich nicht gegenseitig. Das Full-Backup enthält den
  Sicherungsstempel; nach dem Zurücklegen hält `deploy` an der leeren Datenbank an, auch wenn noch
  kein Dump in der Ablage liegt. Lief auf dem Quellhost nie eine fibu-Sicherung, entsteht der Stempel
  aus dem Dump im Archiv. Trotz Stempels auf dem Quellhost fehlt er dort nur, wenn die laufende Datenbank kein
  Schema hat und er einen Dump ohne jede Tabelle nennt, der auf dem Quellhost liegt: Der neue Host
  verlangte sonst einen Restore ohne Dump. In jedem Zweifel bleibt er im Archiv. Nach dem `rollback`
  gehört ein zweites `deploy` zur Reihenfolge: Erst dieses plant die tägliche Sicherung und startet
  ein verwaltetes Signal.
- **Rückfall.** Kommt nach deploy, update oder rollback ein neuer Dienst nicht hoch, starten
  `fibu-api` und `fibu-worker` in der bisherigen Version. Beide werden versucht, auch wenn einer
  scheitert; die Meldung nennt jeden fehlenden.
- **Full-Backup.** `./taxtronik backup-full` lehnt bei offenem Merker und ohne brauchbare
  fibu-Datenbank ab, bevor es Konsole und fibu anhält; ohne fibu (`fibu disable`) läuft es weiter,
  ebenso vor dem ersten Start von fibu. Dann startet es auch keinen fibu-Dienst: Ohne Schema würde er
  nie gesund, und Compose legte ein leeres Volume an.
- **Kein Zugriff ist kein Schaden.** Antwortet der Server, die Datenbank fibu aber nicht (voller
  Datenträger, Verbindungsgrenze, gesperrt), brechen deploy, Sicherung und doctor mit der Meldung des
  Servers ab und raten nicht zur Wiederherstellung.
- **Sicherung ohne Object Store.** `./taxtronik backup`, `fibu backup` und der Zeitplan legen den Dump
  zuerst lokal ab und enden ohne Upload mit Fehler und ohne Stempel. Die Rotation schafft Platz, bevor der
  Lauf die Datenbank braucht (auf einer vollen gemeinsamen Platte antwortet sie sonst nie wieder); die
  `FIBU_BACKUP_KEEP` neuesten Dumps mit Prüfsumme und der des laufenden Laufs bleiben (FP-L1-N10).
- **Schreibfehler.** Passt eine Datei nicht oder nur teilweise auf die Platte, endet der Befehl mit
  Fehler; `.env`, Ablage, Siegel-Schlüsselring und Rotationszustand bleiben unverändert (23. Dezember
  2026). Zuvor leerte etwa `fibu disable` auf voller Platte die `.env` mit allen Geheimnissen der
  Konsole und meldete Erfolg. Lassen sich die Laufzeitdateien nicht schreiben, startet die CLI nichts;
  Dienste ansehen und von Hand stoppen (`ps`, `logs`, `stop`) geht weiter. Umlaute in einer als ANSI
  gespeicherten `.env` kosten beim Setzen eines Werts keine Zeilen mehr. Seit dem 23. Dezember
  2026 gehen auch beim Laden keine Werte mehr verloren, und ein Geheimnis mit Umlaut gilt nicht mehr als
  leer; zuvor schrieb `doctor --fix` ein neues darüber.
- **Ohne Ring des Sicherungszeitpunkts** verlangt der Restore die Bestätigung
  `--confirm-siegel-unpruefbar`; die betroffenen Siegel bleiben unprüfbar und gemeldet.
- **Nachweise.** `fibu-restore-postgres.test.sh` (echtes PostgreSQL 18, harter Abbruch und Signale
  an jeder Stelle, Absturz des Servers, verweigerte Verbindung, volle Ablage, leere Altsicherung; im
  CI-Job `restore`), `ops-fibu.test.sh` (neuer Host mit signiertem Release-Vertrag, Stempel im
  Full-Backup, Full-Backup als einziger Beleg, volles temporäres Verzeichnis, Full-Backup bei offenem Merker, Entzug der Verbindung, Verbindung für `fibu-migrate`
  nur im Migrationsschritt, wiederholtes Signal, abgebrochenes Neuerzeugen, Rotation, Sicherung ohne Object Store, Schreibfehler, Ablauf der beiden
  Disaster-Recovery-Anleitungen), `fibu-compose.test.mjs` (`fibu-migrate` nie als Folge eines anderen
  Aufrufs, CI-Schritt, Disaster-Recovery-Anleitung).

## Fachliche Prüffragen

- Keine eigene Aussage zur Buchführung; deren fachliche Regeln prüft der Katalog von fibu.
- Darf die Meldung des taxone-Kerns zu `TAXONE_ABGELEHNT` der Mandantin und der Kanzlei angezeigt
  werden? (Für `UNGUELTIG` gelten seit E3 feste Texte je Prüfcode.)
- Soll eine Buchhaltung nur für zugelassene Mandanten eingerichtet werden können?

## Technische Nachweise

`env-fibu.test.ts` prüft Betriebsarten, Pflichtfelder, https in Produktion, Wert oder Datei und
Meldungen ohne Inhalt. `dienst.test.ts` prüft Ende zu Ende, dass die Bestätigung im Header mit dem
konfigurierten Schlüssel signiert ist und vom Vertrag angenommen wird. `zustand.test.ts`,
`aktion.test.ts`, `seite.test.ts` und `route.test.ts` prüfen Gate und feste Texte,
`checks.test.ts` den Gesundheitscheck und `module-registry.test.ts` den Modulschalter.

Seit F6: Die Routentests unter `api/health` prüfen Bereitschaft und Detailantwort mit und ohne
fibu, `navigation-registry.test.ts` und `protected-layouts.test.tsx` die Menüpunkte nur mit
bereitgestelltem Dienst. `fibu-stammdaten-db.test.ts` prüft gegen PostgreSQL die Meldung
anonymisierter Mandanten (bekannt, nie bekannt mit 404, 409 als Fehler ohne Namen und IDs im Log)
und die Fortsetzung über die Grenze je Lauf. `taxone/__tests__/aktion.test.ts` und die
Aktionstests beider taxone-Bereiche prüfen die Meldung zu `TAXONE_ABGELEHNT`, ihre Bereinigung und
die Gegenprobe, dass andere Gründe nie Texte des Dienstes zeigen; der Aktionstest der
Mandantenakte prüft die Stammdaten nur mit „verwalten“. `25-fibu.spec.ts` und
`27-fibu-taxone.spec.ts` laufen im Job `e2e-paranoid` gegen einen echten fibu-Dienst aus dem
vendorten Commit.

Seit dem 29. Dezember 2026: `vertrag-dienst.test.ts` prüft gegen den gebauten Dienst beide Zugänge samt
Gegenproben: Personen und Systemakteur mit dem Schlüssel des Portals, ein Kontakt mit dem der Kanzlei,
vertauschte Token und Schlüssel, `/v1/health` mit dem Token des Portals. Dieselben Images startet
`scripts/ci/dienst-listen.sh` im selben Job mit den Listen der Operator-CLI: neu eingerichtet, aus einem
Bestand ohne Aufrufer umgestellt und während einer Rotation des Portals; ohne Umstellung und ohne Token des
Portals müssen sie den Start abbrechen. `ops-fibu.test.sh` prüft Umstellung, Abbruch, Rückweg und Rotation je
Aufrufer mit den Prüffunktionen des vendorten Vertrags, `fibu-compose.test.mjs`, dass app und worker nur den
Zugang der Kanzlei bekommen.
