<script lang="ts">
  import Window from '../ui/Window.svelte';
  import { NEWS } from './news';

  let {
    href,
    open,
    close,
  }: {
    href: (address: string) => string;
    open: (address: string) => void;
    close: () => void;
  } = $props();
</script>

<Window title="What’s new" name="whats-new" width={480} {close}>
  {#each NEWS as { month, news } (month)}
    <section>
      <h3>{month}</h3>
      <ul>
        {#each news as { title, text, address } (title)}
          <li>
            <a
              href={href(address)}
              onclick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                event.preventDefault();
                open(address);
              }}><b>{title}</b>{text}</a
            >
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</Window>

<style>
  section + section {
    margin-top: var(--space-4);
  }
  h3 {
    margin: 0 0 var(--space-2);
    color: var(--color-text-subtle);
    font-size: var(--text-md);
    font-weight: 400;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: block;
    padding: 8px 12px;
    border: 2px solid var(--color-bevel-light);
    color: var(--color-text-muted);
    font-size: var(--text-md);
    text-decoration: none;
  }
  a:hover {
    background: var(--color-surface-raised);
  }
  a:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  b {
    display: block;
    color: var(--color-text);
    font: 400 16px/22px var(--font-pixel);
    text-shadow: 2px 2px var(--mc-text-shadow);
  }
</style>
