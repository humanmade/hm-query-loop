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
 * Templates are previewed the same way: see template-preview.php.
 *
 * @package HM\QueryLoop
 */

namespace HM\QueryLoop\EditorPreview;

use HM\QueryLoop\TemplatePreview;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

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
	add_action( 'rest_api_init', __NAMESPACE__ . '\\add_post_types_filters' );
}

/**
 * Let the editor fetch a previewed loop's posts together, whatever their types.
 */
function add_post_types_filters(): void {
	foreach ( get_post_types( [ 'show_in_rest' => true ] ) as $post_type ) {
		add_filter( "rest_{$post_type}_query", __NAMESPACE__ . '\\filter_rest_post_types', 10, 2 );
	}
}

/**
 * Include other post types in a REST request for specific posts.
 *
 * Search results and some archives mix post types, but core's Post Template
 * fetches from the route of one. It does show each post by its own type, and
 * core's controller checks each may be read or edited by its own type too.
 *
 * @param array           $args    Query args.
 * @param WP_REST_Request $request Request.
 * @return array Query args.
 */
function filter_rest_post_types( array $args, WP_REST_Request $request ): array {
	$post_types = $request->get_param( 'hm_preview_post_types' );

	if ( ! is_array( $post_types ) || empty( $args['post__in'] ) ) {
		return $args;
	}

	$post_types = array_intersect( get_post_types( [ 'show_in_rest' => true ] ), $post_types );
	if ( $post_types ) {
		$args['post_type'] = array_values( $post_types );
	}

	return $args;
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
							'enum'     => [ 'home', 'term', 'author', 'date', 'post_type', 'post', 'search' ],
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
						'search'    => [ 'type' => 'string' ],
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
 * For a template, see TemplatePreview\get_template_preview().
 *
 * @param WP_REST_Request $request Request.
 * @return WP_REST_Response|WP_Error Response.
 */
function get_preview( WP_REST_Request $request ) {
	if ( null !== $request->get_param( 'template' ) ) {
		return TemplatePreview\get_template_preview( $request );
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
