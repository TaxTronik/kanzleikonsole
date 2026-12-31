# Gegenprüfung der Nacharbeit zu den Erstinstallationen (31. Dezember 2026)

- Gegenstand: alle Änderungen aus [verwalteter Traefik](2026-12-31-erstinstallation-traefik.md),
  [eigener nginx](2026-12-31-erstinstallation-nginx.md) und [Nacharbeit](2026-12-31-erstinstallation-nacharbeit.md)
  bis `ecb464805`.
- Commit-Kennungen: Arbeitsstände von vor dem Zusammenfassen, im Repository nicht zu finden.
  Reihenfolge und Endstand stehen am Anfang des [Abschlussberichts](2026-12-30-umbau-abschluss.md).
- Die Prüfung lief durch KI-Werkzeuge mit Platzhalterdaten und ist keine fachliche Freigabe.

## Ersteinrichtung von n8n

- [x] Echter nginx mit der Vorlage und echter Traefik mit den Routen der CLI vor n8n 3.7.4: 32 Schreibweisen und Methoden
      von `/rest/owner/setup`, dazu HTTP/1.0 und WebSocket, bei nginx auch HTTP/2 (der verwaltete Traefik handelt nur
      HTTP/1.1 aus). Von einer fremden Adresse erreichte keine die Einrichtung.
- [x] Ohne Eigentümer führen Anmeldung, Einladung, Zurücksetzen des Passworts und die öffentliche API zu keinem Konto.
- [x] Mit Eigentümer gehen über beide Proxys Anmeldung, Einladen und Annehmen, Webhook, OAuth-Rückruf und WebSocket.
- [x] **Behoben: Sperre im verwalteten Traefik bei langer n8n-Domain wirkungslos.** Ursache: Die Route von n8n trug keinen Vorrang;
      Traefik nimmt dann die Länge der Regel, und ab 93 Zeichen Domain lag sie über der Sperre (100). **Nachweis:**
      `traefik-echt.test.mjs` mit langer Domain, vorher 502 statt 403. Andere Routen tragen ihren Vorrang ausdrücklich oder
      sind die einzige ihres Hosts.
- [x] **Behoben:** `doctor` und `deploy` nannten den Tunnel auf `127.0.0.1` auch bei anderem `N8N_BIND`; dort lauscht n8n dann nicht.
      **Nachweis:** „doctor warns while n8n has no owner“ und „deploy ends with the real addresses …“, vorher rot.
- [x] **Behoben:** Die Anleitung hielt ein Eigentümerkonto mit eigener Adresse für unbedenklich. n8n prüft die Adresse nicht;
      jetzt gehört die Anmeldung zur Prüfung.

## Full-Backup

- [x] Keine bisher lauffähige Einrichtung wird neu abgelehnt: Die Vorprüfung verlangt, was der Lauf später ohnehin verlangt.
      Offsite-Upload und die Zeitpläne von Tax-CMS und fibu benutzen sie nicht (gelesen).
- [x] **Behoben:** Ein Ordner statt der Schlüsseldatei und zwei Schlüssel, die nicht zusammengehören, fielen weiter erst beim
      Versiegeln auf, nachdem die Dienste gestanden hatten. **Nachweis:** „backup-full names a missing key setup …“, vorher rot.
- [x] **Behoben:** Die Anleitung schrieb mit `age-keygen` in einen Ordner, den sie nicht anlegte.

## GwG-Schranke und Einladung (GWG-ACTIVATION-GATE-001, GWG-SELF-ONBOARDING-001)

- [x] Vorprüfung und Trigger entscheiden in 108 Lagen gleich (Einladung, Prüfung, Schutzklasse). **Nachweis:** neuer Fall in
      `gwg-schranke-db.test.ts`.
- [x] Mit vollständigen Datenschutzangaben ist die Einladung unverändert. **Nachweis:** `gwg-einladung-db.test.tsx`.

## Offen

- [ ] `doctor` nennt keine übrig gebliebenen Container mehr, seit er die Meldung von Compose unterdrückt. `deploy` meldet sie weiter,
      `./taxtronik ps` zeigt sie.
- [ ] Mandatsstruktur und Mandatsübergabe, Hintergrundjobs „veraltet“: unverändert offen, siehe
      [Nacharbeit](2026-12-31-erstinstallation-nacharbeit.md). E2E am laufenden Stack und eine neue Installation sind am
      Stand `e8a397f36` [nachgeholt](2026-12-31-umstieg-und-rueckweg.md#endstand).

## Abschließende Läufe

Betriebstests und `pnpm lint` liefen am Stand mit allen Korrekturen; danach kamen nur zwei Katalogausnahmen und diese Liste hinzu.

- [x] Betrieb: alle 21 Teile von `pnpm test:ops` samt shellcheck, darin 224 Tests in `ops-lib`.
- [x] Datenbank: `gwg-schranke-db` und `gwg-einladung-db`, 52 Tests; `zugangsdaten-ablage`.
- [x] Browser: `dialog-hoehe.spec.ts` in vier Profilen, 16 Tests.
- [x] `pnpm lint`, Typen der Web-App, `docs:check`, `fachkatalog:check`; Diff-Gate gegen `ecb464805` und `d52b6dd31`.
- [ ] Nicht gelaufen: OAuth mit einem echten Anbieter. Übrige Web-Suiten und Full-Backup mit echtem `age` liefen hier nicht;
      **Nachtrag 31. Dezember:** beide grün am Stand `e8a397f36` ([Läufe](2026-12-31-umstieg-und-rueckweg.md#endstand)).
