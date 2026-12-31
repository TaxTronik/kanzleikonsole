// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001, FIBU-NACHWEIS-001
import type { Prisma } from '@prisma/client';
import { fall, formular, nenntDenMandanten, pruefeZugriff } from './pruefe';
import { dokument } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';
import { belegeSuchenAction } from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/belege';
import {
  auszugshinweisErledigenAction,
  belegErledigenAction,
  belegErneutUebergebenAction,
} from '@/app/staff/(protected)/fibu/actions';

type Stand = Prisma.FibuDocumentReferenceUncheckedUpdateInput;

const angenommen = (): Stand => ({ fibuAngenommenAm: new Date() });
const auszugMitHinweis = (): Stand => ({
  ...angenommen(),
  uebergabeZweck: 'KONTOAUSZUG',
  uebergabeHinweis: 'Konto ohne lesbare IBAN',
});
const abgelehnt = (k: Kanzlei): Stand => ({
  uebergabeGrund: 'TAXONE_ABGELEHNT',
  uebergabeVersuche: 1,
  uebergabeVersuchtAm: new Date(),
  releasedAt: new Date(),
  releasedBy: k.personen.zustaendig,
  releaseReason: 'NICHT_ANGENOMMEN',
});

/** Beleg des vertraulichen Mandanten, an fibu gebunden, mit dem Stand seiner Übergabe. */
const bindung = (stand: (k: Kanzlei) => Stand) => async (k: Kanzlei) => {
  const { id: documentId, fassungId } = await dokument(k, { classification: 'GOBD_INVOICE' });
  const { sha256 } = await k.owner.documentVersion.findUniqueOrThrow({ where: { id: fassungId } });
  const person = k.personen.zustaendig;
  const { id } = await k.owner.fibuDocumentReference.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      documentId,
      documentVersionId: fassungId,
      sha256,
      fibuSubject: 'BELEG',
      fibuBelegZweck: 'FIBU_BELEG',
      vonArt: 'KANZLEI',
      vonId: person,
      createdBy: person,
    },
  });
  await k.owner.fibuDocumentReference.update({ where: { id }, data: stand(k) });
  return { id };
};

pruefeZugriff('fibu Belege', [
  fall(belegeSuchenAction)({
    vorbereiten: async (k) => {
      await bindung(angenommen)(k);
      welt.http = () => Response.json({ ok: true, daten: { documents: [] } });
    },
    angaben: (_k, _v, mandantId) => [mandantId, { suche: GEHEIM }],
    liest: nenntDenMandanten,
  }),
  fall(belegErneutUebergebenAction)({
    vorbereiten: bindung(abgelehnt),
    fremderMandant: true,
    angaben: (_k, { id }, mandantId) => [mandantId, null, formular({ bindungId: id })],
    abweisung: /^Kein Zugriff auf die Finanzbuchführung\.$|^Dieser Beleg hat inzwischen/,
  }),
  fall(belegErledigenAction)({
    vorbereiten: bindung(abgelehnt),
    fremderMandant: true,
    angaben: (_k, { id }, mandantId) => [mandantId, null, formular({ bindungId: id })],
    abweisung: /^Kein Zugriff auf die Finanzbuchführung\.$|^Dieser Beleg hat inzwischen/,
  }),
  fall(auszugshinweisErledigenAction)({
    vorbereiten: bindung(auszugMitHinweis),
    fremderMandant: true,
    angaben: (_k, { id }, mandantId) => [mandantId, null, formular({ bindungId: id })],
    abweisung: /^Kein Zugriff auf die Finanzbuchführung\.$|^Dieser Beleg hat inzwischen/,
  }),
]);
