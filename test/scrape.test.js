import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { createEstafetaClient } from '../src/scrape.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const FIXED_TIME = '2026-12-14T12:00:00.000Z';
const DELIVERED_GUIDE = '900000000001A000000002';
const REGISTERED_GUIDE = '900000000001A000000003';
const NOT_FOUND_GUIDE = '900000000001A000000004';
const MALFORMED_GUIDE = '900000000001A000000005';
const UPSTREAM_ERROR_GUIDE = '900000000001A000000006';
const SIGNATURE_ERROR_GUIDE = '900000000001A000000007';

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

async function withFixtureServer(run) {
  const server = await startFixtureServer();
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

async function withClient(server, options, run) {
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

test('scrapes a delivered guide through lookup, history, and signature endpoints', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client, warnings) => {
      const result = await client.scrape('900000000001a000000002');
      const expectedBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

      assert.deepEqual(result, {
        trackingNumber: DELIVERED_GUIDE,
        guide: DELIVERED_GUIDE,
        trackingCode: '9000000001',
        deliveryService: 'Terrestre',
        status: 'Entregado',
        statusStep: 4,
        steps: ['Recibido por Estafeta', 'En Tránsito', 'En Proceso de Entrega a Domicilio', 'Entregado'],
        estimatedDeliveryDate: '02/07/2025',
        lastUpdate: { time: '14:23', date: '30/08/2026', location: '80014, CULIACAN' },
        movements: [
          { time: '14:23', date: '30/08/2026', description: 'Entregado', location: 'Example City' },
          { time: '12:44', date: '30/08/2026', description: 'En proceso de entrega a domicilio', location: 'Example City' },
          { time: '12:41', date: '30/08/2026', description: 'En tránsito', location: 'Example City' },
          { time: '18:00', date: '29/08/2026', description: 'En tránsito', location: 'Example Gateway' },
          { time: '09:15', date: '29/08/2026', description: 'Recibido por estafeta', location: 'Example Origin' },
        ],
        electronicSignature: {
          dataUri: `data:image/png;base64,${expectedBase64}`,
          mimeType: 'image/png',
          bytes: Buffer.from(expectedBase64, 'base64').length,
        },
        sourceUrl: `${server.baseUrl}/es/Tracking/searchByGet?wayBill=${DELIVERED_GUIDE}&wayBillType=1&isShipmentDetail=True`,
        scrapedAt: FIXED_TIME,
      });
      assert.deepEqual(warnings, []);
      assert.deepEqual(
        server.requests.map((request) => [request.method, request.path, request.query, request.body]),
        [
          [
            'GET',
            '/es/Tracking/searchByGet',
            { wayBill: DELIVERED_GUIDE, wayBillType: '1', isShipmentDetail: 'True' },
            '',
          ],
          ['POST', '/es/Tracking/GetTrackingItemHistory', {}, `waybill=${DELIVERED_GUIDE}`],
          [
            'POST',
            '/es/Tracking/GetTrackingSignatureBase64',
            {},
            `shipmentIndex=${DELIVERED_GUIDE}&signatureId=${DELIVERED_GUIDE}`,
          ],
        ],
      );
    });
  });
});

test('uses wayBillType=0 for a 10-digit code and reports multiple candidates without history calls', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client) => {
      const result = await client.scrape('9000000001');
      assert.equal(result.error, 'multiple_shipments');
      assert.equal(result.guide, null);
      assert.deepEqual(result.candidates, [
        {
          guide: '900000000001A000000002',
          trackingCode: '9000000001',
          service: 'Terrestre',
          status: 'Entregado',
        },
        {
          guide: '900000000001A000000009',
          trackingCode: '9000000001',
          service: 'Dia Sig.',
          status: 'En Tránsito',
        },
      ]);
      assert.equal(
        result.sourceUrl,
        `${server.baseUrl}/es/Tracking/searchByGet?wayBill=9000000001&wayBillType=0&isShipmentDetail=True`,
      );
      assert.equal(server.requests.length, 1);
      assert.equal(server.requests[0].query.wayBillType, '0');
    });
  });
});

test('returns not_found for an Estafeta no-information page', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client) => {
      const result = await client.scrape(NOT_FOUND_GUIDE);
      assert.equal(result.error, 'not_found');
      assert.equal(result.guide, null);
      assert.deepEqual(result.movements, []);
      assert.equal(
        result.sourceUrl,
        `${server.baseUrl}/es/Tracking/searchByGet?wayBill=${NOT_FOUND_GUIDE}&wayBillType=1&isShipmentDetail=True`,
      );
    });
  });
});

test('returns the generated-label notice and skips history for a label-only guide', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client) => {
      const result = await client.scrape(REGISTERED_GUIDE);
      assert.equal(result.error, undefined);
      assert.equal(result.guide, REGISTERED_GUIDE);
      assert.equal(result.trackingCode, '9000000002');
      assert.equal(
        result.status,
        'La guía ha sido generada sin embargo el envío aún no es depositado en Estafeta',
      );
      assert.equal(result.statusStep, 0);
      assert.deepEqual(result.movements, []);
      assert.equal(result.electronicSignature, null);
      assert.equal(server.requests.length, 1);
    });
  });
});

test('maps malformed lookup markup to extraction_failed', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client) => {
      const result = await client.scrape(MALFORMED_GUIDE);
      assert.equal(result.error, 'extraction_failed');
      assert.equal(result.guide, null);
      assert.equal(
        result.sourceUrl,
        `${server.baseUrl}/es/Tracking/searchByGet?wayBill=${MALFORMED_GUIDE}&wayBillType=1&isShipmentDetail=True`,
      );
    });
  });
});

test('maps an upstream HTTP 500 to request_failed and records a warning', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client, warnings) => {
      const result = await client.scrape(UPSTREAM_ERROR_GUIDE);
      assert.equal(result.error, 'request_failed');
      assert.equal(result.guide, null);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].code, 'tracking_request_failed');
    });
  });
});

test('returns invalid_input without contacting the server', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client) => {
      const result = await client.scrape('not-a-tracking-number');
      assert.equal(result.error, 'invalid_input');
      assert.equal(result.trackingNumber, 'not-a-tracking-number');
      assert.equal(result.sourceUrl, null);
      assert.equal(server.requests.length, 0);
    });
  });
});

test('keeps tracking data when the signature endpoint fails and records a warning', async () => {
  await withFixtureServer(async (server) => {
    await withClient(server, {}, async (client, warnings) => {
      const result = await client.scrape(SIGNATURE_ERROR_GUIDE);
      assert.equal(result.error, undefined);
      assert.equal(result.guide, SIGNATURE_ERROR_GUIDE);
      assert.equal(result.status, 'Entregado');
      assert.equal(result.movements.length, 5);
      assert.equal(result.electronicSignature, null);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].code, 'signature_failed');
    });
  });
});
