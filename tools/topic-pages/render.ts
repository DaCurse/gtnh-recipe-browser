/** Puts a page together from the built app, a copy of what it shows, and the text of the topic. */
import type { Capture } from './capture';
import { KINDS, PICTURE, type TopicPage } from './pages';

const SITE = 'https://dacurse.github.io/gtnh-recipe-browser/';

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

export function renderPage(
  { path, title, topic, structure, content }: TopicPage,
  { html, address, styles, sheets, shared }: Capture,
  text: { intro: string; details: string; loadingItems: string },
  index: string,
): string {
  const url = SITE + path;
  const [group] = path.split('/');
  const image = SITE + (structure?.picture ?? 'assets/gtnh-logo.png');
  const picture = `The finished ${structure?.name} multiblock`;
  const meta = [
    ['property', 'og:type', 'article'],
    ['property', 'og:site_name', 'GTNH Recipe Browser'],
    ['property', 'og:title', title],
    ['property', 'og:description', content.summary],
    ['property', 'og:url', url],
    ['property', 'og:image', image],
    ...(structure
      ? [
          ['property', 'og:image:width', String(PICTURE.width)],
          ['property', 'og:image:height', String(PICTURE.height)],
          ['property', 'og:image:alt', picture],
        ]
      : []),
    ['name', 'twitter:card', structure ? 'summary_large_image' : 'summary'],
    ['name', 'app-address', address],
  ].map(([key, name, value]) => `<meta ${key}="${name}" content="${escape(value!)}" />`);
  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      ['GTNH Recipe Browser', SITE],
      [`${KINDS[topic.group]}s`, `${SITE}${group}/`],
      [topic.name, url],
    ].map(([name, item], at) => ({ '@type': 'ListItem', position: at + 1, name, item })),
  };
  const files = appFiles(index);
  const extra = styles
    .filter((href) => !files.some((file) => file.includes(`"${href}"`)))
    .map((href) => `<link rel="stylesheet" crossorigin href="${href}">`);
  const icons = sheets.map(
    (sheet, at) => `.i${at}{background-image:url(./store/icons/${sheet}.webp)}`,
  );

  let body = html;
  const part = (name: string, inner: string) =>
    `<div class="topic-part" data-topic="${name}">${inner}</div>`;
  body = insert(body, /<nav class="view-tabs/, part('intro', text.intro));
  body = insert(body, /<\/section><\/main>/, part('details', text.details));
  body = insert(body, /<main/, '<div class="topic-progress"></div>');
  body = body.replace(/(<div class="item-grid[^>]*>)/, `$1${text.loadingItems}`);
  if (structure)
    body = body.replace(
      /<canvas.*?<\/canvas>/s,
      `<div class="topic-scene"><img src="./${structure.picture}" width="${PICTURE.width}" height="${PICTURE.height}" alt="${escape(picture)}" /></div>`,
    );
  if (body.includes('<canvas') || (topic.group === 'multiblocks' && !body.includes('topic-scene')))
    throw new Error(`${path} has a 3D view without a picture, or the other way around`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#17181b" />
<base href="../../" />
<title>${escape(title)}</title>
<meta name="description" content="${escape(content.summary)}" />
<link rel="canonical" href="${url}" />
${meta.join('\n')}
<script type="application/ld+json">${JSON.stringify(breadcrumbs).replaceAll('<', '\\u003c')}</script>
${[...files, ...extra].join('\n').replace(/\s+/g, ' ')}
<style>${[...icons, ...shared.map((style, at) => `.s${at}{${style.replace(/([:;]) /g, '$1')}}`)].join('')}</style>
<noscript><style>.topic-part{display:block!important}</style></noscript>
</head>
<body class="mc-theme"><div id="app">${body}</div></body>
</html>
`;
}
