// Preisregeln, die Oberfläche und Service gleich anwenden müssen.

import { netFromGross, percentOf, type Cents } from './money';
import type { CatalogItem, Customer, PriceMode } from './types';

/** Katalogpreis in den Preismodus des Belegs umrechnen. */
export function priceInMode(item: Pick<CatalogItem, 'price' | 'vat'>, mode: PriceMode): Cents {
  if (item.price.mode === mode || !item.vat || item.vat.kind === 'exempt') return item.price.cents;
  const rate = item.vat.ratePercent;
  return mode === 'gross'
    ? item.price.cents + percentOf(item.price.cents, rate)
    : netFromGross(item.price.cents, rate);
}

/**
 * Ein eigener Preis einer Position, wenn der Beleg den Preismodus wechselt
 * (etwa weil statt einer Privatperson eine Firma gewählt wird): umgerechnet
 * statt verworfen, mit dem Steuersatz der Leistung. Steuerfreie Preise bleiben,
 * wie sie sind. Entspricht das Ergebnis `priceInMode(item, to)`, braucht die
 * Position keinen eigenen Preis mehr. Hin und zurück kann der Preis um einen
 * Cent abweichen; die Oberfläche soll den neuen Preis deshalb zum Prüfen zeigen.
 */
export function customPriceInMode(
  cents: Cents,
  item: Pick<CatalogItem, 'vat'>,
  from: PriceMode,
  to: PriceMode,
): Cents {
  return priceInMode({ price: { cents, mode: from }, vat: item.vat }, to);
}

/** Privatleute sehen Endpreise, Unternehmen und Behörden Nettopreise. */
export function defaultPriceMode(customer: Pick<Customer, 'kind'> | null): PriceMode {
  return customer && customer.kind !== 'private' ? 'net' : 'gross';
}
