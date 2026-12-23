// =============================================================================
// fibu-Anbindung F5: Der Systemakteur für fibu entsteht nur an einer Stelle des
// Workers und erreicht nur die Abholtabelle (ADR 0016, Entscheidung 4;
// Fachkatalog: FIBU-NACHWEIS-001). Muster: tcms-systemakteur-guard.test.ts.
//
//   - Eine fibu-Bestätigung (FibuAkteurAngaben) der Art SYSTEM bildet allein
//     fibu/systemakteur.ts.
//   - Den FibuClient (mit NUR_SYSTEMAKTEUR) baut allein fibu/dienst.ts; er
//     ruft nur abholungLesen, abholungDateiLesen, abholungBestaetigen,
//     abholungAbweisen (endgültige Abweisung), mandantStammdatenSetzen
//     (Stammdatenabgleich, F3b-Nachzug), belegEinreichen (Belege, F6),
//     belegeAbgleichen (nur lesend: welche Belege fibu hat, FP-A9-10) und
//     siegelOffenLesen, zeitstempelAbliefern (Zeitstempel der Tagessiegel, E13).
//   - Kein anderer Worker-Code ruft fibu (kein ENDPUNKTE des fibu-Vertrags,
//     kein eigener Client, kein signiereAkteur).
// Die Proben belegen, dass jede Regel greift. Den Laufzeitnachweis (nur
// /v1/system/abholung…, Bestätigung knd SYSTEM ohne cli) führt
// jobs/__tests__/fibu-abholung-db.test.ts mit dem echten Client.
// =============================================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

const REGELN: ReadonlyArray<{ name: string; muster: RegExp; erlaubtIn: readonly string[] }> = [
  {
    name: 'fibu-Client',
    muster: /@taxtronik\/fibu-client|@taxtronik\/fibu-contract/,
    erlaubtIn: [
      'fibu/systemakteur.ts',
      'fibu/dienst.ts',
      'fibu/ablage.ts',
      'fibu/ablageklasse.ts',
      // Fehlerklassen des Clients (Ausfall oder Ablehnung), kein Aufruf.
      'fibu/ausfall.ts',
      'jobs/fibu-abholung.ts',
      'jobs/fibu-stammdaten.ts',
      'jobs/fibu-belege.ts',
      // Fehlerklasse des Clients und Blockgröße des Vertrags, kein Aufruf.
      'jobs/fibu-belege-nachreichen.ts',
      'jobs/fibu-zeitstempel.ts',
    ],
  },
  { name: 'FibuClient', muster: /\bnew\s+FibuClient\s*\(/, erlaubtIn: ['fibu/dienst.ts'] },
  { name: 'Signatur', muster: /\bsigniereAkteur\s*\(/, erlaubtIn: [] },
  {
    name: 'Abhol-Endpunkte',
    muster:
      /\bENDPUNKTE\.(?!(?:abholung(?:Lesen|DateiLesen|Bestaetigen|Abweisen)|mandantStammdatenSetzen|belegEinreichen|belegeAbgleichen|siegelOffenLesen|zeitstempelAbliefern)\b)\w+/,
    erlaubtIn: [],
  },
  {
    name: 'fibu-Systemakteur',
    muster: /\bFIBU_SYSTEMAKTEUR_NAME\b/,
    erlaubtIn: ['fibu/systemakteur.ts'],
  },
];

export function verstoesse(datei: string, code: string): string[] {
  return REGELN.filter((r) => !r.erlaubtIn.includes(datei) && r.muster.test(code)).map(
    (r) => r.name,
  );
}

function quellen(verzeichnis: string): string[] {
  return readdirSync(verzeichnis).flatMap((name) => {
    const pfad = join(verzeichnis, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quellen(pfad);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [pfad] : [];
  });
}

describe('fibu-Systemakteur nur an einer Stelle des Workers (F5)', () => {
  it('kein Worker-Code außerhalb von fibu/ und dem Abholjob ruft fibu', () => {
    const dateien = quellen(SRC);
    expect(dateien.length).toBeGreaterThan(40);
    const befunde = dateien.flatMap((pfad) => {
      const datei = relative(SRC, pfad).split(sep).join('/');
      return verstoesse(datei, readFileSync(pfad, 'utf8')).map((r) => `${datei}: ${r}`);
    });
    expect(befunde).toEqual([]);
  });

  it('die erlaubten Stellen enthalten genau das Erwartete', () => {
    const akteur = readFileSync(join(SRC, 'fibu/systemakteur.ts'), 'utf8');
    expect(akteur).toMatch(/knd: 'SYSTEM', nam: FIBU_SYSTEMAKTEUR_NAME \}/);
    expect(akteur).not.toMatch(/\b(?:cli|rechte|ltg|stp|pfg)\b\s*:/);
    const dienst = readFileSync(join(SRC, 'fibu/dienst.ts'), 'utf8');
    expect(dienst).toMatch(/new FibuClient\(\{ config, akteurArten: NUR_SYSTEMAKTEUR \}\)/);
    expect(dienst.match(/ENDPUNKTE\.\w+/g)?.sort()).toEqual([
      'ENDPUNKTE.abholungAbweisen',
      'ENDPUNKTE.abholungBestaetigen',
      'ENDPUNKTE.abholungDateiLesen',
      'ENDPUNKTE.abholungLesen',
      'ENDPUNKTE.belegEinreichen',
      'ENDPUNKTE.belegeAbgleichen',
      'ENDPUNKTE.mandantStammdatenSetzen',
      'ENDPUNKTE.siegelOffenLesen',
      'ENDPUNKTE.zeitstempelAbliefern',
    ]);
  });

  it('Proben: jede Regel erkennt ihren Verstoß', () => {
    const proben: Array<[string, string, string]> = [
      ['jobs/x.ts', "import { FibuClient } from '@taxtronik/fibu-client';", 'fibu-Client'],
      ['jobs/x.ts', "import { ENDPUNKTE } from '@taxtronik/fibu-contract';", 'fibu-Client'],
      // Auch Unterpfade des Vertrags sind erfasst.
      [
        'jobs/x.ts',
        "import { ZeitstempelAbliefernBodySchema } from '@taxtronik/fibu-contract/bereiche/system';",
        'fibu-Client',
      ],
      ['fibu/ablage.ts', 'const c = new FibuClient({ config });', 'FibuClient'],
      ['fibu/dienst.ts', 'signiereAkteur(claims, schluessel);', 'Signatur'],
      ['fibu/dienst.ts', 'await client.rufe(ENDPUNKTE.stapelLesen, e);', 'Abhol-Endpunkte'],
      ['fibu/dienst.ts', 'await client.rufe(ENDPUNKTE.taxoneFragenLesen, e);', 'Abhol-Endpunkte'],
      [
        'jobs/fibu-belege.ts',
        'client.rufe(ENDPUNKTE.portalEntwurfSpeichern, e)',
        'Abhol-Endpunkte',
      ],
      // Die Kanzlei-Liste der Abweisungen gehört nicht zum Systemakteur.
      ['fibu/dienst.ts', 'client.rufe(ENDPUNKTE.abholungAbweisungenLesen, e)', 'Abhol-Endpunkte'],
      ['jobs/x.ts', 'const n = FIBU_SYSTEMAKTEUR_NAME;', 'fibu-Systemakteur'],
    ];
    for (const [datei, code, regel] of proben) {
      expect(verstoesse(datei, code), code).toContain(regel);
    }
    expect(verstoesse('fibu/dienst.ts', 'client.rufe(ENDPUNKTE.abholungLesen, e)')).toEqual([]);
    expect(verstoesse('fibu/dienst.ts', 'client.rufe(ENDPUNKTE.belegEinreichen, e)')).toEqual([]);
    expect(verstoesse('fibu/dienst.ts', 'client.rufe(ENDPUNKTE.belegeAbgleichen, e)')).toEqual([]);
    expect(verstoesse('fibu/dienst.ts', 'client.rufe(ENDPUNKTE.zeitstempelAbliefern, e)')).toEqual(
      [],
    );
    expect(
      verstoesse(
        'jobs/fibu-zeitstempel.ts',
        "import { FibuKonflikt } from '@taxtronik/fibu-client';",
      ),
    ).toEqual([]);
  });
});
