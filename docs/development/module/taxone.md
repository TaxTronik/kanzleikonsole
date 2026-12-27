# taxone-Fachkern (vendorte Kopie)

Stand: 2026-12-16. Die Konsole nutzt den Fachkern von taxone (`@taxone/core`) für ihre
E-Rechnung: XRechnung und eingebettete `factur-x.xml` schreibt `buildCiiXml`, Einbettung und
PDF/A-3b-Kennzeichnung der ZUGFeRD-PDF kommen aus `@taxone/core/pdf`
(`attachInvoiceXml`, `finalizePdfA`). Einzelheiten und Grenzen stehen in der
[Fakturierung](fakturierung.md#e-rechnung-aus-dem-taxone-fachkern-seit-16122026). Einen eigenen
Generator hat die Konsole seitdem nicht mehr; es gibt eine Quelle.

## Herkunft und Vendoring

| Paket                  | Quelle im taxone-Repository                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `packages/taxone-core` | `packages/core/src` ohne Tests, mit dem Vertrag des Speicher-Ports                                  |
| `packages/taxone-ui`   | `packages/ui/src` ohne Tests, `portal-base.css` und `theme.css` (seit F6, „Mein Betrieb“ im Portal) |

- Geändert wird nur im taxone-Repository. Übertragen wird mit
  `node scripts/sync-to-konsole.mjs --to <konsole-checkout>` im taxone-Repository. Das Skript
  liest aus dem Commit, nie aus dem Arbeitsbaum, und bricht bei ungesicherten Änderungen ab.
- Übertragen werden nur die Pakete, die die Konsole führt: Zielpaket mit `package.json`.
- `VENDOR.json` nennt Quell-Commit und SHA-256 jeder Datei. Eine Kopie ohne Commit gibt es nicht.
- `scripts/check-taxone-vendor.mjs` (in `pnpm lint`, `pnpm guard:taxone-vendor`) prüft Herkunft,
  Prüfsummen, fehlende und zusätzliche Dateien, Symlinks, dass außer dem Vertrag
  (`__tests__/store-contract.ts`) kein Test vendort ist und dass kein weiteres
  `packages/taxone-*` ohne Registrierung liegt. Jeder Eintrag der Paketliste ist wortgleich mit
  dem Übertragungsskript.
- ESLint und Prettier lassen die Kopie aus (`eslint.config.mjs`, `.prettierignore`), wie bei
  den TCMS-Paketen; ihre Prüfung ist die von taxone. taxone formatiert mit Prettier 3.8, die
  Konsole mit 3.10, und die Ausgaben unterscheiden sich; die Unverändertheit sichert der Guard.
  Die taxone-AGENTS.md sagt noch, die Kopien müssten hier `pnpm format:check` bestehen.
- `package.json` und `tsconfig.json` gehören der Konsole. Exportiert sind nur `.` und `./pdf`,
  die die Konsole nutzt. Der Vertrag des Speicher-Ports kommt mit, weil er zum Paket gehört;
  die Konsole bindet ihn derzeit nicht ein.
- Der Guard der Demodaten (`pnpm guard:demo-namen`) prüft vendorte Kopien nicht; dort gilt die
  Regel der Quelle (taxone AGENTS.md, Regel 8).

## Fachpfade

`packages/taxone-core/src/einvoice/cii.ts` und `packages/taxone-core/src/pdf/facturx.ts` stehen
in den `code_refs` von INV-ARCHIVE-EINVOICE-001, INV-VAT-TOTALS-001 und INV-STORNO-REFERENCE-001.
Ein Sync, der sie ändert, braucht deshalb eine geänderte Regel oder eine Ausnahme im
Fachkatalog.

## Stand der Kopie

Der Quell-Commit steht in `packages/taxone-core/VENDOR.json` und `packages/taxone-ui/VENDOR.json`. Seit
dem 27.12.2026 ist das `c7e6848` auf `main` von taxone; taxone hat kein Remote. Der Kern ist in allen
Dateien gleich mit der Kopie in fibu (dort Quell-Commit `592dee7`, der in taxone nicht mehr vorhanden
ist). Herkunft und Nachweise: [Übernahme vom 27.12.2026](../../reviews/2026-12-27-taxone-uebernahme.md). Wird
`main` in taxone umgeschrieben, ist die Kopie neu zu übertragen.
