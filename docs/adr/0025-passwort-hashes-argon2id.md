# ADR 0025 — Passwort-Hashes: argon2id aus node:crypto

**Status**: Vorschlag, von der Kanzlei noch zu bestätigen (Parameter)
**Datum**: 2026-12-28
**Kontext**: Staff-Passwörter und Backup-Codes waren mit bcrypt (Kosten 12) gehasht,
gerechnet von `bcryptjs` in JavaScript. Ein Vergleich kostete rund 450 ms CPU. Seit
S-09 rechnet jeder Anmeldeversuch, auch zu einem unbekannten Konto; ohne
vertrauenswürdige Client-IP lässt das Limit zehn Versuche je Sekunde zu, mehr als der
Passwort-Pool auf vier Threads schafft. Node 24 bringt argon2id mit, das OWASP und
RFC 9106 empfehlen und das im Gegensatz zu bcrypt viel Speicher verlangt.

## Entscheidung

1. **Neue Hashes sind argon2id** im PHC-Format, gerechnet mit `node:crypto`
   (`packages/crypto/src/password-hash.ts`). Die Web-Anwendung rechnet weiter nur im
   begrenzten Worker-Thread-Pool.
2. **Parameter: 46 MiB, ein Durchlauf, eine Spur**, Salz 128 Bit, Hash 256 Bit. Das ist
   die speicherstärkste der Einstellungen, die OWASP als gleichwertig nennt.
3. **Alte Hashes bleiben gültig.** Der Passwortschritt der Anmeldung ersetzt einen
   bcrypt-Hash, sobald das Passwort bestätigt ist; `authRevision` und Sitzungen
   bleiben, `auth.password_hash.renew` steht in der Prüfkette. `bcryptjs` prüft nur noch
   alte Hashes und bleibt deshalb Abhängigkeit von `apps/web`.
4. **Solange sich ein Konto mit einem bcrypt-Hash anmelden kann, kostet jeder Versuch
   einen argon2id- und einen bcrypt-Vergleich.** Sonst antwortete die Anmeldung bei
   einem alten Hash messbar langsamer als bei einem unbekannten Konto. Deaktivierte und
   Hardware-only-Konten zählen nicht mit.
5. **Backup-Codes werden nicht erneuert.** Der Klartext liegt nur beim Einlösen vor, und
   dann ist der Code verbraucht. Alte Codes bleiben gültig; neue entstehen bei der
   nächsten Einrichtung des zweiten Faktors.

## Messwerte

Node 24.24.0, Median, Rechner mit weiterer Last. „Zwei Kerne“ heißt: Prozess auf zwei
Kerne beschränkt.

| Einstellung (Speicher, Durchläufe, Spuren) | ein Hash | CPU    | vier Threads, zwei Kerne | Speicher bei vier Threads |
| ------------------------------------------ | -------- | ------ | ------------------------ | ------------------------- |
| OWASP 19 MiB, 2, 1                         | 55 ms    | 55 ms  | 17,8 je Sekunde          | +76 MiB                   |
| **OWASP 46 MiB, 1, 1**                     | 139 ms   | 139 ms | 17,2 je Sekunde          | +184 MiB                  |
| RFC 9106 64 MiB, 3, 4                      | 168 ms   | 369 ms | 4,7 je Sekunde           | +256 MiB                  |

Der Speicher ist gerechnet (Einstellung mal vier); gemessen stieg der Prozess
entsprechend.

| Passwortschritt mit dem echten Pool                                  | nur argon2id | Mischbestand |
| -------------------------------------------------------------------- | ------------ | ------------ |
| unbekanntes Konto                                                    | 115 ms       | 467 ms       |
| Konto mit argon2id-Hash                                              | 113 ms       | 462 ms       |
| Konto mit bcrypt-Hash                                                | entfällt     | 453 ms       |
| zehn Versuche je Sekunde, vier Threads: geprüft von 100              | 100          | 65           |
| zehn Versuche je Sekunde, zwei Kerne (zwei Threads): geprüft von 100 | 100          | 40           |

## Konsequenzen

- Der Pool hält das Sturm-Limit auch auf zwei Kernen aus, sobald alle aktiven Konten
  einmal angemeldet waren. Bis dahin ist die Last wie bisher.
- Wer sich nie anmeldet oder ein Passwort über 72 Byte mit altem Hash behält, hält den
  zweiten Vergleich am Leben. Abhilfe: Passwort ändern, zurücksetzen oder Konto
  deaktivieren.
- argon2id schneidet Passwörter nicht nach 72 Byte ab. Was hinter dem 72. Byte steht,
  hat bcrypt nie geprüft; ein so langes Passwort behält deshalb seinen alten Hash, bis
  es geändert wird. Sonst ersetzte ein Tippfehler am Ende das richtige Passwort.
- Ein älterer Stand der Konsole kann argon2id-Hashes nicht prüfen. Ein Rollback spielt
  ohnehin die Datenbank von vor dem Update zurück, sobald das Release Migrationen
  enthält (`assert_rollback_database_compatible`); darin stehen die alten Hashes.
- Andere Parameter lassen sich in `ARGON2ID_PARAMETERS` setzen; die nächste Anmeldung
  erneuert. Der Ausgleich aus Punkt 4 kennt aber nur bcrypt: Bei einer Änderung muss er
  auch die dann alten argon2id-Parameter umfassen.

## Alternativen verworfen

- **RFC 9106, zweite Empfehlung (64 MiB, drei Durchläufe, vier Spuren):** kostet so viel
  CPU wie bcrypt; zehn Versuche je Sekunde lasteten kleine Server weiter aus.
- **OWASP 19 MiB, zwei Durchläufe:** gleichwertig laut OWASP und schneller, verlangt
  einem Angreifer aber weniger Speicher ab. Der Speicher ist hier nicht knapp.
- **Das asynchrone `argon2`:** rechnet im Threadpool von libuv, auf den Dateizugriffe und
  Namensauflösung warten, ohne eigene Obergrenze.
- **Alte Hashes ungültig machen:** Jede Person bräuchte ein neues Passwort von der
  Administration.
