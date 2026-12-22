import 'server-only';

// =============================================================================
// Prüferkonten der Konsole für den Prüferzugang von fibu (F6, ADR 0016)
// Fachkatalog: FIBU-AKTEUR-001 (Konsole); im Dienst FIBU-AUDITOR-ACCESS-001
// (ungeprüfte Entwürfe)
//
// Grenze (ADR 0001 §3.1, Vertrag `bereiche/prueferzugang.ts`): Die Konsole
// besitzt die Prüferkonten (Anmeldung, erstes Passwort, Aktivstatus), fibu die
// Freigaben. Ein Prüferkonto ist ein `staff_user` mit `account_kind =
// FIBU_AUDITOR`: keine Rollen, keine Einzelrechte (Trigger
// `staff_reject_auditor_rights`), keine Staff-Sitzung (`staffAuth()` weist es
// ab, `fibuAuditorAuth()` lässt es in die Prüferansicht). Quellstand:
// `server/fibu/auditor/grants.ts` (feat/fibu-modul @ 76ca3380), davon nur der
// Konsole-Teil: Konto zur E-Mail-Adresse finden oder anlegen, erstes Passwort
// genau einmal zurückgeben, Audit-Ereignis.
//
// Reihenfolge beim Erteilen (Aktion `_aktionen/prueferzugang.ts`):
//   1. In der Transaktion der Aktion (nach der erneuten Anmeldung):
//      `prueferkontoPlanenTx` – vorhandenes aktives Prüferkonto wiederverwenden
//      oder eine neue Konto-ID vergeben. Gehört die Adresse einer Person der
//      Kanzlei oder ist das Prüferkonto deaktiviert, bricht die Aktion ab; die
//      Transaktion rollt zurück, die erneute Anmeldung bleibt offen.
//   2. Nur für ein neues Konto: `erstzugangErzeugen` – erstes Passwort und Hash
//      im Speicher. Der Thread-Pool kann den Hash abweisen; nach der Annahme
//      durch fibu bliebe dann eine Freigabe ohne Konto.
//   3. fibu erteilt die Freigabe für diese ID (`prueferfreigabeErteilen`).
//   4. Nur für ein neues Konto und nur nach Annahme durch fibu:
//      `prueferkontoAnlegen` – Konto mit genau der übermittelten ID, Audit.
// Lehnt fibu ab (Recht, Zeitraum, Ausfall), entsteht kein Konto und niemand
// erhält ein Passwort. Scheitert Schritt 4 nach der Annahme (z. B. dieselbe Adresse
// gleichzeitig vergeben), verweist die Freigabe auf eine Konto-ID ohne Konto:
// Niemand kann sich mit ihr anmelden (fail closed); die Seite zeigt die
// Freigabe als „Prüferkonto fehlt“, die Kanzlei widerruft sie.
//
// Recht (E18, K-R17, Entscheidung Rey vom 18.12.2026): Ein neues Prüferkonto
// legt nur an, wer das Einzelrecht FIBU_AUDITOR_MANAGE hat (`PRUEFERKONTO_RECHT`;
// ADMIN und PARTNER implizit, die Leitung weist es Mitgliedern zu). Das
// fibu-Recht „verwalten“ genügt nur noch für Freigaben an vorhandene
// Prüferkonten. Sperren und Zugang neu vergeben: `prueferkonto-verwaltung.ts`.
// Zweite Schranke ist der Trigger staff_user_auditor_account_guard.
// =============================================================================

import { randomBytes, randomUUID } from 'node:crypto';
import type { TenantContext, TxClient } from '@taxtronik/db';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { einzeilig } from '@taxtronik/fibu-contract';
import { z } from 'zod';
import type { StaffPermissionName } from '@/lib/staff-permissions';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import { hashStaffPassword } from '@/server/auth/staff-password';

/** Audit-Aktion der Konsole (Label in server/audit/labels.ts, Quellstand 76ca3380). */
export const PRUEFERKONTO_AUDIT_AKTION = 'fibu.auditor.account_create';

/**
 * Einzelrecht für Prüferkonten (E18): anlegen, sperren, Zugang neu vergeben.
 * Prüfung über `hasStaffPermission` (ADMIN und PARTNER implizit).
 */
export const PRUEFERKONTO_RECHT = 'FIBU_AUDITOR_MANAGE' satisfies StaffPermissionName;

/** Feste Meldungen (keine Texte des Dienstes, keine Personenangaben). */
export const PRUEFERKONTO_TEXTE = {
  anlegenOhneRecht:
    'Zu dieser E-Mail-Adresse besteht kein Prüferkonto. Neue Prüferkonten legt nur an, wer Prüferkonten verwalten darf; bitte die Leitung fragen.',
  mitarbeiterkonto:
    'Zu dieser E-Mail-Adresse besteht ein Mitarbeiterkonto. Ein Prüferzugang braucht ein eigenes Konto.',
  deaktiviert: 'Das Prüferkonto zu dieser E-Mail-Adresse ist deaktiviert.',
  nameUngueltig:
    'Der Name des vorhandenen Prüferkontos kann nicht übermittelt werden. Bitte die Administration informieren.',
  kontoFehlt:
    'Die Freigabe wurde in der Finanzbuchführung erteilt, das Prüferkonto konnte aber nicht angelegt werden. Bitte die Freigabe widerrufen und erneut erteilen.',
} as const;

/** E-Mail-Adresse eines Prüferkontos wie im Quellstand (getrimmt, klein). */
export const PrueferEmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
/** Name des Prüfers: dieselbe Grenze wie `pruefer.name` im Vertrag. */
export const PrueferNameSchema = einzeilig(2, 160);

export interface PrueferkontoAngaben {
  /** Bereits mit `PrueferEmailSchema` geprüft. */
  readonly email: string;
  /** Bereits mit `PrueferNameSchema` geprüft. */
  readonly name: string;
}

/** Ergebnis der Planung: vorhandenes Konto oder neue ID (Konto entsteht erst nach fibu). */
export type PrueferkontoPlan =
  | { readonly art: 'VORHANDEN'; readonly id: string; readonly name: string }
  | { readonly art: 'NEU'; readonly id: string; readonly name: string; readonly email: string };

/**
 * Prüferkonto zur E-Mail-Adresse im Tenant: ein aktives Prüferkonto wird
 * wiederverwendet (sein gespeicherter Name geht an fibu), sonst wird eine neue
 * ID vergeben. Ein Konto einer Person der Kanzlei wird nie zum Prüferkonto.
 */
export async function prueferkontoPlanenTx(
  tx: TxClient,
  tenantId: string,
  angaben: PrueferkontoAngaben,
): Promise<PrueferkontoPlan> {
  const vorhanden = await tx.staffUser.findFirst({
    where: { tenantId, email: angaben.email },
    select: { id: true, fullName: true, accountKind: true, active: true },
  });
  if (!vorhanden) {
    return { art: 'NEU', id: randomUUID(), name: angaben.name, email: angaben.email };
  }
  if (vorhanden.accountKind !== 'FIBU_AUDITOR') {
    throw new ActionError(PRUEFERKONTO_TEXTE.mitarbeiterkonto, 'CONFLICT');
  }
  if (!vorhanden.active) throw new ActionError(PRUEFERKONTO_TEXTE.deaktiviert, 'CONFLICT');
  const name = PrueferNameSchema.safeParse(vorhanden.fullName.trim());
  if (!name.success) throw new ActionError(PRUEFERKONTO_TEXTE.nameUngueltig, 'CONFLICT');
  return { art: 'VORHANDEN', id: vorhanden.id, name: name.data };
}

/** Erstes Passwort eines neuen Prüferkontos: 144 Bit, base64url (Quellstand). */
export function erstpasswortErzeugen(): string {
  return randomBytes(18).toString('base64url');
}

export interface PrueferkontoAngelegt {
  readonly id: string;
  /** Erstes Passwort im Klartext: genau einmal an die Oberfläche, nie gespeichert. */
  readonly erstpasswort: string;
}

/** Erstes Passwort eines Prüferkontos mit seinem Hash; wird nie gespeichert oder protokolliert. */
export interface Erstzugang {
  readonly erstpasswort: string;
  readonly passwordHash: string;
}

/**
 * Neues erstes Passwort. Den Hash rechnet der Thread-Pool der Staff-Anmeldung,
 * damit der Web-Prozess weiter antwortet; ist er ausgelastet oder gestört, wirft
 * er dessen ActionError.
 */
export async function erstzugangErzeugen(): Promise<Erstzugang> {
  const erstpasswort = erstpasswortErzeugen();
  return { erstpasswort, passwordHash: await hashStaffPassword(erstpasswort) };
}

/**
 * Legt das geplante Prüferkonto an – erst, nachdem fibu die Freigabe für
 * `plan.id` angenommen hat; `zugang` entsteht vorher (`erstzugangErzeugen`). Das
 * Konto bekommt keine Rollen und keine Einzelrechte. Das Audit-Ereignis
 * nennt Mandant und Freigabe, nie das Passwort.
 */
export async function prueferkontoAnlegen(
  ctx: TenantContext,
  plan: Extract<PrueferkontoPlan, { art: 'NEU' }>,
  bezug: { readonly mandantId: string; readonly freigabeId: string },
  zugang: Erstzugang,
): Promise<PrueferkontoAngelegt> {
  await withTenantContext(ctx, async (tx) => {
    await tx.staffUser.create({
      data: {
        id: plan.id,
        tenantId: ctx.tenantId,
        email: plan.email,
        fullName: plan.name,
        passwordHash: zugang.passwordHash,
        active: true,
        accountKind: 'FIBU_AUDITOR',
      },
      select: { id: true },
    });
    await audit(tx, ctx, {
      action: PRUEFERKONTO_AUDIT_AKTION,
      resourceType: 'staff_user',
      resourceId: plan.id,
      after: {
        fullName: plan.name,
        email: plan.email,
        accountKind: 'FIBU_AUDITOR',
        clientId: bezug.mandantId,
        fibuGrantId: bezug.freigabeId,
      },
    });
  });
  return { id: plan.id, erstpasswort: zugang.erstpasswort };
}

/** Angaben der Konsole zu einem Prüferkonto für die Liste der Freigaben. */
export interface PrueferkontoAnzeige {
  readonly name: string;
  readonly email: string;
  readonly aktiv: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Prüferkonten des Tenants zu den IDs einer Freigabenliste (nur Kontoart
 * FIBU_AUDITOR; eine ID ohne solches Konto fehlt in der Antwort).
 */
export async function prueferkontenLesenTx(
  tx: TxClient,
  tenantId: string,
  ids: Iterable<string>,
): Promise<Map<string, PrueferkontoAnzeige>> {
  const gueltig = [
    ...new Set([...ids].filter((id) => UUID.test(id)).map((id) => id.toLowerCase())),
  ];
  if (gueltig.length === 0) return new Map();
  const konten = await tx.staffUser.findMany({
    where: { tenantId, id: { in: gueltig.slice(0, 1000) }, accountKind: 'FIBU_AUDITOR' },
    select: { id: true, fullName: true, email: true, active: true },
  });
  return new Map(
    konten.map((k) => [k.id, { name: k.fullName, email: k.email, aktiv: k.active }] as const),
  );
}
