// Reproduzierbare, synthetische Browser-Fixtures für die fibu-Specs
// (apps/e2e/tests/25-fibu.spec.ts, 26-fibu-ustva.spec.ts, 27-fibu-taxone.spec.ts;
// F6, ADR 0016). Fachkatalog: FIBU-AKTEUR-001; im Dienst FIBU-POST-FOUREYES-001.
//
// Nur die Konsole-Seite: Die Buchhaltung selbst liegt im fibu-Dienst und
// entsteht in den Specs über die Oberfläche (Einrichtung, Stapel, Buchungen).
//
// - Modul `fibu` an (der Shop-Feed `fibuShopFeed` bleibt aus). Sichtbar wird
//   die Oberfläche nur mit FIBU_DEPLOYMENT ≠ disabled; ohne Dienst zeigen die
//   Seiten einen Hinweis.
// - Zweite Person für das Vier-Augen-Prinzip: Mitarbeiterin mit dem Recht
//   FIBU_BOOK (erfasst und gibt zur Prüfung), ohne FIBU_POST und FIBU_ADMIN.
//   Festschreiben übernimmt der Seed-Admin als zweite Person. Sie meldet sich
//   mit dem Passwort des Seed-Admins an (nur Dev-Seed; produktive
//   Provisionierung legt sie nie an).
// - Fixture-Mandanten ohne Buchhaltung, zugelassen (GwG-Freigabe des
//   Dev-Seeds), mit beiden Personen als Zuständige: fibu kennt nur
//   zugelassene Mandanten (Stammdatenabgleich, F5), deshalb legen die Specs
//   keine Mandanten per SQL an. Je Prüfgegenstand ein eigener Mandant, damit
//   die Specs einander nicht stören; die Einrichtung prüft nur ein frischer
//   Seed (Wiederholungsläufe: Dev-Seed neu einspielen). Quellstand: packages/db/seeds/fibu-e2e.ts in 76ca3380 (ohne
//   den Beleg und ohne fibu-Tabellen, die gehören jetzt dem Dienst).
import type { PrismaClient } from '@prisma/client';
import { ensureDevSeedVerifiedGwgCheck, resetExistingDevAdminAuth } from './lib';

export const FIBU_E2E_CLIENTS = {
  /** Erfassen, Festschreiben, Storno, Exporte (25-fibu.spec.ts). */
  buchung: { datevNo: '19993', name: 'Beispiel Buchhaltung GmbH' },
  /** Inhaber und Anlagegut (25-fibu.spec.ts). */
  anlagen: { datevNo: '19996', name: 'Beispiel Anlagen GmbH' },
  /** Jahreswechsel, zweiter Betrieb, Exporte, Prüfungen (25-fibu.spec.ts). */
  abschluss: { datevNo: '19997', name: 'Beispiel Abschluss GmbH' },
  /** Einrichtung über das Formular (25-fibu.spec.ts). */
  einrichtung: { datevNo: '19994', name: 'Beispiel Einrichtung GmbH' },
  /** Umsatzsteuer-Voranmeldung und lokale ELSTER-Prüfung (26-fibu-ustva.spec.ts). */
  voranmeldung: { datevNo: '19995', name: 'Beispiel Voranmeldung GmbH' },
} as const;
export const FIBU_E2E_BOOKER = {
  email: 'fibu.erfassung@taxtronik.local',
  fullName: 'Erika Beispiel',
} as const;

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function enableFibuModule(prisma: PrismaClient, tenantId: string, adminId: string) {
  const stored = await prisma.tenantSetting.findUnique({
    where: { tenantId_key: { tenantId, key: 'modules' } },
    select: { value: true },
  });
  const value = { ...jsonObject(stored?.value), fibu: true, fibuShopFeed: false };
  await prisma.tenantSetting.upsert({
    where: { tenantId_key: { tenantId, key: 'modules' } },
    update: { value, updatedBy: adminId },
    create: { tenantId, key: 'modules', value, updatedBy: adminId },
  });
}

async function ensureBooker(prisma: PrismaClient, tenantId: string, passwordHash: string) {
  const existing = await prisma.staffUser.findFirst({
    where: { tenantId, email: FIBU_E2E_BOOKER.email },
    select: { id: true },
  });
  const booker = existing
    ? (await resetExistingDevAdminAuth(prisma, { staffUserId: existing.id, passwordHash })).admin
    : await prisma.staffUser.create({
        data: {
          tenantId,
          email: FIBU_E2E_BOOKER.email,
          fullName: FIBU_E2E_BOOKER.fullName,
          passwordHash,
          active: true,
        },
        select: { id: true, email: true },
      });
  await prisma.staffRole.upsert({
    where: { staffUserId_role: { staffUserId: booker.id, role: 'EMPLOYEE' } },
    update: {},
    create: { staffUserId: booker.id, role: 'EMPLOYEE' },
  });
  // Nur Erfassen: festschreiben darf sie nicht (FIBU-POST-FOUREYES-001 im Dienst).
  await prisma.staffPermission.deleteMany({
    where: { staffUserId: booker.id, permission: { in: ['FIBU_POST', 'FIBU_ADMIN'] } },
  });
  await prisma.staffPermission.upsert({
    where: { staffUserId_permission: { staffUserId: booker.id, permission: 'FIBU_BOOK' } },
    update: {},
    create: { staffUserId: booker.id, permission: 'FIBU_BOOK' },
  });
  return booker;
}

async function ensureFixtureClient(
  prisma: PrismaClient,
  input: {
    tenantId: string;
    adminId: string;
    bookerId: string;
    fixture: { datevNo: string; name: string };
  },
) {
  const client = await prisma.client.upsert({
    where: { tenantId_datevNo: { tenantId: input.tenantId, datevNo: input.fixture.datevNo } },
    update: {
      name: input.fixture.name,
      kind: 'JURPERS',
      allowActive: false,
      mandateEndedAt: null,
    },
    create: {
      tenantId: input.tenantId,
      kind: 'JURPERS',
      name: input.fixture.name,
      datevNo: input.fixture.datevNo,
      allowActive: false,
    },
  });
  await ensureDevSeedVerifiedGwgCheck(prisma, {
    tenantId: input.tenantId,
    clientId: client.id,
    verifiedBy: input.adminId,
  });
  await prisma.client.update({ where: { id: client.id }, data: { allowActive: true } });
  for (const [staffId, role] of [
    [input.adminId, 'HAUPTBEARBEITER'],
    [input.bookerId, 'FACHLICH'],
  ] as const) {
    await prisma.clientResponsibility.upsert({
      where: { clientId_staffId_role: { clientId: client.id, staffId, role } },
      update: {},
      create: { tenantId: input.tenantId, clientId: client.id, staffId, role },
    });
  }
  return client;
}

export async function ensureFibuE2eFixtures(
  prisma: PrismaClient,
  input: { tenantId: string; adminId: string; passwordHash: string },
): Promise<void> {
  await enableFibuModule(prisma, input.tenantId, input.adminId);
  const booker = await ensureBooker(prisma, input.tenantId, input.passwordHash);
  for (const fixture of Object.values(FIBU_E2E_CLIENTS)) {
    await ensureFixtureClient(prisma, {
      tenantId: input.tenantId,
      adminId: input.adminId,
      bookerId: booker.id,
      fixture,
    });
  }
}
