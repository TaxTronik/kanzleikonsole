import { fmtDateTimeShort } from '@/lib/fmt';

/** Öffnendes Tag allein auf der Zeile: Die folgenden Zeilen liegen eine Ebene tiefer. */
const OEFFNET = /^<[^!?/<][^<]*(?<!\/)>$/;

/**
 * Antwort je Element auf eigener Zeile, eingerückt. Den Aufbau gibt die Bridge
 * vor; hier wird nichts ausgewertet und nichts weggelassen. Text ohne
 * Auszeichnung bleibt unverändert.
 */
function lesbar(antwort: string): string {
  const text = antwort.trim();
  if (!text.startsWith('<')) return text;
  let tiefe = 0;
  return text
    .replace(/>\s*</g, '>\n<')
    .split('\n')
    .map((zeile) => {
      if (zeile.startsWith('</')) tiefe = Math.max(0, tiefe - 1);
      const eingerueckt = '  '.repeat(tiefe) + zeile;
      if (OEFFNET.test(zeile)) tiefe++;
      return eingerueckt;
    })
    .join('\n');
}

/** Gespeicherte Antwort einer Kontoabfrage, aufklappbar unter der Historienzeile. */
export function AbfrageErgebnis({
  abfrage,
}: {
  abfrage: {
    ok: boolean;
    createdAt: Date;
    result: string | null;
    errorText: string | null;
    nutzdatenTicket: string | null;
  };
}) {
  const { ok, createdAt, result, errorText, nutzdatenTicket } = abfrage;
  return (
    <details>
      <summary className="cursor-pointer text-xs font-medium text-brand-700">
        {ok ? 'Ergebnis' : 'Fehlermeldung'} anzeigen
        <span className="sr-only"> (Abfrage vom {fmtDateTimeShort(createdAt)})</span>
      </summary>
      <div className="mt-2 space-y-2 text-sm text-secondary">
        {errorText && <p className="whitespace-pre-wrap">{errorText}</p>}
        {result ? (
          <pre className="whitespace-pre-wrap break-words rounded-md bg-surface-raised p-3 text-xs">
            {lesbar(result)}
          </pre>
        ) : (
          <p>Die Antwort enthielt kein Ergebnis.</p>
        )}
        {nutzdatenTicket && (
          <p className="text-xs text-muted">
            Nutzdatenticket: <span className="font-mono">{nutzdatenTicket}</span>
          </p>
        )}
      </div>
    </details>
  );
}
