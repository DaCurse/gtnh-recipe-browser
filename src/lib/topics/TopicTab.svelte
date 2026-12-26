<script lang="ts">
  import { recipeViewFromUrl } from '../shell/navigation';
  import type { RecipeView } from '../types';
  import { topicPage } from './topicPage';

  let {
    navigate,
    setMode,
  }: { navigate: (id: string, view: RecipeView) => void; setMode: (view: RecipeView) => void } =
    $props();

  /** The page came with this text. */
  function fill(node: HTMLElement) {
    for (const child of topicPage?.text?.childNodes ?? []) node.append(child.cloneNode(true));
    const open = (event: MouseEvent) => {
      const target = event.target as Element;
      const view = target.closest<HTMLElement>('[data-view]')?.dataset.view;
      if (view) return setMode(recipeViewFromUrl(view));
      const link = target.closest('a');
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

<div class="topic-text" {@attach fill}></div>
