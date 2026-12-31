// DOC-PORTAL-SHARING-001: Eine Vorschau als `text/plain` erhält zusätzlich die CSP `sandbox`.
// Die Kopfzeilen des Proxys stehen schon auf der Antwort, wenn Next die Antwort der Route
// überträgt; vorhandene Kopfzeilen ersetzt es nicht. Der Test verbindet deshalb beide Teile
// mit dem Übertragungsschritt von Next (`sendResponse`) und einem echten HTTP-Server.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NodeNextRequest, NodeNextResponse } from 'next/dist/server/base-http/node';
import { sendResponse } from 'next/dist/server/send-response';
import { mitDateiCsp } from '../lib/datei-csp';
import { previewSecurityHeaders } from '../server/storage/preview-mime';

const ORIGINAL_ENV = { ...process.env };
let server: Server;
let adresse: string;

beforeAll(async () => {
  process.env = {
    ...ORIGINAL_ENV,
    NODE_ENV: 'production',
    NEXT_RUNTIME: 'nodejs',
    TAXTRONIK_PROZESS: 'portal',
    NEXTAUTH_URL: 'https://staff.example.test',
    PORTAL_PUBLIC_URL: 'https://portal.example.test',
  };
  vi.resetModules();
  const { proxy } = await import('../proxy');
  server = createServer((req, res) => {
    const vomProxy = proxy(new NextRequest(`https://portal.example.test${req.url}`));
    vomProxy.headers.forEach((wert, name) => {
      if (!name.startsWith('x-middleware-')) res.setHeader(name, wert);
    });
    const typ = new URL(req.url!, 'http://probe').searchParams.get('typ')!;
    const antwort = new Response('Probe', {
      headers: { 'content-type': typ, ...previewSecurityHeaders(typ) },
    });
    const route = req.url!.startsWith('/poa/sign/document') ? mitDateiCsp(antwort) : antwort;
    void sendResponse(new NodeNextRequest(req), new NodeNextResponse(res), route);
  });
  await new Promise<void>((fertig) => server.listen(0, '127.0.0.1', fertig));
  adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((fertig) => server.close(fertig));
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

describe('DOC-PORTAL-SHARING-001: CSP der Route', () => {
  async function abruf(pfad: string) {
    const antwort = await fetch(adresse + pfad);
    expect(antwort.status).toBe(200);
    expect(await antwort.text()).toBe('Probe');
    // Der Proxy hat die Anfrage durchgereicht und seine eigenen Kopfzeilen gesetzt.
    expect(antwort.headers.get('x-request-id')).toBeTruthy();
    return antwort.headers.get('content-security-policy');
  }

  it('kommt bei einer Textvorschau beim Browser an', async () => {
    expect(await abruf('/poa/sign/document?typ=text/plain')).toBe('sandbox');
  });

  it('lässt eine PDF ohne sandbox, aber nicht ohne CSP', async () => {
    const csp = await abruf('/poa/sign/document?typ=application/pdf');
    expect(csp).toMatch(/^default-src 'none';/u);
    expect(csp).not.toContain('sandbox');
  });

  it('bleibt auf anderen Wegen die des Proxys', async () => {
    expect(await abruf('/api/portal/ical/probe?typ=text/calendar')).toContain("'strict-dynamic'");
  });
});
