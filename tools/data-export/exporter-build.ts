import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isGtnh28, sha256File } from './lib';
import { capture, run, type Toolchain } from './toolchain';
import { fingerprint } from './stages';
import type { Release } from './release';

// A mixin that no longer fits its target stops the client at startup.
const MIXINS = {
  required: true,
  minVersion: '0.8',
  package: 'com.github.dcysteine.nesql.exporter.mixins',
  compatibilityLevel: 'JAVA_8',
  injectors: { defaultRequire: 1 },
};
const PACKAGE = 'src/main/java/com/github/dcysteine/nesql/exporter';
const SERVICE = 'com.github.dcysteine.nesql.exporter.special.NeiSpecialOverlay$Adapter';

/** Applied in this order. The fast path builds on what the others produce. */
const PATCHES = [
  'combined-tooltips.patch',
  'nei-special-overlay.patch',
  'export-automation.patch',
  'mob-info-nei.patch',
  'browser-fast-export.patch',
  'early-items.patch',
  'gregtech-alternatives.patch',
  'item-nbt-identity.patch',
  'still-mobs.patch',
];

/** Sources compiled into the disposable copy of the pinned exporter. */
const OVERLAYS: ReadonlyArray<[source: string, target: string]> = [
  ['tools/data-export/overlay/BrowserTableStore.java', 'main'],
  ['tools/data-export/overlay/ExportProgress.java', 'main'],
  ['tools/data-export/overlay/ExportAutomationController.java', 'main'],
  ['tools/data-export/overlay/RecipeOutputIndex.java', 'main'],
  ['tools/data-export/overlay/ExporterMixins.java', 'main'],
  ['tools/data-export/overlay/AnvilOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/AnyFlowerMixin.java', 'mixins'],
  ['tools/data-export/overlay/AspectRecipeScanMixin.java', 'mixins'],
  ['tools/data-export/overlay/CandidateTooltipMixin.java', 'mixins'],
  ['tools/data-export/overlay/ChangingNameMixin.java', 'mixins'],
  ['tools/data-export/overlay/ChestHolidayMixin.java', 'mixins'],
  ['tools/data-export/overlay/ColorfulUpgradeMixin.java', 'mixins'],
  ['tools/data-export/overlay/HandlerTimeMixin.java', 'mixins'],
  ['tools/data-export/overlay/ItemOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/LoreLineMixin.java', 'mixins'],
  ['tools/data-export/overlay/MaterialOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/MobSoulMixin.java', 'mixins'],
  ['tools/data-export/overlay/ModelFileMixin.java', 'mixins'],
  ['tools/data-export/overlay/ModelPartMixin.java', 'mixins'],
  ['tools/data-export/overlay/OreBlockOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/OwnFontMixin.java', 'mixins'],
  ['tools/data-export/overlay/PreviewItemSourceMixin.java', 'mixins'],
  ['tools/data-export/overlay/PrimalCharmMixin.java', 'mixins'],
  ['tools/data-export/overlay/PyrolusiumLeafMixin.java', 'mixins'],
  ['tools/data-export/overlay/TextureSetOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/ThermalPaddingMixin.java', 'mixins'],
  ['tools/data-export/overlay/UnstableTextureMixin.java', 'mixins'],
  ['tools/data-export/overlay/UpgradeOrderMixin.java', 'mixins'],
  ['tools/data-export/overlay/BrowserIconReader.java', 'render'],
  ['tools/data-export/overlay/BrowserIconWriter.java', 'render'],
  ['tools/data-export/overlay/IconMoment.java', 'render'],
  ['tools/data-export/overlay/PngWriter.java', 'render'],
  ['tools/data-export/overlay/ItemNbt.java', 'util'],
  ['tools/data-export/overlay/ItemTooltip.java', 'util'],
  ['tools/data-export/overlay/LetterWidths.java', 'util'],
  ['tools/data-export/overlay/RuntimeQuestItems.java', 'special'],
  ['tools/data-export/overlay/RuntimeSpecialAdapter.java', 'special'],
  ['tools/data-export/overlay/BrowserNeiHandlerExporter.java', 'main'],
  ['tools/data-export/overlay/BrowserNeiHandlerArt.java', 'main'],
  ['tools/data-export/overlay/BrowserNeiPageImages.java', 'main'],
  ['tools/data-export/overlay/BrowserNeiRegistryCapture.java', 'main'],
  ['tools/data-export/overlay/BrowserNeiTabReference.java', 'main'],
  ['tools/data-export/overlay/BrowserOreDiagramExporter.java', 'main'],
  ['tools/data-export/overlay/BrowserMultiblockCapture.java', 'main'],
  ['tools/data-export/overlay/BrowserMobCapture.java', 'main'],
  ['tools/data-export/overlay/MobRecording.java', 'main'],
  ['tools/data-export/overlay/CandidateTooltips.java', 'main'],
  ['tools/data-export/overlay/ContentKey.java', 'main'],
  ['tools/data-export/overlay/FailedSearches.java', 'main'],
  ['tools/data-export/overlay/SpecialModels.java', 'main'],
];

/** What GTNH 2.8 needs differently, applied to the finished copy with its overlays. */
const PATCH_28 = 'tools/data-export/patches/gtnh-2.8.patch';
/** They change classes that GTNH 2.8 does not have. */
const NOT_IN_28 = new Set([
  'tools/data-export/overlay/AnvilOrderMixin.java',
  'tools/data-export/overlay/MobSoulMixin.java',
  'tools/data-export/overlay/OreBlockOrderMixin.java',
  'tools/data-export/overlay/PyrolusiumLeafMixin.java',
]);

/** Compiled into a Java agent of their own, which the client starts with. */
const AGENT = [
  'tools/data-export/overlay/DrawTap.java',
  'tools/data-export/overlay/StillAgent.java',
  'tools/data-export/overlay/StillClock.java',
];
const AGENT_PACKAGE = 'src/still/java/com/github/dcysteine/nesql/still';

export interface ExporterBuild {
  key: string;
  mainJar: string;
  dependenciesJar: string;
  agentJar: string;
  provenance: {
    repository: string;
    commit: string;
    sources: Record<string, string>;
    mainJarSha256: string;
    dependenciesJarSha256: string;
    agentJarSha256: string;
  };
}

function gradleString(value: string): string {
  return JSON.stringify(value);
}

async function builtJar(libs: string, classifier?: string): Promise<string> {
  const jars = (await readdir(libs)).filter((name) => {
    if (!name.endsWith('.jar')) return false;
    if (classifier) return name.endsWith(`-${classifier}.jar`);
    return !['-deps.jar', '-dev.jar', '-still.jar', '-sources.jar', '-sql.jar'].some((suffix) =>
      name.endsWith(suffix),
    );
  });
  if (jars.length !== 1)
    throw new Error(`Expected one ${classifier ?? 'main'} exporter jar, found: ${jars.join(', ')}`);
  return join(libs, jars[0]!);
}

/**
 * Compile the pinned exporter plus our overlays against this release's own
 * mods. The result is cached by content, so a run that changes no Java and no
 * mod skips Gradle entirely.
 */
export async function buildExporter(options: {
  root: string;
  cacheDirectory: string;
  release: Release;
  toolchain: Toolchain;
}): Promise<ExporterBuild> {
  const { root, release, toolchain } = options;
  const submodule = join(root, 'nesql-exporter@ShadowTheAge');
  const commit = capture(toolchain, 'git', ['rev-parse', 'HEAD'], submodule).trim();
  const patches = PATCHES.map((name) => `tools/data-export/patches/${name}`);
  const old = isGtnh28(release.version);
  const overlays = OVERLAYS.filter(([source]) => !old || !NOT_IN_28.has(source));
  const lastPatches = old ? [PATCH_28] : [];
  const sources: Record<string, string> = {};
  for (const path of [...patches, ...overlays.map(([source]) => source), ...lastPatches, ...AGENT])
    sources[path] = await sha256File(join(root, path));
  const key = await fingerprint(root, {
    files: ['tools/data-export/exporter-build.ts', 'tools/data-export/check_exporter_api.py'],
    values: [commit, sources, release.compileMods.map((mod) => [mod.jar, mod.sha256])],
  });
  const directory = join(options.cacheDirectory, 'exporter', key);
  const record = join(directory, 'build.json');
  if (existsSync(record)) {
    const build = JSON.parse(await readFile(record, 'utf8')) as ExporterBuild;
    if (
      (await sha256File(build.mainJar)) === build.provenance.mainJarSha256 &&
      (await sha256File(build.dependenciesJar)) === build.provenance.dependenciesJarSha256 &&
      (await sha256File(build.agentJar)) === build.provenance.agentJarSha256
    )
      return build;
  }

  const workspace = join(options.cacheDirectory, 'exporter', `.building-${process.pid}`);
  await rm(workspace, { recursive: true, force: true });
  await mkdir(workspace, { recursive: true });
  try {
    const source = join(workspace, 'source');
    await cp(submodule, source, {
      recursive: true,
      filter: (path) => !['.git', 'build', '.gradle'].includes(basename(path)),
    });
    for (const patch of patches)
      await run(toolchain, 'patch', ['--batch', '-p1', '-i', join(root, patch)], { cwd: source });
    await mkdir(join(source, PACKAGE, 'mixins'), { recursive: true });
    await writeFile(
      join(source, 'src/main/resources/mixins.nesql.late.json'),
      `${JSON.stringify(MIXINS, null, 2)}\n`,
    );
    for (const [overlay, target] of overlays)
      await cp(join(root, overlay), join(source, PACKAGE, target, basename(overlay)));
    await mkdir(join(source, AGENT_PACKAGE), { recursive: true });
    for (const overlay of AGENT)
      await cp(join(root, overlay), join(source, AGENT_PACKAGE, basename(overlay)));
    for (const patch of lastPatches)
      await run(toolchain, 'patch', ['--batch', '-p1', '-i', join(root, patch)], { cwd: source });
    const service = join(source, 'src/main/resources/META-INF/services', SERVICE);
    await mkdir(dirname(service), { recursive: true });
    await writeFile(service, 'com.github.dcysteine.nesql.exporter.special.RuntimeSpecialAdapter\n');
    const buildFile = join(source, 'build.gradle.kts');
    const jars = release.compileMods
      .filter((mod) => !mod.forcedCoordinate)
      .map((mod) => `    compileOnly(files(${gradleString(mod.path)}))`);
    const forced = release.compileMods
      .flatMap((mod) => (mod.forcedCoordinate ? [gradleString(mod.forcedCoordinate)] : []))
      .join(', ');
    await writeFile(
      buildFile,
      `${await readFile(buildFile, 'utf8')}
// The agent is a jar of its own, so that the game finds one copy of its clock.
val still by sourceSets.creating
val stillJar by tasks.creating(Jar::class) {
    from(still.output)
    archiveClassifier.set("still")
    manifest {
        attributes(
            "Premain-Class" to "com.github.dcysteine.nesql.still.StillAgent",
            "Can-Retransform-Classes" to "true",
        )
    }
}
artifacts { archives(stillJar) }
// Exact GTNH ${release.version} mods used by the special-data overlay.
dependencies {
    compileOnly(still.output)
${jars.join('\n')}
}
// The exporter names a build that Maven no longer has, and uses nothing of it.
configurations.configureEach { exclude(group = "com.github.GTNewHorizons", module = "GTNH-Intergalactic") }
${forced ? `configurations.configureEach { resolutionStrategy.force(${forced}) }\n` : ''}`,
    );
    // No daemon: nothing may outlive the export. `assemble` skips the
    // upstream formatting check, which does not apply to a patched copy.
    await run(toolchain, 'bash', ['./gradlew', '--no-daemon', '--console=plain', 'assemble'], {
      cwd: source,
      log: join(options.cacheDirectory, 'exporter', 'gradle.log'),
    });
    const libs = join(source, 'build/libs');
    await mkdir(directory, { recursive: true });
    const copied = async (jar: string): Promise<string> => {
      const target = join(directory, basename(jar));
      await cp(jar, target);
      return target;
    };
    const mainJar = await copied(await builtJar(libs));
    const dependenciesJar = await copied(await builtJar(libs, 'deps'));
    const agentJar = await copied(await builtJar(libs, 'still'));
    const api = JSON.parse(
      capture(toolchain, toolchain.python, [
        join(root, 'tools/data-export/check_exporter_api.py'),
        mainJar,
        release.modsDirectory,
      ]),
    ) as { checked: number; missing: string[] };
    if (api.missing.length)
      throw new Error(
        `The exporter uses ${api.missing.length} mod members that GTNH ${release.version} ` +
          `does not have:\n${api.missing.join('\n')}`,
      );
    const build: ExporterBuild = {
      key,
      mainJar,
      dependenciesJar,
      agentJar,
      provenance: {
        repository: 'https://github.com/ShadowTheAge/nesql-exporter',
        commit,
        sources,
        mainJarSha256: await sha256File(mainJar),
        dependenciesJarSha256: await sha256File(dependenciesJar),
        agentJarSha256: await sha256File(agentJar),
      },
    };
    await writeFile(`${record}.tmp`, `${JSON.stringify(build, null, 2)}\n`);
    await rename(`${record}.tmp`, record);
    return build;
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
