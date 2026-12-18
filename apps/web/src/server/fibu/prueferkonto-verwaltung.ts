import 'server-only';

// =============================================================================
// Prüferkonten verwalten (E18, K-R17; Entscheidung Rey vom 18.12.2026)
// Fachkatalog: FIBU-AKTEUR-001, ACCESS-STAFF-PERMISSION-001 (ungeprüfte Entwürfe)
//
// Prüferkonten (staff_user mit account_kind FIBU_AUDITOR) legt nur an, ändert
// und sperrt nur, wer das Einzelrecht FIBU_AUDITOR_MANAGE hat (ADMIN und
// PARTNER implizit; die Leitung weist es Mitgliedern in der
// Benutzerverwaltung zu). Das Recht prüfen die Aktionen
// (`/staff/prueferkonten/actions.ts`) im Guard; der Trigger
// staff_user_auditor_account_guard weist jede Änderung eines Prüferkontos
// durch einen Staff-Akteur ohne das Recht zusätzlich ab.
//
// Die Funktionen hier berühren nur Konten der Kontoart FIBU_AUDITOR im Tenant
// des Kontexts; ein Konto der Kanzlei gilt als „nicht gefunden“. Neue
// Prüferkonten entstehen weiter nur über die Freigabe in fibu
// (`prueferkonto.ts`, Aktion `_aktionen/prueferzugang.ts`). Löschen gibt es
// nicht: Konten werden gesperrt (wie Konten der Kanzlei).
// =============================================================================

import { hash } from 'bcryptjs';
import type { TenantContext, TxClient } from '@taxtronik/db';
// Subpath statt Barrel: zieht den Owner-Client nicht in Unit-Tests.
import { Prisma } from '@taxtronik/db/prisma-client';
import { withTenantContext } from '@taxtronik/db/tenant-context';
import { ActionError } from '@/server/actions/action-error';
import { audit } from '@/server/actions/audit';
import { revokeAllSessions } from '@/server/auth/revocation';
import { STAFF_PASSWORD_HASH_COST } from '@/server/auth/staff-password';
import { erstpasswortErzeugen } from './prueferkonto';

/** Audit-Aktionen (Labels in server/audit/labels.ts). */
export const PRUEFERKONTO_VERWALTUNG_AUDIT = {
  sperren: 'fibu.auditor.account_deactivate',
  entsperren: 'fibu.auditor.account_activate',
  zugangNeu: 'fibu.auditor.account_reset',
} as const;

/** Feste Meldungen (keine Personenangaben). */
export const PRUEFERKONTO_VERWALTUNG_TEXTE = {
  nichtGefunden: 'Prüferkonto nicht gefunden.',
  schluessel:
    'Für dieses Prüferkonto ist „Nur Sicherheitsschlüssel“ aktiv. Der Zugang kann hier nicht neu vergeben werden.',
} as const;

/** Zeile der Prüferkonten-Verwaltung. */
export interface PrueferkontoZeile {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly aktiv: boolean;
  /** Zweiter Faktor eingerichtet (TOTP). */
  readonly zweiterFaktor: boolean;
  readonly letzteAnmeldung: Date | null;
  readonly angelegt: Date;
}

const ZEILE = {
  id: true,
  fullName: true,
  email: true,
  active: true,
  totpEnrolledAt: true,
  lastLoginAt: true,
  createdAt: true,
  hardwareOnlyEnabledAt: true,
} as const;

/** Alle Prüferkonten des Tenants, aktive zuerst (höchstens 500). */
export async function prueferkontenListeTx(
  tx: TxClient,
  tenantId: string,
): Promise<PrueferkontoZeile[]> {
  const konten = await tx.staffUser.findMany({
    where: { tenantId, accountKind: 'FIBU_AUDITOR' },
    select: ZEILE,
    orderBy: [{ active: 'desc' }, { fullName: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  return konten.map((k) => ({
    id: k.id,
    name: k.fullName,
    email: k.email,
    aktiv: k.active,
    zweiterFaktor: k.totpEnrolledAt !== null,
    letzteAnmeldung: k.lastLoginAt,
    angelegt: k.createdAt,
  }));
}

async function prueferkontoLadenTx(tx: TxClient, tenantId: string, id: string) {
  const konto = await tx.staffUser.findFirst({
    where: { id, tenantId, accountKind: 'FIBU_AUDITOR' },
    select: ZEILE,
  });
  if (!konto) throw new ActionError(PRUEFERKONTO_VERWALTUNG_TEXTE.nichtGefunden, 'NOT_FOUND');
  return konto;
}

/**
 * Prüferkonto sperren oder entsperren. Beim Sperren enden alle Sitzungen des
 * Kontos; ohne Änderung entsteht kein Prüfeintrag.
 */
export async function prueferkontoAktivSetzen(
  ctx: TenantContext,
  id: string,
  aktiv: boolean,
): Promise<{ geaendert: boolean }> {
  return withTenantContext(ctx, async (tx) => {
    const vorher = await prueferkontoLadenTx(tx, ctx.tenantId, id);
    if (vorher.active === aktiv) return { geaendert: false };
    if (!aktiv) await revokeAllSessions('staff', id);
    const geaendert = await tx.staffUser.updateMany({
      where: { id, tenantId: ctx.tenantId, accountKind: 'FIBU_AUDITOR' },
      data: { active: aktiv },
    });
    if (geaendert.count !== 1) {
      throw new ActionError(PRUEFERKONTO_VERWALTUNG_TEXTE.nichtGefunden, 'NOT_FOUND');
    }
    await audit(tx, ctx, {
      action: aktiv
        ? PRUEFERKONTO_VERWALTUNG_AUDIT.entsperren
        : PRUEFERKONTO_VERWALTUNG_AUDIT.sperren,
      resourceType: 'staff_user',
      resourceId: id,
      before: { active: vorher.active },
      after: { active: aktiv, accountKind: 'FIBU_AUDITOR' },
    });
    return { geaendert: true };
  });
}

/**
 * Zugang neu vergeben: neues erstes Passwort (einmal zurückgegeben, nie
 * gespeichert oder protokolliert), zweiter Faktor zurückgesetzt (der Prüfer
 * richtet ihn bei der nächsten Anmeldung neu ein), Sperrzähler geleert, alle
 * Sitzungen beendet. Der Aktivstatus bleibt; ein gesperrtes Konto bleibt
 * gesperrt.
 */
export async function prueferkontoZugangNeu(
  ctx: TenantContext,
  id: string,
): Promise<{ erstpasswort: string }> {
  // Erst prüfen, dann bcrypt: ein unbekanntes Konto löst keine teure Arbeit aus.
  const vorab = await withTenantContext(ctx, (tx) => prueferkontoLadenTx(tx, ctx.tenantId, id));
  if (vorab.hardwareOnlyEnabledAt) {
    throw new ActionError(PRUEFERKONTO_VERWALTUNG_TEXTE.schluessel, 'CONFLICT');
  }
  const erstpasswort = erstpasswortErzeugen();
  const passwordHash = await hash(erstpasswort, STAFF_PASSWORD_HASH_COST);
  await withTenantContext(ctx, async (tx) => {
    const vorher = await prueferkontoLadenTx(tx, ctx.tenantId, id);
    await revokeAllSessions('staff', id);
    const geaendert = await tx.staffUser.updateMany({
      where: {
        id,
        tenantId: ctx.tenantId,
        accountKind: 'FIBU_AUDITOR',
        hardwareOnlyEnabledAt: null,
      },
      data: {
        passwordHash,
        totpSecretEnc: null,
        totpEnrolledAt: null,
        totpSetupStartedAt: null,
        totpBackupCodes: Prisma.DbNull,
        failedLoginCount: 0,
        lockedUntil: null,
        authRevision: { increment: 1 },
      },
    });
    if (geaendert.count !== 1) {
      throw new ActionError(PRUEFERKONTO_VERWALTUNG_TEXTE.schluessel, 'CONFLICT');
    }
    await audit(tx, ctx, {
      action: PRUEFERKONTO_VERWALTUNG_AUDIT.zugangNeu,
      resourceType: 'staff_user',
      resourceId: id,
      before: { zweiterFaktor: vorher.totpEnrolledAt !== null, active: vorher.active },
      after: { erstpasswortNeu: true, zweiterFaktor: false, active: vorher.active },
    });
  });
  return { erstpasswort };
}
