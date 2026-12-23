/**
 * Records as columns. Any list of JSON-like values goes in and the same values
 * come out, with the same key order. Every field becomes one column, so equal
 * and similar values lie next to each other.
 */
import { ByteReader, ByteWriter } from './bytes';

/** Goods and ingredient groups, numbered once for all versions of a release line. */
export interface GoodsTable {
  ids: readonly string[];
  numbers: ReadonlyMap<string, number>;
}

/** [width in bytes, 1 if stored as steps from the value before] */
type IntegerNode = [width: number, steps: 0 | 1];

interface TextNode {
  /** Number of different strings. */
  n: number;
  /** Which string each value is; absent when all differ. */
  x?: IntegerNode;
  /** Which spelling without its hash each string has; absent when stored in order. */
  r?: [count: number, node: IntegerNode];
  /** Bytes of the text and of the hashes. */
  s: number;
  h: number;
}

type Node =
  | { t: 'constant'; v: null | boolean | undefined }
  | { t: 'integer'; i: IntegerNode; negative?: 1 }
  | { t: 'float'; n: number; i: IntegerNode }
  | { t: 'goods'; i: IntegerNode }
  | { t: 'text'; s: TextNode }
  | { t: 'list'; l: IntegerNode; e: number; v: Node | null; x?: [count: number, node: IntegerNode] }
  | { t: 'record'; k: string[][]; i: IntegerNode | null; f: [key: string, node: Node][] }
  | { t: 'mixed'; p: [type: number, count: number, node: Node][] };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** Marks after a spelling: a hexadecimal hash or a base64url hash of 16 bytes follows. */
const HEX_MARK = '\u0001';
const BASE64_MARK = '\u0002';
const PADDED_BASE64_MARK = '\u0003';
const isReserved = (character: string) => character <= PADDED_BASE64_MARK;

const enum Type {
  Undefined,
  Null,
  False,
  True,
  Integer,
  Negative,
  Float,
  Text,
  Goods,
  List,
  Record,
}

function typeOf(value: unknown, goods: GoodsTable): Type {
  if (value === undefined) return Type.Undefined;
  if (value === null) return Type.Null;
  if (value === false) return Type.False;
  if (value === true) return Type.True;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) return Type.Float;
    return value < 0 ? Type.Negative : Type.Integer;
  }
  if (typeof value === 'string') return goods.numbers.has(value) ? Type.Goods : Type.Text;
  if (Array.isArray(value)) return Type.List;
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Type.Record;
  throw new Error(`Unsupported value in a record: ${Object.prototype.toString.call(value)}`);
}

const HEX = '0123456789abcdef';
const HEX_PAIRS = Array.from({ length: 256 }, (_, byte) => HEX[byte >> 4]! + HEX[byte & 15]!);
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function hexText(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += HEX_PAIRS[byte]!;
  return text;
}

function base64Text(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const left = bytes.length - index;
    const bits = (bytes[index]! << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0);
    text += BASE64[bits >> 18]! + BASE64[(bits >> 12) & 63]!;
    if (left > 1) text += BASE64[(bits >> 6) & 63]!;
    if (left > 2) text += BASE64[bits & 63]!;
  }
  return text;
}

function splitHash(text: string): { spelling: string; hash: Uint8Array } | null {
  const base64 = /^(.*~)([A-Za-z0-9_-]{22})(==)?$/s.exec(text);
  if (base64) {
    const hash = new Uint8Array(16);
    let bits = 0;
    let available = 0;
    let length = 0;
    for (const character of base64[2]!) {
      bits = (bits << 6) | BASE64.indexOf(character);
      available += 6;
      if (available < 8) continue;
      available -= 8;
      if (length < 16) hash[length++] = (bits >> available) & 255;
      bits &= (1 << available) - 1;
    }
    if (base64Text(hash) === base64[2])
      return { spelling: base64[1]! + (base64[3] ? PADDED_BASE64_MARK : BASE64_MARK), hash };
  }
  const hex = /[0-9a-f]{16,}$/.exec(text);
  if (hex && hex[0].length % 2 === 0) {
    const hash = Uint8Array.from({ length: hex[0].length / 2 }, (_, index) =>
      parseInt(hex[0].slice(index * 2, index * 2 + 2), 16),
    );
    return {
      spelling: text.slice(0, hex.index) + HEX_MARK + String.fromCharCode(4 + hash.length),
      hash,
    };
  }
  return null;
}

function joinHash(spelling: string, hashes: ByteReader): string {
  const last = spelling.charCodeAt(spelling.length - 1);
  if (last === 2) return spelling.slice(0, -1) + base64Text(hashes.bytes(16));
  if (last === 3) return `${spelling.slice(0, -1)}${base64Text(hashes.bytes(16))}==`;
  if (spelling.length > 1 && spelling.charCodeAt(spelling.length - 2) === 1)
    return spelling.slice(0, -2) + hexText(hashes.bytes(last - 4));
  return spelling;
}

/** Number values in order of appearance. */
function numberDistinct<T, K>(values: readonly T[], key: (value: T) => K) {
  const seen = new Map<K, number>();
  const distinct: T[] = [];
  const numbers = values.map((value) => {
    const name = key(value);
    let number = seen.get(name);
    if (number === undefined) {
      number = distinct.length;
      seen.set(name, number);
      distinct.push(value);
    }
    return number;
  });
  return { distinct, numbers };
}

export function encodeColumns(rows: readonly unknown[], goods: GoodsTable): Uint8Array {
  const body = new ByteWriter();

  function integers(values: readonly number[]): IntegerNode {
    let steps = values.length > 8;
    for (let index = 1; steps && index < values.length; index++)
      steps = values[index]! >= values[index - 1]!;
    const stored = steps
      ? values.map((value, index) => (index ? value - values[index - 1]! : value))
      : values;
    let largest = 0;
    for (const value of stored) if (value > largest) largest = value;
    const width =
      largest < 2 ** 8
        ? 1
        : largest < 2 ** 16
          ? 2
          : largest < 2 ** 24
            ? 3
            : largest < 2 ** 32
              ? 4
              : 7;
    for (const value of stored) body.fixed(value, width);
    return [width, steps ? 1 : 0];
  }

  function text(values: readonly string[]): TextNode {
    const { distinct, numbers } = numberDistinct(values, (value) => value);
    const repeated = distinct.length < values.length;
    const node: TextNode = { n: distinct.length, s: 0, h: 0 };
    if (repeated) node.x = integers(numbers);
    const hashes = new ByteWriter();
    const spellings = distinct.map((value) => {
      if (Array.prototype.some.call(value, isReserved))
        throw new Error('A string uses a reserved character');
      const split = splitHash(value);
      if (!split) return value;
      hashes.bytes(split.hash);
      return split.spelling;
    });
    const kinds = numberDistinct(spellings, (value) => value);
    let stored = spellings;
    if (kinds.distinct.length < spellings.length * 0.8) {
      node.r = [kinds.distinct.length, integers(kinds.numbers)];
      stored = kinds.distinct;
    }
    const bytes = encoder.encode(stored.map((value) => `${value}\0`).join(''));
    body.bytes(bytes);
    node.s = bytes.length;
    const hashBytes = hashes.finish();
    body.bytes(hashBytes);
    node.h = hashBytes.length;
    return node;
  }

  function list(values: readonly unknown[][]): Node {
    // Many records share one list of alternatives, so equal lists are stored once.
    const { distinct, numbers } = numberDistinct(values, (value) => JSON.stringify(value));
    const shared = distinct.length < values.length * 0.7;
    const stored = shared ? distinct : values;
    const node: Node = { t: 'list', l: [1, 0], e: 0, v: null };
    if (shared) node.x = [distinct.length, integers(numbers)];
    node.l = integers(stored.map((value) => value.length));
    const elements = stored.flat(1);
    node.e = elements.length;
    if (elements.length) node.v = column(elements);
    return node;
  }

  function record(values: readonly Record<string, unknown>[]): Node {
    const shapes = numberDistinct(values, (value) => JSON.stringify(Object.keys(value)));
    const keys = shapes.distinct.map((value) => Object.keys(value));
    const fields = new Map<string, unknown[]>();
    for (const value of values)
      for (const key of Object.keys(value)) {
        const field = fields.get(key);
        if (field) field.push(value[key]);
        else fields.set(key, [value[key]]);
      }
    return {
      t: 'record',
      k: keys,
      i: keys.length > 1 ? integers(shapes.numbers) : null,
      f: [...fields].map(([key, field]) => [key, column(field)]),
    };
  }

  function uniform(type: Type, values: readonly unknown[]): Node {
    switch (type) {
      case Type.Undefined:
        return { t: 'constant', v: undefined };
      case Type.Null:
        return { t: 'constant', v: null };
      case Type.False:
        return { t: 'constant', v: false };
      case Type.True:
        return { t: 'constant', v: true };
      case Type.Integer:
        return { t: 'integer', i: integers(values as number[]) };
      case Type.Negative:
        return {
          t: 'integer',
          i: integers((values as number[]).map((value) => -value)),
          negative: 1,
        };
      case Type.Float: {
        const { distinct, numbers } = numberDistinct(values as number[], (value) =>
          Object.is(value, -0) ? '-0' : value,
        );
        body.bytes(new Uint8Array(new Float64Array(distinct).buffer));
        return { t: 'float', n: distinct.length, i: integers(numbers) };
      }
      case Type.Text:
        return { t: 'text', s: text(values as string[]) };
      case Type.Goods:
        return {
          t: 'goods',
          i: integers((values as string[]).map((value) => goods.numbers.get(value)!)),
        };
      case Type.List:
        return list(values as unknown[][]);
      case Type.Record:
        return record(values as Record<string, unknown>[]);
    }
  }

  function column(values: readonly unknown[]): Node {
    const types = Uint8Array.from(values, (value) => typeOf(value, goods));
    const first = types[0]!;
    if (types.every((type) => type === first)) return uniform(first, values);
    body.bytes(types);
    const parts = new Map<number, unknown[]>();
    values.forEach((value, index) => {
      const part = parts.get(types[index]!);
      if (part) part.push(value);
      else parts.set(types[index]!, [value]);
    });
    return {
      t: 'mixed',
      p: [...parts]
        .sort(([left], [right]) => left - right)
        .map(([type, part]) => [type, part.length, uniform(type, part)]),
    };
  }

  const root = rows.length ? column(rows) : null;
  const header = encoder.encode(JSON.stringify({ n: rows.length, root }));
  const output = new ByteWriter();
  output.varint(header.length);
  output.bytes(header);
  output.bytes(body.finish());
  return output.finish();
}

/** Builds objects with one constructor per key order, which engines create quickly. */
function fillRecord(keys: readonly string[], columns: readonly unknown[][], cursor: number[]) {
  const result: Record<string, unknown> = {};
  for (let index = 0; index < keys.length; index++) {
    const position = cursor[index]!;
    result[keys[index]!] = columns[index]![position];
  }
  return result;
}

export function decodeColumns(data: Uint8Array, goods: Pick<GoodsTable, 'ids'>): unknown[] {
  const input = new ByteReader(data);
  const header = JSON.parse(decoder.decode(input.bytes(input.varint()))) as {
    n: number;
    root: Node | null;
  };

  function integers([width, steps]: IntegerNode, count: number) {
    const values = input.integers(count, width);
    if (!steps) return values;
    const result = width <= 4 ? new Uint32Array(count) : new Float64Array(count);
    let sum = 0;
    for (let index = 0; index < count; index++) result[index] = sum += values[index]!;
    return result;
  }

  function text(node: TextNode, count: number): string[] {
    const numbers = node.x && integers(node.x, count);
    const kinds = node.r && integers(node.r[1], node.n);
    const stored = decoder.decode(input.bytes(node.s)).split('\0');
    stored.pop();
    let distinct = kinds ? Array.from(kinds, (kind) => stored[kind]!) : stored;
    const hashes = new ByteReader(input.bytes(node.h));
    if (node.h) distinct = distinct.map((spelling) => joinHash(spelling, hashes));
    if (distinct.length !== node.n) throw new Error('Damaged text column');
    return numbers ? Array.from(numbers, (number) => distinct[number]!) : distinct;
  }

  function column(node: Node, count: number): unknown[] {
    switch (node.t) {
      case 'constant':
        return new Array(count).fill(node.v);
      case 'integer': {
        const values = integers(node.i, count);
        return node.negative ? Array.from(values, (value) => -value) : Array.from(values);
      }
      case 'float': {
        const distinct = new Float64Array(input.bytes(node.n * 8).slice().buffer);
        return Array.from(integers(node.i, count), (number) => distinct[number]);
      }
      case 'goods': {
        const values = integers(node.i, count);
        const result = new Array<string>(count);
        for (let index = 0; index < count; index++) result[index] = goods.ids[values[index]!]!;
        return result;
      }
      case 'text':
        return text(node.s, count);
      case 'list': {
        const numbers = node.x && integers(node.x[1], count);
        const lengths = integers(node.l, node.x ? node.x[0] : count);
        const elements = node.v ? column(node.v, node.e) : [];
        const lists = new Array<unknown[]>(lengths.length);
        for (let index = 0, start = 0; index < lengths.length; index++) {
          const end = start + lengths[index]!;
          lists[index] = elements.slice(start, end);
          start = end;
        }
        return numbers ? Array.from(numbers, (number) => lists[number]) : lists;
      }
      case 'record': {
        const shapes = node.i && integers(node.i, count);
        const sizes = new Array<number>(node.k.length).fill(0);
        if (shapes) for (let index = 0; index < count; index++) sizes[shapes[index]!]!++;
        else sizes[0] = count;
        const fields = new Map<string, unknown[]>();
        for (const [key, child] of node.f) {
          let size = 0;
          node.k.forEach((keys, shape) => {
            if (keys.includes(key)) size += sizes[shape]!;
          });
          fields.set(key, column(child, size));
        }
        const result = new Array<unknown>(count);
        const order = [...fields.keys()];
        const positions = new Array<number>(order.length).fill(0);
        const slots = node.k.map((keys) => keys.map((key) => order.indexOf(key)));
        const columns = node.k.map((keys) => keys.map((key) => fields.get(key)!));
        const cursor: number[] = [];
        for (let index = 0; index < count; index++) {
          const shape = shapes ? shapes[index]! : 0;
          const slot = slots[shape]!;
          for (let field = 0; field < slot.length; field++)
            cursor[field] = positions[slot[field]!]!++;
          result[index] = fillRecord(node.k[shape]!, columns[shape]!, cursor);
        }
        return result;
      }
      case 'mixed': {
        const types = input.bytes(count);
        const parts: unknown[][] = [];
        for (const [type, size, child] of node.p) parts[type] = column(child, size);
        const positions = new Array<number>(11).fill(0);
        const result = new Array<unknown>(count);
        for (let index = 0; index < count; index++) {
          const type = types[index]!;
          result[index] = parts[type]![positions[type]!++];
        }
        return result;
      }
    }
  }

  return header.root ? column(header.root, header.n) : [];
}
