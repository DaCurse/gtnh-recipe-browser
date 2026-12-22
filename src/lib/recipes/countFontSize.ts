/** Keeps a tab's recipe count inside its icon. */
export function countFontSize(count: number): string {
  const length = count.toLocaleString().length;
  return `${length <= 3 ? 11 : length <= 5 ? 10 : length <= 7 ? 9 : 8}px`;
}
