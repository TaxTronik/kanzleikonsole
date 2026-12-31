import { once } from 'node:events';
import { createConnection } from 'node:net';

import { storageConfig } from './config';

const MAX_REPLY = 4096;

/** Reply to a clamd command without payload; both are NUL-terminated frames. */
export async function askClamAv(
  host: string,
  port: number,
  command: string,
  timeoutMs: number,
): Promise<string> {
  const socket = createConnection({ host, port, signal: AbortSignal.timeout(timeoutMs) });
  let received = '';
  try {
    await once(socket, 'connect');
    socket.write(`z${command}\0`);
    for await (const chunk of socket) {
      received += chunk.toString('latin1');
      const end = received.indexOf('\0');
      if (end >= 0) return received.slice(0, end);
      if (received.length > MAX_REPLY) break;
    }
    throw new Error(`ClamAV hat auf ${command} nicht vollständig geantwortet.`);
  } finally {
    socket.destroy();
  }
}

export async function pingClamAv(timeoutMs: number): Promise<void> {
  const { CLAMAV_HOST, CLAMAV_PORT } = storageConfig();
  if ((await askClamAv(CLAMAV_HOST, CLAMAV_PORT, 'PING', timeoutMs)) !== 'PONG') {
    throw new Error('ClamAV hat auf PING nicht mit PONG geantwortet.');
  }
}
