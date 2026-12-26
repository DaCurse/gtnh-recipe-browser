<script lang="ts">
  import type { TopicContent } from './topicContent';

  let { content }: { content: TopicContent } = $props();
</script>

<h1>{content.heading}</h1>
<p>{content.summary}</p>
