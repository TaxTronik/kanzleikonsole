// Fachkatalog: ACCESS-CLIENT-MODE-001
import { createHash, randomUUID } from 'node:crypto';
import { fall, formular, liefertDatei, nenntDenMandanten, pruefeZugriff } from './pruefe';
import { getBucketForTier } from '@taxtronik/storage';
import { GET as anlageLaden } from '@/app/api/staff/payroll/[id]/attachments/[attachmentId]/route';
import {
  checkDatevGateAction,
  confirmPayrollNumbersAction,
  createPayrollAction,
  createPayrollExportAction,
  discardPayrollUploadAction,
  issueEmployeeInviteAction,
  loadPayrollEmployerContactsAction,
  recordImmediateRegistrationAction,
  reviewPayrollAction,
  saveEmployerDraftAction,
  uploadPayrollAction,
} from '@/app/staff/(protected)/payroll/actions';
import { PAYROLL_SCHEMA } from '@/server/payroll/definition';
import { anfrage, PDF, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

const TAG = 86_400_000;
const NOTIZ = 'Angaben vollständig geprüft.';
const STAND = { revision: '0' };
const pdfDatei = () => new File([PDF], 'nachweis.pdf', { type: 'application/pdf' });

/** Personalvorgang mit Revision 0; `geprueft`: beide Teile abgegeben und Kanzleiprüfung erledigt. */
async function vorgang(k: Kanzlei, geprueft = false, clientId = k.vertraulich.id) {
  const jetzt = new Date();
  const { tenantId } = k;
  const { id: intakeId } = await k.owner.payrollIntake.create({
    data: {
      tenantId,
      clientId,
      employeeLabel: clientId === k.offen.id ? 'Anna Muster' : `Anna ${GEHEIM}`,
      schemaSnapshot: PAYROLL_SCHEMA,
      expiresAt: new Date(jetzt.getTime() + 30 * TAG),
      createdByStaff: k.personen.zustaendig,
      ...(geprueft && {
        status: 'REVIEWED',
        employerConfirmedAt: jetzt,
        employeeSubmittedAt: jetzt,
        reviewedAt: jetzt,
        reviewedByStaff: k.personen.zustaendig,
      }),
    },
  });
  await k.owner.payrollEmployeeData.create({ data: { tenantId, intakeId } });
  await k.owner.payrollExternalTask.create({ data: { tenantId, intakeId } });
  await k.owner.payrollRevision.create({
    data: {
      tenantId,
      intakeId,
      revision: 0,
      snapshot: { schema: PAYROLL_SCHEMA, employer: {}, employee: {} },
      actorId: k.personen.zustaendig,
      actorType: 'STAFF',
    },
  });
  return { id: intakeId };
}

/** Je ein Vorgang beider Mandanten: Schritt 2 nennt den offenen mit der Anlage des vertraulichen. */
async function vorgaenge(k: Kanzlei, geprueft = false) {
  const { id: vertraulich } = await vorgang(k, geprueft);
  const { id: offen } = await vorgang(k, geprueft, k.offen.id);
  return { vertraulich, zu: (clientId: string) => (clientId === k.offen.id ? offen : vertraulich) };
}

/** Begonnene Kanzleianlage am vertraulichen Vorgang, deren Bytes im Object Store liegen. */
async function mitAnlage(k: Kanzlei, geprueft = false) {
  const v = await vorgaenge(k, geprueft);
  const storageBucket = getBucketForTier('NONE');
  const storageKey = `tenants/${k.tenantId}/none/${randomUUID()}.bin`;
  welt.objekte.set(`${storageBucket}/${storageKey}`, PDF);
  const { id: anlageId } = await k.owner.payrollAttachment.create({
    data: {
      tenantId: k.tenantId,
      intakeId: v.vertraulich,
      audience: 'STAFF',
      uploadedBy: k.personen.zustaendig,
      revision: 0,
      filename: `${GEHEIM}.pdf`,
      mimeType: 'application/pdf',
      storageBucket,
      storageKey,
      sha256: createHash('sha256').update(PDF).digest('hex'),
      sizeBytes: BigInt(PDF.byteLength),
    },
  });
  const abschliessen = () =>
    k.owner.payrollAttachment.update({ where: { id: anlageId }, data: { status: 'COMPLETE' } });
  return { ...v, anlageId, abschliessen };
}

/** Prüfexport, dessen Datei schon abgelegt, dessen Eintrag aber noch offen ist. */
async function offenerExport(k: Kanzlei) {
  const v = await mitAnlage(k, true);
  await k.owner.payrollExport.create({
    data: {
      tenantId: k.tenantId,
      intakeId: v.vertraulich,
      revision: 0,
      kind: 'PDF',
      status: 'PENDING',
      explanation: 'Prüfexport',
      attachmentId: v.anlageId,
      createdByStaff: k.personen.zustaendig,
    },
  });
  await v.abschliessen();
  return v;
}

pruefeZugriff('Lohn', [
  fall(loadPayrollEmployerContactsAction)({
    angaben: (_k, _v, clientId) => [clientId],
    liest: nenntDenMandanten,
  }),
  fall(createPayrollAction)({
    fremderMandant: true,
    abweisung: /Kein Zugriff auf diesen|ausgewählter Arbeitgeberkontakt erforderlich/,
    angaben: (k, _v, clientId) => [
      formular({
        clientId,
        contactId: k.vertraulich.kontaktId,
        label: 'Anna Muster',
        due: new Date(Date.now() + 5 * TAG).toISOString().slice(0, 10),
      }),
    ],
  }),
  fall(saveEmployerDraftAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [formular({ id, ...STAND, submit: '0', jobTitle: 'Buchhaltung' })],
  }),
  fall(issueEmployeeInviteAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [formular({ id })],
  }),
  fall(reviewPayrollAction)({
    vorbereiten: (k) => vorgang(k, true),
    angaben: (_k, { id }) => [formular({ id, ...STAND, decision: 'REVIEWED', note: NOTIZ })],
  }),
  fall(confirmPayrollNumbersAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [
      formular({
        id,
        ...STAND,
        advisorNumber: '1001',
        clientNumber: '10001',
        personnelNumber: '1',
        confirmed: 'on',
      }),
    ],
  }),
  fall(recordImmediateRegistrationAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [formular({ id, ...STAND, status: 'NOT_REQUIRED', evidence: NOTIZ })],
  }),
  fall(checkDatevGateAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [formular({ id })],
  }),
  fall(createPayrollExportAction)({
    vorbereiten: (k) => vorgang(k, true),
    angaben: (_k, { id }) => [formular({ id, kind: 'PDF' })],
  }),
  fall(createPayrollExportAction)({
    variante: 'fortgesetzter Export',
    vorbereiten: offenerExport,
    fremderMandant: true,
    abweisung: /Personalvorgang nicht verfügbar|Upload-ID gehört nicht zu diesem Prüfstand/,
    angaben: (_k, { zu, anlageId }, clientId) => [
      formular({ id: zu(clientId), kind: 'PDF', resumeId: anlageId }),
    ],
  }),
  fall(uploadPayrollAction)({
    vorbereiten: (k) => vorgang(k),
    angaben: (_k, { id }) => [formular({ id, file: pdfDatei() })],
  }),
  fall(uploadPayrollAction)({
    variante: 'fortgesetzter Upload',
    vorbereiten: (k) => mitAnlage(k),
    fremderMandant: true,
    abweisung: /Personalvorgang nicht verfügbar|Der begonnene Upload wurde verworfen/,
    angaben: (_k, { zu, anlageId }, clientId) => [
      formular({ id: zu(clientId), resumeId: anlageId, file: pdfDatei() }),
    ],
  }),
  fall(discardPayrollUploadAction)({
    vorbereiten: (k) => mitAnlage(k),
    fremderMandant: true,
    abweisung:
      /Personalvorgang nicht verfügbar|Der Upload ist abgeschlossen oder bereits verworfen/,
    angaben: (_k, { zu, anlageId }, clientId) => [
      formular({ id: zu(clientId), attachmentId: anlageId }),
    ],
  }),
  fall(anlageLaden)({
    variante: 'payroll/[id]/attachments/[attachmentId]',
    vorbereiten: async (k) => {
      const v = await mitAnlage(k);
      await v.abschliessen();
      return v;
    },
    fremderMandant: true,
    angaben: (_k, { zu, anlageId }, clientId) => {
      const id = zu(clientId);
      const ziel = `/api/staff/payroll/${id}/attachments/${anlageId}`;
      return [anfrage(ziel), pfad({ id, attachmentId: anlageId })];
    },
    liest: liefertDatei,
  }),
]);
