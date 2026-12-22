// =============================================================================
// Vorlagen der Rechnungsmails – ohne Abhängigkeiten, damit auch die
// Vorlagenverwaltung (Client-Komponente) Standardtext und Platzhalter anzeigt.
//
// Beide Rechnungswege (In-App und Fremdrechnung mit PDF) versenden mit denselben
// Variablen. Es gilt die Vorlage des Rechnungstyps, sonst die eigene Fassung der
// Kanzlei zum System-Slug, sonst der Standardtext hier. Ein Korrekturbeleg hat
// einen eigenen Text: Er fordert keine Zahlung an.
// =============================================================================

import type { VorlagenPlatzhalter } from './tcms-vorlagen';

/** System-Slugs der Rechnungsmails. */
export const RECHNUNG_MAIL_ANLAESSE = ['invoice-sent', 'invoice-storno'] as const;
export type RechnungMailAnlass = (typeof RECHNUNG_MAIL_ANLAESSE)[number];

/** Kategorie, unter der eine eigene Vorlage für Rechnungstypen wählbar ist. */
export const RECHNUNG_VORLAGEN_KATEGORIE = 'Rechnung';

export function istRechnungsvorlage(category: string | null): boolean {
  return category?.trim().toLowerCase() === RECHNUNG_VORLAGEN_KATEGORIE.toLowerCase();
}

export function istRechnungMailAnlass(wert: string): wert is RechnungMailAnlass {
  return (RECHNUNG_MAIL_ANLAESSE as readonly string[]).includes(wert);
}

export interface RechnungMailVorlage {
  slug: RechnungMailAnlass;
  /** Name der System-Vorlage in der Vorlagenverwaltung. */
  name: string;
  subject: string;
  bodyMd: string;
}

const GRUSS = '\n\nMit freundlichen Grüßen\n{{tenant.name}}';

export const RECHNUNG_MAIL_VORLAGEN: Readonly<Record<RechnungMailAnlass, RechnungMailVorlage>> = {
  'invoice-sent': {
    slug: 'invoice-sent',
    name: 'Rechnung versendet',
    subject: 'Neue Rechnung {{invoice.number}}',
    bodyMd:
      'Sehr geehrte/r {{contact.fullName}},\n\nunsere Rechnung {{invoice.number}} über {{invoice.total}} steht in Ihrem Mandantenportal bereit. {{invoice.anhang}}\nFälligkeit: {{invoice.dueDate}}\n\nZur Übersicht: {{link}}' +
      GRUSS,
  },
  'invoice-storno': {
    slug: 'invoice-storno',
    name: 'Korrekturbeleg versendet',
    subject: 'Korrekturbeleg {{invoice.number}} zur Rechnung {{invoice.originalNumber}}',
    bodyMd:
      'Sehr geehrte/r {{contact.fullName}},\n\nzu unserer Rechnung {{invoice.originalNumber}} steht der Korrekturbeleg {{invoice.number}} in Ihrem Mandantenportal bereit.\n\nZur Übersicht: {{link}}' +
      GRUSS,
  },
};

/** Satz für `{{invoice.anhang}}`, wenn die PDF an der Mail hängt. */
export const RECHNUNG_ANHANG_HINWEIS = 'Die Rechnung liegt dieser E-Mail als PDF bei.';

const EMPFAENGER: readonly VorlagenPlatzhalter[] = [
  {
    name: 'contact.fullName',
    beschreibung: 'Name des Kontakts, bei der Rechnungsadresse des Mandanten',
  },
  { name: 'client.name', beschreibung: 'Name des Mandanten' },
  { name: 'tenant.name', beschreibung: 'Name der Instanz (betreuende Stelle), z. B. für den Gruß' },
];
const LINK: VorlagenPlatzhalter = {
  name: 'link',
  beschreibung: 'Link zu den Rechnungen im Mandantenportal',
};

/** Platzhalter der Rechnungsvorlagen (Anzeige in der Vorlagenverwaltung). */
export const RECHNUNG_VORLAGEN_PLATZHALTER: Readonly<
  Record<RechnungMailAnlass, readonly VorlagenPlatzhalter[]>
> = {
  'invoice-sent': [
    ...EMPFAENGER,
    { name: 'invoice.number', beschreibung: 'Rechnungsnummer' },
    { name: 'invoice.subject', beschreibung: 'Betreff der Rechnung' },
    { name: 'invoice.issueDate', beschreibung: 'Rechnungsdatum, z. B. 10.6.2026' },
    { name: 'invoice.dueDate', beschreibung: 'Fälligkeit, z. B. 24.6.2026' },
    { name: 'invoice.total', beschreibung: 'Bruttobetrag mit Währung, z. B. 1.234,50 €' },
    { name: 'invoice.anhang', beschreibung: 'Satz zur beigefügten PDF, ohne Anhang leer' },
    LINK,
  ],
  'invoice-storno': [
    ...EMPFAENGER,
    { name: 'invoice.number', beschreibung: 'Nummer des Korrekturbelegs' },
    { name: 'invoice.originalNumber', beschreibung: 'Nummer der stornierten Rechnung' },
    { name: 'invoice.subject', beschreibung: 'Betreff des Korrekturbelegs' },
    { name: 'invoice.issueDate', beschreibung: 'Datum des Korrekturbelegs' },
    { name: 'invoice.total', beschreibung: 'Bruttobetrag des Korrekturbelegs mit Vorzeichen' },
    LINK,
  ],
};
