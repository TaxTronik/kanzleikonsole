// Fachkatalog: ACCESS-CLIENT-MODE-001, FIBU-AKTEUR-001, FIBU-ELSTER-USTVA-001, ELSTER-PRIVACY-NOTICE-001
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { fall, pruefeZugriff } from './pruefe';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import {
  legeElsterUebermittlungAn,
  protokolliereElsterErgebnis,
} from '@taxtronik/db/elster-uebermittlung';
import type { StepUpAction } from '@/lib/step-up-catalog';
import { noticeSha256 } from '@/server/elster/privacy-notice';
import type { Kanzlei } from './kanzlei';
import {
  elsterRueckmeldungNachholenAction,
  elsterUebermittelnAction,
  pruefvermerkSetzenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/abgaben';
import {
  abgabeAnfordernAction,
  exportAnfordernAction,
  pruefungAnfordernAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/auswertungen';
import {
  prueferfreigabeErteilenAction,
  prueferfreigabeWiderrufenAction,
} from '@/app/staff/(protected)/clients/[id]/fibu/_aktionen/prueferzugang';

const HINWEIS = 'Datenschutzhinweis (Platzhalter der Tests)';
const ablage = mkdtempSync(join(tmpdir(), 'zugriff-elster-'));
const hinweisDatei = join(ablage, 'hinweis.txt');
writeFileSync(hinweisDatei, HINWEIS);
afterAll(() => rmSync(ablage, { recursive: true }));
process.env.ELSTER_PRIVACY_NOTICE_FILE = hinweisDatei;
process.env.ELSTER_BRIDGE_URL = 'http://eric-bridge:8085';
process.env.ELSTER_BRIDGE_TOKEN = randomBytes(32).toString('base64url');

const STEUERNUMMER = '9198011310010';
const ZEITRAUM = { periodFrom: '2026-01-01', periodTo: '2026-12-31' };

/** Auch `fremd` hat sich erneut angemeldet; daran darf die Abweisung nicht liegen. */
const erneutAngemeldet = (aktion: StepUpAction) => ({
  vorbereiten: (k: Kanzlei) => k.erneutAngemeldet('fremd', aktion),
  vorGegenprobe: (k: Kanzlei) => k.erneutAngemeldet('zustaendig', aktion),
});

async function steuerverbindung(k: Kanzlei): Promise<string> {
  const wo = { tenantId: k.tenantId, clientId: k.vertraulich.id };
  const vorhanden = await k.owner.clientTaxRegistration.findFirst({ where: wo });
  if (vorhanden) return vorhanden.id;
  const { id } = await k.owner.clientTaxRegistration.create({
    data: {
      ...wo,
      label: 'Umsatzsteuer',
      stateCode: 'BY',
      numberElster: STEUERNUMMER,
      taxOfficeCode: '9198',
      isPrimary: true,
    },
  });
  return id;
}

/** Steuerdaten, Rechnungsstellerdaten und die Kenntnisnahme beider Personen. */
async function elsterBereit(k: Kanzlei): Promise<void> {
  await steuerverbindung(k);
  await k.owner.tenantSetting.create({
    data: {
      tenantId: k.tenantId,
      key: 'invoicing.seller',
      value: {
        name: 'Beispiel GmbH',
        street: 'Musterweg 1',
        postalCode: '12345',
        city: 'Musterstadt',
        countryIso: 'DE',
        email: 'kanzlei@example.test',
      },
    },
  });
  await k.owner.elsterPrivacyAcknowledgement.createMany({
    data: [k.personen.fremd, k.personen.zustaendig].map((staffUserId) => ({
      tenantId: k.tenantId,
      staffUserId,
      noticeSha256: noticeSha256(HINWEIS),
    })),
  });
  await k.erneutAngemeldet('fremd', 'FIBU_ELSTER_SUBMIT');
}

/** Protokollierte Prüfung, deren Ergebnis fibu noch nicht kennt. */
async function offeneRueckmeldung(k: Kanzlei) {
  const { tenantId, vertraulich, personen } = k;
  const taxRegistrationId = await steuerverbindung(k);
  const bezug = { tenantId, clientId: vertraulich.id };
  const abgabe = randomUUID();
  const ctx = { tenantId, actorId: personen.zustaendig, actorType: 'STAFF' as const };
  return withTenantContext(ctx, async (tx) => {
    const zeile = await legeElsterUebermittlungAn(tx, async () => undefined, {
      ...bezug,
      taxRegistrationId,
      taxNumberSnapshot: STEUERNUMMER,
      mode: 'VALIDATE',
      testmerker: null,
      fibuVorgangId: randomUUID(),
      fibuAbgabeId: abgabe,
      fibuSnapshotId: abgabe,
      anmeldungsart: 'VAT_ADVANCE',
      zeitraum: '2026-11',
      payloadSha256: 'c'.repeat(64),
      requestedBy: personen.zustaendig,
    });
    await protokolliereElsterErgebnis(tx, async () => undefined, {
      ...bezug,
      uebermittlungId: zeile.id,
      status: 'VALIDATED',
      returnCode: 0,
      meldung: null,
      transferKennung: null,
      akteur: { art: 'STAFF', id: personen.zustaendig },
    });
    return zeile;
  });
}

pruefeZugriff('fibu Abgaben, Auswertungen und Prüferzugang', [
  fall(abgabeAnfordernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { returnType: 'VAT_ADVANCE', period: '2026-11' }],
  }),
  fall(exportAnfordernAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_EXPORT'),
    angaben: (_k, _v, mandantId) => [mandantId, { exportType: 'GOBD_Z3', ...ZEITRAUM }],
  }),
  fall(pruefungAnfordernAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { auditMode: 'QUICK', ...ZEITRAUM }],
  }),
  fall(pruefvermerkSetzenAction)({
    dienst: true,
    angaben: (_k, _v, mandantId) => [mandantId, { abgabeId: randomUUID() }],
  }),
  fall(elsterUebermittelnAction)({
    dienst: true,
    vorbereiten: elsterBereit,
    vorGegenprobe: (k) => k.erneutAngemeldet('zustaendig', 'FIBU_ELSTER_SUBMIT'),
    angaben: (_k, _v, mandantId) => [mandantId, { abgabeId: randomUUID(), mode: 'VALIDATE' }],
  }),
  fall(elsterRueckmeldungNachholenAction)({
    dienst: true,
    fremderMandant: true,
    vorbereiten: offeneRueckmeldung,
    angaben: (_k, { id }, mandantId) => [mandantId, { uebermittlungId: id }],
  }),
  fall(prueferfreigabeErteilenAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_AUDITOR_GRANT'),
    angaben: (_k, _v, mandantId) => [
      mandantId,
      {
        auditorEmail: `pruefung-${randomUUID()}@example.test`,
        auditorName: 'Erika Musterfrau',
        scopeKind: 'PERIOD',
        ...ZEITRAUM,
        taxScopes: ['VAT_ANNUAL'],
        validFrom: '2026-12-01',
        validUntil: '2027-03-31',
        reason: 'Umsatzsteuer-Sonderprüfung',
      },
    ],
  }),
  fall(prueferfreigabeWiderrufenAction)({
    dienst: true,
    ...erneutAngemeldet('FIBU_AUDITOR_GRANT'),
    angaben: (_k, _v, mandantId) => [
      mandantId,
      { grantId: randomUUID(), widerruf: { reason: 'Prüfung ist abgeschlossen.' } },
    ],
  }),
]);
