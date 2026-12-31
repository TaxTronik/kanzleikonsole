// Geheime Variablen eines Versandauftrags (z. B. Einladungslink mit Token): nur
// Secret-Box-verschlüsselt gespeichert, an Tenant und Auftrag gebunden, beim Versand in
// `vars` eingesetzt und mit dem Terminalstatus gelöscht. Getrennt von ./outbox.ts, damit
// nur lädt, wer sie braucht, auch den Schlüssel braucht.

import { randomUUID } from 'node:crypto';
import { decryptSecret, encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import {
  createDirectMailTx,
  isPlainObject,
  MailOutboxPayloadError,
  type MailOutboxTarget,
  type MailOutboxWriter,
  type OutboxDirectMail,
} from './outbox';

export interface OutboxSecretMail extends OutboxDirectMail {
  secretVars: Record<string, string>;
}

function secretContext(tenantId: string, outboxId: string) {
  return secretSlotContext(SECRET_SLOTS.mailOutboxSecretVars, { tenantId, rowId: outboxId });
}

function sealSecretVars(tenantId: string, outboxId: string, mail: OutboxSecretMail): string {
  for (const [key, value] of Object.entries(mail.secretVars)) {
    if (typeof value !== 'string') throw new TypeError(`secretVars.${key}: kein Text.`);
    if (key in mail.vars) throw new TypeError(`secretVars.${key}: kollidiert mit vars.${key}.`);
  }
  return encryptSecret(JSON.stringify(mail.secretVars), secretContext(tenantId, outboxId));
}

/** Wie `enqueueDirectMailTx` (./outbox.ts), mit geheimen Variablen. */
export async function enqueueSecretMailTx(
  tx: MailOutboxWriter,
  target: MailOutboxTarget,
  mail: OutboxSecretMail,
): Promise<string> {
  const id = randomUUID();
  const secretVarsEnc = sealSecretVars(target.tenantId, id, mail);
  await createDirectMailTx(tx, target, mail, { id, secretVarsEnc });
  return id;
}

/** Entschlüsselt die geheimen Variablen eines Auftrags (an Tenant und Zeile gebunden). */
export function openMailOutboxSecretVars(row: {
  id: string;
  tenantId: string;
  secretVarsEnc: string | null;
}): Record<string, string> {
  if (!row.secretVarsEnc) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(decryptSecret(row.secretVarsEnc, secretContext(row.tenantId, row.id)));
  } catch {
    throw new MailOutboxPayloadError('Geheime Variablen des Versandauftrags nicht lesbar.');
  }
  if (!isPlainObject(parsed) || Object.values(parsed).some((value) => typeof value !== 'string')) {
    throw new MailOutboxPayloadError('Geheime Variablen des Versandauftrags sind ungültig.');
  }
  return parsed as Record<string, string>;
}
