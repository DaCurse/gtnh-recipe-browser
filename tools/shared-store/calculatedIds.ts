/**
 * Most record IDs are hashes of the record itself. They look random, so they do
 * not compress, and the store leaves out every ID that the reader can
 * calculate. IDs that come out different stay stored.
 */
import { md5 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

type Row = Record<string, unknown>;

interface Ingredient {
  kind: string;
  goodsId: string;
  slot: number;
  amount: number;
  probability: number;
}

interface Recipe {
  recipeTypeId: string;
  inputs: Ingredient[];
  outputs: Ingredient[];
  gt: { voltage: number } | null;
}

const VOLTAGE_TIERS = [
  ...['ULV', 'LV', 'MV', 'HV', 'EV', 'IV', 'LuV', 'ZPM'],
  ...['UV', 'UHV', 'UEV', 'UIV', 'UMV', 'UXV', 'MAX'],
];

function voltageTier(voltage: number): string {
  const tier = VOLTAGE_TIERS.findIndex((_, index) => voltage <= 8 * 4 ** index);
  return VOLTAGE_TIERS.at(tier)!;
}

/**
 * The few parts of the protobuf format that recipe IDs are made of. A message
 * starts with its length, so fields are written from last to first.
 */
class BackwardWriter {
  private buffer = new Uint8Array(4096);
  private start = this.buffer.length;

  get length(): number {
    return this.buffer.length - this.start;
  }

  clear(): void {
    this.start = this.buffer.length;
  }

  private reserve(count: number): void {
    if (count <= this.start) return;
    const grown = new Uint8Array((this.buffer.length + count) * 2);
    const start = grown.length - this.length;
    grown.set(this.buffer.subarray(this.start), start);
    this.buffer = grown;
    this.start = start;
  }

  bytes(value: Uint8Array): void {
    this.reserve(value.length);
    this.start -= value.length;
    this.buffer.set(value, this.start);
  }

  varint(value: number): void {
    let size = 1;
    for (let rest = value; rest > 127; rest = Math.floor(rest / 128)) size++;
    this.reserve(size);
    this.start -= size;
    let rest = value;
    for (let index = 0; index < size; index++) {
      this.buffer[this.start + index] = (rest % 128) | (index < size - 1 ? 128 : 0);
      rest = Math.floor(rest / 128);
    }
  }

  integer(field: number, value: number): void {
    if (!value) return;
    this.varint(value);
    this.varint(field << 3);
  }

  double(field: number, value: number): void {
    if (!value) return;
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value, true);
    this.bytes(bytes);
    this.varint((field << 3) | 1);
  }

  text(field: number, value: string): void {
    if (!value) return;
    const end = this.length;
    this.bytes(utf8ToBytes(value));
    this.message(field, end);
  }

  /** Everything written since `end` becomes one field. */
  message(field: number, end: number): void {
    this.varint(this.length - end);
    this.varint((field << 3) | 2);
  }

  finish(): Uint8Array {
    return this.buffer.subarray(this.start);
  }
}

/** False for ore dictionary entries and items with NBT, whose contents are not in the recipe. */
function writeStack(writer: BackwardWriter, entry: Ingredient, output: boolean): boolean {
  const { kind, goodsId, amount, probability } = entry;
  const fluid = kind === 'fluid';
  const [, mod, name, damage] =
    (fluid ? /^f:([^:]*):(.*)$/ : /^i:([^:]*):(.*):(\d+)$/).exec(goodsId) ?? [];
  if (name === undefined) return false;
  if (output) writer.double(fluid ? 5 : 6, probability);
  writer.integer(fluid ? 3 : 4, amount);
  if (!fluid) writer.integer(3, Number(damage));
  writer.text(2, name);
  writer.text(1, mod!);
  return true;
}

const writer = new BackwardWriter();
const LAST_SLOT_FIRST = (left: Ingredient, right: Ingredient) => right.slot - left.slot;

/** nesql-exporter: MD5 of the recipe as a protobuf message, as a version 3 UUID. */
function recipeId({ recipeTypeId, inputs, outputs, gt }: Recipe): string | null {
  writer.clear();
  for (const output of [true, false]) {
    const entries = [...(output ? outputs : inputs)].sort(LAST_SLOT_FIRST);
    for (const fluid of [true, false])
      for (const entry of entries) {
        if ((entry.kind === 'fluid') !== fluid) continue;
        const end = writer.length;
        if (!writeStack(writer, entry, output)) return null;
        if (!output) writer.message(1, end);
        writer.message(2, end);
        writer.varint(entry.slot);
        writer.varint(8);
        writer.message((output ? 4 : 2) + (fluid ? 1 : 0), end);
      }
  }
  const [, category, ...name] = recipeTypeId.split(':');
  const type = decodeURIComponent(name.join(':'));
  const end = writer.length;
  writer.text(2, gt ? `${type} (${voltageTier(gt.voltage)})` : type);
  writer.text(1, gt ? 'gregtech' : category!);
  writer.message(1, end);
  writer.varint(writer.length);

  const hash = md5(writer.finish());
  hash[6] = (hash[6]! & 0x0f) | 0x30;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const base64 = btoa(String.fromCharCode(...hash));
  return `r~${base64.replaceAll('+', '-').replaceAll('/', '_')}`;
}

/** The order in which nei_registry.py and the game capture write these fields. */
const FIELD_ORDER: Record<string, string[]> = {
  slots: [
    ...['role', 'x', 'y', 'tank', 'width', 'height', 'capacity', 'fromTop'],
    ...['goodsIds', 'amounts', 'alternativeCount'],
  ],
  texts: ['text', 'x', 'y', 'color', 'shadow', 'scale', 'small'],
  gauges: ['x', 'y', 'width', 'height', 'level', 'note'],
  icons: ['goodsId', 'texture', 'x', 'y', 'size', 'notes'],
  lines: ['points', 'color'],
};

function pythonString(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll(quote, `\\${quote}`)
    .replaceAll('\n', '\\n');
  return quote + escaped + quote;
}

/** Python's `repr`. */
function python(value: unknown, order?: readonly string[]): string {
  if (typeof value === 'string') return pythonString(value);
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (value === null || value === undefined) return 'None';
  if (Array.isArray(value)) return `[${value.map((entry) => python(entry, order)).join(', ')}]`;
  if (typeof value !== 'object') return String(value);
  const keys = Object.keys(value);
  const sorted = order
    ? [...order.filter((key) => keys.includes(key)), ...keys.filter((key) => !order.includes(key))]
    : keys;
  const fields = sorted.map((key) => `${pythonString(key)}: ${python((value as Row)[key])}`);
  return `{${fields.join(', ')}}`;
}

/** nei_registry.py: the start of the SHA-256 of a page's payload. */
function pageId({ category, payload }: Row): string | null {
  const page = payload as Row | undefined;
  if (typeof category !== 'string' || !page?.handlerId) return null;
  const fields = Object.keys(page)
    .sort()
    .map((key) => `(${pythonString(key)}, ${python(page[key], FIELD_ORDER[key])})`);
  const hash = bytesToHex(sha256(utf8ToBytes(`[${fields.join(', ')}]`)));
  return `${category}:${hash.slice(0, 20)}`;
}

function calculate(list: string, record: Row): string | null {
  return list === 'recipes' ? recipeId(record as unknown as Recipe) : pageId(record);
}

function mapRecords(part: unknown, change: (records: Row[], list: string) => Row[]): unknown {
  if (!part || typeof part !== 'object') return part;
  return Object.fromEntries(
    Object.entries(part).map(([key, value]) => [
      key,
      (key === 'recipes' || key === 'records') && Array.isArray(value)
        ? change(value as Row[], key)
        : value,
    ]),
  );
}

export function dropCalculatedIds(part: unknown): unknown {
  return mapRecords(part, (records, list) =>
    records.map((record) => {
      const { id, ...rest } = record;
      return calculate(list, rest) === id ? rest : record;
    }),
  );
}

/** With `shown`, only the records it accepts are returned. That saves calculating the other IDs. */
export function restoreCalculatedIds(part: unknown, shown?: (record: Row) => boolean): unknown {
  return mapRecords(part, (records, list) =>
    (shown ? records.filter(shown) : records).map((record) =>
      'id' in record ? record : { id: calculate(list, record), ...record },
    ),
  );
}
