// =============================================================================
// GET /api/health
//
// Public-Endpoint für Reverse-Proxy/K8s-Liveness-Probes. Liefert nur einen
// binären Status — keine internen Hostnamen, Ports oder Fehlertexte (N3).
//
// Kanzlei und Portal antworten je für sich, mit den eigenen Verbindungen. ClamAV prüft nur die
// Kanzlei: Uploads aus dem Portal scannt der Worker.
//
// Detail-Diagnose ist Admin-only: GET /api/health/detail (gated via staffAuth
// + ADMIN/PARTNER). Dort sind die `error`-Felder der Sub-Checks sichtbar.
//
// V-2: Cached statt jedem Request. Vorher: jeder Aufruf triggerte 4 Backend-
// Operationen (DB-Connection-Slot, Redis-PING, S3-ListBuckets, ClamAV-TCP).
// Anonymer DoS mit 100 req/s = 400 ops/s — Prisma-Pool (10 Conn-Default)
// sättigt sich in Sekunden, legitime Requests warten.
//
// Strategie: 5-Sekunden-Memo-Cache. Container-Liveness (Docker/K8s prüft alle
// 30 s) bekommt damit höchstens einmal pro 5 s einen frischen Lauf, alle
// anderen Aufrufer lesen das letzte Ergebnis.
//
// fibu (F6, ADR 0016): Ist der Dienst konfiguriert (FIBU_DEPLOYMENT managed
// oder external), gehört er zur Bereitschaft wie Datenbank und Speicher
// (`checkFibu`: GET /v1/health mit Dienst-Token, 3 s, ohne Wiederholung).
// Ohne fibu (disabled) liefert `checkFibu` null, ohne jeden Aufruf: Status und
// Antwort bleiben wie bisher. Nach außen nur der Gesamtstatus, kein Hinweis
// auf fibu; die Einzelheiten stehen in /api/health/detail.
//
// Das gilt für die Kanzlei. Der Portalprozess prüft weder fibu noch Tax-CMS: Sein
// Zugang gilt nur für Mandanten, `/v1/health` weist ihn ab (403), und das Portal
// bliebe damit dauerhaft unbereit. Seine übrigen Seiten hängen nicht an den Diensten.
//
// Der Lesedienst (docs/adr/0024) fehlt hier mit Absicht: Ohne ihn bleiben nur
// fremde Dateien ungelesen, und die Oberfläche sagt das. Sein Ausfall soll die
// übrige Anwendung nicht als nicht bereit melden; er steht in
// /api/health/detail und löst den Betriebsalarm des Workers aus.
// =============================================================================

import { NextResponse } from 'next/server';
import {
  checkPostgres,
  checkRedis,
  checkObjectStore,
  checkClamAV,
  checkFibu,
} from '@/server/health/bereitschaft';
import { bedient } from '@/lib/prozess';

const CACHE_TTL_MS = 5_000;

interface CachedHealth {
  expires: number;
  payload: { status: 'ok' | 'degraded'; timestamp: string };
  httpStatus: 200 | 503;
}

// In-process-Memo — überlebt nur die Worker-Lifetime, was für Container-
// Liveness-Probes genau richtig ist (ein neuer Process startet mit frischem
// Cache und macht direkt einen echten Check).
let cache: CachedHealth | null = null;
let inflight: Promise<CachedHealth> | null = null;

async function computeHealth(): Promise<CachedHealth> {
  const [postgres, redis, objectStore, clamav, fibu] = await Promise.all([
    checkPostgres(),
    checkRedis(),
    checkObjectStore(),
    bedient('kanzlei') ? checkClamAV() : null,
    bedient('kanzlei') ? checkFibu() : null,
  ]);
  const allOk = [postgres, redis, objectStore, clamav, fibu].every((dienst) => dienst?.ok ?? true);
  return {
    expires: Date.now() + CACHE_TTL_MS,
    payload: {
      status: allOk ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
    },
    httpStatus: allOk ? 200 : 503,
  };
}

export async function GET() {
  if (cache && cache.expires > Date.now()) {
    return NextResponse.json(cache.payload, {
      status: cache.httpStatus,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  // Single-flight: parallele Requests warten alle auf denselben compute-Lauf,
  // statt jeweils einen neuen zu starten. Verhindert auch unter Last den
  // Backend-Hammer.
  if (!inflight) {
    inflight = computeHealth().finally(() => {
      inflight = null;
    });
  }
  const fresh = await inflight;
  cache = fresh;
  return NextResponse.json(fresh.payload, {
    status: fresh.httpStatus,
    headers: { 'Cache-Control': 'no-store' },
  });
}
