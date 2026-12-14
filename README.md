# Estafeta Tracking Scraper

Apify actor that scrapes shipment tracking details from
[estafeta.com](https://www.estafeta.com) and outputs structured JSON.

The tracking app at `cs.estafeta.com` renders lookup, history, and signature
data on the server, so the actor uses direct HTTP requests with Cheerio parsing
instead of a headless browser. It accepts both 10-digit tracking codes and
22-character guides.

## Input

```json
{
  "trackingNumbers": ["900000000001A000000002"],
  "markdownOutput": true
}
```

| Field | Type | Description |
| --- | --- | --- |
| `trackingNumbers` | string[] | Estafeta 10-digit tracking codes or 22-character guides to look up. Required. |
| `markdownOutput` | boolean | Append a human-readable Markdown rendering (`markdown` field) to each output object. Default: `true`. |
| `proxyConfiguration` | object | Optional Apify proxy settings. The site is public; usually not needed. |

## Output

One JSON object per tracking number in the default dataset:

```json
{
  "trackingNumber": "900000000001A000000002",
  "guide": "900000000001A000000002",
  "trackingCode": "9000000001",
  "deliveryService": "Terrestre",
  "status": "Entregado",
  "statusStep": 4,
  "steps": ["Recibido por Estafeta", "En Tránsito", "En Proceso de Entrega a Domicilio", "Entregado"],
  "estimatedDeliveryDate": "02/07/2025",
  "lastUpdate": { "time": "14:23", "date": "30/08/2026", "location": "80014, CULIACAN" },
  "movements": [
    {
      "time": "14:23",
      "date": "30/08/2026",
      "description": "Entregado",
      "location": "Example City"
    }
  ],
  "electronicSignature": {
    "dataUri": "data:image/png;base64,AAAA...",
    "mimeType": "image/png",
    "bytes": 2600
  },
  "sourceUrl": "https://cs.estafeta.com/es/Tracking/searchByGet?wayBill=900000000001A000000002&wayBillType=1&isShipmentDetail=True",
  "scrapedAt": "2026-12-14T00:00:00.000Z",
  "markdown": "## Rastreo 900000000001A000000002\n\n- **Guía:** 900000000001A000000002\n..."
}
```

The `electronicSignature.dataUri` field contains the signature image as a base64
PNG data URI (`mimeType` and `bytes` describe it); the `markdown` field is a
human-readable summary of the same record, embedded signature included. Both are
only present when their data exists on the tracking page.

A guide whose label exists but whose parcel has not yet been received contains
the generated-label notice in `status`, `statusStep: 0`, and no movements.

Unknown or invalid tracking numbers produce a record with an `error` field
instead of crashing the run:

| Error | Meaning |
| --- | --- |
| `invalid_input` | Not a 10-digit tracking code or 22-character guide. |
| `not_found` | Estafeta returned its no-information page. |
| `multiple_shipments` | A 10-digit tracking code matched several guides; `candidates` lists them. |
| `request_failed` | The tracking request failed after retries. |
| `extraction_failed` | The response markup could not be parsed. |

## Run locally

```bash
npm install
node src/main.js 502553526650A704483512
```

The full JSON result array is also printed to stdout at the end of a run.
Multiple numbers are accepted: `node src/main.js 1172614482 502553526650A704483512`.
You can also pass them through the `TRACKING_NUMBERS` environment variable as a
comma-separated list.

Run the test suite with:

```bash
npm test
```

## Run on Apify

Push this repository to Apify (or use `apify push`). The `Dockerfile` and
`.actor/` configuration are already set up; input takes `trackingNumbers`.
