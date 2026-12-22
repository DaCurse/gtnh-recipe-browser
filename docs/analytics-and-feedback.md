# Analytics and feedback

The browser records a fixed allowlist of anonymous usage events and accepts
anonymous feedback, both through PostHog. Both are **opt-in for each
deployment**: the source contains no PostHog project. A build reports only when
its build environment names a project and the site it is published at, and the
running page only reports while it is served from that site. Forks, previews and
local builds without these settings send nothing to any PostHog endpoint.

## Settings

Vite reads these at build time from the environment or an untracked `.env` file.

| Variable                   | Required | Meaning                                                                                                                                                                |
| -------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_POSTHOG_TOKEN`       | yes      | The PostHog project token (`phc_...`). It is public by design: it identifies the project, it does not grant read access.                                               |
| `VITE_SITE_URL`            | yes      | The URL the site is published at, ending in `/`, for example `https://dacurse.github.io/gtnh-recipe-browser/`. Pages served from any other origin or path stay silent. |
| `VITE_POSTHOG_HOST`        | no       | The capture host. Defaults to `https://us.i.posthog.com`; use `https://eu.i.posthog.com` for an EU project.                                                            |
| `VITE_FEEDBACK_WORKER_URL` | no       | The HTTPS origin of a deployed [feedback worker](#feedback-worker). Without it, feedback goes directly to PostHog.                                                     |

Setting only some of the required values fails the build, so a release cannot
ship with reporting half-configured. Leaving all of them unset builds with
analytics and feedback disabled: the Feedback button and invitation are hidden.

## What every path checks

`src/lib/deployment.ts` holds the single check, `reportingConfig()`. It returns
the project settings only in a production build whose required settings are
present and whose current page lies under `VITE_SITE_URL`. Every path that can
reach PostHog goes through it:

- `initializeAnalytics` and `trackEvent` (SDK start-up, queued events, the
  ingestion reachability probe and the worker `/visit` fallback). Analytics
  additionally stops for Do Not Track and Global Privacy Control.
- `sendSubmission`, for both the worker and the direct PostHog submission.
- The feedback outbox, which never schedules or flushes deliveries when the
  check fails. Anything already queued stays on the device.
- The Feedback button and invitation, which only appear where feedback can be
  delivered. Local development (`npm run dev`) shows them so the UI can be
  worked on, but nothing is sent.

The search worker and service worker make no PostHog requests.
`tests/reporting-isolation.test.ts` exercises all of these paths for the
official deployment, an unconfigured fork, an official build copied to another
site, another project on the official origin, a fork with its own project, and
local development. It also fails if a `phc_` token appears in `src/`.

## Privacy

Analytics events carry no free text other than normalised search terms, no
NBT contents, no URL fragments and no person profiles. `item_viewed` names the
item by its name and dataset ID; page URLs are sent without either. Feedback messages are
sent only as `feedback_submitted` events, never as analytics properties, with
GeoIP disabled and a random per-message ID. The outbox retries failed
submissions with the same ID, so a retry never creates a duplicate.

## Official deployment

The `Publish GitHub Pages` workflow passes repository variables to the build.
The official repository sets these Actions variables (Settings > Secrets and
variables > Actions > Variables):

| Variable                   | Value                                            |
| -------------------------- | ------------------------------------------------ |
| `VITE_POSTHOG_TOKEN`       | the PostHog project token for project 701696     |
| `VITE_SITE_URL`            | `https://dacurse.github.io/gtnh-recipe-browser/` |
| `VITE_FEEDBACK_WORKER_URL` | `https://gtnh-feedback.dacurse.workers.dev`      |
| `VITE_POSTHOG_HOST`        | leave unset (the project is on US Cloud)         |

These are variables, not secrets: the token ends up in the public bundle anyway.

## Setting up a fork

A fork needs no source changes:

1. Create a PostHog project and copy its project token.
2. In the fork's repository, add the Actions variables `VITE_POSTHOG_TOKEN` and
   `VITE_SITE_URL` (your Pages URL, for example
   `https://you.github.io/gtnh-recipe-browser/`), plus `VITE_POSTHOG_HOST` for
   an EU project.
3. Optionally deploy your own feedback worker and set `VITE_FEEDBACK_WORKER_URL`.
4. Run the `Publish GitHub Pages` workflow.

Other hosts work the same way: set the variables in the build environment.

## Feedback worker

`tools/feedback-worker/` is a Cloudflare Worker that forwards feedback to
PostHog so the browser does not depend on reaching PostHog directly, and records
a property-free visit when the browser cannot reach the ingestion host. It only
accepts requests whose `Origin` is its `SITE_ORIGIN`, and it keeps the project
token as a Worker secret. To deploy one for a fork, from `tools/feedback-worker/`:

```sh
npx wrangler secret put POSTHOG_PROJECT_TOKEN
npx wrangler deploy --var SITE_ORIGIN:https://you.github.io
```

Add `--var POSTHOG_HOST:https://eu.i.posthog.com` for an EU project, and change
`name` and the rate-limit `namespace_id` values in `wrangler.toml` if they clash
with your Cloudflare account.

## Testing a configured build locally

The browser checks `tests/browser/analytics.mjs` and `tests/browser/feedback.mjs`
need a build that reports. `analytics.mjs` serves the app under the official URL,
so build it with the official `VITE_SITE_URL`. `feedback.mjs` loads the app
directly, so build with `VITE_SITE_URL` set to the local preview URL, for example
`http://localhost:4173/` (plain HTTP is accepted only for local hosts), and any
`phc_` token: the checks intercept every PostHog request.
