# ADR 0026 — Betriebs-CLI schrittweise in TypeScript, ohne Übersetzung und ohne Pakete

**Status**: Vorschlag, noch zu bestätigen (Node bleibt auf dem Host; Form der ausgelieferten Datei)
**Datum**: 2026-12-28
**Kontext**: Die Regeln der `.env` gab es zweimal, in Bash (`scripts/ops/env.sh`) und in
Node (`scripts/env-tool.mjs`), und beide lasen in Randfällen verschieden. Den Zustand einer
Schlüssel- oder Token-Rotation prüften und schrieben zwei Bash-Fassungen. Weitere Teile von
`./taxtronik` sollen folgen können, ohne dass der Einstieg oder die Auslieferung wechselt.

## Entscheidung

- `scripts/ops/betrieb.mts` ist die einzige Fassung dieser Regeln: `.env` lesen und schreiben,
  Geheimnisse erzeugen, Rotationszustand als Automat mit den Übergängen
  `prepared` → `published` → `switched` (Code-Schlüssel: bis `published`).
- Die eingecheckte Datei ist die ausgelieferte. Node 24 führt sie direkt aus, weil sie nur
  löschbare Typangaben und nur `node:`-Module enthält; `erasableSyntaxOnly` in
  `scripts/tsconfig.json` und ein Test sichern das ab. Es gibt kein Bündel, keinen Build-Schritt
  und kein npm-Paket zur Laufzeit.
- `./taxtronik` und die Bash-Module bleiben der Einstieg. `betrieb()` in `scripts/ops/env.sh`
  übergibt den beim Start gelesenen Quelltext, damit `update` und `rollback` nach dem Wechsel des
  Checkouts mit derselben Fassung weiterarbeiten.
- Werte gehen nur über Standardeingabe oder Umgebung hinein, nie über die Kommandozeile. Dateien
  entstehen vollständig neben ihrem Platz und werden umbenannt; ein Signal wirkt erst danach.
- Node bleibt auf dem Host. Der 1-Klick-Weg installiert es jetzt vor der ersten `.env`.

## Konsequenzen

- Prüfbar wie jeder andere Quelltext: Commit-Signatur und Release-Manifest decken die Datei ab,
  ein Vergleich zwischen Quelle und Bündel entfällt.
- Jeder Aufruf startet Node (gemessen rund 0,12 s, davon gut die Hälfte für das Entfernen der
  Typangaben). Bash liest die `.env` deshalb einmal und erneut erst, wenn sich die Datei ändert.
- Ohne Node in der passenden Version endet jeder Befehl, der die `.env` braucht, mit einem Hinweis.
- `.mts` statt `.ts`: Ohne `"type": "module"` im Wurzelpaket warnt Node sonst bei jedem Aufruf.

## Alternativen verworfen

- **Gebündelte `.mjs` im Repository oder Release:** braucht Bundler, Nachweis der
  Reproduzierbarkeit und eine zweite Datei, die abweichen kann. Ohne npm-Pakete bringt das nichts.
- **Typangaben nur als JSDoc in `.mjs`:** startet schneller (rund 0,05 s), der Automat verliert
  aber die Prüfung seiner Zustände.
- **Host ganz ohne Node:** Die CLI müsste für jede Zeile der `.env` einen Container starten, auch
  bevor Docker eingerichtet ist oder wenn es ausfällt.
