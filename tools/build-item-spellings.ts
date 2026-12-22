/**
 * Adds to the list of items that were published under more than one ID.
 * Usage: npm run build:item-spellings -- <processed/data.bin>...
 * Give it the processor output of both the older and the newer exports. Pairs
 * that are already listed stay, because links to them stay in use.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { decodeFormat5 } from './pack-builder/decoder';
import { nbtIdentity } from '../src/lib/items/nbt';

const LIST = 'src/lib/generated/item-spellings.json';
/** Enough of a SHA-1 to tell the items of one registry name apart. */
const PREFIX = 12;

const spellings = new Map<string, Set<string>>();
for (const path of process.argv.slice(2))
  for (const item of decodeFormat5(await readFile(path)).items) {
    if (!item.nbt) continue;
    const split = item.id.lastIndexOf(':');
    let content: string;
    try {
      content = `${item.id.slice(0, split)} ${nbtIdentity(item.nbt)}`;
    } catch {
      continue; // Text that isn't NBT has no other spelling to look for.
    }
    const hashes = spellings.get(content) ?? new Set();
    spellings.set(content, hashes.add(item.id.slice(split + 1, split + 1 + PREFIX)));
  }

const groups = new Map<string, Set<string>>();
const listed = (JSON.parse(await readFile(LIST, 'utf8')) as string[]).map((row) => row.split(' '));
for (const hashes of [...listed, ...spellings.values()].map((group) => [...group])) {
  if (hashes.length < 2) continue;
  const group = new Set(hashes.flatMap((hash) => [hash, ...(groups.get(hash) ?? [])]));
  for (const hash of group) groups.set(hash, group);
}
const rows = [...new Set(groups.values())].map((group) => [...group].sort().join(' ')).sort();
await writeFile(LIST, `${JSON.stringify(rows).replaceAll('","', '",\n"')}\n`);
console.log(`${listed.length} items before, ${rows.length} now.`);
