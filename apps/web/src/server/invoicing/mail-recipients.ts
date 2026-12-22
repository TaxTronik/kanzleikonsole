import type { TxClient } from '@taxtronik/db';

interface InvoiceMailRecipient {
  email: string;
  fullName: string;
}

/**
 * Rechnungsadresse des Mandanten und aktive Kontakte mit Benachrichtigung, je
 * Adresse einmal.
 */
export async function invoiceMailRecipientsTx(
  tx: TxClient,
  clientId: string,
): Promise<{ clientName: string; recipients: InvoiceMailRecipient[] }> {
  const client = await tx.client.findUnique({
    where: { id: clientId },
    select: {
      name: true,
      invoiceEmail: true,
      contacts: {
        where: { active: true, notificationsEnabled: true },
        select: { email: true, fullName: true },
      },
    },
  });
  const recipients = new Map<string, InvoiceMailRecipient>();
  if (client?.invoiceEmail) {
    recipients.set(client.invoiceEmail.toLowerCase(), {
      email: client.invoiceEmail,
      fullName: client.name,
    });
  }
  for (const contact of client?.contacts ?? []) {
    recipients.set(contact.email.toLowerCase(), contact);
  }
  return { clientName: client?.name ?? 'Mandant', recipients: [...recipients.values()] };
}
