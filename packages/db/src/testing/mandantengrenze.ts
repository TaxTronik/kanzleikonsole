// =============================================================================
// Mandantengrenze als Probe: verbirgt Zeilen gesperrter Mandanten vor der
// Anwendungsrolle, wie es enge Policies täten (ACCESS-CLIENT-MODE-001).
//
// Abläufe, die über die Grenze lesen oder schreiben müssen, dürfen nicht von der
// Sicht der handelnden Person abhängen. Unter den kanzleiweiten Policies fällt das
// nicht auf. Die Probe ergänzt RESTRICTIVE-Policies; sie gehört in eine Suite mit
// eigener Datenbank (prozess-datenbanken.ts) und wird danach wieder entfernt.
// =============================================================================

import { afterAll, beforeAll } from 'vitest';
import { mitAdminVerbindung } from './admin-verbindung';

const zugriff = (mandant: string) => `app.probe_mandant_sichtbar(${mandant})`;
const eigene = `(staff_id = app.current_actor_id()
  OR app.expansion_staff_permission(tenant_id, app.current_actor_id(), 'ABSENCE_DECIDE'))`;

/** Sichtbare Zeilen je Tabelle; Kindtabellen folgen der Sicht auf ihre Elternzeile. */
const SICHTBAR = {
  client: zugriff('id'),
  client_responsibility: zugriff('client_id'),
  time_entry: zugriff('client_id'),
  invoice: zugriff('client_id'),
  tax_deadline: zugriff('client_id'),
  request: zugriff('client_id'),
  elster_uebermittlung: zugriff('client_id'),
  elster_uebermittlung_ereignis: zugriff('client_id'),
  document: zugriff('client_id'),
  document_version: 'EXISTS (SELECT 1 FROM public.document d WHERE d.id = document_id)',
  fibu_document_reference: zugriff('client_id'),
  workflow_instance: zugriff('client_id'),
  workflow_item: 'EXISTS (SELECT 1 FROM public.workflow_instance i WHERE i.id = instance_id)',
  // So eng wie möglich: Die Person darf beide verbundenen Schritte öffnen.
  workflow_dependency: `(SELECT count(*) FROM public.workflow_item i
    WHERE i.id IN (predecessor_item_id, successor_item_id)) = 2`,
  absence: eigene,
  vacation_request: eigene,
} as const;

export type Grenztabelle = keyof typeof SICHTBAR;

/** Personal nach der Zugriffsregel, Kontakte am eigenen Mandanten, Systemprozesse überall. */
const FUNKTION = `CREATE FUNCTION app.probe_mandant_sichtbar(p_client_id uuid)
  RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp' SET row_security TO 'off'
  AS $f$ SELECT CASE app.current_actor_type()
    WHEN 'STAFF' THEN app.notification_recipient_has_access(
      app.current_tenant_id(), app.current_actor_id(), p_client_id)
    WHEN 'CLIENT_CONTACT' THEN EXISTS (SELECT 1 FROM public.client_contact c
      WHERE c.id = app.current_actor_id() AND c.client_id = p_client_id)
    ELSE TRUE END $f$`;

/** Schaltet die Probe ein; wer sie selbst steuert, ruft danach `ohneMandantengrenze` auf. */
export async function setzeMandantengrenze(...tabellen: Grenztabelle[]): Promise<void> {
  await mitAdminVerbindung(async (admin) => {
    await admin.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(FUNKTION);
      for (const tabelle of tabellen) {
        await tx.$executeRawUnsafe(`CREATE POLICY probe_mandantengrenze ON public.${tabelle}
          AS RESTRICTIVE FOR ALL TO taxtronik_app USING (${SICHTBAR[tabelle]})`);
      }
    });
  });
}

export async function ohneMandantengrenze(): Promise<void> {
  await mitAdminVerbindung(async (admin) => {
    await admin.$executeRawUnsafe(
      'DROP FUNCTION IF EXISTS app.probe_mandant_sichtbar(uuid) CASCADE',
    );
    const reste = await admin.$queryRaw<Array<{ tabelle: string }>>`
      SELECT polrelid::regclass::text AS tabelle FROM pg_policy
       WHERE polname = 'probe_mandantengrenze'`;
    for (const { tabelle } of reste) {
      await admin.$executeRawUnsafe(`DROP POLICY probe_mandantengrenze ON ${tabelle}`);
    }
  });
}

/** Probe für alle Tests des umgebenden `describe`. */
export function mandantengrenze(...tabellen: Grenztabelle[]): void {
  beforeAll(() => setzeMandantengrenze(...tabellen));
  afterAll(ohneMandantengrenze);
}
