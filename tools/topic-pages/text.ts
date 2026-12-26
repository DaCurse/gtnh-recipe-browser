/** Turns the text of topics into HTML. Vite builds this file, so that it matches the app. */
import { render } from 'svelte/server';
import TopicText from '../../src/lib/topics/TopicText.svelte';
import type { DrawnRecipe, TopicContent } from '../../src/lib/topics/topicContent';
import type { CatalogEntry } from '../../src/lib/types';
import LoadingProgress from '../../src/lib/ui/LoadingProgress.svelte';
import NewBlip from '../../src/lib/ui/NewBlip.svelte';

const html = (body: string) => body.replace(/<!--.*?-->/gs, '').replace(/>\s*\n\s*</g, '><');

export const renderText = (
  content: TopicContent,
  recipes: ReadonlyMap<number, DrawnRecipe>,
  resolve: (id: string) => CatalogEntry | undefined,
) => ({
  topic: html(render(TopicText, { props: { content, recipes, resolve } }).body),
  /** What the item list shows until it has its items. */
  loadingItems: html(render(LoadingProgress, { props: { title: 'Loading items…' } }).body),
  /** On the tabs that the visitor has not opened yet. */
  blip: html(render(NewBlip).body),
});
