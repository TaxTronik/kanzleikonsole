// =============================================================================
// Ausnahmen zu mandantenzugriff-authz.test.ts (ACCESS-CLIENT-MODE-001).
//
// Eine neue Action gehört nicht hierher, sondern prüft den Mandantenzugriff. Der
// Test meldet auch Einträge, die nicht mehr nötig sind.
// =============================================================================

export interface Ausnahme {
  grund: string;
  /** `<Datei>::<Funktion>` */
  einstiege: readonly string[];
}

/** IDs `<Datei>::<Name>` mehrerer Funktionen einer Datei. */
export const aus = (datei: string, ...namen: string[]): string[] =>
  namen.map((n) => `${datei}::${n}`);

/** Mit Mandantenbezug (Regel 2 des Tests), ohne den Zugriff einer Person zu prüfen. */
export const OHNE_PRUEFUNG: readonly Ausnahme[] = [
  {
    grund:
      'Aufrufer ist der n8n-Dienst der Kanzlei, keine Person: `authenticateN8nCallback` prüft Callback-Token und Scope und liefert den Tenant.',
    einstiege: [
      'app/api/integrations/n8n/v1/expiring-gwg-checks/route.ts::GET',
      'app/api/integrations/n8n/v1/overdue-requests/route.ts::GET',
      'app/api/integrations/n8n/v1/request-detail/[id]/route.ts::GET',
      'app/api/integrations/n8n/v1/request-inbound/route.ts::POST',
      'app/api/integrations/n8n/v1/research-result/route.ts::POST',
    ],
  },
  {
    grund:
      'Alter n8n-Callback, nur auf ausdrückliche Freigabe: `verifyN8nSignature` prüft HMAC, Zeitstempel und Nonce, der Tenant steht in der signierten Anfrage. Aufrufer ist der Dienst, keine Person.',
    einstiege: [
      'app/api/n8n/expiring-gwg-checks/route.ts::GET',
      'app/api/n8n/overdue-requests/route.ts::GET',
      'app/api/n8n/request-detail/[id]/route.ts::GET',
      'app/api/n8n/request-inbound/route.ts::POST',
      'app/api/n8n/research-result/route.ts::POST',
    ],
  },
  {
    grund:
      'Kalender-Abo ohne Sitzung: `verifyIcalToken` prüft den signierten Token und liefert Tenant und Kontakt; die Termine hängen am Mandanten dieses Kontakts.',
    einstiege: ['app/api/portal/ical/[token]/route.ts::GET'],
  },
  {
    grund:
      'Öffentlicher GwG-Fragebogen ohne Sitzung: Der Magic-Link-Token (Hash, Ablauf, Status) bestimmt Einladung und Mandant; `clientId` kommt nie aus der Eingabe.',
    einstiege: aus(
      'app/gwg-onboarding/actions.ts',
      'discardOnboardingUploadAction',
      'loadOnboardingIdentitySourceAction',
      'saveOnboardingDraftAction',
      'submitOnboardingAction',
      'uploadIdImageAction',
    ),
  },
  {
    grund:
      'Öffentlicher Signaturablauf ohne Sitzung: Der Token (Hash, Ablauf, Status) bestimmt die Vollmacht, dazu Ratenbegrenzung und Einmalcode.',
    einstiege: [
      'app/poa/sign/document/route.ts::GET',
      ...aus(
        'app/staff/(protected)/poa/sign-actions.ts',
        'loadPoaForSigning',
        'requestSigningOtpAction',
        'signPoaAction',
      ),
    ],
  },
  {
    grund:
      'Prüferkonto ohne Mandantenrolle: `fibuPrueferSeite` bindet Sitzung, Freigabe und Mandant; ausgeliefert wird nur das in der Freigabe genannte Dokument.',
    einstiege: [
      'app/staff/pruefer/[grantId]/belege/[dokumentId]/route.ts::GET',
      'app/staff/pruefer/[grantId]/exporte/[exportId]/route.ts::GET',
    ],
  },
  {
    grund:
      'Verfahrensdokumentation der Kanzlei: nennt nur Anzahlen über alle Mandanten; die Route lässt nur ADMIN/PARTNER zu (`isStaffAdmin`).',
    einstiege: ['app/api/staff/admin/verfahrensdoku/route.ts::GET'],
  },
  {
    grund:
      'Eigene und kanzleiweite Hinweise. Den Mandantenzugriff prüft je Hinweis die RLS-Policy über `app.notification_staff_can_access_client`.',
    einstiege: [
      'app/api/staff/notifications/count/route.ts::GET',
      'app/api/staff/notifications/recent/route.ts::GET',
      ...aus(
        'server/notifications/actions.ts',
        'markAllNotificationsReadAction',
        'markNotificationReadAction',
        'markNotificationReadByIdAction',
      ),
    ],
  },
  {
    grund:
      'Wissensanhänge gelten kanzleiweit und gehören keinem Mandanten; Entwürfe findet nur, wer sie hochgeladen hat (`uploadedBy`, `draftToken`).',
    einstiege: [
      'app/api/staff/knowledge/attachments/[id]/route.ts::GET',
      'app/api/staff/knowledge/attachments/route.ts::POST',
      ...aus(
        'app/staff/(protected)/knowledge/actions.ts',
        'createArticleAction',
        'updateArticleAction',
      ),
    ],
  },
  {
    grund:
      'Nachrichten ohne Zuordnung haben keinen Mandanten: `INBOUND_MAIL_MANAGE` ist verlangt. Ist ein Anhang einem nicht zugänglichen Mandanten zugeordnet, blendet die RLS-Policy `inbound_message_access` die ganze Nachricht aus.',
    einstiege: ['app/api/staff/mailbox/attachments/[id]/route.ts::GET'],
  },
  {
    grund:
      'Eigene Anzeigeeinstellung; den Ansprechpartner berührt nur der Portalzweig desselben Bausteins.',
    einstiege: ['server/actions/accessible-display.ts::saveStaffAccessibleDisplayOptionsAction'],
  },
  {
    grund: 'Eigene Hinweiseinstellung am Personalkonto (`staffId` der Sitzung), kein Mandant.',
    einstiege: [
      'app/staff/(protected)/clients/[id]/reminders/actions.ts::setReminderNotifyModeAction',
    ],
  },
  {
    grund:
      'In der Mandantenakte ohne Wirkung: nur fester Text oder leere Antwort, liest und schreibt nichts.',
    einstiege: aus(
      'app/staff/(protected)/clients/[id]/taxone/_aktionen/taxone.ts',
      'askAdvisor',
      'markAnswersSeen',
      'withdrawQuestion',
    ),
  },
];

/** Route-Handler ohne Sitzung, Token oder Signatur ihres Bereichs. */
export const OHNE_ANMELDUNG: readonly Ausnahme[] = [
  {
    grund:
      'Auth.js-Handler: `server/auth/authjs-route.ts` lässt nur Abmeldung, CSRF und Provider-Rückruf durch.',
    einstiege: [
      ...aus('app/api/auth/portal/[...nextauth]/route.ts', 'GET', 'POST'),
      ...aus('app/api/auth/staff/[...nextauth]/route.ts', 'GET', 'POST'),
    ],
  },
  {
    grund: 'Prozess-Liveness ohne Daten.',
    einstiege: [
      'app/api/live/route.ts::GET',
      'app/api/portal/live/route.ts::GET',
      'app/api/staff/live/route.ts::GET',
    ],
  },
  {
    grund: 'Healthcheck des Containers: nur ok/degraded, ohne Dienstnamen oder Daten.',
    einstiege: ['app/api/health/route.ts::GET'],
  },
  {
    grund: 'Zeigt dem Aufrufer nur seine eigene Adresse (Probe der Proxy-Kette).',
    einstiege: ['app/api/health/client-ip/route.ts::GET'],
  },
  {
    grund: 'Kalender-Abo: `verifyIcalToken` statt Sitzung (api-route-authz.test.ts).',
    einstiege: ['app/api/portal/ical/[token]/route.ts::GET'],
  },
  {
    grund:
      'Abmeldung: Same-Origin und Widerruf nur für das Subjekt der signierten Sitzung (api-route-authz.test.ts).',
    einstiege: [
      'app/api/portal/logout/route.ts::POST',
      ...aus('app/api/staff/force-logout/route.ts', 'GET', 'POST'),
    ],
  },
];

/** Ohne Fall in zugriffsfaelle/ (Regel 5), obwohl der Einstieg eine Person prüft. */
export const OHNE_FALL: readonly Ausnahme[] = [
  {
    grund:
      'Legt nur einen eigenen Antrag oder eine eigene Meldung an (`staffId` der Sitzung); einen fremden Datensatz kann niemand angeben.',
    einstiege: aus(
      'app/staff/(protected)/absences/actions.ts',
      'createVacationRequestAction',
      'reportAbsenceAction',
    ),
  },
];

/**
 * Stellen mit OHNE_MANDANT (server/actions/datensatz-aktion.ts, Regel 6): Dort prüft der
 * Baustein keinen Mandanten, obwohl Regel 2 die Aktion als geprüft sieht.
 */
export const OHNE_MANDANT_ERLAUBT: readonly Ausnahme[] = [
  {
    grund:
      'Urlaub und Abwesenheit gehören einer Person der Kanzlei. Fremde Meldungen findet `laden` nicht (`staffId` der Sitzung); an Anträgen prüfen Entscheiden (`ABSENCE_DECIDE`) und Zurückziehen die Person.',
    einstiege: [
      'server/absences/bearbeiten.ts::GEMEINSAM',
      ...aus(
        'app/staff/(protected)/absences/actions.ts',
        'createVacationRequestAction',
        'reportAbsenceAction',
      ),
    ],
  },
  {
    grund:
      'Interne Aufgabe ohne Mandant (REMINDER-TICKET-001): `assertInterneAufgabe` lässt nur Beteiligte und die Leitung zu.',
    einstiege: [
      'server/reminders/bearbeiten.ts::WIEDERVORLAGE',
      'app/staff/(protected)/clients/[id]/reminders/actions.ts::createReminderAction',
    ],
  },
  {
    grund: 'Telefonnotiz ohne Mandant: Das ganze Team liest und bearbeitet sie.',
    einstiege: [
      'server/phone-notes/bearbeiten.ts::TELEFONNOTIZ',
      'app/staff/(protected)/phone-notes/actions.ts::createPhoneNoteAction',
    ],
  },
];
