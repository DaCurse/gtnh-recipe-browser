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

function noScriptPageLoad(): Plugin {
  let pixelUrl: string | undefined;
  return {
    name: 'noscript-page-load',
    config(config, { command, mode }) {
      if (command !== 'build') return;
      const hostedRelease =
        process.env.GITHUB_REPOSITORY === 'DaCurse/gtnh-recipe-browser' &&
        process.env.GITHUB_REF === 'refs/heads/master';
      const endpoint =
        loadEnv(mode, config.envDir ?? process.cwd()).VITE_FEEDBACK_WORKER_URL ||
        (hostedRelease ? 'https://gtnh-feedback.dacurse.workers.dev' : undefined);
      if (endpoint) {
        const url = new URL(endpoint);
        if (url.protocol !== 'https:' || url.href !== url.origin + '/')
          throw new Error('VITE_FEEDBACK_WORKER_URL must be an HTTPS origin');
        pixelUrl = url.origin + '/pixel.gif';
        return {
          define: { 'import.meta.env.VITE_FEEDBACK_WORKER_URL': JSON.stringify(url.origin) },
        };
      }
    },
    transformIndexHtml() {
      if (!pixelUrl) return;
      return [
        {
          tag: 'noscript',
          injectTo: 'body',
          children: `<img src="${pixelUrl}" alt="" width="1" height="1" hidden crossorigin="anonymous" referrerpolicy="no-referrer">`,
        },
      ];
    },
  };
}

export default defineConfig({
  define: buildDefines,
  base: './',
  // The app uses query parameters on the index document for all navigation.
  appType: 'mpa',
  // Disposable game clients and upstream source trees are tooling inputs, not
  // frontend entry points. Scanning/watching them can stall a local preview.
  optimizeDeps: { entries: ['index.html'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/src/lib/generated/block-colors.json')) return 'block-color-data';
        },
      },
    },
  },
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
  plugins: [
    svelte(),
    startupHtml(),
    noScriptPageLoad(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: null,
      includeAssets: [
        'favicon.ico',
        'assets/machine-ui/*.png',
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
        navigateFallback: 'index.html',
        // App routes use root query parameters. Static documents must reach the server.
        navigateFallbackAllowlist: [/^\/(?:gtnh-recipe-browser\/)?(?:index\.html)?(?:\?.*)?$/],
        importScripts: [`sw-takeover.js?revision=${shellRevision}`],
      },
    }),
  ],
});
