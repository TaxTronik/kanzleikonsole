// =============================================================================
// Prisma-Client als Singleton.
//
// Verbindet ausschließlich über DATABASE_APP_URL (eingeschränkte Role mit RLS).
// =============================================================================

import { buildAppClient } from './app-client';
import type { PrismaClientInstance } from './prisma-client';

export type PrismaClient = PrismaClientInstance;

declare global {
  // `var` is intentional for ambient globalThis augmentation.
  // noinspection ES6ConvertVarToLetConst
  var __taxtronikPrisma: PrismaClient | undefined;
}

// Hot-Reload-sicherer Singleton in Dev.
export const prisma: PrismaClient = globalThis.__taxtronikPrisma ?? buildAppClient();

if (process.env['NODE_ENV'] !== 'production') {
  globalThis.__taxtronikPrisma = prisma;
}
