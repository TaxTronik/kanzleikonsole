// =============================================================================
// Kenntnisnahme des Datenschutzhinweises vor der ersten ELSTER-Nutzung
// Fachkatalog: ELSTER-PRIVACY-NOTICE-001 (ungeprüfter Entwurf)
//
// docs/development/eric-integration.md, Abschnitt 2 (§ 5 der
// ELSTER-Lizenzvereinbarung, sinngemäß): Das Informationsschreiben und der
// Datenschutzhinweis der Finanzverwaltung werden jeder Person VOR der ersten
// Nutzung der ELSTER-Funktionen angezeigt; die Kenntnisnahme wird je Person
// bestätigt und als Audit-Ereignis in der Hash-Kette festgehalten.
//
// Den Wortlaut liefert die Lizenzvereinbarung. Er gehört nicht ins Repository
// und wird hier nicht formuliert: Der Betrieb legt ihn als UTF-8-Textdatei ab
// und nennt den Pfad in `ELSTER_PRIVACY_NOTICE_FILE`. Die Bestätigung bindet
// an den SHA-256 des angezeigten Textes; ein geänderter Text verlangt eine
// neue Bestätigung. Fehlt die Datei, bleiben alle ELSTER-Funktionen gesperrt
// (im Zweifel geschlossen).
//
// Erzwungen wird die Kenntnisnahme serverseitig in der ersten Transaktion
// jedes ELSTER-Vorgangs, vor jedem Bridge-Aufruf. Heute ist das die
// Kontoabfrage (`kontoabfrageAction`); jeder neue ELSTER-Vorgang ruft
// `requireElsterPrivacyAcknowledgementTx` ebenso auf.
// =============================================================================

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getElsterPrivacyNoticeFile } from '@taxtronik/config/env-schema';
import type { TenantContext, TxClient } from '@taxtronik/db';
import {
  findElsterPrivacyAcknowledgement,
  insertElsterPrivacyAcknowledgement,
} from '@taxtronik/db/elster-privacy';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';

export const ELSTER_PRIVACY_AUDIT_ACTION = 'elster.privacy_notice.acknowledge';
export const ELSTER_PRIVACY_RESOURCE_TYPE = 'elster_privacy_acknowledgement';

/** Obergrenze der Hinweisdatei; ein längerer Text ist ein Betriebsfehler. */
const MAX_NOTICE_BYTES = 64 * 1024;

export interface ElsterPrivacyNotice {
  readonly text: string;
  readonly sha256: string;
}

export type ElsterPrivacyNoticeState =
  | { readonly kind: 'READY'; readonly notice: ElsterPrivacyNotice }
  | { readonly kind: 'MISSING' | 'UNREADABLE'; readonly message: string };

/** SHA-256 des Hinweises über den Text in Unicode-Normalform C. */
export function noticeSha256(text: string): string {
  return createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex');
}

/** Text der Hinweisdatei: Zeilenenden vereinheitlicht, Rand ohne Leerraum. */
export function normalizeNoticeText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .normalize('NFC');
}

/** Liest den konfigurierten Hinweis (bei jedem Aufruf; die Datei ist klein). */
export function loadElsterPrivacyNotice(
  source: NodeJS.ProcessEnv = process.env,
  read: (path: string) => Buffer = (path) => readFileSync(path),
): ElsterPrivacyNoticeState {
  const path = getElsterPrivacyNoticeFile(source);
  if (path === null) {
    return {
      kind: 'MISSING',
      message:
        'Der Datenschutzhinweis der Finanzverwaltung ist nicht hinterlegt (ELSTER_PRIVACY_NOTICE_FILE). Ohne ihn bleiben die ELSTER-Funktionen gesperrt.',
    };
  }
  let bytes: Buffer;
  try {
    bytes = read(path);
  } catch {
    return {
      kind: 'UNREADABLE',
      message:
        'Die Datei mit dem Datenschutzhinweis der Finanzverwaltung ist nicht lesbar. Ohne Hinweis bleiben die ELSTER-Funktionen gesperrt.',
    };
  }
  const text = bytes.length > MAX_NOTICE_BYTES ? '' : normalizeNoticeText(bytes.toString('utf8'));
  if (text === '') {
    return {
      kind: 'UNREADABLE',
      message:
        'Die Datei mit dem Datenschutzhinweis der Finanzverwaltung ist leer oder zu groß. Ohne Hinweis bleiben die ELSTER-Funktionen gesperrt.',
    };
  }
  return { kind: 'READY', notice: { text, sha256: noticeSha256(text) } };
}

export interface ElsterPrivacyStatus {
  /** Hinweis zur Anzeige im Dialog; `null`, wenn keiner hinterlegt ist. */
  readonly notice: ElsterPrivacyNotice | null;
  /** Grund, warum ELSTER gesperrt ist, solange kein Hinweis vorliegt. */
  readonly problem: string | null;
  /** Zeitpunkt der eigenen Kenntnisnahme dieser Fassung (ISO), sonst `null`. */
  readonly acknowledgedAt: string | null;
}

type Actor = Pick<TenantContext, 'tenantId' | 'actorId'>;

/** Nur Personen bestätigen und nutzen ELSTER; ohne Person kein Vorgang. */
function staffIdOf(actor: Actor): string {
  if (actor.actorId === null) {
    throw new ActionError('ELSTER-Funktionen stehen nur angemeldeten Personen zur Verfügung.');
  }
  return actor.actorId;
}

/** Stand für die handelnde Person (Seitenaufbau). */
export async function elsterPrivacyStatusTx(
  tx: TxClient,
  actor: Actor,
  state: ElsterPrivacyNoticeState = loadElsterPrivacyNotice(),
): Promise<ElsterPrivacyStatus> {
  if (state.kind !== 'READY') return { notice: null, problem: state.message, acknowledgedAt: null };
  const row = await findElsterPrivacyAcknowledgement(tx, {
    tenantId: actor.tenantId,
    staffUserId: staffIdOf(actor),
    noticeSha256: state.notice.sha256,
  });
  return {
    notice: state.notice,
    problem: null,
    acknowledgedAt: row?.acknowledgedAt.toISOString() ?? null,
  };
}

/**
 * Sperre vor jedem ELSTER-Vorgang: ohne Hinweis oder ohne eigene Kenntnisnahme
 * der aktuellen Fassung kein Bridge-Aufruf. Läuft in der ersten Transaktion
 * des Vorgangs, im Namen der handelnden Person (RLS: nur eigene Zeilen).
 */
export async function requireElsterPrivacyAcknowledgementTx(
  tx: TxClient,
  actor: Actor,
  state: ElsterPrivacyNoticeState = loadElsterPrivacyNotice(),
): Promise<void> {
  if (state.kind !== 'READY') throw new ActionError(state.message);
  const row = await findElsterPrivacyAcknowledgement(tx, {
    tenantId: actor.tenantId,
    staffUserId: staffIdOf(actor),
    noticeSha256: state.notice.sha256,
  });
  if (row === null) {
    throw new ActionError(
      'Vor der ersten Nutzung der ELSTER-Funktionen ist der Datenschutzhinweis der Finanzverwaltung zur Kenntnis zu nehmen.',
    );
  }
}

/**
 * Bestätigt die Kenntnisnahme der angezeigten Fassung. `noticeSha256` ist der
 * Hash des Textes, den die Person gesehen hat; weicht er vom aktuellen Hinweis
 * ab, wird nichts bestätigt. Audit-Ereignis nur bei einer neuen Bestätigung.
 */
export async function acknowledgeElsterPrivacyNoticeTx(
  tx: TxClient,
  actor: TenantContext,
  input: { readonly noticeSha256: string },
  state: ElsterPrivacyNoticeState = loadElsterPrivacyNotice(),
): Promise<{ readonly acknowledgedAt: string; readonly created: boolean }> {
  if (state.kind !== 'READY') throw new ActionError(state.message);
  if (input.noticeSha256 !== state.notice.sha256) {
    throw new ActionError(
      'Der Datenschutzhinweis wurde inzwischen geändert. Bitte die Seite neu laden und die aktuelle Fassung lesen.',
    );
  }
  const row = await insertElsterPrivacyAcknowledgement(tx, {
    tenantId: actor.tenantId,
    staffUserId: staffIdOf(actor),
    noticeSha256: state.notice.sha256,
  });
  if (row.created) {
    await audit(tx, actor, {
      action: ELSTER_PRIVACY_AUDIT_ACTION,
      resourceType: ELSTER_PRIVACY_RESOURCE_TYPE,
      resourceId: row.id,
      after: {
        noticeSha256: state.notice.sha256,
        acknowledgedAt: row.acknowledgedAt.toISOString(),
      },
    });
  }
  return { acknowledgedAt: row.acknowledgedAt.toISOString(), created: row.created };
}
