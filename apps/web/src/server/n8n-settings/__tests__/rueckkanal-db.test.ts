// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Rückkanal-Token zwischen TaxTronik und n8n gegen PostgreSQL mit der App-Rolle:
// Vorlagen importieren, Token rotieren, weitere Vorlagen importieren. Ob ein
// Credential gilt, entscheidet derselbe Endpunkt, den n8n aufruft.
// Ersetzt sind Cache, Log und das Netz; dahinter antwortet eine n8n-API im
// Speicher mit den Feldern der Public API 3.7 (Liste mit `updatedAt`).
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/http/ssrf-guard', () => ({
  assertN8nUrl: async () => undefined,
  safeFetchN8n: h.fetch,
  urlTargetErrorMessage: () => null,
}));

import { prismaOwner as owner } from '@taxtronik/db';
import { encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { GET as verbindungstest } from '@/app/api/integrations/n8n/v1/route';
import { managedCallbackCredentialName } from '@/server/n8n/callback-import-setup';
import { resetN8nConnection, rotateN8nCallbackAccess } from '../connection';
import { importN8nWorkflows } from '../workflows';

interface Credential {
  id: string;
  name: string;
  type: string;
  updatedAt: string;
  data: { name: string; value: string };
}

(enabled ? describe : describe.skip)('Rückkanal-Token nach einer Rotation (PostgreSQL)', () => {
  const ctx = { tenantId: '', actorId: '', actorType: 'STAFF' as const };
  const n8n = {
    credentials: [] as Credential[],
    workflows: [] as Array<{ name: string; nodes: unknown }>,
    /** Recht des API-Keys, Credentials zu ändern. */
    darfAendern: true,
    /** Uhr der n8n-Instanz gegenüber TaxTronik in Millisekunden. */
    uhr: 0,
  };
  const jetzt = () => new Date(Date.now() + n8n.uhr).toISOString();

  async function n8nApi(url: string, _ziel: string, init: { method?: string; body?: string }) {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    const key = `${init.method ?? 'GET'} ${pathname.replace(/^\/api\/v1/, '')}`;
    if (key === 'GET /workflows') {
      return Response.json({ data: n8n.workflows.map((w, id) => ({ id: `${id}`, ...w })) });
    }
    if (key === 'POST /workflows') {
      n8n.workflows.push(body);
      return Response.json({ id: `${n8n.workflows.length}`, ...body });
    }
    if (key === 'GET /credentials') {
      return Response.json({ data: n8n.credentials.map(({ data: _data, ...rest }) => rest) });
    }
    if (!n8n.darfAendern) return Response.json({ message: 'Forbidden' }, { status: 403 });
    if (key === 'POST /credentials') {
      const angelegt = { ...body, id: randomUUID(), updatedAt: jetzt() };
      n8n.credentials.unshift(angelegt);
      return Response.json(angelegt);
    }
    const vorhanden = n8n.credentials.find(({ id }) => key === `PATCH /credentials/${id}`);
    if (!vorhanden) return Response.json({ message: 'Not Found' }, { status: 404 });
    Object.assign(vorhanden, { data: body.data, updatedAt: jetzt() });
    return Response.json(vorhanden);
  }

  const verwaltet = async () => {
    const { callbackKeyId } = await verbindung();
    const name = managedCallbackCredentialName(callbackKeyId);
    return n8n.credentials.filter((credential) => credential.name === name);
  };
  const verbindung = () =>
    owner.n8nConnection.findUniqueOrThrow({ where: { tenantId: ctx.tenantId } });
  /** Antwort von TaxTronik, wenn n8n mit diesem Credential zurückruft. */
  const rueckruf = async ({ data }: Credential) =>
    (
      await verbindungstest(
        new NextRequest('https://app.example.test/api/integrations/n8n/v1', {
          headers: { [data.name]: data.value },
        }),
      )
    ).status;
  const importieren = (templateId: string) =>
    importN8nWorkflows(ctx, {
      templateIds: [templateId],
      smtpFrom: 'kanzlei@example.test',
      gwgOfficerEmail: 'gwg@example.test',
    });
  /** Credential-Zuordnung des zuletzt importierten Workflows. */
  const zugeordnet = () => JSON.stringify(n8n.workflows.at(-1)?.nodes);
  const ERSTE = 'taxtronik.request-reminder';
  const ZWEITE = 'taxtronik.gwg-expiry-check';

  beforeAll(async () => {
    const suffix = randomUUID();
    ({ id: ctx.tenantId } = await owner.tenant.create({
      data: { slug: `n8n-rueckkanal-${suffix}`, name: 'n8n-Rückkanal' },
    }));
    ({ id: ctx.actorId } = await owner.staffUser.create({
      data: {
        tenantId: ctx.tenantId,
        email: `${suffix}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'x',
        roles: { create: { role: 'ADMIN' } },
      },
    }));
  });
  beforeEach(async () => {
    h.fetch.mockReset();
    h.fetch.mockImplementation(n8nApi);
    Object.assign(n8n, { credentials: [], workflows: [], darfAendern: true, uhr: 0 });
    await owner.n8nConnection.deleteMany({ where: { tenantId: ctx.tenantId } });
    await owner.n8nConnection.create({
      data: {
        tenantId: ctx.tenantId,
        name: 'n8n',
        kind: 'SELF_HOSTED',
        routingMode: 'EXPLICIT',
        apiBaseUrl: 'https://n8n.example.com/api/v1',
        apiKeyEncrypted: encryptSecret(
          'n8n-api-key',
          secretSlotContext(SECRET_SLOTS.n8nApiKey, { tenantId: ctx.tenantId }),
        ),
      },
    });
  });
  afterAll(async () => {
    await owner.$disconnect();
  });

  it('Import, Rotation, Import: das angelegte Credential gilt weiter', async () => {
    expect(await importieren(ERSTE)).toMatchObject({ ok: true });
    const [credential] = await verwaltet();
    expect(await rueckruf(credential!)).toBe(200);
    const altesToken = credential!.data.value;

    const rotiert = await rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);
    expect(rotiert.message).toContain('in n8n wurde aktualisiert');
    expect(credential!.data.value).not.toBe(altesToken);
    expect(await rueckruf(credential!)).toBe(200);
    expect(
      await rueckruf({ ...credential!, data: { name: 'Authorization', value: altesToken } }),
    ).toBe(401);

    const zweiter = await importieren(ZWEITE);
    expect(zweiter.ok).toBe(true);
    expect(zweiter.message).not.toContain('Rückkanal');
    expect(zugeordnet()).toContain(credential!.id);
    expect(await verwaltet()).toHaveLength(1);

    // Das Token selbst steht weder im Protokoll noch im Klartext in der Verbindung.
    const audits = await owner.auditLog.findMany({
      where: { tenantId: ctx.tenantId, action: { startsWith: 'tenant.settings.n8n.callback' } },
      select: { action: true, after: true },
    });
    expect(audits.map(({ action }) => action)).toContain(
      'tenant.settings.n8n.callback_credential.sync',
    );
    expect(JSON.stringify([audits, await verbindung()])).not.toContain(
      credential!.data.value.split('.')[1],
    );
  });

  it('warnt beim Import, solange das Credential das alte Token enthält', async () => {
    await importieren(ERSTE);
    const [credential] = await verwaltet();
    n8n.darfAendern = false;

    const rotiert = await rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);
    expect(rotiert).toMatchObject({ ok: true, credential: { token: expect.any(String) } });
    expect(rotiert.message).toContain('konnte nicht aktualisiert werden');
    expect(await rueckruf(credential!)).toBe(401);

    const zweiter = await importieren(ZWEITE);
    expect(zweiter.ok).toBe(true);
    expect(zweiter.message).toContain(credential!.name);
    expect(zweiter.message).toContain('seit der letzten Erneuerung des Callback-Tokens');
    expect(zugeordnet()).toContain(credential!.id);
  });

  it('warnt nicht mehr, sobald das Credential in n8n von Hand geändert ist', async () => {
    await importieren(ERSTE);
    const [credential] = await verwaltet();
    n8n.darfAendern = false;
    const rotiert = await rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);
    n8n.uhr = 60_000;
    const { keyId, token } = rotiert.credential!;
    credential!.data.value = `Bearer ${keyId}.${token}`;
    credential!.updatedAt = jetzt();

    expect(await rueckruf(credential!)).toBe(200);
    expect((await importieren(ZWEITE)).message).not.toContain('Rückkanal');
  });

  it('eine nachgehende Uhr der n8n-Instanz löst nach dem Abgleich keine Warnung aus', async () => {
    n8n.uhr = -3_600_000;
    await importieren(ERSTE);
    await rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);
    expect((await importieren(ZWEITE)).message).not.toContain('Rückkanal');
  });

  it('überholt eine zweite Rotation die erste, warnt der Import vor dem überschriebenen Token', async () => {
    await importieren(ERSTE);
    const [credential] = await verwaltet();
    // Die erste Rotation erreicht n8n erst, nachdem die zweite schon fertig ist.
    let zweite: ReturnType<typeof rotateN8nCallbackAccess> | undefined;
    h.fetch.mockImplementation(async (...aufruf: Parameters<typeof n8nApi>) => {
      if (aufruf[2].method === 'PATCH' && !zweite) {
        zweite = rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);
        await zweite;
      }
      return n8nApi(...aufruf);
    });
    const erste = await rotateN8nCallbackAccess(ctx, ['requests:read', 'gwg:read']);

    expect((await zweite)?.message).toContain('in n8n wurde aktualisiert');
    expect(await rueckruf(credential!)).toBe(401);
    expect(erste.message).toContain('gilt deshalb nicht mehr');
    expect((await importieren(ZWEITE)).message).toContain(
      'seit der letzten Erneuerung des Callback-Tokens',
    );
  });

  it('nennt den Handgriff, wenn es kein angelegtes Credential gibt', async () => {
    const rotiert = await rotateN8nCallbackAccess(ctx, ['requests:read']);
    expect(rotiert.message).toContain('kein von TaxTronik angelegtes Rückkanal-Credential');
    expect(n8n.credentials).toEqual([]);
  });

  it('ohne API-Zugang bleibt der Hinweis auf den Handgriff', async () => {
    await owner.n8nConnection.update({
      where: { tenantId: ctx.tenantId },
      data: { apiKeyEncrypted: null },
    });
    const rotiert = await rotateN8nCallbackAccess(ctx, ['requests:read']);
    expect(rotiert).toMatchObject({ ok: true, credential: { token: expect.any(String) } });
    expect(rotiert.message).toContain('von Hand');
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('nach dem Zurücksetzen übernimmt der Import das vorhandene Credential', async () => {
    await importieren(ERSTE);
    const [credential] = await verwaltet();
    const { apiKeyEncrypted, apiBaseUrl } = await verbindung();
    await resetN8nConnection(ctx);
    await owner.n8nConnection.update({
      where: { tenantId: ctx.tenantId },
      data: { apiKeyEncrypted, apiBaseUrl, enabled: true, routingMode: 'EXPLICIT' },
    });

    expect(await importieren(ZWEITE)).toMatchObject({ ok: true });
    expect(await verwaltet()).toHaveLength(1);
    expect(await rueckruf(credential!)).toBe(200);
  });
});
