// =============================================================================
// Importgrenze des Portals: Was die Einstiege des Portals und der Wege per Link
// (GwG-Fragebogen, Personalfragebogen, Vollmacht) zur Laufzeit laden, enthält weder
// die Anmeldung der Kanzlei noch den Owner-Client, die Secret-Box, den Mailversand,
// den Zeitstempeldienst, die Lizenz oder ELSTER. Ein Prozess nur für das Portal kommt so ohne deren
// Zugangsdaten aus und liest auch keine Variable, die seinem Umgebungsprofil fehlt.
//
// Als Einstieg des Portals zählt jede Datei unter app/, die nicht in KANZLEI steht,
// gleich unter welchem Namen Next.js sie lädt (page, route, sitemap, icon, …); ein
// neuer Bereich gehört damit zuerst zum Portal. Gerechnet wird mit der Importhülle
// (importhuelle.ts), also auch über Zwischenmodule und Pakete.
// =============================================================================

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fremdeEnvFelder } from '@taxtronik/config/env-schema';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  geladeneModule,
  importeure,
  importhuelle,
  importweg,
  kurz,
  REPO,
  WEB_SRC,
  type Huelle,
} from './importhuelle';
import { parseSource, walkProductSources } from './use-server-sources';

const APP = 'apps/web/src/app/';
const SERVER = 'apps/web/src/server/';

/** Bereiche der Kanzlei unter app/, ihrer Dienste und des Betriebs. */
const KANZLEI = [
  'staff/',
  'audit-verify/',
  'api/staff/',
  'api/health/detail/',
  'api/integrations/',
  'api/n8n/',
].map((bereich) => APP + bereich);

/** Was der Portalprozess nicht laden darf, je Grund ein Muster. */
const GESPERRT: ReadonlyArray<readonly [name: string, muster: RegExp]> = [
  [
    'Anmeldung und Gate der Kanzlei',
    new RegExp(
      `^${SERVER}(?:auth/(?:admin-break-glass|client-page-access|fibu-auditor-page|lockout|login-audit|password-hash-pool|staff|step-up|totp|webauthn)|actions/staff-)`,
    ),
  ],
  ['Kanzleioberfläche', new RegExp(`^${APP}(?:api/)?staff/`)],
  ['Owner-Client', /^packages\/db\/src\/owner-client\.ts$/],
  ['Secret-Box', new RegExp(`^(?:packages/crypto/src/index\\.ts$|${SERVER}crypto/)`)],
  [
    'Mailversand',
    new RegExp(
      `^(?:nodemailer(?:/|$)|packages/mail/src/(?:dispatch|imap|index|outbox-secrets|send|smtp-settings)\\.ts$|${SERVER}mail/(?:dispatch|resend|send))`,
    ),
  ],
  // Der Portalprozess trägt nur in die Prüfkette ein (@taxtronik/evidence/recorder).
  ['Zeitstempeldienst', /^packages\/evidence\/src\/(?:index\.ts$|service\.ts$|providers\/)/],
  [
    'Versand an n8n',
    new RegExp(
      `^(?:packages/n8n-shared/src/(?:deliveries|outbox-enqueue|routing)\\.ts$|${SERVER}n8n/(?:emit|mail-integration|outbox)\\.ts$)`,
    ),
  ],
  ['Lizenz', new RegExp(`^${SERVER}license/`)],
  ['ELSTER', new RegExp(`^${SERVER}elster/`)],
];

/**
 * Einzige Kanten über die Grenze: register() lädt beides erst, nachdem die Prozessrolle
 * „kanzlei“ feststeht (instrumentation.test.ts). Alles andere bekommt je Oberfläche einen
 * eigenen Einstieg (Muster server/fibu/portal-route.ts) oder nimmt den Zugang als Argument
 * (surface-access.ts).
 */
const NUR_KANZLEI = ['auth/webauthn.ts', 'n8n/mail-integration.ts'].map(
  (ziel) => `apps/web/src/instrumentation.ts → ${SERVER}${ziel}`,
);

const gesperrt = (datei: string): boolean =>
  GESPERRT.some(([, muster]) => muster.test(kurz(datei)));
/** Aktionen und Bausteine der Kanzleioberfläche; ihre eigenen Importe zählen weiter. */
const istOberflaeche = (datei: string): boolean => kurz(datei).startsWith(`${APP}staff/`);

/** Hülle bis zur Grenze: Was hinter einem gesperrten Modul liegt, gehört zu ihm. */
const huelleVon = (start: string[]): Huelle =>
  importhuelle(start, (datei) => !gesperrt(datei) || istOberflaeche(datei));

/** Kante „Datei → gesperrte Datei“ → Weg vom Einstieg bis dorthin. */
function grenzkanten(huelle: Huelle): Map<string, string> {
  const kanten = new Map<string, string>();
  for (const ziel of [...huelle.keys()].filter(gesperrt)) {
    for (const von of importeure(huelle, ziel)) {
      if (gesperrt(von) && !istOberflaeche(von)) continue;
      kanten.set(`${kurz(von)} → ${kurz(ziel)}`, `${importweg(huelle, von)} → ${kurz(ziel)}`);
    }
  }
  return kanten;
}

const FREMD = new Set(fremdeEnvFelder('portal'));

/** `x.NAME`, `x['NAME']`, `const { NAME } = x`; process.env ist im Portal leer und wirft nicht. */
function gelesenesFeld(n: ts.Node): string | undefined {
  if (ts.isBindingElement(n)) return (n.propertyName ?? n.name).getText();
  if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return undefined;
  if (n.expression.getText() === 'process.env') return undefined;
  if (ts.isPropertyAccessExpression(n)) return n.name.text;
  return ts.isStringLiteralLike(n.argumentExpression) ? n.argumentExpression.text : undefined;
}

/** Variablen, die das Portalprofil nicht kennt und die eine Datei aus der geprüften Umgebung liest. */
function fremdeVariablen(datei: string): string[] {
  const quelle = parseSource(datei);
  if (!/import\s*\{[^}]*\benv\b[^}]*\}\s*from\s*'@taxtronik\/config'/.test(quelle.text)) return [];
  const felder = new Set<string>();
  const besuche = (n: ts.Node): void => {
    const feld = gelesenesFeld(n);
    if (feld !== undefined && FREMD.has(feld)) felder.add(feld);
    ts.forEachChild(n, besuche);
  };
  besuche(quelle);
  return [...felder];
}

/** Kante „Datei → Variable“ → Weg vom Einstieg bis dorthin, für die Hülle bis zur Grenze. */
function envKanten(huelle: Huelle): Map<string, string> {
  return new Map(
    [...huelle.keys()]
      .filter((datei) => datei.startsWith(REPO) && (!gesperrt(datei) || istOberflaeche(datei)))
      .flatMap((datei) =>
        fremdeVariablen(datei).map(
          (feld) => [`${kurz(datei)} → ${feld}`, `${importweg(huelle, datei)} → ${feld}`] as const,
        ),
      ),
  );
}

const unterApp = walkProductSources(join(WEB_SRC, 'app'));
const istKanzlei = (datei: string): boolean =>
  KANZLEI.some((bereich) => kurz(datei).startsWith(bereich));
const PORTAL = [
  ...unterApp.filter((datei) => !istKanzlei(datei)),
  join(WEB_SRC, 'proxy.ts'),
  join(WEB_SRC, 'instrumentation.ts'),
];

describe('Importgrenze des Portals', () => {
  const huelle = huelleVon(PORTAL);
  const kanten = grenzkanten(huelle);

  it('zählt alle Wege des Portals und die Wege per Link', () => {
    const namen = PORTAL.map(kurz);
    for (const weg of [
      'portal/(protected)/layout.tsx',
      'api/portal/logout/route.ts',
      'gwg-onboarding/page.tsx',
      'payroll/employee/page.tsx',
      'poa/sign/page.tsx',
      'api/health/route.ts',
      'layout.tsx',
    ]) {
      expect(namen).toContain(APP + weg);
    }
    // Next.js lädt auch page.js und route.jsx; die Einstiege oben sind .ts und .tsx.
    const javascript = readdirSync(join(WEB_SRC, 'app'), { recursive: true, encoding: 'utf8' });
    expect(javascript.filter((datei) => /\.(?:[cm]?js|jsx)$/.test(datei))).toEqual([]);
  });

  it('erreicht kein gesperrtes Modul', () => {
    for (const kante of NUR_KANZLEI) {
      expect([...kanten.keys()], 'Kante, die es nicht mehr gibt').toContain(kante);
      kanten.delete(kante);
    }
    expect([...kanten.values()], 'Weg zu einem gesperrten Modul (Kopf dieser Datei)').toEqual([]);
  });

  it('liest keine Variable, die dem Portal fehlt', () => {
    expect(
      [...envKanten(huelle).values()],
      'Der Zugriff wirft im Portalprozess (ENV_PROFILES.portal)',
    ).toEqual([]);
  });

  it('jedes gesperrte Muster trifft ein Modul der Kanzlei oder des Workers', () => {
    // Den Owner-Client lädt nur noch der Worker (prisma-client-guard.test.ts).
    const einstiege = [...unterApp.filter(istKanzlei), join(REPO, 'apps/worker/src/start.ts')];
    const geladen = [...importhuelle(einstiege).keys()].map(kurz);
    for (const [name, muster] of GESPERRT) {
      expect(
        geladen.some((datei) => muster.test(datei)),
        name,
      ).toBe(true);
    }
  });

  it('die Hülle zählt Zwischenmodule, Typimporte nicht', () => {
    const [regeln, zugang, sitzung] = [
      'auth/rbac.ts',
      'actions/staff-access.ts',
      'auth/staff.ts',
    ].map((datei) => join(WEB_SRC, 'server', datei)) as [string, string, string];
    expect(importeure(importhuelle([zugang]), sitzung)).not.toContain(zugang);
    expect([...importhuelle([zugang]).keys()]).toContain(sitzung);
    // rbac.ts nennt nur den Typ StaffSession.
    expect([...importhuelle([regeln]).keys()]).not.toContain(sitzung);
    const [bild, arbeiter] = ['identity-image.ts', 'identity-ocr-worker.ts'].map((datei) =>
      join(WEB_SRC, 'lib/gwg', datei),
    ) as [string, string];
    expect(importeure(importhuelle([bild]), arbeiter)).toEqual([bild]);
  });

  it('die Hülle kennt jede Schreibweise, mit der ein Modul ein anderes lädt', () => {
    const quelle = parseSource(
      'modul.mjs',
      `import 'a';
       import b from 'b';
       import type { C } from 'typ';
       export * from 'd';
       const e = () => import('e');
       const f = require('f');
       import g = require('g');
       new Worker(new URL('./h.ts', import.meta.url));
       new URL('./bild.png', import.meta.url);`,
    );
    expect(geladeneModule(quelle)).toEqual(['a', 'b', 'd', 'e', 'f', 'g', './h.ts']);
    for (const zeile of ['import(name);', 'createRequire(import.meta.url);']) {
      expect(() => geladeneModule(parseSource('modul.ts', zeile)), zeile).toThrow(/berechnet/);
    }
  });
});
