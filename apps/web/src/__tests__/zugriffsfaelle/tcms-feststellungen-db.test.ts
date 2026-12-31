// Fachkatalog: ACCESS-CLIENT-MODE-001, TCMS-AKTEUR-001
import { randomUUID } from 'node:crypto';
import { fall, formular, pruefeZugriff } from './pruefe';
import { GEHEIM, type Kanzlei } from './kanzlei';
import {
  erklaerungAction,
  feststellungErfassenAction,
  feststellungWeiterAction,
  massnahmeAnlegenAction,
  massnahmeErledigenAction,
  nachkontrolleAction,
  p153EntscheidenAction,
  vertraulichAction,
  verwerfenAblehnenAction,
  verwerfenBeantragenAction,
  verwerfenBestaetigenAction,
  wuerdigungAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/feststellungen/actions';

const FESTSTELLUNG = 'cmfeststellung00000000001';
const MASSNAHME = 'cmmassnahme00000000000001';
const begruendung = 'Entscheidung anhand der Unterlagen begründet.';

type Felder = Parameters<typeof formular>[0];
type Angaben = [mandantId: string, objektId: string, vorher: null, formData: FormData];

const mit = (felder: Felder = {}, objektId = FESTSTELLUNG) => ({
  dienst: true,
  angaben: (_k: Kanzlei, _v: unknown, mandantId: string): Angaben => [
    mandantId,
    objektId,
    null,
    formular(felder),
  ],
});

pruefeZugriff('tcms Feststellungen', [
  fall(feststellungErfassenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      null,
      formular({
        titel: `Feststellung ${GEHEIM}`,
        sachverhalt: 'Beleg fehlt in der Stichprobe.',
        quelle: 'STICHPROBE',
        quelleText: 'Stichprobe Dezember',
        klasse: 'HINWEIS',
        schwere: 'GERING',
        auswirkung: 'UNKLAR',
      }),
    ],
  }),
  fall(feststellungWeiterAction)(mit({ von: 'ERFASST' })),
  fall(p153EntscheidenAction)(mit({ entscheidung: 'KEINE_PFLICHT', begruendung })),
  fall(wuerdigungAction)(mit({ schwere: 'MITTEL', auswirkung: 'UNKLAR', bisher: 'a'.repeat(64) })),
  fall(erklaerungAction)(mit({ steuerart: 'Umsatzsteuer', land: 'DE', zeitraum: '2025' })),
  fall(massnahmeAnlegenAction)({
    dienst: true,
    fremderMandant: true,
    abweisung:
      /^(?:Kein Zugriff auf das Tax-CMS|Der gewählte Kontakt gehört nicht zu diesem Mandanten)\.$/,
    angaben: ({ vertraulich }, _v, mandantId) => [
      mandantId,
      FESTSTELLUNG,
      null,
      formular({
        beschreibung: 'Beleg nachreichen',
        verantwortlich: `MANDANT:${vertraulich.kontaktId}`,
        frist: '2027-01-31',
      }),
    ],
  }),
  fall(massnahmeErledigenAction)(mit({ nachweis: 'Beleg liegt vor.' }, MASSNAHME)),
  fall(nachkontrolleAction)(
    mit({ kontrolleId: 'cmkontrolle00000000000001', faelligAm: '2027-01-31' }),
  ),
  fall(verwerfenBeantragenAction)(mit({ begruendung })),
  fall(verwerfenBestaetigenAction)(mit({ antragId: randomUUID(), auswirkung: 'UNKLAR' })),
  fall(verwerfenAblehnenAction)(mit()),
  fall(vertraulichAction)(mit({ vertraulich: '1' })),
]);
