import 'server-only';

// =============================================================================
// Stammdaten eines Mandanten für fibu aus der Web-App (F6, ADR 0016 Nachtrag
// vom 17.12.2026). Fachkatalog: FIBU-DIENST-001, TAX-DEADLINE-WORKDAY-001.
//
// fibu legt eine Buchhaltung nur für einen Mandanten an, dessen Stammdaten
// (Name, Steuerregion) es kennt. Der Worker gleicht sie alle 15 Minuten als
// Systemakteur ab (apps/worker/src/jobs/fibu-stammdaten.ts); damit die
// Einrichtung nicht auf den nächsten Lauf warten muss, übermittelt die
// Einrichtungs-Aktion sie unmittelbar davor als handelnde Person
// (`mandantStammdatenSetzen` ist ein Kanzleipfad ohne fibu-Recht, idempotent).
//
// Dieselbe Regel wie der Worker, eine Quelle in @taxtronik/tax
// (`steuerregionDesMandanten`, `leseKanzleiRegion`): Bundesland der ersten
// aktiven Steuerverbindung mit gültigem Land (primäre zuerst, dann die
// älteste), sonst die Einstellung `tax_region` der GbR, sonst `null`. Nie aus
// der Steuernummer geraten. Ein anonymisierter oder nicht zugelassener
// Mandant wird nicht übertragen.
// =============================================================================

import type { TxClient } from '@taxtronik/db';
import { MandantStammdatenBodySchema } from '@taxtronik/fibu-contract';
import { leseKanzleiRegion, steuerregionDesMandanten } from '@taxtronik/tax';
import type { z } from 'zod';
import { ActionError } from '@/server/actions/action-error';

export type FibuStammdaten = z.output<typeof MandantStammdatenBodySchema>;

/** Mandant ohne GwG-Freigabe: fibu bekommt seine Stammdaten erst danach (GWG-ACTIVATION-GATE-001). */
export class FibuGwgAusstehendFehler extends ActionError {
  constructor() {
    super(
      'Die GwG-Prüfung dieses Mandanten steht aus. Die Buchhaltung lässt sich erst nach der ' +
        'GwG-Freigabe einrichten.',
    );
    this.name = 'FibuGwgAusstehendFehler';
  }
}

/** Mandant nicht übertragbar (nicht vorhanden, anonymisiert, Name passt nicht zum Vertrag). */
export class FibuStammdatenFehler extends ActionError {
  constructor() {
    super(
      'Die Stammdaten dieses Mandanten können nicht an die Finanzbuchführung übergeben werden.',
    );
    this.name = 'FibuStammdatenFehler';
  }
}

/** Stammdaten des Mandanten nach der Regel oben, in einer Tenant-Transaktion. */
export async function fibuStammdatenTx(
  tx: TxClient,
  tenantId: string,
  mandantId: string,
): Promise<FibuStammdaten> {
  const mandant = await tx.client.findFirst({
    where: { id: mandantId, tenantId, anonymizedAt: null },
    select: { name: true, allowActive: true },
  });
  if (!mandant) throw new FibuStammdatenFehler();
  if (!mandant.allowActive) throw new FibuGwgAusstehendFehler();
  const verbindungen = await tx.clientTaxRegistration.findMany({
    where: { tenantId, clientId: mandantId, archivedAt: null },
    select: { stateCode: true },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const { region: kanzleiRegion } = await leseKanzleiRegion(tx, tenantId);
  const { region } = steuerregionDesMandanten({ steuerverbindungen: verbindungen, kanzleiRegion });
  const geprueft = MandantStammdatenBodySchema.safeParse({
    name: mandant.name,
    steuerregion: region,
  });
  if (!geprueft.success) throw new FibuStammdatenFehler();
  return geprueft.data;
}
