/** Turns the text of topics into HTML. Vite builds this file, so that it matches the app. */
import { render } from 'svelte/server';
import type { ComponentProps } from 'svelte';
import TopicList from '../../src/lib/topics/TopicList.svelte';
import TopicText from '../../src/lib/topics/TopicText.svelte';
import type { DrawnRecipe, TopicContent } from '../../src/lib/topics/topicContent';
import type { CatalogEntry } from '../../src/lib/types';
import LoadingProgress from '../../src/lib/ui/LoadingProgress.svelte';
import NewBlip from '../../src/lib/ui/NewBlip.svelte';

const html = (body: string) => body.replace(/<!--.*?-->/gs, '').replace(/>\s*\n\s*</g, '><');

/** Slots lead to their item without the app as well. */
function linkSlots(topic: string, { showcase, sections }: TopicContent): string {
  const panels = sections.flatMap((section) => ('panels' in section ? section.panels : []));
  const links = new Map(
    [...(showcase?.panels ?? []), ...panels].flatMap(({ slots }) =>
      slots.map(({ id, href }) => [id, href] as const),
    ),
  );
  return topic.replace(
    /<button ([^>]*) data-item="([^"]*)"([^>]*>.*?)<\/button>/gs,
    (button, before: string, id: string, after: string) => {
      const href = links.get(id.replaceAll('&quot;', '"').replaceAll('&amp;', '&'));
      return href ? `<a ${before} href="${href.replaceAll('&', '&amp;')}"${after}</a>` : button;
    },
  );
}

const blip = html(render(NewBlip).body);

/** Dots depend on what the visitor has seen, which only the app knows. */
export const renderList = (props: ComponentProps<typeof TopicList>) =>
  html(render(TopicList, { props }).body).replaceAll(blip, '').replaceAll(' · New feature', '');

export const renderText = (
  content: TopicContent,
  recipes: ReadonlyMap<number, DrawnRecipe>,
  resolve: (id: string) => CatalogEntry | undefined,
) => ({
  topic: linkSlots(html(render(TopicText, { props: { content, recipes, resolve } }).body), content),
  /** What the item list shows until it has its items. */
  loadingItems: html(render(LoadingProgress, { props: { title: 'Loading items…' } }).body),
  /** On the tabs that the visitor has not opened yet. */
  blip,
});
