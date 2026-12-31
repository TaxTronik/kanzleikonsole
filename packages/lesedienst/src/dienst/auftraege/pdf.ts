import type { PDFDocument as Pdf } from 'pdf-lib';
import type { Ergebnis } from '../../antworten';
import { MAX_BELEGSEITEN, type Belegangaben } from '../../protokoll';
import { NichtLesbar, type Gelesen } from './ergebnis';

const { PDFDocument } = await import('pdf-lib');

export async function zaehleSeiten(bytes: Uint8Array): Promise<Gelesen<Ergebnis<'pdf-seiten'>>> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  return { kopf: { seiten: pdf.getPageCount() } };
}

export async function pruefePdf(bytes: Uint8Array): Promise<Gelesen<Ergebnis<'pdf-pruefung'>>> {
  const pdf = await PDFDocument.load(bytes, {
    ignoreEncryption: false,
    throwOnInvalidObject: true,
    updateMetadata: false,
  });
  if (pdf.isEncrypted || pdf.getPageCount() === 0) throw new NichtLesbar('PDF nicht prüfbar.');
  return { kopf: { seiten: pdf.getPageCount() } };
}

async function uebernimmSeiten(ziel: Pdf, quelle: Pdf): Promise<void> {
  for (const seite of await ziel.copyPages(quelle, quelle.getPageIndices())) ziel.addPage(seite);
}

async function zeichneBild(ziel: Pdf, bytes: Uint8Array, mime: string): Promise<void> {
  const bild = mime === 'image/jpeg' ? await ziel.embedJpg(bytes) : await ziel.embedPng(bytes);
  const { width, height } = bild.scale(Math.min(1, 500 / bild.width, 740 / bild.height));
  const seite = ziel.addPage([595.28, 841.89]);
  seite.drawImage(bild, { x: 45, y: 841.89 - 45 - height, width, height });
}

/** Originalbeleg, danach die Ergänzung; gleiche Eingaben ergeben gleiche Bytes. */
export async function fuegeBelegZusammen(
  original: Uint8Array,
  ergaenzung: Uint8Array,
  { mime, zeitpunkt }: Belegangaben,
): Promise<Gelesen<Ergebnis<'beleg'>>> {
  const ziel = await PDFDocument.create();
  ziel.setCreationDate(new Date(zeitpunkt));
  ziel.setModificationDate(new Date(zeitpunkt));
  if (mime === 'application/pdf') {
    const quelle = await PDFDocument.load(original);
    if (quelle.getPageCount() > MAX_BELEGSEITEN) {
      throw new NichtLesbar(
        `Originalbeleg umfasst mehr als ${MAX_BELEGSEITEN} Seiten.`,
        'zu-umfangreich',
      );
    }
    await uebernimmSeiten(ziel, quelle);
  } else {
    await zeichneBild(ziel, original, mime);
  }
  await uebernimmSeiten(ziel, await PDFDocument.load(ergaenzung));
  return { kopf: {}, teile: [await ziel.save()] };
}
