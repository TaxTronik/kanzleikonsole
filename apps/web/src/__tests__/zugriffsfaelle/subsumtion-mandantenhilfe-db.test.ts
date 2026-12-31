// Fachkatalog: ACCESS-CLIENT-MODE-001
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { fall, formular, liefertDatei, pruefeZugriff } from './pruefe';
import {
  archiveAction,
  reimportAction,
  reviewAction,
  saveAction,
} from '@/app/staff/(protected)/client-assistance/actions';
import { GET as fassungLaden } from '@/app/api/staff/client-assistance/[id]/route';
import { DOCX_MIME } from '@/server/client-assistance/snapshot';
import { anfrage, dokument, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

const VERFAHREN = {
  kind: 'PROCEDURE',
  'answer.effectiveFrom': '2026-01-01',
  'answer.organization': `Buchführung ${GEHEIM}`,
};
const BEWIRTUNG = {
  kind: 'BEWIRTUNG',
  'answer.date': '2026-01-15',
  'answer.place': 'Gasthaus Muster',
  'answer.host': 'Max Muster',
  'answer.participants': `Erika ${GEHEIM}`,
  'answer.occasion': 'Projektbesprechung',
  'answer.amount': '100,00',
};
const EINGEREICHT = { intent: 'submit', confirmed: 'on' };

/** Vorgang in Fassung 1, über die Action selbst angelegt: So stimmt auch sein Nachweis. */
const vorgang = async (k: Kanzlei, clientId: string, werte: Record<string, string>) => {
  welt.sitzung = k.sitzung('zustaendig');
  const ergebnis = await saveAction(null, formular({ clientId, ...werte }));
  expect(ergebnis).toMatchObject({ ok: true });
  return (ergebnis as { id: string }).id;
};
const entwurf = (k: Kanzlei) => vorgang(k, k.vertraulich.id, VERFAHREN);
const eingereicht = (k: Kanzlei) => vorgang(k, k.vertraulich.id, { ...VERFAHREN, ...EINGEREICHT });

/** Word-Datei; `dokument()` aus bausteine.ts legt nur PDF an, der Dateityp ist fest. */
const wordDatei = async ({ owner, tenantId, vertraulich, personen }: Kanzlei) => {
  const { versions } = await owner.document.create({
    data: {
      tenantId,
      clientId: vertraulich.id,
      title: `Verfahren ${GEHEIM}`,
      classification: 'GENERAL',
      mimeType: DOCX_MIME,
      versions: {
        create: {
          versionNo: 1,
          storageBucket: 'general',
          storageKey: `tenants/${tenantId}/none/${randomUUID()}`,
          sha256: createHash('sha256').update(randomUUID()).digest(),
          sizeBytes: 1n,
          scanStatus: 'CLEAN',
          scanCompletedAt: new Date(),
          mimeType: DOCX_MIME,
          createdById: personen.zustaendig,
        },
      },
    },
    select: { versions: { select: { id: true } } },
  });
  return versions[0]!.id;
};

const laden = (id: string, clientId: string) => {
  const suche = new URLSearchParams({
    clientId,
    kind: 'BEWIRTUNG',
    revision: '1',
    format: 'original',
  });
  return [anfrage(`/api/staff/client-assistance/${id}?${suche}`), pfad({ id })] as const;
};

pruefeZugriff('Mandantenhilfe', [
  // Die Route meldet jeden Fehler als 403, auch falsche Angaben; deshalb zählt der Wortlaut.
  fall(fassungLaden)({
    variante: 'client-assistance/[id]',
    vorbereiten: async (k) => {
      const { fassungId } = await dokument(k);
      return vorgang(k, k.vertraulich.id, {
        ...BEWIRTUNG,
        ...EINGEREICHT,
        sourceVersionId: fassungId,
      });
    },
    fremderMandant: true,
    angaben: (_k, id, clientId) => [...laden(id, clientId)],
    abweisung: async (antwort) => {
      const { status } = antwort as Response;
      const { error } = (await (antwort as Response).json()) as { error: string };
      expect(status).toBe(403);
      expect(error).toMatch(/^Kein Zugriff|^Für diese Fassung liegt kein vollständiger/);
    },
    liest: liefertDatei,
  }),
  fall(saveAction)({
    variante: 'neuer Vorgang',
    angaben: (_k, _v, clientId) => [null, formular({ clientId, ...VERFAHREN })],
  }),
  fall(saveAction)({
    variante: 'bestehender Vorgang',
    vorbereiten: entwurf,
    fremderMandant: true,
    angaben: (_k, id, clientId) => [
      null,
      formular({ id, clientId, revision: '1', ...VERFAHREN, 'answer.storage': 'Archiv' }),
    ],
  }),
  fall(saveAction)({
    variante: 'Originalbeleg eines anderen Mandanten',
    vorbereiten: (k) => dokument(k),
    fremderMandant: true,
    angaben: (_k, { fassungId }, clientId) => [
      null,
      formular({ clientId, ...BEWIRTUNG, sourceVersionId: fassungId }),
    ],
  }),
  fall(reviewAction)({
    vorbereiten: eingereicht,
    fremderMandant: true,
    abweisung: /Kein Zugriff|Vorgang nicht zur Prüfung verfügbar/,
    angaben: (_k, id, clientId) => [
      formular({
        id,
        clientId,
        kind: 'PROCEDURE',
        revision: '1',
        confirmed: 'on',
        decision: 'REVIEWED',
        note: 'Geprüft',
      }),
    ],
  }),
  fall(archiveAction)({
    vorbereiten: eingereicht,
    fremderMandant: true,
    abweisung: /Kein Zugriff|Für diese Fassung liegt kein vollständiger Ausgabesnapshot vor/,
    angaben: (_k, id, clientId) => [
      formular({ id, clientId, kind: 'PROCEDURE', revision: '1', format: 'pdf' }),
    ],
  }),
  fall(reimportAction)({
    variante: 'Vorgang eines anderen Mandanten',
    vorbereiten: async (k) => ({ id: await eingereicht(k), documentVersionId: await wordDatei(k) }),
    fremderMandant: true,
    abweisung: /Kein Zugriff|Vorgang wurde geändert/,
    angaben: (_k, ids, clientId) => [
      formular({ ...ids, clientId, kind: 'PROCEDURE', revision: '1', confirmed: 'on' }),
    ],
  }),
  fall(reimportAction)({
    variante: 'Word-Datei eines anderen Mandanten',
    vorbereiten: async (k) => ({
      vertraulich: await eingereicht(k),
      offen: await vorgang(k, k.offen.id, { ...VERFAHREN, ...EINGEREICHT }),
      documentVersionId: await wordDatei(k),
    }),
    fremderMandant: true,
    abweisung: /Kein Zugriff|Eine geprüfte Word-Datei desselben Mandanten/,
    angaben: (k, { vertraulich, offen, documentVersionId }, clientId) => [
      formular({
        id: clientId === k.offen.id ? offen : vertraulich,
        clientId,
        documentVersionId,
        kind: 'PROCEDURE',
        revision: '1',
        confirmed: 'on',
      }),
    ],
  }),
]);
