// Gemeinsame Schritte der taxone-Specs („Mein Betrieb“ im Portal, F6, ADR 0016).
import { expect, type Page } from '@playwright/test';
import { portalUrl } from './adressen';
import { ensureLedger } from './fibu';
import { gotoReady } from './page-ready';

/** Kanzlei: Buchhaltung (Voraussetzung) und Freischaltung; endet in der Akte, Bereich taxone. */
export async function unlockTaxone(lead: Page, clientId: string): Promise<void> {
  await ensureLedger(lead, clientId);
  await lead.goto(`/staff/clients/${clientId}/taxone`);
  const unlock = lead.getByRole('button', { name: 'Für den Mandanten freischalten' });
  const lock = lead.getByRole('button', { name: 'Freischaltung aufheben' });
  await expect(unlock.or(lock)).toBeVisible();
  if (await unlock.isVisible()) await unlock.click();
  await expect(lock).toBeVisible();
}

/** Eingang im Portal, hydriert: Vorher ginge eine Auswahl am Dateifeld verloren. */
export async function openInbound(page: Page): Promise<void> {
  await gotoReady(
    page,
    portalUrl('/portal/taxone/eingang'),
    page.getByRole('button', { name: 'Hochladen' }),
  );
}

export interface UploadFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

/** Wählt Dateien im geöffneten Eingang aus; sie gehen sofort an die Konsole. */
export async function chooseFiles(page: Page, files: readonly UploadFile[]): Promise<void> {
  await page
    .locator('input[type="file"][multiple]:not([capture])')
    .first()
    .setInputFiles([...files]);
}

/** Umsatzliste einer Bank ohne eigenes Konto, eine Zeile je Buchung. */
export function bankCsv(
  rows: readonly { date: string; amount: string; counterparty: string; purpose: string }[],
): Buffer {
  const lines = rows.map(({ date, amount, counterparty, purpose }) =>
    [date.split('-').reverse().join('.'), amount, counterparty, purpose].join(';'),
  );
  return Buffer.from(
    `Buchungstag;Betrag;Auftraggeber/Empfänger;Verwendungszweck\n${lines.join('\n')}\n`,
  );
}

/** Eingangsrechnung über einen Nettobetrag (ganze Euro) mit 19 % als E-Rechnung (UBL), erfunden. */
export function eInvoice(input: {
  readonly number: string;
  readonly supplier: string;
  readonly date: string;
  readonly net: number;
}): UploadFile {
  const vat = (input.net * 0.19).toFixed(2);
  const gross = (input.net * 1.19).toFixed(2);
  const net = input.net.toFixed(2);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${input.number}</cbc:ID>
  <cbc:IssueDate>${input.date}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyLegalEntity><cbc:RegistrationName>${input.supplier}</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${vat}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${net}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${vat}</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent></cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="EUR">${net}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${gross}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">${gross}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
</Invoice>
`;
  return { name: `${input.number}.xml`, mimeType: 'text/xml', buffer: Buffer.from(xml) };
}
