import 'server-only';

// =============================================================================
// Fehler einer Dateiroute im eigenen Tab (F6, ADR 0016; Fachkatalog:
// FIBU-PORTAL-001).
//
// PDF, Eingangsdateien und Tabellen öffnet die Oberfläche als Seite
// (`target="_blank"`). Scheitert der Abruf (Profil gewechselt, Sitzung
// abgelaufen, fibu nicht erreichbar), stünde dort die JSON-Antwort des Handlers.
// Bei einer Seitennavigation liefert `lesbarerFehler` stattdessen eine schlichte
// Seite mit demselben Text, Statuscode und denselben Kopfzeilen; jeder andere
// Abruf (fetch, Bild) erhält weiter JSON.
//
// Die Seite enthält keine Skripte und nur maskierten Text. Es gilt die CSP des
// Proxys oder die von `mitDateiCsp`; beide erlauben die Stile im Kopf.
// =============================================================================

import { escapeHtml } from '@/lib/markdown-safety';

/** Öffnet der Browser die Adresse als Seite? Ohne Sec-Fetch-Mode (alte Browser) nach Accept. */
function istSeitennavigation(request: Request): boolean {
  const modus = request.headers.get('sec-fetch-mode');
  if (modus !== null) return modus === 'navigate';
  return (request.headers.get('accept') ?? '').includes('text/html');
}

function textfeld(koerper: unknown, feld: string): string | null {
  const wert =
    typeof koerper === 'object' && koerper !== null
      ? (koerper as Record<string, unknown>)[feld]
      : undefined;
  return typeof wert === 'string' && wert !== '' ? wert : null;
}

function seite(text: string, vorgang: string | null): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Datei nicht verfügbar</title>
<style>
:root{color-scheme:light dark}
body{font-family:system-ui,sans-serif;line-height:1.5;max-width:36rem;margin:15vh auto;padding:0 1.5rem}
h1{font-size:1.25rem}
small{opacity:.75}
</style>
</head>
<body>
<main>
<h1>Die Datei konnte nicht geöffnet werden</h1>
<p>${escapeHtml(text)}</p>
<p>Schließen Sie diesen Tab und laden Sie die Seite neu, von der aus Sie die Datei geöffnet haben.</p>
${vorgang === null ? '' : `<p><small>Vorgangsnummer ${escapeHtml(vorgang)}</small></p>\n`}</main>
</body>
</html>
`;
}

/** Antwort eines Datei-Handlers; ein JSON-Fehler wird bei einer Seitennavigation zur Seite. */
export async function lesbarerFehler(request: Request, antwort: Response): Promise<Response> {
  if (antwort.ok || !istSeitennavigation(request)) return antwort;
  if (!antwort.headers.get('content-type')?.startsWith('application/json')) return antwort;
  const koerper: unknown = await antwort.json();
  const headers = new Headers(antwort.headers);
  headers.delete('content-length');
  headers.set('content-type', 'text/html; charset=utf-8');
  const text = textfeld(koerper, 'message') ?? 'Bitte versuchen Sie es später erneut.';
  return new Response(seite(text, textfeld(koerper, 'requestId')), {
    status: antwort.status,
    headers,
  });
}
