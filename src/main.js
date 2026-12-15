import { Actor, ActorInputError, log } from 'apify';

import { formatTrackingMarkdown } from './format.js';
import { createEstafetaClient } from './scrape.js';

await Actor.init();

let input = {};
try {
  input = (await Actor.getInput()) ?? {};
} catch (error) {
  if (!(error instanceof ActorInputError) || error.code !== 'NOT_FOUND') throw error;
}
const cliNumbers = process.argv
  .slice(2)
  .flatMap((argument) => argument.split(','))
  .map((value) => value.trim())
  .filter(Boolean);
const trackingNumbers = Array.isArray(input.trackingNumbers) && input.trackingNumbers.length
  ? input.trackingNumbers
  : cliNumbers.length
    ? cliNumbers
    : (process.env.TRACKING_NUMBERS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);

if (!trackingNumbers.length) {
  throw new Error('No tracking numbers provided. Pass input.trackingNumbers, CLI args, or TRACKING_NUMBERS env.');
}

const proxyInput = input.proxyConfiguration;
let proxyUrl;
if (proxyInput && (proxyInput.useApifyProxy || (Array.isArray(proxyInput.proxyUrls) && proxyInput.proxyUrls.length))) {
  const proxyConfiguration = await Actor.createProxyConfiguration(proxyInput);
  proxyUrl = await proxyConfiguration?.newUrl();
}

const markdownOutput = input.markdownOutput ?? true;

log.info(`Scraping ${trackingNumbers.length} tracking number(s)`, { trackingNumbers });

const client = createEstafetaClient({
  proxyUrl,
  onWarning: (code, error) => log.warning(`${code}: ${error.message}`),
});

const results = [];
try {
  for (const trackingNumber of trackingNumbers) {
    log.info(`Tracking ${trackingNumber}`);
    const item = await client.scrape(trackingNumber);
    if (markdownOutput) item.markdown = formatTrackingMarkdown(item);
    results.push(item);
    await Actor.pushData(item);
    if (item.error) {
      log.warning(`No tracking data found for ${trackingNumber}: ${item.error}`);
    } else {
      log.info(`OK ${trackingNumber}: status="${item.status}", movements=${item.movements.length}`);
    }
  }
} finally {
  await client.close();
}

console.log(JSON.stringify(results, null, 2));
if (markdownOutput) {
  console.log('\n' + results.map((item) => item.markdown).join('\n\n---\n\n'));
}

await Actor.exit();
