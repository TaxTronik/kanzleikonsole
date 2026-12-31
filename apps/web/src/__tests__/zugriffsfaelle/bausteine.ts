// Datensätze am vertraulichen Mandanten, die mehrere Bereiche brauchen.

import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { schliesseUploadsAb } from '@/server/documents/__tests__/upload-abschluss';
import { GEHEIM, type Kanzlei } from './kanzlei';
import { welt } from './welt';

export const PDF = Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

/** Dokument mit einer geprüften Fassung, deren Bytes im ersetzten Object Store liegen. */
export async function dokument(
  k: Kanzlei,
  daten: Partial<Prisma.DocumentUncheckedCreateInput> = {},
) {
  const { id } = await k.owner.document.create({
    data: {
      tenantId: k.tenantId,
      clientId: k.vertraulich.id,
      title: `Beleg ${GEHEIM}`,
      classification: 'GENERAL',
      mimeType: 'application/pdf',
      ...daten,
    },
  });
  const key = `tenants/${k.tenantId}/none/${id}/${randomUUID()}`;
  welt.objekte.set(`general/${key}`, PDF);
  const fassung = await k.owner.documentVersion.create({
    data: {
      documentId: id,
      versionNo: 1,
      storageBucket: 'general',
      storageKey: key,
      storageVersionId: 'v1',
      sha256: createHash('sha256').update(PDF).digest(),
      sizeBytes: BigInt(PDF.byteLength),
      scanStatus: 'CLEAN',
      scanCompletedAt: new Date(),
      mimeType: 'application/pdf',
      createdById: k.personen.zustaendig,
    },
  });
  return { id, fassungId: fassung.id };
}

/** Prüft die offenen Uploads aus dem Portal wie der Worker. */
export const workerPrueftUploads = (k: Kanzlei) =>
  schliesseUploadsAb(k.owner, k.tenantId, {
    speicher: {
      objects: {
        get: (ort) => {
          const bytes = welt.objekte.get(ort);
          return bytes && { bytes: Buffer.from(bytes), versionId: null };
        },
        set: (ort, { bytes }) => welt.objekte.set(ort, bytes),
        delete: (ort) => welt.objekte.delete(ort),
      },
    },
  });

/** Anfrage an einen Route-Handler. */
export const anfrage = (pfad: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(new URL(pfad, 'http://localhost:3000'), init);

/** Pfadangaben eines Route-Handlers. */
export const pfad = <T extends Record<string, string>>(params: T) => ({
  params: Promise.resolve(params),
});
