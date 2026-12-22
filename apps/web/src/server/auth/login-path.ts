import { headers } from 'next/headers';
import { DEFAULT_RETURN_TO, safeReturnTo, type LoginSurface } from '@/lib/return-to';

/** `?returnTo=…` für die gerade aufgerufene Seite; leer beim Dashboard. */
export async function loginReturnQuery(surface: LoginSurface): Promise<string> {
  const returnTo = safeReturnTo(surface, (await headers()).get('x-taxtronik-return-to'));
  return returnTo === DEFAULT_RETURN_TO[surface] ? '' : `?${new URLSearchParams({ returnTo })}`;
}

/**
 * Anmeldeseite, die nach der Anmeldung zur aufgerufenen Seite zurückführt. Der
 * Proxy lässt eine widerrufene Sitzung mit vorhandenem Cookie durch; erst Seite
 * oder Layout stellt sie fest. Bei einem Klick in einem offenen Tab rendert nur
 * die Seite, deshalb leitet sie selbst weiter. Das Ziel stammt aus dem internen
 * Header des Proxys, der gleichnamige Angaben des Browsers verwirft.
 *
 * Aufruf: `redirect(await loginPath('portal'))`.
 */
export async function loginPath(surface: LoginSurface): Promise<string> {
  return `/${surface}/login${await loginReturnQuery(surface)}`;
}
