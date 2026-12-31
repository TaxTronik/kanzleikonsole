// Aufrufe an einen laufenden Dienst mit den Zugängen, die die Operator-CLI erzeugt hat:
//   node scripts/ci/dienst-listen-probe.mjs <tcms|fibu> <http://127.0.0.1:port>
// Werte wie bei scripts/tests/dienst-vertrag.mjs aus DV_KANZLEI_* und DV_PORTAL_*.
// `/v1/ich` nimmt jede Akteursart an und weist die eines fremden Schlüssels ab, bevor
// es nach Personen fragt (Systemakteur und Prüfer: 404).
import { ARTEN, bestaetige, zugangAusUmgebung } from '../tests/dienst-vertrag.mjs';

const [dienst, adresse] = process.argv.slice(2);
const zugang = { kanzlei: zugangAusUmgebung('kanzlei'), portal: zugangAusUmgebung('portal') };
const ALLE = [...ARTEN[dienst].kanzlei, ...ARTEN[dienst].portal];
const fehler = [];

async function erwarte(was, { token, schluessel, art, pfad }, soll) {
  const headers = { authorization: `Bearer ${token}` };
  if (schluessel) {
    headers[`x-${dienst}-akteur`] = await bestaetige(dienst, schluessel, art, pfad);
  }
  const antwort = await globalThis.fetch(`${adresse}${pfad}`, { headers });
  const code = (await antwort.json()).fehler?.code;
  const ist = [antwort.status, code].filter(Boolean).join(' ');
  if (!soll.includes(ist)) fehler.push(`${was}: ${ist}, erwartet ${soll.join(' oder ')}`);
}

const ABGEWIESEN = ['403 ZUGANG_NICHT_ZUGELASSEN'];
await erwarte('kanzlei health', { token: zugang.kanzlei.token, pfad: '/v1/health' }, ['200']);
await erwarte('portal health', { token: zugang.portal.token, pfad: '/v1/health' }, ABGEWIESEN);
for (const [name, { token }] of Object.entries(zugang)) {
  for (const [vonWem, schluessel] of Object.entries(zugang)) {
    for (const art of ALLE) {
      const erlaubt = name === vonWem && ARTEN[dienst][name].includes(art);
      await erwarte(
        `Token ${name}, Schlüssel ${vonWem}, ${art}`,
        { token, schluessel, art, pfad: '/v1/ich' },
        erlaubt ? ['200', '404 NICHT_GEFUNDEN'] : ABGEWIESEN,
      );
    }
  }
}
if (fehler.length > 0) {
  console.error(fehler.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`${2 + 4 * ALLE.length} Aufrufe wie erwartet`);
}
