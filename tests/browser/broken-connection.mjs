import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { launchBrowser } from './harness.mjs';

/** A download that breaks off is repeated, and a failed start ends once the connection is back. */
/* global document */
const [appUrl] = process.argv.slice(2);
const target = new URL(appUrl);
/** How many more downloads of items break off. */
let breaks = 0;
let broken = 0;

// Playwright can't break off an answer halfway, so the app is served through this.
const server = createServer((incoming, outgoing) => {
  const { hostname, port } = target;
  const { url: path, method } = incoming;
  const headers = { ...incoming.headers, host: target.host };
  const forward = request({ hostname, port, path, method, headers }, (answer) => {
    outgoing.writeHead(answer.statusCode, answer.headers);
    if (!path.includes('.data') || breaks <= 0) return void answer.pipe(outgoing);
    breaks--;
    broken++;
    answer.once('data', (chunk) => {
      outgoing.write(chunk.subarray(0, Math.ceil(chunk.length / 2)));
      answer.destroy();
      setTimeout(() => outgoing.destroy(), 50);
    });
  });
  forward.on('error', () => outgoing.destroy());
  forward.end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = new URL(target.pathname, `http://127.0.0.1:${server.address().port}`);
url.searchParams.set('page', 'items');

const browser = await launchBrowser();
async function visit(count) {
  breaks = count;
  broken = 0;
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  return { context, page, failure: page.getByText('Items didn’t load').first() };
}
const itemsShown = (page) => page.locator('.catalog-item').first().waitFor({ timeout: 40_000 });

try {
  const once = await visit(1);
  await Promise.race([
    itemsShown(once.page),
    once.failure
      .waitFor({ timeout: 40_000 })
      .then(() => assert.fail('One break already shows an error')),
  ]);
  assert.equal(broken, 1, 'No download broke off');
  await once.context.close();

  const returns = {
    'the connection returns': async ({ context }) => {
      await context.setOffline(true);
      await context.setOffline(false);
    },
    'the visitor returns': ({ page }) =>
      page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
  };
  for (const [name, comeBack] of Object.entries(returns)) {
    const lost = await visit(Infinity);
    await lost.failure.waitFor({ timeout: 40_000 });
    assert.ok(broken >= 3, `Only ${broken} tries before the error`);
    breaks = 0;
    await comeBack(lost);
    await itemsShown(lost.page).catch(() => assert.fail(`The items don't load when ${name}`));
    await lost.context.close();
  }
  console.log('Broken downloads are repeated');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
