<script lang="ts">
  import { recipeViewFromUrl } from '../shell/navigation';
  import type { RecipeView } from '../types';
  import { topicPage, type TopicPart } from './topicPage';

  let { part, navigate }: { part: TopicPart; navigate: (id: string, view: RecipeView) => void } =
    $props();

  /** The page came with this text. */
  function fill(node: HTMLElement) {
    for (const child of topicPage?.parts[part]?.childNodes ?? [])
      node.append(child.cloneNode(true));
    const open = (event: MouseEvent) => {
      const link = (event.target as Element).closest('a');
      if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const { searchParams } = new URL(link.href);
      const item = searchParams.get('item');
      if (!item) return;
      event.preventDefault();
      navigate(item, recipeViewFromUrl(searchParams.get('view')));
    };
    node.addEventListener('click', open);
    return () => node.removeEventListener('click', open);
  }
</script>

<div class="topic-part" data-topic={part} {@attach fill}></div>
