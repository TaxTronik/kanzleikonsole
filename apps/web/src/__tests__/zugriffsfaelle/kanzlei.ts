// =============================================================================
// Kanzlei der Zugriffsfälle (ACCESS-CLIENT-MODE-001).
//
// `zustaendig` und `fremd` haben dieselbe Rolle, dieselben Einzelrechte und
// dieselbe Berufsträgereigenschaft. Sie unterscheiden sich nur darin, dass
// `zustaendig` dem vertraulichen Mandanten zugeordnet ist. Beide dürfen im Modus
// OPEN am Mandanten `offen` arbeiten.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { StaffPermissionName } from '@prisma/client';
import { prisma } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { insertStaffStepUpGrant } from '@taxtronik/db/staff-step-up';
import { PRIVACY_NOTICE_SETTING_KEY } from '@taxtronik/db/privacy-notice';
import { DEFAULT_BOOLEAN_TENANT_MODULES } from '@taxtronik/db/tenant-modules';
import { createVerifiedLegalEntityGwgFixture } from '@taxtronik/db/testing/gwg-fixture';
import type { StepUpAction } from '@/lib/step-up-catalog';
import type { StaffSession } from '@/server/auth/staff';
import { stepUpSessionRef } from '@/server/auth/step-up-grant';

/** Steht in Namen und Texten des vertraulichen Mandanten; darf nicht nach außen dringen. */
export const GEHEIM = 'Vertraulich-Muster';

export type Person = 'leitung' | 'zustaendig' | 'fremd';

export interface Mandant {
  id: string;
  kontaktId: string;
}

export interface Kanzlei {
  /** Verbindung ohne RLS für Fixtures und Kontrollen, nie für den geprüften Weg. */
  owner: typeof prismaOwner;
  tenantId: string;
  personen: Record<Person, string>;
  sitzung(person: Person): StaffSession;
  /** Aktiver Mandant mit GwG-Prüfung und Kontakt; nur `zustaendig` und Leitung haben Zugriff. */
  vertraulich: Mandant;
  /** Wie `vertraulich`, aber für alle Personen der Kanzlei zugänglich. */
  offen: Mandant;
  /** Weiterer Mandant, z. B. für Fälle, die ihn beenden oder anonymisieren. */
  neuerMandant(vertraulich: boolean, daten?: { allowActive?: boolean }): Promise<Mandant>;
  /** Hinterlegt die erneute Anmeldung für eine kritische Aktion (einmal einlösbar). */
  erneutAngemeldet(person: Person, aktion: StepUpAction): Promise<void>;
}

export async function neueKanzlei(): Promise<Kanzlei> {
  const owner = prismaOwner;
  const { id: tenantId } = await owner.tenant.create({
    data: { slug: `zugriff-${randomUUID()}`, name: 'Kanzlei Beispiel' },
  });
  const alleModule = Object.fromEntries(
    Object.keys(DEFAULT_BOOLEAN_TENANT_MODULES).map((name) => [name, true]),
  );
  // Ohne Datenschutzangaben gibt es keine GwG-Einladung (GWG-SELF-ONBOARDING-001).
  await owner.tenantSetting.create({
    data: {
      tenantId,
      key: PRIVACY_NOTICE_SETTING_KEY,
      value: {
        responsibleBody: 'Musterkanzlei, Musterstraße 1, 10115 Berlin',
        supervisoryAuthority: 'Musteraufsicht, Berlin',
        privacyContact: 'datenschutz@example.test',
      },
    },
  });
  await owner.tenantSetting.create({
    data: {
      tenantId,
      key: 'modules',
      value: { ...alleModule, poaMode: 'MARKDOWN_OTP', invoiceMode: 'IN_APP' },
    },
  });

  const rechte = Object.values(StaffPermissionName);
  const angaben: Record<Person, { fullName: string; role: 'ADMIN' | 'EMPLOYEE' }> = {
    leitung: { fullName: 'Anna Muster', role: 'ADMIN' },
    zustaendig: { fullName: 'Max Beispiel', role: 'EMPLOYEE' },
    fremd: { fullName: 'Petra Probe', role: 'EMPLOYEE' },
  };
  const neu = async (person: Person) =>
    (
      await owner.staffUser.create({
        data: {
          tenantId,
          email: `${person}-${randomUUID()}@example.test`,
          fullName: angaben[person].fullName,
          passwordHash: 'synthetisch',
          isProfessional: true,
          roles: { create: { role: angaben[person].role } },
          permissions:
            angaben[person].role === 'ADMIN'
              ? undefined
              : { create: rechte.map((permission) => ({ permission })) },
        },
      })
    ).id;
  const personen = {
    leitung: await neu('leitung'),
    zustaendig: await neu('zustaendig'),
    fremd: await neu('fremd'),
  };

  const angemeldet = Date.now() - 60_000;
  const sitzung = (person: Person): StaffSession =>
    ({
      user: {
        id: personen[person],
        staffId: personen[person],
        tenantId,
        email: `${person}@example.test`,
        name: angaben[person].fullName,
        fullName: angaben[person].fullName,
        roles: [angaben[person].role],
        permissions: angaben[person].role === 'ADMIN' ? [] : [...rechte],
        accountKind: 'STAFF',
        isProfessional: true,
        authMethod: 'totp',
        authRevision: 0,
        sessionIssuedAt: Math.floor(angemeldet / 1000),
        sessionIssuedAtMs: angemeldet,
      },
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    }) as unknown as StaffSession;

  const neuerMandant: Kanzlei['neuerMandant'] = async (vertraulich, daten = {}) => {
    const name = vertraulich ? `${GEHEIM} GmbH` : 'Offen-Muster GmbH';
    const { id } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name, vertraulich, allowActive: false },
    });
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId: id,
      verifiedBy: personen.leitung,
      registerNumber: `HRB-${randomUUID().slice(0, 8)}`,
    });
    if (daten.allowActive !== false) {
      await owner.client.update({ where: { id }, data: { allowActive: true } });
    }
    const kontakt = await owner.clientContact.create({
      data: {
        tenantId,
        clientId: id,
        fullName: vertraulich ? `Erika ${GEHEIM}` : 'Erika Offen-Muster',
        email: `kontakt-${randomUUID()}@example.test`,
        lastLoginAt: new Date(),
      },
    });
    for (const role of ['BERUFSTRAEGER', 'HAUPTBEARBEITER'] as const) {
      await owner.clientResponsibility.create({
        data: { tenantId, clientId: id, staffId: personen.zustaendig, role },
      });
    }
    return { id, kontaktId: kontakt.id };
  };

  return {
    owner,
    tenantId,
    personen,
    sitzung,
    neuerMandant,
    vertraulich: await neuerMandant(true),
    offen: await neuerMandant(false),
    erneutAngemeldet: async (person, action) => {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true),
          set_config('app.current_actor_id', ${personen[person]}, true),
          set_config('app.current_actor_type', 'STAFF', true)`;
        await insertStaffStepUpGrant(tx, {
          tenantId,
          staffUserId: personen[person],
          sessionRef: stepUpSessionRef(sitzung(person))!,
          action,
          method: 'totp',
          ttlSeconds: 300,
        });
      });
    },
  };
}
