import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, readdirSync } from 'node:fs';
import { mkdir, open, readFile, rm, statfs } from 'node:fs/promises';
import { freemem } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const windows = process.platform === 'win32';

export interface Toolchain {
  java: string;
  javaVersion: string;
  dotnet: string;
  dotnetVersion: string;
  python: string;
  /** Child environment with the selected JDK and .NET SDK first on PATH. */
  environment: NodeJS.ProcessEnv;
}

function probe(command: string, args: string[]): string | undefined {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }).trim();
  } catch {
    return undefined;
  }
}

function subdirectories(root: string | undefined): string[] {
  if (!root || !existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name));
}

/** The pinned Gradle runs on JDK 21, whatever `java` on PATH happens to be. */
function findJdk(): { home: string; version: string } {
  const programs = process.env.ProgramFiles;
  const homes = [
    process.env.GTNH_EXPORT_JAVA_HOME,
    process.env.JAVA_HOME,
    ...(windows
      ? ['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu', 'BellSoft', 'Amazon Corretto'].flatMap(
          (vendor) => subdirectories(programs && join(programs, vendor)),
        )
      : subdirectories('/usr/lib/jvm')),
  ];
  for (const home of homes) {
    if (!home) continue;
    const version = probe(join(home, 'bin', windows ? 'javac.exe' : 'javac'), ['-version']);
    if (version && /^javac 21\b/.test(version)) return { home, version: version.slice(6) };
  }
  throw new Error('JDK 21 was not found. Install it or set GTNH_EXPORT_JAVA_HOME to its folder.');
}

function findDotnet(root: string): { home: string; version: string } {
  const homes = [
    process.env.GTNH_EXPORT_DOTNET_ROOT,
    join(root, '.export-work/toolchains/dotnet'),
    process.env.DOTNET_ROOT,
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'dotnet'),
    '/usr/share/dotnet',
    '/usr/lib/dotnet',
  ];
  for (const home of homes) {
    if (!home) continue;
    const sdks = probe(join(home, windows ? 'dotnet.exe' : 'dotnet'), ['--list-sdks']);
    const version = sdks?.match(/^8\.\d+\.\d+/m)?.[0];
    if (version) return { home, version };
  }
  throw new Error(
    'The .NET 8 SDK was not found. Install it or set GTNH_EXPORT_DOTNET_ROOT to its folder.',
  );
}

/** Git for Windows ships bash, patch and unzip, but only bash is usually on PATH. */
function unixToolDirectories(): string[] {
  if (!windows) return [];
  const git = probe('where.exe', ['git'])?.split(/\r?\n/)[0];
  const roots = [git && dirname(dirname(git)), 'C:\\msys64', 'C:\\Program Files\\Git'];
  return roots.flatMap((root) =>
    root && existsSync(join(root, 'usr/bin')) ? [join(root, 'usr/bin')] : [],
  );
}

export function discoverToolchain(root: string): Toolchain {
  const jdk = findJdk();
  const dotnet = findDotnet(root);
  const path = [join(jdk.home, 'bin'), dotnet.home, process.env.PATH, ...unixToolDirectories()]
    .filter(Boolean)
    .join(delimiter);
  const environment: NodeJS.ProcessEnv = { ...process.env };
  // Windows environment names ignore case; two spellings would leave the old value in place.
  for (const name of Object.keys(environment))
    if (name.toUpperCase() === 'PATH') delete environment[name];
  Object.assign(environment, {
    PATH: path,
    JAVA_HOME: jdk.home,
    DOTNET_ROOT: dotnet.home,
    DOTNET_ROOT_X64: dotnet.home,
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_NOLOGO: '1',
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  });
  const missing: string[] = [];
  for (const [command, argument] of [
    ['git', '--version'],
    ['bash', '--version'],
    ['patch', '--version'],
    ['unzip', '-v'],
  ] as const) {
    try {
      execFileSync(command, [argument], { env: environment, stdio: 'ignore', windowsHide: true });
    } catch {
      missing.push(command);
    }
  }
  const python = ['python', 'python3'].find((command) =>
    probe(command, ['--version'])?.startsWith('Python 3'),
  );
  if (!python) missing.push('python 3');
  if (missing.length) throw new Error(`Missing required tools: ${missing.join(', ')}`);
  return {
    java: join(jdk.home, 'bin', windows ? 'java.exe' : 'java'),
    javaVersion: jdk.version,
    dotnet: join(dotnet.home, windows ? 'dotnet.exe' : 'dotnet'),
    dotnetVersion: dotnet.version,
    python: python!,
    environment,
  };
}

export function capture(
  toolchain: Toolchain,
  command: string,
  args: string[],
  cwd?: string,
): string {
  return execFileSync(command, args, {
    cwd,
    env: toolchain.environment,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
}

/** Run a build tool. Output goes to the log; a failure quotes its errors, or else its last lines. */
export async function run(
  toolchain: Pick<Toolchain, 'environment'>,
  command: string,
  args: string[],
  options: { cwd?: string; log?: string; environment?: NodeJS.ProcessEnv } = {},
): Promise<void> {
  if (options.log) await mkdir(dirname(options.log), { recursive: true });
  const log = options.log ? createWriteStream(options.log) : undefined;
  let tail = '';
  const errors: string[] = [];
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...toolchain.environment, ...options.environment },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk: Buffer) => {
      log?.write(chunk);
      const text = chunk.toString('utf8');
      tail = (tail + text).slice(-6_000);
      // Compilers name the cause long before the end of their output.
      if (errors.length < 10)
        errors.push(...text.split(/\r?\n/).filter((line) => /\berror(?: \w+)?:/i.test(line)));
    });
  const status = await new Promise<number | string>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve(signal ?? code ?? 'unknown'));
  }).finally(() => log?.end());
  if (status !== 0)
    throw new Error(
      `${command} failed (${status})${options.log ? `; full log: ${options.log}` : ''}\n${(errors.length ? errors.slice(0, 10) : tail.trim().split(/\r?\n/).slice(-15)).join('\n')}`,
    );
}

/** Refuse to start work the machine cannot finish. */
export async function checkResources(directory: string, needs: { diskGb: number; ramGb?: number }) {
  await mkdir(directory, { recursive: true });
  const disk = await statfs(directory);
  const freeDisk = (disk.bavail * disk.bsize) / 1024 ** 3;
  if (freeDisk < needs.diskGb)
    throw new Error(
      `Only ${freeDisk.toFixed(1)} GB of disk is free; this export needs ${needs.diskGb} GB.`,
    );
  const freeRam = freemem() / 1024 ** 3;
  if (needs.ramGb && freeRam < needs.ramGb)
    throw new Error(
      `Only ${freeRam.toFixed(1)} GB of memory is free; the game client needs ${needs.ramGb} GB. ` +
        'Close other programs, then run the same command again.',
    );
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** One export per checkout. A lock left by a dead process is taken over. */
export async function acquireLock(path: string): Promise<() => Promise<void>> {
  await mkdir(dirname(path), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      const file = await open(path, 'wx');
      await file.writeFile(String(process.pid));
      await file.close();
      return () => rm(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const owner = Number(await readFile(path, 'utf8').catch(() => ''));
      if (attempt > 2 || (owner && processAlive(owner)))
        throw new Error(`Another export is running (process ${owner}).`, { cause: error });
      await rm(path, { force: true });
    }
  }
}
