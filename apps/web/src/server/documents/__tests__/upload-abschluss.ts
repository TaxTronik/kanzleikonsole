// Stellt für Web-Suiten den Abschluss durch den Worker nach (apps/worker/src/jobs/upload-abschluss.ts):
// Die offenen Uploads einer Kanzlei erhalten Prüfergebnis und Fassung im Speicher, die Datei liegt
// danach an ihrem Ziel. Den Job selbst prüft apps/worker/src/jobs/__tests__/upload-abschluss-db.test.ts.
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

interface Objekt {
  bytes: Buffer;
  versionId: string | null;
}
interface Speicher<O extends Objekt> {
  objects: {
    get: (ort: string) => O | undefined;
    set: (ort: string, objekt: O) => unknown;
    delete: (ort: string) => unknown;
  };
}

export async function schliesseUploadsAb<O extends Objekt = Objekt>(
  owner: PrismaClient,
  tenantId: string,
  { speicher, abweisen = false }: { speicher?: Speicher<O>; abweisen?: boolean } = {},
): Promise<number> {
  const jetzt = new Date();
  const [fassungen, anlagen, lohn] = await Promise.all([
    owner.documentVersion.findMany({
      where: { scanStatus: 'PENDING', immutable: false, document: { tenantId } },
      select: { id: true, storageBucket: true, storageKey: true },
    }),
    owner.portalInboxAttachment.findMany({
      where: { tenantId, scanStatus: 'PENDING' },
      select: { id: true, storageBucket: true, storageKey: true },
    }),
    owner.payrollAttachment.findMany({
      where: { tenantId, status: 'PENDING', audience: { not: 'STAFF' } },
      select: { id: true, storageBucket: true, storageKey: true },
    }),
  ]);
  const lege = (zeile: { storageBucket: string; storageKey: string }): string => {
    const versionId = `object-${randomUUID()}`;
    const datei = speicher?.objects.get(`eingang/${zeile.storageKey}`);
    speicher?.objects.delete(`eingang/${zeile.storageKey}`);
    if (datei && !abweisen) {
      speicher!.objects.set(`${zeile.storageBucket}/${zeile.storageKey}`, { ...datei, versionId });
    }
    return versionId;
  };
  for (const zeile of fassungen) {
    const storageVersionId = lege(zeile);
    await owner.documentVersion.update({
      where: { id: zeile.id },
      data: abweisen
        ? { scanStatus: 'INFECTED', scanCompletedAt: jetzt }
        : {
            scanStatus: 'CLEAN',
            scanCompletedAt: jetzt,
            storageVersionId,
            immutable: zeile.storageBucket !== 'general',
          },
    });
    if (!abweisen) {
      await owner.clientAssistanceOutput.updateMany({
        where: { documentVersionId: zeile.id, status: 'PENDING' },
        data: { status: 'READY', completedAt: jetzt },
      });
    }
  }
  for (const zeile of anlagen) {
    const storageVersionId = lege(zeile);
    await owner.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_actor_type', 'SYSTEM', true)`;
      await tx.portalInboxAttachment.update({
        where: { id: zeile.id },
        data: abweisen ? { scanStatus: 'BLOCKED' } : { scanStatus: 'CLEAN', storageVersionId },
      });
    });
  }
  for (const zeile of lohn) {
    const storageVersionId = lege(zeile);
    await owner.payrollAttachment.update({
      where: { id: zeile.id },
      data: abweisen ? { status: 'BLOCKED' } : { status: 'COMPLETE', storageVersionId },
    });
  }
  return fassungen.length + anlagen.length + lohn.length;
}
