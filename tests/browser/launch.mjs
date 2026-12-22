import { chromium } from 'playwright-core';

/** Playwright's own Chromium when it is installed, otherwise Chrome or Edge. */
export async function launchBrowser() {
  const failures = [];
  for (const channel of [undefined, 'chrome', 'msedge'])
    try {
      return await chromium.launch({ headless: true, channel });
    } catch (error) {
      failures.push(error);
    }
  throw new AggregateError(
    failures,
    'No browser found. Install Chrome or run: npx playwright-core install chromium',
  );
}
