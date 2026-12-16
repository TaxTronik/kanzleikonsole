// =============================================================================
// Anwendungsfälle für das Rechnungsdesign. Teil des Service aus ./service.ts.
//
// Jede Änderung wird vor dem Speichern an einer Beispielrechnung ausprobiert:
// Ein Logo, das sich nicht einbetten lässt, oder ein Zeichen, das die Schrift
// nicht kennt, fällt dann sofort auf und nicht erst beim Ausstellen der
// nächsten Rechnung.
// =============================================================================

import { z } from 'zod';
import { addDays, yearOf, type IsoDate } from './dates';
import {
  MAX_LOGO_BYTES,
  MAX_LOGO_PIXELS,
  imageSize,
  isHexColor,
  jpegColor,
  jpegFitsPdf,
  sniffLogo,
  type InvoiceDesign,
  type LogoFile,
} from './design';
import { invoiceDataOf, type InvoiceData } from './einvoice/model';
import { TaxoneError } from './errors';
import { sha256Hex } from './hash';
import type { DocumentRenderer } from './service';
import type { Store, StoreTx } from './store';
import { computeTotals } from './tax';
import type { Document, DocumentLine, Settings } from './types';
import { parse } from './util';

const ownText = (max: number) => z.string().trim().max(max, 'Dieser Text ist zu lang.').optional();

const designSchema = z.object({
  layout: z.enum(['classic', 'bold', 'centered']),
  accent: z.string().refine(isHexColor, 'Bitte eine Farbe wählen.'),
  logoSize: z.enum(['small', 'medium', 'large']),
  invoiceIntro: ownText(300),
  offerIntro: ownText(300),
  closing: ownText(400),
});
export type DesignInput = z.input<typeof designSchema>;

interface DesignContext {
  store: Store;
  renderer?: DocumentRenderer;
  settingsOf(tx: StoreTx): Promise<Settings>;
  audit(tx: StoreTx, action: string, documentId: string | null, payload: unknown): Promise<void>;
  today(): IsoDate;
}

/** Erfundene Rechnung mit den eigenen Angaben der Nutzerin, nur zum Ansehen des Designs. */
export function designSample(settings: Settings, day: IsoDate): InvoiceData {
  const line = (id: string, values: Partial<DocumentLine>): DocumentLine => ({
    id,
    catalogItemId: null,
    businessUnitId: '',
    name: 'Beispielleistung',
    quantity: 1,
    unit: 'C62',
    unitPriceCents: 1000,
    vat: { kind: 'taxable', ratePercent: 19 },
    ...values,
  });
  const lines = [
    line('a', {
      name: 'Fördereinheit mit Pferd',
      description: '60 Minuten',
      quantity: 2,
      unit: 'HUR',
      unitPriceCents: 6000,
    }),
    line('b', {
      name: 'Heu, Rundballen',
      quantity: 3,
      unitPriceCents: 4815,
      vat: { kind: 'taxable', ratePercent: 7 },
    }),
  ];
  const doc: Document = {
    id: 'muster',
    kind: 'invoice',
    status: 'open',
    number: `${settings.invoicePrefix}-${yearOf(day)}-0000`,
    customerId: null,
    issueDate: day,
    serviceDate: day,
    servicePeriod: null,
    dueDate: addDays(day, settings.paymentTermDays),
    validUntil: null,
    priceMode: 'gross',
    lines,
    customerSnapshot: {
      kind: 'private',
      number: '10000',
      name: 'Familie Beispiel',
      street: 'Musterweg 1',
      postalCode: '12345',
      city: 'Musterstadt',
      countryIso: 'DE',
    },
    sellerSnapshot: { ...settings.seller, name: settings.seller.name || 'Ihr Name' },
    totals: computeTotals(lines, 'gross'),
    createdAt: '',
    updatedAt: '',
  };
  return invoiceDataOf(doc);
}

/** Lässt nicht gesetzte und leere Felder weg. */
function tidy<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ''),
  ) as T;
}

export function createDesignService(ctx: DesignContext) {
  const { store, renderer } = ctx;

  /** Probiert das Design an der Beispielrechnung aus; wirft, wenn daraus keine PDF wird. */
  async function tryOut(
    settings: Settings,
    design: InvoiceDesign,
    logoFile: LogoFile | null,
    failure: string,
  ): Promise<void> {
    if (!renderer) return;
    try {
      await renderer.render(designSample(settings, ctx.today()), null, { ...design, logoFile });
    } catch (error) {
      if (error instanceof TaxoneError) throw error;
      throw new TaxoneError(failure);
    }
  }

  const current = () =>
    store.transaction(async (tx) => {
      const settings = await ctx.settingsOf(tx);
      return { settings, logoFile: settings.design.logo ? await tx.getLogo() : null };
    });

  async function write(
    design: InvoiceDesign,
    action: string,
    logo?: LogoFile | null,
  ): Promise<InvoiceDesign> {
    return store.transaction(async (tx) => {
      const settings = await ctx.settingsOf(tx);
      if (logo !== undefined) await tx.saveLogo(logo);
      await tx.saveSettings({ ...settings, design });
      // Die eigenen Sätze gehören nicht ins Protokoll, nur dass es welche gibt.
      await ctx.audit(tx, action, null, {
        layout: design.layout,
        accent: design.accent,
        logoSize: design.logoSize,
        logo: design.logo?.sha256 ?? null,
        ownTexts: !!(design.invoiceIntro || design.offerIntro || design.closing),
      });
      return design;
    });
  }

  return {
    /** Aufbau, Farbe und eigene Sätze speichern. Das Logo bleibt, wie es ist. */
    async saveDesign(input: DesignInput): Promise<InvoiceDesign> {
      const data = parse(designSchema, input);
      const { settings, logoFile } = await current();
      const design = tidy({ ...data, logo: settings.design.logo }) as InvoiceDesign;
      await tryOut(settings, design, logoFile, 'Mit diesem Design lässt sich keine PDF erzeugen.');
      return write(design, 'design:save');
    },

    /** Logo hinterlegen oder ersetzen (PNG oder JPEG). */
    async saveLogo(input: { bytes: Uint8Array }): Promise<InvoiceDesign> {
      const { bytes } = input;
      const mimeType = sniffLogo(bytes);
      if (!mimeType) throw new TaxoneError('Bitte ein Bild als PNG oder JPEG wählen.');
      if (bytes.length > MAX_LOGO_BYTES) {
        throw new TaxoneError('Das Bild ist größer als 400 KB. Bitte eine kleinere Datei wählen.');
      }
      const size = imageSize(bytes, mimeType);
      if (!size || size.width < 1 || size.height < 1) {
        throw new TaxoneError('Dieses Bild lässt sich nicht lesen. Bitte ein anderes versuchen.');
      }
      if (size.width > MAX_LOGO_PIXELS || size.height > MAX_LOGO_PIXELS) {
        throw new TaxoneError(
          `Das Bild ist sehr groß. Bitte höchstens ${MAX_LOGO_PIXELS} Pixel Kantenlänge.`,
        );
      }
      // Ein JPEG für den Druck (CMYK) ließe sich zeichnen, machte aber jede
      // Rechnung zu einer ungültigen PDF/A-Datei. Umgewandelt wird es nicht.
      const color = mimeType === 'image/jpeg' ? jpegColor(bytes) : null;
      if (color && !jpegFitsPdf(color)) {
        throw new TaxoneError(
          color.channels === 4
            ? 'Dieses Bild ist für den Druck gespeichert (CMYK). Bitte das Logo als PNG speichern.'
            : 'Dieses Bild lässt sich nicht in eine Rechnung einsetzen. Bitte das Logo als PNG speichern.',
        );
      }
      const logoFile: LogoFile = { mimeType, bytes, sha256: await sha256Hex(bytes) };
      const { settings } = await current();
      const design: InvoiceDesign = {
        ...settings.design,
        logo: { mimeType, sha256: logoFile.sha256, ...size, size: bytes.length },
      };
      await tryOut(
        settings,
        design,
        logoFile,
        'Dieses Bild lässt sich nicht in eine Rechnung einsetzen. Bitte als PNG oder JPEG neu speichern.',
      );
      return write(design, 'design:logo', logoFile);
    },

    async removeLogo(): Promise<InvoiceDesign> {
      const { settings } = await current();
      const { logo: _logo, ...design } = settings.design;
      return write(design, 'design:logo', null);
    },

    /** Das hinterlegte Logo mit Inhalt. */
    getLogo(): Promise<LogoFile | null> {
      return store.transaction((tx) => tx.getLogo());
    },

    /** Beispielrechnung im gespeicherten Design als PDF; `null`, wenn keine PDF-Ausgabe eingerichtet ist. */
    async renderDesignSample(): Promise<Uint8Array | null> {
      if (!renderer) return null;
      const { settings, logoFile } = await current();
      return renderer.render(designSample(settings, ctx.today()), null, {
        ...settings.design,
        logoFile,
      });
    },
  };
}
