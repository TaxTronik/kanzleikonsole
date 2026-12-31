import { LesedienstFehler, pruefePdf } from '@taxtronik/lesedienst';
import { detectMimeFromMagicBytes, MAX_UPLOAD_BYTES } from '@taxtronik/storage';

/** Ohne Urteil über die Datei (Lesedienst gestört) gilt sie als ungeprüft: Der Fehler hält den Abruf an. */
async function istPruefbarePdf(bytes: Buffer): Promise<boolean> {
  try {
    await pruefePdf(bytes);
    return true;
  } catch (error) {
    if (error instanceof LesedienstFehler && error.urteil) return false;
    throw error;
  }
}

/** Conservative preflight: no archive extraction or unverified encrypted files. */
export async function classifyInboundAttachment(
  bytes: Buffer,
): Promise<{ mime: string; blocked: string | null }> {
  const mime = detectMimeFromMagicBytes(bytes) ?? 'application/octet-stream';
  if (bytes.length > MAX_UPLOAD_BYTES) return { mime, blocked: 'Datei zu groß.' };
  if (
    ![
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/tiff',
      'application/xml',
    ].includes(mime)
  )
    return {
      mime,
      blocked: 'Dateityp nicht automatisch prüfbar; bitte sicher über das Portal anfordern.',
    };
  if (mime === 'application/pdf') {
    if (!(await istPruefbarePdf(bytes)))
      return {
        mime,
        blocked:
          'PDF verschlüsselt, beschädigt oder innerhalb der Ressourcenlimits nicht sicher prüfbar.',
      };
  }
  return { mime, blocked: null };
}
