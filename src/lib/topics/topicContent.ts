import type { ChainReference } from '../finder/recipeChain';
import type { Recipe, RecipeView } from '../types';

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

/** A recipe that is drawn as in the game. What it takes and makes is its caption, which only screen
 * readers and search engines get. */
export interface TopicPanel extends Omit<TopicRecipe, 'stats'> {
  /** Its place in the dataset. */
  recipe: number;
  /** Where its slots lead. */
  slots: Array<{ id: string; href: string }>;
}

/** What the panel of a recipe shows, and where the app finds the recipe. */
export interface DrawnRecipe extends ChainReference {
  recipe: Recipe;
  title?: string;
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
  /** The item to draw. */
  icon?: string;
}

/** More about the subject of a section, below it. */
export interface TopicExtra {
  title: string;
  note?: string;
  lines: Array<{ label?: string; links?: TopicLink[]; text?: string; symbol?: string }>;
}

export type TopicSection = {
  title: string;
  note?: string;
  extras?: TopicExtra[];
} & (
  | { panels: TopicPanel[]; machines: TopicRecipeGroup[] }
  | { columns: string[]; rows: TopicCell[][] }
  | { lists: Array<{ title?: TopicLink; links: TopicLink[]; left?: number }> }
);

export interface TopicContent {
  heading: string;
  summary: string;
  /** The machines whose recipes it runs. */
  runs?: TopicLink[];
  /** The finished structure, and the tab of the item that shows it in 3D. */
  picture?: { src: string; width: number; height: number; alt: string; view: RecipeView };
  /** The recipes to show first, next to the picture. */
  showcase?: { title: string; panels: TopicPanel[] };
  sections: TopicSection[];
  related: TopicLink[];
}
