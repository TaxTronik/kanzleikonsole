// =============================================================================
// Ausnahmen zu begrenzte-listen.test.ts: Abfragen mit fester Obergrenze, die ihre
// Gesamtzahl nicht selbst zählen und nicht selbst weiterblättern.
//
// Eine neue Liste gehört nicht hierher: Sie zählt, blättert oder liest eine Zeile
// mehr, als sie zeigt. Die Höchstzahl sinkt mit jeder entfallenen Ausnahme.
// =============================================================================

import { aus, type Ausnahme } from './mandantenzugriff.ausnahmen';

const COCKPIT = 'app/staff/(protected)/clients/[id]/_data.ts';

export const AUSNAHMEN: readonly Ausnahme[] = [
  {
    grund:
      'Die Anzeige nennt die Grenze, sobald sie erreicht ist („zeige die neuesten 50“, „Die 20 zuletzt erledigten …“). Offene Wiedervorlagen und Telefonzettel stehen ohne Grenze da.',
    einstiege: aus(COCKPIT, 'loadPhoneNotesBlockTx', 'loadRemindersBlockTx', 'loadRequestsBlockTx'),
  },
  {
    grund:
      'Der Aufrufer bestimmt die Grenze und erkennt weitere Einträge: Suche und „Mein Tag“ lesen eine Zeile mehr, der Arbeitskorb nennt seine Grenze von 100, die Auswahl der GwG-Belege sagt „die neuesten“ und die Suche darin „mehr als 50 Treffer“.',
    einstiege: [
      'app/api/staff/search/route.ts::GET',
      'server/dashboard/my-day.ts::loadMyDayCandidates',
      'server/gwg/evidence-documents.ts::findCleanGwgEvidenceDocumentsTx',
      'server/inbox/work-extension.ts::portalInboxWorkExtension',
    ],
  },
  {
    grund:
      'Der Aufrufer blättert: Das Kontrollbuch zählt je Quelle und lädt bis zur gewählten Seite; vollständig liest es Block um Block, bis einer nicht mehr voll ist. Die Zeitleiste lädt ältere Ereignisse über `before`.',
    einstiege: [
      'server/fristen/quellen/typen.ts::blockAbfrage',
      'server/fristen/quellen/typen.ts::seitenAbfrage',
      'server/timeline/records.ts::eventPage',
    ],
  },
  {
    grund:
      'Der Titel sagt, dass es ein Ausschnitt ist: „Letzte Aktivitäten“, „Neueste Benachrichtigungen“ (vollständig auf einer eigenen Seite), „Top-Mandanten“, die neuesten Nachrichten der RSS-Feeds.',
    einstiege: [
      'app/staff/(protected)/dashboard/widgets/tax-news.tsx::TaxNews',
      'app/staff/(protected)/reports/data.ts::loadBillingReports',
      'server/audit/client-scope.ts::recentVisibleAuditTx',
      'server/notifications/latest.ts::readLatestNotificationsTx',
    ],
  },
  {
    grund: 'Einzeln verlinkt sind bis zu 20 Vorgänge je Art; die Überschrift nennt die Gesamtzahl.',
    einstiege: ['server/staff/open-work.ts::items'],
  },
  {
    grund:
      'Keine Liste, sondern ein Stapel: Der nächste Aufruf nimmt den Rest auf, solange noch etwas offen ist.',
    einstiege: [
      'server/notifications/mark-read.ts::markSharedReadTx',
      'server/tcms/durchfuehrung/abgleich.ts::offeneVerknuepfungenTx',
      'server/tcms/durchfuehrung/abgleich.ts::vermissteVerknuepfungenTx',
      'server/tcms/portal/meldevorgang.ts::faelligeBeanspruchen',
    ],
  },
  {
    grund:
      'Keine Liste, sondern eine Prüfung: Das Fortsetzen eines Uploads braucht nur, ob es genau eine Fassung gibt. Der GwG-Freigabe fehlt jenseits der neuesten 1000 Läufe ein Nachweis; sie bleibt dann gesperrt.',
    einstiege: [
      'server/documents/resumable-upload.ts::loadResumableUpload',
      'server/gwg/screening-gate.ts::assertGwgScreeningReadyTx',
    ],
  },
];

/** Zahl der Einstiege oben. Sie darf nur sinken. */
export const HOECHSTZAHL = 21;
