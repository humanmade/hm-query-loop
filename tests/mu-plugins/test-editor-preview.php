<?php
/**
 * Editor preview fixture for E2E testing.
 *
 * Claims the first published post by title (the order the tests' loops use)
 * before the preview of a page titled "Editor preview hook", as a template
 * showing that post outside the content would.
 *
 * @package HM\QueryLoop\Tests
 */

namespace HM\QueryLoop\Tests;

use WP_Post;

add_action( 'hm_query_loop_before_editor_preview', function ( WP_Post $post ) {
	if ( 'Editor preview hook' !== $post->post_title ) {
		return;
	}

	$first = get_posts( [
		'post_type' => 'post',
		'post_status' => 'publish',
		'posts_per_page' => 1,
		'fields' => 'ids',
		'orderby' => 'title',
		'order' => 'ASC',
		'ignore_sticky_posts' => true,
	] );

	\HM\QueryLoop\add_displayed_post_ids( $first );
} );
