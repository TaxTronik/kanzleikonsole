import 'server-only';

// =============================================================================
// Belege für den Ursprungsbeleg eines Anlageguts (C2)
// Fachkatalog: FIBU-NACHWEIS-001 (Konsole, ungeprüfter Entwurf)
//
// fibu nennt am Anlagegut nur die Dokument-ID; Titel und Ablage gehören der Konsole
// (`belege/dokumente.ts`). Geladen werden die neuesten Belege, ältere findet die Suche
// im Formular. Der gespeicherte Ursprungsbeleg bekommt seinen Titel auch dann, wenn er
// nicht zu den geladenen gehört.
// =============================================================================

import { ENDPUNKTE } from '@taxtronik/fibu-contract';
import { fibuLesen, fibuTenantLesen, type FibuMandantSeite } from '@/server/fibu/seite';
import { dokumentZurIdTx, type KonsoleDokument } from '../belege/dokumente';
import { belegtitelLesen } from '../buchungen/[batchId]/belegtitel';
import type { Belegvorrat } from './anlage-form';

/** Ursprungsbeleg in der Ablage der Konsole; `null`: keiner oder nicht (mehr) da. */
export async function ursprungsbelegLesen(
  seite: FibuMandantSeite,
  dokumentId: string | null,
): Promise<KonsoleDokument | null> {
  if (dokumentId === null) return null;
  const bezug = { tenantId: seite.session.user.tenantId, mandantId: seite.mandantId };
  return fibuTenantLesen(seite, (tx) => dokumentZurIdTx(tx, bezug, dokumentId));
}

export async function belegvorratLesen(
  seite: FibuMandantSeite,
  ursprungsbelegId: string | null,
): Promise<Belegvorrat | null> {
  const belege = await fibuLesen(seite, ENDPUNKTE.belegeLesen);
  if (!belege.ok) return null;
  const documents = belege.daten.documents.map((document) => ({
    beleg: document.beleg,
    documentType: document.documentType,
    logicalReference: document.logicalReference,
    allocations: document.allocations,
  }));
  const [titel, ursprung] = await Promise.all([
    belegtitelLesen(
      seite,
      documents.map((document) => document.beleg),
    ),
    ursprungsbelegLesen(seite, ursprungsbelegId),
  ]);
  return {
    documents,
    total: belege.daten.total ?? documents.length,
    titel:
      ursprungsbelegId !== null && ursprung !== null
        ? { ...titel, [ursprungsbelegId.toLowerCase()]: ursprung.titel }
        : titel,
  };
}
