// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-STAFF-PERMISSION-001
//
// Prompt-Vorlagen gelten kanzleiweit. Anlegen und Löschen steht deshalb wie bei
// den übrigen Vorlagen im Audit-Protokoll, ein Löschen ohne Treffer nicht. Löschen
// darf jede Person ihre eigene Vorlage; jede andere nur Admin und Partner.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';

vi.mock('@/server/container', async () => {
  const { EvidenceService, LocalTimestampAdapter } = await import('@taxtronik/evidence');
  return { evidenceService: new EvidenceService(new LocalTimestampAdapter()) };
});

import {
  createPromptTemplate,
  deletePromptTemplate,
  listPromptTemplates,
} from '../prompt-templates';
import { riskDbFixture, type RiskDbFixture } from './risk-db-fixture';

const NUR_LEITUNG = 'Löschen können sie nur Admin oder Partner.';

dbSuite('Prompt-Vorlagen', () => {
  let f: RiskDbFixture;
  let leitungId: string;
  beforeAll(async () => {
    f = await riskDbFixture();
    const person = await f.owner.staffUser.create({
      data: {
        tenantId: f.tenantId,
        email: `leitung-${randomUUID()}@example.test`,
        fullName: 'Lena Probe',
        passwordHash: 'x',
        roles: { create: { role: 'PARTNER' } },
      },
    });
    leitungId = person.id;
  });
  afterAll(() => f?.close());

  const anna = () => ({ ctx: f.ctx, isAdmin: false });
  const max = () => ({ ctx: f.kollegeCtx, isAdmin: false });
  const leitung = () => ({ ctx: { ...f.ctx, actorId: leitungId }, isAdmin: true });
  const vorhanden = async (id: string) =>
    (await f.owner.riskPromptTemplate.count({ where: { id } })) === 1;
  const loeschungen = (id: string) =>
    f.owner.auditLog.count({
      where: { tenantId: f.tenantId, resourceId: id, action: 'risk.prompt_template.deleted' },
    });
  const ohneErsteller = () =>
    f.owner.riskPromptTemplate.create({
      data: { tenantId: f.tenantId, title: 'Altbestand', body: 'Prüfe alles.' },
      select: { id: true },
    });

  it('protokolliert Anlegen und Löschen je einmal, ohne den Prompt-Text', async () => {
    const { id } = await createPromptTemplate(f.ctx, { title: 'Prüfung', body: 'Prüfe alles.' });
    await deletePromptTemplate(anna(), id);
    await deletePromptTemplate(anna(), id);

    const eintraege = await f.owner.auditLog.findMany({
      where: { tenantId: f.tenantId, resourceId: id },
      orderBy: { id: 'asc' },
      select: { action: true, actorId: true, after: true },
    });
    expect(eintraege).toEqual([
      { action: 'risk.prompt_template.created', actorId: f.staffId, after: { title: 'Prüfung' } },
      { action: 'risk.prompt_template.deleted', actorId: f.staffId, after: null },
    ]);
  });

  it('lässt eine fremde Vorlage nur Admin und Partner löschen', async () => {
    const { id } = await createPromptTemplate(f.ctx, { title: 'Von Anna', body: 'Prüfe alles.' });
    await anwendungAbgewiesen(deletePromptTemplate(max(), id), NUR_LEITUNG);
    expect(await vorhanden(id)).toBe(true);
    expect(await loeschungen(id)).toBe(0);

    await deletePromptTemplate(leitung(), id);
    expect(await vorhanden(id)).toBe(false);
    expect(await loeschungen(id)).toBe(1);
  });

  it('behandelt eine Vorlage ohne vermerkten Ersteller als fremde', async () => {
    const { id } = await ohneErsteller();
    await anwendungAbgewiesen(deletePromptTemplate(anna(), id), NUR_LEITUNG);
    // Ohne Person zeigt die Datenbank die Vorlage gar nicht erst.
    const ohnePerson = { ctx: { ...f.ctx, actorId: null }, isAdmin: false };
    expect(await listPromptTemplates(ohnePerson)).toEqual([]);
    await deletePromptTemplate(ohnePerson, id);
    expect(await vorhanden(id)).toBe(true);
    expect(await loeschungen(id)).toBe(0);
    await deletePromptTemplate(leitung(), id);
    expect(await vorhanden(id)).toBe(false);
  });

  it('sagt der Oberfläche je Vorlage, ob die Person sie löschen darf', async () => {
    const eigene = await createPromptTemplate(f.ctx, { title: 'Liste', body: 'Prüfe alles.' });
    const alte = await ohneErsteller();
    expect(eigene.canDelete).toBe(true);
    const loeschbar = async (person: ReturnType<typeof anna>) => {
      const liste = await listPromptTemplates(person);
      return [eigene, alte].map(({ id }) => liste.find((t) => t.id === id)?.canDelete);
    };
    expect(await loeschbar(anna())).toEqual([true, false]);
    expect(await loeschbar(max())).toEqual([false, false]);
    expect(await loeschbar(leitung())).toEqual([true, true]);
  });
});
