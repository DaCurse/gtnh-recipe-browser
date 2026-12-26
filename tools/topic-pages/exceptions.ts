/**
 * Where the rules in `topics.ts` get it wrong. Run `npm run topics` after a change. An exception
 * that no longer applies fails the build.
 */
export interface Exceptions {
  /** Topics without a page, by group and name: `components/Ztyl ⑧`. */
  skip: readonly string[];
  /** Items that get a page among the components although few recipes need them, by ID. */
  add: readonly string[];
}

export const EXCEPTIONS: Exceptions = {
  skip: [],
  add: [],
};
