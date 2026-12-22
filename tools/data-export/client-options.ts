import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * On a first launch AE2 exports every item name on a background thread while
 * mods still load. That interrupts lists which other mods build only once, such
 * as AE2's own facades, for the rest of the session.
 */
const APPLIED_ENERGISTICS = `general {
    B:exportItemNames=false
}
`;

/**
 * Angelica 2.2.28 (GTNH 2.9.0-RC-2) applies its anisotropic terrain filter to
 * the whole block texture, which blurs the icons of blocks, plants and fluids.
 * Later versions keep it off that texture. Missing settings keep their defaults.
 */
const ANGELICA = { quality: { texture_filter_mode: 'NONE' } };

/** Keep disposable clients muted, fast, ticking without focus and free of background exports. */
export async function configureUnattendedClient(gameDirectory: string): Promise<void> {
  const path = join(gameDirectory, 'options.txt');
  let options = await readFile(path, 'utf8').catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return '';
  });
  for (const [key, value] of Object.entries({
    pauseOnLostFocus: 'false',
    fullscreen: 'false',
    // Icons are drawn between frames that nobody sees.
    enableVsync: 'false',
    maxFps: '260',
    soundCategory_master: '0.0',
  })) {
    const pattern = new RegExp(`^${key}:.*$`, 'm');
    options = pattern.test(options)
      ? options.replace(pattern, `${key}:${value}`)
      : `${options}${options && !options.endsWith('\n') ? '\n' : ''}${key}:${value}\n`;
  }
  await writeFile(path, options);
  const appliedEnergistics = join(gameDirectory, 'config/AppliedEnergistics2');
  await mkdir(appliedEnergistics, { recursive: true });
  await writeFile(join(appliedEnergistics, 'CustomRecipes.cfg'), APPLIED_ENERGISTICS);
  await writeFile(
    join(gameDirectory, 'config/angelica-options.json'),
    `${JSON.stringify(ANGELICA, null, 2)}\n`,
  );
}
