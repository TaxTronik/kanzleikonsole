// Fachkatalog: AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// n8n-Routen über den Weg der Oberfläche gegen PostgreSQL mit der App-Rolle:
// gelesener Stand → Entwurf → FormData → Server Action. Geprüft wird, was mit
// wartenden Zustellungen, dem Prüfstatus und parallelen Änderungen geschieht.
// Ersetzt sind Sitzung, Cache, Log, BullMQ-Queue und der Netzaufruf an n8n.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const enabled = process.env.DB_TESTS === '1';
if (!enabled && process.env.CI === 'true') {
  throw new Error('DB_TESTS=1 fehlt: in CI wird keine DB-Suite übersprungen.');
}

const h = vi.hoisted(() => {
  // Außerhalb der Produktion ginge jede Zustellung an die Test-URL.
  process.env.N8N_DELIVERY_MODE = 'production';
  return {
    session: null as unknown,
    fetch: vi.fn(),
    add: vi.fn<
      (name: string, data: { deliveryId?: string }, opts: { jobId?: string }) => Promise<unknown>
    >(),
  };
});
vi.mock('@/server/auth/staff', () => ({ staffAuth: async () => h.session }));
vi.mock('@/server/logger', () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/n8n/queue', () => ({ getN8nDeliverQueue: () => ({ add: h.add }) }));
vi.mock('@/server/http/ssrf-guard', () => ({
  assertN8nUrl: async () => undefined,
  safeFetchN8n: h.fetch,
  urlTargetErrorMessage: () => null,
}));

import { prismaOwner as owner } from '@taxtronik/db';
import { encryptSecret, SECRET_SLOTS, secretSlotContext } from '@taxtronik/crypto';
import { readN8nSetupStatus, type N8nEndpointView } from '@/server/n8n/status';
import { formRevision } from '@/server/actions/form-revision';
import { connectionFormValues } from '@/server/n8n-settings/validation';
import { resolveN8nConfig } from '@/server/settings/n8n';
import {
  deleteN8nEndpointAction,
  replayUnroutedN8nEventAction,
  retryN8nDeliveryAction,
  saveN8nAction,
  saveN8nEndpointAction,
  switchN8nEndpointAction,
  testN8nEndpointAction,
} from '../n8n-actions';
import { routeDraftFormData, routeDraftFromEndpoint } from '../n8n-form-state';
import type { RouteDraft } from '../n8n-form-types';

(enabled ? describe : describe.skip)('n8n-Routen der Einstellungen (PostgreSQL)', () => {
  let tenantId = '';
  let staffId = '';
  let connectionId = '';
  const offeneAbraeumen = () =>
    owner.n8nOutbox.deleteMany({ where: { tenantId, status: 'PENDING' } });

  beforeAll(async () => {
    const suffix = randomUUID();
    ({ id: tenantId } = await owner.tenant.create({
      data: { slug: `n8n-routen-${suffix}`, name: 'n8n-Routen' },
    }));
    ({ id: staffId } = await owner.staffUser.create({
      data: {
        tenantId,
        email: `${suffix}@example.test`,
        fullName: 'Anna Muster',
        passwordHash: 'x',
        roles: { create: { role: 'ADMIN' } },
      },
    }));
    h.session = { user: { tenantId, staffId, roles: ['ADMIN'], permissions: [] } };
    ({ id: connectionId } = await owner.n8nConnection.create({
      data: { tenantId, name: 'n8n', kind: 'CLOUD', routingMode: 'EXPLICIT', enabled: true },
    }));
  });
  beforeEach(async () => {
    h.fetch.mockReset();
    h.add.mockReset();
    h.add.mockResolvedValue({});
    await offeneAbraeumen();
    await owner.n8nConnection.update({
      where: { id: connectionId },
      data: {
        routingMode: 'EXPLICIT',
        enabled: true,
        signingSecretEncrypted: encryptSecret(
          's'.repeat(40),
          secretSlotContext(SECRET_SLOTS.n8nSigningSecret, { tenantId }),
        ),
      },
    });
  });
  afterAll(async () => {
    // Die Audit-Zeilen bleiben; offene Aufträge holte sonst eine Worker-Suite ab.
    await offeneAbraeumen();
    // Eine aktive Route mit gescheitertem Test löste sonst in der Worker-Suite den Betriebsalarm aus.
    await owner.n8nConnection.update({ where: { id: connectionId }, data: { enabled: false } });
    await owner.$disconnect();
  });

  /** Route samt dem Stand, den die Seite beim Laden zeigt. */
  async function route(
    events: string[],
    data: Partial<Pick<N8nEndpointView, 'testUrl' | 'testMode'>> = {},
  ) {
    const pfad = randomUUID().slice(0, 8);
    const { id } = await owner.n8nWebhookEndpoint.create({
      data: {
        tenantId,
        connectionId,
        name: `Route ${pfad}`,
        productionUrl: `https://n8n.example.com/webhook/${pfad}`,
        testUrl: `https://n8n.example.com/webhook-test/${pfad}`,
        enabled: true,
        ...data,
        subscriptions: { create: events.map((event) => ({ event })) },
      },
    });
    return geladen(id);
  }
  async function geladen(id: string): Promise<N8nEndpointView> {
    const status = await readN8nSetupStatus({ tenantId, actorId: staffId, actorType: 'STAFF' });
    return status.endpoints.find((endpoint) => endpoint.id === id)!;
  }
  const speichern = (stand: N8nEndpointView, patch: Partial<RouteDraft> = {}) =>
    saveN8nEndpointAction(
      null,
      routeDraftFormData({ ...routeDraftFromEndpoint(stand), ...patch }, ''),
    );
  const umschalten = (
    stand: N8nEndpointView,
    schalter: { enabled: boolean } | { testMode: boolean },
  ) => switchN8nEndpointAction(stand.id, schalter);

  /** Ereignis mit einer wartenden Zustellung je Route. */
  async function wartend(event: string, ziele: N8nEndpointView[], attempts = 0) {
    const { id } = await owner.n8nOutbox.create({
      data: { tenantId, event, payload: { synthetic: true }, status: 'PENDING' },
    });
    for (const ziel of ziele) {
      await owner.n8nDelivery.create({
        data: {
          tenantId,
          outboxId: id,
          endpointId: ziel.id,
          connectionIdSnapshot: connectionId,
          endpointNameSnapshot: ziel.name,
          targetUrl: ziel.testMode ? ziel.testUrl : ziel.productionUrl,
          attempts,
        },
      });
    }
    return id;
  }
  const ereignis = (id: string) =>
    owner.n8nOutbox.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        deliveries: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, status: true, targetUrl: true, attempts: true },
        },
      },
    });
  const zeile = (id: string) => owner.n8nWebhookEndpoint.findUniqueOrThrow({ where: { id } });

  /** Stand, den das Verbindungsformular beim Laden erhält. */
  const verbindungsstand = async () =>
    formRevision(
      connectionFormValues(
        await resolveN8nConfig({ tenantId, actorId: staffId, actorType: 'STAFF' }),
      ),
    );
  function verbindung(expectedRevision: string, werte: Record<string, string>) {
    const data = new FormData();
    for (const [name, wert] of Object.entries({
      name: 'n8n',
      kind: 'CLOUD',
      expectedRevision,
      ...werte,
    })) {
      data.set(name, wert);
    }
    return saveN8nAction(null, data);
  }

  describe('wartende Zustellungen beim Ändern einer Route', () => {
    it.each([
      ['Event ergänzt', { events: ['client.created', 'request.opened'] }],
      ['Test-URL geändert', { testUrl: 'https://n8n.example.com/webhook-test/neu' }],
      ['umbenannt', { name: 'Neuer Name' }],
    ])('%s: die Zustellung bleibt geplant', async (_fall, patch) => {
      const stand = await route(['client.created']);
      const id = await wartend('client.created', [stand]);

      await expect(speichern(stand, patch)).resolves.toMatchObject({
        ok: true,
        message: 'Workflow-Route gespeichert.',
      });
      expect(await ereignis(id)).toMatchObject({
        status: 'PENDING',
        deliveries: [{ status: 'PENDING', targetUrl: stand.productionUrl }],
      });
    });

    it('Test-URL ergänzt: die Zustellung bleibt geplant', async () => {
      const stand = await route(['taxtronik.ping'], { testUrl: null as unknown as string });
      const id = await wartend('taxtronik.ping', [stand]);
      await expect(
        speichern(stand, { testUrl: 'https://n8n.example.com/webhook-test/ergaenzt' }),
      ).resolves.toMatchObject({ ok: true });
      expect(await ereignis(id)).toMatchObject({
        status: 'PENDING',
        deliveries: [{ status: 'PENDING' }],
      });
    });

    it('neues Ziel: abgebrochen, gemeldet und neu zuordenbar', async () => {
      const event = `workflow.step.z${randomUUID().slice(0, 8)}`;
      const stand = await route([event]);
      const id = await wartend(event, [stand]);
      const productionUrl = `${stand.productionUrl}-neu`;

      await expect(speichern(stand, { productionUrl })).resolves.toMatchObject({
        ok: true,
        message:
          'Workflow-Route gespeichert. 1 wartende Zustellung abgebrochen; 1 Ereignis steht unter „Betrieb“ zum Zuordnen.',
      });
      expect(await ereignis(id)).toMatchObject({
        status: 'UNROUTED',
        deliveries: [{ status: 'SKIPPED' }],
      });

      await expect(replayUnroutedN8nEventAction(id)).resolves.toMatchObject({ ok: true });
      const { status, deliveries } = await ereignis(id);
      expect(status).toBe('PENDING');
      expect(deliveries).toEqual([
        { id: expect.any(String), status: 'PENDING', targetUrl: productionUrl, attempts: 0 },
      ]);
      expect(h.add).toHaveBeenCalledOnce();
      expect(h.add.mock.calls[0]![1]).toEqual({ deliveryId: deliveries[0]!.id });
    });

    it('nach einem Versuch abgebrochen: Zuordnen nimmt dieselbe Zustellung wieder auf', async () => {
      const event = `workflow.step.v${randomUUID().slice(0, 8)}`;
      const stand = await route([event]);
      const id = await wartend(event, [stand], 2);
      const [vorher] = (await ereignis(id)).deliveries;

      await expect(umschalten(stand, { enabled: false })).resolves.toMatchObject({ ok: true });
      expect((await ereignis(id)).status).toBe('UNROUTED');
      await expect(umschalten(await geladen(stand.id), { enabled: true })).resolves.toMatchObject({
        ok: true,
      });
      await expect(replayUnroutedN8nEventAction(id)).resolves.toMatchObject({ ok: true });

      // n8n erkennt eine Wiederholung nur an der gleichen Delivery-ID.
      expect(await ereignis(id)).toEqual({
        status: 'PENDING',
        deliveries: [
          { id: vorher!.id, status: 'PENDING', targetUrl: stand.productionUrl, attempts: 2 },
        ],
      });
      // Der ursprüngliche Job derselben Zustellung liegt noch in der Queue.
      expect(h.add.mock.calls[0]![2].jobId).not.toBe(`delivery-${vorher!.id}`);
    });

    it('Event entfernt: nur dessen Zustellung wird abgebrochen', async () => {
      const stand = await route(['client.created', 'request.opened']);
      const bleibt = await wartend('client.created', [stand]);
      const entfernt = await wartend('request.opened', [stand]);

      await expect(speichern(stand, { events: ['client.created'] })).resolves.toMatchObject({
        ok: true,
        message: expect.stringContaining('1 wartende Zustellung abgebrochen'),
      });
      expect((await ereignis(bleibt)).status).toBe('PENDING');
      expect((await ereignis(entfernt)).status).toBe('UNROUTED');
    });

    it('Test-Modus eingeschaltet: Zustellungen an die Produktion werden abgebrochen', async () => {
      const stand = await route(['client.created']);
      const id = await wartend('client.created', [stand]);
      await expect(umschalten(stand, { testMode: true })).resolves.toMatchObject({
        ok: true,
        message: expect.stringContaining('1 wartende Zustellung abgebrochen'),
      });
      expect((await ereignis(id)).status).toBe('UNROUTED');
    });

    it('mit einem zweiten Ziel bleibt das Ereignis dort in Arbeit', async () => {
      const event = `workflow.step.f${randomUUID().slice(0, 8)}`;
      const [eins, zwei] = [await route([event]), await route([event])];
      const id = await wartend(event, [eins, zwei]);
      await expect(
        speichern(eins, { productionUrl: `${eins.productionUrl}-neu` }),
      ).resolves.toMatchObject({
        ok: true,
        message: 'Workflow-Route gespeichert. 1 wartende Zustellung abgebrochen.',
      });
      expect(await ereignis(id)).toMatchObject({
        status: 'PENDING',
        deliveries: expect.arrayContaining([
          expect.objectContaining({ status: 'SKIPPED', targetUrl: eins.productionUrl }),
          expect.objectContaining({ status: 'PENDING', targetUrl: zwei.productionUrl }),
        ]),
      });
    });

    it('Route gelöscht: Zahl gemeldet, Ereignisse bleiben zuordenbar', async () => {
      const stand = await route(['client.created']);
      const ids = [
        await wartend('client.created', [stand]),
        await wartend('client.created', [stand]),
      ];
      await expect(deleteN8nEndpointAction(stand.id)).resolves.toEqual({
        ok: true,
        message:
          'Route entfernt. 2 wartende Zustellungen abgebrochen; 2 Ereignisse stehen unter „Betrieb“ zum Zuordnen.',
      });
      for (const id of ids) expect((await ereignis(id)).status).toBe('UNROUTED');
    });

    it('neues Signatur-Secret: zuordenbar; Integration abgeschaltet: bewusst beendet', async () => {
      const stand = await route(['client.created']);
      const id = await wartend('client.created', [stand]);
      await expect(
        verbindung(await verbindungsstand(), {
          routingMode: 'EXPLICIT',
          enabled: 'on',
          hmacSecret: 'n'.repeat(40),
        }),
      ).resolves.toMatchObject({ ok: true, message: expect.stringContaining('1 Ereignis steht') });
      expect((await ereignis(id)).status).toBe('UNROUTED');

      const zweiter = await route(['client.created']);
      const beendet = await wartend('client.created', [zweiter]);
      await expect(
        verbindung(await verbindungsstand(), { routingMode: 'DISABLED', keepHmac: 'on' }),
      ).resolves.toMatchObject({
        ok: true,
        message: 'Verbindung gespeichert. 1 wartende Zustellung abgebrochen.',
      });
      expect((await ereignis(beendet)).status).toBe('SKIPPED');
    });
  });

  // Eine aktivierte Route gibt die Integration frei und ändert damit die Verbindung.
  describe('Stand des Verbindungsformulars', () => {
    const abschalten = () =>
      owner.n8nConnection.update({
        where: { id: connectionId },
        data: { routingMode: 'DISABLED', enabled: false },
      });
    const aktiv = { routingMode: 'EXPLICIT', enabled: 'on', keepHmac: 'on' };

    it.each([
      ['Speichern', (stand: N8nEndpointView) => speichern(stand, { enabled: true })],
      ['Schalter', (stand: N8nEndpointView) => umschalten(stand, { enabled: true })],
    ])('%s: meldet alten und neuen Stand der Verbindung', async (_weg, freigeben) => {
      const stand = await route(['client.created']);
      await abschalten();
      const vorher = await verbindungsstand();

      const ergebnis = await freigeben(stand);
      const nachher = await verbindungsstand();
      expect(ergebnis).toMatchObject({
        ok: true,
        connectionActivated: true,
        connectionRevision: { from: vorher, to: nachher },
      });
      expect(nachher).not.toBe(vorher);
      expect(await verbindung(vorher, aktiv)).toMatchObject({ ok: false, errorCode: 'CONFLICT' });
      expect(await verbindung(nachher, aktiv)).toMatchObject({ ok: true });
    });

    it('bleibt gültig, wenn eine Route die Verbindung nicht ändert', async () => {
      const stand = await route(['client.created']);
      const vorher = await verbindungsstand();
      const ergebnis = await speichern(stand, { name: `Neu ${randomUUID()}` });
      expect(ergebnis).toMatchObject({ ok: true });
      expect(ergebnis).not.toHaveProperty('connectionRevision');
      expect(await verbindungsstand()).toBe(vorher);
    });
  });

  describe('Prüfstatus der Produktionsroute', () => {
    const antwort = (ok: boolean) =>
      h.fetch.mockResolvedValueOnce(
        ok
          ? new Response(
              JSON.stringify({ challenge: 'taxtronik-connection-ok', event: 'taxtronik.ping' }),
            )
          : new Response('not registered', { status: 404 }),
      );
    const pruefen = (id: string, testUrl: boolean, ok: boolean) => {
      antwort(ok);
      return testN8nEndpointAction(id, testUrl, 'taxtronik.ping');
    };
    const stand = async (id: string) => {
      const { verificationOk, verifiedAt, verificationError } = await zeile(id);
      const { healthOk, healthCheckedAt } = await owner.n8nConnection.findUniqueOrThrow({
        where: { id: connectionId },
      });
      return { verificationOk, verifiedAt, verificationError, healthOk, healthCheckedAt };
    };

    it.each([
      ['gestörte Produktion', false],
      ['intakte Produktion', true],
    ])('%s: ein Test über die Test-URL ändert ihn nicht', async (_fall, produktionOk) => {
      const { id } = await route(['taxtronik.ping']);
      await expect(pruefen(id, false, produktionOk)).resolves.toMatchObject({ ok: produktionOk });
      const vorher = await stand(id);
      expect(vorher).toMatchObject({ verificationOk: produktionOk, healthOk: produktionOk });

      // Das Ergebnis wird angezeigt, im Erfolg wie im Fehler, auch ohne Verbindung.
      await expect(pruefen(id, true, true)).resolves.toMatchObject({
        ok: true,
        message: expect.stringMatching(/^Test-URL bestätigt/),
      });
      await expect(pruefen(id, true, false)).resolves.toEqual({
        ok: false,
        error: 'HTTP 404: not registered',
      });
      h.fetch.mockRejectedValueOnce(new Error('getrennt'));
      await expect(testN8nEndpointAction(id, true, 'taxtronik.ping')).resolves.toMatchObject({
        ok: false,
      });
      expect(await stand(id)).toEqual(vorher);
    });

    it('ohne taxtronik.ping bleibt die Route ohne Prüfstatus', async () => {
      const { id } = await route(['client.created']);
      h.fetch.mockResolvedValueOnce(new Response('{}'));
      await expect(testN8nEndpointAction(id, true, 'client.created')).resolves.toMatchObject({
        ok: true,
      });
      expect(await zeile(id)).toMatchObject({ verificationOk: null, verifiedAt: null });
    });
  });

  describe('parallele Änderung einer Route', () => {
    it('der Editor überschreibt keinen neueren Stand', async () => {
      const veraltet = await route(['client.created']);
      const neueUrl = `${veraltet.productionUrl}-neu`;
      await expect(speichern(veraltet, { productionUrl: neueUrl })).resolves.toMatchObject({
        ok: true,
      });

      await expect(speichern(veraltet, { name: 'Anderer Name' })).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining('inzwischen geändert'),
      });
      expect(await zeile(veraltet.id)).toMatchObject({
        name: veraltet.name,
        productionUrl: neueUrl,
      });
      // Mit dem neu geladenen Stand geht es.
      await expect(
        speichern(await geladen(veraltet.id), { name: `${veraltet.name} B` }),
      ).resolves.toMatchObject({ ok: true });
    });

    it('auch geänderte Event-Abos zählen als neuer Stand', async () => {
      const veraltet = await route(['client.created']);
      await speichern(veraltet, { events: ['client.created', 'request.opened'] });
      await expect(speichern(veraltet)).resolves.toMatchObject({ ok: false });
      expect((await geladen(veraltet.id)).events).toEqual(['client.created', 'request.opened']);
    });

    it('ein Schalter ändert nur sein eigenes Feld', async () => {
      const veraltet = await route(['client.created']);
      const neueUrl = `${veraltet.productionUrl}-neu`;
      await speichern(veraltet, { productionUrl: neueUrl, events: ['request.opened'] });

      await expect(umschalten(veraltet, { enabled: false })).resolves.toMatchObject({ ok: true });
      expect(await zeile(veraltet.id)).toMatchObject({
        enabled: false,
        testMode: false,
        productionUrl: neueUrl,
      });
      await expect(umschalten(veraltet, { testMode: true })).resolves.toMatchObject({ ok: true });
      expect(await geladen(veraltet.id)).toMatchObject({
        enabled: false,
        testMode: true,
        productionUrl: neueUrl,
        events: ['request.opened'],
      });
    });

    it('ein Verbindungstest macht den offenen Editor nicht ungültig', async () => {
      const offen = await route(['taxtronik.ping']);
      h.fetch.mockResolvedValueOnce(new Response('', { status: 404 }));
      await testN8nEndpointAction(offen.id, false, 'taxtronik.ping');
      await expect(speichern(offen, { name: `${offen.name} B` })).resolves.toMatchObject({
        ok: true,
      });
    });
  });

  describe('nicht antwortende Queue', () => {
    beforeEach(() => {
      // Wie BullMQ ohne erreichbares Redis: add() kehrt nie zurück.
      h.add.mockReturnValue(new Promise(() => undefined));
    });

    it('„Erneut versuchen“ antwortet und lässt die Zustellung wiederholbar', async () => {
      const stand = await route(['client.created']);
      const id = await wartend('client.created', [stand], 6);
      const [zustellung] = (await ereignis(id)).deliveries;
      await owner.n8nDelivery.update({
        where: { id: zustellung!.id },
        data: { status: 'FAILED' },
      });

      await expect(retryN8nDeliveryAction(zustellung!.id)).resolves.toEqual({
        ok: false,
        error: 'Retry konnte nicht in die Queue eingereiht werden.',
      });
      expect(await ereignis(id)).toMatchObject({
        status: 'FAILED',
        deliveries: [{ status: 'FAILED' }],
      });
    });

    it('„Jetzt zuordnen“ antwortet nach einer Wartezeit, nicht nach einer je Ziel', async () => {
      const event = `workflow.step.q${randomUUID().slice(0, 8)}`;
      await route([event]);
      await route([event]);
      await route([event]);
      const { id } = await owner.n8nOutbox.create({
        data: { tenantId, event, payload: {}, status: 'UNROUTED' },
      });
      // Eine Wartezeit endet 2 s nach dem ersten Auftrag, drei nacheinander erst nach 6 s. Der
      // Wecker läuft ab diesem Auftrag, damit die Datenbankzeit davor nicht mitzählt.
      let zweiteWartezeitVorbei = false;
      h.add.mockImplementationOnce(() => {
        setTimeout(() => (zweiteWartezeitVorbei = true), 4_000);
        return new Promise(() => undefined);
      });
      await expect(replayUnroutedN8nEventAction(id)).resolves.toEqual({
        ok: true,
        message: '3 Ziel(e) zugeordnet; 3 warten auf automatische Queue-Reconciliation.',
      });
      expect(zweiteWartezeitVorbei).toBe(false);
      expect((await ereignis(id)).status).toBe('PENDING');
    });
  });
});
