import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  ExtractionError,
  normalizeTrackingNumber,
  parseHistoryHtml,
  parseLookupHtml,
  parseSignatureHtml,
} from '../src/extract.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('normalizes 10-digit codes and 22-character guides and rejects invalid values', () => {
  assert.equal(normalizeTrackingNumber(' 1172614482 '), '1172614482');
  assert.equal(normalizeTrackingNumber('502553526650a704483512'), '502553526650A704483512');
  assert.equal(normalizeTrackingNumber('8055844115504707444633'), '8055844115504707444633');
  assert.equal(normalizeTrackingNumber('601589453765560a02eh9i'), '601589453765560A02EH9I');
  for (const invalid of ['', '123', '12345678901', 'A'.repeat(22), '502553526650A7', null]) {
    assert.equal(normalizeTrackingNumber(invalid), null);
  }
});

test('parses delivered shipment identity, steps, scheduled date, and latest update', () => {
  const result = parseLookupHtml(fixture('lookup-delivered.html'));
  assert.equal(result.kind, 'shipment');
  assert.deepEqual(result.shipment, {
    guide: '900000000001A000000002',
    trackingCode: '9000000001',
    service: 'Terrestre',
    estimatedDeliveryDate: '02/07/2025',
    status: 'Entregado',
    statusStep: 4,
    steps: ['Recibido por Estafeta', 'En Tránsito', 'En Proceso de Entrega a Domicilio', 'Entregado'],
    notice: '',
    lastUpdate: { time: '14:23', date: '30/08/2026', location: '80014, CULIACAN' },
    signatureAvailable: true,
  });
});

test('parses label-only shipment with its notice and zero active steps', () => {
  const result = parseLookupHtml(fixture('lookup-registered.html'));
  assert.equal(result.kind, 'shipment');
  assert.equal(result.shipment.guide, '900000000001A000000003');
  assert.equal(result.shipment.trackingCode, '9000000002');
  assert.equal(result.shipment.service, 'Dia Sig.');
  assert.equal(result.shipment.estimatedDeliveryDate, '');
  assert.equal(
    result.shipment.status,
    'La guía ha sido generada sin embargo el envío aún no es depositado en Estafeta',
  );
  assert.equal(result.shipment.statusStep, 0);
  assert.equal(result.shipment.steps.length, 4);
  assert.equal(result.shipment.lastUpdate, null);
  assert.equal(result.shipment.signatureAvailable, false);
});

test('reports not found when Estafeta returns its no-information page', () => {
  assert.deepEqual(parseLookupHtml(fixture('lookup-not-found.html')), { kind: 'not_found' });
});

test('reports candidate guides for an ambiguous tracking code', () => {
  const result = parseLookupHtml(fixture('lookup-multiple.html'));
  assert.equal(result.kind, 'multiple');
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
});

test('flattens nested history rows across date groups in newest-first order', () => {
  assert.deepEqual(parseHistoryHtml(fixture('history-delivered.html')), [
    { time: '14:23', date: '30/08/2026', description: 'Entregado', location: 'Example City' },
    { time: '12:44', date: '30/08/2026', description: 'En proceso de entrega a domicilio', location: 'Example City' },
    { time: '12:41', date: '30/08/2026', description: 'En tránsito', location: 'Example City' },
    { time: '18:00', date: '29/08/2026', description: 'En tránsito', location: 'Example Gateway' },
    { time: '09:15', date: '29/08/2026', description: 'Recibido por estafeta', location: 'Example Origin' },
  ]);
});

test('returns no movements for a no-history partial', () => {
  assert.deepEqual(parseHistoryHtml(fixture('history-empty.html')), []);
});

test('parses signature data URI while normalizing whitespace after the base64 marker', () => {
  const signature = parseSignatureHtml(fixture('signature.html'));
  const expectedBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.deepEqual(signature, {
    dataUri: `data:image/png;base64,${expectedBase64}`,
    mimeType: 'image/png',
    bytes: Buffer.from(expectedBase64, 'base64').length,
  });
});

test('throws extraction errors for unrecognized lookup and history markup', () => {
  assert.throws(() => parseLookupHtml('<html><body>unexpected</body></html>'), ExtractionError);
  assert.throws(() => parseHistoryHtml('<html><body>unexpected</body></html>'), ExtractionError);
});
