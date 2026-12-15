import ky from 'ky';
import { ProxyAgent } from 'undici';

import {
  ExtractionError,
  normalizeTrackingNumber,
  parseHistoryHtml,
  parseLookupHtml,
  parseSignatureHtml,
} from './extract.js';

export const ESTAFETA_BASE_URL = 'https://cs.estafeta.com';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function wayBillType(number) {
  return number.length === 10 ? '0' : '1';
}

function errorItem({ trackingNumber, error, sourceUrl, scrapedAt, extra = {} }) {
  return {
    trackingNumber,
    guide: null,
    trackingCode: null,
    deliveryService: null,
    status: null,
    statusStep: null,
    steps: [],
    estimatedDeliveryDate: null,
    lastUpdate: null,
    movements: [],
    electronicSignature: null,
    sourceUrl,
    scrapedAt,
    error,
    ...extra,
  };
}

export function createEstafetaClient(options = {}) {
  const baseUrl = (options.baseUrl ?? ESTAFETA_BASE_URL).replace(/\/+$/, '');
  const retryLimit = options.retryLimit ?? 2;
  const timeout = options.timeout ?? 30_000;
  const now = options.now ?? (() => new Date());
  const onWarning = options.onWarning ?? (() => {});
  const dispatcher = options.proxyUrl ? new ProxyAgent({ uri: options.proxyUrl }) : undefined;

  const http = ky.create({
    baseUrl: `${baseUrl}/`,
    timeout,
    retry: {
      limit: retryLimit,
      retryOnTimeout: true,
      methods: ['get', 'post'],
      statusCodes: [408, 413, 429, 500, 502, 503, 504],
      delay: (attempt) => Math.min(300 * 2 ** (attempt - 1), 2000),
    },
    headers: {
      'User-Agent': options.userAgent ?? DEFAULT_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'es-MX,es;q=0.9',
    },
    ...(dispatcher ? { dispatcher } : {}),
  });

  const buildLookupUrl = (number) => {
    const url = new URL('/es/Tracking/searchByGet', `${baseUrl}/`);
    url.searchParams.set('wayBill', number);
    url.searchParams.set('wayBillType', wayBillType(number));
    url.searchParams.set('isShipmentDetail', 'True');
    return url.toString();
  };

  const fetchLookup = (number) =>
    http
      .get('es/Tracking/searchByGet', {
        searchParams: {
          wayBill: number,
          wayBillType: wayBillType(number),
          isShipmentDetail: 'True',
        },
      })
      .text();

  const fetchHistory = (guide) =>
    http
      .post('es/Tracking/GetTrackingItemHistory', {
        body: new URLSearchParams({ waybill: guide }),
      })
      .text();

  const fetchSignature = (guide) =>
    http
      .post('es/Tracking/GetTrackingSignatureBase64', {
        body: new URLSearchParams({ shipmentIndex: guide, signatureId: guide }),
      })
      .text();

  const loadSignature = async (guide) => {
    if (!guide) return null;
    try {
      return parseSignatureHtml(await fetchSignature(guide));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      onWarning('signature_failed', error);
      return null;
    }
  };

  const scrape = async (rawNumber) => {
    const scrapedAt = now().toISOString();
    const trackingNumber = normalizeTrackingNumber(rawNumber);
    if (!trackingNumber) {
      return errorItem({
        trackingNumber: String(rawNumber ?? '').trim(),
        error: 'invalid_input',
        sourceUrl: null,
        scrapedAt,
      });
    }

    const sourceUrl = buildLookupUrl(trackingNumber);
    try {
      const lookup = parseLookupHtml(await fetchLookup(trackingNumber));
      if (lookup.kind === 'not_found') {
        return errorItem({ trackingNumber, error: 'not_found', sourceUrl, scrapedAt });
      }
      if (lookup.kind === 'multiple') {
        return errorItem({
          trackingNumber,
          error: 'multiple_shipments',
          sourceUrl,
          scrapedAt,
          extra: { candidates: lookup.candidates },
        });
      }

      const shipment = lookup.shipment;
      if (!shipment.guide) throw new ExtractionError('Estafeta response did not include a guide');
      if (trackingNumber.length === 22 && shipment.guide !== trackingNumber) {
        throw new ExtractionError('Estafeta returned a different guide');
      }
      if (trackingNumber.length === 10 && shipment.trackingCode !== trackingNumber) {
        throw new ExtractionError('Estafeta returned a different tracking code');
      }

      const registered = shipment.statusStep === 0 && Boolean(shipment.notice);
      const movements = registered ? [] : parseHistoryHtml(await fetchHistory(shipment.guide));
      const electronicSignature = shipment.signatureAvailable ? await loadSignature(shipment.guide) : null;

      return {
        trackingNumber,
        guide: shipment.guide,
        trackingCode: shipment.trackingCode,
        deliveryService: shipment.service,
        status: shipment.status,
        statusStep: shipment.statusStep,
        steps: shipment.steps,
        estimatedDeliveryDate: shipment.estimatedDeliveryDate,
        lastUpdate: shipment.lastUpdate,
        movements,
        electronicSignature,
        sourceUrl,
        scrapedAt,
      };
    } catch (error) {
      const extractionFailure = error instanceof ExtractionError;
      if (!extractionFailure) onWarning('tracking_request_failed', error);
      return errorItem({
        trackingNumber,
        error: extractionFailure ? 'extraction_failed' : 'request_failed',
        sourceUrl,
        scrapedAt,
      });
    }
  };

  const close = async () => {
    if (dispatcher) await dispatcher.close();
  };

  return { scrape, close };
}
