import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isGtnh28, sha256File } from './lib';
import { capture, type Toolchain } from './toolchain';

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9-]+)?$/;
const RELEASES_PATH = 'tools/data-export/releases.json';
const SHADOW_UI_PATH = 'assets/source/machine-ui/shadow-ui-provenance.json';
const DOWNLOADS = 'https://downloads.gtnewhorizons.com/Multi_mc_downloads';

/** Pinned official client archives, keyed by GTNH version. */
interface ReleasePin {
  url: string;
  bytes: number;
  sha256: string;
  /** Commit of the release tag in the modpack repository, named in the questbook. */
  sourceCommit: string;
}

/** Mods whose classes the exporter overlay compiles against. */
const COMPILE_MODS: ReadonlyArray<{
  modId: string;
  jar: RegExp;
  coordinate?: string;
  /** Whether GTNH 2.8 has it. Without this, every release does. */
  gtnh28?: boolean;
}> = [
  { modId: 'cropsnh', jar: /^cropsnh-.*\.jar$/i, gtnh28: false },
  { modId: 'gregtech', jar: /^gregtech-.*\.jar$/i },
  { modId: 'AWWayofTime', jar: /^BloodMagic-.*\.jar$/i },
  { modId: 'enhancedlootbags', jar: /^EnhancedLootBags-.*\.jar$/i },
  { modId: 'vendingmachine', jar: /^vendingmachine-.*\.jar$/i, gtnh28: false },
  { modId: 'thaumcraftneiplugin', jar: /^thaumcraftneiplugin-.*\.jar$/i, gtnh28: true },
  { modId: 'neicustomdiagram', jar: /^NEICustomDiagram-.*\.jar$/i },
  { modId: 'Roguelike', jar: /^roguelike-.*\.jar$/i },
  { modId: 'TwilightForest', jar: /^TwilightForest-.*\.jar$/i },
  { modId: 'unimixins', jar: /^\W*unimixins-all-.*\.jar$/i },
  { modId: 'blockrenderer6343', jar: /^blockrenderer6343-.*\.jar$/i },
  { modId: 'structurelib', jar: /^structurelib-.*\.jar$/i },
  { modId: 'gtnhlib', jar: /^gtnhlib-.*\.jar$/i },
  { modId: 'betterquesting', jar: /^BetterQuesting-.*\.jar$/i },
  // GregTech's published metadata names a Galacticraft build that Maven no longer has.
  {
    modId: 'GalacticraftCore',
    jar: /^Galacticraft-.*\.jar$/i,
    coordinate: 'com.github.GTNewHorizons:Galacticraft',
  },
];

interface CompileMod {
  modId: string;
  version: string;
  jar: string;
  path: string;
  sha256: string;
  forcedCoordinate?: string;
}

export interface Release {
  version: string;
  archive: { path: string; url: string; bytes: number; sha256: string };
  /** Top-level folder inside the archive. */
  root: string;
  compileMods: CompileMod[];
  modsDirectory: string;
}

async function digest(path: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

/** The version in `<name>-<version>.jar`, which every GTNH release build follows. */
function jarVersion(jar: string): string {
  const version = /^\W*[A-Za-z][A-Za-z0-9]*-(.+)\.jar$/.exec(jar)?.[1];
  if (!version) throw new Error(`Cannot read a version from ${jar}`);
  return version;
}

function archiveUrls(version: string): string[] {
  const folders = version.includes('-') ? ['betas/', ''] : ['', 'betas/'];
  // The name ends with the newest Java that the release supports.
  return ['17-26', '17-25'].flatMap((java) =>
    folders.map((folder) => `${DOWNLOADS}/${folder}GT_New_Horizons_${version}_Java_${java}.zip`),
  );
}

async function download(urls: readonly string[], target: string): Promise<string> {
  const failures: string[] = [];
  for (const url of urls) {
    const response = await fetch(url);
    if (!response.ok || !response.body) {
      failures.push(`${url}: HTTP ${response.status}`);
      continue;
    }
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(target));
    return url;
  }
  throw new Error(`Nothing could be downloaded.\n${failures.join('\n')}`);
}

/** Shadow UI, pinned by the provenance record of the artwork it supplies. */
export async function ensureShadowUi(root: string, cacheDirectory: string): Promise<string> {
  const pin = JSON.parse(await readFile(join(root, SHADOW_UI_PATH), 'utf8')) as {
    asset: string;
    sha256: string;
  };
  const directory = join(cacheDirectory, 'resource-packs');
  const path = join(directory, basename(new URL(pin.asset).pathname));
  if (existsSync(path) && (await sha256File(path)) === pin.sha256) return path;
  await mkdir(directory, { recursive: true });
  const temporary = `${path}.${process.pid}`;
  try {
    await download([pin.asset], temporary);
    if ((await sha256File(temporary)) !== pin.sha256)
      throw new Error('The Shadow UI download does not match its pin');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return path;
}

function releaseCommit(toolchain: Toolchain, version: string): string {
  const repository = 'https://github.com/GTNewHorizons/GT-New-Horizons-Modpack';
  const [commit] = capture(toolchain, 'git', ['ls-remote', repository, `refs/tags/${version}`])
    .trim()
    .split(/\s/);
  if (!/^[\da-f]{40}$/.test(commit ?? ''))
    throw new Error(`The modpack repository has no ${version} tag`);
  return commit!;
}

/**
 * Get the official client archive and check it against its pin. A version seen
 * for the first time is pinned from the official download and recorded, so the
 * change shows up in review and later runs must match it exactly.
 */
async function ensureArchive(
  root: string,
  cacheDirectory: string,
  version: string,
  toolchain: Toolchain,
  log: (message: string) => void,
  localArchive?: string,
): Promise<Release['archive']> {
  const releasesFile = join(root, RELEASES_PATH);
  const releases = JSON.parse(await readFile(releasesFile, 'utf8')) as Record<string, ReleasePin>;
  const pin = releases[version];
  const directory = join(cacheDirectory, 'archives');
  await mkdir(directory, { recursive: true });
  if (pin) {
    // Archives were previously stored in a folder named after their hash.
    const name = basename(new URL(pin.url).pathname);
    for (const path of [join(directory, name), join(directory, pin.sha256, name)]) {
      if (!existsSync(path)) continue;
      if ((await sha256File(path)) === pin.sha256)
        return { path, url: pin.url, bytes: pin.bytes, sha256: pin.sha256 };
      await rm(path, { force: true });
    }
  }
  const temporary = join(directory, `.download-${process.pid}`);
  try {
    let url = pin?.url ?? archiveUrls(version)[0]!;
    if (localArchive) await copyFile(resolve(localArchive), temporary);
    else {
      log(`Downloading the official GTNH ${version} client`);
      url = await download(pin ? [pin.url] : archiveUrls(version), temporary);
    }
    const actual = await digest(temporary);
    if (pin && (actual.bytes !== pin.bytes || actual.sha256 !== pin.sha256))
      throw new Error(
        `The GTNH ${version} archive does not match its pin: expected ${pin.bytes} bytes / ` +
          `${pin.sha256}, received ${actual.bytes} bytes / ${actual.sha256}`,
      );
    if (!pin) {
      if (localArchive)
        throw new Error(`GTNH ${version} has no pin yet; run once without --archive to create it.`);
      releases[version] = { url, ...actual, sourceCommit: releaseCommit(toolchain, version) };
      await writeFile(releasesFile, `${JSON.stringify(releases, null, 2)}\n`);
      log(`Pinned the new release ${version} in ${RELEASES_PATH}`);
    }
    const path = join(directory, basename(new URL(url).pathname));
    await rename(temporary, path);
    return { path, url, ...actual };
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function resolveRelease(options: {
  root: string;
  cacheDirectory: string;
  version: string;
  toolchain: Toolchain;
  log: (message: string) => void;
  archive?: string;
}): Promise<Release> {
  const { version, toolchain } = options;
  if (!VERSION_PATTERN.test(version)) throw new Error(`Invalid GTNH version ${version}`);
  const archive = await ensureArchive(
    options.root,
    options.cacheDirectory,
    version,
    toolchain,
    options.log,
    options.archive,
  );
  const mods = capture(toolchain, 'unzip', ['-Z1', archive.path])
    .split(/\r?\n/)
    .filter((entry) => /^[^/]+\/\.minecraft\/mods\/[^/]+\.jar$/.test(entry));
  if (!mods.length) throw new Error(`${archive.path} is not a runnable GTNH client`);
  const modsDirectory = join(options.cacheDirectory, 'release-mods', archive.sha256);
  if (!existsSync(join(modsDirectory, '.complete'))) {
    await rm(modsDirectory, { recursive: true, force: true });
    await mkdir(modsDirectory, { recursive: true });
    capture(toolchain, 'unzip', [
      '-q',
      '-j',
      '-o',
      archive.path,
      '*/.minecraft/mods/*.jar',
      '-d',
      modsDirectory,
    ]);
    await writeFile(join(modsDirectory, '.complete'), '');
  }
  const compileMods: CompileMod[] = [];
  for (const mod of COMPILE_MODS) {
    if (mod.gtnh28 !== undefined && mod.gtnh28 !== isGtnh28(version)) continue;
    const jars = mods.map((entry) => basename(entry)).filter((name) => mod.jar.test(name));
    if (jars.length !== 1)
      throw new Error(
        `Expected one ${mod.modId} jar in GTNH ${version}, found: ${jars.join(', ') || 'none'}`,
      );
    const jar = jars[0]!;
    const path = join(modsDirectory, jar);
    compileMods.push({
      modId: mod.modId,
      version: jarVersion(jar),
      jar,
      path,
      sha256: await sha256File(path),
      ...(mod.coordinate ? { forcedCoordinate: `${mod.coordinate}:${jarVersion(jar)}` } : {}),
    });
  }
  return { version, archive, root: mods[0]!.split('/')[0]!, compileMods, modsDirectory };
}
