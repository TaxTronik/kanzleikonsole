// Fachkatalog: ACCESS-CLIENT-MODE-001, ACCESS-SEARCH-SCOPE-001
import { expect } from 'vitest';
import { fall, nenntDenMandanten, ohneDenMandanten, pruefeZugriff } from './pruefe';
import { GET as belegeExport } from '@/app/api/staff/clients/[id]/datev-belege-export/route';
import { GET as mandantensuche } from '@/app/api/staff/clients/search/route';
import { GET as suche, type SearchResult } from '@/app/api/staff/search/route';
import { anfrage, dokument, pfad } from './bausteine';
import { GEHEIM, type Kanzlei } from './kanzlei';

const OFFEN = 'Offen-Muster';
const ARTEN = ['client', 'document', 'invoice', 'request'];

/** Je Mandant ein Treffer jeder Art für den Suchbegriff „Muster“. */
async function treffer({ owner, tenantId, personen, ...k }: Kanzlei) {
  for (const [clientId, name] of [
    [k.vertraulich.id, GEHEIM],
    [k.offen.id, OFFEN],
  ] as const) {
    const basis = { tenantId, clientId, createdByStaff: personen.zustaendig };
    await owner.request.create({
      data: { ...basis, title: `Anforderung ${name}`, description: 'Bitte Belege einreichen.' },
    });
    await owner.invoice.create({
      data: {
        ...basis,
        number: `R-${name}`,
        subject: `Beratung ${name}`,
        issueDate: new Date('2026-03-01'),
        dueDate: new Date('2026-03-15'),
        netAmount: '100.00',
        vatAmount: '19.00',
        totalAmount: '119.00',
        vatRate: '19.00',
      },
    });
    await owner.document.create({
      data: {
        tenantId,
        clientId,
        title: `Beleg ${name}`,
        classification: 'GENERAL',
        mimeType: 'application/pdf',
      },
    });
  }
}

/** Arten der Treffer, deren Titel `name` nennt. */
const arten = async (antwort: unknown, name: string) => {
  const { results } = (await (antwort as Response).clone().json()) as { results: SearchResult[] };
  return results
    .filter(({ title }) => title.includes(name))
    .map(({ type }) => type)
    .sort();
};

pruefeZugriff('Suche und Belegexport', [
  fall(mandantensuche)({
    variante: 'clients/search',
    angaben: () => [anfrage('/api/staff/clients/search?q=Muster')],
    abweisung: async (antwort) => {
      await ohneDenMandanten(antwort);
      expect(await (antwort as Response).clone().text()).toContain(OFFEN);
    },
    liest: nenntDenMandanten,
  }),
  // Vorschläge ohne Suchbegriff gehen von jeder Zuordnung aus; VERTRETER gibt keinen Zugriff.
  fall(mandantensuche)({
    variante: 'clients/search, eigene Zuordnungen',
    vorbereiten: ({ owner, tenantId, vertraulich, personen }) =>
      owner.clientResponsibility.create({
        data: { tenantId, clientId: vertraulich.id, staffId: personen.fremd, role: 'VERTRETER' },
      }),
    angaben: () => [anfrage('/api/staff/clients/search')],
    abweisung: ohneDenMandanten,
    liest: nenntDenMandanten,
  }),
  fall(suche)({
    variante: 'search',
    vorbereiten: treffer,
    angaben: () => [anfrage('/api/staff/search?q=Muster')],
    abweisung: async (antwort) => {
      await ohneDenMandanten(antwort);
      expect(await arten(antwort, OFFEN)).toEqual(ARTEN);
    },
    liest: async (antwort) => expect(await arten(antwort, GEHEIM)).toEqual(ARTEN),
  }),
  fall(belegeExport)({
    variante: 'clients/[id]/datev-belege-export',
    vorbereiten: (k) => dokument(k, { classification: 'GOBD_TAX' }),
    angaben: (_k, _v, id) => [
      anfrage(`/api/staff/clients/${id}/datev-belege-export`),
      pfad({ id }),
    ],
    liest: async (antwort) => {
      expect(antwort).toMatchObject({ status: 200 });
      expect(await (antwort as Response).clone().text()).toContain('belege/0001_');
    },
  }),
]);
