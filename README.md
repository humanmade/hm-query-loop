# HM Query Loop

A WordPress plugin that extends the core Query Loop block with advanced controls for managing multiple query loops on a single page.

## Features

### 1. Posts Per Page Override for Inherited Queries

When a Query Loop block is set to "Inherit query from template", you can now override the number of posts to display. This is useful when you want to show a different number of posts than the main query. Leave the field empty to use the default number of posts.

**Editor Preview**: The posts per page override is reflected in the editor preview, making it easier to see how your content will appear without needing to preview or publish the page.

### 2. Hide on Paginated Pages

Toggle whether the query loop should be hidden when viewing page 2 or higher (when the `paged` query var is greater than 1). This is useful for creating layouts where different query loops appear on the first page vs subsequent pages.

### 3. Exclude Already Displayed Posts

Enable this option to automatically exclude posts that have been displayed by previous query loops on the same page. This ensures no duplicate posts appear when you have multiple query loops with different layouts.

**Important:** The exclusion applies to all query loops rendered before the current one, regardless of whether they were visible (e.g., hidden due to pagination settings).

For query loops that do not inherit the main query, the exclusion is applied in PHP rather than through `post__not_in`, so that loops on different URLs can share one cached result set. See [Query caching](docs/query-caching.md).

**Editor Preview**: In the post editor, the page's query loops are rendered on the server in order, as on the front end, and each loop previews exactly the posts it would show. Exclusions, presets and pinned posts all appear in the preview. Inherited loops in a post keep core's preview.

The loops of an archive template, inherited ones included, are previewed the same way in the site editor. A template for one archive, such as `category-news`, is previewed with that archive. One used for several, such as `category`, is previewed with the term with the most posts, and **Template preview** in a Query Loop's settings chooses another. The choice isn't saved. Search, date, author and single templates keep core's preview, and so does an inherited loop showing more than one post type.

In a post, only the post's own loops are previewed this way. With "Show template" on, loops in the template keep core's preview, and the post's loops preview the same posts whether the template is shown or not.

If a template shows posts outside the post content that the loops should exclude, record them with `add_displayed_post_ids()` on the `hm_query_loop_before_editor_preview` action too, so the preview leaves them out:

```php
add_action( 'hm_query_loop_before_editor_preview', function ( WP_Post $post ) {
    if ( (int) get_option( 'page_on_front' ) === $post->ID ) {
        \HM\QueryLoop\add_displayed_post_ids( get_featured_sidebar_post_ids() );
    }
} );
```

### 4. Multiple Post Templates

A single Query Loop block (non-inherited) can contain multiple `core/post-template` blocks, each showing a different slice of the query results. Each Post Template block gets a "Posts per template" setting in its inspector controls to control how many posts it shows.

All the templates in a loop run the same query and take their own window out of the results, so however many templates a loop has, it costs one database query.

### 5. Query ID Deduplication

The plugin automatically assigns unique query IDs when blocks are copy-pasted or when a page renders the same template multiple times, preventing broken post exclusion and pagination.

### 6. Query Presets

Register custom query configurations in PHP that can be selected from a dropdown in the block editor. This allows developers to create reusable, dynamic queries (like "Related Articles" or "Trending Posts") that content editors can easily apply to any Query Loop block.

**Key Benefits:**
- Define complex query logic in PHP while keeping the editor interface simple
- Queries work in both the editor preview and on the frontend
- Automatically hooks into all public post types via the REST API

### 7. Cache-friendly Exclusion

Excluding posts with `post__not_in` gives every URL its own `WP_Query` cache entry, because the excluded IDs end up in the SQL the cache key is built from. For non-inherited query loops this plugin fetches a few extra posts instead and drops the unwanted ones in PHP, so "the latest 5 posts, excluding this one" is one cached query shared by every post on the site rather than one per post.

This applies to the plugin's own exclusion setting, to the `excludeCurrent` block attribute, and to anything added through the `hm_query_loop_deferred_exclusions` filter. Note that WordPress 7.0 and earlier ignore `excludeCurrent` entirely (core gained it in 7.1), so on those versions this plugin implements the setting rather than merely making it cacheable. See [Query caching](docs/query-caching.md) for the details and the trade-offs.

### 8. Sticky Posts

Pin a hand-picked, ordered set of posts to the front of a query loop. Selected posts render first, in the order chosen in the editor; everything else follows in whatever order the block's own settings produce.

This is an *ordering* feature, not a filter. A post the query would not return anyway — wrong post type, excluded by a taxonomy filter, not published — is **not** pulled in by pinning it. "Which posts appear" stays the job of the query settings; this only decides what order they appear in.

The ordering is applied in SQL via `posts_orderby` rather than by re-sorting results afterwards, so it composes correctly with `posts_per_page` and pagination: pinned posts lead the whole result set, not merely the page being rendered.

**Known limitation:** Elasticsearch bypasses `posts_orderby`. A loop routed through ElasticPress (including via this plugin's own ElasticPress toggle) ignores pinning.

## Installation

1. Upload the plugin to your `/wp-content/plugins/` directory
2. Run `npm install` in the plugin directory
3. Run `npm run build` to compile the assets
4. Activate the plugin through the 'Plugins' menu in WordPress

## Development

### Build Commands

- `npm run start` - Start the development build with watch mode
- `npm run build` - Create a production build
- `npm run lint:js` - Lint JavaScript files
- `npm run lint:css` - Lint CSS/SCSS files
- `npm run format` - Format all files

### Testing

The plugin includes end-to-end tests using Playwright and `@wordpress/scripts`.

#### Running Tests

The exclusion planner has unit tests that need nothing but PHP:

```bash
npm run test:php
```

The rest of the suite is end to end:

1. Start the WordPress test environment:
   ```bash
   npm run wp-env start
   ```

2. Run the tests:
   ```bash
   npm run test:e2e
   ```

#### Additional Test Commands

- `npm run test:e2e:debug` - Run tests in debug mode
- `npm run test:e2e:watch` - Run tests in watch mode (reruns on changes)
- `npm run wp-env stop` - Stop the WordPress environment
- `npm run wp-env` - Access wp-env commands directly

See [tests/e2e/README.md](tests/e2e/README.md) for more details on the test setup and writing tests.

## Usage

1. Add a Query Loop block to your page or template
2. In the block settings sidebar, find the "Extra Query Loop Settings" panel
3. Configure the options as needed:
   - **Query Preset**: Select a predefined query configuration (only visible when presets are registered, and loops that inherit the main query only offer presets that [support them](#presets-for-inherited-loops))
   - **Posts per page (Override)**: Only visible when inheriting query - enter a number to override posts per page, or leave empty to use default
   - **Hide on paginated pages**: Toggle to hide this block on page 2+
   - **Exclude already displayed posts**: Toggle to avoid showing duplicate posts
4. For non-inherited queries with multiple Post Template blocks, select each `core/post-template` and set **Posts per template** to control how many posts each template shows
5. To pin posts to the front, open the **Sticky Posts** panel, search for a post and select it. Use the arrows to reorder pinned posts, or **Unpin** to remove one

## Block Context

The plugin exposes an `hmQueryLoop` context object from `core/query` to `core/post-template`:

```js
// context key: 'hmQueryLoop'
{
	perPage: number | undefined,      // Custom posts per page value
	hideOnPaged: boolean,             // Whether to hide on paginated pages
	excludeDisplayed: boolean,        // Whether to exclude displayed posts
	stickyPosts: number[] | undefined // Post IDs pinned to the front, in order
}
```

This context is automatically registered for the `core/post-template` block both in JavaScript and PHP.

## Query Presets API

Register custom query presets that appear in the block editor and modify queries on both frontend and REST API requests.

```php
// In your theme's functions.php or a plugin
add_action( 'init', function() {
    \HM\QueryLoop\QueryPresets\register_query_preset(
        'related_articles',           // Unique identifier
        'Related Articles',           // Label shown in dropdown
        function( $query_vars, $context ) {
            // $context includes:
            // - post_id: The post the block is rendering for ($block->context['postId'],
            //   falling back to get_the_ID())
            // - is_rest: Boolean, true when called from REST API (editor)
            // - is_inherited: Boolean, true when the loop inherits the main query
            // - block_instance: The WP_Block being rendered, or null on REST
            // - block: Array with perPage and page values. Despite the name this is
            //   pagination metadata, not the block — that is block_instance.

            $related_ids = get_post_meta( $context['post_id'], 'related_posts', true );

            if ( ! empty( $related_ids ) ) {
                $query_vars['post__in'] = $related_ids;
                $query_vars['orderby'] = 'post__in';
            }

            return $query_vars;
        }
    );
});
```

### Reading block context

`$context['block_instance']` is the `WP_Block` being rendered, so a preset can read
anything core puts in its context — `postId`, or the `termId` and `taxonomy` a Term
Template provides to the blocks inside it. This example is illustrative — the
plugin ships no presets of its own:

```php
\HM\QueryLoop\QueryPresets\register_query_preset(
    'posts_in_this_term',
    'Posts in this term',
    function( $query_vars, $context ) {
        $term_id = $context['block_instance']?->context['termId'] ?? 0;

        if ( ! $term_id ) {
            return $query_vars;
        }

        $query_vars['tax_query'] = [
            [
                'taxonomy' => $context['block_instance']->context['taxonomy'] ?? 'category',
                'terms'    => [ $term_id ],
            ],
        ];

        return $query_vars;
    }
);
```

It is named `block_instance` because `$context['block']` was there first and is not
the block: it holds `perPage` and `page`. Renaming that would break presets already
reading it, so both keys stay.

`block_instance` is null on REST requests. The editor preview fetches posts from the
collection endpoint rather than rendering the block, so there is no block instance to
carry. A preset that depends on block context behaves differently in the editor
preview from the front end. Check `block_instance` before using it, and return
`$query_vars` unchanged when it is null. The key is always present, so `?->` reads it
safely and no `isset()` check is needed.

### Presets for inherited loops

A preset can also change a loop that inherits the main query: to show an archive's most
popular posts, say, or only those with a certain tag. Presets have to opt in with
`supports_inherit`, because the callback is given the main query's args and has to work
with whatever is already in them:

```php
\HM\QueryLoop\QueryPresets\register_query_preset(
    'most_popular',
    'Most popular',
    function( $query_vars, $context ) {
        // Add to any meta query the main query has. Sorting by the score alone would
        // drop posts without one, so include those too, after the rest. Sort by the
        // NOT EXISTS clause: it only ever reads the score, where the EXISTS one would
        // sort unscored posts by whatever other meta they have.
        $query_vars['meta_query'][] = [
            'relation' => 'OR',
            'score'    => [ 'key' => 'popularity', 'compare' => 'NOT EXISTS', 'type' => 'NUMERIC' ],
            [ 'key' => 'popularity', 'compare' => 'EXISTS' ],
        ];
        $query_vars['orderby'] = [ 'score' => 'DESC', 'date' => 'DESC' ];

        return $query_vars;
    },
    [ 'supports_inherit' => true ]
);
```

- `$context['is_inherited']` is true, and `block_instance` is null.
- `$context['post_id']` is the post being viewed, or 0 on an archive.
- The page stays the archive it was, so titles don't change if a preset filters by
  another taxonomy.
- WordPress decides which pages an archive has before any loop is rendered. A preset
  that leaves posts out can run out of them on later pages, so use those for a section of
  an archive, with "Hide on paginated pages" on, and not for its main list.

**Available Functions:**

- `\HM\QueryLoop\QueryPresets\register_query_preset( $name, $label, $callback, $args = [] )` - Register a preset
- `\HM\QueryLoop\QueryPresets\unregister_query_preset( $name )` - Remove a preset
- `\HM\QueryLoop\QueryPresets\get_registered_presets()` - Get all registered presets
- `\HM\QueryLoop\QueryPresets\get_query_preset( $name )` - Get a specific preset
- `\HM\QueryLoop\QueryPresets\apply_query_preset( $name, $query_vars, $context )` - Manually apply a preset

## Example Use Case

Create a custom archive layout with different query loops:

1. **First Query Loop**: Show 3 featured posts in a grid layout
   - Posts per page: 3
   - Hide on paginated pages: Yes
   - Exclude already displayed posts: No

2. **Second Query Loop**: Show remaining posts in a list layout
   - Posts per page: 10
   - Hide on paginated pages: No
   - Exclude already displayed posts: Yes (excludes the 3 featured posts)

On page 1, both query loops appear. On page 2+, only the second query loop appears, continuing to exclude the 3 featured posts from page 1.

## Requirements

- WordPress 6.0 or higher
- PHP 7.4 or higher
- Node.js 16 or higher (for development)

## Release Process

This plugin uses GitHub Actions for automated versioning and release asset creation.

### Creating a Release

1. Check the `release` branch is built and ready (assets should be in the `build/` directory)
2. Go to the GitHub repository and create a new release:
   - [Go to the Actions tab, and then the Release action](https://github.com/humanmade/hm-query-loop/actions/workflows/release.yml)
   - Select "Run Workflow" and fill in the new version number and any other fields as needed
   - Run the workflow
3. The GitHub Action will automatically:
   - Checkout the code at the tag you created
   - Replace `__VERSION__` placeholders with the actual version number
   - Commit the built and versioned files to the tag
   - Create a production-ready ZIP file (excluding dev files)
   - Upload the ZIP as a release asset

The tag version (e.g., `1.2.3`) will be used as the plugin version. The version number should follow semantic versioning.

## License

GPL-2.0+
