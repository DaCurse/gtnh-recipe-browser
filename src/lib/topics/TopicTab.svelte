<script lang="ts">
  import { getAllContexts, mount, unmount } from 'svelte';
  import type { DatasetRepository } from '../dataset/dataset';
  import type { ChainReference } from '../finder/recipeChain';
  import { loadIconSheet } from '../items/iconCache';
  import RecipeCard from '../recipes/RecipeCard.svelte';
  import { recipeViewFromUrl } from '../shell/navigation';
  import type { CatalogEntry, RecipeView } from '../types';
  import { topicPage } from './topicPage';

  let {
    repository,
    entryById,
    navigate,
    setMode,
  }: {
    repository: DatasetRepository;
    entryById: ReadonlyMap<string, CatalogEntry>;
    navigate: (id: string, view: RecipeView) => void;
    setMode: (view: RecipeView) => void;
  } = $props();

  const context = getAllContexts();
  const drawn = new Map<Element, Promise<void>>();
  const cards: Array<Record<string, unknown>> = [];

  /** Puts the working panel in place of the one that came with the page, which looks the same. */
  async function drawRecipe(panel: HTMLElement) {
    const reference = JSON.parse(panel.dataset.recipe!) as ChainReference;
    const [recipe] = await repository.chainRecipes([reference]);
    if (!recipe) return;
    const shown = [...recipe.inputs, ...recipe.outputs].map(
      ({ id, alternatives }) => alternatives?.[0] ?? id,
    );
    await Promise.all(
      [recipe.crafterId, ...shown].map((id) => {
        const icon = id && entryById.get(id)?.icon;
        return icon && loadIconSheet(icon);
      }),
    );
    if (!panel.isConnected) return;
    panel.dataset.ready = 'true';
    panel.replaceChildren();
    panel.classList.remove('nei-panel');
    // Its links would be reached without being seen.
    const caption = panel.nextElementSibling;
    if (caption?.matches('figcaption'))
      for (const link of caption.querySelectorAll('a')) link.replaceWith(...link.childNodes);
    cards.push(
      mount(RecipeCard, {
        target: panel,
        context,
        props: { recipe, title: recipe.tabLabel, navigate, resolve: (id) => entryById.get(id) },
      }),
    );
  }

  function draw(panel: HTMLElement): Promise<void> {
    let pending = drawn.get(panel);
    if (!pending) {
      pending = drawRecipe(panel);
      drawn.set(panel, pending);
      pending.catch((error: unknown) => {
        drawn.delete(panel);
        panel.dataset.failed = 'true';
        console.warn('Unable to load a recipe of this page', error);
      });
    }
    return pending;
  }

  /** The page came with this text. */
  function fill(node: HTMLElement) {
    for (const child of topicPage?.text?.childNodes ?? []) node.append(child.cloneNode(true));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          observer.unobserve(target);
          void draw(target as HTMLElement).catch(() => {});
        }
      },
      { root: node.closest('.detail'), rootMargin: '400px 0px' },
    );
    for (const panel of node.querySelectorAll('[data-recipe]')) observer.observe(panel);

    const open = (event: MouseEvent) => {
      const target = event.target as Element;
      const isElsewhere = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      const panel = target.closest<HTMLElement>('[data-recipe]');
      if (panel) {
        // Its own controls work once it is drawn. Until then, slots are links.
        const control = target.closest('button, a');
        const at = [...panel.querySelectorAll('button, a')].indexOf(control!);
        if (at >= 0 && !panel.dataset.ready && !isElsewhere) {
          event.preventDefault();
          void draw(panel).then(
            () => panel.querySelectorAll('button')[at]?.click(),
            () => {},
          );
        }
        return;
      }
      const view = target.closest<HTMLElement>('[data-view]')?.dataset.view;
      if (view) return setMode(recipeViewFromUrl(view));
      const link = target.closest('a');
      if (!link || isElsewhere) return;
      const { searchParams } = new URL(link.href);
      const item = searchParams.get('item');
      if (!item) return;
      event.preventDefault();
      navigate(item, recipeViewFromUrl(searchParams.get('view')));
    };
    node.addEventListener('click', open);
    return () => {
      node.removeEventListener('click', open);
      observer.disconnect();
      for (const card of cards.splice(0)) void unmount(card);
    };
  }
</script>

<div class="topic-text live" {@attach fill}></div>
