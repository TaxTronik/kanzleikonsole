# Security- und Release-Workflow am Umbau (31. Dezember 2026)

- Anlass: `security.yml` läuft bei Pushes auf `main` und `develop`, bei Pull Requests und als Gate im Release, aber in keinem Job
  von `ci.yml`. Ein roter Schritt fiel deshalb erst in einer Nachprüfung auf.
- Geprüfter Stand: `ce4627d13`. Am Endstand wiederholt, siehe [Nachtrag](#nachtrag-vom-31-dezember-2026-endstand).
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Regel: ASSURANCE-RELEASE-EVIDENCE-001, bleibt ungeprüfter Entwurf.
- Aufbau: jeder Job in einem eigenen Docker-Daemon, die `run`-Schritte wörtlich. Der Release lief in einem Wegwerfklon mit
  datiertem Changelog und lokalem Tag.

## Befunde

- [x] **Die Imageprüfung brach ab:** Ihr Inventar kannte die neuen Dienste `portal` und `lesedienst` nicht. Ursache: Den Abgleich
      mit den echten Compose-Dateien prüfte kein Test. Er steht jetzt in `service-image-security.test.mjs` und läuft auch mit
      `pnpm test:ops`. **Nachweis:** Job `service-images` vorher rot, jetzt grün, kein sperrender Befund.
- [x] **Der Secret-Scan meldete drei Treffer** aus Commits des Umbaus: zwei Regelkennungen im Changelog und ein Längen-Dummy im
      Test des Meldungsinhalts. Keine Geheimnisse. Zwei Ausnahmen gelten nur für genau diese Form in genau diesen Dateien.
      **Nachweis:** Job `secrets` vorher rot, jetzt grün; Gegenproben in `gitleaks-config.test.sh`.
- [x] **`js-yaml` 4.3.2 ist verwundbar** (GHSA-2xrw-5p2q-h55j vom 30. Dezember, hoch), auch in `main`. Behoben mit 4.3.3. Das
      Paket ist älter als sieben Tage und hat keinen Installations-Hook, `allowBuilds` bleibt deshalb unverändert.
      **Nachweis (Nachtrag 31. Dezember):** am Stand `23e17691b` frische Installation mit leerem `node_modules` und leerem Store
      (916 Pakete), Job `dependencies` mit dem Audit und alle 14 Jobs aus `ci.yml` grün.
- [x] **Release-Schritte ohne Geheimnisse und Veröffentlichung:** Preflight, Bau von Web und Worker, Trivy, SBOM und Start als
      ganzer Stack. **Nachweis:** grün, je Image neun Befunde HIGH, kein CRITICAL.

## Offen

- [ ] Manifest-Konfiguration, Registry-Login, Pins von Tax-CMS und fibu gegen die Registry, Push und Manifest brauchen Geheimnisse
      oder veröffentlichen. Nicht ausgeführt.
- [ ] Lauf in Forgejo.

## Nachtrag vom 31. Dezember 2026: Endstand

- [x] `service-images`, `dependencies` und die Release-Schritte ohne Geheimnisse am Endstand `7d880eb97` mit BusyBox ab 1.37.0-r35:
      grün, Befunde HIGH mit verfügbarer Korrektur je Image 0, kein CRITICAL ([alle Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).
- [x] `secrets` vor der Übernahme an der zusammengefassten Historie mit dem Endstand und den Berichten: 1.522 Commits, kein Fund.

- [x] `service-images`, `secrets`, `dependencies` und die Release-Schritte ohne Geheimnisse am Stand `e8a397f36`: grün, je Image neun Befunde HIGH
      ([alle Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)). `security.yml`, `release.yml` und `ci.yml` sind seit `23e17691b` unverändert.
