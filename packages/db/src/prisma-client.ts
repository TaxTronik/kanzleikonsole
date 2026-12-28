// =============================================================================
// Prisma Client runtime interop.
//
// Prisma 7's generated @prisma/client is CommonJS-shaped in our host-side tsx
// scripts. Native ESM named imports such as
//   import { PrismaClient } from '@prisma/client'
// can therefore fail at runtime, while Vitest mocks often expose named exports
// without a default. This adapter accepts both shapes and keeps the workaround
// in one place.
// =============================================================================

import * as prismaClientNamespace from '@prisma/client';

type PrismaClientNamespace = typeof prismaClientNamespace;
type PrismaClientInterop = PrismaClientNamespace & {
  default?: PrismaClientNamespace;
};

const maybeDefault = Object.prototype.hasOwnProperty.call(prismaClientNamespace, 'default')
  ? (prismaClientNamespace as PrismaClientInterop).default
  : undefined;

const prismaClientModule = maybeDefault ?? prismaClientNamespace;

function readPrismaExport<K extends keyof PrismaClientNamespace>(
  key: K,
): PrismaClientNamespace[K] | undefined {
  return Object.prototype.hasOwnProperty.call(prismaClientModule, key)
    ? prismaClientModule[key]
    : undefined;
}

export const Prisma = readPrismaExport('Prisma') as PrismaClientNamespace['Prisma'];
export type PrismaClientInstance = prismaClientNamespace.Prisma.DefaultPrismaClient;

// Nicht generisch: Der generische Konstruktor des generierten Clients leitet je
// Aufruf Optionen, Log-Ebenen und Erweiterungen ab und erzeugt damit den
// größten Teil der Typinstanzen im Typecheck. Ein globales `omit` ändert den
// Ergebnistyp deshalb nicht; `$on` braucht beiAbfrage (testing/zugriffe.ts).
type PrismaClientConstructor = new (
  options: ConstructorParameters<PrismaClientNamespace['PrismaClient']>[0],
) => PrismaClientInstance;

export const PrismaClient = readPrismaExport('PrismaClient') as unknown as PrismaClientConstructor;
