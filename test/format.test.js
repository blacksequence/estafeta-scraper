import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatTrackingMarkdown } from '../src/format.js';

test('renders shipment progress, movements, latest update, and signature in Markdown', () => {
  const markdown = formatTrackingMarkdown({
    trackingNumber: '900000000001A000000002',
    guide: '900000000001A000000002',
    trackingCode: '9000000001',
    deliveryService: 'Terrestre',
    status: 'Entregado',
    statusStep: 4,
    steps: ['Recibido por Estafeta', 'En Tránsito', 'En Proceso de Entrega a Domicilio', 'Entregado'],
    estimatedDeliveryDate: '02/07/2025',
    lastUpdate: { time: '14:23', date: '30/08/2026', location: 'Example City' },
    movements: [
      { time: '14:23', date: '30/08/2026', description: 'Entregado', location: 'Example City' },
    ],
    electronicSignature: { dataUri: 'data:image/png;base64,AAAA', mimeType: 'image/png', bytes: 2048 },
    sourceUrl: 'https://cs.estafeta.com/es/Tracking/searchByGet?wayBill=900000000001A000000002&wayBillType=1&isShipmentDetail=True',
    scrapedAt: '2026-12-14T00:00:00.000Z',
  });

  assert.match(markdown, /^## Rastreo 900000000001A000000002$/m);
  assert.match(markdown, /- \*\*Guía:\*\* 900000000001A000000002/);
  assert.match(markdown, /- \*\*Estatus:\*\* Entregado \(paso 4 de 4\)/);
  assert.match(markdown, /- \[x\] Recibido por Estafeta/);
  assert.match(markdown, /- \[x\] Entregado/);
  assert.match(markdown, /- \*\*30\/08\/2026 14:23\*\* — Entregado \(Example City\)/);
  assert.match(markdown, /- \*\*Firma electrónica:\*\* image\/png \(2 KB\)/);
  assert.match(markdown, /!\[Firma electrónica\]\(data:image\/png;base64,AAAA\)/);
  assert.match(markdown, /Fuente: https:\/\/cs\.estafeta\.com\/es\/Tracking\/searchByGet/);
});

test('renders error Markdown with candidate guides for ambiguous codes', () => {
  const markdown = formatTrackingMarkdown({
    trackingNumber: '9000000001',
    guide: null,
    status: null,
    movements: [],
    error: 'multiple_shipments',
    candidates: [
      { guide: '900000000001A000000002', trackingCode: '9000000001', service: 'Terrestre', status: 'Entregado' },
      { guide: '900000000001A000000009', trackingCode: '9000000001', service: 'Dia Sig.', status: 'En Tránsito' },
    ],
    sourceUrl: 'https://cs.estafeta.com/es/Tracking/searchByGet?wayBill=9000000001&wayBillType=0&isShipmentDetail=True',
    scrapedAt: '2026-12-14T00:00:00.000Z',
  });

  assert.match(markdown, /## Rastreo 9000000001/);
  assert.match(markdown, /varios envíos \(multiple_shipments\)/);
  assert.match(markdown, /- 900000000001A000000002 — Terrestre — Entregado/);
  assert.match(markdown, /- 900000000001A000000009 — Dia Sig\. — En Tránsito/);
});
