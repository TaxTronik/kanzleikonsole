// Fachkatalog: INV-NUMBER-ALLOCATION-001, ACCESS-CLIENT-MODE-001
//
// Nummernkreis gegen PostgreSQL mit der App-Rolle: Er gehört der Kanzlei und zählt auch
// Rechnungen von Mandanten, die die Datenbank vor der handelnden Person verbirgt.
import '@/__tests__/zugriffsfaelle/umgebung';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, withTenantContext, type TenantContext, type TxClient } from '@taxtronik/db';
import { prismaOwner } from '@taxtronik/db/owner-client';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { mandantengrenze } from '@taxtronik/db/testing/mandantengrenze';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import { PDF } from '@/__tests__/zugriffsfaelle/bausteine';
import { neueKanzlei, type Kanzlei, type Person } from '@/__tests__/zugriffsfaelle/kanzlei';
import { formular } from '@/__tests__/zugriffsfaelle/pruefe';
import { welt } from '@/__tests__/zugriffsfaelle/welt';
import {
  createInvoiceAction,
  uploadExternalInvoiceAction,
} from '@/app/staff/(protected)/invoices/actions';
import { berlinTodayUtcMidnight } from '@/lib/fmt';
import { allocateInvoiceNumber, isInvoiceNumberTakenTx } from '../number';

const HEUTE = berlinTodayUtcMidnight();
const JAHR = HEUTE.getUTCFullYear();
const TAG = HEUTE.toISOString().slice(0, 10);

dbSuite('Rechnungsnummern der Kanzlei', () => {
  let k: Kanzlei;

  const als = <T>(person: Person, lauf: (tx: TxClient) => Promise<T>) =>
    withTenantContext(
      { tenantId: k.tenantId, actorId: k.personen[person], actorType: 'STAFF' },
      lauf,
    );
  /** Rechnung des vertraulichen Mandanten, etwa aus der früheren Vergabe von Hand. */
  const bestand = (number: string) =>
    k.owner.invoice.create({
      data: {
        tenantId: k.tenantId,
        clientId: k.vertraulich.id,
        number,
        subject: 'Beratung',
        issueDate: HEUTE,
        dueDate: HEUTE,
        netAmount: 100,
        vatAmount: 19,
        totalAmount: 119,
        createdByStaff: k.personen.leitung,
      },
    });
  const modus = (invoiceMode: 'IN_APP' | 'EXTERNAL') =>
    k.owner.tenantSetting.update({
      where: { tenantId_key: { tenantId: k.tenantId, key: 'modules' } },
      data: { value: { invoices: true, invoiceMode } },
    });
  const anlegen = () =>
    createInvoiceAction({
      clientId: k.offen.id,
      subject: 'Beratung',
      issueDate: TAG,
      dueDate: TAG,
      format: 'ZUGFERD',
      positions: [
        { description: 'Beratung', quantity: 1, unitPrice: 100, unit: 'Stück', vatRate: 19 },
      ],
    });
  const nummern = async () =>
    (
      await k.owner.invoice.findMany({
        where: { tenantId: k.tenantId, clientId: k.offen.id },
        orderBy: { number: 'asc' },
      })
    ).map(({ number }) => number);

  // Ausgestellte Rechnungen lassen sich nicht löschen; deshalb je Test eine Kanzlei.
  beforeEach(async () => {
    k = await neueKanzlei();
    welt.sitzung = k.sitzung('fremd');
  });
  afterAll(() => Promise.all([prismaOwner.$disconnect(), prisma.$disconnect()]));

  describe.each([
    ['alles sichtbar', false],
    ['gesperrte Rechnungen verborgen', true],
  ])('%s', (_name, grenze) => {
    if (grenze) mandantengrenze('client', 'invoice');

    it('beginnt das Jahr hinter der höchsten Nummer der ganzen Kanzlei', async () => {
      await modus('IN_APP');
      await bestand(`${JAHR}-0041`);
      await bestand(`${JAHR - 1}-0900`);
      await bestand(`${JAHR}-Alt-99`);
      expect(await anlegen()).toMatchObject({ ok: true });
      expect(await anlegen()).toMatchObject({ ok: true });
      expect(await nummern()).toEqual([`${JAHR}-0042`, `${JAHR}-0043`]);
    });

    it('meldet eine vergebene Fremdnummer, ohne den Mandanten zu nennen', async () => {
      await modus('EXTERNAL');
      await bestand('RE-4711');
      const hochladen = (number: string) =>
        uploadExternalInvoiceAction(
          {
            clientId: k.offen.id,
            number,
            subject: 'Beratung',
            issueDate: TAG,
            dueDate: TAG,
            totalAmount: 119,
            vatRatePct: 19,
          },
          formular({ pdf: new File([PDF], 'rechnung.pdf', { type: 'application/pdf' }) }),
        );
      welt.wirkungen.length = 0;
      expect(await hochladen('RE-4711')).toMatchObject({
        ok: false,
        error: 'Rechnungsnummer bereits vergeben.',
      });
      // Vor der Ablage: Die PDF ließe sich acht Jahre lang nicht löschen.
      expect(welt.wirkungen).toEqual([]);
      expect(await hochladen('RE-4712')).toMatchObject({ ok: true });
    });
  });

  it('vergibt gleichzeitig angelegten Rechnungen verschiedene Nummern', async () => {
    let freigeben = () => {};
    const frei = new Promise<void>((resolve) => (freigeben = resolve));
    let vergeben: (pid: number) => void = () => {};
    const bereit = new Promise<number>((resolve) => (vergeben = resolve));
    const erste = als('zustaendig', async (tx) => {
      const nummer = await allocateInvoiceNumber(tx, HEUTE);
      vergeben(await sitzung(tx));
      await frei;
      return nummer;
    });
    const halter = await bereit;
    const zweite = als('fremd', (tx) => allocateInvoiceNumber(tx, HEUTE));
    await wartetAufSperre(prismaOwner, halter, zweite);
    freigeben();
    expect(await Promise.all([erste, zweite])).toEqual([`${JAHR}-0001`, `${JAHR}-0002`]);
  });

  it('gibt die Nummer einer gescheiterten Anlage wieder frei', async () => {
    expect(await als('fremd', (tx) => allocateInvoiceNumber(tx, HEUTE))).toBe(`${JAHR}-0001`);
    await anwendungAbgewiesen(
      als('fremd', async (tx) => {
        expect(await allocateInvoiceNumber(tx, HEUTE)).toBe(`${JAHR}-0002`);
        throw new Error('Anlage gescheitert');
      }),
      'Anlage gescheitert',
    );
    expect(await als('fremd', (tx) => allocateInvoiceNumber(tx, HEUTE))).toBe(`${JAHR}-0002`);
  });

  it('verlangt eine Kanzleiperson mit dem passenden Recht', async () => {
    const { personen, owner, tenantId, offen } = k;
    const vergeben = (actorId: string, actorType: TenantContext['actorType'] = 'STAFF') =>
      withTenantContext({ tenantId, actorId, actorType }, (tx) => allocateInvoiceNumber(tx, HEUTE));
    const pruefen = (actorId: string, actorType: TenantContext['actorType'] = 'STAFF') =>
      withTenantContext({ tenantId, actorId, actorType }, (tx) =>
        isInvoiceNumberTakenTx(tx, 'RE-4711'),
      );
    const VERBOTEN = { sqlState: '42501', meldung: 'INVOICE_NUMBER_FORBIDDEN' };
    const rechte = { staffUserId: personen.fremd };
    await owner.staffPermission.deleteMany({
      where: { ...rechte, permission: { in: ['INVOICE_MANAGE', 'INVOICE_SEND'] } },
    });
    for (const [actorId, actorType] of [
      [personen.leitung, 'SYSTEM'],
      [offen.kontaktId, 'CLIENT_CONTACT'],
      [personen.fremd, 'STAFF'],
    ] as const) {
      await dbAbgewiesen(vergeben(actorId, actorType), VERBOTEN);
      await dbAbgewiesen(pruefen(actorId, actorType), VERBOTEN);
    }
    // Anlegen und Versenden sind getrennte Rechte.
    await owner.staffPermission.create({ data: { ...rechte, permission: 'INVOICE_SEND' } });
    await dbAbgewiesen(vergeben(personen.fremd), VERBOTEN);
    expect(await pruefen(personen.fremd)).toBe(false);
    await owner.staffPermission.create({ data: { ...rechte, permission: 'INVOICE_MANAGE' } });
    // ADMIN und PARTNER brauchen kein Einzelrecht.
    expect(await vergeben(personen.leitung)).toBe(`${JAHR}-0001`);
    expect(await pruefen(personen.leitung)).toBe(false);
  });
});
