/** Lists of numbers by node, packed into two arrays. */
export interface Lists {
  start: Uint32Array;
  items: Uint32Array;
}

export const listAt = ({ start, items }: Lists, node: number) =>
  items.subarray(start[node]!, start[node + 1]!);

export function packLists(
  size: number,
  each: (add: (node: number, item: number) => void) => void,
): Lists {
  const start = new Uint32Array(size + 1);
  each((node) => start[node + 1]!++);
  for (let node = 0; node < size; node++) start[node + 1]! += start[node]!;
  const items = new Uint32Array(start[size]!);
  const next = start.slice();
  each((node, item) => (items[next[node]!++] = item));
  return { start, items };
}

/** A binary heap of numbers with a score. */
export class Queue {
  private readonly values: number[] = [];
  private readonly scores: number[] = [];
  get size() {
    return this.values.length;
  }
  get score() {
    return this.scores[0]!;
  }
  push(value: number, score: number) {
    let child = this.values.length;
    while (child > 0) {
      const parent = (child - 1) >> 1;
      if (this.scores[parent]! <= score) break;
      this.values[child] = this.values[parent]!;
      this.scores[child] = this.scores[parent]!;
      child = parent;
    }
    this.values[child] = value;
    this.scores[child] = score;
  }
  pop(): number {
    const first = this.values[0]!;
    const value = this.values.pop()!;
    const score = this.scores.pop()!;
    const size = this.values.length;
    if (size) {
      let parent = 0;
      for (;;) {
        let child = parent * 2 + 1;
        if (child >= size) break;
        if (child + 1 < size && this.scores[child + 1]! < this.scores[child]!) child++;
        if (this.scores[child]! >= score) break;
        this.values[parent] = this.values[child]!;
        this.scores[parent] = this.scores[child]!;
        parent = child;
      }
      this.values[parent] = value;
      this.scores[parent] = score;
    }
    return first;
  }
}
