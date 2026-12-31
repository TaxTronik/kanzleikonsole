// Fachkatalog: FIBU-AKTEUR-001, FIBU-NACHWEIS-001, ACCESS-CLIENT-MODE-001
//
// Prüferansicht durch ihren echten Einstieg gegen PostgreSQL mit der App-Rolle: Liste der
// Freigaben, Mandantenname, Belege und Download eines Prüferkontos. fibu ist als
// HTTP-Dienst ersetzt und entscheidet über die Freigabe; die Konsole liefert dazu nur, was
// ihre Funktionen für Prüferkonten hergeben. Die Prüfung läuft zusätzlich mit einer
// Datenbank, die dem Konto Mandanten und Dokumente verbirgt.
import '@/__tests__/zugriffsfaelle/umgebung';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { prisma, withTenantContext } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { anwendungAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import { dokument, PDF, anfrage, pfad } from '@/__tests__/zugriffsfaelle/bausteine';
import { neueKanzlei, type Kanzlei, type Mandant } from '@/__tests__/zugriffsfaelle/kanzlei';
import { welt } from '@/__tests__/zugriffsfaelle/welt';
import { renderServerMarkup } from '@/__tests__/render-helpers';
import {
  prueferBindungenTx,
  prueferFassungTx,
  prueferMandantenTx,
} from '@/server/fibu/pruefer-konsole';
import type { StaffSession } from '@/server/auth/staff';

vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => '/staff/pruefer',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import FreigabenPage from '../page';
import BelegePage from '../[grantId]/belege/page';
import { GET as belegGET } from '../[grantId]/belege/[dokumentId]/route';
import { GET as exportGET } from '../[grantId]/exporte/[exportId]/route';

interface Gebunden {
  id: string;
  fassungId: string;
  bindungId: string;
  referenz: { dokumentId: string; versionId: string; sha256: string };
}

dbSuite.each([
  ['kanzleiweit sichtbar', false],
  ['Mandanten verborgen', true],
])('Prüferansicht und Download mit Prüferkonto, %s', (_name, grenze) => {
  if (grenze) {
    mandantengrenze('client', 'document', 'document_version', 'fibu_document_reference');
  }
  let k!: Kanzlei;
  let prueferId = '';
  /** Freigaben, die fibu dem Konto gerade nennt: Freigabe zu Mandant. */
  const freigaben = new Map<string, string>();
  /** Belege, die fibu zu jeder Freigabe nennt. */
  let belege: Gebunden['referenz'][] = [];

  const grant = (id: string, mandantId: string) => ({
    id,
    mandantId,
    validFrom: '2026-01-01',
    validUntil: '2027-12-31',
    taxScopes: ['VAT_ADVANCE'],
  });
  const beleg = (referenz: Gebunden['referenz']) => ({
    beleg: referenz,
    documentType: 'INVOICE',
    logicalReference: null,
    allocations: [],
  });
  const NICHT_GEFUNDEN = () =>
    Response.json({ ok: false, fehler: { code: 'NICHT_GEFUNDEN' } }, { status: 404 });

  /** fibu: Freigabeliste, eine Freigabe, ihre Belege und Exporte. */
  function fibu(url: string): Response {
    const [freigabeId, bereich, id] = new URL(url).pathname
      .replace('/v1/pruefer/freigaben', '')
      .split('/')
      .slice(1) as [string?, string?, string?];
    if (!freigabeId) {
      const grants = [...freigaben].map(([frei, mandant]) => grant(frei, mandant));
      return Response.json({ ok: true, daten: { grants } });
    }
    const mandantId = freigaben.get(freigabeId);
    if (!mandantId) return NICHT_GEFUNDEN();
    if (bereich === 'zugriff')
      return Response.json({ ok: true, daten: { grant: grant(freigabeId, mandantId) } });
    if (bereich === 'belege' && !id)
      return Response.json({
        ok: true,
        daten: { total: belege.length, page: 1, pages: 1, documents: belege.map(beleg) },
      });
    if (bereich === 'belege') {
      const treffer = belege.find((b) => b.dokumentId === id);
      return treffer
        ? Response.json({ ok: true, daten: { document: beleg(treffer) } })
        : NICHT_GEFUNDEN();
    }
    // Exporte nennt fibu unter eigener ID; das Archiv ist ein Dokument der Konsole.
    return Response.json({
      ok: true,
      daten: {
        export: {
          id,
          exportType: 'GOBD_Z3',
          periodFrom: '2026-01-01',
          periodTo: '2026-12-31',
          completedAt: '2026-12-18T09:00:00.000Z',
          archiveSha256: null,
          manifestHash: null,
          dokument: belege[0] ?? null,
        },
      },
    });
  }

  async function gebunden(
    mandant: Mandant,
    title: string,
    { payroll = false, offen = true } = {},
  ): Promise<Gebunden> {
    const { id, fassungId } = await dokument(k, {
      clientId: mandant.id,
      title,
      classification: 'GOBD_INVOICE',
    });
    const { sha256 } = await k.owner.documentVersion.findUniqueOrThrow({
      where: { id: fassungId },
    });
    const person = k.personen.zustaendig;
    const { id: bindungId } = await k.owner.fibuDocumentReference.create({
      data: {
        tenantId: k.tenantId,
        clientId: mandant.id,
        documentId: id,
        documentVersionId: fassungId,
        sha256,
        fibuSubject: 'BELEG',
        fibuBelegZweck: 'FIBU_BELEG',
        vonArt: 'KANZLEI',
        vonId: person,
        createdBy: person,
      },
    });
    if (!offen) {
      await k.owner.fibuDocumentReference.update({
        where: { id: bindungId },
        data: { releasedAt: new Date(), releasedBy: person, releaseReason: 'ENTFERNT' },
      });
    }
    if (payroll) {
      await k.owner.document.update({ where: { id }, data: { requiresPayrollAccess: true } });
    }
    const hex = Buffer.from(sha256).toString('hex');
    return {
      id,
      fassungId,
      bindungId,
      referenz: { dokumentId: id, versionId: fassungId, sha256: hex },
    };
  }

  /** Neue Freigabe; jeder Test nennt eigene Belege. */
  function freigabe(mandant: Mandant, ...umfang: Gebunden[]): string {
    const id = randomUUID();
    freigaben.set(id, mandant.id);
    belege = umfang.map((b) => b.referenz);
    return id;
  }
  const belegseite = (grantId: string) =>
    renderServerMarkup(
      BelegePage({ params: Promise.resolve({ grantId }), searchParams: Promise.resolve({}) }),
    );
  const abruf = (grantId: string, dokumentId: string) =>
    belegGET(anfrage('/staff/pruefer/x'), pfad({ grantId, dokumentId }));
  const abrufe = (resourceId: string) =>
    k.owner.auditLog.findMany({
      where: { resourceId, action: 'document.download' },
      select: { actorId: true, actorType: true },
    });

  beforeAll(async () => {
    k = await neueKanzlei();
    prueferId = (
      await k.owner.staffUser.create({
        data: {
          tenantId: k.tenantId,
          email: `pruefer-${randomUUID()}@example.test`,
          fullName: 'Erika Beispiel',
          passwordHash: 'synthetisch',
          accountKind: 'FIBU_AUDITOR',
        },
      })
    ).id;
  }, 60_000);
  beforeEach(() => {
    freigaben.clear();
    belege = [];
    welt.http = fibu;
    welt.pruefersitzung = {
      user: {
        id: prueferId,
        staffId: prueferId,
        tenantId: k.tenantId,
        roles: [],
        permissions: [],
        accountKind: 'FIBU_AUDITOR',
      },
      expires: new Date(Date.now() + 3_600_000).toISOString(),
    } as unknown as StaffSession;
  });
  afterAll(async () => {
    welt.http = null;
    welt.pruefersitzung = null;
    await Promise.all([prisma.$disconnect(), prismaOwner.$disconnect()]);
  });

  it('nennt in der Liste die Mandanten der Freigaben, auch vertrauliche, sonst keinen', async () => {
    const frei = freigabe(k.vertraulich);
    const anonym = await k.neuerMandant(false, { allowActive: false });
    await k.owner.client.update({
      where: { id: anonym.id },
      data: { anonymizedAt: new Date(), name: 'Anonymisiert' },
    });
    const verborgen = freigabe(anonym);
    const html = await renderServerMarkup(FreigabenPage());
    expect(html).toContain('Vertraulich-Muster GmbH');
    expect(html).toContain(`/staff/pruefer/${frei}`);
    expect(html).not.toContain(verborgen);
    expect(html).not.toContain('Offen-Muster');
    await anwendungAbgewiesen(belegseite(verborgen), /NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  it('zeigt Titel und liefert die Datei mit einem Prüfeintrag des Prüferkontos', async () => {
    const rechnung = await gebunden(k.vertraulich, 'Eingangsrechnung 7');
    const frei = freigabe(k.vertraulich, rechnung);
    const html = await belegseite(frei);
    expect(html).toContain('Vertraulich-Muster GmbH');
    expect(html).toContain('Eingangsrechnung 7');
    expect(html).toContain(`/staff/pruefer/${frei}/belege/${rechnung.id}`);

    const antwort = await abruf(frei, rechnung.id);
    expect(antwort.status).toBe(200);
    expect(antwort.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await antwort.arrayBuffer())).toEqual(PDF);
    expect(await abrufe(rechnung.id)).toEqual([{ actorId: prueferId, actorType: 'STAFF' }]);

    const archiv = await exportGET(
      anfrage('/staff/pruefer/x'),
      pfad({ grantId: frei, exportId: randomUUID() }),
    );
    expect(archiv.status).toBe(200);
    expect(await abrufe(rechnung.id)).toHaveLength(2);
  });

  it('liefert nichts ohne offene Bindung beim Mandanten der Freigabe, auch wenn fibu es nennt', async () => {
    const gegenprobe = await gebunden(k.offen, 'Beleg im Umfang');
    const faelle = {
      geloest: await gebunden(k.offen, 'Beleg gelöst', { offen: false }),
      lohn: await gebunden(k.offen, 'Beleg Lohn', { payroll: true, offen: false }),
      fremd: await gebunden(k.vertraulich, 'Beleg fremd'),
    };
    const { id, fassungId } = await dokument(k, {
      clientId: k.offen.id,
      title: 'Beleg ungebunden',
    });
    const ungebunden = {
      ...gegenprobe,
      id,
      referenz: { ...gegenprobe.referenz, dokumentId: id, versionId: fassungId },
    };
    const alle = [...Object.values(faelle), ungebunden];
    const frei = freigabe(k.offen, gegenprobe, ...alle);
    const html = await belegseite(frei);
    expect(html).toContain('Beleg im Umfang');
    expect(html).not.toMatch(/Beleg (gelöst|Lohn|fremd|ungebunden)/);
    for (const fall of alle) {
      expect((await abruf(frei, fall.id)).status, fall.id).toBe(404);
      expect(await abrufe(fall.id)).toEqual([]);
    }
    expect((await abruf(frei, gegenprobe.id)).status).toBe(200);
  });

  it('ohne Freigabe in fibu gibt es weder Seite noch Datei', async () => {
    const rechnung = await gebunden(k.offen, 'Nach dem Widerruf');
    const frei = freigabe(k.offen, rechnung);
    expect((await abruf(frei, rechnung.id)).status).toBe(200);
    freigaben.clear();
    await anwendungAbgewiesen(belegseite(frei), /NEXT_HTTP_ERROR_FALLBACK;404/);
    await anwendungAbgewiesen(abruf(frei, rechnung.id), /NEXT_HTTP_ERROR_FALLBACK;404/);
    expect(await abrufe(rechnung.id)).toHaveLength(1);
  });

  it('die Funktionen antworten nur einem aktiven Prüferkonto der Kanzlei', async () => {
    const { id, fassungId } = await gebunden(k.offen, 'Nur für Prüferkonten');
    const lesen = (
      actorId: string,
      actorType: 'STAFF' | 'CLIENT_CONTACT' | 'SYSTEM' = 'STAFF',
      tenantId = k.tenantId,
    ) =>
      withTenantContext({ tenantId, actorId, actorType }, async (tx) => ({
        mandanten: (await prueferMandantenTx(tx, [k.offen.id])).size,
        dokumente: (await prueferBindungenTx(tx, k.offen.id, [id], [])).length,
        fassung:
          (await prueferFassungTx(tx, {
            mandantId: k.offen.id,
            dokumentId: id,
            versionId: fassungId,
          })) !== null,
      }));
    const NICHTS = { mandanten: 0, dokumente: 0, fassung: false };
    expect(await lesen(prueferId)).toEqual({ mandanten: 1, dokumente: 1, fassung: true });
    for (const person of Object.values(k.personen)) expect(await lesen(person)).toEqual(NICHTS);
    expect(await lesen(prueferId, 'CLIENT_CONTACT')).toEqual(NICHTS);
    expect(await lesen(prueferId, 'SYSTEM')).toEqual(NICHTS);
    const andere = await k.owner.tenant.create({
      data: { slug: `pruefer-${randomUUID()}`, name: 'Kanzlei Probe' },
    });
    expect(await lesen(prueferId, 'STAFF', andere.id)).toEqual(NICHTS);

    await k.owner.staffUser.update({ where: { id: prueferId }, data: { active: false } });
    try {
      expect(await lesen(prueferId)).toEqual(NICHTS);
    } finally {
      await k.owner.staffUser.update({ where: { id: prueferId }, data: { active: true } });
    }
  });
});
