// =============================================================================
// Rechnungsnummern + Status-Lebenszyklus (GoB, iter85).
//
// Nummernvergabe: automatisch und lückenlos je Tenant+Jahr (YYYY-NNNN) über
// die Sequenztabelle invoice_number_seq. Die Vergabe läuft IN der Anlage-
// Transaktion unter einem Advisory-Lock — schlägt der INSERT fehl, rollt die
// Sequenz mit zurück, es entsteht keine Lücke. Storno erzeugt keine Lücke
// (CANCELLED behält die Nummer und erklärt sie). Auch ein Entwurf erhält
// bereits seine endgültige Nummer; auf App-Ebene gibt es KEINE Lösch-Aktion
// für Rechnungen (Entwürfe werden storniert, nicht gelöscht), sodass keine
// vergebene Nummer verschwindet. Der DELETE-für-DRAFT-Trigger ist reiner
// Backstop (Cascade/DB-Wartung) und keine reguläre Nutzeroperation.
// EXTERNAL-Rechnungen tragen die Nummer des Fremdsystems und gehen an der
// Sequenz vorbei; ihr Format ist gegen das reservierte YYYY-NNNN-Muster
// abgegrenzt (UploadExternalSchema), damit sie keinen Sequenz-Slot belegen.
//
// Statusübergänge: identische Matrix wie der DB-Trigger invoice_protect_update
// (Backstop) — hier für verständliche Fehlermeldungen VOR dem DB-Roundtrip.
// =============================================================================

import type { InvoiceStatus, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/** Nummernformat des automatischen Nummernkreises. */
export function formatInvoiceNumber(year: number, no: number): string {
  return `${year}-${String(no).padStart(4, '0')}`;
}

/**
 * Vergibt die nächste Rechnungsnummer des Tenant-Jahres — atomar, lückenlos.
 * MUSS in derselben Transaktion wie der invoice-INSERT laufen.
 *
 * Erstvergabe eines Jahres initialisiert die Sequenz aus dem MAX bestehender
 * `YYYY-N`-Nummern (Bestandsdaten aus der manuellen Vergabe kollidieren so
 * nicht). app.invoice_number_allocate zählt dabei alle Rechnungen der Kanzlei,
 * auch die gesperrter Mandanten, und reiht konkurrierende Anlagen desselben
 * Jahres ein. Verlangt INVOICE_MANAGE.
 */
export async function allocateInvoiceNumber(tx: Tx, issueDate: Date): Promise<string> {
  const year = issueDate.getUTCFullYear();
  const [row] = await tx.$queryRaw<[{ no: number }]>`
    SELECT app.invoice_number_allocate(${year}::integer) AS no`;
  return formatInvoiceNumber(year, row.no);
}

/**
 * Ist die Nummer in der Kanzlei schon vergeben, gleich für welchen Mandanten?
 * Verlangt INVOICE_SEND (Upload einer Fremdrechnung).
 */
export async function isInvoiceNumberTakenTx(tx: Tx, number: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<[{ taken: boolean }]>`
    SELECT app.invoice_number_taken(${number}) AS taken`;
  return row.taken;
}

/** Erlaubte Statusübergänge — MUSS der Matrix des DB-Triggers entsprechen. */
const TRANSITIONS: Record<InvoiceStatus, ReadonlyArray<InvoiceStatus>> = {
  DRAFT: ['SENT', 'CANCELLED'],
  SENT: ['PAID', 'OVERDUE', 'CANCELLED'],
  OVERDUE: ['PAID', 'CANCELLED'],
  // QW10: bezahlte Rechnung ist korrigierbar — Storno-/Korrekturbeleg nach
  // § 14c/§ 17 UStG. Rückzahlung + Zeiteintrags-Behandlung siehe cancelInvoiceAction.
  PAID: ['CANCELLED'],
  CANCELLED: [],
};

export function isValidInvoiceTransition(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}
