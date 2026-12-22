// Fachkatalog: REQ-LIFECYCLE-001, AUDIT-HASH-CHAIN-001
//
// Eingehende n8n-Aufrufe der v1-Schnittstelle bis zur Datenbank: Mailtexte und
// Rechercheergebnisse stammen aus fremden Quellen und können NUL- und andere
// Steuerzeichen enthalten. PostgreSQL speichert kein NUL; der Aufruf endete mit
// HTTP 500, und die Antwort des Mandanten ging verloren.
// Ersetzt sind Log, Redis und die n8n-Zustellung.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/server/auth/staff', () => ({
  staffAuth: async () => null,
  fibuAuditorAuth: async () => null,
}));
vi.mock('@/server/auth/portal', () => ({ portalAuth: async () => null }));
// Reservieren, Abschließen und Freigeben der Request-ID gelingen immer.
vi.mock('@/server/redis', () => ({ getRedis: () => ({ eval: async () => 1 }) }));
vi.mock('@/server/n8n/emit', () => ({ emitN8nEvent: vi.fn(async () => ({ ok: true })) }));

import { prismaOwner as owner } from '@taxtronik/db';
import { POST as mailEingang } from '@/app/api/integrations/n8n/v1/request-inbound/route';
import { POST as recherche } from '@/app/api/integrations/n8n/v1/research-result/route';
import { createVerifiedLegalEntityGwgFixture } from '../../../../../../packages/db/src/__tests__/gwg-test-fixture';

const NUL = String.fromCharCode(0);
/** NUL, BEL, ESC, DEL und ein C1-Zeichen; Tabulator und Umbruch gehören zum Text. */
const STEUERZEICHEN = [0, 7, 27, 127, 133].map((code) => String.fromCharCode(code)).join('');

(enabled ? describe : describe.skip)('n8n-Eingänge mit Steuerzeichen (PostgreSQL)', () => {
  const token = `ttn8n_${randomBytes(36).toString('base64url')}`;
  const email = `anna-${randomUUID()}@example.test`;
  let tenantId = '';
  let clientId = '';
  let staffId = '';
  let keyId = '';

  beforeAll(async () => {
    const suffix = randomUUID();
    ({ id: tenantId } = await owner.tenant.create({
      data: { slug: `n8n-eingang-${suffix}`, name: 'n8n-Eingang' },
    }));
    await owner.tenantSetting.create({
      data: { tenantId, key: 'modules', value: { inboundMail: true, risk: true } },
    });
    ({ id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `leitung-${suffix}@example.test`,
        fullName: 'Person Leitung',
        passwordHash: 'x',
        roles: { create: { role: 'ADMIN' } },
      },
    }));
    ({ id: clientId } = await owner.client.create({
      data: { tenantId, kind: 'JURPERS', name: 'Max Beispiel GmbH' },
    }));
    await createVerifiedLegalEntityGwgFixture(owner, {
      tenantId,
      clientId,
      verifiedBy: staffId,
      registerNumber: `HRB-EINGANG-${suffix}`,
    });
    await owner.client.update({ where: { id: clientId }, data: { allowActive: true } });
    await owner.clientContact.create({
      data: { tenantId, clientId, fullName: 'Anna Muster', email },
    });
    ({ callbackKeyId: keyId } = await owner.n8nConnection.create({
      data: {
        tenantId,
        name: 'n8n',
        callbackTokenHash: createHash('sha256').update(token).digest('hex'),
        callbackScopes: ['inbound-mail:write', 'research:write'],
      },
    }));
  });
  afterAll(async () => {
    // Append-only Nachweise: Der synthetische Tenant bleibt in der Wegwerf-DB.
    await owner.$disconnect();
  });

  async function aufrufen(route: typeof mailEingang, body: unknown) {
    const response = await route(
      new NextRequest('https://app.example.test/api/integrations/n8n/v1', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${keyId}.${token}`,
          'content-type': 'application/json',
          'x-taxtronik-request-id': randomUUID(),
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  }
  const anforderung = () =>
    owner.request.create({
      data: {
        tenantId,
        clientId,
        title: 'Belege',
        description: 'Bitte senden',
        createdByStaff: staffId,
      },
    });
  async function stand(id: string) {
    const { status, responses } = await owner.request.findUniqueOrThrow({
      where: { id },
      select: { status: true, responses: { select: { message: true } } },
    });
    return { status, antworten: responses.map((response) => response.message) };
  }

  it('übernimmt eine Mailantwort ohne ihre Steuerzeichen', async () => {
    const { id: requestId } = await anforderung();
    expect(
      await aufrufen(mailEingang, {
        requestId,
        fromEmail: email,
        message: `Anbei${STEUERZEICHEN} die Belege.\r\n\tViele Grüße${NUL}`,
      }),
    ).toEqual({ status: 200, body: { ok: true, duplicate: false } });
    expect(await stand(requestId)).toEqual({
      status: 'RESPONDED',
      antworten: ['Anbei die Belege.\r\n\tViele Grüße'],
    });
  });

  it.each([
    ['nur Steuerzeichen', STEUERZEICHEN],
    ['nur Leerraum', `\r\n\t ${NUL}\r\n`],
  ])('weist eine Mailantwort ohne Text ab und lässt die Anforderung offen: %s', async (...fall) => {
    const { id: requestId } = await anforderung();
    const antwort = await aufrufen(mailEingang, { requestId, fromEmail: email, message: fall[1] });
    expect(antwort).toMatchObject({
      status: 400,
      body: { error: 'validation_error', details: [{ field: 'message' }] },
    });
    expect(await stand(requestId)).toEqual({ status: 'OPEN', antworten: [] });
  });

  it('weist Steuerzeichen in der Absenderadresse ab', async () => {
    const { id: requestId } = await anforderung();
    expect(
      await aufrufen(mailEingang, { requestId, fromEmail: `${NUL}${email}`, message: 'Text' }),
    ).toMatchObject({ status: 400, body: { details: [{ field: 'fromEmail' }] } });
  });

  it('speichert ein Rechercheergebnis ohne Steuerzeichen in Titel, Text und Quelle', async () => {
    const antwort = await aufrufen(recherche, {
      title: `Umsatz${NUL}steuer\nReiseleistungen`,
      body: `Erste Zeile${STEUERZEICHEN}\nZweite Zeile`,
      source: `Workflow${NUL}`,
    });
    expect(antwort).toMatchObject({ status: 200, body: { ok: true } });
    expect(
      await owner.riskResearchResult.findUniqueOrThrow({
        where: { id: antwort.body.resultId },
        select: { title: true, body: true, source: true },
      }),
    ).toEqual({
      title: 'Umsatzsteuer Reiseleistungen',
      body: 'Erste Zeile\nZweite Zeile',
      source: 'Workflow',
    });
  });

  // Ein Code-Node, der mit slice() kürzt, trennt ein Emoji in der Mitte. Die
  // übrig gebliebene Hälfte lehnt PostgreSQL in JSON-Spalten ab.
  it('übernimmt Texte, die mitten in einem Emoji abgeschnitten sind', async () => {
    const abgeschnitten = 'Ergebnis 📎'.slice(0, -1);
    const antwort = await aufrufen(recherche, {
      title: abgeschnitten,
      body: abgeschnitten,
      source: abgeschnitten,
    });
    expect(antwort).toMatchObject({ status: 200, body: { ok: true } });
    expect(
      await owner.riskResearchResult.findUniqueOrThrow({
        where: { id: antwort.body.resultId },
        select: { title: true, body: true, source: true },
      }),
    ).toEqual({ title: 'Ergebnis', body: 'Ergebnis ', source: 'Ergebnis' });

    const { id: requestId } = await anforderung();
    expect(
      await aufrufen(mailEingang, { requestId, fromEmail: email, message: abgeschnitten }),
    ).toMatchObject({ status: 200 });
    expect((await stand(requestId)).antworten).toEqual(['Ergebnis ']);
  });

  it.each([NUL, ' \t '])(
    'behandelt leeren Titel und leere Quelle als nicht angegeben',
    async (leer) => {
      const antwort = await aufrufen(recherche, { title: leer, body: 'Ergebnis 📎', source: leer });
      expect(antwort.status).toBe(200);
      expect(
        await owner.riskResearchResult.findUniqueOrThrow({
          where: { id: antwort.body.resultId },
          select: { title: true, source: true },
        }),
      ).toEqual({ title: null, source: 'n8n' });
    },
  );

  it('weist ein Rechercheergebnis ohne Text ab', async () => {
    expect(await aufrufen(recherche, { body: STEUERZEICHEN })).toMatchObject({
      status: 400,
      body: { details: [{ field: 'body' }] },
    });
  });
});
