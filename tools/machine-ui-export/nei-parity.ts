// Launch a disposable client prepared by nei-parity-setup.py and capture NEI's
// handler registry, sample-item tab lists and screenshots.
//
//   npm run ui:nei-parity -- --instance .export-work/<ws>/client-instance \
//     --output .export-work/<ws>/nei-parity [--java <jdk21>/bin/java] [--xmx 6G]
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { argumentsMap, assertPathMissing, requiredArgument } from '../data-export/lib';
import { createLaunchPlan, launchRuntime, resolveRuntime } from '../data-export/direct-runtime';

const args = argumentsMap(process.argv.slice(2));
const heap = args.get('xmx') ?? '6G';
if (!/^\d+[mMgG]$/.test(heap)) throw new Error('--xmx must be a JVM memory size such as 6G');
const root = resolve(requiredArgument(args, 'instance'));
const output = resolve(requiredArgument(args, 'output'));
const samples = resolve(args.get('samples') ?? 'tests/browser/nei-parity-samples.json');
const workspace = resolve('.export-work');
for (const path of [root, output]) {
  const child = relative(workspace, path);
  if (!child || child.startsWith('..') || isAbsolute(child))
    throw new Error('Capture paths must be below .export-work');
}
await assertPathMissing(output, 'NEI parity output');
await mkdir(output, { recursive: true });
const runtime = await resolveRuntime({
  root,
  cacheDirectory: resolve(args.get('cache') ?? '.export-work/direct-export-cache/runtime'),
  download: args.get('download') === 'true',
  extractNatives: true,
});
runtime.jvmArgs.push(
  '-Xms1G',
  `-Xmx${heap}`,
  '-XX:+UseG1GC',
  '-Djava.awt.headless=false',
  `-Dbrowser.nei.parity.output=${output}`,
  `-Dbrowser.nei.parity.samples=${samples}`,
);
// A fixed window keeps screenshot geometry comparable between runs.
runtime.gameArgs.push('--width', '1600', '--height', '1000');
const plan = createLaunchPlan(runtime, {
  java: args.get('java') ?? 'java',
  xvfbArgs: ['-a', '--server-args=-screen 0 1600x1000x24'],
  // Screenshots need a real, visible framebuffer.
  windowless: false,
  timeoutMs: 3_600_000,
  statusFile: join(output, 'launch-status.json'),
});
const status = await launchRuntime(plan, { env: { ...process.env } });
const capture = JSON.parse(await readFile(join(output, 'nei-parity.json'), 'utf8')) as {
  error?: string;
  registry?: { crafting?: unknown[]; usage?: unknown[] };
  samples?: Array<{ id: string; error?: string; recipes?: unknown[]; usages?: unknown[] }>;
  screenshotCount?: number;
};
console.log(
  `Handlers: ${capture.registry?.crafting?.length ?? 0} crafting, ${capture.registry?.usage?.length ?? 0} usage`,
);
for (const sample of capture.samples ?? []) {
  console.log(
    `${sample.id}: ${sample.error ?? `${sample.recipes?.length ?? 0} recipe tabs, ${sample.usages?.length ?? 0} usage tabs`}`,
  );
}
console.log(`Screenshots: ${capture.screenshotCount ?? 0}`);
if (capture.error) throw new Error(`Capture failed: ${capture.error}`);
if (status.state !== 'exited')
  throw new Error(`Client did not exit cleanly: ${JSON.stringify(status)}`);
