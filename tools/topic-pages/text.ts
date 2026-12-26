/** Turns the text of topics into HTML. Vite builds this file, so that it matches the app. */
import { render } from 'svelte/server';
import TopicDetails from '../../src/lib/topics/TopicDetails.svelte';
import TopicIntro from '../../src/lib/topics/TopicIntro.svelte';
import type { TopicContent } from '../../src/lib/topics/topicContent';
import LoadingProgress from '../../src/lib/ui/LoadingProgress.svelte';

const html = (body: string) => body.replace(/<!--.*?-->/gs, '').replace(/>\s*\n\s*</g, '><');

export const renderText = (content: TopicContent, path: string) => ({
  intro: html(render(TopicIntro, { props: { content, path } }).body),
  details: html(render(TopicDetails, { props: { content } }).body),
});

/** What the item list shows until it has its items. */
export const loadingItems = () =>
  html(render(LoadingProgress, { props: { title: 'Loading items…' } }).body);
