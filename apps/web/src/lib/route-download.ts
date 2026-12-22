/**
 * Datei-Download aus einer Export-Route per fetch: Bei Fehlern liefert die
 * Route JSON, das ein `<a href>` als ganze Seite anzeigen würde. Stattdessen
 * kommt die Meldung zurück und wird neben dem Auslöser angezeigt. `error` ist
 * ein Code (`rate_limited`) und erscheint nie; ohne `message` zählt der Status.
 */

const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  401: 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden.',
  403: 'Für diesen Abruf fehlt die Berechtigung.',
  404: 'Die Datei wurde nicht gefunden oder ist nicht mehr zugänglich.',
  429: 'Zu viele Abrufe in kurzer Zeit. Bitte später erneut versuchen.',
};

/** Dateiname aus Content-Disposition; bevorzugt die UTF-8-Form (`filename*`). */
export function downloadFilename(disposition: string | null, fallback: string): string {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8);
    } catch {
      // ungültige Prozentkodierung: einfache Form verwenden
    }
  }
  return /filename="([^"]+)"/i.exec(disposition ?? '')?.[1] ?? fallback;
}

/**
 * Lädt `href` und speichert die Antwort als Datei; liefert bei Fehlern die Meldung.
 * `payload` geht als JSON per POST mit, für Angaben, die nicht in die Adresse passen.
 */
export async function downloadFromRoute(
  href: string,
  fallbackName: string,
  payload?: object,
): Promise<string | null> {
  try {
    const res = await fetch(href, {
      ...(payload && {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      cache: 'no-store',
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { message?: string } | null;
      return data?.message ?? STATUS_MESSAGES[res.status] ?? `Fehler (${res.status})`;
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadFilename(res.headers.get('content-disposition'), fallbackName);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return null;
  } catch {
    return 'Netzwerkfehler — bitte erneut versuchen.';
  }
}
