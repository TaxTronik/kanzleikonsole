import 'server-only';

// =============================================================================
// Hilfen der Prüferansicht (F6, ADR 0016): Filter aus der Adresse und Namen
// aus der Konsole.
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfter Entwurf)
//
// Was ein Prüfer sieht, entscheidet allein fibu anhand der Freigabe (`pfg`).
// Die Konsole ergänzt nur Namen, die fibu nicht hält: den Namen des Mandanten
// der Freigabe und Titel der Dokumente, die fibu für diese Freigabe gerade
// liefert (auch Ausgangsrechnungen, die fibu unter eigener Dokument-ID führt).
// Gelesen wird jeweils nur für IDs aus der geprüften Seite bzw. der Antwort des
// Dienstes, im Tenant und beim Mandanten der Freigabe (`fibuTenantLesen`,
// Akteur STAFF mit der ID des Prüferkontos), und nur über die Funktionen für
// Prüferkonten (server/fibu/pruefer-konsole.ts): Zugriff auf Mandanten hat ein
// Prüferkonto nicht.
// =============================================================================

import { notFound } from 'next/navigation';
import { PrueferJournalQuerySchema } from '@taxtronik/fibu-contract';
import {
  dokumenteJeReferenz,
  type DokumentReferenz,
  type GebundenesDokument,
} from '@/app/staff/(protected)/clients/[id]/fibu/belege/dokumente';
import { prueferBindungenTx, prueferMandantenTx } from '@/server/fibu/pruefer-konsole';
import { fibuTenantLesen, type FibuPrueferSeite } from '@/server/fibu/seite';

export type Suchparameter = Record<string, string | string[] | undefined>;

/**
 * Zeitraumfilter innerhalb der Freigabe (Berliner Kalendertage, Vertrag).
 * Typalias statt Interface: passt so zu `DienstQuery` (Indexsignatur).
 */
export type Zeitraumfilter = {
  von?: string;
  bis?: string;
};

const FELDER = PrueferJournalQuerySchema.shape;

/** Ein Feld der Adresse, nur wenn es dem Schema des Vertrags genügt; sonst entfällt es. */
function feld(params: Suchparameter, name: 'von' | 'bis' | 'seite'): string | undefined {
  const wert = params[name];
  if (typeof wert !== 'string' || wert === '') return undefined;
  return FELDER[name].safeParse(wert).success ? wert : undefined;
}

/** `von`/`bis` aus der Adresse (Konten). */
export function zeitraumAus(params: Suchparameter): Zeitraumfilter {
  const von = feld(params, 'von');
  const bis = feld(params, 'bis');
  return { ...(von ? { von } : {}), ...(bis ? { bis } : {}) };
}

/** `seite` aus der Adresse (Exporte; sie kennen keinen Zeitraumfilter). */
export function seiteAus(params: Suchparameter): { seite?: string } {
  const seite = feld(params, 'seite');
  return seite ? { seite } : {};
}

/** `von`/`bis`/`seite` aus der Adresse (Journal, Kontoblatt, Belege). */
export function seitenAbfrageAus(params: Suchparameter): Zeitraumfilter & { seite?: string } {
  return { ...zeitraumAus(params), ...seiteAus(params) };
}

function freigabeVon(seite: FibuPrueferSeite) {
  if (seite.freigabe === null) throw new Error('Prüferseite ohne Freigabe');
  return seite.freigabe;
}

/**
 * Name des Mandanten der Freigabe. Den Mandanten kennt die Seite aus der
 * eigenen Freigabeliste in fibu (server/fibu/seite.ts); ist er inzwischen
 * anonymisiert oder nicht mehr im Tenant, gibt es keine Anzeige (404).
 */
export async function mandantDerFreigabe(seite: FibuPrueferSeite): Promise<string> {
  const { mandantId } = freigabeVon(seite);
  const name = (await mandantenNamen(seite, [mandantId])).get(mandantId);
  if (name === undefined) notFound();
  return name;
}

/** Namen der Mandanten der eigenen Freigaben (Liste ohne Freigabe). */
export async function mandantenNamen(
  seite: FibuPrueferSeite,
  mandantIds: readonly string[],
): Promise<Map<string, string>> {
  if (mandantIds.length === 0) return new Map();
  return fibuTenantLesen(seite, (tx) => prueferMandantenTx(tx, mandantIds));
}

/**
 * Dokumente der Konsole zu Referenzen, die fibu für diese Freigabe liefert, je
 * `referenzSchluessel`: nur mit offener Bindung an genau diese Referenz, beim
 * Mandanten der Freigabe im Tenant, nicht gelöscht. Lohnunterlagen fehlen.
 */
export async function gebundeneDokumente(
  seite: FibuPrueferSeite,
  referenzen: readonly DokumentReferenz[],
): Promise<Map<string, GebundenesDokument>> {
  const { mandantId } = freigabeVon(seite);
  return fibuTenantLesen(seite, (tx) =>
    dokumenteJeReferenz(referenzen, (dokumentIds, abholungIds) =>
      prueferBindungenTx(tx, mandantId, dokumentIds, abholungIds),
    ),
  );
}
