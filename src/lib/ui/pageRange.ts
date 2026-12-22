/** "21–40 of 285" for a zero-based page. */
export function pageRange(page: number, size: number, total: number): string {
  const first = page * size + 1;
  const last = Math.min(first + size - 1, total);
  const range =
    first === last ? first.toLocaleString() : `${first.toLocaleString()}–${last.toLocaleString()}`;
  return `${range} of ${total.toLocaleString()}`;
}
