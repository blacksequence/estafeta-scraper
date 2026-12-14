import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import { createEstafetaClient } from '../src/scrape.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

export const FIXED_TIME = '2026-12-14T12:00:00.000Z';
export const DELIVERED_GUIDE = '900000000001A000000002';
export const REGISTERED_GUIDE = '900000000001A000000003';
export const NOT_FOUND_GUIDE = '900000000001A000000004';
export const MALFORMED_GUIDE = '900000000001A000000005';
export const UPSTREAM_ERROR_GUIDE = '900000000001A000000006';
export const SIGNATURE_ERROR_GUIDE = '900000000001A000000007';

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(body);
}

function startFixtureServer() {
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const body = Buffer.concat(chunks).toString('utf8');
      requests.push({
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body,
        contentType: request.headers['content-type'] ?? '',
      });

      if (request.method === 'GET' && url.pathname === '/es/Tracking/searchByGet') {
        const number = url.searchParams.get('wayBill');
        if (number === DELIVERED_GUIDE) return send(response, 200, fixture('lookup-delivered.html'));
        if (number === '9000000001') return send(response, 200, fixture('lookup-multiple.html'));
        if (number === REGISTERED_GUIDE) return send(response, 200, fixture('lookup-registered.html'));
        if (number === NOT_FOUND_GUIDE) return send(response, 200, fixture('lookup-not-found.html'));
        if (number === MALFORMED_GUIDE) return send(response, 200, '<html><body>unexpected</body></html>');
        if (number === UPSTREAM_ERROR_GUIDE) return send(response, 500, 'server error');
        if (number === SIGNATURE_ERROR_GUIDE) {
          return send(response, 200, fixture('lookup-delivered.html').replaceAll(DELIVERED_GUIDE, SIGNATURE_ERROR_GUIDE));
        }
        return send(response, 404, 'not found');
      }

      if (request.method === 'POST' && url.pathname === '/es/Tracking/GetTrackingItemHistory') {
        const waybill = new URLSearchParams(body).get('waybill');
        if (waybill === DELIVERED_GUIDE || waybill === SIGNATURE_ERROR_GUIDE) {
          return send(response, 200, fixture('history-delivered.html'));
        }
        return send(response, 200, fixture('history-empty.html'));
      }

      if (request.method === 'POST' && url.pathname === '/es/Tracking/GetTrackingSignatureBase64') {
        const shipmentIndex = new URLSearchParams(body).get('shipmentIndex');
        if (shipmentIndex === SIGNATURE_ERROR_GUIDE) return send(response, 500, 'signature error');
        return send(response, 200, fixture('signature.html'));
      }

      return send(response, 404, 'not found');
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () =>
          new Promise((closeResolve, closeReject) => {
            server.close((error) => (error ? closeReject(error) : closeResolve()));
            server.closeIdleConnections?.();
          }),
      });
    });
  });
}

export async function withFixtureServer(run) {
  const server = await startFixtureServer();
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

export async function withClient(server, options, run) {
  const warnings = [];
  const client = createEstafetaClient({
    baseUrl: server.baseUrl,
    retryLimit: 0,
    now: () => new Date(FIXED_TIME),
    onWarning: (code, error) => warnings.push({ code, message: error.message }),
    ...options,
  });
  try {
    await run(client, warnings);
  } finally {
    await client.close();
  }
}
