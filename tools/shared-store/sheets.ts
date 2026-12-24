/** Reads icon sheets on worker threads. */
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { SHEET_PIXELS } from '../../src/lib/dataset/store/storeFormat';

/** Pixels in memory order (RGBA), with transparent ones as 0. */
export type IconPixels = Uint32Array<ArrayBuffer>;

interface Reply {
  id: number;
  cells?: Uint32Array<ArrayBuffer>;
  hashes?: string[];
  error?: Error;
}

/** Each worker decodes one sheet at a time and the rest of the export needs threads too. */
const WORKERS = Math.max(1, Math.min(6, availableParallelism() - 2));

interface Job {
  resolve: (reply: Reply) => void;
  reject: (error: Error) => void;
}

const workers: Array<{ worker: Worker; jobs: Map<number, Job> }> = [];
let nextId = 0;

function startWorker() {
  const entry = {
    worker: new Worker(new URL('./sheetWorker.mjs', import.meta.url), { execArgv: [] }),
    jobs: new Map<number, Job>(),
  };
  entry.worker.on('message', (reply: Reply) => {
    const job = entry.jobs.get(reply.id)!;
    entry.jobs.delete(reply.id);
    // An idle worker does not keep the process alive.
    if (!entry.jobs.size) entry.worker.unref();
    if (reply.error) job.reject(reply.error);
    else job.resolve(reply);
  });
  entry.worker.on('error', (error: Error) => {
    workers.splice(workers.indexOf(entry), 1);
    for (const { reject } of entry.jobs.values()) reject(error);
  });
  workers.push(entry);
  return entry;
}

function decode(file: string, columns: number, hashed: boolean): Promise<Reply> {
  const idle = workers.find(({ jobs }) => !jobs.size);
  const { worker, jobs } =
    idle ??
    (workers.length < WORKERS
      ? startWorker()
      : workers.reduce((left, right) => (right.jobs.size < left.jobs.size ? right : left)));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject });
    worker.ref();
    worker.postMessage({ id, file, columns, sheetPixels: SHEET_PIXELS, hashed });
  });
}

/**
 * All cells of a square sheet. They share their memory, so `slice` one that is
 * kept for longer than the others.
 */
export async function readIconSheet(file: string, columns: number): Promise<IconPixels[]> {
  const { cells } = await decode(file, columns, false);
  const length = (SHEET_PIXELS / columns) ** 2;
  return Array.from({ length: columns ** 2 }, (_, index) =>
    cells!.subarray(index * length, (index + 1) * length),
  );
}

const known = new Map<string, Promise<string[]>>();

/** The hash of every cell. A sheet is named by its content, so each is read once. */
export function readSheetHashes(file: string, columns: number): Promise<string[]> {
  let hashes = known.get(file);
  if (!hashes) {
    hashes = decode(file, columns, true).then((reply) => reply.hashes!);
    known.set(file, hashes);
  }
  return hashes;
}
