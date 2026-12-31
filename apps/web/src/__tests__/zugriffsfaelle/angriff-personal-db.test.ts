// Fachkatalog: ACCESS-CLIENT-MODE-001, AUDIT-HASH-CHAIN-001, PORTAL-INBOX-SUBMISSION-001
//
// Wege des Systemprozesses, die einer Zeile von Personal vertrauen: `fremd` schreibt mit
// den Rechten der App-Rolle eine erlaubte eigene Zeile, die auf einen Vorgang des
// vertraulichen Mandanten zeigt. Danach läuft der gewöhnliche Weg der Anwendung.

import './pruefe';
import { randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { withTenantContext, type TxClient } from '@taxtronik/db';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { evidenceService } from '@/server/container';
import { sendInboxClientActivityMail } from '@/server/inbox/client-notification';
import { createPortalInboxThreadTx } from '@/server/inbox/portal-mutations';
import { replyInboxThreadTx } from '@/server/inbox/staff-mutations';
import { receiveTenantResearchResult } from '@/server/risk/research';
import { neueKanzlei, type Kanzlei, type Person } from './kanzlei';
import { welt } from './welt';

dbSuite('ACCESS-CLIENT-MODE-001: Systemprozess und Zeilen von Personal ohne Zugriff', () => {
  let k: Kanzlei;
  const als = <T>(person: Person, arbeit: (tx: TxClient) => Promise<T>) =>
    withTenantContext(
      { tenantId: k.tenantId, actorId: k.personen[person], actorType: 'STAFF' },
      arbeit,
    );

  beforeAll(async () => {
    k = await neueKanzlei();
    await k.owner.tenantSetting.create({
      data: { tenantId: k.tenantId, key: 'portal.features', value: { clientInbox: true } },
    });
  });

  const analyse = async (clientId: string) => {
    const { id: analysisId } = await k.owner.riskAnalysis.create({
      data: {
        tenantId: k.tenantId,
        clientId,
        title: 'Ausschüttung',
        sourceText: 'Eine verdeckte Gewinnausschüttung.',
        textHash: 'a'.repeat(64),
        katalogVersion: 'test',
        engineVersion: 'test',
        createdById: k.personen.zustaendig,
      },
    });
    const { id: markingId } = await k.owner.riskMarking.create({
      data: {
        tenantId: k.tenantId,
        analysisId,
        start: 5,
        end: 13,
        matchedText: 'verdeckte',
        herkunft: 'WOERTLICH',
        begriff: 'verdeckte',
        normAnker: [],
      },
    });
    return { analysisId, markingId };
  };

  it('legt kein Rechercheergebnis in der Akte eines gesperrten Mandanten ab', async () => {
    const eigene = await analyse(k.offen.id);
    const gesperrte = await analyse(k.vertraulich.id);
    const auftrag = await als('fremd', (tx) =>
      tx.riskResearchRequest.create({
        data: {
          tenantId: k.tenantId,
          analysisId: eigene.analysisId,
          markingId: gesperrte.markingId,
          anonymizedPayload: {},
          mapping: {},
          createdById: k.personen.fremd,
        },
      }),
    ).catch(() => null);
    if (auftrag) {
      await receiveTenantResearchResult(k.tenantId, {
        researchRequestId: auftrag.id,
        body: 'Untergeschobenes Ergebnis',
      });
    }
    expect(
      await k.owner.riskResearchResult.findMany({
        where: { markingId: gesperrte.markingId },
        select: { body: true, status: true },
      }),
    ).toEqual([]);
  });

  /** Antwort der Leitung im Postfach des vertraulichen Mandanten; Zahl der Hinweismails. */
  const hinweismails = async (vorVersand: (messageId: string) => Promise<unknown>) => {
    const { id: clientId, kontaktId: contactId } = k.vertraulich;
    const { threadId } = await withTenantContext(
      { tenantId: k.tenantId, actorId: contactId, actorType: 'CLIENT_CONTACT' },
      (tx) =>
        createPortalInboxThreadTx(
          tx,
          { tenantId: k.tenantId, clientId, contactId },
          {
            subject: 'Rückfrage',
            topic: 'GENERAL',
            body: 'Guten Tag',
            clientMutationId: randomUUID(),
          },
        ),
    );
    const { messageId } = await als('leitung', (tx) =>
      replyInboxThreadTx(tx, k.sitzung('leitung'), {
        threadId,
        body: 'Antwort der Kanzlei',
        clientMutationId: randomUUID(),
      }),
    );
    await vorVersand(messageId);
    welt.wirkungen.length = 0;
    const staffId = k.personen.leitung;
    await sendInboxClientActivityMail({
      context: { tenantId: k.tenantId, actorId: staffId, actorType: 'STAFF' },
      tenantId: k.tenantId,
      clientId,
      staffId,
      threadId,
      messageId,
    });
    return welt.wirkungen.filter(({ art }) => art === 'mail').length;
  };

  it('verschickt die Hinweismail auch nach einem untergeschobenen Protokolleintrag', async () => {
    const ohneAngriff = await hinweismails(async () => undefined);
    expect(ohneAngriff).toBe(1);
    const nachAngriff = await hinweismails((messageId) =>
      als('fremd', (tx) =>
        evidenceService.record(tx, {
          tenantId: k.tenantId,
          actorType: 'STAFF',
          actorId: k.personen.fremd,
          action: 'portal_inbox.client_activity_mail_completed',
          resourceType: 'portal_inbox_message',
          resourceId: messageId,
        }),
      ),
    );
    expect(nachAngriff).toBe(1);
  });
});
