const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';

export interface ReportingConfig {
  token: string;
  host: string;
  workerUrl?: string;
}

/**
 * Analytics and feedback are opt-in per deployment. A production build reports only when
 * its build environment named a PostHog project and the site URL it is published at, and
 * only while it runs under that URL. Forks, previews and local builds without these values
 * send nothing, so they can never report into another deployment's project.
 */
export function reportingConfig(): ReportingConfig | undefined {
  const env = import.meta.env;
  const token = env.VITE_POSTHOG_TOKEN?.trim();
  const siteUrl = env.VITE_SITE_URL?.trim();
  if (!env.PROD || !token || !siteUrl || typeof location === 'undefined') return;
  let site: URL;
  try {
    site = new URL(siteUrl);
  } catch {
    return;
  }
  const path = site.pathname.endsWith('/') ? site.pathname : site.pathname + '/';
  if (location.origin !== site.origin || !location.pathname.startsWith(path)) return;
  const workerUrl = env.VITE_FEEDBACK_WORKER_URL?.trim().replace(/\/$/, '');
  return {
    token,
    host: env.VITE_POSTHOG_HOST?.trim().replace(/\/$/, '') || DEFAULT_POSTHOG_HOST,
    ...(workerUrl && { workerUrl }),
  };
}

/** Feedback UI appears where feedback can be delivered, and in development, where it is never sent. */
export function feedbackAvailable(): boolean {
  return import.meta.env.DEV || reportingConfig() !== undefined;
}
