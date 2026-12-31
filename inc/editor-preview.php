<?php
/**
 * Editor preview of the posts each Query Loop shows.
 *
 * In the editor, each Post Template fetches its posts from the REST API on its
 * own, so nothing a loop does to the loops after it — "exclude already
 * displayed posts" above all — reaches their previews. This endpoint renders a
 * page's Query Loops in order, the way the front end does, and reports the
 * posts each one showed. The editor then previews exactly those posts.
 *
 * For an archive template there is no page to render, so the main query of an
 * archive the template would be used for is run first.
 *
 * @package HM\QueryLoop
 */

namespace HM\QueryLoop\EditorPreview;

use WP_Error;
use WP_Post;
use WP_Query;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;
use WP_Term;

/**
 * REST namespace.
 *
 * @var string
 */
const REST_NAMESPACE = 'hm-query-loop/v1';

/**
 * REST route, relative to the namespace.
 *
 * @var string
 */
const REST_ROUTE = '/preview';

/**
 * The most Query Loops one request may preview.
 *
 * Far more than a page needs; it only bounds how much one request can render.
 *
 * @var int
 */
const MAX_LOOPS = 50;

/**
 * Initialize the editor preview.
 */
function init(): void {
	add_action( 'rest_api_init', __NAMESPACE__ . '\\register_rest_route' );
}

/**
 * Register the preview endpoint.
 */
function register_rest_route(): void {
	\register_rest_route(
		REST_NAMESPACE,
		REST_ROUTE,
		[
			'methods'             => WP_REST_Server::CREATABLE,
			'callback'            => __NAMESPACE__ . '\\get_preview',
			'permission_callback' => __NAMESPACE__ . '\\can_preview',
			'args'                => [
				'post_id'    => [
					'description' => __( 'The post whose Query Loops are being previewed. Required unless a template is given.', 'hm-query-loop' ),
					'type'        => 'integer',
				],
				'template'   => [
					'description' => __( 'Slug of the template whose Query Loops are being previewed, instead of a post.', 'hm-query-loop' ),
					'type'        => 'string',
				],
				'preview_as' => [
					'description'          => __( 'The context in which to preview a template, if it is used for more than one purpose.', 'hm-query-loop' ),
					'type'                 => 'object',
					'properties'           => [
						'type' => [
							'type'     => 'string',
							'enum'     => [ 'term' ],
							'required' => true,
						],
						'id'   => [
							'type'     => 'integer',
							'minimum'  => 1,
							'required' => true,
						],
					],
					'additionalProperties' => false,
				],
				'blocks'     => [
					'description' => __( 'The Query Loop blocks, serialized, in document order.', 'hm-query-loop' ),
					'type'        => 'array',
					'items'       => [ 'type' => 'string' ],
					'maxItems'    => MAX_LOOPS,
					'required'    => true,
				],
			],
		]
	);
}

/**
 * Check the current user may preview the Query Loops.
 *
 * Previewing requires the user have the same permissions as if they were editing
 * the post or template. The queries themselves run as a logged-out visitor.
 *
 * @param WP_REST_Request $request Request.
 * @return bool Whether the user can edit the post or template.
 */
function can_preview( WP_REST_Request $request ): bool {
	if ( null !== $request->get_param( 'template' ) ) {
		return current_user_can( 'edit_theme_options' );
	}

	// Without either, let get_preview() say what is missing.
	if ( null === $request->get_param( 'post_id' ) ) {
		return current_user_can( 'edit_posts' );
	}

	return current_user_can( 'edit_post', (int) $request->get_param( 'post_id' ) );
}

/**
 * Render the Query Loops and report the posts each showed.
 *
 * Each entry in `loops` lines up with the block at the same index in the
 * request: the IDs of the posts that loop showed, in order, or null where the
 * block is not a Query Loop this preview can render (an inherited query runs
 * the main query of the request it is rendered in, which here is a REST
 * request).
 *
 * For a template, see get_template_preview().
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error Response.
 */
function get_preview( WP_REST_Request $request ) {
	if ( null !== $request->get_param( 'template' ) ) {
		return get_template_preview( $request );
	}

	if ( null === $request->get_param( 'post_id' ) ) {
		return new WP_Error( 'rest_missing_callback_param', __( 'A post or a template is required.', 'hm-query-loop' ), [ 'status' => 400 ] );
	}

	$post = get_post( (int) $request->get_param( 'post_id' ) );

	if ( ! $post instanceof WP_Post ) {
		return new WP_Error( 'rest_post_invalid_id', __( 'Invalid post ID.', 'hm-query-loop' ), [ 'status' => 404 ] );
	}

	// Render as a visitor sees the page. Core's Query Loop leaves the post
	// status to WP_Query, which adds private posts for anyone who can read
	// them, and the editor's user usually can.
	$user_id = get_current_user_id();
	$previous_post = $GLOBALS['post'] ?? null;
	wp_set_current_user( 0 );

	// Put the user and post back even if a block or a hook callback throws,
	// or the rest of the request would run as a visitor, on the wrong post.
	try {
		// Render for the post being edited, as the_content() does on the front
		// end: render_block() takes postId from the global post, and presets
		// read it.
		$GLOBALS['post'] = $post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		setup_postdata( $post );

		/**
		 * Fires before a post's Query Loops are rendered for the editor preview.
		 *
		 * Mirror here anything that runs before the loops on the front end and
		 * affects which posts they show: for instance, posts a template
		 * displays outside the post content, recorded with
		 * add_displayed_post_ids() so loops that exclude displayed posts leave
		 * them out.
		 *
		 * @param WP_Post $post The post being previewed.
		 */
		do_action( 'hm_query_loop_before_editor_preview', $post );

		$loops = array_map( __NAMESPACE__ . '\\preview_loop', (array) $request->get_param( 'blocks' ) );
	} finally {
		wp_reset_postdata();
		$GLOBALS['post'] = $previous_post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		wp_set_current_user( $user_id );
	}

	return rest_ensure_response( [ 'loops' => $loops ] );
}

/**
 * Render an archive template's Query Loops and report the posts each showed.
 *
 * As well as `loops`, the response has:
 * - `post_types`: for each inherited loop, the type of its posts, which the
 *   block itself doesn't say; null for other loops.
 * - `context`: the archive that was previewed (see resolve_template()), or null
 *   if the template isn't one that can be, when every loop is null too.
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error Response.
 */
function get_template_preview( WP_REST_Request $request ) {
	$blocks = (array) $request->get_param( 'blocks' );
	$archive = resolve_template( $request->get_param( 'template' ), $request->get_param( 'preview_as' ) );

	if ( is_wp_error( $archive ) ) {
		return $archive;
	}

	if ( null === $archive ) {
		$nothing = array_fill( 0, count( $blocks ), null );
		return rest_ensure_response( [
			'loops'      => $nothing,
			'post_types' => $nothing,
			'context'    => null,
		] );
	}

	// As for a post: render as a visitor, and put everything back whatever
	// happens. `original_paged` is the plugin's record of the main query's page.
	$user_id = get_current_user_id();
	$globals = [];
	foreach ( [ 'wp_the_query', 'wp_query', 'post', 'original_paged' ] as $name ) {
		$globals[ $name ] = $GLOBALS[ $name ] ?? null;
	}
	wp_set_current_user( 0 );

	if ( 'home' === $archive['context']['type'] ) {
		add_action( 'parse_query', __NAMESPACE__ . '\\set_is_home' );
	}

	try {
		// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited
		// The same object in both, so is_main_query() is true for callbacks
		// that change the main query, now and when an inherited loop re-runs it.
		$GLOBALS['wp_the_query'] = new WP_Query();
		$GLOBALS['wp_query'] = $GLOBALS['wp_the_query'];
		$GLOBALS['original_paged'] = null;
		$GLOBALS['wp_query']->query( $archive['query_vars'] );
		// Core does this once the main query has run.
		$GLOBALS['post'] = $GLOBALS['wp_query']->post ?? null;
		// phpcs:enable WordPress.WP.GlobalVariablesOverride.Prohibited

		$loops = array_map( __NAMESPACE__ . '\\preview_template_loop', $blocks );
	} finally {
		remove_action( 'parse_query', __NAMESPACE__ . '\\set_is_home' );
		foreach ( $globals as $name => $value ) {
			$GLOBALS[ $name ] = $value; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		}
		wp_reset_postdata();
		$GLOBALS['post'] = $globals['post']; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		wp_set_current_user( $user_id );
	}

	return rest_ensure_response( [
		'loops'      => array_column( $loops, 'posts' ),
		'post_types' => array_column( $loops, 'post_type' ),
		'context'    => $archive['context'],
	] );
}

/**
 * Mark the main query as the blog home's.
 *
 * WP_Query never sets is_home on the main query of a REST request. Without it,
 * sticky posts, and changes other code makes to the query if is_home(), would
 * be missing from the preview. This runs on parse_query so that it applies each
 * time an inherited loop re-runs the query.
 *
 * As in core, it isn't the home if the args make it something else, such as
 * when a preset filters by category.
 *
 * @param WP_Query $query Query.
 */
function set_is_home( WP_Query $query ): void {
	if ( ! $query->is_main_query() ) {
		return;
	}

	if ( ! $query->is_singular && ! $query->is_archive && ! $query->is_search ) {
		$query->is_home = true;
	}
}

/**
 * Work out which archive to preview a template with.
 *
 * A template for one archive (category-news) is previewed with that archive.
 * One for many (category) is previewed with the chosen term, or else the term
 * with the most posts.
 *
 * @param string     $slug       Template slug.
 * @param array|null $preview_as The chosen archive's `type` and `id`, as in its context, or null.
 *                               Ignored if the template is only for one archive.
 * @return array|WP_Error|null {
 *     The archive, null if the template isn't for one that can be previewed, or
 *     an error if the term isn't one the template is used for.
 *
 *     @type array $query_vars The archive's main query.
 *     @type array $context    `type` (term, post_type or home), `name`, and
 *                             `can_choose`, whether another can be chosen.
 *                             Terms add `taxonomy` and `id`.
 * }
 */
function resolve_template( string $slug, ?array $preview_as = null ) {
	// Terms are the only thing that can be chosen so far.
	$term_id = (int) ( $preview_as['id'] ?? 0 );

	if ( in_array( $slug, [ 'home', 'index', 'front-page' ], true ) ) {
		return resolve_home( $slug );
	}

	if ( 'archive' === $slug ) {
		return resolve_term( [ 'category' ], $term_id );
	}

	if ( 0 === strpos( $slug, 'archive-' ) ) {
		return resolve_post_type( substr( $slug, strlen( 'archive-' ) ) );
	}

	$taxonomies = array_filter( get_taxonomies(), fn ( $taxonomy ) => is_taxonomy_viewable( $taxonomy ) );

	if ( 'taxonomy' === $slug ) {
		return resolve_term( array_diff( $taxonomies, [ 'category', 'post_tag', 'post_format' ] ), $term_id );
	}

	$prefixes = [];
	foreach ( $taxonomies as $taxonomy ) {
		$prefixes[ $taxonomy ] = [
			'category' => 'category',
			'post_tag' => 'tag',
		][ $taxonomy ] ?? "taxonomy-$taxonomy";
	}

	// Taxonomy names and term slugs can both contain hyphens, so look for a
	// template for a whole taxonomy before one for a term.
	$taxonomy = array_search( $slug, $prefixes, true );
	if ( false !== $taxonomy ) {
		return resolve_term( [ $taxonomy ], $term_id );
	}

	foreach ( $prefixes as $taxonomy => $prefix ) {
		if ( 0 !== strpos( $slug, "$prefix-" ) ) {
			continue;
		}

		$term_slug = substr( $slug, strlen( "$prefix-" ) );
		$term = get_term_by( 'slug', $term_slug, $taxonomy );
		if ( ! $term && ctype_digit( $term_slug ) ) {
			$term = get_term_by( 'id', (int) $term_slug, $taxonomy );
		}
		if ( $term instanceof WP_Term ) {
			return get_term_archive( $term, false );
		}
	}

	return null;
}

/**
 * Get the archive for a template showing the latest posts.
 *
 * @param string $slug Template slug.
 * @return array|null Archive, or null if the site doesn't show its latest posts with this template.
 */
function resolve_home( string $slug ): ?array {
	$query_vars = [];

	if ( 'page' === get_option( 'show_on_front' ) ) {
		$posts_page = (int) get_option( 'page_for_posts' );
		if ( ! $posts_page || 'front-page' === $slug ) {
			return null;
		}
		$query_vars['pagename'] = get_page_uri( $posts_page );
	}

	return [
		'query_vars' => $query_vars,
		'context'    => [
			'type'       => 'home',
			'name'       => __( 'Latest posts', 'hm-query-loop' ),
			'can_choose' => false,
		],
	];
}

/**
 * Get a post type's archive.
 *
 * @param string $post_type Post type name.
 * @return array|null Archive, or null if the type has none visitors can see.
 */
function resolve_post_type( string $post_type ): ?array {
	$type = get_post_type_object( $post_type );

	if ( ! $type || ! $type->has_archive || ! is_post_type_viewable( $type ) ) {
		return null;
	}

	return [
		'query_vars' => [ 'post_type' => $post_type ],
		'context'    => [
			'type'       => 'post_type',
			'name'       => $type->labels->name,
			'can_choose' => false,
		],
	];
}

/**
 * Get the archive of the chosen term, or of the one with the most posts.
 *
 * @param string[] $taxonomies Taxonomies the template is used for.
 * @param int      $term_id    The chosen term, or 0.
 * @return array|WP_Error|null Archive, null if there are no terms, or an error if the chosen term isn't in the taxonomies.
 */
function resolve_term( array $taxonomies, int $term_id ) {
	if ( ! $taxonomies ) {
		return null;
	}

	if ( $term_id ) {
		foreach ( $taxonomies as $taxonomy ) {
			$term = get_term( $term_id, $taxonomy );
			if ( $term instanceof WP_Term ) {
				return get_term_archive( $term, true );
			}
		}

		return new WP_Error( 'rest_term_invalid', __( 'The template is not used for this term.', 'hm-query-loop' ), [ 'status' => 400 ] );
	}

	$terms = get_terms( [
		'taxonomy'   => array_values( $taxonomies ),
		'orderby'    => 'count',
		'order'      => 'DESC',
		'number'     => 1,
		'hide_empty' => true,
	] );

	return is_array( $terms ) && $terms ? get_term_archive( reset( $terms ), true ) : null;
}

/**
 * Get a term's archive.
 *
 * @param WP_Term $term       Term.
 * @param bool    $can_choose Whether the template is used for other terms too.
 * @return array Archive.
 */
function get_term_archive( WP_Term $term, bool $can_choose ): array {
	$query_var = get_taxonomy( $term->taxonomy )->query_var;

	return [
		'query_vars' => $query_var
			? [ $query_var => $term->slug ]
			: [
				'taxonomy' => $term->taxonomy,
				'term'     => $term->slug,
			],
		'context'    => [
			'type'       => 'term',
			'name'       => $term->name,
			'taxonomy'   => $term->taxonomy,
			'id'         => $term->term_id,
			'can_choose' => $can_choose,
		],
	];
}

/**
 * Render one of a template's serialized Query Loops, and get the posts it showed.
 *
 * @param string $serialized Serialized block.
 * @return array `posts`, post IDs in display order or null if the loop can't be
 *               previewed, and `post_type`, their type if the loop is inherited.
 */
function preview_template_loop( string $serialized ): array {
	$block = parse_blocks( $serialized )[0] ?? null;

	if ( 'core/query' !== ( $block['blockName'] ?? null ) || empty( $block['attrs']['query']['inherit'] ) ) {
		return [
			'posts'     => preview_loop( $serialized ),
			'post_type' => null,
		];
	}

	render_block( strip_post_template_content( $block ) );

	// Rendering re-ran the main query with the loop's settings. Read its posts
	// from there: inherited loops all record the posts they use under one ID,
	// so a second one's can't be told from the first's.
	$posts = $GLOBALS['wp_query']->posts;
	$post_types = array_unique( wp_list_pluck( $posts, 'post_type' ) );
	$post_type = reset( $post_types ) ?: 'post';

	// The editor fetches a loop's posts from one post type's REST route.
	if ( count( $post_types ) > 1 || empty( get_post_type_object( $post_type )->show_in_rest ) ) {
		return [
			'posts'     => null,
			'post_type' => null,
		];
	}

	return [
		'posts'     => array_map( 'intval', wp_list_pluck( $posts, 'ID' ) ),
		'post_type' => $post_type,
	];
}

/**
 * Render one serialized Query Loop, and get the posts it showed.
 *
 * @param string $serialized Serialized block.
 * @return int[]|null Post IDs in display order, or null if the block can't be previewed.
 */
function preview_loop( string $serialized ): ?array {
	$block = parse_blocks( $serialized )[0] ?? null;

	if ( 'core/query' !== ( $block['blockName'] ?? null ) || ! empty( $block['attrs']['query']['inherit'] ) ) {
		return null;
	}

	global $query_loop_used_posts;
	$before = (array) $query_loop_used_posts;

	render_block( strip_post_template_content( $block ) );

	return get_posts_used_since( $before, (array) $query_loop_used_posts );
}

/**
 * Empty the Post Templates in a parsed block.
 *
 * A Post Template still runs its query and loops over the posts without its
 * inner blocks; only the markup for each post, which the preview doesn't
 * need, is left out.
 *
 * @param array $block Parsed block.
 * @return array Parsed block.
 */
function strip_post_template_content( array $block ): array {
	if ( 'core/post-template' === $block['blockName'] ) {
		$block['innerBlocks']  = [];
		$block['innerContent'] = [];
		$block['innerHTML']    = '';
		return $block;
	}

	$block['innerBlocks'] = array_map( __NAMESPACE__ . '\\strip_post_template_content', $block['innerBlocks'] ?? [] );

	return $block;
}

/**
 * Get the posts Query Loops showed between two snapshots of the posts they used.
 *
 * @param array $before Used posts by query ID, before rendering.
 * @param array $after  Used posts by query ID, after rendering.
 * @return int[] Post IDs, in the order the loops showed them.
 */
function get_posts_used_since( array $before, array $after ): array {
	$post_ids = [];

	foreach ( $after as $query_id => $used ) {
		$post_ids = array_merge( $post_ids, array_diff( (array) $used, (array) ( $before[ $query_id ] ?? [] ) ) );
	}

	return array_values( array_unique( array_map( 'intval', $post_ids ) ) );
}
