/** Puts a page together from the built app, a copy of what it shows, and the text of the topic. */
import type { Capture } from './capture';
import type { renderText } from './text';
import { KINDS, PICTURE, type TopicPage } from './pages';
import { roundStyle, shareSlotDrawings, shareStyles, SLOT_DRAWINGS } from './trim';

const SITE = 'https://dacurse.github.io/gtnh-recipe-browser/';
const SITE_NAME = 'GTNH Recipe Browser';

const escape = (text: string) =>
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

/** Adds the Details tab and opens it. */
const openText = (html: string, { topic, blip }: ReturnType<typeof renderText>) =>
  html
    .replace(/<section class="([^"]*\bdetail\b)/, '<section class="$1 topic-open')
    .replace(/<nav class="view-tabs.*?<\/nav>/s, (nav) => {
      const tabs = nav
        .replace(/ active(?=[ "])/, '')
        .replace(/data-view=.*?(?=<\/button>)/gs, `$&${blip}`);
      const last = tabs.lastIndexOf(blip) + blip.length + '</button>'.length;
      const details = '<button class="mc-button active" data-view="details">Details</button>';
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

export function renderPage(
  { path, title, topic, structure, content }: TopicPage,
  { html, address, styles, ...icons }: Capture,
  text: ReturnType<typeof renderText>,
  index: string,
): string {
  const url = SITE + path;
  const [group] = path.split('/');
  const image = SITE + (structure?.picture ?? 'assets/gtnh-logo.png');
  const meta = [
    ['property', 'og:type', 'article'],
    ['property', 'og:site_name', SITE_NAME],
    ['property', 'og:title', title],
    ['property', 'og:description', content.summary],
    ['property', 'og:url', url],
    ['property', 'og:image', image],
    ...(structure
      ? [
          ['property', 'og:image:width', String(PICTURE.width)],
          ['property', 'og:image:height', String(PICTURE.height)],
          ['property', 'og:image:alt', content.picture!.alt],
        ]
      : []),
    ['name', 'twitter:card', structure ? 'summary_large_image' : 'summary'],
    ['name', 'app-address', address],
  ].map(([key, name, value]) => `<meta ${key}="${name}" content="${escape(value!)}" />`);
  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      [SITE_NAME, SITE],
      [`${KINDS[topic.group]}s`, `${SITE}${group}/`],
      [topic.name, url],
    ].map(([name, item], at) => ({ '@type': 'ListItem', position: at + 1, name, item })),
  };
  const files = appFiles(index);
  const extra = styles
    .filter((href) => !files.some((file) => file.includes(`"${href}"`)))
    .map((href) => `<link rel="stylesheet" crossorigin href="${href}">`);
  const [sheets, shared] = [[...icons.sheets], [...icons.shared]];
  const topicHtml = shareIconStyles(text.topic, sheets, shared);
  let body = shareStyles(shareSlotDrawings(openText(html, { ...text, topic: topicHtml })), shared);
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
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#17181b" />
<base href="../../" />
<title>${escape(title)} - ${SITE_NAME}</title>
<meta name="description" content="${escape(content.summary)}" />
<link rel="canonical" href="${url}" />
${meta.join('\n')}
<script type="application/ld+json">${JSON.stringify(breadcrumbs).replaceAll('<', '\\u003c')}</script>
${[...files, ...extra].join('\n').replace(/\s+/g, ' ')}
<style>${[...iconStyles, ...shared.map((style, at) => `.s${at}{${style.replace(/([:;]) /g, '$1').replace(/;$/, '')}}`)].join('')}</style>
<noscript><style>.topic-open>.recipe-list{display:grid!important}</style></noscript>
</head>
<body class="mc-theme">${SLOT_DRAWINGS}<div id="app">${body}</div></body>
</html>
`;
}
