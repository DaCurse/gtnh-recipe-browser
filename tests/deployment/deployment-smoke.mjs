import { createHash } from 'node:crypto';

const baseUrl = process.argv[2];
if (!baseUrl) {
  throw new Error(
    'Usage: node tests/deployment/deployment-smoke.mjs <deployed-base-url> ' +
      '[--dataset <relative-description-url>] [--all-assets] [--require-special]',
  );
}
const datasetArgument = process.argv.indexOf('--dataset');
const directDataset = datasetArgument >= 0 ? process.argv[datasetArgument + 1] : undefined;
if (datasetArgument >= 0 && !directDataset) throw new Error('--dataset requires a URL');
const verifyAllAssets = process.argv.includes('--all-assets');
const requireSpecial = process.argv.includes('--require-special') || !directDataset;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

async function fetchOk(url, label, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { redirect: 'follow', headers });
    if (response.ok) return response;
    if (attempt === 3 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`${label}: ${response.status} ${response.statusText} (${url})`);
    }
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
  }
}

async function fetchJson(url, label) {
  return fetchOk(url, label).then((response) => response.json());
}

/** Reads a file, or the part of it that a visitor would ask for. */
async function verifyAsset({ url, offset, bytes: length, sha256 }, label) {
  const headers = offset === undefined ? {} : { Range: `bytes=${offset}-${offset + length - 1}` };
  const response = await fetchOk(url, label, headers);
  if (offset !== undefined && response.status !== 206)
    throw new Error(`${label}: the server does not support byte ranges`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== length) {
    throw new Error(`${label}: expected ${length} bytes, received ${bytes.byteLength}`);
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== sha256) {
    throw new Error(`${label}: SHA-256 mismatch (${digest})`);
  }
  console.log(`Verified ${label}: ${bytes.byteLength.toLocaleString('en-US')} bytes`);
}

const size = (value) => Number.isSafeInteger(value) && value >= 0;
const hash = (value) => typeof value === 'string' && SHA256_PATTERN.test(value);

/** Every part and icon sheet of a dataset, with full addresses. */
function datasetAssets(dataset, datasetUrl) {
  const { storeVersion, manifest, files, parts, sheets } = dataset;
  if (storeVersion !== 1 || typeof manifest?.datasetId !== 'string' || !parts?.length)
    throw new Error('dataset: identity or format mismatch');
  const assets = [
    ...parts.map(({ key, file, offset, length, sha256 }) => ({
      id: key || `base ${sha256.slice(0, 8)}`,
      url: new URL(files[file].name, datasetUrl),
      offset,
      bytes: length,
      sha256,
    })),
    ...sheets.map(({ first, bytes, sha256 }) => ({
      id: `icons ${first}`,
      url: new URL(`icons/${sha256}.webp`, datasetUrl),
      bytes,
      sha256,
    })),
  ];
  for (const { id, offset = 0, bytes, sha256 } of assets)
    if (!size(offset) || !size(bytes) || !hash(sha256))
      throw new Error(`dataset: invalid part ${id}`);
  return assets;
}

const appUrl = new URL('./', baseUrl);
const html = await fetchOk(appUrl, 'application shell').then((response) => response.text());
if (!html.includes('GTNH Recipe Browser')) {
  throw new Error('application shell: expected title was not found');
}

/** The sitemap, a list of topics and some topics from all over it. */
async function verifyTopicPages() {
  const sitemap = await fetchOk(new URL('sitemap.xml', appUrl), 'sitemap').then((response) =>
    response.text(),
  );
  const [site, ...urls] = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map(([, url]) => url);
  const topics = urls
    .map((url) => url.slice(site.length))
    .filter((path) => /^(?!glossary\/)[^/]+\/[^/]+\/$/.test(path));
  if (!topics.length) throw new Error('sitemap: no topic pages');
  const chosen = Array.from({ length: 5 }, (_, at) =>
    topics.at(Math.round((at * (topics.length - 1)) / 4)),
  );
  for (const path of chosen) {
    const page = await fetchOk(new URL(path, appUrl), path).then((response) => response.text());
    if (!page.includes('class="topic-text"') || !page.includes(`${path}" />`))
      throw new Error(`${path}: not the page of a topic`);
    const script = /<script type="module"[^>]*src="([^"]*)"/.exec(page)?.[1];
    if (!script) throw new Error(`${path}: does not start the app`);
    await (await fetchOk(new URL(script, appUrl), 'script of the app')).body?.cancel();
  }
  console.log(`Verified ${chosen.length} of ${topics.length} topic pages`);
}
if (!directDataset) await verifyTopicPages();

let expectedDatasetId;
let datasetUrl;
if (directDataset) {
  datasetUrl = new URL(directDataset, appUrl);
} else {
  const versionsUrl = new URL('versions-v8.json', appUrl);
  const versionIndex = await fetchJson(versionsUrl, 'version index');
  if (
    versionIndex.schemaVersion !== 1 ||
    !Array.isArray(versionIndex.versions) ||
    !versionIndex.versions[0]
  ) {
    throw new Error('version index: no supported dataset is published');
  }
  const version = versionIndex.versions[0];
  expectedDatasetId = version.datasetId;
  datasetUrl = new URL(version.packManifestUrl, versionsUrl);
}
const dataset = await fetchJson(datasetUrl, 'dataset');
const all = datasetAssets(dataset, datasetUrl);
if (expectedDatasetId && dataset.manifest.datasetId !== expectedDatasetId)
  throw new Error('dataset: another dataset than the version index lists');
if (requireSpecial && !(dataset.manifest.totals?.specialRecords > 0))
  throw new Error('dataset: deployed default is not a verified special-data release');

const assets = verifyAllAssets
  ? all
  : ['start', /^icons /].map((id) => all.find((asset) => asset.id.match(id)));
let nextAsset = 0;
async function verifyNextAsset() {
  while (nextAsset < assets.length) {
    const asset = assets[nextAsset++];
    if (!asset) throw new Error('dataset: the start data or icons are missing');
    await verifyAsset(asset, asset.id);
  }
}
await Promise.all(Array.from({ length: Math.min(6, assets.length) }, () => verifyNextAsset()));

console.log(`Deployment smoke test passed: ${appUrl} (${assets.length} assets)`);
