// Lesedienst aus der Quelle: `pnpm dev` startet ihn neben Web und Worker.
import { getLesedienstUrl } from '@taxtronik/config/env-schema';
import { starteLesedienst } from './dienst';

const { port } = new URL(getLesedienstUrl());
await starteLesedienst({ host: '127.0.0.1', port: Number(port || 80) });
