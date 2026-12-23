import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const TEXT = `'((?:[^']|'')*)'`;
/** Internal name, damage, max damage and mod of an ITEM row. */
const ITEM = new RegExp(
  `^INSERT INTO ITEM VALUES\\(${TEXT},${TEXT},${TEXT},(\\d+),-?\\d+,${TEXT},(-?\\d+),\\d+,${TEXT},`,
);

/** Item types whose metadata is wear, so the game doesn't show it as part of their number. */
export async function readWornItems(script: AsyncIterable<string>): Promise<string[]> {
  const worn = new Set<string>();
  let rows = 0;
  for await (const line of script) {
    if (!line.startsWith('INSERT INTO ITEM VALUES(')) continue;
    const row = ITEM.exec(line);
    if (!row) throw new Error(`Unreadable item row: ${line.slice(0, 200)}`);
    rows++;
    const [, , , name, damage, , maxDamage, mod] = row;
    if (Number(damage) && Number(maxDamage) > 0) worn.add(`${mod}:${name}`);
  }
  if (!rows) throw new Error('The game export lists no items');
  return [...worn].sort();
}

/** Add this version's to the list. An item type keeps its nature, so one list serves every version. */
export async function updateWornItems(root: string, scriptPath: string): Promise<void> {
  const path = join(root, 'src/lib/generated/worn-items.json');
  const known = JSON.parse(await readFile(path, 'utf8')) as string[];
  const found = await readWornItems(
    createInterface({ input: createReadStream(scriptPath, 'utf8'), crlfDelay: Infinity }),
  );
  const list = [...new Set([...known, ...found])].sort();
  if (list.length > known.length) await writeFile(path, `${JSON.stringify(list, null, 1)}\n`);
}
