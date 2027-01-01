/** Puts a page together from the built app, a copy of what it shows, and the text of the topic. */
import { GLOSSARY, groupLabel, listPath, type TopicGroup } from '../../src/lib/topics/topicGroups';
import type { Capture } from './capture';
import type { ListPage } from './lists';
import type { renderText } from './text';
import { PICTURE, type TopicPage } from './pages';
import { roundStyle, shareSlotDrawings, shareStyles, SLOT_DRAWINGS, trimPositions } from './trim';

export const SITE = 'https://dacurse.github.io/gtnh-recipe-browser/';
const SITE_NAME = 'GTNH Recipe Browser';

export const escape = (text: string) =>
  text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

/** What the built `index.html` loads. */
const appFiles = (index: string) =>
  index.match(
    /<script type="module".*?<\/script>|<link[^>]*rel="(?:stylesheet|modulepreload|preload|icon|apple-touch-icon|manifest)"[^>]*>/gs,
  )!;

function insert(html: string, marker: RegExp, added: string): string {
  const found = marker.exec(html);
  if (!found) throw new Error(`The app has no ${marker}`);
  return html.slice(0, found.index) + added + html.slice(found.index);
}

/** Adds the Info tab and opens it. */
const openText = (html: string, { topic, blip }: ReturnType<typeof renderText>) =>
  html
    .replace(/<section class="([^"]*\bdetail\b)/, '<section class="$1 topic-open')
    .replace(/<nav class="view-tabs.*?<\/nav>/s, (nav) => {
      const tabs = nav
        .replace(/ active(?=[ "])/, '')
        .replace(/data-view=.*?(?=<\/button>)/gs, `$&${blip}`);
      const last = tabs.lastIndexOf(blip) + blip.length + '</button>'.length;
      const details = '<button class="mc-button active" data-view="details">Info</button>';
      return `${tabs.slice(0, last)}${details}${tabs.slice(last)}<div class="topic-text">${topic}</div>`;
    });

/** Gives the icons of the text the classes that the copy of the app has. */
function shareIconStyles(topic: string, sheets: string[], shared: string[]): string {
  const numberOf = (list: string[], value: string) => {
    if (!list.includes(value)) list.push(value);
    return list.indexOf(value);
  };
  return topic.replace(
    /class="((?:slot|atlas-sprite) [^"]*)"( aria-hidden="true")? style="([^"]*)"/g,
    (_, names: string, hidden = '', written: string) => {
      const style = roundStyle(written);
      const [picture, sheet] =
        /background-image: url\([^)]*?(\w+)\.webp[^)]*\); /.exec(style) ?? [];
      const classes = [
        names,
        ...(sheet ? [`i${numberOf(sheets, sheet)}`] : []),
        `s${numberOf(shared, style.replace(picture ?? '', ''))}`,
      ];
      return `class="${classes.join(' ')}"${hidden}`;
    },
  );
}

/**
 * Sheets of the icons that are seen first: that of the item, and those at the start of the text.
 * Browsers ask for backgrounds late, after the scripts of the app. More than a few would hold
 * those up.
 */
const FIRST_SHEETS = 4;
function firstSheets(html: string, topic: string, sheets: readonly string[]): string[] {
  const head = html.slice(0, html.indexOf('class="view-tabs'));
  const seen = [...(head + topic).matchAll(/class="atlas-sprite[^"]* i(\d+)\b/g)];
  return [...new Set(seen.map(([, number]) => sheets[Number(number)]!))].slice(0, FIRST_SHEETS);
}

type Meta = ReadonlyArray<readonly ['property' | 'name', string, string]>;

const metaTags = (meta: Meta) =>
  meta.map(([key, name, value]) => `<meta ${key}="${name}" content="${escape(value)}" />`);

/** What link previews show. */
const preview = (title: string, description: string, url: string, image: string): Meta => [
  ['property', 'og:type', 'article'],
  ['property', 'og:site_name', SITE_NAME],
  ['property', 'og:title', title],
  ['property', 'og:description', description],
  ['property', 'og:url', url],
  ['property', 'og:image', image],
];

type Step = [name: string, url: string];
const GLOSSARY_STEP: Step = ['Glossary', SITE + GLOSSARY];
const listSteps = (group: TopicGroup): Step[] => [
  GLOSSARY_STEP,
  [groupLabel(group), SITE + listPath(group)],
];

/** The way from the start of the site, for search results. */
const breadcrumbs = (steps: readonly Step[]) =>
  `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [[SITE_NAME, SITE] as const, ...steps].map(([name, item], at) => ({
      '@type': 'ListItem',
      position: at + 1,
      name,
      item,
    })),
  }).replaceAll('<', '\\u003c')}</script>`;

/** The start of every page. The base is the way back to the root of the site. */
const headStart = (base: string, title: string, description: string, url: string) =>
  `<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#17181b" />
<base href="${base}" />
<title>${escape(title)} - ${SITE_NAME}</title>
<meta name="description" content="${escape(description)}" />
<link rel="canonical" href="${url}" />`;

/**
 * A page without the app. It has the styles of the app but none of its scripts. The `reporter`
 * counts the page view, if the build has one.
 */
export function renderListPage(
  { path, title, isGone, content: { group, heading, summary } }: ListPage,
  body: string,
  index: string,
  reporter?: string,
): string {
  const url = SITE + path;
  const files = appFiles(index).filter((file) => !/<script|modulepreload/.test(file));
  if (reporter) files.push(`<script type="module" crossorigin src="./${reporter}"></script>`);
  const steps = group ? listSteps(group) : [GLOSSARY_STEP];
  if (isGone) steps.push([heading, url]);
  return `<!doctype html>
<html lang="en">
<head>
${headStart('../'.repeat(path.split('/').length - 1), title, summary, url)}
${metaTags([
  ...preview(title, summary, url, `${SITE}assets/gtnh-logo.png`),
  ['name', 'twitter:card', 'summary'],
  ...(isGone ? [['name', 'robots', 'noindex'] as const] : []),
]).join('\n')}
${breadcrumbs(steps)}
${files.join('\n').replace(/\s+/g, ' ')}
</head>
<body class="mc-theme"><div id="app">${body}</div></body>
</html>
`;
}

export function renderPage(
  { path, title, topic, structure, content }: TopicPage,
  { html, address, styles, ...icons }: Capture,
  text: ReturnType<typeof renderText>,
  index: string,
): string {
  const url = SITE + path;
  const meta = metaTags([
    ...preview(title, content.summary, url, SITE + (structure?.picture ?? 'assets/gtnh-logo.png')),
    ...(structure
      ? ([
          ['property', 'og:image:width', String(PICTURE.width)],
          ['property', 'og:image:height', String(PICTURE.height)],
          ['property', 'og:image:alt', content.picture!.alt],
        ] as const)
      : []),
    ['name', 'twitter:card', structure ? 'summary_large_image' : 'summary'],
    ['name', 'app-address', address],
  ]);
  const files = appFiles(index);
  const extra = styles
    .filter((href) => !files.some((file) => file.includes(`"${href}"`)))
    .map((href) => `<link rel="stylesheet" crossorigin href="${href}">`);
  const [sheets, shared] = [[...icons.sheets], [...icons.shared]];
  const topicHtml = shareIconStyles(text.topic, sheets, shared);
  const opened = trimPositions(openText(html, { ...text, topic: topicHtml }));
  let body = shareStyles(shareSlotDrawings(opened), shared);
  const preloads = firstSheets(html, topicHtml, sheets).map(
    (sheet) =>
      `<link rel="preload" as="image" href="./store/icons/${sheet}.webp" fetchpriority="high">`,
  );
  const iconStyles = sheets.map(
    (sheet, at) => `.i${at}{background-image:url(./store/icons/${sheet}.webp)}`,
  );

  body = insert(body, /<main/, '<div class="topic-progress"></div>');
  body = body.replace(/(<div class="item-grid[^>]*>)/, `$1${text.loadingItems}`);
  if (structure)
    body = body.replace(
      /(?<=class="scene\b[^>]*>\s*)<canvas.*?<\/canvas>/s,
      `<div class="topic-scene"><img src="./${structure.picture}" width="${PICTURE.width}" height="${PICTURE.height}" alt="${escape(content.picture!.alt)}" /></div>`,
    );
  // Mobs, and structures of other topics, are drawn once the app takes over.
  if (topic.group === 'multiblocks' && !body.includes('topic-scene'))
    throw new Error(`${path} has no 3D view to put the picture in`);
  if (/(?:href|src)="\//.test(body)) throw new Error(`${path} has an address of another site`);
  return `<!doctype html>
<html lang="en">
<head>
${headStart('../../', title, content.summary, url)}
${meta.join('\n')}
${breadcrumbs([...listSteps(topic.group), [topic.name, url]])}
${[...files, ...extra, ...preloads].join('\n').replace(/\s+/g, ' ')}
<style>${[...iconStyles, ...shared.map((style, at) => `.s${at}{${style.replace(/([:;]) /g, '$1').replace(/;$/, '')}}`)].join('')}</style>
<noscript><style>.topic-open>.recipe-list{display:grid!important}</style></noscript>
</head>
<body class="mc-theme">${SLOT_DRAWINGS}<div id="app">${body}</div></body>
</html>
`;
}
