// =============================================================================
// Synthetische eric-bridge für den E2E-Lauf (FIBU-ELSTER-USTVA-001)
//
// Antwortet auf `POST /v1/ustva` im Modus `validieren` immer mit Rückgabecode 0
// in der Antwortform von `@taxtronik/elster` (UstvaResponseSchema). Sie kennt
// weder ERiC noch Schemata noch eine Hersteller-ID und prüft nichts fachlich:
// Sie belegt nur, dass die Oberfläche den Übermittlungsweg bis zur lokalen
// Prüfung bedient. Testversand und jede Echtübermittlung beantwortet sie mit
// 501, wie die echte Bridge die Echtübermittlung.
//
// Start: ELSTER_STUB_PORT (Vorgabe 18089) und ELSTER_STUB_TOKEN (Bearer, Pflicht).
// Nur für CI und isolierte Prüfstacks; nie neben einer echten Bridge.
// =============================================================================

import { createServer } from 'node:http';

const port = Number(process.env.ELSTER_STUB_PORT ?? '18089');
const token = process.env.ELSTER_STUB_TOKEN ?? '';
if (token.length < 16) {
  console.error('ELSTER_STUB_TOKEN (mindestens 16 Zeichen) fehlt.');
  process.exit(1);
}

let requests = 0;

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') {
    send(res, 200, { ok: true, stub: true, requests });
    return;
  }
  if (req.headers.authorization !== `Bearer ${token}`) {
    send(res, 401, { error: 'unauthorized' });
    return;
  }
  if (req.method !== 'POST' || req.url !== '/v1/ustva') {
    send(res, 404, { error: 'not_found' });
    return;
  }
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    raw += chunk;
    if (raw.length > 256 * 1024) req.destroy();
  });
  req.on('end', () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      send(res, 400, { error: 'invalid_json' });
      return;
    }
    requests += 1;
    if (body.modus !== 'validieren') {
      send(res, 501, { error: 'not_implemented', fehlertext: 'Attrappe: nur lokale Prüfung.' });
      return;
    }
    send(res, 200, {
      ok: true,
      returnCode: 0,
      errorText: null,
      result: null,
      serverantwort: null,
      meldungen: [
        {
          art: 'HINWEIS',
          regel: null,
          fehlerId: null,
          feld: null,
          text: 'Synthetische Bridge-Attrappe: Es wurde kein Prüfprogramm ausgeführt.',
        },
      ],
      modus: 'validieren',
      datenartVersion: 'STUB',
      nutzdatenTicket: `stub${requests}`,
    });
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`elster-bridge-stub listening on 127.0.0.1:${port}`);
});
