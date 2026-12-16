// =============================================================================
// ZUGFeRD / Factur-X: XML einbetten und die PDF als PDF/A-3 kennzeichnen.
//
// Bestandteile:
//   1. factur-x.xml als Anhang mit AFRelationship „Alternative"
//   2. XMP-Metadaten mit Factur-X-Erweiterungsschema und PDF/A-Kennung
//   3. OutputIntent mit eingebettetem sRGB-Profil
//   4. Dokument-ID im Trailer, Info-Wörterbuch deckungsgleich mit XMP
//
// Stand: Rechnungs- und Storno-PDFs eines Beispielsatzes sind mit veraPDF
// (PDF/A-3b) geprüft; ein ZUGFeRD-Validator (Mustang) steht aus
// (docs/fachregeln.md, TX1-ERE-003). Die Kanzleikonsole nutzt beide Funktionen
// für die PDFs, die sie selbst zeichnet.
// =============================================================================

import { DEFAULT_PRODUCT_NAME } from '../brand';
import { AFRelationship, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';
import { pdfText } from '../pdf-charset';
import { srgbIccProfile } from './icc';

const FX_NS = 'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#';
function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Ersatzzeichen U+FFFD für Unlesbares. */
const REPLACEMENT = String.fromCharCode(0xfffd);

/** Einzelne Hälften eines Ersatzpaars; in XML 1.0 sind sie nicht erlaubt. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Text für Info-Wörterbuch und XMP, in beiden gleich: ohne Steuerzeichen und
 * mit Umbrüchen als Leerzeichen wie auf dem Blatt, sonst wäre das XMP kein
 * gültiges XML.
 */
function metaText(text: string): string {
  return pdfText(text).replace(LONE_SURROGATE, REPLACEMENT);
}

function xmpDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function buildXmp(meta: PdfMeta, withInvoiceXml: boolean): string {
  const bom = String.fromCharCode(0xfeff);
  const date = xmpDate(meta.date);
  const facturX = withInvoiceXml
    ? `
    <rdf:Description rdf:about="" xmlns:fx="${FX_NS}">
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>
      <fx:Version>1.0</fx:Version>
      <fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>
    </rdf:Description>
    <rdf:Description rdf:about=""
        xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/"
        xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#"
        xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
      <pdfaExtension:schemas>
        <rdf:Bag>
          <rdf:li rdf:parseType="Resource">
            <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
            <pdfaSchema:namespaceURI>${FX_NS}</pdfaSchema:namespaceURI>
            <pdfaSchema:prefix>fx</pdfaSchema:prefix>
            <pdfaSchema:property>
              <rdf:Seq>
                <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>
                <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>
                <rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The actual version of the Factur-X data</pdfaProperty:description></rdf:li>
                <rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The conformance level of the Factur-X data</pdfaProperty:description></rdf:li>
              </rdf:Seq>
            </pdfaSchema:property>
          </rdf:li>
        </rdf:Bag>
      </pdfaExtension:schemas>
    </rdf:Description>`
    : '';
  return `<?xpacket begin="${bom}" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
      <pdfaid:part>3</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(meta.title)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${esc(meta.author)}</rdf:li></rdf:Seq></dc:creator>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdf:Producer>${esc(meta.producer ?? DEFAULT_PRODUCT_NAME)}</pdf:Producer>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
      <xmp:CreatorTool>${esc(meta.producer ?? DEFAULT_PRODUCT_NAME)}</xmp:CreatorTool>
      <xmp:CreateDate>${date}</xmp:CreateDate>
      <xmp:ModifyDate>${date}</xmp:ModifyDate>
      <xmp:MetadataDate>${date}</xmp:MetadataDate>
    </rdf:Description>${facturX}
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

export interface PdfMeta {
  title: string;
  author: string;
  /** Zeitpunkt der Erzeugung, auf ganze Sekunden gerundet. */
  date: Date;
  /** Stabile Kennung für die Dokument-ID (z. B. Hash der Belegnummer). */
  documentId: string;
  /** Programm, das die Datei erzeugt hat; ohne Angabe der Standardname. */
  producer?: string;
}

/** Bettet die Rechnungs-XML ein. Muss vor `finalizePdfA` laufen. */
export async function attachInvoiceXml(doc: PDFDocument, xml: string, date: Date): Promise<void> {
  await doc.attach(new TextEncoder().encode(xml), 'factur-x.xml', {
    mimeType: 'text/xml',
    description: 'Factur-X/ZUGFeRD-Rechnung (EN 16931)',
    creationDate: date,
    modificationDate: date,
    afRelationship: AFRelationship.Alternative,
  });
}

export function finalizePdfA(doc: PDFDocument, given: PdfMeta, withInvoiceXml: boolean): void {
  const producer = metaText(given.producer ?? DEFAULT_PRODUCT_NAME);
  const meta: PdfMeta = {
    ...given,
    title: metaText(given.title),
    author: metaText(given.author),
    producer,
  };
  doc.setTitle(meta.title);
  doc.setAuthor(meta.author);
  doc.setProducer(producer);
  doc.setCreator(producer);
  doc.setCreationDate(meta.date);
  doc.setModificationDate(meta.date);

  // Als Bytes übergeben: Einen Text schreibt pdf-lib Zeichen für Zeichen in ein
  // Byte, und XMP muss UTF-8 sein (BOM, Umlaute, Gedankenstrich).
  const metadata = doc.context.stream(new TextEncoder().encode(buildXmp(meta, withInvoiceXml)), {
    Type: 'Metadata',
    Subtype: 'XML',
  });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(metadata));

  const profile = doc.context.register(doc.context.stream(srgbIccProfile(), { N: 3 }));
  const intent = doc.context.register(
    doc.context.obj({
      Type: 'OutputIntent',
      S: 'GTS_PDFA1',
      OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
      Info: PDFString.of('sRGB IEC61966-2.1'),
      DestOutputProfile: profile,
    }),
  );
  doc.catalog.set(PDFName.of('OutputIntents'), doc.context.obj([intent]));

  const id = PDFHexString.of(meta.documentId);
  doc.context.trailerInfo.ID = doc.context.obj([id, id]);
}
