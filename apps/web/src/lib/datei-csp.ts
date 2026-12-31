// Content-Security-Policy der Route Handler, die Dateien im Browser anzeigen oder ihre Antwort
// zusätzlich einsperren (`sandbox`, DOC-PORTAL-SHARING-001). Ohne Abhängigkeiten: Der Proxy lädt mit.
//
// Der Proxy setzt die CSP der Seiten, bevor der Route Handler läuft, und Next überträgt eine
// Kopfzeile der Route nur, wenn sie auf der Antwort noch fehlt. Auf diesen Wegen lässt der Proxy
// seine deshalb weg, und jede Antwort des Handlers geht durch `mitDateiCsp`.

/** Pfade wie unter `app/`, mit Platzhaltern und ohne Gruppen. */
export const ROUTEN_MIT_EIGENER_CSP: readonly string[] = [
  '/api/portal/client-assistance/[id]',
  '/api/portal/documents/[id]/preview-url',
  '/api/portal/taxone/[mandantId]/belege/[id]/[kind]',
  '/api/portal/taxone/[mandantId]/design/logo',
  '/api/portal/taxone/[mandantId]/design/vorschau',
  '/api/portal/taxone/[mandantId]/eingang/[id]/[fileId]',
  // Liefert JSON, passt aber auf den Weg darüber.
  '/api/portal/taxone/[mandantId]/eingang/[id]/stand',
  '/api/staff/client-assistance/[id]',
  '/api/staff/documents/[id]/preview-url',
  '/api/staff/gwg/identity-source',
  '/api/staff/knowledge/attachments/[id]',
  '/poa/sign/document',
];

const MUSTER = ROUTEN_MIT_EIGENER_CSP.map(
  (route) => new RegExp(`^${route.replace(/\[\w+\]/gu, '[^/]+')}/?$`, 'u'),
);

export function setztEigeneCsp(pfad: string): boolean {
  return MUSTER.some((muster) => muster.test(pfad));
}

/**
 * Für jede Antwort ohne eigene CSP, auch Fehler: keine Skripte, nichts nachladen, nur Stile für
 * die Fehlerseite. Kein `sandbox`, weil eine PDF den Viewer des Browsers braucht.
 */
const DATEI_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function mitDateiCsp(antwort: Response): Response {
  if (!antwort.headers.has('content-security-policy')) {
    antwort.headers.set('content-security-policy', DATEI_CSP);
  }
  return antwort;
}
