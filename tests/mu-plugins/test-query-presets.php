<?php
/**
 * Test Query Presets for E2E testing.
 *
 * Registers sample query presets for testing the Query Presets feature.
 *
 * @package HM\QueryLoop\Tests
 */

namespace HM\QueryLoop\Tests;

/**
 * Register test query presets.
 */
add_action( 'init', function() {
	// Only register if the function exists (plugin is active).
	if ( ! function_exists( '\HM\QueryLoop\QueryPresets\register_query_preset' ) ) {
		return;
	}

	// Register a preset that orders posts alphabetically by title.
	\HM\QueryLoop\QueryPresets\register_query_preset(
		'alphabetical_title',
		'Alphabetical by Title',
		function( $query_vars, $context ) {
			$query_vars['orderby'] = 'title';
			$query_vars['order'] = 'ASC';
			return $query_vars;
		}
	);

	// Register a preset that orders posts by title descending.
	\HM\QueryLoop\QueryPresets\register_query_preset(
		'alphabetical_title_desc',
		'Alphabetical by Title (Z-A)',
		function( $query_vars, $context ) {
			$query_vars['orderby'] = 'title';
			$query_vars['order'] = 'DESC';
			return $query_vars;
		}
	);

	// Presets for loops that inherit the main query. One sorts it, and one adds
	// a filter to it by a different taxonomy.
	\HM\QueryLoop\QueryPresets\register_query_preset(
		'inherit_title_desc',
		'Inherited: Z-A',
		function( $query_vars, $context ) {
			$query_vars['orderby'] = 'title';
			$query_vars['order'] = 'DESC';
			return $query_vars;
		},
		[ 'supports_inherit' => true ]
	);
	\HM\QueryLoop\QueryPresets\register_query_preset(
		'inherit_breaking',
		'Inherited: Breaking',
		function( $query_vars, $context ) {
			$query_vars['tax_query'][] = [
				'taxonomy' => 'category',
				'field'    => 'slug',
				'terms'    => [ 'preset-breaking' ],
			];
			return $query_vars;
		},
		[ 'supports_inherit' => true ]
	);

	// Picks specific posts, rather than filtering or sorting the query.
	\HM\QueryLoop\QueryPresets\register_query_preset(
		'inherit_picked',
		'Inherited: Picked',
		function( $query_vars, $context ) {
			$query_vars['post__in'] = get_posts( [
				'category_name' => 'preset-breaking',
				'fields'        => 'ids',
			] );
			return $query_vars;
		},
		[ 'supports_inherit' => true ]
	);
}, 20 ); // Priority 20 to run after the plugin initializes.
