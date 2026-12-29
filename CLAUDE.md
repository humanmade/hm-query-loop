# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

HM Query Loop is a WordPress plugin that extends the core Query Loop block with advanced controls for managing multiple query loops on a single page. Core features: posts per page override for inherited queries, hide on paginated pages, exclude already displayed posts, multiple post templates per query loop, query ID deduplication, and query presets.

## Development Commands

### Build and Development
- `npm run start` - Start development build with watch mode
- `npm run build` - Create production build (required before testing)
- `npm run lint:js` - Lint JavaScript files
- `npm run lint:css` - Lint CSS/SCSS files
- `npm run format` - Format all files

### Testing
- `npm run test:php` - Run the PHP unit tests (no WordPress or Docker needed)
- `npm run wp-env start` - Start WordPress test environment (ports 8888 dev, 8889 tests)
- `npm run test:e2e` - Run Playwright end-to-end tests
- `npm run test:e2e:debug` - Run tests in debug mode
- `npm run test:e2e:watch` - Run tests in watch mode (reruns on changes)
- `npm run wp-env stop` - Stop WordPress environment

**Important**: Always run `npm run build` before running tests, as tests run against built assets.

## Architecture

### Block Extension Approach
The plugin uses WordPress block filters to extend the `core/query` block without creating a custom block variant. This allows it to work with any Query Loop block while preserving core functionality.

### Context System
The plugin exposes an `hmQueryLoop` context object from `core/query` to `core/post-template`:
```js
// context key: 'hmQueryLoop'
{
  perPage: number | undefined,      // Custom posts per page value
  hideOnPaged: boolean,             // Whether to hide on paginated pages
  excludeDisplayed: boolean,        // Whether to exclude displayed posts
  useElasticPress: boolean,         // Whether to route query through ElasticPress (only shown when EP is active)
  stickyPosts: number[] | undefined // Post IDs pinned to the front, in order
}
```

Context is registered in both JavaScript (via `blocks.registerBlockType` filters in src/index.js) and PHP (via `filter_block_metadata` in hm-query-loop.php).

### Dual Query Modification Strategy

The plugin handles two different query scenarios:

**For Inherited Queries** (uses main WP_Query):
- `pre_render_block` - Captures block attributes, checks pagination visibility, re-runs main query with modified args
- Main query is modified before rendering to apply settings
- Each inherited loop starts from the main query's original args (`get_original_query_args()`), so one loop's settings don't carry over to the next
- `render_block` - Returns empty string if block should be hidden on paginated pages

**For Non-Inherited Queries** (custom WP_Query):
- `query_loop_block_query_vars` filter - Passes block attributes into WP_Query vars
- This filter only fires for non-inherited queries, which is why the dual approach is necessary

### Post Tracking
- `the_posts` filter tracks displayed post IDs across all query loops on a page
- Global `$displayed_post_ids` array accumulates IDs from rendered query loops
- Subsequent query loops with `excludeDisplayed` enabled filter out tracked IDs
- The exclusion set is snapshotted per loop (`$query_loop_exclusion_snapshots`) so every query a loop runs — post templates, pagination, total — excludes the same posts and shares one cache entry

### Deferred Exclusions (`inc/deferred-exclusions.php`)
`post__not_in` puts excluded IDs into the SQL, and `WP_Query` derives its `post-queries` cache key from the SQL, so a loop excluding the post being viewed gets a private cache entry on every URL. For non-inherited queries the plugin instead over-fetches by `count( $exclude )` and drops the posts in PHP on `the_posts` — which core runs *after* writing the result to the object cache, so the shareable superset is what gets cached.

- `plan_query()` (`query_loop_block_query_vars`, priority 999 — after presets) turns recorded exclusions and post-template windows into a fetch plan
- Sources: the `query.excludeCurrent` block attribute (implemented by core only from 7.1 — on 7.0 and earlier this plugin is what makes it do anything), the plugin's `excludeDisplayed`, and the `hm_query_loop_deferred_exclusions` filter
- `bind_context()` (`pre_get_posts`, priority 0) strips the plugin's state from the query vars before the cache key is generated, binding it to the `WP_Query` instance instead. **Any** custom query var reaches the cache key, so nothing this plugin tracks may be left in there
- `filter_posts()` (`the_posts`, priority 9) applies the plan and corrects `found_posts`/`max_num_pages`; it runs before post tracking at priority 10
- Falls back to SQL exclusion when the fetch would exceed `hm_query_loop_max_deferred_fetch` (default 100), when `hm_query_loop_defer_exclusions` is false, or when the query cannot reach `the_posts` (`fields => ids`, `suppress_filters`)
- See `docs/query-caching.md`

### Editor Viewport Placeholder (Lazy Rendering)
`withViewportPlaceholder` HOC (registered last, so it wraps the plugin's other `core/query` enhancements) replaces off-screen Query Loop blocks with a cheap `<Placeholder>` that fires no REST request. Mounting the real block triggers the core preview fetch, so on a page with many query loops this defers those requests until each block scrolls near the viewport. An `IntersectionObserver` — constructed from the target node's own `ownerDocument.defaultView` so it works whether or not the canvas is iframed — swaps in the real block on intersection (with a 300px `rootMargin` preload). Selecting a block (e.g. right after insertion or via List View) renders it immediately, and once rendered a block stays rendered (latched via state) so scrolling away neither discards edits nor refetches.

### Editor Preview Synchronization
`withPostTemplateStyles` HOC injects an inline `<style>` tag that hides posts outside each post template's slice in the editor preview using `nth-of-type` selectors. It accounts for both query-level `perPage` (inherited queries) and post-template-level `perPage` (multiple post templates), plus an offset for preceding templates.

### Editor Preview of Each Loop's Posts (`inc/editor-preview.php`, `inc/template-preview.php`, `src/editor-preview.js`)
Core's Post Template fetches its own posts from the REST API, so on its own a preview can't see what earlier loops showed. Instead:
- `PreviewSync` (a `registerPlugin` component) serializes the post's top-level Query Loops in document order and, debounced, POSTs them to `hm-query-loop/v1/preview` with the post ID. Each loop is reduced first to what picks its posts: `query`, `queryId`, `namespace` (Advanced Query Loop applies its settings by it) and `hmQueryLoop`, plus each Post Template's `hmQueryLoop`. Edits to anything else, such as how posts are displayed, send no request. Superseded requests are aborted
- With "Show template" on (a `core/post-content` block is in the editor), only loops inside the post content are sent; template loops keep core's preview, so the result doesn't depend on the toggle and doesn't overlap with `hm_query_loop_before_editor_preview`
- The endpoint renders each loop with `render_block()` for that post, as a logged-out visitor (so private posts stay out, as for visitors), with Post Template inner blocks stripped (the query still runs; no per-post markup). It reads the posts each loop showed from `$query_loop_used_posts` and returns them per loop, in request order. The user and global post are restored in a `finally`, and `blocks` is capped at `MAX_LOOPS` (50)
- `hm_query_loop_before_editor_preview` fires first, so sites can record posts shown outside the content with `add_displayed_post_ids()`
- `withLoopPreview` (`editor.BlockEdit`, priority 5, so innermost) replaces the Post Template's `query` context with `include` + `orderBy: include` for those posts (at most 100, the REST API's limit). Other HOCs still see the loop's real query
- Results are stored by loop client ID. A loop keeps its last result while a newer request is pending, so loops don't drop back to core's preview (and flicker) between results; a loop with no result yet uses core's preview
- While a change is pending, the loops it may affect are marked as updating (`setUpdating`/`isLoopUpdating`): from the first loop whose request differs from the last preview, that loop, any later loop that changed, and any later loop with `excludeDisplayed`. Set at once (before the debounce), cleared when the result arrives or the request fails. `withUpdatingState` (`editor.BlockListBlock`) adds `is-hm-query-loop-updating` and `aria-busy` to those loops' own block wrappers, without adding an element around them; `src/index.scss` dims the loop and shows a spinner after a short delay. The loop is marked, not its Post Templates, because themes may lay those and their posts out with `display: contents`, which opacity can't dim. The spinner is `::before`: the editor draws a selected block's outline with `::after`
- For a template, the request has the template's slug instead of a post ID, needs `edit_theme_options`, and covers all of the template's top-level loops, including those in template parts. `resolve_template()` works out what to preview it with, and that page's main query is run into both `$wp_query` and `$wp_the_query`, so `is_main_query()` callbacks apply and `pre_render_block` can re-run it for inherited loops. An inherited loop's posts are read from `$wp_query`, not `$query_loop_used_posts`, where inherited loops all share the ID -1
- `get_template_kinds()` lists the kinds of thing a general template is used for (a taxonomy's terms, authors, dates, a post type's archive or posts), and `resolve_kind()` gets the chosen or default one of a kind. Fallback templates (`archive`, `taxonomy`, `single`, `singular`) leave out kinds that have a template of their own, and archives of post types that aren't in the REST API. `index` offers the blog home, then whatever `archive` does. `resolve_specific_template()` handles templates for one thing, and custom templates. To preview another type of template, add its kind to all three, to the endpoint's `preview_as` schema, and to the control
- The response's `post_types` gives the types of an inherited loop's posts, for core's fetch. Core fetches from the first type's route; with several, as in search results, `withLoopPreview` adds `hm_preview_post_types`, and `filter_rest_post_types()` includes the other types in that request. Posts of types not in the REST API are left out, and a loop with only those reports null and keeps core's preview
- `src/template-preview-control.js` chooses what to preview, in the template's settings. It's a separate script because it depends on `wp-editor`, which core warns against loading on the widgets screens, so it's only enqueued in the post and site editors. The choice is kept in the preview store, not saved. It's sent as `preview_as`, a `type` and whatever identifies one of that type, matching the response's `context`
- Inherited loops in a post, and the 404 template, keep core's preview. `hm_query_loop_before_editor_preview` passes a post, and is for recording what a template shows around it, so it doesn't fire for templates, not even for single posts

### Multiple Post Templates
A non-inherited Query Loop can contain multiple `core/post-template` blocks, each showing a different slice of the results:
- `withPostTemplateInspectorControls` HOC adds "Posts per template" to each `core/post-template`'s inspector, clamped to remaining available posts.
- `withQueryLoopContextProvider` HOC wraps `core/query` with a `UsedPostsContext.Provider` so sibling post-template blocks share their `perPage` values.
- Server-side: `filter_query_loop_block_query_vars` records each template's window (start and size) using `$query_loop_post_template_per_pages` (keyed by `queryId`). Every template then issues the loop's own unmodified query and slices its own window out of the results in PHP, so they share one query and one cache entry.

### Query ID Deduplication
WordPress does not deduplicate `queryId` when blocks are copy-pasted, breaking post exclusion and pagination:
- Server-side: `deduplicate_query_ids` (`pre_render_block`, priority 10) generates unique IDs using a static instance counter + post ID and propagates them to child `core/post-template` via a dynamic `render_block_context` filter.
- Editor-side: `withUniqueQueryId` HOC computes the expected ID from post ID + block index and syncs it via `setAttributes`.

### Query Presets System

The plugin provides a PHP API for registering custom query presets that can be selected in the block editor:

**Registration API** (`inc/query-presets.php`):
```php
// Register a custom query preset
\HM\QueryLoop\QueryPresets\register_query_preset(
    'related_articles',           // Unique identifier
    'Related Articles',           // Human-readable label
    function( $query_vars, $context ) {
        // $context includes: post_id, is_rest, block_instance, block (perPage, page)
        // $context['block'] is pagination metadata, NOT the block — the block is
        // $context['block_instance'], e.g. $context['block_instance']?->context['termId'] ?? 0
        // Modify and return $query_vars
        return $query_vars;
    }
);
```

**How it works**:
1. Presets are registered via PHP callbacks that receive query args and context
2. The preset selector appears in the block editor when presets are registered
3. REST API hooks are automatically added for all public post types via `rest_{$post_type}_collection_params` and `rest_{$post_type}_query`
4. Frontend queries are modified via `query_loop_block_query_vars` filter, which puts the `WP_Block` into the context as `block_instance`
5. The selected preset is stored in `query.hmPreset` block attribute

`block_instance` is null on REST. The editor preview queries the collection endpoint and never renders a block, so there is no instance to carry. See `modify_rest_query_for_preset()`. Both paths set the key explicitly, so the context has one shape.

`post_id` comes from `$block->context['postId']` where the block has it, falling back to `get_the_ID()`. The block context is what core resolved for that block; `get_the_ID()` is global loop state, and the two can diverge.

## Key Files

- `hm-query-loop.php` - Main plugin file with all PHP hooks and query modification logic
- `inc/query-presets.php` - Query presets registration API and hooks
- `inc/deferred-exclusions.php` - PHP-side post exclusion and post-template windowing
- `inc/editor-preview.php` - REST endpoint that renders a post's loops and reports the posts each showed
- `inc/template-preview.php` - The same for a template: works out what to preview it with, and runs that page's main query
- `src/editor-preview.js` - Editor store, sync component and Post Template HOC for that preview
- `src/template-preview-control.js` - Control for what a template is previewed with
- `src/template.js` - Which template is being edited
- `docs/query-caching.md` - Why exclusions are applied in PHP, and what is left to do
- `src/index.js` - Block filters for adding inspector controls and editor preview behavior
- `tests/php/deferred-exclusions-test.php` - Unit tests for the exclusion planner
- `tests/php/query-presets-test.php` - Unit tests for the preset callback contract
- `tests/php/editor-preview-test.php` - Unit tests for the editor preview's block stripping and result reading
- `tests/php/template-preview-test.php` - Unit tests for what a template is previewed with
- `tests/e2e/fixtures.js` - Playwright test fixtures for WordPress admin
- `tests/e2e/posts-per-page.spec.js` - E2E tests for posts per page functionality
- `tests/e2e/query-presets.spec.js` - E2E tests for query presets
- `tests/e2e/multiple-post-templates.spec.js` - E2E tests for multiple post templates
- `tests/e2e/unique-query-id.spec.js` - E2E tests for query ID deduplication
- `tests/e2e/exclude-with-post-in.spec.js` - E2E tests for exclusion with post__in queries
- `tests/e2e/viewport-placeholder.spec.js` - E2E tests for lazy viewport placeholder rendering
- `tests/e2e/editor-preview.spec.js` - E2E tests for the editor preview endpoint and each loop's previewed posts (with `tests/mu-plugins/test-editor-preview.php`)
- `tests/e2e/editor-preview-template.spec.js` - E2E tests for the editor preview of templates

## Testing Environment

Tests use `@wordpress/env`, configured in `.wp-env.json`. The environment includes TwentyTwentyFour and TwentyTwentyFive themes, and the Advanced Query Loop plugin. Tests run on port 8889 and use Playwright with `@wordpress/e2e-test-utils-playwright`.

**Upstream versions are pinned deliberately.** Pins are exact tags/releases, never branches: floating refs let an upstream release break CI with no change in this repo, and make re-running an old green commit depend on the day it runs. When bumping a pin, expect to update any test that drives third-party UI.

`.wp-env.json` holds the local development default (current stable core, plus the pinned Advanced Query Loop release). CI overrides only the core axis per matrix lane via the `WP_ENV_CORE` environment variable, which takes precedence over `.wp-env.json` for both the dev and tests environments.

### CI matrix

`.github/workflows/playwright-tests.yml` runs the suite across WordPress versions. Lanes are defined as JSON in the `lanes` job, so a caller can narrow them without duplicating anything:

| Lane | Core | Job | Blocking |
| --- | --- | --- | --- |
| `6.9` | `WordPress/WordPress#6.9.7` | `e2e` | yes |
| `7.0` | `WordPress/WordPress#7.0.4` | `e2e` | yes |
| `7.1` | `WordPress/WordPress#7.1` | `e2e` | yes |
| `nightly` | `WordPress/WordPress#master` | `e2e-experimental` | no |

A failure in the non-blocking `nightly` lane surfaces as a `::warning::` annotation and a job summary. It is early warning of an upstream change, not a defect in the commit under test.

Lanes carry a `comment` flag so `nightly` stays out of the PR thread while the released versions report into it.

Three structural points, each of which fixes a bug that actually happened:

- **Experimental lanes are a separate job, deliberately excluded from the aggregate's `needs`.** When trunk shared the blocking matrix, *any* failure in it — including an infrastructure blip in `wp-env start` — dragged the matrix result down and blocked the PR. Exempting only the test step is not enough; the lane has to be out of the gate entirely.
- **The aggregate job id is `test`.** That is the name branch protection resolves; the per-version lanes publish names (`WP 7.1`) it does not know about. Renaming or removing that job silently strands any required status check.
- **Steps live in a composite action** (`.github/actions/e2e-suite`) shared by both jobs, so the blocking and experimental paths cannot drift. `continue-on-error` is unavailable to composite steps, so the suite records its own `outcome` output and each caller decides whether that is fatal. Artifact names and report tags are per lane, because `upload-artifact@v4` rejects duplicate names.

### Scheduled canary

The scheduled `E2E (latest AQL)` workflow (`.github/workflows/e2e-latest.yml`) reuses the same Playwright job with a single pinned-core lane and Advanced Query Loop un-pinned, so a breaking AQL release shows up on a schedule instead of mid-PR (which is exactly how AQL 5.0.0 broke the suite). Core trunk is not covered there because the `nightly` matrix lane already does it on every push. It never runs on pull requests, so it cannot block a merge; on failure it opens or comments on a single rolling issue.

## Important Implementation Notes

- The plugin modifies queries without creating database entries or custom post types
- All settings are stored as block attributes in post content
- The `$original_paged` global preserves the original pagination state when blocks override it
- Hidden blocks (via `hideOnPaged`) still track their post IDs for exclusion purposes
- The plugin works with both FSE templates and classic posts/pages
