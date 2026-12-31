// Fachkatalog: ACCESS-CLIENT-MODE-001, CLIENT-OFFBOARDING-001
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { GET as ausgabeLaden } from '@/app/api/staff/mandate-expansion/export/route';
import {
  archiveOffboardingAction,
  finishOffboardingAction,
  prepareOffboardingAction,
} from '@/app/staff/(protected)/mandate-expansion/actions';
import type { StaffSession } from '@/server/auth/staff';
import { archiveOffboarding } from '@/server/mandate-expansion/artifacts';
import {
  handoverPreparationHash,
  offboardingSourceTx,
  prepareOffboardingTx,
} from '@/server/mandate-expansion/offboarding';
import { anfrage, dokument } from './bausteine';
import type { Kanzlei } from './kanzlei';
import { welt } from './welt';

const alsLeitung = <T>(k: Kanzlei, ruf: (tx: TxClient, sitzung: StaffSession) => Promise<T>) =>
  withTenantContext(
    { tenantId: k.tenantId, actorId: k.personen.leitung, actorType: 'STAFF' },
    (tx) => ruf(tx, k.sitzung('leitung')),
  );

/** Angaben des Formulars zum aktuellen Stand der Akte. */
async function angaben(k: Kanzlei) {
  // Eigener Mandant, weil der Abschluss das Mandat beendet. Ohne aktiven Kontakt, weil der
  // Widerruf seiner Portal-Sitzungen Redis verlangt.
  const { id: clientId, kontaktId } = await k.neuerMandant(true);
  await k.owner.clientContact.update({ where: { id: kontaktId }, data: { active: false } });
  const { fassungId } = await dokument(k, { clientId });
  const { hash } = await alsLeitung(k, (tx, sitzung) => offboardingSourceTx(tx, sitzung, clientId));
  return {
    clientId,
    expectedHash: hash,
    endDate: '2026-06-30',
    versionIds: [fassungId],
    sensitiveVersionIds: [],
    recipient: 'Beispiel KG, Marktplatz 1',
    handoverNote: 'Offene Fristen übernimmt die Beispiel KG.',
    retentionNote: 'Keine abweichende Aufbewahrung bekannt.',
  };
}

async function vorbereitet(k: Kanzlei) {
  const eingabe = await angaben(k);
  const id = await alsLeitung(k, (tx, sitzung) => prepareOffboardingTx(tx, sitzung, eingabe));
  const stand = await k.owner.mandateOffboarding.findUniqueOrThrow({
    where: { id },
    include: { documents: true },
  });
  return { id, expectedHash: handoverPreparationHash(stand) };
}

async function archiviert(k: Kanzlei) {
  const stand = await vorbereitet(k);
  welt.sitzung = k.sitzung('leitung');
  const [protokollId] = await archiveOffboarding(stand);
  return { ...stand, protokollId: protokollId! };
}

pruefeZugriff('Mandatsübergabe', [
  fall(prepareOffboardingAction)({
    vorbereiten: angaben,
    berechtigt: 'leitung',
    angaben: (_k, eingabe) => [null, formular({ ...eingabe, confirmed: 'on' })],
  }),
  fall(archiveOffboardingAction)({
    vorbereiten: vorbereitet,
    berechtigt: 'leitung',
    angaben: (_k, stand) => [null, formular(stand)],
  }),
  fall(finishOffboardingAction)({
    vorbereiten: archiviert,
    berechtigt: 'leitung',
    angaben: (_k, { id, expectedHash }) => [null, formular({ id, expectedHash, confirmed: 'on' })],
  }),
  fall(ausgabeLaden)({
    variante: 'mandate-expansion/export, Übergabeprotokoll',
    vorbereiten: archiviert,
    berechtigt: 'leitung',
    angaben: (_k, { protokollId }) => [
      anfrage(`/api/staff/mandate-expansion/export?artifactId=${protokollId}`),
    ],
    liest: liefertDatei,
  }),
]);
