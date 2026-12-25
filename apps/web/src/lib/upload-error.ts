// Upload aus einem Formular: Absenden und Meldung zu einer Ablehnung.
//
// Die Upload-Routen begründen Ablehnungen als JSON (`message` oder `error`).
// `error` ist meist ein Code (`TOO_LARGE`, `storage_error`, `INFECTED: …`), kein
// Text für Menschen. Diese Datei ist die einzige Stelle, die Codes in Meldungen
// übersetzt; Formulare zeigen nie einen Code.
//
// Lehnt der Reverse-Proxy ab, weil zu viele Uploads zugleich laufen, kommt kein
// JSON: Traefik antwortet mit 429 (scripts/ops/traefik.sh), nginx in der Vorgabe
// mit 503 (infra/nginx/taxtronik.conf.example). Die Datei ist dann nicht gespeichert.

export const UPLOAD_BUSY =
  'Der Server nimmt gerade keine weiteren Uploads an. Bitte kurz warten und erneut versuchen.';

export const UPLOAD_FAILED =
  'Die Datei konnte nicht gespeichert werden. Bitte später erneut versuchen.';

/** Der Ausgang ist offen: Auch bei abgebrochener Antwort kann die Datei angekommen sein. */
export const UPLOAD_UNCONFIRMED =
  'Keine Bestätigung vom Server. Bitte Verbindung prüfen und vor einem neuen Versuch nachsehen, ' +
  'ob die Datei bereits abgelegt ist.';

/** Ablehnungen des Dokumentenspeichers; auch Server-Actions melden sie so (toActionError). */
export const UPLOAD_REJECTIONS = {
  INFECTED: 'Die Datei wurde vom Virenscanner abgewiesen.',
  TOO_LARGE: 'Die Datei ist zu groß.',
  SCAN_ERROR: 'Der Virenscan ist derzeit nicht verfügbar. Bitte versuchen Sie es später erneut.',
} as const;

const NOT_ALLOWED = 'Für diesen Upload fehlt die Berechtigung.';
const INCOMPLETE = 'Die Datei wurde nicht vollständig übertragen. Bitte erneut versuchen.';
const CHANGED =
  'Zuordnung oder Berechtigung hat sich während des Uploads geändert. Bitte die Seite neu laden.';

const MESSAGES: Readonly<Record<string, string>> = {
  ...UPLOAD_REJECTIONS,
  // Der Speicher kennt für die hinterlegte Frist keine zulässige Sperre.
  INVALID_RETENTION_YEARS:
    'Für diesen Datei-Typ ist keine zulässige Aufbewahrungsfrist hinterlegt.',
  unauthorized: 'Ihre Anmeldung ist abgelaufen. Bitte neu anmelden und den Upload wiederholen.',
  forbidden: NOT_ALLOWED,
  origin_mismatch: 'Der Upload wurde abgewiesen. Bitte die Seite neu laden und erneut versuchen.',
  feature_disabled: 'Uploads sind für diesen Bereich nicht freigeschaltet.',
  not_found: 'Das Dokument wurde nicht gefunden oder ist nicht mehr zugänglich.',
  article_not_found: 'Der Artikel wurde nicht gefunden oder ist nicht mehr zugänglich.',
  invalid_multipart: INCOMPLETE,
  file_missing: 'Bitte eine Datei auswählen.',
  validation: 'Die Angaben zum Upload sind unvollständig oder ungültig.',
  reference_changed: CHANGED,
  REFERENCE_CHANGED: CHANGED,
  version_conflict: 'Gleichzeitig wurde eine andere Version hochgeladen. Bitte erneut versuchen.',
  upload_commit_failed: 'Die Datei konnte nicht zugeordnet werden. Bitte erneut versuchen.',
  // Mandantenpost: Einzelheiten zu Schadcode, Verschlüsselung und Format bleiben offen.
  file_blocked: 'Aus Sicherheitsgründen nicht angenommen. Bitte eine andere Datei auswählen.',
  scan_unavailable:
    'Die Sicherheitsprüfung ist vorübergehend nicht verfügbar. Bitte später erneut senden.',
  batch_unavailable:
    'Der Upload ist abgelaufen oder wurde ersetzt. Beim erneuten Senden werden die Dateien neu übertragen.',
  upload_limit: 'Die Uploadgrenzen sind überschritten.',
};

/** `code`, `CODE` oder `CODE: Zusatz`; ein deutscher Satz passt auf keine der Formen. */
const CODE = /^([a-z0-9]+(?:_[a-z0-9]+)*|[A-Z0-9]+(?:_[A-Z0-9]+)*)(?::\s*(.*))?$/s;

function readable(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const [, code, detail] = CODE.exec(value.trim()) ?? [];
  if (!code) return value;
  // `CLIENT_NOT_FOUND: Mandant nicht gefunden.` trägt seine Meldung selbst.
  return MESSAGES[code] ?? (detail || null);
}

/** Meldung zu einer bereits gelesenen Antwort; `body` ist null, wenn sie kein JSON war. */
export function uploadErrorText(
  status: number,
  body: { message?: unknown; error?: unknown } | null,
  fallback: string = UPLOAD_FAILED,
): string {
  if (status === 429 || (status === 503 && body === null)) return UPLOAD_BUSY;
  const text = readable(body?.message) ?? readable(body?.error);
  if (text) return text;
  if (status === 401) return MESSAGES.unauthorized!;
  if (status === 403) return NOT_ALLOWED;
  if (status === 413) return UPLOAD_REJECTIONS.TOO_LARGE;
  return fallback;
}

export async function uploadErrorMessage(response: Response, fallback?: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    message?: unknown;
    error?: unknown;
  } | null;
  return uploadErrorText(response.status, body, fallback);
}

/** Kam auf einen Upload keine Antwort? Dann lässt sich auch die Seite nicht nachladen. */
export function isUploadUnconfirmed(error: unknown): boolean {
  return error instanceof Error && error.message === UPLOAD_UNCONFIRMED;
}

export type UploadFetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Sendet ein Uploadformular. Eine Ablehnung oder abgebrochene Verbindung wird zum
 * Fehler mit anzeigbarer Meldung; die Antwort eines angenommenen Uploads geht
 * unverändert zurück.
 */
export async function sendUpload(
  url: string,
  body: FormData,
  request: UploadFetch = fetch,
): Promise<Response> {
  let response: Response;
  try {
    response = await request(url, { method: 'POST', body });
  } catch (error) {
    console.error(error);
    throw new Error(UPLOAD_UNCONFIRMED, { cause: error });
  }
  if (!response.ok) throw new Error(await uploadErrorMessage(response));
  return response;
}
