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
 * For a template there is no page to render, so the main query of a page the
 * template would be used for, such as a term's archive, is run first.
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
use WP_User;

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
					'description'          => __( 'The context in which to preview a template, if it is used for more than one purpose. Without an ID or date, a default is used.', 'hm-query-loop' ),
					'type'                 => 'object',
					'properties'           => [
						'type'      => [
							'type'     => 'string',
							'enum'     => [ 'home', 'term', 'author', 'date', 'post_type', 'post' ],
							'required' => true,
						],
						'taxonomy'  => [ 'type' => 'string' ],
						'post_type' => [ 'type' => 'string' ],
						'id'        => [
							'type'    => 'integer',
							'minimum' => 1,
						],
						'date'      => [
							'type'    => 'string',
							'pattern' => '^[0-9]{4}-(0[1-9]|1[0-2])$',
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
 * Render a template's Query Loops and report the posts each showed.
 *
 * As well as `loops`, the response has:
 * - `post_types`: for each inherited loop, the type of its posts, which the
 *   block itself doesn't say; null for other loops.
 * - `context`: what the template was previewed with (see resolve_template()), or null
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
		// And starts the loop before rendering a template for a single post.
		if ( $GLOBALS['wp_query']->is_singular() && $GLOBALS['wp_query']->have_posts() ) {
			$GLOBALS['wp_query']->the_post();
		}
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
 * @param WP_Query $query Query.
 */
function set_is_home( WP_Query $query ): void {
	if ( $query->is_main_query() ) {
		$query->is_home = true;
	}
}

/**
 * Work out what to preview a template with.
 *
 * A template for one thing (category-news) is previewed with that. One for many
 * (category, or single) is previewed with what was chosen, or else a default.
 *
 * @param string     $slug       Template slug.
 * @param array|null $preview_as What was chosen, or null: a kind the template is used for (see
 *                               get_template_kinds()), and optionally its `id` or `date`.
 *                               Ignored if the template is only for one thing.
 * @return array|WP_Error|null {
 *     What to preview, null if the template isn't one that can be previewed, or
 *     an error if the template isn't used for what was chosen.
 *
 *     @type array $query_vars The main query.
 *     @type array $context    `type` (term, author, date, post_type, post or home), `name`, and
 *                             `can_choose`, whether another of the same kind can be chosen.
 *                             Terms add `taxonomy` and `id`; authors `id`; posts `post_type` and
 *                             `id`; post type archives `post_type`; dates `date` and `dates`, the
 *                             months to choose from. A template for more than one kind of thing
 *                             adds `kinds`, each a `name` and the `preview_as` that chooses it.
 * }
 */
function resolve_template( string $slug, ?array $preview_as = null ) {
	if ( in_array( $slug, [ 'home', 'front-page' ], true ) ) {
		return resolve_home( $slug );
	}

	$kinds = get_template_kinds( $slug );
	if ( ! $kinds ) {
		return resolve_specific_template( $slug );
	}

	// Leave out kinds with nothing to show, such as tags on a site without any.
	$defaults = [];
	$options = [];
	foreach ( $kinds as $kind ) {
		$default = resolve_kind( $kind );
		if ( $default ) {
			$defaults[] = $default;
			$options[] = [
				'name'       => get_kind_name( $kind ),
				'preview_as' => $kind,
			];
		}
	}

	$resolved = $preview_as ? resolve_choice( $kinds, $preview_as ) : ( $defaults[0] ?? null );

	if ( is_array( $resolved ) && count( $options ) > 1 ) {
		$resolved['context']['kinds'] = $options;
	}

	return $resolved;
}

/**
 * Get what was chosen to preview a template with.
 *
 * @param array[] $kinds      What the template is used for.
 * @param array   $preview_as What was chosen.
 * @return array|WP_Error As resolve_template().
 */
function resolve_choice( array $kinds, array $preview_as ) {
	foreach ( $kinds as $kind ) {
		// An ID says which taxonomy or post type it belongs to, so those are optional.
		$is_kind = ! array_diff_assoc( array_intersect_key( $preview_as, $kind ), $kind );
		$resolved = $is_kind ? resolve_kind( $kind, $preview_as ) : null;
		if ( $resolved ) {
			return $resolved;
		}
	}

	return new WP_Error( 'rest_invalid_preview_as', __( 'The template is not used for this.', 'hm-query-loop' ), [ 'status' => 400 ] );
}

/**
 * Get the kinds of thing a general template is used for.
 *
 * @param string $slug Template slug.
 * @return array[] Kinds, the default first: a `type`, with a `taxonomy` for terms, and a `post_type`
 *                 for posts and post type archives. Empty if the template is for one thing only, or
 *                 not one that can be previewed.
 */
function get_template_kinds( string $slug ): array {
	$taxonomies = array_diff( get_viewable_taxonomies(), [ 'post_format' ] );
	$post_types = get_viewable_post_types();

	// Every kind, by the slug of the template that is only for that kind.
	$terms = [];
	foreach ( $taxonomies as $taxonomy ) {
		$terms[ get_taxonomy_template( $taxonomy ) ] = [
			'type'     => 'term',
			'taxonomy' => $taxonomy,
		];
	}

	$archives = [];
	$posts = [];
	foreach ( $post_types as $post_type ) {
		if ( get_post_type_object( $post_type )->has_archive ) {
			$archives[ "archive-$post_type" ] = [
				'type'      => 'post_type',
				'post_type' => $post_type,
			];
		}
		$posts[ 'page' === $post_type ? 'page' : "single-$post_type" ] = [
			'type'      => 'post',
			'post_type' => $post_type,
		];
	}

	$all_archives = $terms + [
		'author' => [ 'type' => 'author' ],
		'date'   => [ 'type' => 'date' ],
	] + $archives;

	$all = $all_archives + $posts;
	if ( isset( $all[ $slug ] ) ) {
		return [ $all[ $slug ] ];
	}

	// The rest are fallbacks, for whatever has no template of its own.
	$in_rest = __NAMESPACE__ . '\\is_kind_in_rest';
	switch ( $slug ) {
		case 'index':
			return array_merge( [ [ 'type' => 'home' ] ], get_template_kinds( 'archive' ) );
		case 'archive':
			return without_own_template( array_filter( $all_archives, $in_rest ), [ 'taxonomy' => 'taxonomy-' ] );
		case 'taxonomy':
			return without_own_template( array_filter( array_diff_key( $terms, array_flip( [ 'category', 'tag' ] ) ), $in_rest ) );
		case 'single':
			return without_own_template( array_diff_key( $posts, [ 'page' => true ] ) );
		case 'singular':
			return without_own_template( $posts, [ 'single' => 'single-' ] );
	}

	return [];
}

/**
 * Whether the editor can fetch the posts in a kind of archive.
 *
 * If it can't, inherited loops keep core's preview, which shows other posts.
 *
 * @param array $kind Kind.
 * @return bool Whether any of the post types it shows are in the REST API.
 */
function is_kind_in_rest( array $kind ): bool {
	$post_types = 'term' === $kind['type']
		? get_taxonomy( $kind['taxonomy'] )->object_type
		: [ $kind['post_type'] ?? 'post' ];

	return (bool) array_filter( $post_types, fn ( $post_type ) => ! empty( get_post_type_object( $post_type )->show_in_rest ) );
}

/**
 * Leave out the kinds of thing that have a more specific template.
 *
 * @param array[]  $kinds     Kinds, by the slug of the template for that kind.
 * @param string[] $fallbacks Prefixes of those slugs, by the slug of another template that is used
 *                            for all of them before this one.
 * @return array[] The remaining kinds, or all of them if none remain.
 */
function without_own_template( array $kinds, array $fallbacks = [] ): array {
	if ( ! $kinds ) {
		return [];
	}

	$existing = wp_list_pluck(
		get_block_templates( [ 'slug__in' => array_merge( array_keys( $kinds ), array_keys( $fallbacks ) ) ] ),
		'slug'
	);

	$remaining = array_diff_key( $kinds, array_flip( $existing ) );
	foreach ( array_intersect_key( $fallbacks, array_flip( $existing ) ) as $prefix ) {
		$remaining = array_filter( $remaining, fn ( $slug ) => 0 !== strpos( $slug, $prefix ), ARRAY_FILTER_USE_KEY );
	}

	return array_values( $remaining ?: $kinds );
}

/**
 * Get the name of a kind of thing, for choosing between them.
 *
 * @param array $kind Kind.
 * @return string Name.
 */
function get_kind_name( array $kind ): string {
	switch ( $kind['type'] ) {
		case 'home':
			return __( 'Latest posts', 'hm-query-loop' );
		case 'term':
			return get_taxonomy( $kind['taxonomy'] )->labels->singular_name;
		case 'author':
			return __( 'Author', 'hm-query-loop' );
		case 'date':
			return __( 'Date', 'hm-query-loop' );
		case 'post_type':
			return get_post_type_object( $kind['post_type'] )->labels->archives;
		default:
			return get_post_type_object( $kind['post_type'] )->labels->singular_name;
	}
}

/**
 * Get what to preview for a kind of thing.
 *
 * @param array $kind   Kind.
 * @param array $chosen The `id` or `date` chosen, if any.
 * @return array|null As resolve_template(), or null if there is none, or what was chosen isn't one.
 */
function resolve_kind( array $kind, array $chosen = [] ): ?array {
	$id = (int) ( $chosen['id'] ?? 0 );

	switch ( $kind['type'] ) {
		case 'home':
			return resolve_home( 'home' );
		case 'term':
			return resolve_term( $kind['taxonomy'], $id );
		case 'author':
			return resolve_author( $id );
		case 'date':
			return resolve_date( $chosen['date'] ?? '' );
		case 'post_type':
			return resolve_post_type( $kind['post_type'] );
		default:
			return resolve_post( $kind['post_type'], $id );
	}
}

/**
 * Work out what a template for one thing, or a custom template, is used for.
 *
 * @param string $slug Template slug.
 * @return array|null As resolve_template(), or null if nothing visitors can see uses it.
 */
function resolve_specific_template( string $slug ): ?array {
	// Names of taxonomies and post types can contain hyphens, as can slugs.
	foreach ( get_viewable_taxonomies() as $taxonomy ) {
		$name = get_template_suffix( $slug, get_taxonomy_template( $taxonomy ) );
		$term = $name ? get_term_by( 'slug', $name, $taxonomy ) : null;
		if ( ! $term && ctype_digit( $name ) ) {
			$term = get_term_by( 'id', (int) $name, $taxonomy );
		}
		if ( $term instanceof WP_Term ) {
			return get_term_archive( $term, false );
		}
	}

	$name = get_template_suffix( $slug, 'author' );
	$author = $name ? get_user_by( 'slug', $name ) : null;
	if ( ! $author && ctype_digit( $name ) ) {
		$author = get_user_by( 'id', (int) $name );
	}
	if ( $author instanceof WP_User ) {
		return get_author_archive( $author, false );
	}

	foreach ( get_viewable_post_types() as $post_type ) {
		$name = get_template_suffix( $slug, 'page' === $post_type ? 'page' : "single-$post_type" );
		$post = $name ? find_post( $post_type, [ 'name' => $name ] ) : null;
		if ( ! $post && 'page' === $post_type && ctype_digit( $name ) ) {
			$post = find_post( $post_type, [ 'include' => [ (int) $name ] ] );
		}
		if ( $post ) {
			return get_single_post( $post, false );
		}
	}

	// Otherwise it may be a custom template, chosen for individual posts.
	$post = $slug ? find_post( get_viewable_post_types(), [
		'meta_key'   => '_wp_page_template', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
		'meta_value' => $slug, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value, HM.Performance.SlowMetaQuery.slow_query_meta_value
	] ) : null;

	return $post ? get_single_post( $post, false ) : null;
}

/**
 * Get the part of a template's slug that says which one thing it is for.
 *
 * @param string $slug    Template slug.
 * @param string $general Slug of the general template.
 * @return string The rest of the slug, or an empty string if it is for something else.
 */
function get_template_suffix( string $slug, string $general ): string {
	return 0 === strpos( $slug, "$general-" ) ? substr( $slug, strlen( "$general-" ) ) : '';
}

/**
 * Get the slug of the template for a taxonomy's terms.
 *
 * @param string $taxonomy Taxonomy name.
 * @return string Template slug.
 */
function get_taxonomy_template( string $taxonomy ): string {
	return [
		'category' => 'category',
		'post_tag' => 'tag',
	][ $taxonomy ] ?? "taxonomy-$taxonomy";
}

/**
 * Get the taxonomies whose terms have archives.
 *
 * @return string[] Taxonomy names.
 */
function get_viewable_taxonomies(): array {
	return array_filter( get_taxonomies(), fn ( $taxonomy ) => is_taxonomy_viewable( $taxonomy ) );
}

/**
 * Get the post types visitors can see posts of.
 *
 * @return string[] Post type names, without attachments.
 */
function get_viewable_post_types(): array {
	return array_filter(
		get_post_types(),
		fn ( $post_type ) => 'attachment' !== $post_type && is_post_type_viewable( get_post_type_object( $post_type ) )
	);
}

/**
 * Get the archive for a template showing the latest posts, or the page shown as the homepage.
 *
 * @param string $slug Template slug.
 * @return array|null Archive, or null if the site doesn't show its latest posts with this template.
 */
function resolve_home( string $slug ): ?array {
	$query_vars = [];

	if ( 'page' === get_option( 'show_on_front' ) ) {
		$posts_page = (int) get_option( 'page_for_posts' );
		if ( 'front-page' === $slug ) {
			$front_page = get_post( (int) get_option( 'page_on_front' ) );
			return $front_page instanceof WP_Post ? get_single_post( $front_page, false ) : null;
		}
		if ( ! $posts_page ) {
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
 * @param string $taxonomy Taxonomy.
 * @param int    $term_id  The chosen term, or 0.
 * @return array|null Archive, or null if there is no such term.
 */
function resolve_term( string $taxonomy, int $term_id ): ?array {
	if ( $term_id ) {
		$term = get_term( $term_id, $taxonomy );
		return $term instanceof WP_Term ? get_term_archive( $term, true ) : null;
	}

	$terms = get_terms( [
		'taxonomy'   => $taxonomy,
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
 * Get the archive of the chosen author, or of the one with the most posts.
 *
 * @param int $author_id The chosen author, or 0.
 * @return array|null Archive, or null if there is no such author with posts.
 */
function resolve_author( int $author_id ): ?array {
	$authors = get_users( [
		'has_published_posts' => [ 'post' ],
		'orderby'             => 'post_count',
		'order'               => 'DESC',
		'number'              => 1,
		'include'             => $author_id ? [ $author_id ] : [],
	] );

	return $authors ? get_author_archive( $authors[0], true ) : null;
}

/**
 * Get an author's archive.
 *
 * @param WP_User $author     Author.
 * @param bool    $can_choose Whether the template is used for other authors too.
 * @return array Archive.
 */
function get_author_archive( WP_User $author, bool $can_choose ): array {
	return [
		'query_vars' => [ 'author_name' => $author->user_nicename ],
		'context'    => [
			'type'       => 'author',
			'name'       => $author->display_name,
			'id'         => $author->ID,
			'can_choose' => $can_choose,
		],
	];
}

/**
 * Get the archive of the chosen month, or of the latest with posts.
 *
 * @param string $date The chosen month, as YYYY-MM, or an empty string.
 * @return array|null Archive, or null if there are no posts then.
 */
function resolve_date( string $date ): ?array {
	$months = get_months_with_posts();
	$date = $date ?: ( $months[0] ?? '' );

	if ( ! in_array( $date, $months, true ) ) {
		return null;
	}

	$dates = array_map( fn ( $month ) => [
		'date' => $month,
		'name' => date_i18n( 'F Y', strtotime( "$month-01 UTC" ) ),
	], $months );

	return [
		'query_vars' => [
			'year'     => (int) substr( $date, 0, 4 ),
			'monthnum' => (int) substr( $date, 5 ),
		],
		'context'    => [
			'type'       => 'date',
			'name'       => $dates[ array_search( $date, $months, true ) ]['name'],
			'date'       => $date,
			'can_choose' => true,
			'dates'      => $dates,
		],
	];
}

/**
 * Get the months with published posts.
 *
 * Cached until a post changes, as wp_get_archives() does.
 *
 * @return string[] Months as YYYY-MM, latest first.
 */
function get_months_with_posts(): array {
	global $wpdb;

	$key = 'hm_query_loop_months:' . wp_cache_get_last_changed( 'posts' );
	$months = wp_cache_get( $key, 'posts' );

	if ( ! is_array( $months ) ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery
		$months = $wpdb->get_col(
			"SELECT DISTINCT LEFT( post_date, 7 ) AS month FROM $wpdb->posts WHERE post_type = 'post' AND post_status = 'publish' ORDER BY month DESC"
		);
		wp_cache_set( $key, $months, 'posts', DAY_IN_SECONDS );
	}

	return $months;
}

/**
 * Get the chosen post, or the latest that uses the default template.
 *
 * @param string $post_type Post type.
 * @param int    $post_id   The chosen post, or 0.
 * @return array|null The post, or null if visitors can't see one.
 */
function resolve_post( string $post_type, int $post_id ): ?array {
	// The posts page shows an archive, not itself.
	$posts_page = 'page' === $post_type ? (int) get_option( 'page_for_posts' ) : 0;

	if ( $post_id ) {
		$post = $post_id !== $posts_page ? find_post( $post_type, [ 'include' => [ $post_id ] ] ) : null;
		return $post ? get_single_post( $post, true ) : null;
	}

	$posts = get_posts( [
		'post_type'    => $post_type,
		'post_status'  => 'publish',
		'has_password' => false,
		'numberposts'  => 20,
		'exclude'      => array_filter( [ $posts_page, 'page' === $post_type ? (int) get_option( 'page_on_front' ) : 0 ] ),
	] );

	foreach ( $posts as $post ) {
		if ( ! get_page_template_slug( $post ) ) {
			return get_single_post( $post, true );
		}
	}

	return $posts ? get_single_post( $posts[0], true ) : null;
}

/**
 * Find the latest published post matching a query.
 *
 * @param string|string[] $post_type Post type or types.
 * @param array           $args      Query args.
 * @return WP_Post|null Post.
 */
function find_post( $post_type, array $args ): ?WP_Post {
	return get_posts( $args + [
		'post_type'   => $post_type,
		'post_status' => 'publish',
		'numberposts' => 1,
	] )[0] ?? null;
}

/**
 * Get a single post, as the main query of its own page.
 *
 * @param WP_Post $post       Post.
 * @param bool    $can_choose Whether the template is used for other posts too.
 * @return array The post.
 */
function get_single_post( WP_Post $post, bool $can_choose ): array {
	return [
		'query_vars' => 'page' === $post->post_type
			? [ 'page_id' => $post->ID ]
			: [
				'p'         => $post->ID,
				'post_type' => $post->post_type,
			],
		'context'    => [
			'type'       => 'post',
			'name'       => get_the_title( $post ),
			'post_type'  => $post->post_type,
			'id'         => $post->ID,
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
