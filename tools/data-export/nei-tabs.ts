import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

interface NativeTab {
  handlerId: string;
  tabName: string;
  hidden: boolean;
  craftingIndex?: number;
  craftingSerial?: boolean;
  usageIndex?: number;
  usageSerial?: boolean;
  pages?: Array<{
    error?: string;
    slots: Array<{ alternatives: unknown[] }>;
    texts?: unknown[];
    icons?: unknown[];
    gauges?: unknown[];
  }>;
}

/** Their boxes and lines are captured by the special exporter instead. */
const DIAGRAMS = 'neicustomdiagram.';

const idOf = (tab: NativeTab): string => `${tab.handlerId}|${tab.tabName}`;

/**
 * What the capture of NEI's tabs lost. Mods change how they draw a page or
 * answer NEI, and then a tab comes back blank or empty without any error.
 */
export function findTabProblems(tabs: readonly NativeTab[], knownEmpty: readonly string[]) {
  const problems: string[] = [];
  for (const [index, serial] of [
    ['craftingIndex', 'craftingSerial'],
    ['usageIndex', 'usageSerial'],
  ] as const)
    for (const first of [true, false]) {
      const places = tabs.flatMap((tab) =>
        tab[index] !== undefined && tab[serial] === first ? [tab[index]] : [],
      );
      const missing = Math.max(-1, ...places) + 1 - new Set(places).size;
      if (missing)
        problems.push(`${missing} tabs share their identity with another one (${index})`);
    }
  for (const tab of tabs) {
    const pages = tab.pages ?? [];
    if (!pages.length) {
      if (!tab.hidden && !knownEmpty.includes(idOf(tab)))
        problems.push(`${idOf(tab)}: no pages were captured`);
      continue;
    }
    const failed = pages.find((page) => page.error);
    if (failed) problems.push(`${idOf(tab)}: ${failed.error}`);
    if (tab.handlerId.startsWith(DIAGRAMS)) continue;
    const blank = pages.filter(
      ({ slots, texts, icons, gauges }) =>
        !slots.some(({ alternatives }) => alternatives.length) &&
        !texts?.length &&
        !icons?.length &&
        !gauges?.length,
    ).length;
    if (blank) problems.push(`${idOf(tab)}: ${blank} of ${pages.length} pages are blank`);
  }
  return problems;
}

export async function assertNativeTabs(directory: string): Promise<void> {
  const { neiRegistry } = JSON.parse(
    await readFile(join(directory, 'native-nei-handlers.json'), 'utf8'),
  ) as { neiRegistry: { handlers: NativeTab[] } };
  const knownEmpty = JSON.parse(
    await readFile(new URL('./nei-empty-tabs.json', import.meta.url), 'utf8'),
  ) as string[];
  const problems = findTabProblems(neiRegistry.handlers, knownEmpty);
  if (problems.length)
    throw new Error(
      `NEI tabs are missing from the export. Fix the capture in tools/data-export/overlay, or add ` +
        `a tab that is empty in the game too to tools/data-export/nei-empty-tabs.json.\n` +
        problems.join('\n'),
    );
}
