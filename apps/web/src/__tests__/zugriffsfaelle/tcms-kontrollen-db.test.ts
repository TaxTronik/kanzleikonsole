// Fachkatalog: ACCESS-CLIENT-MODE-001, TCMS-AKTEUR-001
import { randomUUID } from 'node:crypto';
import type { Kanzlei } from './kanzlei';
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  frequenzAbweichungAufhebenAction,
  frequenzAbweichungBeantragenAction,
  frequenzAbweichungEntscheidenAction,
  kontrolleDesignBeurteilenAction,
  verantwortlicheAendernAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/kontrollen/actions';
import {
  risikenFreigabeSchrittAction,
  risikoakzeptanzAnfordernAction,
  risikoBewertungBestaetigenAction,
  risikoNeuBewertenAction,
  risikoZurueckweisenAction,
  uebersteuerungBeantragenAction,
  uebersteuerungEntscheidenAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/risiken/actions';

const KONTROLLE = { kontrolleId: randomUUID(), standId: randomUUID() };
const RISIKO = { risikoId: randomUUID(), standId: randomUUID() };
const begruendung = 'Beurteilung anhand der Unterlagen begründet.';
/** Ohne Mandantenzugriff bzw. Kontakt des vertraulichen Mandanten am offenen. */
const FREMDER_KONTAKT =
  /^(?:Kein Zugriff auf das Tax-CMS|Der gewählte Kontakt gehört nicht zu diesem Mandanten)\.$/;

type Felder = Parameters<typeof formular>[0];
type Angaben = [mandantId: string, vorher: null, formData: FormData];

const mit = (felder: Felder) => ({
  dienst: true,
  angaben: (_k: Kanzlei, _v: unknown, mandantId: string): Angaben => [
    mandantId,
    null,
    formular(felder),
  ],
});

const zweiterKontakt = ({ owner, tenantId, vertraulich }: Kanzlei) =>
  owner.clientContact.create({
    data: {
      tenantId,
      clientId: vertraulich.id,
      fullName: 'Max Mustermann',
      email: `kontakt-${randomUUID()}@example.test`,
    },
  });

pruefeZugriff('tcms Kontrollen und Risiken', [
  fall(kontrolleDesignBeurteilenAction)(mit({ ...KONTROLLE, design: 'ANGEMESSEN', begruendung })),
  fall(frequenzAbweichungBeantragenAction)(mit({ ...KONTROLLE, turnus: 'JAEHRLICH', begruendung })),
  fall(frequenzAbweichungEntscheidenAction)(
    mit({
      ...KONTROLLE,
      entscheidung: 'FREIGEBEN',
      mindestTurnus: 'JAEHRLICH',
      mindestAnlass: 'false',
    }),
  ),
  fall(frequenzAbweichungAufhebenAction)(mit({ ...KONTROLLE, begruendung })),
  fall(verantwortlicheAendernAction)({
    variante: 'durchführender Kontakt',
    dienst: true,
    fremderMandant: true,
    abweisung: FREMDER_KONTAKT,
    vorbereiten: zweiterKontakt,
    angaben: ({ vertraulich, offen }, { id }, mandantId) => [
      mandantId,
      null,
      formular({
        ...KONTROLLE,
        partei: 'MANDANT',
        durchfuehrendId: vertraulich.kontaktId,
        vertretungId: mandantId === offen.id ? offen.kontaktId : id,
      }),
    ],
  }),
  fall(verantwortlicheAendernAction)({
    variante: 'vertretender Kontakt',
    dienst: true,
    fremderMandant: true,
    abweisung: FREMDER_KONTAKT,
    vorbereiten: zweiterKontakt,
    angaben: ({ vertraulich, offen }, { id }, mandantId) => [
      mandantId,
      null,
      formular({
        ...KONTROLLE,
        partei: 'MANDANT',
        durchfuehrendId: mandantId === offen.id ? offen.kontaktId : vertraulich.kontaktId,
        vertretungId: id,
      }),
    ],
  }),
  fall(risikoNeuBewertenAction)(
    mit({ ...RISIKO, s: 'M', w: 'MOEGLICH', r: '2', gt: 'FP', begruendung }),
  ),
  fall(risikoBewertungBestaetigenAction)(mit({ ...RISIKO, begruendung })),
  fall(uebersteuerungBeantragenAction)(
    mit({ risikoId: RISIKO.risikoId, sicht: 'DESIGN', klasse: 'HOCH', begruendung }),
  ),
  fall(uebersteuerungEntscheidenAction)(
    mit({ uebersteuerungId: randomUUID(), entscheidung: 'FREIGEBEN' }),
  ),
  fall(risikenFreigabeSchrittAction)({
    variante: 'einreichen',
    ...mit({ schritt: 'einreichen', risikoIds: [RISIKO.risikoId] }),
  }),
  fall(risikenFreigabeSchrittAction)({
    variante: 'freigeben',
    ...mit({
      schritt: 'freigeben',
      risikoIds: [RISIKO.risikoId],
      [`stand_${RISIKO.risikoId}`]: RISIKO.standId,
    }),
  }),
  fall(risikoZurueckweisenAction)(mit({ risikoId: RISIKO.risikoId, begruendung })),
  fall(risikoakzeptanzAnfordernAction)({
    dienst: true,
    fremderMandant: true,
    abweisung: FREMDER_KONTAKT,
    angaben: ({ vertraulich }, _v, mandantId) => [
      mandantId,
      null,
      formular({ risikoId: RISIKO.risikoId, empfaengerId: vertraulich.kontaktId, begruendung }),
    ],
  }),
]);
