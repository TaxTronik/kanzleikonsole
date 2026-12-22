import {
  istRechnungMailAnlass,
  istRechnungsvorlage,
  RECHNUNG_MAIL_VORLAGEN,
  RECHNUNG_VORLAGEN_KATEGORIE,
  RECHNUNG_VORLAGEN_PLATZHALTER,
} from '@taxtronik/mail/rechnung-vorlagen';
import {
  istTcmsMailAnlass,
  TCMS_MAIL_VORLAGEN,
  TCMS_VORLAGEN_PLATZHALTER,
  type VorlagenPlatzhalter,
} from '@taxtronik/mail/tcms-vorlagen';
import { POA_SIGN_PLATZHALTER, POA_SIGN_VORLAGE } from '@/server/poa/signatur-vorlage';

/** System-Vorlage mit Standardtext; die Kanzlei kann eine eigene Fassung anlegen. */
export interface SystemStandard {
  slug: string;
  name: string;
  category: string;
  subject: string;
  bodyMd: string;
}

export const SYSTEM_STANDARD: readonly SystemStandard[] = [
  ...Object.values(RECHNUNG_MAIL_VORLAGEN).map((v) => ({
    ...v,
    category: RECHNUNG_VORLAGEN_KATEGORIE,
  })),
  { ...POA_SIGN_VORLAGE, category: 'System' },
  ...Object.values(TCMS_MAIL_VORLAGEN).map((v) => ({ ...v, category: 'System' })),
];

/**
 * Platzhalter einer System-Vorlage oder einer eigenen Rechnungsvorlage; null, wenn
 * die Vorlage keine besonderen kennt.
 */
export function platzhalterFuer(
  slug: string | null,
  category: string | null,
): readonly VorlagenPlatzhalter[] | null {
  if (slug && istTcmsMailAnlass(slug)) return TCMS_VORLAGEN_PLATZHALTER[slug];
  if (slug && istRechnungMailAnlass(slug)) return RECHNUNG_VORLAGEN_PLATZHALTER[slug];
  if (slug === POA_SIGN_VORLAGE.slug) return POA_SIGN_PLATZHALTER;
  return !slug && istRechnungsvorlage(category)
    ? RECHNUNG_VORLAGEN_PLATZHALTER['invoice-sent']
    : null;
}
