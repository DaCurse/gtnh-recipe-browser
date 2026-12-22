import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
/* global document, getComputedStyle */

const [appUrl, playwrightModule, screenshots] = process.argv.slice(2);
if (!appUrl || !playwrightModule) {
  throw new Error(
    'Usage: node tests/browser/feedback.mjs <app-url> <playwright-module> [screenshots]',
  );
}
const seedEngagement = () => {
  const key = 'gtnh-feedback-preferences';
  if (!localStorage.getItem(key)) {
    localStorage.setItem(
      key,
      JSON.stringify({
        enabled: true,
        activeMs: 150000,
        threshold: 120000,
        interactions: 10,
        ignored: 0,
        cooldownUntil: 0,
        invitationUntil: 0,
      }),
    );
  }
};

const mobileViewports = [
  { width: 320, height: 700 },
  { width: 390, height: 844 },
  { width: 800, height: 600 },
  { width: 667, height: 280 },
];

async function assertLayout(page, surface, kind) {
  await page.evaluate(() => document.fonts.ready);
  const { width, height } = page.viewportSize();
  const label = `${kind} at ${width}×${height}`;
  const box = await surface.boundingBox();
  assert.ok(box, `${label} has a rendered box`);
  assert.ok(
    box.x >= 11 &&
      box.y >= 11 &&
      box.x + box.width <= width - 11 &&
      box.y + box.height <= height - 11,
    `${label} stays inside viewport gutters: ${JSON.stringify(box)}`,
  );
  const overflow = await surface.evaluate((node) => ({
    x: node.scrollWidth - node.clientWidth,
    y: node.scrollHeight - node.clientHeight,
    overflowY: getComputedStyle(node).overflowY,
  }));
  assert.ok(overflow.x <= 1, `${label} has no horizontal overflow: ${overflow.x}px`);
  if (screenshots) {
    await page.screenshot({
      path: `${screenshots}/${kind.replaceAll(' ', '-')}-${width}x${height}.png`,
    });
  }
  if (kind === 'invitation') {
    assert.ok(box.height <= 112, `${label} stays compact, got ${box.height}px`);
    assert.ok(overflow.y <= 1, `${label} fits its content vertically`);
    return;
  }
  assert.ok(box.height <= height - 24, `${label} respects the viewport height limit`);
  if (height >= 700) {
    assert.ok(overflow.y <= 1, `${label} fits its content on a tall viewport`);
  } else if (overflow.y > 1) {
    assert.equal(overflow.overflowY, 'auto', `${label} can scroll vertically`);
    const send = surface.getByRole('button', { name: 'Send feedback' });
    await send.scrollIntoViewIfNeeded();
    const button = await send.boundingBox();
    assert.ok(
      button && button.y >= box.y && button.y + button.height <= box.y + box.height,
      `${label} can scroll the submit button into view`,
    );
  }
}

async function showInvitation(page, invite) {
  await page.clock.install();
  await page.mouse.click(15, 70);
  await page.clock.runFor(7_000);
  assert.equal(await invite.isVisible(), false);
  await page.clock.runFor(2_100);
  await invite.waitFor();
}

async function assertMobileLayout(page, surface, kind) {
  for (const viewport of mobileViewports) {
    await page.setViewportSize(viewport);
    await assertLayout(page, surface, kind);
  }
  await page.setViewportSize(mobileViewports[0]);
  await surface.evaluate((node) => {
    node.scrollTop = 0;
  });
}

const { chromium } = await import(playwrightModule);
const browser = await chromium.launch();
if (screenshots) await mkdir(screenshots, { recursive: true });
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 700 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  await page.addInitScript(seedEngagement);
  const submissions = [];
  await page.route('https://us.i.posthog.com/i/v1/analytics/events', async (route) => {
    const [event] = route.request().postDataJSON().batch;
    submissions.push(event);
    const results = submissions.length === 1 ? {} : { [event.uuid]: { result: 'ok' } };
    await route.fulfill({ json: { results } });
  });
  await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  const feedback = page.getByRole('button', { name: 'Feedback', exact: true });
  await feedback.waitFor();
  const mobileVersion = page.locator('header [data-feedback-button] + .version');
  assert.equal(await mobileVersion.isVisible(), true);
  assert.equal(await feedback.locator('span').isVisible(), false);
  const versionBox = await mobileVersion.boundingBox();
  const feedbackBox = await feedback.boundingBox();
  assert.ok(feedbackBox.x >= versionBox.x + versionBox.width);
  assert.equal(versionBox.x + versionBox.width / 2, 160);
  await page.setViewportSize({ width: 600, height: 700 });
  const widerFeedbackBox = await feedback.boundingBox();
  const widerVersionBox = await mobileVersion.boundingBox();
  assert.equal(
    600 - widerFeedbackBox.x - widerFeedbackBox.width,
    320 - feedbackBox.x - feedbackBox.width,
  );
  assert.equal(widerVersionBox.x + widerVersionBox.width / 2, 300);
  await page.setViewportSize({ width: 320, height: 700 });
  const footer = page.locator('footer');
  const credit = footer.getByRole('link', { name: 'Thanks to ShadowTheAge' });
  await credit.locator('img').evaluate((image) => image.decode());
  const creditBox = await credit.boundingBox();
  const sourceBox = await footer.getByRole('link', { name: /source code on GitHub/ }).boundingBox();
  assert.ok(sourceBox.x < 24);
  assert.ok(creditBox.x + creditBox.width > 296);
  const form = page.getByRole('dialog', { name: 'Share feedback' });
  const invite = page.getByRole('complementary', { name: 'Feedback invitation' });
  await showInvitation(page, invite);
  await assertMobileLayout(page, invite, 'invitation');
  assert.equal(
    await invite.evaluate(
      (element) => element.ownerDocument.defaultView.getComputedStyle(element).position,
    ),
    'fixed',
  );
  assert.equal(await form.isVisible(), false);
  await invite.getByRole('button', { name: 'Share feedback' }).tap();
  await form.waitFor();
  await assertMobileLayout(page, form, 'automatic dialog');
  const message = form.getByRole('textbox');
  await message.fill('Test feedback through the intercepted endpoint');
  const send = form.getByRole('button', { name: 'Send feedback' });
  const receiptFor = (attempt) =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/i/v1/analytics/events') &&
        response.request().headers()['posthog-attempt'] === attempt,
    );
  const firstReceipt = receiptFor('1');
  const retryReceipt = receiptFor('2');
  await send.tap();
  await form.getByText('Thanks for your feedback!').waitFor();
  await page.clock.runFor(100);
  await firstReceipt;
  await page.clock.runFor(2_100);
  await retryReceipt;
  assert.equal(submissions[0].uuid, submissions[1].uuid);
  assert.equal(submissions[1].properties.source, 'automatic');
  await form.getByRole('button', { name: 'Done' }).tap();
  await feedback.tap();
  await form.waitFor();
  await assertMobileLayout(page, form, 'manual dialog');
  assert.equal(await message.inputValue(), '');
  assert.equal(await form.getByRole('radio', { name: 'General' }).isChecked(), true);
  assert.match(await form.locator('#feedback-privacy').innerText(), /^Anonymous\./);
  await form.getByRole('radio', { name: 'Bug' }).check();
  await message.fill('Manual bug report');
  const manualReceipt = page.waitForResponse('**/i/v1/analytics/events');
  await send.tap();
  await form.getByText('Thanks for your feedback!').waitFor();
  await page.clock.runFor(100);
  await manualReceipt;
  assert.equal(submissions[2].properties.source, 'manual');
  assert.equal(submissions[2].properties.category, 'Bug');
  await form.getByRole('button', { name: 'Close', exact: true }).tap();
  assert.equal(await feedback.evaluate((button) => button.matches(':focus')), true);
  await page.mouse.click(15, 70);
  await page.clock.runFor(9_100);
  assert.equal(await invite.isVisible(), false);
  const catalog = new URL(appUrl);
  catalog.searchParams.set('page', 'items');
  await page.goto(catalog.href, { waitUntil: 'domcontentloaded' });
  await page.locator('.item-grid').waitFor();
  assert.equal(await page.getByRole('contentinfo').count(), 1);
  assert.equal(await page.getByRole('navigation', { name: 'Project links' }).count(), 1);
  assert.equal(
    await page.getByRole('contentinfo').getByRole('button', { name: 'Feedback' }).count(),
    0,
  );
  for (const width of [320, 360, 375, 390, 401, 414]) {
    await page.setViewportSize({ width, height: 700 });
    const overflow = await page
      .locator('header .primary-nav a')
      .evaluateAll((links) => links.map((link) => link.scrollWidth - link.clientWidth));
    assert.ok(
      overflow.every((pixels) => pixels === 0),
      `Mobile navigation fits at ${width}px`,
    );
  }
  await page.setViewportSize({ width: 1200, height: 800 });
  assert.equal(await feedback.locator('span').isVisible(), true);
  assert.equal(await page.locator('header [data-feedback-button] + .version').isVisible(), true);
  await feedback.tap();
  await message.fill('Queued offline feedback');
  await page.context().setOffline(true);
  await send.tap();
  await form.getByText('Thanks for your feedback!').waitFor();
  assert.equal(submissions.length, 3);
  await page.goto('about:blank');
  await page.context().setOffline(false);
  const recovered = page.waitForResponse('**/i/v1/analytics/events');
  await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  await recovered;
  assert.equal(submissions[3].properties.message, 'Queued offline feedback');
  for (const spam of [
    '  QUEUED   offline feed\u200Bback  ',
    'Fourth distinct message in a minute',
  ]) {
    await feedback.tap();
    await message.fill(spam);
    await send.tap();
    await form.getByText('Thanks for your feedback!').waitFor();
    await form.getByRole('button', { name: 'Done' }).tap();
  }
  await page.clock.install();
  await page.clock.runFor(2_100);
  assert.equal(submissions.length, 4);
  const desktop = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
  });
  await desktop.addInitScript(seedEngagement);
  await desktop.goto(appUrl, { waitUntil: 'domcontentloaded' });
  const desktopFeedback = desktop.getByRole('button', { name: 'Feedback', exact: true });
  await desktopFeedback.waitFor();
  const desktopInvite = desktop.getByRole('complementary', { name: 'Feedback invitation' });
  const desktopForm = desktop.getByRole('dialog', { name: 'Share feedback' });
  await showInvitation(desktop, desktopInvite);
  for (const viewport of [
    { width: 801, height: 600 },
    { width: 1440, height: 900 },
  ]) {
    await desktop.setViewportSize(viewport);
    await assertLayout(desktop, desktopInvite, 'invitation');
  }
  await desktopInvite.getByRole('button', { name: 'Share feedback' }).click();
  for (const viewport of [
    { width: 801, height: 600 },
    { width: 1440, height: 900 },
  ]) {
    await desktop.setViewportSize(viewport);
    await assertLayout(desktop, desktopForm, 'automatic dialog');
  }
  await desktopForm.getByRole('button', { name: 'Close', exact: true }).click();
  await desktopFeedback.click();
  for (const viewport of [
    { width: 801, height: 600 },
    { width: 1440, height: 900 },
  ]) {
    await desktop.setViewportSize(viewport);
    await assertLayout(desktop, desktopForm, 'manual dialog');
  }
  console.log(
    'Responsive layout, silent retries, offline recovery, and spam suppression verified.',
  );
} finally {
  await browser.close();
}
