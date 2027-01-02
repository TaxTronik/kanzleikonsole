// Fachkatalog: AUDIT-HASH-CHAIN-001
// Ein Kontakt hängt über seine eigene Sitzung übergroße Einträge an. Die Kette der Kanzlei muss
// danach prüfbar bleiben; entfernen lässt sich kein Eintrag.
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, expect, it } from 'vitest';
import { dbSuite } from '@taxtronik/db/testing/db-suite';
import { prisma } from '@taxtronik/db';
import { prismaOwner as owner } from '@taxtronik/db/owner-client';
import { rollenUrl } from '@taxtronik/db/testing/portalanmeldung';
import { LocalTimestampAdapter } from '../ports/timestamp';
import { EvidenceService } from '../service';
import { verifyChainInSegments } from '../verify-segments';

const { Client } = createRequire(new URL('../../../db/package.json', import.meta.url))('pg');
const service = new EvidenceService(new LocalTimestampAdapter());
const verbinde = async (rolle: string) => {
  const c = new Client({ connectionString: rollenUrl(rolle) });
  await c.connect();
  return c;
};

dbSuite('Übergroßer Protokolleintrag eines Kontakts', () => {
  afterAll(async () => {
    await Promise.all([owner.$disconnect(), prisma.$disconnect()]);
  });

  // Node liest höchstens 0x1fffffe8 Zeichen in einen Text; ein Steuerzeichen belegt in der Datenbank
  // eins, als JSON sechs. Den größeren Eintrag kann danach keine Prüfung mehr lesen, der Prozess
  // endet. Viele mittlere wirken ebenso: Die Prüfung liest 1.000 auf einmal.
  it.each([
    [10_000, 'angenommen'],
    [11_000, 'abgewiesen'],
    [1_000_000, 'abgewiesen'],
    [95_000_000, 'abgewiesen'],
  ] as const)(
    '%i Steuerzeichen: %s, die Kette bleibt prüfbar',
    async (zeichen, soll) => {
      const admin = await verbinde('taxtronik');
      const portal = await verbinde('taxtronik_portal');
      const [k, c, kt, g] = [randomUUID(), randomUUID(), randomUUID(), randomUUID() + randomUUID()];
      try {
        await admin.query(
          `INSERT INTO tenant (id, slug, name, updated_at) VALUES ($1,$2,'Kanzlei Probe',now())`,
          [k, `gross-${k}`],
        );
        await admin.query('SET session_replication_role = replica');
        await admin.query(
          `INSERT INTO client (id, tenant_id, kind, name, allow_active, onboarding_completed_at, updated_at) VALUES ($1,$2,'JURPERS','Beispiel GmbH',true,now(),now())`,
          [c, k],
        );
        await admin.query('RESET session_replication_role');
        await admin.query(
          `INSERT INTO client_contact (id, tenant_id, client_id, email, full_name, updated_at) VALUES ($1,$2,$3,$4,'Max Beispiel',now())`,
          [kt, k, c, `${kt}@example.test`],
        );
        await admin.query(
          `INSERT INTO portal_session (secret_hash, tenant_id, contact_id, origin_contact_id, expires_at) VALUES ($1,$2,$3,$3, now() + interval '1 hour')`,
          [createHash('sha256').update(g).digest(), k, kt],
        );
        // Hier zählt die Größe. Das Zeitlimit der Rolle (20 s) prüft portal-haengt; auf einem
        // ausgelasteten Rechner käme es dem Abweisen sonst zuvor.
        await portal.query('SET transaction_timeout = 0');
        await portal.query(`SELECT set_config('app.portal_session',$1,false)`, [g]);
        const geschrieben = await portal
          .query(
            `SELECT id FROM app.audit_record($1,'CLIENT_CONTACT',$2,'portal.probe','probe','1',NULL,jsonb_build_object('x', repeat(chr(1), $3::int)),NULL,NULL)`,
            [k, kt, zeichen],
          )
          .then(
            () => 'angenommen',
            (fehler: { code: string }) => (fehler.code === '54000' ? 'abgewiesen' : fehler.code),
          );
        expect(geschrieben).toBe(soll);
        if (geschrieben !== 'angenommen') return;
        const ergebnis = await verifyChainInSegments(
          service,
          (work) => owner.$transaction(work, { timeout: 60_000, maxWait: 20_000 }),
          k,
        );
        expect(ergebnis.checked).toBe(1);
        expect(ergebnis.firstBreak ?? null).toBeNull();
        // Ereignis und Gegenstand stehen in Listen und Exporten, tausende auf einmal.
        for (const [ereignis, art, kennung] of [
          [501, 1, 1],
          [1, 501, 1],
          [1, 1, 501],
        ]) {
          await expect(
            portal.query(
              `SELECT FROM app.audit_record($1,'CLIENT_CONTACT',$2,repeat('ä',$3::int),repeat('ä',$4::int),repeat('ä',$5::int),NULL,NULL,NULL,NULL)`,
              [k, kt, ereignis, art, kennung],
            ),
          ).rejects.toMatchObject({ code: '54000' });
        }
        // Den Browser nennt eine Kopfzeile beliebiger Länge; an ihr scheitert kein Vorgang.
        await portal.query(
          `SELECT FROM app.audit_record($1,'CLIENT_CONTACT',$2,repeat('ä',500),repeat('ä',500),repeat('ä',500),NULL,NULL,NULL,repeat('b',20000))`,
          [k, kt],
        );
        const { rows } = await admin.query(
          `SELECT length(action) AS ereignis, length(user_agent) AS browser FROM audit_log WHERE tenant_id = $1 ORDER BY id DESC LIMIT 1`,
          [k],
        );
        expect(rows).toEqual([{ ereignis: 500, browser: 500 }]);
        // Die Kanzlei darf mehr: Eine Stichprobe protokolliert bis zu 50.000 Kennungen.
        const app = await verbinde('taxtronik_app');
        try {
          await app.query(
            `SELECT set_config('app.current_tenant_id',$1,false), set_config('app.current_actor_type','SYSTEM',false)`,
            [k],
          );
          const vonKanzlei = (kennungen: number) =>
            app.query(
              `SELECT id FROM app.audit_record($1,'SYSTEM',NULL,'risk.los.gezogen','quantenlos','1',NULL,
                 (SELECT jsonb_agg(gen_random_uuid()) FROM generate_series(1,$2::int)),NULL,NULL)`,
              [k, kennungen],
            );
          await expect(vonKanzlei(50_000)).resolves.toMatchObject({ rowCount: 1 });
          await expect(vonKanzlei(250_000)).rejects.toMatchObject({ code: '54000' });
        } finally {
          await app.end();
        }
      } finally {
        await Promise.all([admin.end(), portal.end()]);
      }
    },
    180_000,
  );
});
