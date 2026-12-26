/** Where a packed multiblock differs from the game, and which of that is known. */
import type { PackReport } from './pack';

export const KNOWN_DIFFERENCES = 'tools/multiblocks/known-differences.json';

const KINDS = {
  empty: 'the game shows it without blocks',
  blocks: 'blocks are wrong for some settings',
  hatches: 'another of the hatches that fit is shown for some settings',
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

/** Up to these amounts. */
export interface KnownDifference extends Difference {
  /** How the versions that have it start, such as `2.8.`. Without it, every version may. */
  versions?: string;
  reason: string;
}

export function differencesOf(report: PackReport): Difference[] {
  const { name, controller, mismatches, otherHatches, candidateDifferences: candidates } = report;
  const each = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, 1]));
  const most = (wrong: PackReport['mismatches']): Difference['amounts'] =>
    wrong.length
      ? { blocks: Math.max(...wrong.map(({ blocks }) => blocks)), settings: wrong.length }
      : {};
  const amounts: Array<[Difference['kind'], Difference['amounts']]> = [
    ['blocks', most(mismatches)],
    ['hatches', most(otherHatches)],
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

/**
 * Differences that nobody has looked at yet, or that grew. The preview of GTNH 2.8 picks the hatch
 * it shows anew for each setting, and every pick is right.
 */
export function newDifferences(
  found: readonly Difference[],
  known: readonly KnownDifference[],
  version: string,
): Difference[] {
  return found.filter(
    ({ controller, kind, amounts }) =>
      kind !== 'hatches' &&
      !known.some(
        (entry) =>
          entry.controller === controller &&
          entry.kind === kind &&
          version.startsWith(entry.versions ?? '') &&
          Object.entries(amounts).every(([what, amount]) => amount <= (entry.amounts[what] ?? 0)),
      ),
  );
}
