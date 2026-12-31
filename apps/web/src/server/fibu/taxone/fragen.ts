import 'server-only';

// =============================================================================
// Texte der taxone-Fragen aus dem Portal-Postfach der Konsole (F6, ADR 0016
// Punkt 2 und 4).
// Fachkatalog: FIBU-PORTAL-001
//
// fibu hält zu einer Frage nur die Referenz (Thread, Belegbezug, Vermerk
// „beantwortet“, „gesehen“, Rücknahme); Frage- und Antworttext stehen im
// Portal-Postfach der Konsole. Mit `referenzPostfach` liefert fibu sie leer
// („die Konsole ergänzt sie aus ihrem Postfach“, fibu
// packages/service/src/taxone/store/fragen.ts). Diese Stelle ergänzt sie:
//
//   - Schlüssel ist die ID der Frage = ID des Threads (fibu
//     `fibu_question_reference.thread_id`). Das setzt voraus, dass der Worker
//     (Abholung NACHRICHT, Bezug FRAGE) den Thread unter dieser ID anlegt.
//   - Frage: erste Nachricht der Kontaktperson; Antwort: letzte Nachricht der
//     Kanzlei, aber nur, wenn fibu die Frage als beantwortet führt (ob eine
//     Frage beantwortet ist, entscheidet fibu, nicht das Postfach).
//   - Was fibu schon mit Text liefert, bleibt unverändert.
//   - Vermerkt fibu eine Antwort, deren Nachricht im Thread fehlt, steht die Frage
//     als offen da: Die Kanzlei sendet die Antwort erneut (antwortNichtGespeichert).
//   - Ohne lesbaren Thread (Recht für Mandantenpost fehlt, Nachrichtenfach aus, kein
//     Verlauf) hätte die Ansicht aus @taxone/ui nur leere Texte, ein ungültiges Datum
//     und ein Antwortfeld, dessen Antwort die Konsole abweist. Solche Fragen stehen in
//     `ohneVerlauf` mit dem Grund; im Portal bleibt eine offene mit festem Text in
//     der Liste, damit die Mandantin sie zurücknehmen kann.
// Gelesen wird in einer kurzen Tenant-Transaktion mit dem Akteur der Seite
// (fibuTenantLesen), nur Threads des Mandanten der Seite.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { hasStaffPermission } from '@/server/auth/rbac';
import { readPortalFeaturesTx } from '@/server/settings/portal-features';
import type { TaxoneSichten } from './sichten';
import { fibuTenantLesen, type FibuMandantSeite, type FibuPortalSeite } from '../seitenabruf';

type Fragenliste = TaxoneSichten['portalFragenLesen'];
type Frage = Fragenliste['items'][number];

export interface FragenOhneVerlaufDaten {
  readonly hinweis: string;
  readonly fragen: readonly Frage[];
}

export interface FragenAnsicht {
  /** Fragen, die sich mit Text zeigen lassen. */
  readonly liste: Fragenliste;
  /** Übrige Fragen mit dem Grund; `null`, wenn es keine gibt. */
  readonly ohneVerlauf: FragenOhneVerlaufDaten | null;
}

/** Texte, wenn der Verlauf nicht lesbar ist: zu Fragen im Hinweis und zu einer in der Liste. */
interface Texte {
  readonly hinweis: string;
  /** Statt des Fragetexts; nur im Portal, dort bleibt „Zurücknehmen“ an der Frage. */
  readonly frage?: string;
}

const KANZLEI_OHNE_RECHT: Texte = {
  hinweis:
    'Text und Antworten der folgenden Fragen stehen im Postfach. Dafür fehlt Ihnen das Recht für Mandantenpost.',
};
const KANZLEI_OHNE_VERLAUF: Texte = {
  hinweis:
    'Zu den folgenden Fragen gibt es keinen Verlauf im Postfach, der Text ist nicht gespeichert. Die Mandantin kann eine offene Frage zurücknehmen und neu stellen.',
};
const PORTAL_FACH_AUS: Texte = {
  hinweis:
    'Die Antworten auf die folgenden Fragen stehen im Nachrichtenfach. Ihre Kanzlei hat es zurzeit ausgeschaltet.',
  frage:
    'Der Text dieser Frage steht im Nachrichtenfach. Ihre Kanzlei hat es zurzeit ausgeschaltet.',
};
const PORTAL_OHNE_VERLAUF: Texte = {
  hinweis:
    'Zu den folgenden Fragen ist kein Text gespeichert. Bitte wenden Sie sich an Ihre Kanzlei.',
  frage:
    'Zu dieser Frage ist kein Text gespeichert, Ihre Kanzlei kann sie nicht lesen. Bitte nehmen Sie sie zurück und stellen Sie sie neu.',
};

interface Nachricht {
  authorType: 'STAFF' | 'CLIENT_CONTACT';
  body: string;
  createdAt: Date;
}

function brauchtText(frage: Frage): boolean {
  return frage.text === '' || (frage.answer !== undefined && frage.answer.text === '');
}

/** Frage mit den Texten ihres Threads; ohne Nachricht der Kanzlei keine Antwort. */
function mitVerlauf(frage: Frage, nachrichten: readonly Nachricht[]): Frage {
  const erste = nachrichten.find((n) => n.authorType === 'CLIENT_CONTACT');
  const antwort = [...nachrichten].reverse().find((n) => n.authorType === 'STAFF');
  const { answer, ...rest } = frage;
  const text = frage.text === '' && erste ? erste.body : frage.text;
  if (!answer) return { ...rest, text };
  if (answer.text !== '') return { ...rest, text, answer };
  if (!antwort) return { ...rest, text };
  return {
    ...rest,
    text,
    answer: {
      ...answer,
      text: antwort.body,
      at: answer.at || antwort.createdAt.toISOString(),
    },
  };
}

async function texteOhneVerlauf(
  tx: TxClient,
  seite: FibuPortalSeite | FibuMandantSeite,
): Promise<Texte> {
  if (seite.art === 'PORTAL') {
    const { clientInbox } = await readPortalFeaturesTx(tx, seite.session.user.tenantId);
    return clientInbox ? PORTAL_OHNE_VERLAUF : PORTAL_FACH_AUS;
  }
  return hasStaffPermission(seite.session, 'PORTAL_INBOX_MANAGE')
    ? KANZLEI_OHNE_VERLAUF
    : KANZLEI_OHNE_RECHT;
}

/** Fragenliste mit den Texten aus dem Postfach (siehe Kopf). */
export async function fragenMitTexten(
  seite: FibuPortalSeite | FibuMandantSeite,
  liste: Fragenliste,
): Promise<FragenAnsicht> {
  const ids = liste.items
    .filter(brauchtText)
    .map((frage) => frage.id)
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return { liste, ohneVerlauf: null };
  const tenantId = seite.session.user.tenantId;
  const { zeilen, texte } = await fibuTenantLesen(seite, async (tx) => ({
    // Je Vorgang nur, was mitVerlauf braucht: die erste Nachricht der Mandantin und die letzte der
    // Kanzlei. Ein Kontakt schreibt Nachrichten ohne Mengengrenze (docs/adr/0027).
    zeilen: await tx.$queryRaw<Array<Nachricht & { threadId: string }>>`
      SELECT DISTINCT ON (thread_id, author_type)
             thread_id AS "threadId", author_type::text AS "authorType", body,
             created_at AS "createdAt"
        FROM portal_inbox_message
       WHERE tenant_id = ${tenantId}::uuid AND client_id = ${seite.mandantId}::uuid
         AND thread_id = ANY (${ids}::uuid[])
       ORDER BY thread_id, author_type,
             CASE WHEN author_type = 'STAFF' THEN created_at END DESC, created_at, id`,
    texte: await texteOhneVerlauf(tx, seite),
  }));
  const je = new Map<string, Nachricht[]>();
  for (const { threadId, ...nachricht } of zeilen) {
    je.set(threadId, [...(je.get(threadId) ?? []), nachricht]);
  }
  const items: Frage[] = [];
  const fragen: Frage[] = [];
  for (const frage of liste.items) {
    const nachrichten = je.get(frage.id);
    if (!brauchtText(frage)) items.push(frage);
    else if (nachrichten) items.push(mitVerlauf(frage, nachrichten));
    else if (texte.frage && !frage.answer) items.push({ ...frage, text: texte.frage });
    else fragen.push(frage);
  }
  return {
    liste: { ...liste, items },
    ohneVerlauf: fragen.length > 0 ? { hinweis: texte.hinweis, fragen } : null,
  };
}
