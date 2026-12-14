import * as cheerio from 'cheerio';

const TEN_DIGIT_CODE = /^\d{10}$/;
const FULL_GUIDE = /^(?:\d{12}[A-Z0-9]{2}\d{8}|\d{15}[A-Z0-9]{7})$/;

export class ExtractionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExtractionError';
  }
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/\u200c/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLabel(value) {
  return cleanText(value)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/:\s*$/, '')
    .trim();
}

export function normalizeTrackingNumber(raw) {
  const value = String(raw ?? '').replace(/\s+/g, '').toUpperCase();
  if (TEN_DIGIT_CODE.test(value) || FULL_GUIDE.test(value)) return value;
  return null;
}

function field(card, $, label) {
  const target = normalizeLabel(label);
  for (const element of card.find('.shipmentInfoSeparator').toArray()) {
    const node = $(element);
    const current = normalizeLabel(node.children('.fontRoman').first().text());
    if (current !== target) continue;
    return cleanText(node.children('.fontBold').first().text());
  }
  return '';
}

function parseMessageLines(node) {
  const html = node.html() ?? '';
  return html
    .split(/<br\s*\/?>/i)
    .map((line) => cleanText(line.replace(/<[^>]*>/g, ' ')))
    .filter(Boolean);
}

function parseCard($, card) {
  const guide = field(card, $, 'Número de guía');
  const trackingCode = field(card, $, 'Código de rastreo');
  const service = field(card, $, 'Servicio');
  let estimatedDeliveryDate = cleanText(card.find('.scheduledDate').first().text());
  if (!estimatedDeliveryDate) {
    for (const element of card.find('.fontRoman').toArray()) {
      const node = $(element);
      if (normalizeLabel(node.text()) !== 'fecha programada de entrega') continue;
      estimatedDeliveryDate = cleanText(node.next('.fontBold').text());
      if (estimatedDeliveryDate) break;
    }
  }
  const notice = cleanText(card.find('#i09').first().text());

  const steps = [];
  let messageNode = null;
  for (const element of card.find('.stateDescription').toArray()) {
    const node = $(element);
    const text = cleanText(node.text());
    if (!text) continue;
    const classes = (node.attr('class') ?? '').split(/\s+/);
    if (classes.some((name) => /Message$/.test(name))) {
      messageNode ??= node;
      continue;
    }
    const active = classes.includes('fontColorCurrentProcess') || classes.includes('fontColorError');
    const processed = classes.includes('fontColorProcessed');
    const pending = classes.includes('fontColorPending');
    if (active || processed || pending) steps.push({ label: text, active, processed });
  }

  let activeIndex = -1;
  steps.forEach((step, index) => {
    if (step.active) activeIndex = index;
  });

  let status = '';
  let statusStep = 0;
  if (activeIndex >= 0) {
    status = steps[activeIndex].label;
    statusStep = activeIndex + 1;
  } else {
    let lastProcessedIndex = -1;
    steps.forEach((step, index) => {
      if (step.processed) lastProcessedIndex = index;
    });
    if (lastProcessedIndex >= 0) {
      status = steps[lastProcessedIndex].label;
      statusStep = lastProcessedIndex + 1;
    } else if (notice) {
      status = notice;
    }
  }

  let lastUpdate = null;
  if (messageNode) {
    const lines = parseMessageLines(messageNode);
    if (lines.length >= 2) {
      lastUpdate = {
        time: lines[0] ?? '',
        date: lines[1] ?? '',
        location: lines.slice(2).join(', '),
      };
    }
  }

  return {
    guide,
    trackingCode,
    service,
    estimatedDeliveryDate,
    status,
    statusStep,
    steps: steps.map((step) => step.label),
    notice,
    lastUpdate,
    signatureAvailable: card.find('.receivedSignature').length > 0,
  };
}

function candidateFromShipment(shipment) {
  return {
    guide: shipment.guide,
    trackingCode: shipment.trackingCode,
    service: shipment.service,
    status: shipment.status,
  };
}

export function parseLookupHtml(html) {
  const $ = cheerio.load(html);
  $('script,style,noscript').remove();

  const cards = $('.shipmentByOne').toArray();
  if (cards.length === 0) {
    const message = cleanText($('.TimeLineErrorRow h4').text());
    if (/no se encontr[oó] informaci[oó]n/i.test(message)) return { kind: 'not_found' };
    throw new ExtractionError('Estafeta lookup response did not contain shipment data');
  }

  if (cards.length > 1) {
    const candidates = cards.map((card) => candidateFromShipment(parseCard($, $(card))));
    return { kind: 'multiple', candidates };
  }

  const card = $(cards[0]);
  const multipleLinks = card
    .find('.multiplesWaybillList .MultipleLink')
    .toArray()
    .map((element) => cleanText($(element).text()))
    .filter(Boolean);
  if (multipleLinks.length > 1) {
    return {
      kind: 'multiple',
      candidates: multipleLinks.map((guide) => ({ guide, trackingCode: '', service: '', status: '' })),
    };
  }

  return { kind: 'shipment', shipment: parseCard($, card) };
}

export function parseHistoryHtml(html) {
  const $ = cheerio.load(html);
  $('script,style,noscript').remove();

  const groups = $('.historyEventRow').toArray();
  if (groups.length === 0) {
    if ($('.NoHistory').length || /no hay informaci[oó]n/i.test(cleanText($('body').text()))) return [];
    throw new ExtractionError('Estafeta history response did not contain recognizable markup');
  }

  const movements = [];
  for (const group of groups) {
    const groupNode = $(group);
    const date = cleanText(groupNode.children('.col-xs-2').first().text());
    for (const row of groupNode.find('.eventInfo').toArray()) {
      const cells = $(row).children('div');
      if (cells.length < 3) continue;
      const time = cleanText(cells.eq(0).text()).replace(/\s+hrs\.?$/i, '').trim();
      const location = cleanText(cells.eq(1).text());
      const description = cleanText(cells.eq(2).text());
      if (!description) continue;
      movements.push({ time, date, description, location });
    }
  }
  return movements;
}

export function parseSignatureHtml(html) {
  const $ = cheerio.load(html);
  const image = $('img[src^="data:"]').first();
  if (!image.length) return null;
  const dataUri = (image.attr('src') ?? '').replace(/\s+/g, '');
  const match = /^data:([a-z0-9/+.-]+);base64,(.+)$/i.exec(dataUri);
  if (!match) return null;
  const mimeType = (match[1] ?? '').toLowerCase();
  const base64 = match[2] ?? '';
  return {
    dataUri,
    mimeType,
    bytes: Buffer.from(base64, 'base64').length,
  };
}
