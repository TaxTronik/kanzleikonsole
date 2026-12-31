// Fachkatalog: ACCESS-CLIENT-MODE-001, TCMS-AKTEUR-001, TCMS-NACHWEIS-001
import { createHash, randomUUID } from 'node:crypto';
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import { anfrage, dokument, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';
import { GET as anlageAbrufen } from '@/app/api/staff/clients/[id]/tcms/ereignisse/anlage/route';
import {
  ereignisAbschliessenAction,
  ereignisErfassenAction,
  ereignisInPruefungNehmenAction,
  ereignisVerwerfenAblehnenAction,
  ereignisVerwerfenBeantragenAction,
  ereignisVerwerfenBestaetigenAction,
  folgeErledigenAction,
  folgeHinzufuegenAction,
  folgenAnlegenAction,
  folgeVerwerfenAction,
  ungeklaerteAnlageFreigebenAction,
  ungeklaerteAnlageZuordnenAction,
} from '@/app/staff/(protected)/clients/[id]/tcms/ereignisse/actions';

const EREIGNIS = 'cmereignis000000000000001';
const FOLGE = 'cmfolge000000000000000001';
const SHA256 = createHash('sha256').update(PDF).digest();
const begruendung = 'Entscheidung anhand der Unterlagen begründet.';

type Felder = Parameters<typeof formular>[0];
type AmEreignis = [mandantId: string, ereignisId: string, vorher: null, formData: FormData];
type AnFolge = [mandantId: string, ereignisId: string, folgeId: string, null, FormData];

const mit = (felder: Felder = {}) => ({
  dienst: true,
  angaben: (_k: Kanzlei, _v: unknown, mandantId: string): AmEreignis => [
    mandantId,
    EREIGNIS,
    null,
    formular(felder),
  ],
});
const anFolge = (felder: Felder = {}) => ({
  dienst: true,
  angaben: (_k: Kanzlei, _v: unknown, mandantId: string): AnFolge => [
    mandantId,
    EREIGNIS,
    FOLGE,
    null,
    formular(felder),
  ],
});

/** Anlage einer Portal-Meldung; `antwort` ist die des Dienstes zu ihrem Dokument. */
async function anlage(k: Kanzlei, antwort: (dokumentId: string) => object) {
  const { id: documentId, fassungId } = await dokument(k);
  welt.http = () => Response.json({ ok: true, daten: antwort(documentId) });
  return k.owner.tcmsDocumentReference.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      documentId,
      documentVersionId: fassungId,
      sha256: SHA256,
      tcmsSubject: 'EVENT',
      createdBy: k.vertraulich.kontaktId,
    },
  });
}
const verweis = (dokumentId: string) => ({
  dokumentId,
  dateiname: `Beleg ${GEHEIM}.pdf`,
  mime: 'application/pdf',
  groesse: PDF.byteLength,
  sha256: SHA256.toString('hex'),
});

pruefeZugriff('tcms Ereignisse', [
  fall(ereignisErfassenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [
      mandantId,
      null,
      formular({
        typ: 'SONST',
        quelle: 'MANUELL',
        titel: `Ereignis ${GEHEIM}`,
        beschreibung: 'Neues Lager im Ausland',
        datum: '2026-12-01',
      }),
    ],
  }),
  fall(ereignisInPruefungNehmenAction)(mit()),
  fall(folgeHinzufuegenAction)(mit({ art: 'HINWEIS', ziel: '', text: 'Hinweis an den Betrieb' })),
  fall(folgenAnlegenAction)({
    dienst: true,
    fremderMandant: true,
    abweisung:
      /^(?:Kein Zugriff auf das Tax-CMS|Der gewählte Kontakt gehört nicht zu diesem Mandanten)\.$/,
    angaben: ({ vertraulich }, _v, mandantId) => [
      mandantId,
      EREIGNIS,
      null,
      formular({ folge: [FOLGE], [`zustaendig_${FOLGE}`]: `M:${vertraulich.kontaktId}` }),
    ],
  }),
  fall(folgeErledigenAction)(anFolge()),
  fall(folgeVerwerfenAction)(anFolge({ begruendung })),
  fall(ereignisAbschliessenAction)(mit()),
  fall(ereignisVerwerfenBeantragenAction)(mit({ begruendung })),
  fall(ereignisVerwerfenAblehnenAction)(mit()),
  fall(ereignisVerwerfenBestaetigenAction)({
    // Mit der Bestätigung gibt die Konsole die Anlagen des Ereignisses frei.
    vorbereiten: async (k) => {
      const { id } = await anlage(k, () => ({
        id: EREIGNIS,
        nummer: 'E-2026-0001',
        status: 'VERWORFEN',
      }));
      await k.owner.tcmsDocumentReference.update({
        where: { id },
        data: { tcmsEventId: EREIGNIS },
      });
    },
    angaben: (_k, _v, mandantId) => [
      mandantId,
      EREIGNIS,
      null,
      formular({ antragId: randomUUID() }),
    ],
  }),
  fall(ungeklaerteAnlageZuordnenAction)({
    berechtigt: 'leitung',
    vorbereiten: (k) => anlage(k, verweis),
    angaben: (_k, { id }, mandantId) => [mandantId, id, null, formular({ ereignisId: EREIGNIS })],
  }),
  fall(ungeklaerteAnlageFreigebenAction)({
    berechtigt: 'leitung',
    vorbereiten: (k) => anlage(k, (dokumentId) => ({ dokumentId, anlagen: [] })),
    angaben: (_k, { id }, mandantId) => [mandantId, id, null, formular({ begruendung })],
  }),
  fall(anlageAbrufen)({
    variante: 'tcms/ereignisse/anlage',
    vorbereiten: (k) => anlage(k, verweis),
    angaben: (_k, _v, id) => [
      anfrage(
        `/api/staff/clients/${id}/tcms/ereignisse/anlage?e=${EREIGNIS}&h=${SHA256.toString('hex')}`,
      ),
      pfad({ id }),
    ],
    liest: liefertDatei,
  }),
]);
