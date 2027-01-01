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
  const buildRevision = __SHELL_REVISION__;
  const buildDate = __BUILD_DATE__;
</script>

<Window title="What’s new" name="whats-new" width={480} {close}>
  {#each NEWS as { month, news } (month)}
    <section>
      <h3>{month}</h3>
      <ul>
        {#each news as { text, address } (text)}
          <li>
            {#if address}
              <a
                href={href(address)}
                onclick={(event) => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                  event.preventDefault();
                  open(address);
                }}>{text}</a
              >
            {:else}<span>{text}</span>{/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
  <small>
    App build <code>{buildRevision}</code> · Built <time datetime={buildDate}>{buildDate}</time>
  </small>
</Window>

<style>
  section + section {
    margin-top: var(--space-4);
  }
  h3 {
    margin: 0 0 var(--space-1);
    color: var(--color-text-subtle);
    font-size: var(--text-md);
    font-weight: 400;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a,
  span {
    display: block;
    padding: 6px 0;
    color: var(--color-text);
  }
  a {
    text-decoration-color: var(--color-border-strong);
    text-underline-offset: 3px;
  }
  a:hover {
    color: var(--color-selected);
  }
  a:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  small {
    margin-top: var(--space-4);
    color: var(--color-text-subtle);
    font-size: var(--text-sm);
  }
  time {
    font-family: var(--font-mono);
  }
  @media (max-width: 800px) {
    a,
    span {
      padding: 10px 0;
    }
  }
</style>
