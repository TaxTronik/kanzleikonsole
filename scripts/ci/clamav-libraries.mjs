// Fachkatalog: ASSURANCE-RELEASE-EVIDENCE-001
// Bibliotheken im ClamAV-Image, die keinem APK-Paket gehören. Trivy leitet sein
// Inventar aus der Paketdatenbank ab und sieht solche Dateien nicht. Seit dem
// Hersteller-Rebuild vom 30. November 2026 (Digest cc5dfc09…) liegt libxml2
// mitgebaut statt als Alpine-Paket bei. Die Engine-Bibliotheken deckt die
// Engine-Prüfung ab, libxml2 prüft dieser Baustein über ihre Versionskennung
// gegen die NVD. Jede weitere Bibliothek ohne Paket macht den Scan unvollständig.
import { Buffer } from 'node:buffer';
import { URLSearchParams } from 'node:url';
import {
  applicableConfigurations,
  checkNvdResponse,
  matchesVersion,
} from './clamav-advisories.mjs';

const libxml2Cpe = 'cpe:2.3:a:xmlsoft:libxml2';
const libxml2Prefix = libxml2Cpe + ':';
const engineLibrary =
  /^lib(?:clamav|clammspack|clamunrar|clamunrar_iface|freshclam)\.so(?:\.\d+)*$/;
const libxml2Library = /^libxml2\.so(?:\.\d+)*$/;

// Läuft im Image als unprivilegierter Nutzer mit schreibgeschütztem Dateisystem.
// Die letzte Zeile zählt die Bibliotheken mit Paket; ohne lesbare
// Paketdatenbank wäre sie 0 und die Prüfung bricht ab.
export const libraryInventoryScript = `owned=0
for f in /lib/*.so* /usr/lib/*.so* /usr/local/lib/*.so*; do
  [ -f "$f" ] && [ ! -L "$f" ] || continue
  case "$(apk info -W "$f" 2>&1)" in
    *" is owned by "*) owned=$((owned + 1)) ;;
    *) echo "unowned $f" ;;
  esac
done
echo "owned $owned"`;

export function parseLibraryInventory(output) {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const owned = /^owned (\d+)$/.exec(lines.at(-1) ?? '');
  if (!owned || Number(owned[1]) === 0)
    throw new Error('Paketzuordnung der Bibliotheken im ClamAV-Image nicht lesbar');
  const groups = { engine: [], libxml2: [], unknown: [] };
  for (const line of lines.slice(0, -1)) {
    const path = /^unowned (\/\S+)$/.exec(line)?.[1];
    if (!path) throw new Error(`Unerwartete Zeile im Bibliotheksinventar: ${line}`);
    const name = path.split('/').at(-1);
    if (engineLibrary.test(name)) groups.engine.push(path);
    else if (libxml2Library.test(name)) groups.libxml2.push(path);
    else groups.unknown.push(path);
  }
  return { owned: Number(owned[1]), ...groups };
}

// libxml2 legt LIBXML_VERSION als nullterminierte Zeichenkette ab
// (xmlParserVersion, etwa "21504" für 2.15.4, optional mit Zusatz). Die
// Nullbytes stehen im Lookaround, weil benachbarte Zeichenketten sich eines teilen.
export function libxml2Version(bytes) {
  const markers = new Set(
    [
      ...Buffer.from(bytes)
        .toString('latin1')
        .matchAll(/(?<=\0)(2)(\d\d)(\d\d)(?:-[\x21-\x7e]{1,64})?(?=\0)/g),
    ].map(([, major, minor, patch]) => `${major}.${Number(minor)}.${Number(patch)}`),
  );
  if (markers.size !== 1) throw new Error('libxml2-Version ist nicht eindeutig lesbar');
  return [...markers][0];
}

// Alle NVD-Einträge zum Produkt; die Versionsbereiche wertet assessLibraries
// selbst aus. So hängt das Ergebnis nicht davon ab, ob die NVD die genaue
// Version schon in ihrem CPE-Wörterbuch führt.
export function libxml2NvdUrl() {
  return (
    'https://services.nvd.nist.gov/rest/json/cves/2.0?' +
    new URLSearchParams({ virtualMatchString: libxml2Cpe, resultsPerPage: '2000' })
  );
}

export function assessLibraries(inventory, files, nvd) {
  const result = {
    ownedLibraries: inventory.owned,
    engineLibraries: inventory.engine,
    unknownLibraries: inventory.unknown,
    libxml2: null,
  };
  if (files.length !== inventory.libxml2.length)
    throw new Error('Nicht jede mitgebaute libxml2 wurde gelesen');
  if (files.length) {
    const versions = new Set(files.map(({ version }) => version));
    if (versions.size !== 1)
      throw new Error('Mitgebaute libxml2-Dateien haben unterschiedliche Versionen');
    const [version] = versions;
    checkNvdResponse(nvd, 'libxml2');
    const affected = [];
    const conditional = [];
    for (const { cve } of nvd.vulnerabilities) {
      const applicable = applicableConfigurations(cve, libxml2Prefix, version);
      if (applicable.length) {
        affected.push({ cve: cve.id, configurations: applicable });
        continue;
      }
      // Passt der libxml2-Bereich, verlangt der Eintrag aber zusätzlich ein
      // anderes Produkt, bleibt er zur Nachprüfung sichtbar.
      const ownRange = cve.configurations.some((config) =>
        config.nodes.some((node) =>
          node.cpeMatch.some((match) => matchesVersion(match, libxml2Prefix, version)),
        ),
      );
      if (ownRange) conditional.push({ cve: cve.id, configurations: cve.configurations });
    }
    result.libxml2 = {
      version,
      files,
      nvd: {
        source: libxml2NvdUrl(),
        timestamp: nvd.timestamp,
        checked: nvd.totalResults,
        affected,
        conditional,
      },
    };
  }
  const status = inventory.unknown.length
    ? 'incomplete'
    : result.libxml2?.nvd.affected.length
      ? 'vulnerable'
      : 'passed';
  return { ...result, status };
}
