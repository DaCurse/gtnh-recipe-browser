import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unpack } from '../tools/data-export/unpack';

interface ZipFile {
  name: string;
  text?: string;
  stored?: boolean;
  crc?: number;
}

/** A zip archive as the format describes it, so the test needs no other program. */
function zip(files: readonly ZipFile[]): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const { name, text = '', stored, crc = crc32(text) } of files) {
    const bytes = stored ? Buffer.from(text) : deflateRawSync(text);
    const label = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(bytes.length, 20);
    entry.writeUInt32LE(Buffer.byteLength(text), 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(header, label, bytes);
    list.push(entry, label);
    offset += header.length + label.length + bytes.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

describe('unpack', () => {
  let folder: string;
  const archive = () => join(folder, 'client.zip');
  const read = (name: string) => readFile(join(folder, 'client', name), 'utf8');
  const run = async (files: readonly ZipFile[]) => {
    await writeFile(archive(), zip(files));
    await unpack(archive(), join(folder, 'client'));
  };

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'unpack-'));
  });
  afterEach(() => rm(folder, { recursive: true }));

  it('writes packed and stored files into their folders', async () => {
    await run([
      { name: 'pack/mods/' },
      { name: 'pack/mods/a.jar', text: 'x'.repeat(5000) },
      { name: 'pack/config/b.cfg', text: 'plain', stored: true },
      { name: 'pack/empty.txt' },
    ]);
    expect(await read('pack/mods/a.jar')).toBe('x'.repeat(5000));
    expect(await read('pack/config/b.cfg')).toBe('plain');
    expect(await read('pack/empty.txt')).toBe('');
  });

  it.runIf(process.platform === 'win32')(
    'keeps the last of names that differ in case',
    async () => {
      await run([
        { name: 'lang/ru_Ru.lang', text: 'first' },
        { name: 'lang/ru_RU.lang', text: 'last' },
      ]);
      expect(await read('lang/ru_RU.lang')).toBe('last');
    },
  );

  it('rejects damaged files and paths outside the folder', async () => {
    await expect(run([{ name: 'a.txt', text: 'a', crc: 1 }])).rejects.toThrow('a.txt is damaged');
    await expect(run([{ name: '../a.txt', text: 'a' }])).rejects.toThrow('outside its folder');
    await writeFile(archive(), 'not an archive, but long enough to look for one');
    await expect(unpack(archive(), folder)).rejects.toThrow('is not a zip archive');
  });
});
