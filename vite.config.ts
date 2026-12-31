import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, defineConfig, loadEnv, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';

// One token identifies the shell and worker, including changes to either side.
function shellSources(directory: string): string {
  return readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) =>
      entry.isDirectory()
        ? shellSources(`${directory}/${entry.name}`)
        : readFileSync(`${directory}/${entry.name}`, 'utf8'),
    )
    .join('');
}
const buildDate = new Date().toISOString().slice(0, 10);
const shellRevision = createHash('sha256')
  .update(shellSources('src'))
  .update(readFileSync('vite.config.ts'))
  .update(readFileSync('public/sw-takeover.js'))
  .update(buildDate)
  .digest('hex')
  .slice(0, 16);
const buildDefines = {
  __SHELL_REVISION__: JSON.stringify(shellRevision),
  __BUILD_DATE__: JSON.stringify(buildDate),
};

function startupHtml(): Plugin {
  let cached: string | undefined;
  return {
    name: 'startup-html',
    async transformIndexHtml(html) {
      if (cached)
        return html.replace(
          /<!--startup-shell-->[\s\S]*?<!--\/startup-shell-->/,
          `<!--startup-shell-->${cached}<!--/startup-shell-->`,
        );
      const server = await createServer({
        configFile: false,
        base: './',
        define: buildDefines,
        cacheDir: '.export-work/startup-vite',
        server: {
          middlewareMode: true,
          hmr: { host: '127.0.0.1', port: 20000 + Math.floor(Math.random() * 30000) },
          watch: null,
        },
        plugins: [svelte()],
        optimizeDeps: { noDiscovery: true },
        appType: 'custom',
      });
      try {
        const module = await server.ssrLoadModule('/tools/startup-shell.ts');
        cached = module.startupShell();
        return html.replace(
          /<!--startup-shell-->[\s\S]*?<!--\/startup-shell-->/,
          `<!--startup-shell-->${cached}<!--/startup-shell-->`,
        );
      } finally {
        await server.close();
      }
    },
  };
}

/**
 * Analytics and feedback are opt-in per deployment through VITE_POSTHOG_TOKEN and
 * VITE_SITE_URL (see docs/analytics-and-feedback.md). Reject partial or malformed
 * settings so a release cannot silently ship with reporting misconfigured.
 */
function reportingSettings(): Plugin {
  return {
    name: 'reporting-settings',
    config(config, { command, mode }) {
      if (command !== 'build') return;
      const env = loadEnv(mode, config.envDir ?? process.cwd());
      const value = (name: string) => env[name]?.trim() || undefined;
      const token = value('VITE_POSTHOG_TOKEN');
      const site = value('VITE_SITE_URL');
      const host = value('VITE_POSTHOG_HOST');
      const worker = value('VITE_FEEDBACK_WORKER_URL');
      if (!token && !site && !host && !worker) return;
      if (!token || !site)
        throw new Error('Set both VITE_POSTHOG_TOKEN and VITE_SITE_URL to enable reporting');
      if (!/^phc_\w+$/.test(token))
        throw new Error('VITE_POSTHOG_TOKEN must be a PostHog project token (phc_...)');
      const siteUrl = new URL(site);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(siteUrl.hostname);
      if (
        (siteUrl.protocol !== 'https:' && !(local && siteUrl.protocol === 'http:')) ||
        siteUrl.search ||
        siteUrl.hash ||
        !siteUrl.pathname.endsWith('/')
      )
        throw new Error('VITE_SITE_URL must be the HTTPS URL of the site, ending in /');
      for (const [name, endpoint] of [
        ['VITE_POSTHOG_HOST', host],
        ['VITE_FEEDBACK_WORKER_URL', worker],
      ] as const) {
        if (!endpoint) continue;
        const url = new URL(endpoint);
        if (url.protocol !== 'https:' || url.href !== url.origin + '/')
          throw new Error(`${name} must be an HTTPS origin`);
      }
      // Only a deployment that reports has a script for the glossary, which works without any.
      if (config.build?.rollupOptions?.input) return;
      return {
        build: { rollupOptions: { input: { index: 'index.html', glossary: 'src/glossary.ts' } } },
      };
    },
  };
}

export default defineConfig(({ mode }) => ({
  define: buildDefines,
  base: './',
  // The app uses query parameters on the index document for all navigation.
  appType: 'mpa',
  // Disposable game clients and upstream source trees are tooling inputs, not
  // frontend entry points. Scanning/watching them can stall a local preview.
  optimizeDeps: { entries: ['index.html'] },
  server: {
    watch: {
      ignored: [
        '**/.export-work/**',
        '**/.pack-output/**',
        '**/gtnh@ShadowTheAge/**',
        '**/nesql-exporter@ShadowTheAge/**',
      ],
    },
  },
  // Workers load the reader of the dataset's format when they need it.
  worker: { format: 'es' },
  plugins: [
    svelte(),
    startupHtml(),
    reportingSettings(),
    VitePWA({
      // The export's page comparison never goes offline, and its size limit is for visitors.
      disable: mode === 'browser-check',
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: [
        'favicon.ico',
        'assets/machine-ui/*.png',
        'assets/navigation/*.png',
        'assets/item-filter/*.png',
        'assets/stone-background.png',
        'assets/gtnh-logo.png',
        'assets/gtnh-logo-header.webp',
        'assets/gtnh-logo-192.png',
      ],
      manifest: {
        name: 'GTNH Recipe Browser',
        short_name: 'GTNH Recipes',
        description: 'A fast, offline-friendly GTNH recipe browser',
        theme_color: '#17181b',
        background_color: '#111214',
        display: 'standalone',
        start_url: './',
        icons: [
          {
            src: 'assets/gtnh-logo-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'assets/gtnh-logo.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        clientsClaim: false,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,otf,woff2}'],
        // Its pages are not available offline either.
        globIgnores: ['assets/glossary-*.js'],
        navigateFallback: 'index.html',
        // App routes use root query parameters. Static documents must reach the server.
        navigateFallbackAllowlist: [/^\/(?:gtnh-recipe-browser\/)?(?:index\.html)?(?:\?.*)?$/],
        importScripts: [`sw-takeover.js?revision=${shellRevision}`],
      },
    }),
  ],
}));
