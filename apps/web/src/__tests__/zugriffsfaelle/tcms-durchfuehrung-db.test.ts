// Fachkatalog: ACCESS-CLIENT-MODE-001, TCMS-AKTEUR-001, TCMS-NACHWEIS-001
import { createHash, randomUUID } from 'node:crypto';
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import { anfrage, dokument, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';
import { GET as nachweisAbrufen } from '@/app/api/staff/clients/[id]/tcms/nachweise/[nachweisId]/route';
import {
  durchfuehrungBeginnenAction,
  durchfuehrungGegenzeichnenAction,
  durchfuehrungSpeichernAction,
  durchfuehrungZurueckweisenAction,
  entfallenAblehnenAction,
  entfallenBeantragenAction,
  entfallenFreigebenAction,
  nachtragAnlegenAction,
  nachweisAuswaehlenAction,
  nachweisEntfernenAction,
  nachweisHochladenAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/durchfuehrungen/[did]/actions';
import { tcmsFixtures } from '../tcms-fixtures';

const DURCHFUEHRUNG = 'cmdurchfuehrung0000000001';
const NACHWEIS = 'cmnachweis000000000000001';
const MERKMAL = 'a'.repeat(64);
const SHA256 = createHash('sha256').update(PDF).digest();
const begruendung = 'Entscheidung anhand der Unterlagen begründet.';

type Felder = Parameters<typeof formular>[0];
type Angaben = [mandantId: string, durchfuehrungId: string, vorher: null, formData: FormData];

const angaben = (felder: Felder) => (_k: Kanzlei, _v: unknown, mandantId: string) =>
  [mandantId, DURCHFUEHRUNG, null, formular(felder)] satisfies Angaben;
const mit = (felder: Felder = {}) => ({ dienst: true, angaben: angaben(felder) });

const nachweis = (dokumentId: string) => ({
  id: randomUUID().replaceAll('-', ''),
  dokumentId,
  dateiname: `Beleg ${GEHEIM}.pdf`,
  mime: 'application/pdf',
  groesse: PDF.byteLength,
  sha256: SHA256.toString('hex'),
  gesperrt: false,
  hochgeladenVon: 'cmperson',
  hochgeladenAm: '2026-12-01T08:00:00.000Z',
});
/** Der Dienst zeigt die Durchführung und nimmt jeden Nachweis an. */
const nimmtNachweisAn = (dokumentId: string): void => {
  welt.http = (_url, init) =>
    init?.method === 'POST'
      ? Response.json(
          { ok: true, daten: { durchfuehrungId: DURCHFUEHRUNG, nachweis: nachweis(dokumentId) } },
          { status: 201 },
        )
      : Response.json({ ok: true, daten: tcmsFixtures.durchfuehrungFaellig() });
};

pruefeZugriff('tcms Durchführungen', [
  fall(durchfuehrungBeginnenAction)(mit()),
  fall(durchfuehrungSpeichernAction)(mit({ bisher: MERKMAL })),
  fall(durchfuehrungZurueckweisenAction)(mit({ begruendung })),
  fall(durchfuehrungGegenzeichnenAction)(mit({ bisher: MERKMAL })),
  fall(entfallenBeantragenAction)(mit({ begruendung })),
  fall(entfallenFreigebenAction)(mit({ antrag: MERKMAL })),
  fall(entfallenAblehnenAction)(mit({ begruendung })),
  fall(nachtragAnlegenAction)(mit({ begruendung })),
  fall(nachweisHochladenAction)({
    vorbereiten: async () => nimmtNachweisAn('00000000-0000-4000-8000-000000000001'),
    angaben: angaben({ datei: new File([PDF], 'Beleg.pdf', { type: 'application/pdf' }) }),
  }),
  fall(nachweisAuswaehlenAction)({
    fremderMandant: true,
    // Ohne Mandantenzugriff bzw. Dokument des vertraulichen Mandanten am offenen.
    abweisung:
      /^(?:Kein Zugriff auf das Tax-CMS\.$|Dieses Dokument kann nicht als Nachweis verwendet werden\.)/,
    vorbereiten: async (k) => {
      const { id } = await dokument(k);
      nimmtNachweisAn(id);
      return id;
    },
    angaben: (k, dokumentId, mandantId) => angaben({ dokumentId })(k, null, mandantId),
  }),
  fall(nachweisEntfernenAction)({
    // Nach der Antwort des Dienstes endet die Löschsperre des Dokuments.
    vorbereiten: async (k) => {
      const { id: documentId, fassungId } = await dokument(k);
      await k.owner.tcmsDocumentReference.create({
        data: {
          tenantId: k.tenantId,
          clientId: k.vertraulich.id,
          documentId,
          documentVersionId: fassungId,
          sha256: SHA256,
          tcmsSubject: 'EXECUTION',
          tcmsExecutionId: DURCHFUEHRUNG,
          tcmsEvidenceId: NACHWEIS,
          createdBy: k.personen.zustaendig,
        },
      });
      welt.http = () =>
        Response.json({
          ok: true,
          daten: { durchfuehrungId: DURCHFUEHRUNG, nachweisId: NACHWEIS },
        });
    },
    angaben: angaben({ nachweisId: NACHWEIS }),
  }),
  fall(nachweisAbrufen)({
    variante: 'tcms/nachweise/[nachweisId]',
    vorbereiten: async (k) => {
      const { id } = await dokument(k);
      welt.http = () =>
        Response.json({
          ok: true,
          daten: { durchfuehrungId: DURCHFUEHRUNG, nachweis: nachweis(id) },
        });
    },
    angaben: (_k, _v, id) => [
      anfrage(`/api/staff/clients/${id}/tcms/nachweise/${NACHWEIS}`),
      pfad({ id, nachweisId: NACHWEIS }),
    ],
    liest: liefertDatei,
  }),
]);
