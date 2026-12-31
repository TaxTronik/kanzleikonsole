// Einstieg für Sicherung und Wiederherstellung außerhalb des Webdienstes:
//   pnpm backup:run [--out-file <Datei>]      (im Betrieb: ./taxtronik backup)
//   pnpm backup:restore --list | --latest …   (im Betrieb: ./taxtronik restore)
// Im Betrieb läuft er gebündelt im Werkzeug-Container (ADR 0018).
import '@taxtronik/config/profiles/cli-sicherung';
import { main as restore } from '@/server/backup/restore';
import { main as backup } from '@/server/backup/runner';

const [befehl, ...argumente] = process.argv.slice(2);

async function lauf(): Promise<void> {
  if (befehl === 'backup') await backup(argumente);
  else if (befehl === 'restore') await restore(argumente);
  else throw new Error('Erwartet: backup oder restore als erstes Argument.');
}

lauf()
  // Sonst wartet der Prozess noch auf das Leerlauf-Limit des Verbindungspools.
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    const text = (error as Error).message;
    console.error(
      befehl === 'restore' ? `Restore fehlgeschlagen: ${text}` : `[backup] Fehler: ${text}`,
    );
    process.exit(1);
  });
