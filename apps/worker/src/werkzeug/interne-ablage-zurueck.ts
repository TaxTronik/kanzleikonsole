// ./taxtronik werkzeug interne-ablage-zurueck; `./taxtronik rollback` ruft es selbst auf, wenn das
// Ziel den Bucket `staff-private` nicht kennt. Läuft im Werkzeug-Container (ADR 0018).
import '@taxtronik/config/profiles/cli-betrieb';
import { legeInterneDateienZurueck } from '../interne-ablage-zurueck';

legeInterneDateienZurueck()
  .then(({ zurueckgelegt, vorhanden, fehlend }) => {
    console.log(
      `[interne-ablage-zurueck] ${zurueckgelegt} Dateien nach general zurückgelegt, ` +
        `${vorhanden} lagen schon dort.`,
    );
    if (fehlend.length > 0) {
      console.error(
        `[interne-ablage-zurueck] WARNUNG: ${fehlend.length} Dateien fehlen in general und ` +
          `staff-private oder passen nicht zu ihrer Zeile:\n  ${fehlend.join('\n  ')}`,
      );
    }
    // Sonst wartet der Prozess noch auf das Leerlauf-Limit des Verbindungspools.
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(`[interne-ablage-zurueck] FEHLER: ${(error as Error).message}`);
    process.exit(1);
  });
