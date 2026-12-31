// Fachkatalog: ACCESS-CLIENT-MODE-001
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { fall, pruefeZugriff } from './pruefe';
import {
  addBeraterNormAction,
  katalogKuratierungAction,
  kuratiereKatalogNormAction,
  pushDefinitionAction,
  removeBeraterNormAction,
  resolveNormAction,
  resolveNormByZitatAction,
  reviewKatalogBegriffAction,
  searchNormAction,
  setNormVerworfenAction,
} from '@/app/staff/(protected)/clients/[id]/subsumtion/norm-actions';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

vi.stubEnv('RISK_LAYER_URL', 'http://signal-engine:8000');
vi.stubEnv('RISK_LAYER_TOKEN', 'synthetisch-'.repeat(4));

const ZITAT = '§ 8 KStG';
const NORM = { zitat: ZITAT, id: 'norm:KStG:8', titel: 'Ermittlung', verworfen: false };

/** Markierung mit einem Vorschlag der Engine und einer eigenen Norm. */
const markierung = async ({ owner, tenantId, vertraulich, personen }: Kanzlei) => {
  const { id: analysisId } = await owner.riskAnalysis.create({
    data: {
      tenantId,
      clientId: vertraulich.id,
      title: `Ausschüttung ${GEHEIM}`,
      sourceText: 'Verdeckte Gewinnausschüttung.',
      textHash: 'a'.repeat(64),
      katalogVersion: 'test',
      engineVersion: 'test',
      createdById: personen.zustaendig,
    },
  });
  const { id: markingId } = await owner.riskMarking.create({
    data: {
      tenantId,
      analysisId,
      start: 0,
      end: 28,
      matchedText: 'Verdeckte Gewinnausschüttung',
      herkunft: 'WOERTLICH',
      begriffId: 'begriff:vga',
      begriff: 'Verdeckte Gewinnausschüttung',
      normAnker: [ZITAT],
      normRefs: [
        { ...NORM, quelle: 'ENGINE' },
        { ...NORM, quelle: 'BERATER' },
      ],
    },
  });
  return { analysisId, markingId };
};

/** Antwort der Engine auf genau einen Pfad; jeder andere Aufruf scheitert. */
const antwortet = (pfad: string, antwort: object) => {
  welt.http = (url) =>
    new URL(url).pathname === pfad ? Response.json(antwort) : new Response(null, { status: 404 });
};
const engine = (pfad: string, antwort: object) => async () => antwortet(pfad, antwort);
const markierungMitEngine = (pfad: string, antwort: object) => (k: Kanzlei) => {
  antwortet(pfad, antwort);
  return markierung(k);
};
/** Gefundene Normen merkt sich der Prozess; je Fall eine eigene Kennung. */
const normgraph = async () => {
  const id = `norm:Test:${randomUUID()}`;
  welt.http = (url) =>
    Response.json(
      new URL(url).pathname === '/v1/normgraph/suche'
        ? { treffer: [{ ...NORM, id }] }
        : { gefunden: true, titel: NORM.titel, text: 'Gesetzestext' },
    );
  return id;
};
const enthaelt = (erwartet: object) => (antwort: unknown) => {
  expect(antwort).toMatchObject(erwartet);
};

pruefeZugriff('Subsumtion: Normen und Katalog', [
  fall(resolveNormAction)({
    vorbereiten: normgraph,
    angaben: (_k, normId, clientId) => [{ clientId, normId }],
    liest: enthaelt({ norm: { gefunden: true, text: 'Gesetzestext' } }),
  }),
  fall(resolveNormByZitatAction)({
    vorbereiten: normgraph,
    angaben: (_k, _v, clientId) => [{ clientId, zitat: ZITAT }],
    liest: enthaelt({ norm: { gefunden: true }, matchedZitat: ZITAT }),
  }),
  fall(searchNormAction)({
    vorbereiten: normgraph,
    angaben: (_k, _v, clientId) => [{ clientId, query: ZITAT }],
    liest: enthaelt({ hits: [{ zitat: ZITAT }] }),
  }),
  fall(katalogKuratierungAction)({
    vorbereiten: engine('/v1/katalog/kuratierung', { verworfen: [NORM.id], ergaenzt: [] }),
    angaben: (_k, _v, clientId) => [{ clientId, katalogId: 'begriff:vga' }],
    liest: enthaelt({ verworfen: [NORM.id] }),
  }),
  fall(reviewKatalogBegriffAction)({
    vorbereiten: engine('/v1/katalog/review', {
      ok: true,
      alter_status: 'entwurf',
      neuer_status: 'geprüft',
    }),
    angaben: (_k, _v, clientId) => [{ clientId, katalogId: 'begriff:vga', status: 'geprüft' }],
  }),
  fall(addBeraterNormAction)({
    vorbereiten: markierung,
    angaben: (_k, { markingId }) => [{ markingId, zitat: '§ 27 KStG' }],
  }),
  fall(setNormVerworfenAction)({
    vorbereiten: markierung,
    angaben: (_k, { markingId }) => [{ markingId, index: 0, zitat: ZITAT, verworfen: true }],
  }),
  fall(removeBeraterNormAction)({
    vorbereiten: markierung,
    angaben: (_k, { markingId }) => [{ markingId, index: 1, zitat: ZITAT }],
  }),
  fall(kuratiereKatalogNormAction)({
    vorbereiten: markierungMitEngine('/v1/katalog/norm_kuratieren', { ok: true }),
    angaben: (_k, { markingId }) => [
      { markingId, norm: NORM.id, aktion: 'verwerfen', scope: 'geteilt' },
    ],
  }),
  fall(pushDefinitionAction)({
    vorbereiten: markierungMitEngine('/v1/katalog/definiere', {
      begriffId: 'begriff:neu',
      scope: 'geteilt',
    }),
    fremderMandant: true,
    angaben: (_k, ids, clientId) => [
      { ...ids, clientId, begriff: 'Gewinnausschüttung', definition: 'Vermögensminderung' },
    ],
  }),
]);
