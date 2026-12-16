# Nachweise: E-Rechnung aus taxone-core (16. Dezember 2026)

Gehört zum [Prüfbericht](../2026-12-16-konsole-erechnung-elster-namen.md), Abschnitt 1.

## Werkzeuge

- KoSIT-Validator 1.6.2 (`validator-1.6.2-standalone.jar`, SHA-256
  `244978514ad48f67c7573acfffc8f4fd73d81feda6f276710033f9913579857e`) und Konfiguration
  XRechnung 3.0.2 vom 2026-01-31 (SHA-256
  `6a5a5911a421b25fbc423f62f93f894df7b236f5d73ca4f84bb222a945082704`): dieselben Pins wie im
  CI-Job `e-rechnung`; beide Prüfsummen vor dem Lauf mit `sha256sum -c` bestätigt.
- Java im Container `eclipse-temurin:21-jre@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b`,
  ohne Netz (`--network none`).
- veraPDF 1.30.4 `verapdf/cli@sha256:33c75662a7e35b4984b1debb67b6be92aaa7831137d3b78f555f67662f8e2733`,
  Profil PDF/A-3b, ohne Netz.

## Beispielsatz

Erzeugt auf `a3b28fcb` (Code-Commit des Laufs) mit
`pnpm --filter @taxtronik/web exec tsx src/server/invoicing/cli/generate-sample.ts <ordner>`,
wie im CI-Job. Fünf Fälle, je XRechnung, ZUGFeRD-PDF und deren eingebettete `factur-x.xml`. Die
eingebettete XML ist bytegleich mit der XRechnung (gleiche Prüfsumme), wie der Altbestandspfad von
INV-ARCHIVE-EINVOICE-001 es verlangt.

| Datei                                 | SHA-256                                                            |
| ------------------------------------- | ------------------------------------------------------------------ |
| `konsole-01-regel-ermaessigt-z-*.xml` | `6f13df7192af0b1aebc6c18fbd2b7b102586660a99fe7c80acf85338719d78c3` |
| `konsole-02-kleinunternehmer-e-*.xml` | `b77ab842da0304950be961153df442eee63679d664fc7f336c2fa60130e0f131` |
| `konsole-03-reverse-charge-ae-*.xml`  | `fd71969a8e6c0757145065e3618d99e8329fdd11637e7e309d6295e2f98c3ab1` |
| `konsole-04-storno-*.xml`             | `e9a39d1c5d4f71a512295d58ea069cda4cc4f8a1da637c8ae876a52051abe5d0` |
| `konsole-05-leitweg-id-*.xml`         | `c9fd972baa8d5b481837c5eb0109f3e6ef04cdc0282bed08d87dddbcbdf83d28` |
| `konsole-01-regel-ermaessigt-z.pdf`   | `bc23475254135d3e22ed2113e33689911567b3e33051e567510df5cfe364c4eb` |
| `konsole-02-kleinunternehmer-e.pdf`   | `142983b6c91a4bcd2dea948a13913ddc482cbeec7fd047ee9c304caa3382c80c` |
| `konsole-03-reverse-charge-ae.pdf`    | `17fb7b9d5d6dd185abd54832313e8f4c9c5f81e94a3fd4a79cad7201dace10ae` |
| `konsole-04-storno.pdf`               | `436fc0bf3c4a399f53a4c7918cf6cbff5fe568dd321f71871270ed2229f543ab` |
| `konsole-05-leitweg-id.pdf`           | `5fb8e82d69379997ff8ebca9589e576e95bd2d70ab3284237ba47792077f1fe6` |

Die XML von Fall 01 hat dieselbe Prüfsumme wie im KoSIT-Bericht des fibu-Laufs
(`docs/reviews/2026-12-16-fibu-modul-erechnung-nachweise/` auf `feat/fibu-modul`): Die Ausgabe
auf `main` ist dieselbe, die dort geprüft wurde.

## Ergebnisse

- [`kosit/`](kosit/): Schritt „KoSIT-Validierung“ des CI-Jobs wörtlich (Mindestzahl 10, je Datei
  ein Bericht): **10 von 10 angenommen (ACCEPTABLE), Exit 0.**
- [`kosit-gegenprobe/`](kosit-gegenprobe/): XRechnung aus Fall 01 ohne elektronische Adresse des
  Käufers (BT-49): **abgelehnt (REJECT, PEPPOL-EN16931-R010), Exit 1.** Der Validator lehnt also
  wirklich ab.
- [`verapdf/konsole-3b.xml`](verapdf/konsole-3b.xml): **5 von 5 PDFs konform** (je 146 Regeln
  bestanden, keine fehlgeschlagen).

PDFs und XML-Dateien selbst liegen nicht im Repository; sie lassen sich mit dem Befehl oben
bytegleich (XML) neu erzeugen. Die PDFs tragen Zeitstempel und sind nicht bytegleich.
