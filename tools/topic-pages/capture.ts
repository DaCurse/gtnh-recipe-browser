/** Copies what the built app shows for a topic, so that a page looks the same without it. */
import { preview } from 'vite';
import type { Page } from 'playwright-core';
import { launchBrowser } from '../../tests/browser/harness.mjs';
import { isSettled } from '../../src/lib/topics/settled';

/** Pages have the recipes that start within this many pixels. The app adds the others. */
const RECIPES_HEIGHT = 900;
const TABS = 3;

export interface Capture {
  html: string;
  /** Where the app was. It names the tab that it opened. */
  address: string;
  /** Style sheets that the app loaded for it, from the root of the site. */
  styles: string[];
  /** Hashes of the icon sheets. The icons of the first have the class `i0`. */
  sheets: string[];
  /** Styles that icons share. Those with the first have the class `s0`. */
  shared: string[];
}

/** Runs in the page. */
async function copyApp(recipesHeight: number): Promise<Capture> {
  const root = `${location.origin}/`;
  const local = (url: string) => url.replace(root, './');
  const app = document.querySelector('.app-shell')!.cloneNode(true) as HTMLElement;
  app.querySelector('.item-grid')?.replaceChildren();
  const cards = [...document.querySelectorAll('.recipe-list > article')];
  const starts = cards.map((card) => card.getBoundingClientRect().top);
  app.querySelectorAll('.recipe-list > article').forEach((card, index) => {
    if (starts[index]! - starts[0]! > recipesHeight) card.remove();
  });
  const usages = app.querySelector<HTMLElement>('.view-tabs [data-view="usages"]')!;
  const details = usages.cloneNode() as HTMLElement;
  details.dataset.view = 'details';
  details.textContent = 'Details';
  details.classList.remove('active');
  usages.after(details);
  // They depend on what the visitor has seen.
  for (const mark of app.querySelectorAll('.feature-blip')) mark.remove();
  for (const element of app.querySelectorAll<HTMLElement>('header [title]'))
    element.title = element.title.split(' · ')[0]!;
  // The app counts how many blocks fit next to each other. A style does that here.
  for (const goods of app.querySelectorAll<HTMLElement>('.components .special-goods-grid')) {
    goods.querySelector('.slot-surface')?.remove();
    goods.style.cssText = `width: round(down, 100%, 48px); max-width: ${48 * Math.min(9, goods.children.length)}px; grid: auto-flow 48px / repeat(auto-fill, 48px); background: url(./assets/machine-ui/slot-item.png) 0 0/48px; image-rendering: pixelated`;
  }
  const nodes = document.createNodeIterator(app, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (nodes.nextNode()) comments.push(nodes.referenceNode);
  for (const comment of comments) (comment as Comment).remove();

  const sheets: string[] = [];
  for (const icon of app.querySelectorAll<HTMLElement>('.atlas-sprite')) {
    const url = /url\("(.*?)"\)/.exec(icon.style.backgroundImage)?.[1];
    const sheet = await globalThis.sheetHashes.get(url ?? '');
    if (!sheet) throw new Error(`Unknown icon sheet ${url}`);
    if (!sheets.includes(sheet)) sheets.push(sheet);
    icon.style.backgroundImage = '';
    icon.classList.add(`i${sheets.indexOf(sheet)}`);
  }
  const shared: string[] = [];
  for (const icon of app.querySelectorAll<HTMLElement>('.slot, .atlas-sprite')) {
    const style = icon.style.cssText;
    if (!shared.includes(style)) shared.push(style);
    icon.removeAttribute('style');
    icon.classList.add(`s${shared.indexOf(style)}`);
  }
  for (const image of app.querySelectorAll('img')) image.setAttribute('src', local(image.src));
  for (const link of app.querySelectorAll('a')) link.setAttribute('href', local(link.href));
  for (const element of app.querySelectorAll('[style=""], [class=""]'))
    for (const name of ['style', 'class'])
      if (!element.getAttribute(name)) element.removeAttribute(name);
  return {
    html: app.outerHTML,
    address: `./${location.search}`,
    styles: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(
      ({ href }) => local(href),
    ),
    sheets,
    shared,
  };
}

declare global {
  /** Icon sheets by the address that the app gave them. */
  var sheetHashes: Map<string, Promise<string>>;
}

async function openTab(newPage: () => Promise<Page>, url: string): Promise<Page> {
  const page = await newPage();
  // The TypeScript compiler of Node adds calls of this helper.
  await page.addInitScript('globalThis.__name = (value) => value');
  await page.addInitScript(() => {
    const hashes = new Map<string, Promise<string>>();
    globalThis.sheetHashes = hashes;
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source: Blob) => {
      const address = createObjectURL(source);
      const hash = async () => {
        const bytes = await crypto.subtle.digest('SHA-256', await source.arrayBuffer());
        return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(
          '',
        );
      };
      hashes.set(address, hash());
      return address;
    };
  });
  await page.goto(url);
  return page;
}

/** Hands a copy of every address to `save`. The folder has the built app and its data. */
export async function captureApp<Topic extends { address: string; name: string }>(
  folder: string,
  topics: readonly Topic[],
  save: (topic: Topic, capture: Capture) => Promise<void>,
): Promise<void> {
  const server = await preview({
    configFile: false,
    build: { outDir: folder },
    preview: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  const browser = await launchBrowser();
  try {
    const { port } = server.httpServer.address() as { port: number };
    const context = await browser.newContext({
      viewport: { width: 1280, height: 1600 },
      serviceWorkers: 'block',
    });
    const queue = [...topics];
    await Promise.all(
      Array.from({ length: Math.min(TABS, topics.length) }, async () => {
        let page: Page | undefined;
        for (let topic = queue.shift(); topic; topic = queue.shift()) {
          const url = new URL(topic.address, `http://127.0.0.1:${port}/`).href;
          // One running app shows them all, which is much faster than starting it for each.
          if (page)
            await page.evaluate((address) => {
              history.pushState(null, '', address);
              dispatchEvent(new PopStateEvent('popstate'));
            }, url);
          else page = await openTab(() => context.newPage(), url);
          await page
            .waitForFunction(
              ([name]) =>
                document.querySelector('.detail .tooltip-header')?.textContent?.includes(name!),
              [topic.name],
            )
            .catch((error: unknown) => {
              throw new Error(`The app did not open ${topic!.name}`, { cause: error });
            });
          await page.waitForFunction(isSettled, undefined);
          await save(topic, await page.evaluate(copyApp, RECIPES_HEIGHT));
        }
      }),
    );
  } finally {
    await browser.close();
    await server.close();
  }
}
