import { flushSync, mount } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import { discover, discovered } from '../shell/featureDiscovery.svelte';
import ProgressBar from '../ui/ProgressBar.svelte';
import { recipeViewFromUrl } from '../shell/navigation';
import { isSettled } from './settled';
import { topicPage } from './topicPage';

/** What keeps its place when the app takes over. */
const LANDMARKS = '.detail > *, .recipe-list > *, .topic-text > *';
const CONTROLS = 'button, input, summary';

const nameOf = (control: Element) =>
  control.getAttribute('aria-label') ?? control.textContent?.trim() ?? '';

/** The control with the same name and place among those with that name. Hints can follow it. */
function counterpart(control: Element, from: ParentNode, to: ParentNode): HTMLElement | undefined {
  const alike = (root: ParentNode) =>
    [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (other) => other.tagName === control.tagName && nameOf(other).startsWith(nameOf(control)),
    );
  return alike(to)[alike(from).indexOf(control as HTMLElement)];
}

/** The two tabs that a page comes with work before the app does. */
function showText(page: ParentNode, isOpen: boolean) {
  page.querySelector('.detail')?.classList.toggle('topic-open', isOpen);
  for (const button of page.querySelectorAll<HTMLElement>('.view-tabs [data-view]')) {
    const { view } = button.dataset;
    const isShown = view === topicPage?.address.searchParams.get('view');
    button.classList.toggle('active', isOpen ? view === 'details' : isShown);
  }
}

/** The page has a dot on both tabs. */
function markNew(page: ParentNode) {
  for (const view of ['recipes', 'usages'] as const)
    if (discovered[`topic-${view}`])
      page.querySelector(`.view-tabs [data-view="${view}"] .feature-blip`)?.remove();
}

/** Opens the tab that the visitor opened. */
function matchTab(from: ParentNode, to: ParentNode) {
  const view = from.querySelector<HTMLElement>('.view-tabs .active')?.dataset.view;
  const tab = to.querySelector<HTMLElement>(`.view-tabs [data-view="${view}"]`);
  if (tab && !tab.matches('.active')) flushSync(() => tab.click());
}

/** Opens the sections that the visitor opened. */
function matchSections(from: ParentNode, to: ParentNode) {
  const sections = to.querySelectorAll<HTMLDetailsElement>('.topic-text > details');
  from.querySelectorAll<HTMLDetailsElement>('.topic-text > details').forEach(({ open }, index) => {
    if (sections[index]) sections[index].open = open;
  });
}

/** Scrolls the app so that what the visitor sees stays where it is. */
function align(from: ParentNode, to: ParentNode) {
  const [shown, next] = [from.querySelector('.detail'), to.querySelector('.detail')];
  if (!shown || !next || !shown.scrollTop) return;
  const { top } = shown.getBoundingClientRect();
  const seen = [...shown.querySelectorAll(LANDMARKS)]
    .filter(
      (element) =>
        element.getBoundingClientRect().bottom > top &&
        // Phones keep the tabs at the top.
        getComputedStyle(element).position !== 'sticky',
    )
    // The innermost one, which is the closest to what is read.
    .find((element, _, all) => !all.some((other) => other !== element && element.contains(other)));
  const parent = seen?.parentElement;
  if (!seen || !parent) return;
  const place = [...parent.children].indexOf(seen);
  const group = ['.topic-text', '.recipe-list'].find((name) => parent.matches(name)) ?? '.detail';
  const same = to.querySelector(group)?.children[place];
  if (same) next.scrollTop += same.getBoundingClientRect().top - seen.getBoundingClientRect().top;
}

/**
 * Starts the app behind a page that came filled in, and shows it once it has the same and more.
 * If the app can't load, the page stays. A control that is used before that works afterwards.
 */
export function takeOver(prefilled: HTMLElement, start: (target: HTMLElement) => void): void {
  const app = document.createElement('div');
  app.className = 'app-behind';
  app.inert = true;
  prefilled.after(app);
  let used: HTMLElement | undefined;
  let done = false;

  const observer = new MutationObserver(schedule);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    timer ??= setTimeout(check, 50);
  }

  function show() {
    const typed = prefilled.querySelector<HTMLInputElement>('input:focus');
    const target = used ?? typed;
    const same = target && counterpart(target, prefilled, app);
    matchSections(prefilled, app);
    align(prefilled, app);
    app.className = '';
    app.inert = false;
    app.id = prefilled.id;
    prefilled.remove();
    if (!same) return;
    same.focus({ preventScroll: true });
    if (typed?.value && same instanceof HTMLInputElement) {
      same.value = typed.value;
      same.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (used) same.click();
  }

  function check() {
    timer = undefined;
    if (done) return;
    matchTab(prefilled, app);
    align(prefilled, app);
    // The visitor went elsewhere, or the app has something to say or to ask.
    const isElsewhere = location.pathname !== topicPage?.path;
    const isAsking = app.querySelector('dialog[open]') !== null;
    const hasFailed = used && app.querySelector('[role="alert"]') !== null;
    if (!isElsewhere && !isAsking && !hasFailed && !isSettled(app)) return;
    done = true;
    observer.disconnect();
    window.removeEventListener('popstate', schedule);
    if (prefersReducedMotion.current || !document.startViewTransition) show();
    // It can't run while the page is hidden, but the app shows up all the same.
    else document.startViewTransition(show).ready.catch(() => {});
  }

  prefilled.addEventListener('click', (event) => {
    const control = (event.target as Element).closest<HTMLElement>(CONTROLS);
    // Links and folded text work on their own.
    if (!control || control.matches('input, summary')) return;
    const { view } = control.dataset;
    if (view && (view === 'details' || view === topicPage?.address.searchParams.get('view'))) {
      used = undefined;
      showText(prefilled, view === 'details');
      if (view !== 'details') discover(`topic-${recipeViewFromUrl(view)}`);
      markNew(prefilled);
      schedule();
      return;
    }
    if (!used)
      mount(ProgressBar, {
        target: prefilled.querySelector('.topic-progress') ?? prefilled,
        props: { label: 'Loading', thin: true },
      });
    used = control;
    schedule();
  });
  window.addEventListener('popstate', schedule);
  observer.observe(app, { subtree: true, childList: true, attributes: true });
  markNew(prefilled);
  start(app);
}
