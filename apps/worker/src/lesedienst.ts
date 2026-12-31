// Einstieg des Lesediensts im Worker-Image (docs/adr/0024), gebündelt als
// dist/lesedienst.js. Der Dienst `lesedienst` in infra/compose/docker-compose.app.yml
// startet ihn ohne Geheimnisse und ohne Internet; je Datei läuft lesedienst-leser.js
// in einem eigenen Prozess.

import { starteLesedienst } from '@taxtronik/lesedienst/dienst';

const dienst = await starteLesedienst({ leser: new URL('./lesedienst-leser.js', import.meta.url) });
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void dienst.schliesse().then(() => process.exit(0)));
}
