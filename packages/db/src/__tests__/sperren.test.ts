// Der Helfer aus ../testing/sperren muss scheitern, wenn niemand wartet: Sonst belegten die
// Suiten, die ihn nutzen, ihre Sperre nicht.
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../prisma-client';
import { createPostgresAdapter, optionalDatabaseUrl } from '../prisma-adapter';
import { anwendungAbgewiesen } from '../testing/db-fehler';
import { sitzung, wartetAufSperre } from '../testing/sperren';

const SCHLUESSEL = 2_026_122_601;

describe('wartetAufSperre', () => {
  const owner = new PrismaClient({
    adapter: createPostgresAdapter(optionalDatabaseUrl(process.env['DATABASE_URL'])),
  });
  const sperren = () =>
    owner.$transaction((tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${SCHLUESSEL}::int)`);

  /** Hält die Sperre, solange `run` läuft. */
  const unterSperre = (run: (halter: number) => Promise<unknown>) =>
    owner.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SCHLUESSEL}::int)`;
      await run(await sitzung(tx));
    });

  afterAll(() => owner.$disconnect());

  it('kehrt zurück, während der Vorgang an der Sperre hängt', async () => {
    let fertig = false;
    let vorgang: Promise<unknown> | undefined;
    await unterSperre(async (halter) => {
      vorgang = sperren().then(() => {
        fertig = true;
      });
      await wartetAufSperre(owner, halter, vorgang);
      expect(fertig).toBe(false);
    });
    await vorgang;
    expect(fertig).toBe(true);
  });

  it.each([
    ['gelingt', () => owner.$queryRaw`SELECT 1 AS eins`, [{ eins: 1 }]],
    ['abgewiesen wird', () => owner.$queryRaw`SELECT 1 / 0`, expect.any(Error)],
  ])(
    'scheitert, wenn der Vorgang ohne Warten %s, und nennt den Grund',
    async (_name, vorgang, grund) => {
      await unterSperre(async (halter) => {
        const fehler = await anwendungAbgewiesen(
          wartetAufSperre(owner, halter, vorgang()),
          'Der Vorgang endete, ohne auf die Sperre zu warten.',
        );
        expect(fehler.cause).toEqual(grund);
      });
    },
  );

  it('scheitert nach der Frist, wenn niemand wartet', async () => {
    await unterSperre(async (halter) => {
      const uhr = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(8_001);
      try {
        await anwendungAbgewiesen(
          wartetAufSperre(owner, halter, new Promise(() => {})),
          'Der Vorgang wartet nicht auf die Sperre.',
        );
      } finally {
        uhr.mockRestore();
      }
    });
  });
});
