import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import './mc-controls.css';
import { initializeAnalytics } from './lib/analytics';
import { takeOver } from './lib/topics/takeOver';
import { topicPage } from './lib/topics/topicPage';

const page = document.getElementById('app')!;
const start = (target: HTMLElement) => mount(App, { target });
if (topicPage) takeOver(page, start);
else {
  // Replace the crawlable loading introduction once the interactive shell is available.
  page.replaceChildren();
  start(page);
}
initializeAnalytics();
