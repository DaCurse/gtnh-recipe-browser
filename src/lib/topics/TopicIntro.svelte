<script lang="ts">
  import type { TopicContent } from './topicContent';

  let { content, path }: { content: TopicContent; path: string } = $props();
</script>

<h1>{content.heading}</h1>
<p>{content.summary}</p>
<nav aria-label="On this page">
  {#each content.sections as { title }, index (title)}
    <a href="{path}#s{index + 1}">{title}</a>
  {/each}
</nav>
