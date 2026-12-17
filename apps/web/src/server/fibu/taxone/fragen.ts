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
// Gelesen wird in einer kurzen Tenant-Transaktion mit dem Akteur der Seite
// (fibuTenantLesen), nur Threads des Mandanten der Seite.
// =============================================================================

import type { TaxoneSichten } from './sichten';
import { fibuTenantLesen, type FibuMandantSeite, type FibuPortalSeite } from '../seite';

type Fragenliste = TaxoneSichten['portalFragenLesen'];

interface Nachricht {
  authorType: 'STAFF' | 'CLIENT_CONTACT';
  body: string;
  createdAt: Date;
}

function braucht(liste: Fragenliste): string[] {
  return liste.items
    .filter(
      (frage) => frage.text === '' || (frage.answer !== undefined && frage.answer.text === ''),
    )
    .map((frage) => frage.id)
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}

/** Fragenliste mit den Texten aus dem Postfach (siehe Kopf). */
export async function fragenMitTexten(
  seite: FibuPortalSeite | FibuMandantSeite,
  liste: Fragenliste,
): Promise<Fragenliste> {
  const ids = braucht(liste);
  if (ids.length === 0) return liste;
  const tenantId = seite.session.user.tenantId;
  const threads = await fibuTenantLesen(seite, (tx) =>
    tx.portalInboxThread.findMany({
      where: { tenantId, clientId: seite.mandantId, id: { in: ids } },
      select: {
        id: true,
        messages: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { authorType: true, body: true, createdAt: true },
        },
      },
    }),
  );
  const je = new Map<string, Nachricht[]>(threads.map((t) => [t.id, t.messages]));
  return {
    ...liste,
    items: liste.items.map((frage) => {
      const nachrichten = je.get(frage.id);
      if (!nachrichten) return frage;
      const erste = nachrichten.find((n) => n.authorType === 'CLIENT_CONTACT');
      const antwort = [...nachrichten].reverse().find((n) => n.authorType === 'STAFF');
      return {
        ...frage,
        text: frage.text === '' && erste ? erste.body : frage.text,
        ...(frage.answer && frage.answer.text === '' && antwort
          ? {
              answer: {
                ...frage.answer,
                text: antwort.body,
                at: frage.answer.at || antwort.createdAt.toISOString(),
              },
            }
          : {}),
      };
    }),
  };
}
