const ERROR_MESSAGES = {
  not_found: 'No se encontró información de rastreo',
  multiple_shipments: 'El número de rastreo corresponde a varios envíos',
  invalid_input: 'El número de rastreo no es válido (usa 10 dígitos o una guía de 22 caracteres)',
  request_failed: 'No se pudo consultar el rastreo',
  extraction_failed: 'No se pudo interpretar la respuesta de rastreo',
};

function formatErrorMarkdown(item) {
  const message = ERROR_MESSAGES[item.error] ?? 'No se pudo obtener el rastreo';
  const lines = [`## Rastreo ${item.trackingNumber}`, '', `${message} (${item.error}).`];
  if (item.error === 'multiple_shipments' && Array.isArray(item.candidates) && item.candidates.length) {
    lines.push('', '### Guías encontradas', '');
    for (const candidate of item.candidates) {
      const details = [candidate.service, candidate.status].filter(Boolean).join(' — ');
      lines.push(`- ${candidate.guide}${details ? ` — ${details}` : ''}`);
    }
  }
  if (item.sourceUrl) lines.push('', `Fuente: ${item.sourceUrl}`);
  return lines.join('\n');
}

export function formatTrackingMarkdown(item) {
  if (item.error) return formatErrorMarkdown(item);

  const lines = [
    `## Rastreo ${item.trackingNumber}`,
    '',
    `- **Guía:** ${item.guide || '—'}`,
    `- **Código de rastreo:** ${item.trackingCode || '—'}`,
    `- **Servicio:** ${item.deliveryService || '—'}`,
    `- **Estatus:** ${item.status || '—'} (paso ${item.statusStep} de ${item.steps.length})`,
  ];

  if (item.estimatedDeliveryDate) {
    lines.push(`- **Fecha programada de entrega:** ${item.estimatedDeliveryDate}`);
  }
  if (item.lastUpdate) {
    const when = [item.lastUpdate.date, item.lastUpdate.time].filter(Boolean).join(' ');
    const where = item.lastUpdate.location ? ` — ${item.lastUpdate.location}` : '';
    lines.push(`- **Última actualización:** ${when}${where}`);
  }
  if (item.electronicSignature?.dataUri) {
    const kb = item.electronicSignature.bytes
      ? ` (${Math.round(item.electronicSignature.bytes / 1024)} KB)`
      : '';
    lines.push(`- **Firma electrónica:** ${item.electronicSignature.mimeType || 'imagen'}${kb}`);
  }

  if (item.steps.length) {
    lines.push('', '### Progreso', '');
    item.steps.forEach((step, index) => {
      const done = index < item.statusStep;
      lines.push(`- [${done ? 'x' : ' '}] ${step}`);
    });
  }

  if (item.movements.length) {
    lines.push('', '### Movimientos', '');
    for (const movement of item.movements) {
      const when = [movement.date, movement.time].filter(Boolean).join(' ');
      const where = movement.location ? ` (${movement.location})` : '';
      lines.push(`- **${when}** — ${movement.description}${where}`);
    }
  }

  if (item.electronicSignature?.dataUri) {
    lines.push('', '### Firma electrónica', '', `![Firma electrónica](${item.electronicSignature.dataUri})`);
  }

  lines.push('', `Fuente: ${item.sourceUrl}`, `Extraído: ${item.scrapedAt}`);
  return lines.join('\n');
}
