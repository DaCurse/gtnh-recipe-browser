/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare const __SHELL_REVISION__: string;
declare const __BUILD_DATE__: string;

// Deployment-specific reporting settings. See docs/analytics-and-feedback.md.
interface ImportMetaEnv {
  readonly VITE_POSTHOG_TOKEN?: string;
  readonly VITE_POSTHOG_HOST?: string;
  readonly VITE_SITE_URL?: string;
  readonly VITE_FEEDBACK_WORKER_URL?: string;
}
