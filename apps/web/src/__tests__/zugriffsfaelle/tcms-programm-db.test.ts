// Fachkatalog: ACCESS-CLIENT-MODE-001, TCMS-AKTEUR-001
import { randomUUID } from 'node:crypto';
import type { Kanzlei } from './kanzlei';
import { fall, formular, pruefeZugriff } from './pruefe';
import {
  mandantImTcmsAnlegenAction,
  wirksamkeitszeitraumFortsetzenAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/actions';
import {
  abschnittSpeichernAction,
  freigabeAnfordernAction,
  reviewAbschliessenAction,
  reviewZurueckweisenAction,
  versionAnlegenAction,
  zurReviewAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/beschreibung/actions';
import { einrichtungSpeichernAction } from '@/app/staff/(protected)/clients/[id]/tcms/einrichtung/actions';
import { freigabeNeuadressierenAction } from '@/app/staff/(protected)/clients/[id]/tcms/kommunikation/actions';
import { kontaktRollenSetzenAction } from '@/app/staff/(protected)/clients/[id]/tcms/kontakte/actions';
import {
  landHinzufuegenAction,
  landStaendeSpeichernAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/laender/actions';
import {
  profilAendernAction,
  risikoAblehnenAction,
  risikoAufnehmenAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/profil/actions';
import { auditPruefenAction } from '@/app/staff/(protected)/tcms/audit/actions';
import { tcmsFixtures } from '../tcms-fixtures';

const ID = randomUUID();
const MERKMAL = 'a'.repeat(64);
const begruendung = 'Entscheidung anhand der Unterlagen begründet.';
/** Ohne Mandantenzugriff bzw. Kontakt des vertraulichen Mandanten am offenen. */
const FREMDER_KONTAKT =
  /^(?:Kein Zugriff auf das Tax-CMS|Der gewählte Kontakt gehört nicht zu diesem Mandanten)\.$/;

type Felder = Parameters<typeof formular>[0];
type Angaben = [mandantId: string, vorher: null, formData: FormData];

const mit = (felder: Felder = {}) => ({
  dienst: true,
  angaben: (_k: Kanzlei, _v: unknown, mandantId: string): Angaben => [
    mandantId,
    null,
    formular(felder),
  ],
});
/** Das Formular nennt den Kontakt des vertraulichen Mandanten. */
const mitKontakt = (felder: (kontaktId: string) => Felder) => ({
  dienst: true,
  fremderMandant: true,
  abweisung: FREMDER_KONTAKT,
  angaben: ({ vertraulich }: Kanzlei, _v: unknown, mandantId: string): Angaben => [
    mandantId,
    null,
    formular(felder(vertraulich.kontaktId)),
  ],
});
const schritt = (nr: number, daten: object): Felder => ({
  gesehen: '0',
  schritt: String(nr),
  ziel: 'speichern',
  daten: JSON.stringify(daten),
});
const KONTROLLE = {
  partei: 'KANZLEI',
  durchfuehrendId: null,
  vertretungId: null,
  gegenzeichnerId: null,
};

pruefeZugriff('tcms Programm', [
  fall(mandantImTcmsAnlegenAction)(mit()),
  fall(wirksamkeitszeitraumFortsetzenAction)(
    mit({ bisher: '2026-12-31', wirksamBis: '2027-12-31' }),
  ),
  fall(versionAnlegenAction)(mit()),
  fall(abschnittSpeichernAction)(
    mit({
      versionId: ID,
      key: 'kultur',
      struktur: JSON.stringify([{ typ: 'text' }]),
      text: ['Neuer Text'],
      bisher: MERKMAL,
    }),
  ),
  fall(zurReviewAction)(mit({ versionId: ID })),
  fall(reviewAbschliessenAction)(mit({ versionId: ID, abschnitteSha256: MERKMAL })),
  fall(reviewZurueckweisenAction)(mit({ versionId: ID, begruendung })),
  fall(freigabeAnfordernAction)(mitKontakt((empfaengerId) => ({ versionId: ID, empfaengerId }))),
  fall(freigabeNeuadressierenAction)(
    mitKontakt((empfaengerId) => ({ freigabeId: ID, empfaengerId })),
  ),
  fall(kontaktRollenSetzenAction)(
    mitKontakt((kontaktId) => ({ kontaktId, rollen: ['MITARBEITER'], funktion: '' })),
  ),
  fall(einrichtungSpeichernAction)({
    variante: 'Empfänger der Zielfreigabe',
    ...mitKontakt((empfaengerId) =>
      schritt(3, { ziele: [], freigabe: { anfordern: true, empfaengerId } }),
    ),
  }),
  fall(einrichtungSpeichernAction)({
    variante: 'Kontakt führt Kontrolle durch',
    ...mitKontakt((durchfuehrendId) =>
      schritt(5, {
        kontrollen: { 'K-EC-01': { ...KONTROLLE, partei: 'MANDANT', durchfuehrendId } },
      }),
    ),
  }),
  fall(einrichtungSpeichernAction)({
    variante: 'Kontakt zeichnet gegen',
    ...mitKontakt((gegenzeichnerId) =>
      schritt(5, { kontrollen: { 'K-EC-01': { ...KONTROLLE, gegenzeichnerId } } }),
    ),
    // Kein Kontakt des offenen Mandanten: gilt als Kanzleiperson ohne Zugriff.
    abweisung: undefined,
  }),
  fall(landHinzufuegenAction)(mit({ datenstand: '2026-12-01', land: 'FR' })),
  fall(landStaendeSpeichernAction)(
    mit({ datenstand: '2026-12-01', land: 'FR', gesehenerStandId: 'cmstand000000000000000001' }),
  ),
  fall(profilAendernAction)(
    mit({
      profilStandId: ID,
      profil: JSON.stringify(tcmsFixtures.profilTalwind().staende.at(-1)!.antworten),
      gueltigAb: '2026-12-01',
    }),
  ),
  fall(risikoAufnehmenAction)({
    ...mit({ code: 'EC-UST-05' }),
    // Das Tax-CMS verlangt zwei verschiedene Zuständige.
    vorbereiten: ({ owner, vertraulich, personen }) =>
      owner.clientResponsibility.updateMany({
        where: { clientId: vertraulich.id, role: 'HAUPTBEARBEITER' },
        data: { staffId: personen.leitung },
      }),
  }),
  fall(risikoAblehnenAction)(mit({ code: 'EC-UST-05', profilStandId: ID, begruendung })),
  // Kanzleiweit ohne Mandant: Die Leitung prüft die Hashkette.
  fall(auditPruefenAction)({
    dienst: true,
    berechtigt: 'leitung',
    angaben: () => [null, formular({})],
  }),
]);
