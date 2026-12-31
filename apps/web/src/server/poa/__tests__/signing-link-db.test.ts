// Fachkatalog: POA-SIGNING-CONFIRMATION-001, POA-SIGNING-SNAPSHOT-001, POA-LIFECYCLE-001,
// AUDIT-HASH-CHAIN-001, ACCESS-TENANT-RLS-001
//
// Die Funktionen des Signaturlinks, aufgerufen wie von einem übernommenen Portalprozess
// (PostgreSQL, Anmeldung taxtronik_portal): direkt, mit fremden Tokens und Kennungen, mit
// vorgespieltem Kontext, verschachtelt, zurückgerollt und gleichzeitig.
import { imKanzleiprozess, mitGesetztemAkteur } from '@taxtronik/db/testing/portalprozess';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { anwendungAbgewiesen, dbAbgewiesen } from '@taxtronik/db/testing/db-fehler';
import { mitAdminVerbindung } from '@taxtronik/db/testing/admin-verbindung';
import { sitzung, wartetAufSperre } from '@taxtronik/db/testing/sperren';
import { prisma, type TxClient } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { instanzNameAusQuellen } from '@taxtronik/db/instanz-name';
import { withEmptyContext } from '@taxtronik/db/tenant-context';
import { EvidenceService, LocalTimestampAdapter } from '@taxtronik/evidence';
import { hashToken } from '@/server/auth/token-hash';
import {
  alsKontakt,
  portalKontakte,
  VORGESPIELT,
  vorgespielt,
} from '@/server/portal/__tests__/portal-kontakte';
import { openSigningLink, signingLinkDocument, signWithCode } from '../signing-link';
import {
  anforderungenAltern,
  codeAusgeben,
  falsch,
  neuerLink,
  versendeteVollmacht,
  type VersendeteVollmacht,
  type Versandergebnis,
} from './signaturprobe';

type Anforderung = { id: string | null; denied: string | null; wait: number | null };

dbSuite('Signaturlink der Vollmacht im Portalprozess (PostgreSQL)', () => {
  let k!: Awaited<ReturnType<typeof portalKontakte>>;
  beforeAll(async () => {
    k = await portalKontakte();
    const [rolle] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_user AS name`;
    expect(rolle?.name).toBe('taxtronik_portal');
  });
  afterAll(() => Promise.all([owner.$disconnect(), prisma.$disconnect()]));

  const sende = (inhalt?: Parameters<typeof versendeteVollmacht>[1]) =>
    versendeteVollmacht({ ...k.ich, staffId: k.staffId }, inhalt);
  const zeile = (id: string) => owner.powerOfAttorney.findUniqueOrThrow({ where: { id } });

  const fordere = async (tokenHash: string | null): Promise<Anforderung | null> =>
    withEmptyContext(async (tx) => {
      const [antwort] = await tx.$queryRaw<Anforderung[]>`
        SELECT request_id::text AS id, denied, wait_seconds AS wait
          FROM app.poa_signing_request_code(${tokenHash})`;
      return antwort ?? null;
    });
  const zaehle = async (tx: TxClient, tokenHash: string | null, code: string) =>
    (
      await tx.$queryRaw<Array<{ id: string | null }>>`
        SELECT app.poa_signing_submit_code(${tokenHash}, ${hashToken(code)})::text AS id`
    )[0]!.id;
  const schliesse = async (tx: TxClient, tokenHash: string | null, code: string, ja = true) =>
    (
      await tx.$queryRaw<Array<{ ok: boolean }>>`
        SELECT app.poa_signing_complete(
          ${tokenHash}, ${hashToken(code)}, ${ja}, '198.51.100.7'::inet, 'Testbrowser') AS ok`
    )[0]!.ok;
  /** `work` in einer Transaktion, die danach zurückrollt; liefert, was `work` erfahren hat. */
  async function verworfen<T>(work: (tx: TxClient) => Promise<T>): Promise<T> {
    let ergebnis!: T;
    await anwendungAbgewiesen(
      withEmptyContext(async (tx) => {
        ergebnis = await work(tx);
        throw new Error('Probe zurückgerollt');
      }),
      'Probe zurückgerollt',
    );
    return ergebnis;
  }
  /** Beide Schritte wie die Anwendung. */
  const unterschreibe = (v: { rawToken: string }, code: string) =>
    signWithCode({
      rawToken: v.rawToken,
      code,
      consentAccepted: true,
      ip: '198.51.100.7',
      userAgent: 'Testbrowser',
    });
  async function mitCode(v: VersendeteVollmacht, ergebnis?: Versandergebnis): Promise<string> {
    const { id } = (await fordere(v.tokenHash))!;
    return (await codeAusgeben(id!, ergebnis))!.code;
  }
  const versuche = async (id: string) => {
    const { signingOtpAttempts, signingOtpAttemptsTotal } = await zeile(id);
    return [signingOtpAttempts, signingOtpAttemptsTotal];
  };

  async function dokument(title: string) {
    const version = (versionNo: number) => ({
      versionNo,
      storageKey: `tenants/${k.ich.tenantId}/gobd/${randomUUID()}`,
      storageBucket: 'gobd',
      storageVersionId: `objekt-${versionNo}`,
      sha256: Buffer.alloc(32, versionNo),
      sizeBytes: 10n,
      scanStatus: 'CLEAN' as const,
      scanCompletedAt: new Date(),
      createdById: k.staffId,
    });
    const { id, versions } = await owner.document.create({
      data: {
        tenantId: k.ich.tenantId,
        clientId: k.ich.clientId,
        title,
        classification: 'GOBD_CONTRACT',
        mimeType: 'application/pdf',
        versions: { create: version(1) },
      },
      include: { versions: true },
    });
    return { id, erste: versions[0]!, naechste: () => version(2) };
  }

  describe('Token öffnen', () => {
    it('zeigt zum Token genau seine Vollmacht, in jedem Kontext dasselbe', async () => {
      const v = await sende({ subject: 'Eigene Vollmacht', validUntil: '2099-12-31' });
      await sende({ subject: 'Andere Vollmacht' });
      const erwartet = {
        subject: 'Eigene Vollmacht',
        scope: 'Vertretung gegenüber dem Finanzamt',
        signerName: 'Max Beispiel',
        signerEmail: 'max.beispiel@example.test',
        validFrom: new Date('2026-01-01T00:00:00.000Z'),
        validUntil: new Date('2099-12-31T00:00:00.000Z'),
        hasDocument: false,
        tenantName: 'Kanzlei Beispiel',
      };
      expect(await openSigningLink(v.rawToken)).toEqual(erwartet);
      for (const art of VORGESPIELT)
        expect(
          await vorgespielt(
            k.fremd,
            art,
            (tx) => tx.$queryRaw`SELECT subject FROM app.poa_signing_open(${v.tokenHash})`,
          ),
        ).toEqual([{ subject: 'Eigene Vollmacht' }]);
    });

    // POA-SIGNING-SNAPSHOT-001: Die Schutz-Trigger lassen beides nicht zu; hier umgangen.
    it.each([
      [
        'versendeter Inhalt',
        `UPDATE power_of_attorney
         SET signing_content_snapshot = replace(signing_content_snapshot, 'Finanzamt', 'Finanzgericht')
       WHERE id = $1::uuid`,
      ],
      [
        'Dokument der Vollmacht',
        `UPDATE document_version SET sha256 = decode(repeat('ee', 32), 'hex')
       WHERE id = (SELECT signing_document_version_id FROM power_of_attorney WHERE id = $1::uuid)`,
      ],
      [
        'gebundene Fassung',
        `UPDATE power_of_attorney
         SET signing_content_snapshot = s.neu, signing_content_sha256 = sha256(convert_to(s.neu, 'UTF8'))
        FROM (SELECT id, replace(signing_content_snapshot, signing_document_version_id::text,
                                 gen_random_uuid()::text) AS neu FROM power_of_attorney) s
       WHERE s.id = power_of_attorney.id AND power_of_attorney.id = $1::uuid`,
      ],
    ])(
      'öffnet und unterschreibt nichts, was nach dem Versand verändert wurde: %s',
      async (name, sql) => {
        const d = name === 'versendeter Inhalt' ? undefined : await dokument('Vollmacht.pdf');
        const v = await sende(
          d && { dokument: { id: d.id, versionId: d.erste.id, sha256: d.erste.sha256 } },
        );
        const code = await mitCode(v);
        expect(await withEmptyContext((tx) => zaehle(tx, v.tokenHash, code))).toBe(v.id);
        expect(await openSigningLink(v.rawToken)).not.toBeNull();
        await mitAdminVerbindung((admin) =>
          admin.$transaction(async (tx) => {
            await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
            expect(await tx.$executeRawUnsafe(sql, v.id)).toBe(1);
          }),
        );
        expect(await openSigningLink(v.rawToken)).toBeNull();
        expect(await signingLinkDocument(v.rawToken)).toBeNull();
        expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, code))).toBe(false);
        expect((await zeile(v.id)).status).toBe('SENT');
      },
    );

    it('gibt vom Branding nur den Anzeigenamen heraus', async () => {
      const v = await sende();
      const wo = { tenantId: k.ich.tenantId, key: 'branding' };
      await owner.tenantSetting.create({
        data: { ...wo, value: { displayName: 'Kanzlei Muster', logoKey: 'intern/logo' } },
      });
      const quellen = {
        tenantName: 'Kanzlei Beispiel',
        branding: { displayName: 'Kanzlei Muster' },
      };
      try {
        expect(
          await withEmptyContext(
            (tx) => tx.$queryRaw`
              SELECT tenant_name AS "tenantName", branding
                FROM app.poa_signing_open(${v.tokenHash})`,
          ),
        ).toEqual([quellen]);
        expect((await openSigningLink(v.rawToken))?.tenantName).toBe(
          instanzNameAusQuellen(quellen),
        );
      } finally {
        await owner.tenantSetting.deleteMany({ where: wo });
      }
    });

    it('öffnet ohne gültiges Token nichts', async () => {
      const abgelaufen = await sende();
      await owner.powerOfAttorney.update({
        where: { id: abgelaufen.id },
        data: { signingTokenExpiresAt: new Date(Date.now() - 1000) },
      });
      const gestern = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const beendet = await sende({ validUntil: gestern });
      const widerrufen = await sende();
      await owner.$executeRaw`
        UPDATE power_of_attorney
           SET status = 'REVOKED', revoked_at = statement_timestamp(), revoked_reason = 'Probe',
               updated_at = statement_timestamp()
         WHERE id = ${widerrufen.id}::uuid`;
      const ersetzt = await sende();
      await owner.powerOfAttorney.update({
        where: { id: ersetzt.id },
        data: { signingTokenHash: neuerLink().tokenHash },
      });

      const tokens: Array<string | null> = [
        ...[abgelaufen, beendet, widerrufen, ersetzt].map((v) => v.tokenHash),
        hashToken('unbekannt'),
        '',
        '%',
        null,
      ];
      for (const token of tokens) {
        const zeilen = await withEmptyContext(async (tx) => [
          await tx.$queryRaw<unknown[]>`SELECT * FROM app.poa_signing_open(${token})`,
          await tx.$queryRaw<unknown[]>`SELECT * FROM app.poa_signing_document(${token})`,
          await tx.$queryRaw<unknown[]>`SELECT * FROM app.poa_signing_request_code(${token})`,
        ]);
        expect(zeilen, String(token)).toEqual([[], [], []]);
        expect(
          await withEmptyContext(async (tx) => [
            await zaehle(tx, token, '123456'),
            await schliesse(tx, token, '123456'),
          ]),
        ).toEqual([null, false]);
      }
    });

    it('gibt am letzten Gültigkeitstag noch Auskunft', async () => {
      const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format();
      expect(await openSigningLink((await sende({ validUntil: heute })).rawToken)).not.toBeNull();
    });
  });

  describe('Dokument zum Token', () => {
    it('nennt nur den Speicherort der versendeten Fassung', async () => {
      const d = await dokument('Vollmacht.pdf');
      const { id: versionId, sha256 } = d.erste;
      const v = await sende({ dokument: { id: d.id, versionId, sha256 } });
      const spaeter = await owner.documentVersion.create({
        data: { documentId: d.id, ...d.naechste() },
      });
      const gefunden = await signingLinkDocument(v.rawToken);
      expect(gefunden).toMatchObject({
        poaId: v.id,
        title: 'Vollmacht.pdf',
        classification: 'GOBD_CONTRACT',
        storageBucket: 'gobd',
        storageKey: d.erste.storageKey,
        storageVersionId: 'objekt-1',
        sizeBytes: 10n,
      });
      expect(gefunden!.storageKey).not.toBe(spaeter.storageKey);
      expect((await openSigningLink(v.rawToken))?.hasDocument).toBe(true);
      // Die Tabellen selbst sind dem Gast verschlossen oder leer.
      expect(
        await withEmptyContext(
          (tx) => tx.$queryRaw`SELECT id FROM document WHERE id = ${d.id}::uuid`,
        ),
      ).toEqual([]);
    });

    it('gibt weder ungeprüfte noch gelöschte Dokumente heraus und keines ohne Dokument', async () => {
      expect(await signingLinkDocument((await sende()).rawToken)).toBeNull();
      const d = await dokument('Gesperrt.pdf');
      const { id: versionId, sha256 } = d.erste;
      const v = await sende({ dokument: { id: d.id, versionId, sha256 } });
      const fassung = (data: object) =>
        owner.documentVersion.update({ where: { id: versionId }, data });
      for (const scanStatus of ['PENDING', 'INFECTED', 'ERROR'] as const) {
        await fassung({ scanStatus });
        expect(await signingLinkDocument(v.rawToken), scanStatus).toBeNull();
      }
      await fassung({ scanStatus: 'CLEAN', scanCompletedAt: null });
      expect(await signingLinkDocument(v.rawToken)).toBeNull();
      await fassung({ scanCompletedAt: new Date() });
      expect(await signingLinkDocument(v.rawToken)).not.toBeNull();
      await owner.document.update({ where: { id: d.id }, data: { deletedAt: new Date() } });
      expect(await signingLinkDocument(v.rawToken)).toBeNull();
    });
  });

  describe('Code anfordern', () => {
    it('lässt drei Anforderungen in 15 Minuten zu und nennt die Wartezeit', async () => {
      const v = await sende();
      // Gleichzeitig: Die Sperre der Vollmacht reiht sie auf, keine zählt an der anderen vorbei.
      const antworten = await Promise.all(Array.from({ length: 8 }, () => fordere(v.tokenHash)));
      expect(antworten.filter((a) => a?.id)).toHaveLength(3);
      const abgelehnt = antworten.filter((a) => a?.denied);
      expect(abgelehnt).toHaveLength(5);
      for (const { denied, wait } of abgelehnt as Anforderung[]) {
        expect(denied).toBe('WAIT');
        expect(wait).toBeGreaterThan(14 * 60);
        expect(wait).toBeLessThanOrEqual(15 * 60);
      }
      await anforderungenAltern(v.id, 16);
      expect((await fordere(v.tokenHash))?.id).toEqual(expect.any(String));
    });

    it('gibt je Link höchstens zehn Codes aus; ein gescheiterter Versand zählt nicht', async () => {
      const v = await sende();
      for (let i = 0; i < 12; i += 1) {
        await mitCode(v, 'FAILED');
        await anforderungenAltern(v.id, 16);
      }
      for (let i = 0; i < 10; i += 1) {
        await mitCode(v, i % 2 ? 'UNCERTAIN' : 'SENT');
        await anforderungenAltern(v.id, 16);
      }
      expect(await fordere(v.tokenHash)).toEqual({ id: null, denied: 'LINK_LIMIT', wait: null });
    });

    it('zeigt den Stand nur zum eigenen Link', async () => {
      const [v, andere] = [await sende(), await sende()];
      const { id } = (await fordere(v.tokenHash))!;
      const stand = (tokenHash: string | null) =>
        withEmptyContext(
          (tx) =>
            tx.$queryRaw`SELECT app.poa_signing_code_status(${tokenHash}, ${id}::uuid)::text AS s`,
        );
      expect(await stand(v.tokenHash)).toEqual([{ s: 'REQUESTED' }]);
      expect(await stand(andere.tokenHash)).toEqual([{ s: null }]);
      expect(await stand(null)).toEqual([{ s: null }]);
    });

    it('lässt keinen Webprozess einen Code hinterlegen oder die Tabelle erreichen', async () => {
      const v = await sende();
      const { id } = (await fordere(v.tokenHash))!;
      const hash = hashToken('123456');
      const verboten: Array<[string, (tx: TxClient) => Promise<unknown>]> = [
        [
          'issue',
          (tx) => tx.$queryRaw`SELECT * FROM app.poa_signing_issue_code(${id}::uuid, ${hash})`,
        ],
        [
          'finish',
          (tx) =>
            tx.$queryRaw`SELECT app.poa_signing_finish_code(${id}::uuid, ${hash}, 'SENT')::text`,
        ],
        ['lock', (tx) => tx.$queryRaw`SELECT id FROM app.poa_signing_lock(${v.tokenHash})`],
        ['current', (tx) => tx.$queryRaw`SELECT id FROM app.poa_signing_current(${v.tokenHash})`],
        ['active', (tx) => tx.$queryRaw`SELECT app.poa_signing_active_request(${v.tokenHash})`],
        [
          'audit',
          (tx) =>
            tx.$queryRaw`SELECT app.audit_append(${k.ich.tenantId}::uuid, 'SYSTEM', NULL,
              'poa.sign', 'power_of_attorney', ${v.id}, '{}'::jsonb)::text`,
        ],
        ['Anforderung', (tx) => tx.$queryRaw`SELECT * FROM poa_signing_code`],
        ['Zähler', (tx) => tx.$executeRaw`UPDATE poa_signing_code SET attempt_hashes = '{}'`],
      ];
      for (const [name, aufruf] of verboten) {
        await dbAbgewiesen(withEmptyContext(aufruf), { sqlState: '42501' }).catch((ursache) => {
          throw new Error(`Portal: ${name}`, { cause: ursache });
        });
        await dbAbgewiesen(
          imKanzleiprozess(() => prisma.$transaction((tx) => aufruf(tx))),
          { sqlState: '42501' },
        ).catch((ursache) => {
          throw new Error(`Kanzlei: ${name}`, { cause: ursache });
        });
      }
      // Die Vollmacht selbst: ihr Hash des Codes, ihr Zähler, ihr Status.
      for (const sql of [
        `SELECT signing_otp_hash FROM power_of_attorney`,
        `UPDATE power_of_attorney SET signing_otp_attempts = 0`,
        `UPDATE power_of_attorney SET status = 'SIGNED'`,
      ])
        for (const art of ['CLIENT_CONTACT', 'STAFF', 'SYSTEM'])
          await dbAbgewiesen(
            mitGesetztemAkteur({ ...k.ich, actorId: k.ich.contactId, actorType: art }, (tx) =>
              tx.$executeRawUnsafe(sql),
            ),
            { sqlState: '42501', meldung: 'permission denied for table power_of_attorney' },
          );
    });

    it('lässt den Kontakt auch mit der Rolle der Kanzlei keine Vollmacht lesen oder ändern', async () => {
      const v = await versendeteVollmacht({ ...k.ich, staffId: k.staffId });
      const gesehen = await imKanzleiprozess(() =>
        alsKontakt(k.ich, async (tx) => [
          await tx.powerOfAttorney.count({ where: { id: v.id } }),
          (await tx.powerOfAttorney.updateMany({ where: { id: v.id }, data: { status: 'SIGNED' } }))
            .count,
        ]),
      );
      expect(gesehen).toEqual([0, 0]);
    });
  });

  describe('Code beim Worker', () => {
    it('gilt nur für eine frische Anforderung des aktuellen Links und nur einmal', async () => {
      const v = await sende();
      const erste = (await fordere(v.tokenHash))!.id!;
      expect(await codeAusgeben(erste)).toMatchObject({ to: 'max.beispiel@example.test' });
      expect(await codeAusgeben(erste)).toBeNull();
      expect(await codeAusgeben(randomUUID())).toBeNull();

      const alt = (await fordere(v.tokenHash))!.id!;
      await anforderungenAltern(v.id, 3);
      expect(await codeAusgeben(alt)).toBeNull();

      // Die Kanzlei versendet neu, während die Anforderung wartet: Der neue Link bleibt ohne Code.
      const wartend = (await fordere(v.tokenHash))!.id!;
      const neu = neuerLink();
      await owner.powerOfAttorney.update({
        where: { id: v.id },
        data: { signingTokenHash: neu.tokenHash, signingOtpHash: null, signingOtpExpiresAt: null },
      });
      expect(await codeAusgeben(wartend)).toBeNull();
      expect(await zeile(v.id)).toMatchObject({
        signingTokenHash: neu.tokenHash,
        signingOtpHash: null,
      });
    });

    it('macht den Code nach sicherem Fehlschlag ungültig, nicht aber einen neueren', async () => {
      const v = await sende();
      const code = await mitCode(v, 'FAILED');
      expect(await zeile(v.id)).toMatchObject({ signingOtpHash: null, signingOtpExpiresAt: null });
      expect(await unterschreibe(v, code)).toBe(false);

      const langsam = (await fordere(v.tokenHash))!.id!;
      const hash = hashToken('111111');
      await owner.$queryRaw`SELECT 1 FROM app.poa_signing_issue_code(${langsam}::uuid, ${hash})`;
      const neuer = await mitCode(v);
      await owner.$executeRaw`
        SELECT app.poa_signing_finish_code(${langsam}::uuid, ${hash}, 'FAILED')`;
      expect(await unterschreibe(v, neuer)).toBe(true);
    });
  });

  describe('Unterschrift mit Code', () => {
    it('vergleicht nur eine gezählte und festgeschriebene Eingabe', async () => {
      const v = await sende();
      const code = await mitCode(v);
      // Ohne Anmeldung der Eingabe.
      expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, code))).toBe(false);
      // In derselben Transaktion, auch aus einem Sicherungspunkt.
      expect(
        await withEmptyContext(async (tx) => {
          expect(await zaehle(tx, v.tokenHash, code)).toBe(v.id);
          return schliesse(tx, v.tokenHash, code);
        }),
      ).toBe(false);
      const zweite = await sende();
      const zweiterCode = await mitCode(zweite);
      expect(
        await verworfen(async (tx) => {
          await tx.$executeRawUnsafe('SAVEPOINT raten');
          await zaehle(tx, zweite.tokenHash, zweiterCode);
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT raten');
          return schliesse(tx, zweite.tokenHash, zweiterCode);
        }),
      ).toBe(false);
      expect(await versuche(zweite.id)).toEqual([0, 0]);
      // Die zurückgerollte Eingabe zählt nicht und öffnet auch nichts.
      expect(await withEmptyContext((tx) => schliesse(tx, zweite.tokenHash, zweiterCode))).toBe(
        false,
      );
      expect((await zeile(v.id)).status).toBe('SENT');
      // Die erste Eingabe wurde festgeschrieben: Jetzt gilt sie.
      expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, code))).toBe(true);
    });

    it('begrenzt das Raten auf fünf je Code und 15 je Link, auch wenn der Vergleich zurückrollt', async () => {
      const v = await sende();
      let gezaehlt = 0;
      for (let runde = 0; runde < 6; runde += 1) {
        const anforderung = await fordere(v.tokenHash);
        if (!anforderung?.id) break;
        const { code } = (await codeAusgeben(anforderung.id))!;
        for (let i = 1; i <= 4; i += 1) {
          const eingabe = falsch(code, i);
          const id = await withEmptyContext((tx) => zaehle(tx, v.tokenHash, eingabe));
          if (id === null) break;
          gezaehlt += 1;
          expect(await verworfen((tx) => schliesse(tx, v.tokenHash, eingabe))).toBe(false);
        }
        await anforderungenAltern(v.id, 16);
      }
      expect(gezaehlt).toBe(15);
      expect(await fordere(v.tokenHash)).toBeNull();

      const w = await sende();
      const code = await mitCode(w);
      for (let i = 1; i <= 5; i += 1)
        expect(await withEmptyContext((tx) => zaehle(tx, w.tokenHash, falsch(code, i)))).toBe(w.id);
      // Ohne das Ergebnis abzuholen: weder der richtige Code noch ein neuer.
      expect(await withEmptyContext((tx) => zaehle(tx, w.tokenHash, code))).toBeNull();
      expect(await fordere(w.tokenHash)).toBeNull();
    });

    it('zählt gleichzeitige Eingaben einzeln und verbraucht den Link mit der fünften', async () => {
      const v = await sende();
      const code = await mitCode(v);
      const ergebnisse = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          withEmptyContext((tx) => zaehle(tx, v.tokenHash, falsch(code, i + 1))),
        ),
      );
      expect(ergebnisse.filter(Boolean)).toHaveLength(5);
      expect(await versuche(v.id)).toEqual([5, 5]);

      const w = await sende();
      const wCode = await mitCode(w);
      for (let i = 1; i <= 5; i += 1) expect(await unterschreibe(w, falsch(wCode, i))).toBe(false);
      expect(await zeile(w.id)).toMatchObject({
        status: 'SENT',
        signingTokenHash: null,
        signingOtpHash: null,
      });
      expect(await openSigningLink(w.rawToken)).toBeNull();
      expect(await unterschreibe(w, wCode)).toBe(false);
    });

    it('nimmt nach vier Fehlversuchen noch den richtigen Code an', async () => {
      const v = await sende();
      const code = await mitCode(v);
      for (let i = 1; i <= 4; i += 1) expect(await unterschreibe(v, falsch(code, i))).toBe(false);
      expect(await versuche(v.id)).toEqual([4, 4]);
      expect(await unterschreibe(v, code)).toBe(true);
    });

    it('setzt mit einem neuen Code nur den Zähler je Code zurück', async () => {
      const v = await sende();
      const alt = await mitCode(v);
      expect(await unterschreibe(v, falsch(alt))).toBe(false);
      const neu = await mitCode(v);
      expect(await versuche(v.id)).toEqual([0, 1]);
      // Eine früher gezählte Eingabe gilt nicht für den neuen Code, der alte Code auch nicht.
      expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, falsch(alt)))).toBe(false);
      if (alt !== neu) expect(await unterschreibe(v, alt)).toBe(false);
      expect(await unterschreibe(v, neu)).toBe(true);
    });

    it('verrechnet einen Fehlversuch zum alten Link nicht mit dem neuen', async () => {
      const v = await sende();
      const code = await mitCode(v);
      const neu = neuerLink();
      await owner.powerOfAttorney.update({
        where: { id: v.id },
        data: { signingTokenHash: neu.tokenHash, signingOtpHash: null, signingOtpExpiresAt: null },
      });
      expect(await unterschreibe(v, falsch(code))).toBe(false);
      expect(await versuche(v.id)).toEqual([0, 0]);
      // Der neue Link kennt den alten Code nicht.
      expect(await unterschreibe(neu, code)).toBe(false);
      expect((await zeile(v.id)).signingTokenHash).toBe(neu.tokenHash);
    });

    it('weist einen Code ab, der zwischen Eingabe und Abschluss abläuft', async () => {
      const v = await sende();
      const code = await mitCode(v);
      expect(await withEmptyContext((tx) => zaehle(tx, v.tokenHash, code))).toBe(v.id);
      await owner.powerOfAttorney.update({
        where: { id: v.id },
        data: { signingOtpExpiresAt: new Date(Date.now() - 1) },
      });
      expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, code))).toBe(false);
      // Ein abgelaufener Code ist kein Fehlversuch.
      expect(await unterschreibe(v, code)).toBe(false);
      expect(await versuche(v.id)).toEqual([1, 1]);
      expect((await zeile(v.id)).status).toBe('SENT');
    });

    it('wartet auf einen Widerruf und unterschreibt danach nicht mehr', async () => {
      const v = await sende();
      const code = await mitCode(v);
      expect(await withEmptyContext((tx) => zaehle(tx, v.tokenHash, code))).toBe(v.id);
      let abschluss!: Promise<boolean>;
      await owner.$transaction(
        async (tx) => {
          await tx.$executeRaw`
            UPDATE power_of_attorney
               SET status = 'REVOKED', revoked_at = statement_timestamp(), revoked_reason = 'Probe',
                   signing_token_hash = NULL, signing_otp_hash = NULL,
                   updated_at = statement_timestamp()
             WHERE id = ${v.id}::uuid`;
          abschluss = withEmptyContext((portal) => schliesse(portal, v.tokenHash, code));
          await wartetAufSperre(owner, await sitzung(tx), abschluss);
        },
        { timeout: 20_000 },
      );
      expect(await abschluss).toBe(false);
      expect((await zeile(v.id)).status).toBe('REVOKED');
    });

    it('unterschreibt nicht ohne ausdrückliche Zustimmung', async () => {
      const v = await sende();
      const code = await mitCode(v);
      await withEmptyContext((tx) => zaehle(tx, v.tokenHash, code));
      expect(await withEmptyContext((tx) => schliesse(tx, v.tokenHash, code, false))).toBe(false);
      expect((await zeile(v.id)).status).toBe('SENT');
    });

    it('unterschreibt bei gleichzeitigem Absenden genau einmal', async () => {
      const v = await sende();
      const code = await mitCode(v);
      const ergebnisse = await Promise.all([1, 2, 3].map(() => unterschreibe(v, code)));
      expect(ergebnisse.filter(Boolean)).toHaveLength(1);
      expect(await owner.auditLog.count({ where: { resourceId: v.id, action: 'poa.sign' } })).toBe(
        1,
      );
      expect(await owner.notification.count({ where: { resourceId: v.id } })).toBe(1);
    });

    // AUDIT-HASH-CHAIN-001: Der Eintrag entsteht in SQL; die Kette muss für den Prüfer in
    // TypeScript dieselbe sein, auch mit Zeichen, die JSON maskiert.
    it('schreibt den Nachweis so, dass die Prüfkette ihn nachrechnet', async () => {
      const service = new EvidenceService(new LocalTimestampAdapter());
      const subject = 'Vollmacht „Süd" \\ 100 % <b> 📄 \u2028 é';
      const browser = 'Browser "x"\\y \t\u007f/ \u00a0 🦊';
      const v = await sende({ subject, signerName: 'Zoë "Muster" O\u2019Beispiel' });
      const code = await mitCode(v);
      expect(
        await signWithCode({
          rawToken: v.rawToken,
          code,
          consentAccepted: true,
          ip: '2001:db8::7',
          userAgent: browser,
        }),
      ).toBe(true);
      const poa = await zeile(v.id);
      const eintrag = await owner.auditLog.findFirstOrThrow({
        where: { resourceId: v.id, action: 'poa.sign' },
      });
      expect(eintrag).toMatchObject({
        tenantId: k.ich.tenantId,
        actorType: 'CLIENT_CONTACT',
        actorId: k.ich.contactId,
        resourceType: 'power_of_attorney',
        before: null,
        ip: '2001:db8::7',
        userAgent: browser,
        occurredAt: poa.signedAt,
        after: {
          signerEmail: 'max.beispiel@example.test',
          signerName: 'Zoë "Muster" O\u2019Beispiel',
          signedAt: poa.signedAt!.toISOString(),
          explicitContentConsent: true,
          signedContentSha256: Buffer.from(poa.signingContentSha256!).toString('hex'),
          signedDocumentVersionId: null,
          signedDocumentSha256: null,
          snapshotSchemaVersion: 1,
          ip: '2001:db8::7',
          userAgent: browser,
        },
      });
      // Davor und danach schreibt die Anwendung in dieselbe Kette.
      await imKanzleiprozess(() =>
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${k.ich.tenantId}, true),
            set_config('app.current_actor_type', 'SYSTEM', true)`;
          await service.record(tx, {
            tenantId: k.ich.tenantId,
            actorType: 'SYSTEM',
            actorId: null,
            action: 'test.danach',
            resourceType: 'test',
            resourceId: randomUUID(),
          });
        }),
      );
      expect(
        await owner.$transaction((tx) => service.verifyChain(tx, k.ich.tenantId)),
      ).toMatchObject({ ok: true });
    });

    it('lässt vom Kontext des Aufrufers nur einen Gast der Kanzlei des Links', async () => {
      const v = await sende();
      const code = await mitCode(v);
      await withEmptyContext((tx) => zaehle(tx, v.tokenHash, code));
      const kontext = await alsKontakt(k.fremd, async (tx) => {
        expect(await schliesse(tx, v.tokenHash, code)).toBe(true);
        return tx.$queryRaw`
          SELECT app.current_tenant_id()::text AS kanzlei, app.current_actor_id()::text AS akteur,
                 app.current_actor_type() AS art`;
      });
      expect(kontext).toEqual([{ kanzlei: k.ich.tenantId, akteur: null, art: 'PORTAL_GAST' }]);
      expect(
        (await owner.auditLog.findFirstOrThrow({ where: { resourceId: v.id } })).tenantId,
      ).toBe(k.ich.tenantId);
    });
  });
});
