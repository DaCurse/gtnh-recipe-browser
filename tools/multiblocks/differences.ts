/** Where a packed multiblock differs from the game, and which of that is known. */
import type { PackReport } from './pack';

export const KNOWN_DIFFERENCES = 'tools/multiblocks/known-differences.json';

const KINDS = {
  empty: 'the game shows it without blocks',
  blocks: 'blocks are wrong for some settings',
  candidates: 'the list of what fits is wrong for some settings',
  invisible: 'blocks are not drawn',
  unmeasured: 'nothing was recorded about the faces between see-through blocks',
  cut: 'sliders stop before the last value in the game',
};

export interface Difference {
  name: string;
  controller: string;
  kind: keyof typeof KINDS;
  /** How much of what: wrong blocks and settings, undrawn blocks, or the end of a slider. */
  amounts: Record<string, number>;
}

/** Up to these amounts, in every version. */
export interface KnownDifference extends Difference {
  reason: string;
}

export function differencesOf(report: PackReport): Difference[] {
  const { name, controller, mismatches, candidateDifferences: candidates } = report;
  const each = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, 1]));
  const amounts: Array<[Difference['kind'], Difference['amounts']]> = [
    [
      'blocks',
      mismatches.length
        ? {
            blocks: Math.max(...mismatches.map(({ blocks }) => blocks)),
            settings: mismatches.length,
          }
        : {},
    ],
    ['candidates', candidates ? { settings: candidates } : {}],
    ['invisible', each(report.invisible)],
    ['unmeasured', each(report.unmeasured)],
    ['cut', Object.fromEntries(report.cut.map(({ key, game }) => [key, game]))],
  ];
  return amounts
    .filter(([, amounts]) => Object.keys(amounts).length)
    .map(([kind, amounts]) => ({ name, controller, kind, amounts }));
}

export function describeDifference({ name, controller, kind, amounts }: Difference): {
  subject: string;
  error: string;
} {
  const details = Object.entries(amounts).map(([what, amount]) => `${what} ${amount}`);
  return {
    subject: `${name} (${controller})`,
    error: [KINDS[kind], ...(details.length ? [details.join(', ')] : [])].join(': '),
  };
}

/** Differences that nobody has looked at yet, or that grew. */
export function newDifferences(
  found: readonly Difference[],
  known: readonly KnownDifference[],
): Difference[] {
  return found.filter(
    ({ controller, kind, amounts }) =>
      !known.some(
        (entry) =>
          entry.controller === controller &&
          entry.kind === kind &&
          Object.entries(amounts).every(([what, amount]) => amount <= (entry.amounts[what] ?? 0)),
      ),
  );
}
