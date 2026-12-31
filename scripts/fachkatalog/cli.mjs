#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import { loadExceptions, splitExceptions } from './ausnahmen.mjs';
import {
  assertScopeCoverage,
  checkIndexes,
  loadCatalog,
  renderFullJsonExport,
  reviewContentHash,
  writeIndexes,
} from './lib.mjs';

const command = process.argv[2] ?? 'check';
const rootDir = process.cwd();

async function run() {
  // Läuft auch mitten in einer Zusammenführung, wenn der Katalog noch nicht gültig ist.
  if (command === 'split-exceptions') {
    console.log(`Neue Ausnahmedateien: ${splitExceptions(rootDir, process.argv[3])}.`);
    return;
  }
  const rules = loadCatalog(rootDir);
  const scope = assertScopeCoverage(rootDir, rules);
  switch (command) {
    case 'validate':
      console.log(`Fachkatalog gültig: ${rules.length} Regeln.`);
      break;
    case 'generate':
      await writeIndexes(rootDir, rules);
      console.log(`Fachkatalog-Indizes erzeugt: ${rules.length} Regeln.`);
      break;
    case 'check-index':
      await checkIndexes(rootDir, rules);
      console.log(`Fachkatalog-Indizes aktuell: ${rules.length} Regeln.`);
      break;
    case 'check': {
      await checkIndexes(rootDir, rules);
      const exceptions = loadExceptions(rootDir);
      console.log(
        `Fachkatalog gültig und aktuell: ${rules.length} Regeln, ${exceptions.length} Ausnahmen.`,
      );
      break;
    }
    case 'export': {
      const target = process.argv[3];
      if (!target) throw new Error('Zieldatei für den Volltext-Export fehlt.');
      writeFileSync(target, await renderFullJsonExport(rules, scope), 'utf8');
      console.log(`Volltext-Export mit ${rules.length} Regeln geschrieben: ${target}`);
      break;
    }
    case 'review-hash': {
      const id = process.argv[3];
      const rule = rules.find((entry) => entry.id === id);
      if (!rule) throw new Error(`Unbekannte oder fehlende Regel-ID „${id ?? ''}“.`);
      console.error(
        'Hinweis: Dieser Hash bindet nur den Inhalt. Identität und Vier-Augen-Prüfung brauchen geschützte Repository-Governance oder eine signierte Attestation.',
      );
      console.log(reviewContentHash(rule, rule.body));
      break;
    }
    default:
      throw new Error(
        `Unbekannter Befehl „${command}“. Erlaubt: validate, generate, check-index, check, export, split-exceptions, review-hash.`,
      );
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
