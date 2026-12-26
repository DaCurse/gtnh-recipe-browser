import type { RecipeView } from '../types';

/** The text of a topic page. `tools/topic-pages/` fills it in from the dataset. */
export interface TopicLink {
  name: string;
  /** From the root of the site. */
  href?: string;
}

export interface TopicIngredient {
  goods: TopicLink;
  /** Such as `4 ×` or `1,000 L`. */
  amount?: string;
  notes: string[];
}

export interface TopicRecipe {
  inputs: TopicIngredient[];
  outputs: TopicIngredient[];
  /** Power, time and what else the game prints below a recipe. */
  stats: string[];
}

export interface TopicRecipeGroup {
  machine: TopicLink;
  recipes: TopicRecipe[];
}

export interface TopicCell {
  text?: string;
  links?: TopicLink[];
  /** A registry ID. */
  symbol?: string;
  amount?: string;
}

export type TopicSection = {
  title: string;
  note?: string;
} & (
  | { machines: TopicRecipeGroup[] }
  | { columns: string[]; rows: TopicCell[][] }
  | { lists: Array<{ title?: TopicLink; links: TopicLink[]; left?: number }> }
);

export interface TopicContent {
  heading: string;
  summary: string;
  /** The finished structure, and the tab of the item that shows it in 3D. */
  picture?: { src: string; width: number; height: number; alt: string; view: RecipeView };
  sections: TopicSection[];
}
