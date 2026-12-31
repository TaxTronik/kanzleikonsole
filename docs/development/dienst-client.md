# Gemeinsamer Dienst-Client und Web-Rahmen

- **Dokumentstatus:** Ist-Dokumentation
- **Bezug:** [ADR 0017](../adr/0017-gemeinsamer-dienst-client.md),
  [Anbindung des Tax-CMS](tcms-anbindung.md), [Anbindung von fibu](fibu-anbindung.md)

Tax-CMS und fibu sind interne Dienste ohne eigene Oberfläche. Die Konsole ruft
beide auf demselben Weg auf. Was gleich ist, steht genau einmal:

| Ort                                   | Inhalt                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `@taxtronik/http-utils/dienst-client` | Transport: Prüfungen vor dem Senden, Zieladresse, Bestätigung, Zeitlimit, Wiederholung, Schutzschalter, Antwort, Fehlerklassen                |
| `packages/{tcms,fibu}-client`         | Profil des Dienstes und was nur er braucht (Postausgang des Tax-CMS, Datei-Antworten von fibu)                                                |
| `apps/web/src/server/dienstanbindung` | `dienst.ts` (Client je Prozess, Aktivierung), `akteur.ts` (Prüfschritte der Bestätigung), `anbindung.ts`, `seite.ts`, `aktion.ts`, `route.ts` |
| `apps/web/src/server/{tcms,fibu}`     | Einstiege mit Gate, Akteursabbildung (`akteur.ts`) und feste Texte (`zustand.ts`); beide bleiben je Dienst getrennt                           |

## 1. Profil

`DienstProfil` hält alles, was einen Dienst vom anderen unterscheidet: Issuer,
Audience, Header der Bestätigung, Akteursarten, Signatur, Endpunktregister,
Bindung des Akteurs an den Pfad, Fehlerklassen und Vertragsstand. Jede Angabe ist
Pflicht. Einen Vorgabewert gibt es absichtlich nicht: Eine vergessene Audience
ergäbe sonst eine Bestätigung, die der andere Dienst annimmt. Auch `akteurArten`
nennt jeder Aufrufer selbst: `PERSONEN_AKTEURE` in der Web-App, `NUR_SYSTEMAKTEUR`
allein im Worker.

## 2. Aufruf

```ts
const { daten, requestId } = await client.rufe(ENDPUNKTE.kontextLesen, {
  params: { mandantId },
  query: { stand: '2026-10-16' },
  akteur, // aus server/{tcms,fibu}/akteur.ts
});
```

Adressiert wird nur über das Endpunktregister des Vertrags; ein Objekt, das nicht
darin steht (auch keine Kopie eines Eintrags), wird nicht gesendet. Die Typen von
Eingabe und Ergebnis kommen aus den Schemas des Eintrags.

- **Vor dem Senden** (der Dienst entscheidet trotzdem selbst): Akteursart laut
  `akteure` des Eintrags und laut `akteurArten` des Clients, Pfadparameter,
  Bindung des Akteurs an den Pfad, Query- und Body-Schema, Body-Art und -Größe,
  Claims. Ein Fehler hier ist `…Ungueltig` mit `lokal: true`.
- **Bindung.** Target und Body entstehen je Aufruf genau einmal; der Hash läuft
  über genau die gesendeten Bytes. Pfadparameter müssen nach der Kodierung ein
  kanonisches Segment sein (`A-Z a-z 0-9 _ ~ -`); in der Query wird zusätzlich
  `!'()*` kodiert, weil der URL-Parser von fetch sonst z. B. `'` nachkodiert und
  das gesendete vom signierten Target abwiche. Vor dem Senden wird
  `pathname + search` gegen das signierte Target geprüft.
- **Bestätigung.** Dienst-Token als `Authorization: Bearer`, Akteursbestätigung
  im Header des Profils, je Versuch neu signiert (frisches `jti`), Lebensdauer
  30 s, höchstens 60 s.
- **Zeitlimit.** Alle Versuche eines Aufrufs teilen sich eine Frist: 10 s oder
  das `zeitlimitMs` des Eintrags, Health 3 s. Eine Seite wartet insgesamt
  höchstens 50 s (`SEITE_WARTEZEIT_MS`), eine Server-Action 45 s
  (`AKTION_WARTEZEIT_MS`), weil nginx ohne
  eigene Einstellung nach 60 s abbricht (die Vorlage der Konsole setzt 300 s).
- **Wiederholung.** Nur `GET` bei Transportfehler oder 503, solange die Frist noch
  mindestens 500 ms lässt; nie POST/PUT/PATCH/DELETE, nie 401, nie nach dem
  Zeitlimit.
- **Schutzschalter.** Der Client gilt für alle Kanzleien des Prozesses, deshalb
  zwei Stufen. Bleiben fünf Aufrufe eines Mandanten nacheinander ohne Ergebnis
  (Transport, Zeitlimit, 502/503/504), pausiert nur er 30 Sekunden
  (`grund: 'BREAKER'`); danach geht ein Versuch durch. Alle pausieren erst, wenn
  fünf verschiedene Mandanten nacheinander gar keine Antwort bekamen (Transport,
  Zeitlimit, 502/504). Jede Antwort des Dienstes, auch 500, 503 oder ein
  Vertragsbruch, setzt diese Zählung zurück. Aufrufe ohne Mandant zählen für ihre
  Prüferfreigabe oder Kanzlei.
- **Antwort.** `redirect: 'error'`, Größe hart begrenzt (Standard 8 MiB,
  `Content-Length` vorab, sonst gestreamt mit Abbruch), nur `application/json`,
  strenges JSON, Umschlag und Daten mit dem Schema des Eintrags, Erfolg nur mit
  seinem `erfolgStatus`. Die Schemas sind `strict`: Ein unbekanntes Feld ist ein
  Protokollfehler.
- **401.** Der Dienst schließt dabei die Verbindung, bei ungültigem Token auch vor
  dem Lesen des Bodys; dann kann statt der 401 ein Transportfehler ankommen.
- **Geheimnisse.** Token und Schlüssel (als `KeyObject`) stehen nur in privaten
  Feldern; `JSON.stringify(client)` zeigt Origin und kid.

## 3. Fehlerklassen

Jeder Dienst hat eigene Klassen mit denselben Eigenschaften; das Präfix ist `Tcms`
bzw. `Fibu`.

| Klasse                  | Anlass                                                           | Eigenschaften                                                                 |
| ----------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `…Ungueltig`            | 400, oder nicht gesendet                                         | `felder`, `lokal`                                                             |
| `…NichtAuthentifiziert` | 401                                                              |                                                                               |
| `…NichtBerechtigt`      | 403                                                              | `grund` aus `fehler.grund`                                                    |
| `…NichtZugelassen`      | 403 mit `ZUGANG_NICHT_ZUGELASSEN`                                |                                                                               |
| `…NichtGefunden`        | 404                                                              |                                                                               |
| `…Konflikt`             | 409                                                              | `konflikt` aus `fehler.konflikt`, `felder`                                    |
| `…NichtVerfuegbar`      | Transport, Zeitlimit, 500/502/503/504, Pause des Schutzschalters | `grund`, `systemCode`; ein 503 mit `code: 'ZEITLIMIT'` heißt: nichts geändert |
| `…ProtokollFehler`      | alles Unerwartete                                                | `grund`, `pfade` der Abweichungen ohne Werte                                  |

Jede Fehlerantwort wird mit `fehlerSchemaFuer(endpunkt)` geprüft: Ein 403 oder 409
ohne Grund oder mit einem Grund, den der Eintrag nicht nennt, ist ein
Protokollfehler. `message` enthält nur Status und Code, nie Antwortkörper oder
Header-Werte. Den Text des Dienstes trägt `meldung`; angezeigt und protokolliert
wird er nicht. Jeder Fehler nennt die `requestId`, die der Dienst erzeugt hat.

**Nicht zugelassener Zugang.** Fibu und Tax-CMS führen jedes Dienst-Token und jeden
Akteursschlüssel unter einem Aufrufer: `kanzlei` bestätigt `KANZLEI` und `SYSTEM` (bei
fibu auch `PRUEFER`), `portal` nur `MANDANT`. Token und Schlüssel verschiedener
Aufrufer taugen nicht miteinander, und das Token des Portals öffnet keinen Endpunkt
ohne Akteur, auch nicht `/v1/health`. Passt etwas davon nicht, antwortet der Dienst
mit diesem Code, bevor er etwas ändert. Das ist ein Fehler der Einrichtung oder
Missbrauch, nie ein fehlendes Recht der Person. Deshalb:

- Seiten und Aktionen zeigen „derzeit nicht erreichbar“, nicht „Kein Zugriff“, und
  schreiben eine Warnung ins Log. Den Anlass nennt nur das Log des Dienstes
  (`requestId`).
- Ein Worker-Lauf endet beim ersten solchen Fehler. Er gilt nie als Ablehnung des
  einzelnen Belegs oder Mandanten.
- _Einstellungen → Integrationen_ und `/api/health/detail` nennen Token und Schlüssel
  als Stelle, die zu prüfen ist.

Ein Prozess der Konsole hat je Dienst genau einen Zugang. Mit dem der Kanzlei erreicht
er keine Portalendpunkte, mit dem des Portals nichts anderes.

## 4. Vertragsstand

Dienst und Konsole müssen denselben Vertrag haben, denn beide Seiten lesen streng.
Damit eine Abweichung nicht nur als „derzeit nicht erreichbar“ auf einzelnen
Seiten auffällt, nennt jeder Dienst in `GET /v1/health` seinen `vertragsstand`:

- **Berechnung.** SHA-256 über die Zeilen `<sha256>  <pfad>` aller `.ts`-Dateien
  des Vertrags ohne Tests, nach Pfad sortiert. Der Dienst rechnet beim Bau des
  Images, die Konsole beim Sync aus `VENDOR.json`. Niemand pflegt den Wert von
  Hand.
- **`packages/{tcms,fibu}-contract/vertragsstand.json`** hält den Stand der Kopie
  (`stand`) und alle früheren Stände seit Einführung des Felds (`fruehere`). Der
  Sync liest sie aus der Historie der Quelle, auch übersprungene; ein flacher Klon
  reicht deshalb nicht. Die Vendor-Guards prüfen `stand` gegen die Dateien.
- **Welche Seite ist älter?** Gleicher Stand: passt. Steht der Stand des Dienstes in
  `fruehere` oder fehlt er, ist der Dienst älter. Sonst ist die Konsole älter.
- **Anzeige.** `client.health()` liefert `vertrag` (`GLEICH`, `DIENST_AELTER`,
  `KONSOLE_AELTER`). Ist schon die Health-Antwort nicht lesbar, trägt der
  Protokollfehler diesen Grund statt `SCHEMA`. _Einstellungen → Integrationen_ und
  `/api/health/detail` nennen die ältere Seite, `./taxtronik doctor` als
  `TCMS_VERTRAG`/`FIBU_VERTRAG`, `./taxtronik tcms|fibu status` in der Zeile
  „Vertragsstand“.
- **Folge.** Solange beide sich lesen können, ist eine Abweichung ein Hinweis und
  ändert den Gesamtstatus nicht. Das strikte Lesen bleibt: Kann die Konsole die
  Antwort nicht lesen, gilt der Dienst als gestört.

## 5. Veraltete Kopien

`node scripts/vendor/rueckstand.mjs` vergleicht jedes Manifest der drei
Repositories kanzleikonsole, tcms und fibu mit `git log` seiner Quelle und meldet
Kopien, deren Quelle sich inzwischen geändert hat, in beiden Richtungen. Eine Quelle ist ein Pfad oder eine
URL; ohne erreichbare Quelle steht dort „NICHT GEPRÜFT“. Der Workflow
`vendor-rueckstand.yml` führt den Lauf jeden Montag aus und hält keinen Merge auf.
