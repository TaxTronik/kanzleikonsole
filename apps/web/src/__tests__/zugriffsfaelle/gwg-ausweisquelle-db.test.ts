// Fachkatalog: ACCESS-CLIENT-MODE-001
import { fall, liefertDatei, pruefeZugriff } from './pruefe';
import { GET as ausweisquelle } from '@/app/api/staff/gwg/identity-source/route';
import { anfrage, dokument } from './bausteine';
import type { Kanzlei } from './kanzlei';

/** Prüfung und Ausweisdatei je eines Mandanten. */
const quelle = async (k: Kanzlei, pruefungVon: string, dateiVon: string) => ({
  checkId: (await k.owner.gwgCheck.findFirstOrThrow({ where: { clientId: pruefungVon } })).id,
  documentId: (await dokument(k, { clientId: dateiVon, classification: 'GWG_EVIDENCE' })).id,
});
const abruf = (v: Awaited<ReturnType<typeof quelle>>, clientId: string) =>
  anfrage(`/api/staff/gwg/identity-source?${new URLSearchParams({ clientId, ...v })}`);

pruefeZugriff('GwG-Ausweisquelle', [
  fall(ausweisquelle)({
    variante: 'gwg/identity-source',
    vorbereiten: (k) => quelle(k, k.vertraulich.id, k.vertraulich.id),
    fremderMandant: true,
    angaben: (_k, v, clientId) => [abruf(v, clientId)],
    liest: liefertDatei,
  }),
  fall(ausweisquelle)({
    variante: 'gwg/identity-source, Datei eines anderen Mandanten',
    vorbereiten: (k) => quelle(k, k.offen.id, k.vertraulich.id),
    vorGegenprobe: async (k, v) => {
      v.documentId = (await quelle(k, k.offen.id, k.offen.id)).documentId;
    },
    angaben: (k, v) => [abruf(v, k.offen.id)],
    liest: liefertDatei,
  }),
]);
