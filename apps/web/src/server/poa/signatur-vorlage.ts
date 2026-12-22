import type { VorlagenPlatzhalter } from '@taxtronik/mail/tcms-vorlagen';

/** Standardtext der Einladung zur Unterzeichnung; die Kanzlei kann ihn in der Vorlagenverwaltung ersetzen. */
export const POA_SIGN_VORLAGE = {
  slug: 'poa-sign',
  name: 'Vollmacht zur Signatur',
  subject: 'Bitte Vollmacht signieren — {{client.name}}',
  bodyMd:
    'Sehr geehrte/r {{contact.fullName}},\n\nbitte signieren Sie die anliegende Vollmacht über folgenden Link:\n\n{{link}}\n\nDer Link ist {{expiresHours}} Stunden gültig.',
} as const;

export const POA_SIGN_PLATZHALTER: readonly VorlagenPlatzhalter[] = [
  { name: 'contact.fullName', beschreibung: 'Name der unterzeichnenden Person' },
  { name: 'client.name', beschreibung: 'Name der Kanzlei' },
  { name: 'subject', beschreibung: 'Betreff der Vollmacht' },
  { name: 'link', beschreibung: 'persönlicher Link zur Unterzeichnung' },
  { name: 'expiresHours', beschreibung: 'Gültigkeit des Links in Stunden' },
  { name: 'tenant.name', beschreibung: 'Name der Instanz (betreuende Stelle), z. B. für den Gruß' },
];
