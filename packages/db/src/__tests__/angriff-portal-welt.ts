// =============================================================================
// Angriff aus dem Portalprozess: beliebiges SQL mit der Anmeldung taxtronik_portal.
// Fachkatalog: ACCESS-TENANT-RLS-001
//
// Die Zeilen sind festgeschrieben, denn das Portal hat eine eigene Verbindung. Was der
// Angreifer weiß, steht im jeweiligen Test; die Kennungen dieser Datei kennt er nicht.
// =============================================================================
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import {
  PORTALROLLE,
  probesitzung,
  probesitzungenAnlegen,
  rollenUrl,
} from '../testing/portalanmeldung';

export interface Mandat {
  client: string;
  kontakt: string;
  email: string;
}
export interface Portalwelt {
  admin: Client;
  portal: Client;
  kanzlei: string;
  person: string;
  eigenes: Mandat;
  fremdes: Mandat;
  weitereVerbindung: () => Promise<Client>;
  /** Setzt den Kontext der Portalverbindung bis auf Weiteres; das Geheimnis kennt nur `anmelden`. */
  als: (kanzlei: string, akteur: string, art?: string) => Promise<void>;
  /** Meldet einen Kontakt an der Portalverbindung an, bis `als` oder `anmelden` ihn ablöst. */
  anmelden: (mandat: Mandat) => Promise<void>;
  schliessen: () => Promise<void>;
}

/** Vollständig widerrufen (server/privacy/consent.ts, emptyConsent): mehr trägt das Portal nicht ein. */
export const LEERE_EINWILLIGUNG = {
  communication: {
    portal: false,
    emailTls: false,
    emailE2e: false,
    phone: false,
    video: false,
    sms: false,
    fax: false,
    details: '',
  },
  marketing: { emailNewsletter: false, postal: false, phone: false, sms: false, details: '' },
  thirdParties: [] as object[],
  specialists: [] as object[],
  optionSelections: [] as object[],
};
export const WIDERRUFSVERMERK = 'Widerruf freiwilliger Einwilligungen im Mandantenportal';

async function verbinde(url: string): Promise<Client> {
  const db = new Client({ connectionString: url });
  db.on('error', () => undefined);
  await db.connect();
  return db;
}

async function mandat(admin: Client, kanzlei: string, name: string): Promise<Mandat> {
  const [client, kontakt] = [randomUUID(), randomUUID()];
  const email = `${kontakt}@example.test`;
  // Aktives Mandat ohne GwG-Prüfung: Die Schranke davor ist hier nicht Thema.
  await admin.query('SET session_replication_role = replica');
  await admin.query(
    `INSERT INTO client (id, tenant_id, kind, name, allow_active, onboarding_completed_at, updated_at)
     VALUES ($1, $2, 'JURPERS', $3, true, now(), now())`,
    [client, kanzlei, name],
  );
  await admin.query('RESET session_replication_role');
  await admin.query(
    `INSERT INTO client_contact (id, tenant_id, client_id, email, full_name, updated_at)
     VALUES ($1, $2, $3, $4, 'Max Beispiel', now())`,
    [kontakt, kanzlei, client, email],
  );
  return { client, kontakt, email };
}

/** Eine Kanzlei mit einer Person und zwei Mandaten mit je einem Kontakt. */
export async function portalwelt(): Promise<Portalwelt> {
  const admin = await verbinde(process.env['DATABASE_URL']!);
  const portalUrl = rollenUrl(PORTALROLLE);
  const portal = await verbinde(portalUrl);
  const [kanzlei, person] = [randomUUID(), randomUUID()];
  await admin.query(
    `INSERT INTO tenant (id, slug, name, updated_at) VALUES ($1, $2, 'Kanzlei Beispiel', now())`,
    [kanzlei, `angriff-${kanzlei}`],
  );
  await admin.query(
    `INSERT INTO staff_user (id, tenant_id, email, full_name, password_hash, updated_at)
     VALUES ($1, $2, $3, 'Ada Probe', 'geheim', now())`,
    [person, kanzlei, `${person}@example.test`],
  );
  const eigenes = await mandat(admin, kanzlei, 'Beispiel GmbH');
  const fremdes = await mandat(admin, kanzlei, 'Muster GmbH');
  const weitere: Client[] = [];
  return {
    admin,
    portal,
    kanzlei,
    person,
    eigenes,
    fremdes,
    weitereVerbindung: async () => {
      const db = await verbinde(portalUrl);
      weitere.push(db);
      return db;
    },
    als: async (tenant, akteur, art = 'CLIENT_CONTACT') => {
      await portal.query(
        `SELECT set_config('app.portal_session', '', false),
                set_config('app.current_tenant_id', $1, false),
                set_config('app.current_actor_id', $2, false),
                set_config('app.current_actor_type', $3, false)`,
        [tenant, akteur, art],
      );
    },
    anmelden: async ({ kontakt }) => {
      await admin.query(probesitzungenAnlegen('$1'), [kontakt]);
      await portal.query(`SELECT set_config('app.portal_session', $1, false)`, [
        probesitzung(kontakt),
      ]);
    },
    schliessen: async () => {
      await Promise.all([admin, portal, ...weitere].map((db) => db.end()));
    },
  };
}
