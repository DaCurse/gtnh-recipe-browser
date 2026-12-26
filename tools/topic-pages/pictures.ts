/** Takes the pictures of finished multiblocks in a browser, with the 3D view of the app. */
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { createServer } from 'vite';
import { launchBrowser } from '../../tests/browser/harness.mjs';
import { MULTIBLOCKS_PART, type MultiblockIndex } from '../../src/lib/multiblocks/format';
import { openStore } from '../shared-store/storeFiles';
import { publishedVersion } from './dataset';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Hands every picture to `save`. Controllers name the multiblocks. */
export async function takePictures(
  folder: string,
  controllers: readonly string[],
  { width, height }: { width: number; height: number },
  save: (controller: string, picture: Uint8Array) => Promise<void>,
): Promise<void> {
  const { directory, version } = await publishedVersion(folder);
  const { reader, close } = openStore(directory, version);
  const server = await createServer({
    root,
    configFile: false,
    publicDir: false,
    cacheDir: '.export-work/topic-pictures-vite',
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'mpa',
  });
  // Drawing without the graphics card gives the same pictures on every computer.
  const browser = await launchBrowser({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    await server.listen();
    const { port } = server.httpServer!.address() as { port: number };
    const page: Page = await browser.newPage();
    const failures: string[] = [];
    page.on('pageerror', ({ message }) => failures.push(message));
    await page.route('**/part/*', async (route) => {
      const key = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);
      await route.fulfill({ json: await reader.part(key) });
    });
    await page.goto(`http://127.0.0.1:${port}/tools/topic-pages/pictures/index.html`);
    await page
      .waitForFunction(() => 'drawMultiblock' in globalThis)
      .catch((error) => {
        throw new Error(`The picture page did not start: ${failures.join('; ')}`, { cause: error });
      });
    const { multiblocks } = (await reader.part(MULTIBLOCKS_PART)) as MultiblockIndex;
    for (const controller of controllers) {
      const index = multiblocks.findIndex((multiblock) => multiblock.controller === controller);
      const picture = await page.evaluate(
        ([at, across, down]) => globalThis.drawMultiblock(at, across, down),
        [index, width, height] as const,
      );
      await save(controller, Buffer.from(picture, 'base64'));
    }
  } finally {
    await browser.close();
    await server.close();
    await close();
  }
}
