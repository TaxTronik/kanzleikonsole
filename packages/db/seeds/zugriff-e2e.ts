// Vertraulicher Mandant für apps/e2e/tests/32-vertraulicher-mandant.spec.ts.
// Fachkatalog: ACCESS-CLIENT-MODE-001
//
// Zuständig ist nur der Seed-Admin. Die Person ohne Zugriff ist die Erfasserin aus
// fibu-e2e.ts: Mitarbeiterin ohne Leitungsrolle, diesem Mandanten nicht zugeordnet. Ein
// weiteres Konto würde die Personenlisten der übrigen Specs ändern.
//
// Alle Titel enthalten „Probe Vertraulich“, damit eine Suche alles findet. Ein Dokument
// lädt die Spec selbst hoch, denn der Seed schreibt nicht in den Dokumentenspeicher.
import type { PrismaClient } from '@prisma/client';
import { ensureActiveFixtureClient, ensureDependencyWorkflow } from './expansion-e2e';

export const VERTRAULICHER_E2E_MANDANT = {
  datevNo: '19998',
  name: 'Probe Vertraulich GmbH',
} as const;

const TAG = 24 * 60 * 60 * 1000;

export async function ensureZugriffE2eFixtures(
  prisma: PrismaClient,
  { tenantId, adminId }: { tenantId: string; adminId: string },
): Promise<void> {
  const { id: clientId } = await ensureActiveFixtureClient(prisma, {
    tenantId,
    adminId,
    ...VERTRAULICHER_E2E_MANDANT,
  });
  await prisma.client.update({ where: { id: clientId }, data: { vertraulich: true } });

  // Ohne Benachrichtigungen, damit der Worker ihm keine Mail schickt.
  const email = 'probe.vertraulich@example.test';
  await prisma.clientContact.upsert({
    where: { tenantId_clientId_email: { tenantId, clientId, email } },
    update: { active: true },
    create: {
      tenantId,
      clientId,
      email,
      fullName: 'Kontakt Probe Vertraulich',
      active: true,
      notificationsEnabled: false,
    },
  });

  // Fällig bleiben Frist und Anforderung auch nach einem Wiederholungslauf in der Zukunft.
  const heute = new Date(new Date().toISOString().slice(0, 10));
  const faellig = new Date(heute.getTime() + 14 * TAG);
  const frist = { tenantId, clientId, kind: 'KST_ERKLAERUNG', period: '2025' } as const;
  await prisma.taxDeadline.upsert({
    where: { tenantId_clientId_kind_period: frist },
    update: { dueDate: faellig },
    create: { ...frist, dueDate: faellig },
  });

  const titel = 'Unterlagen Probe Vertraulich';
  const anforderung = await prisma.request.findFirst({
    where: { tenantId, clientId, title: titel },
  });
  if (anforderung) {
    await prisma.request.update({ where: { id: anforderung.id }, data: { dueAt: faellig } });
  } else {
    await prisma.request.create({
      data: {
        tenantId,
        clientId,
        title: titel,
        description: 'Anforderung an den vertraulichen Mandanten.',
        createdByStaff: adminId,
        dueAt: faellig,
      },
    });
  }

  await ensureDependencyWorkflow(prisma, {
    tenantId,
    clientId,
    adminId,
    name: 'Abschluss Probe Vertraulich',
    itemTitle: 'Prüfung Probe Vertraulich',
  });

  const number = 'PROBE-VERTRAULICH-1';
  await prisma.invoice.upsert({
    where: { tenantId_number: { tenantId, number } },
    update: { issueDate: heute, dueDate: faellig },
    create: {
      tenantId,
      clientId,
      number,
      issueDate: heute,
      dueDate: faellig,
      subject: 'Beratung Probe Vertraulich',
      netAmount: '100.00',
      vatAmount: '19.00',
      totalAmount: '119.00',
      vatRate: '19.00',
      createdByStaff: adminId,
    },
  });
}
