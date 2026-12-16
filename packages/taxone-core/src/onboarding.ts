// =============================================================================
// Einrichtung und Einführung.
//
// Drei Dinge helfen beim Anfangen:
//   - die Einführung beim ersten Öffnen (ein paar Bilder, was taxone tut),
//   - die Einrichtung als Liste von Schritten, für die Nutzerin und getrennt für
//     die betreuende Stelle,
//   - kurze Hinweise auf den einzelnen Seiten, die sich wegklicken lassen.
//
// Ob ein Schritt erledigt ist, liest taxone am Bestand ab: Wer eine Rechnung
// geschrieben hat, muss das nicht abhaken. Nur zwei Schritte kann taxone nicht
// selbst erkennen (Design gewählt, App eingerichtet); die hakt die Nutzerin ab.
//
// Was sie gesehen und weggeklickt hat, steht bei den Einstellungen und gilt
// damit auf jedem Gerät. Das ist Bedienzustand, kein Geschäftsvorfall, und
// steht deshalb nicht im Protokoll.
// =============================================================================

import { DEFAULT_PRODUCT_NAME } from './brand';
import { DEFAULT_DESIGN } from './design';
import { isValidIban } from './iban';
import type { Seller, Settings } from './types';

export interface OnboardingState {
  /** Wann die Nutzerin die Einführung gesehen oder übersprungen hat. */
  welcomeSeenAt?: string;
  /** Kennungen der Hinweise, die sie weggeklickt hat. */
  dismissedHints: string[];
  /** Schritte, die sie von Hand abgehakt hat. */
  checkedSteps: string[];
  /** Die Karte „Erste Schritte" auf der Startseite ist ausgeblendet. */
  checklistHidden?: boolean;
}

export const DEFAULT_ONBOARDING: OnboardingState = { dismissedHints: [], checkedSteps: [] };

/** Schritte, die taxone nicht am Bestand erkennen kann. */
export const MANUAL_STEPS: readonly string[] = ['design', 'install'];

/** Wohin ein Schritt führt; die Oberfläche macht daraus eine Adresse. */
export type SetupTarget =
  | 'settings'
  | 'design'
  | 'install'
  | 'newInvoice'
  | 'inbound'
  | 'assignment'
  | 'newTrip'
  | 'advisor'
  | 'catalog'
  | 'accounts'
  /** Wird außerhalb der Oberfläche eingerichtet (Konfiguration der Installation). */
  | 'host';

export interface SetupStep {
  id: string;
  /** Wer den Schritt erledigt. */
  audience: 'user' | 'advisor';
  /** setup: einmal einrichten. try: zum ersten Mal ausprobieren. */
  group: 'setup' | 'try';
  title: string;
  text: string;
  done: boolean;
  /** Lässt sich von Hand abhaken. */
  manual: boolean;
  target: SetupTarget;
  /** Kurzer Stand, z. B. „3 von 5 verwendbar". */
  detail?: string;
}

/** Was die Schritte über den Bestand wissen müssen. */
export interface SetupFacts {
  /** Wie das Programm heißt; ohne Angabe der Standardname (./brand.ts). */
  productName?: string;
  settings: Settings;
  units: number;
  catalogActive: number;
  catalogUsable: number;
  invoicesIssued: number;
  inbound: number;
  inboundAssigned: number;
  trips: number;
  accounts: number;
  accountsWithoutNumber: number;
}

export function setupSteps(facts: SetupFacts): SetupStep[] {
  const { settings } = facts;
  const product = facts.productName ?? DEFAULT_PRODUCT_NAME;
  const { seller, design, onboarding } = settings;
  const checked = (id: string) => onboarding.checkedSteps.includes(id);
  const ownDesign =
    !!design.logo ||
    design.layout !== DEFAULT_DESIGN.layout ||
    design.accent !== DEFAULT_DESIGN.accent;

  const user: Array<Omit<SetupStep, 'audience' | 'manual'>> = [
    {
      id: 'own-data',
      group: 'setup',
      title: 'Ihre Angaben prüfen',
      text: 'Name und Anschrift stehen auf jeder Rechnung.',
      done: !!(seller.name && seller.street && seller.postalCode && seller.city),
      target: 'settings',
    },
    {
      id: 'bank',
      group: 'setup',
      title: 'Bankverbindung hinterlegen',
      text: 'Damit Ihre Kunden wissen, wohin sie überweisen.',
      // Eine IBAN mit falscher Prüfziffer gilt nicht (TX1-PRF-002).
      done: !!seller.iban?.trim() && isValidIban(seller.iban),
      target: 'settings',
      ...(seller.iban?.trim() && !isValidIban(seller.iban)
        ? { detail: 'Die IBAN stimmt nicht.' }
        : {}),
    },
    {
      id: 'design',
      group: 'setup',
      title: 'Rechnungsdesign wählen',
      text: 'Logo, Farbe und Aufbau, so wie es zu Ihnen passt.',
      done: ownDesign || checked('design'),
      target: 'design',
    },
    {
      id: 'install',
      group: 'setup',
      title: `${product} aufs Handy holen`,
      text: 'Dann fotografieren Sie Belege gleich unterwegs.',
      done: checked('install'),
      target: 'install',
    },
    {
      id: 'first-invoice',
      group: 'try',
      title: 'Die erste Rechnung schreiben',
      text: `Kunde, Leistung, Menge. Den Rest erledigt ${product}.`,
      done: facts.invoicesIssued > 0,
      target: 'newInvoice',
    },
    {
      id: 'first-inbound',
      group: 'try',
      title: 'Einen Beleg reinwerfen',
      text: 'Fotografieren, weiterleiten oder Datei wählen. Mehr nicht.',
      done: facts.inbound > 0,
      target: 'inbound',
    },
    {
      id: 'first-assignment',
      group: 'try',
      title: 'Die Fragen zu einem Beleg beantworten',
      text: 'Wofür war es, ist es bezahlt: ein paar Tipps.',
      done: facts.inboundAssigned > 0,
      target: 'assignment',
    },
    {
      id: 'first-trip',
      group: 'try',
      title: 'Die erste Fahrt eintragen',
      text: `Ziel und Anlass. Die Entfernung merkt sich ${product}.`,
      done: facts.trips > 0,
      target: 'newTrip',
    },
  ];

  const advisor: Array<Omit<SetupStep, 'audience' | 'manual' | 'group'>> = [
    {
      id: 'units',
      title: 'Betriebe anlegen',
      text: 'Jede Leistung, jede Fahrt und jede Eingangsrechnung gehört zu einem Betrieb.',
      done: facts.units > 0,
      target: 'advisor',
      ...(facts.units > 0
        ? { detail: facts.units === 1 ? '1 Betrieb' : `${facts.units} Betriebe` }
        : {}),
    },
    {
      id: 'tax-ids',
      title: 'Steuernummer oder USt-IdNr. eintragen',
      text: 'Ohne eine der beiden lässt sich keine Rechnung ausstellen.',
      done: !!(seller.taxNumber || seller.vatId),
      target: 'advisor',
    },
    {
      // BR-CO-26: Ohne USt-IdNr. braucht die E-Rechnung eine Verkäuferkennung (BT-29);
      // mit USt-IdNr. ist nichts weiter nötig (TX1-PRF-020). Die Nutzerin sieht den
      // Text auch: keine Normkennung darin.
      id: 'seller-id',
      title: 'Verkäuferkennung für E-Rechnungen',
      text: 'Ohne USt-IdNr. braucht die E-Rechnung eine Kennung als Verkäufer, sonst kann der Empfänger sie ablehnen.',
      done: !!(seller.vatId?.trim() || (seller as Seller & { sellerId?: string }).sellerId?.trim()),
      target: 'advisor',
    },
    {
      id: 'catalog',
      title: 'Leistungen anlegen und freigeben',
      // Diese Schritte sieht auch die Nutzerin (Seite „Einrichtung"): kein „die Nutzerin".
      text: 'Zur Wahl steht nur, was steuerlich festgelegt und freigegeben ist.',
      done: facts.catalogActive > 0 && facts.catalogUsable === facts.catalogActive,
      target: 'catalog',
      ...(facts.catalogActive > 0
        ? { detail: `${facts.catalogUsable} von ${facts.catalogActive} verwendbar` }
        : {}),
    },
    {
      id: 'mileage',
      title: 'Kilometersatz festlegen',
      text: 'Erst dann lassen sich eingetragene Fahrten abrechnen.',
      done: !!settings.mileageRateCents,
      target: 'advisor',
    },
    {
      id: 'accounts',
      title: 'Konten vorbereiten',
      text: 'Mit Kontonummer stehen die Buchungen gleich richtig in der Tabelle für die Übergabe.',
      done: facts.accounts > 0,
      target: 'accounts',
      ...(facts.accountsWithoutNumber > 0
        ? {
            detail:
              facts.accountsWithoutNumber === 1
                ? '1 Konto ohne Kontonummer'
                : `${facts.accountsWithoutNumber} Konten ohne Kontonummer`,
          }
        : {}),
    },
  ];

  return [
    ...user.map((step) => ({
      ...step,
      audience: 'user' as const,
      manual: MANUAL_STEPS.includes(step.id),
    })),
    ...advisor.map((step) => ({
      ...step,
      audience: 'advisor' as const,
      group: 'setup' as const,
      manual: false,
    })),
  ];
}

/** Die Hinweise auf den Seiten; die Kennung steht in `dismissedHints`. */
export type HintId =
  | 'invoices'
  | 'offers'
  | 'inbound'
  | 'assignment'
  | 'accounts'
  | 'travel'
  | 'catalog'
  | 'customers';
