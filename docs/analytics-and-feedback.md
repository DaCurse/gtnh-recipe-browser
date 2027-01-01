# Analytics and feedback

The site sends a fixed list of anonymous usage events and the feedback people write to PostHog.

**Both are off by default.** A build reports when it is given a project and the site's address, and is served from that
address. Forks, previews and local builds stay silent.

## Settings

Vite reads these at build time, from the environment or an untracked `.env` file.

| Variable                   | Required | Meaning                                                                                                |
| -------------------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `VITE_POSTHOG_TOKEN`       | yes      | The project token (`phc_...`). It is public by design: it only names the project.                      |
| `VITE_SITE_URL`            | yes      | The site's address, ending in `/`. Pages served from anywhere else stay silent.                        |
| `VITE_POSTHOG_HOST`        | no       | `https://us.i.posthog.com` by default. Use `https://eu.i.posthog.com` for an EU project.               |
| `VITE_FEEDBACK_WORKER_URL` | no       | HTTPS address of a [feedback worker](#feedback-worker). Without it, feedback goes straight to PostHog. |

- With only some of the required values, the build fails.
- With none, analytics are off and the Feedback button and invitation are hidden.

## Set up a fork

1. Create a PostHog project and copy its token.
2. In the fork, open Settings > Secrets and variables > Actions > Variables. Add `VITE_POSTHOG_TOKEN` and
   `VITE_SITE_URL`, for example `https://you.github.io/gtnh-recipe-browser/`. Add `VITE_POSTHOG_HOST` for an EU project.
3. If you want, deploy a feedback worker and set `VITE_FEEDBACK_WORKER_URL`.
4. Run the `Publish GitHub Pages` workflow.

On other hosts, set the same variables in the build environment.

The official repository's variables:

| Variable                   | Value                                            |
| -------------------------- | ------------------------------------------------ |
| `VITE_POSTHOG_TOKEN`       | The token of PostHog project 701696              |
| `VITE_SITE_URL`            | `https://dacurse.github.io/gtnh-recipe-browser/` |
| `VITE_FEEDBACK_WORKER_URL` | `https://gtnh-feedback.dacurse.workers.dev`      |
| `VITE_POSTHOG_HOST`        | Not set (US Cloud)                               |

## Privacy

- The only free text in events is cleaned-up search terms and the messages of errors. NBT, URL fragments and person
  profiles are left out.
- Events about a failure have the error's name and message. `errorDetail` replaces addresses, item IDs and hashes in it.
  When the 3D view can't start, the message is the browser's reason, which can name the graphics card.
- `item_viewed` names the item and its dataset ID. Page addresses leave both out.
- On [topic pages and in the glossary](#topic-pages-and-the-glossary), page views have the group, such as `materials`.
  Page addresses leave the group and the topic out.
- Feedback is sent only as `feedback_submitted`, without GeoIP and with a random ID per message. A retry uses the same
  ID, so it counts once.
- Analytics also stop for Do Not Track and Global Privacy Control.

## Topic pages and the glossary

[These pages](topic-pages.md) come without the app. The app reports the view of a topic page once it starts. The
glossary and the pages of removed topics have a script of their own, `src/glossary.ts`, which only reports the view. They
work the same without it, and only a build with reporting settings has it.

`$pageview` has these properties:

| Property      | Where               | Meaning                                                                          |
| ------------- | ------------------- | -------------------------------------------------------------------------------- |
| `screen`      | Every page          | `glossary` or `removed_topic` on pages without the app                           |
| `topic_group` | The page itself     | The group of the topic page or glossary list. The start of the glossary has none |
| `from_page`   | The next page view  | `glossary` or `topic`: the page that the visitor came from                       |
| `from_group`  | Next to `from_page` | The group of that page                                                           |

- **Way into the app:** page views with `from_page`, without `topic_group`, and with a `screen` of the app. On a topic page,
  that is the first thing the visitor opens after the page itself.
- **Source:** `$referring_domain` and the `utm_` properties. PostHog keeps those of the first page for the whole session, so
  what a visitor does in the app counts for the search that led to the glossary.
- `from_page` comes from the browser's referrer, so nothing has to be sent while a page closes. A reload, Back and pages that only
  forward don't have it.

## Events that count once

The app looks for new data every 15 minutes and whenever the visitor returns to the page. Report what a visitor sees or
does, not that a check found it again:

- `renewal_notice_shown` counts once for each notice in an open page, and again on the next visit if it wasn't confirmed.
- `offline_download_finished` reports a replacement that fails (`trigger: renewal`) once for each open page, although it is tried
  again.
- The worker's `/visit` counts once for each browser tab.

Until December 2026, the first two counted every check.

## How sending is guarded

`reportingConfig()` in `src/lib/deployment.ts` is the only check. It returns the settings only in a production build
that has them, on a page under `VITE_SITE_URL`. Everything that can reach PostHog asks it first:

- `initializeAnalytics` and `trackEvent`, in the app and in the glossary, with the SDK, queued events, the check whether PostHog is reachable, and the
  worker's `/visit`
- `sendSubmission`, to the worker or to PostHog
- The feedback outbox. What is already queued stays on the device
- The Feedback button and invitation. `npm run dev` shows them for UI work and sends nothing

`tests/reporting-isolation.test.ts` covers the official site, forks with and without a project, a copied build, another
project on the official address, and local development. It also fails when a `phc_` token appears in `src/`.

## Recipe Finder and Recipe Chain

| Event                       | Tells                                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `finder_ingredient_added`   | What was added, for which `side` (`inputs`, `outputs` or `through`), and `added_by` what: `picker`, `drag` or `menu` |
| `chain_example_opened`      | Which example was clicked                                                                                            |
| `chain_search_completed`    | What was asked and what came out, also if that is nothing                                                            |
| `chain_source_selected`     | Which starting point replaced the suggested one, from the `ways` or the `sources` of one                             |
| `chain_route_viewed`        | Which route or variation was opened                                                                                  |
| `chain_machine_switched`    | Which machine a step was switched from and to                                                                        |
| `chain_ingredient_followed` | Which ingredient under Also needs someone went on with, by which `button`: `routes` or `through`                     |
| `chain_more_requested`      | That more routes were wanted, and how many there were                                                                |
| `finder_machine_selected`   | Which machine the matches were narrowed to                                                                           |
| `finder_choice_picked`      | Which recipe of a machine was picked, and what sets it apart (`row`: `choices`, `swaps` or `batches`)                |
| `finder_search_failed`      | What failed in which `mode` and `stage`: `load` (the recipes for chains), `sources`, `search`, `route` or `machine`  |

`chain_search_completed` has these properties that need explaining:

- `method_count` is the number of routes on the page. `route_count` also counts their variations.
- `start_name`, `way_number` and `source_number` are there without an input. `start_picked` is `false` for the start that
  the page suggests. Without any start, `found_in_world` tells whether the output is simply found.
- `duration_ms` is what the person waited, with the search for starting points. `load_ms` comes on top: the recipes load
  once, before the first search.
- `expanded` marks a search for more routes. Its counts include the routes from before.
- `guide` is `finder` for the example that the tutorial opens. Leave these out when counting what people look for.

## Feedback worker

`tools/feedback-worker/` is a Cloudflare Worker for browsers that can't reach PostHog. It passes on feedback and records
a bare visit. It accepts requests from its `SITE_ORIGIN` and keeps the token as a secret.

To deploy one, run in that folder:

```sh
npx wrangler secret put POSTHOG_PROJECT_TOKEN
npx wrangler deploy --var SITE_ORIGIN:https://you.github.io
```

- Add `--var POSTHOG_HOST:https://eu.i.posthog.com` for an EU project.
- If `name` or a rate limit's `namespace_id` clashes in your Cloudflare account, change it in `wrangler.toml`.

## Test it locally

`npm run test:browser -- analytics feature-analytics finder-analytics topic-analytics feedback` builds the app with made-up settings and opens it at the official address
from local files. It intercepts every request to PostHog and the worker.
