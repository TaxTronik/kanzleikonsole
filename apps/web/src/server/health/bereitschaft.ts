// =============================================================================
// Prüfungen der Bereitschaft (/api/health): Datenbank, Redis und Speicher für beide
// Prozesse, Virenscanner und fibu nur für die Kanzlei (route.ts). Was allein die Diagnose der
// Kanzlei prüft (n8n, TSA, Signal-Engine, Tax-CMS, Lesedienst), steht in checks.ts.
// =============================================================================

import { prisma } from '@taxtronik/db';
import { ListBucketsCommand } from '@aws-sdk/client-s3';
import { getS3Client } from '@taxtronik/storage/client';
import { pingClamAv } from '@taxtronik/storage/clamav-ping';
import { FIBU_FEHLER } from '@taxtronik/fibu-client';
import type { Fehlerklassen, Vertragsabgleich } from '@taxtronik/http-utils/dienst-client';
import type { WorkerLebenszeichen } from '@taxtronik/fibu-contract';
import { fibuClient } from '@/server/fibu/dienst';
import { getRedis } from '@/server/redis';

export interface ServiceStatus {
  ok: boolean;
  latencyMs?: number;
  error?: string;
  /** Erreichbar, aber der Betreiber sollte handeln (abweichender Vertragsstand). */
  hinweis?: string;
}

export async function checkPostgres(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function checkRedis(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    if ((await getRedis()?.ping()) !== 'PONG') return { ok: false, error: 'Kein Redis-PONG' };
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * S3-kompatibler Object-Store (SeaweedFS in unserem Setup, kann aber auch
 * AWS S3 sein) — ListBuckets als Liveness-Probe.
 */
export async function checkObjectStore(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await getS3Client().send(new ListBucketsCommand({}), {
      abortSignal: AbortSignal.timeout(3_000),
    });
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function checkClamAV(): Promise<ServiceStatus> {
  const start = Date.now();
  try {
    await pingClamAv(3_000);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Welche Seite nachzuziehen ist, wenn Konsole und Dienst verschiedene Verträge haben. */
const VERTRAG_TEXTE: Record<Exclude<Vertragsabgleich, 'GLEICH'>, (dienst: string) => string> = {
  DIENST_AELTER: (dienst) =>
    `${dienst} hat einen älteren Vertragsstand als die Konsole. Bitte ${dienst} aktualisieren.`,
  KONSOLE_AELTER: (dienst) =>
    `Die Konsole hat einen älteren Vertragsstand als ${dienst}. Bitte die Konsole aktualisieren.`,
};

/** Gelesene Antwort: erreichbar, bei abweichendem Vertragsstand mit Hinweis. */
export function erreichbar(
  dienst: string,
  start: number,
  vertrag: Vertragsabgleich,
): ServiceStatus {
  const hinweis = vertrag === 'GLEICH' ? {} : { hinweis: VERTRAG_TEXTE[vertrag](dienst) };
  return { ok: true, latencyMs: Date.now() - start, ...hinweis };
}

/** Feste Texte: weder URL, Version noch Antwortinhalte oder Ausnahmetexte. */
export function dienstHealthFehler(dienst: string, klassen: Fehlerklassen, e: unknown): string {
  if (e instanceof klassen.NichtAuthentifiziert)
    return `${dienst} hat das Dienst-Token abgewiesen.`;
  if (e instanceof klassen.NichtZugelassen)
    return `${dienst} lässt diesen Zugang nicht zu. Bitte Dienst-Token und Schlüssel prüfen.`;
  if (e instanceof klassen.NichtVerfuegbar) {
    return e.grund === 'ZEITLIMIT'
      ? `${dienst} hat nicht rechtzeitig geantwortet.`
      : `${dienst} nicht erreichbar.`;
  }
  if (e instanceof klassen.ProtokollFehler) {
    // Unlesbar, weil die Verträge verschieden sind: Der Hinweis nennt die ältere Seite.
    if (e.grund === 'DIENST_AELTER' || e.grund === 'KONSOLE_AELTER') {
      return VERTRAG_TEXTE[e.grund](dienst);
    }
  }
  return `${dienst}-Healthcheck fehlgeschlagen.`;
}

/**
 * fibu (F5, ADR 0016): `GET /v1/health` mit Dienst-Token, ohne Akteur, mit
 * kurzem Zeitlimit und ohne Wiederholung. `null` bei FIBU_DEPLOYMENT=disabled.
 * Wie beim Tax-CMS nur feste Texte nach außen, weder URL, Version noch
 * Antwortinhalte oder Ausnahmetexte.
 */
export async function checkFibu(): Promise<ServiceStatus | null> {
  return (await fibuDienstStand())?.status ?? null;
}

export type FibuWorkerStoerung = NonNullable<WorkerLebenszeichen['stoerungen']>[number];

export interface FibuDienstStand {
  status: ServiceStatus;
  /** Lebenszeichen des Workers (Vertrag, D-64); `null`, wenn der Dienst nicht antwortet. */
  worker: Pick<WorkerLebenszeichen, 'status' | 'zuletzt'> | null;
  /** Anhaltend scheiternde Teile des Workers, höchstens eine je Bereich (Vertrag, FP-A6-03). */
  stoerungen: readonly FibuWorkerStoerung[];
}

/**
 * Wie `checkFibu`, dazu Lebenszeichen und Störungen des Workers für die Integrationsseite.
 * Sie ändern die Bereitschaft der API nicht (Vertrag, HealthAntwortSchema) und
 * erscheinen deshalb nicht in /api/health.
 */
export async function fibuDienstStand(): Promise<FibuDienstStand | null> {
  const start = Date.now();
  const fehler = (error: string): FibuDienstStand => ({
    status: { ok: false, error },
    worker: null,
    stoerungen: [],
  });
  try {
    const client = fibuClient();
    if (!client) return null;
    const { daten, vertrag } = await client.health({ zeitlimitMs: 3000 });
    if (daten.datenbank !== 'ok') return fehler('fibu meldet einen Datenbankfehler.');
    const { status, zuletzt, stoerungen = [] } = daten.worker;
    return {
      status: erreichbar('fibu', start, vertrag),
      worker: { status, zuletzt },
      stoerungen,
    };
  } catch (e) {
    return fehler(dienstHealthFehler('fibu', FIBU_FEHLER, e));
  }
}
