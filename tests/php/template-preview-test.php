<?php
/**
 * Tests for working out what a template preview shows.
 *
 * WordPress is stubbed out: resolve_template() only needs to know which
 * taxonomies, terms, users, posts and templates exist.
 *
 * Usage: npm run test:php
 *
 * @package HM\QueryLoop
 */

namespace HM\QueryLoop\TemplatePreview {

	// Unqualified calls in the file under test find these before WordPress's.

	const TERMS = [
		[ 'term_id' => 1, 'slug' => 'news', 'name' => 'News', 'taxonomy' => 'category', 'count' => 2 ],
		[ 'term_id' => 2, 'slug' => 'sport', 'name' => 'Sport', 'taxonomy' => 'category', 'count' => 9 ],
		[ 'term_id' => 3, 'slug' => 'featured', 'name' => 'Featured', 'taxonomy' => 'post_tag', 'count' => 1 ],
		[ 'term_id' => 5, 'slug' => 'vinyl', 'name' => 'Vinyl', 'taxonomy' => 'music', 'count' => 1 ],
		[ 'term_id' => 4, 'slug' => 'jazz', 'name' => 'Jazz', 'taxonomy' => 'music-genre', 'count' => 1 ],
	];

	$options = [ 'show_on_front' => 'posts' ];

	function get_option( string $name ) {
		global $options;
		return $options[ $name ] ?? 0;
	}

	function get_page_uri( int $id ): string {
		return "page-$id";
	}

	function get_taxonomies(): array {
		return [ 'category', 'post_tag', 'music', 'music-genre', 'secret' ];
	}

	function is_taxonomy_viewable( string $taxonomy ): bool {
		return 'secret' !== $taxonomy;
	}

	function get_taxonomy( string $taxonomy ): object {
		$query_vars = [ 'category' => 'category_name', 'post_tag' => 'tag', 'music-genre' => false ];
		return (object) [
			'query_var' => $query_vars[ $taxonomy ] ?? $taxonomy,
			'labels'    => (object) [ 'singular_name' => $taxonomy ],
			'object_type' => 'music' === $taxonomy ? [ 'private-api' ] : [ 'post' ],
		];
	}

	function find_term( callable $matches ) {
		foreach ( TERMS as $term ) {
			if ( $matches( $term ) ) {
				return new \WP_Term( $term );
			}
		}
		return null;
	}

	function get_term( int $id, string $taxonomy ) {
		return find_term( fn ( $term ) => $term['term_id'] === $id && $term['taxonomy'] === $taxonomy );
	}

	function get_term_by( string $field, $value, string $taxonomy ) {
		$field = 'id' === $field ? 'term_id' : $field;
		return find_term( fn ( $term ) => (string) $term[ $field ] === (string) $value && $term['taxonomy'] === $taxonomy ) ?? false;
	}

	function get_terms( array $args ): array {
		$terms = array_filter( TERMS, fn ( $term ) => in_array( $term['taxonomy'], (array) $args['taxonomy'], true ) );
		usort( $terms, fn ( $a, $b ) => $b['count'] <=> $a['count'] );
		return array_map( fn ( $term ) => new \WP_Term( $term ), array_slice( $terms, 0, 1 ) );
	}

	function get_post_type_object( string $name ) {
		$types = [
			'post'    => [ 'has_archive' => false ],
			'product' => [ 'has_archive' => true ],
			'hidden'  => [ 'has_archive' => true ],
			'page'    => [ 'has_archive' => false ],
			'private-api' => [ 'has_archive' => true ],
		];
		return isset( $types[ $name ] )
			? (object) ( $types[ $name ] + [ 'show_in_rest' => 'private-api' !== $name, 'name' => $name, 'labels' => (object) [ 'name' => ucfirst( $name ), 'singular_name' => $name, 'archives' => "$name archive" ] ] )
			: null;
	}

	function is_post_type_viewable( object $type ): bool {
		return 'hidden' !== $type->name;
	}

	function get_post_types(): array {
		return [ 'post', 'page', 'attachment', 'product', 'hidden', 'private-api' ];
	}

	const USERS = [
		[ 'ID' => 5, 'user_nicename' => 'ann', 'display_name' => 'Ann' ],
		[ 'ID' => 6, 'user_nicename' => 'bo', 'display_name' => 'Bo' ],
	];

	function get_users( array $args ): array {
		$users = array_filter( USERS, fn ( $user ) => ! $args['include'] || in_array( $user['ID'], $args['include'], true ) );
		return array_map( fn ( $user ) => new \WP_User( $user ), array_values( $users ) );
	}

	function get_user_by( string $field, $value ) {
		$field = 'id' === $field ? 'ID' : 'user_nicename';
		foreach ( USERS as $user ) {
			if ( $user[ $field ] === $value ) {
				return new \WP_User( $user );
			}
		}
		return false;
	}

	// Latest first.
	const POSTS = [
		[ 'ID' => 27, 'post_name' => 'blog', 'post_type' => 'page', 'template' => '' ],
		[ 'ID' => 26, 'post_name' => 'about', 'post_type' => 'page', 'template' => '' ],
		[ 'ID' => 25, 'post_name' => 'wide-one', 'post_type' => 'post', 'template' => 'wide' ],
		[ 'ID' => 24, 'post_name' => 'plain', 'post_type' => 'post', 'template' => '' ],
		[ 'ID' => 23, 'post_name' => 'old', 'post_type' => 'post', 'template' => '' ],
	];

	function get_posts( array $args ): array {
		$posts = array_filter( POSTS, fn ( $post ) =>
			in_array( $post['post_type'], (array) $args['post_type'], true )
			&& ( empty( $args['include'] ) || in_array( $post['ID'], $args['include'], true ) )
			&& ! in_array( $post['ID'], $args['exclude'] ?? [], true )
			&& ( $args['name'] ?? $post['post_name'] ) === $post['post_name']
			&& ( $args['meta_value'] ?? $post['template'] ) === $post['template']
		);
		return array_map( fn ( $post ) => new \WP_Post( $post ), array_values( $posts ) );
	}

	function get_post( int $id ) {
		return get_posts( [ 'post_type' => [ 'post', 'page' ], 'include' => [ $id ?: -1 ] ] )[0] ?? null;
	}

	function get_page_template_slug( \WP_Post $post ): string {
		return $post->template;
	}

	function get_the_title( \WP_Post $post ): string {
		return $post->post_name;
	}

	$templates = [];

	function get_block_templates( array $query ): array {
		return array_map( fn ( $slug ) => (object) [ 'slug' => $slug ], array_intersect( $query['slug__in'], $GLOBALS['templates'] ) );
	}

	function wp_slash( string $value ): string {
		return addslashes( $value );
	}

	function wp_list_pluck( array $items, string $field ): array {
		return array_map( fn ( $item ) => $item->$field, array_values( $items ) );
	}

	function wp_cache_get_last_changed(): string {
		return '1';
	}

	function wp_cache_get() {
		return [ '2026-12', '2026-10' ];
	}

	function date_i18n( string $format, int $timestamp ): string {
		return gmdate( $format, $timestamp );
	}

	function __( string $text ): string {
		return $text;
	}
}

namespace {

	class WP_Term {
		public $term_id;
		public $slug;
		public $name;
		public $taxonomy;
		public $count;

		public function __construct( array $data ) {
			foreach ( $data as $key => $value ) {
				$this->$key = $value;
			}
		}
	}

	class WP_User {
		public $ID;
		public $user_nicename;
		public $display_name;

		public function __construct( array $data ) {
			foreach ( $data as $key => $value ) {
				$this->$key = $value;
			}
		}
	}

	class WP_Post {
		public $ID;
		public $post_name;
		public $post_type;
		public $template;

		public function __construct( array $data ) {
			foreach ( $data as $key => $value ) {
				$this->$key = $value;
			}
		}
	}

	class WP_Error {
		public $code;

		public function __construct( string $code ) {
			$this->code = $code;
		}
	}
}

namespace HM\QueryLoop\Tests\TemplatePreview {

	use HM\QueryLoop\TemplatePreview;

	require_once dirname( __DIR__, 2 ) . '/inc/template-preview.php';

	$failures = 0;
	$checks   = 0;

	/**
	 * Assert that two values match.
	 *
	 * @param string $label    What is being checked.
	 * @param mixed  $actual   The value produced.
	 * @param mixed  $expected The value wanted.
	 * @return void
	 */
	function check( string $label, $actual, $expected ): void {
		global $failures, $checks;

		$checks++;

		if ( $actual === $expected ) {
			printf( "ok   %s\n", $label );
			return;
		}

		$failures++;
		printf(
			"FAIL %s\n       expected: %s\n       actual:   %s\n",
			$label,
			var_export( $expected, true ),
			var_export( $actual, true )
		);
	}

	/**
	 * Get the query vars a template is previewed with.
	 *
	 * @param string         $slug   Template slug.
	 * @param int|array|null $chosen Chosen term, or anything else as `preview_as`.
	 * @return array|string|null Query vars, error code, or null.
	 */
	function query_vars( string $slug, $chosen = null ) {
		$resolved = TemplatePreview\resolve_template( $slug, is_int( $chosen ) ? [ 'type' => 'term', 'id' => $chosen ] : $chosen );
		return $resolved instanceof \WP_Error ? $resolved->code : ( $resolved['query_vars'] ?? null );
	}

	check( 'category: the term with the most posts', query_vars( 'category' ), [ 'category_name' => 'sport' ] );
	check( 'category: the chosen term', query_vars( 'category', 1 ), [ 'category_name' => 'news' ] );
	check( 'category: a term of another taxonomy is refused', query_vars( 'category', 3 ), 'rest_invalid_preview_as' );
	check( 'category-{slug}: its own term', query_vars( 'category-news' ), [ 'category_name' => 'news' ] );
	check( 'category-{slug}: ignores the chosen term', query_vars( 'category-news', 2 ), [ 'category_name' => 'news' ] );
	check( 'category-{id}: its own term', query_vars( 'category-1' ), [ 'category_name' => 'news' ] );
	check( 'category-{slug}: no such term', query_vars( 'category-gone' ), null );
	check( 'tag', query_vars( 'tag-featured' ), [ 'tag' => 'featured' ] );
	check( 'archive: categories', query_vars( 'archive' ), [ 'category_name' => 'sport' ] );

	check(
		'taxonomy: hyphenated name, not a term of "music"; no query var',
		query_vars( 'taxonomy-music-genre' ),
		[ 'taxonomy' => 'music-genre', 'term' => 'jazz' ]
	);
	check(
		'taxonomy-{taxonomy}-{slug}',
		query_vars( 'taxonomy-music-genre-jazz' ),
		[ 'taxonomy' => 'music-genre', 'term' => 'jazz' ]
	);
	check( 'taxonomy: a custom taxonomy, not categories', query_vars( 'taxonomy' ), [ 'taxonomy' => 'music-genre', 'term' => 'jazz' ] );
	check( 'taxonomy: chosen term', query_vars( 'taxonomy', 4 ), [ 'taxonomy' => 'music-genre', 'term' => 'jazz' ] );
	check( 'taxonomy: not viewable', query_vars( 'taxonomy-secret' ), null );

	check( 'search: everything by default', query_vars( 'search' ), [ 's' => '' ] );
	check( 'search: the chosen term, slashed', query_vars( 'search', [ 'type' => 'search', 'search' => "it's" ] ), [ 's' => "it\\'s" ] );
	check( 'search: not something else', query_vars( 'search', 1 ), 'rest_invalid_preview_as' );
	check( 'archive: not used for searches', query_vars( 'archive', [ 'type' => 'search', 'search' => 'a' ] ), 'rest_invalid_preview_as' );

	check( 'archive-{post_type}', query_vars( 'archive-product' ), [ 'post_type' => 'product' ] );
	check( 'archive-{post_type}: no archive', query_vars( 'archive-post' ), null );
	check( 'archive-{post_type}: not viewable', query_vars( 'archive-hidden' ), null );
	check( 'archive-{post_type}: no such type', query_vars( 'archive-gone' ), null );

	check( 'home', query_vars( 'home' ), [] );
	check( 'front page showing posts', query_vars( 'front-page' ), [] );
	$GLOBALS['options'] = [ 'show_on_front' => 'page', 'page_for_posts' => 7 ];
	check( 'home: the posts page', query_vars( 'home' ), [ 'pagename' => 'page-7' ] );
	check( 'front page showing a page that is gone', query_vars( 'front-page' ), null );
	$GLOBALS['options'] = [ 'show_on_front' => 'page' ];
	check( 'home: no posts page', query_vars( 'home' ), null );

	$GLOBALS['options'] = [ 'show_on_front' => 'page', 'page_on_front' => 26, 'page_for_posts' => 27 ];
	check( 'front page showing a page', query_vars( 'front-page' ), [ 'page_id' => 26 ] );
	check( 'page: not the posts page', query_vars( 'page', [ 'type' => 'post', 'id' => 27 ] ), 'rest_invalid_preview_as' );
	$GLOBALS['options'] = [ 'show_on_front' => 'posts' ];

	check( 'author: a default', query_vars( 'author' ), [ 'author_name' => 'ann' ] );
	check( 'author: the chosen one', query_vars( 'author', [ 'type' => 'author', 'id' => 6 ] ), [ 'author_name' => 'bo' ] );
	check( 'author: no such author', query_vars( 'author', [ 'type' => 'author', 'id' => 9 ] ), 'rest_invalid_preview_as' );
	check( 'author-{nicename}', query_vars( 'author-bo' ), [ 'author_name' => 'bo' ] );
	check( 'date: the latest month', query_vars( 'date' ), [ 'year' => 2026, 'monthnum' => 12 ] );
	check( 'date: the chosen month', query_vars( 'date', [ 'type' => 'date', 'date' => '2026-10' ] ), [ 'year' => 2026, 'monthnum' => 10 ] );
	check( 'date: a month without posts', query_vars( 'date', [ 'type' => 'date', 'date' => '2026-11' ] ), 'rest_invalid_preview_as' );

	check( 'single: the latest without a custom template', query_vars( 'single' ), [ 'p' => 24, 'post_type' => 'post' ] );
	check( 'single: the chosen one', query_vars( 'single', [ 'type' => 'post', 'id' => 23 ] ), [ 'p' => 23, 'post_type' => 'post' ] );
	check( 'single: not a page', query_vars( 'single', [ 'type' => 'post', 'id' => 26 ] ), 'rest_invalid_preview_as' );
	check( 'single: not a term', query_vars( 'single', 1 ), 'rest_invalid_preview_as' );
	check( 'single-{type}-{slug}', query_vars( 'single-post-old' ), [ 'p' => 23, 'post_type' => 'post' ] );
	check( 'page', query_vars( 'page' ), [ 'page_id' => 27 ] );
	check( 'page-{slug}', query_vars( 'page-about' ), [ 'page_id' => 26 ] );
	check( 'page-{id}', query_vars( 'page-26' ), [ 'page_id' => 26 ] );
	check( 'custom template: the latest post using it', query_vars( 'wide' ), [ 'p' => 25, 'post_type' => 'post' ] );

	/**
	 * Get the names of the kinds of thing a template can be previewed with.
	 *
	 * @param string   $slug      Template slug.
	 * @param string[] $templates Slugs of the other templates there are.
	 * @return string[]|null Names, or null if there is only one kind.
	 */
	function kinds( string $slug, array $templates = [] ) {
		$GLOBALS['templates'] = $templates;
		$context = TemplatePreview\resolve_template( $slug )['context'];
		$GLOBALS['templates'] = [];
		return isset( $context['kinds'] ) ? array_column( $context['kinds'], 'name' ) : null;
	}

	check( 'archive: every kind with something to show', kinds( 'archive' ), [ 'category', 'post_tag', 'music-genre', 'Author', 'Date', 'product archive' ] );
	check( 'archive-{type}: still previewed if the type is not in the REST API', query_vars( 'archive-private-api' ), [ 'post_type' => 'private-api' ] );
	check( 'index: the latest posts, then the same as archive', kinds( 'index' ), [ 'Latest posts', ...kinds( 'archive' ) ] );
	check( 'index: the latest posts by default', query_vars( 'index' ), [] );
	check( 'index: the chosen kind', query_vars( 'index', [ 'type' => 'author', 'id' => 6 ] ), [ 'author_name' => 'bo' ] );
	check( 'index: back to the latest posts', query_vars( 'index', [ 'type' => 'home' ] ), [] );
	$GLOBALS['options'] = [ 'show_on_front' => 'page' ];
	check( 'index: no posts page', kinds( 'index' ), kinds( 'archive' ) );
	$GLOBALS['options'] = [ 'show_on_front' => 'posts' ];
	check( 'archive: not kinds with their own template', kinds( 'archive', [ 'category', 'taxonomy', 'date' ] ), [ 'post_tag', 'Author', 'product archive' ] );
	check( 'singular: posts and pages', kinds( 'singular' ), [ 'post', 'page' ] );
	check( 'singular: not what single is used for', kinds( 'singular', [ 'single' ] ), null );
	check( 'singular: all, if everything has its own', kinds( 'singular', [ 'single', 'page' ] ), [ 'post', 'page' ] );
	check( 'category: one kind', kinds( 'category' ), null );
	check( 'archive: a chosen kind, without an ID', query_vars( 'archive', [ 'type' => 'term', 'taxonomy' => 'post_tag' ] ), [ 'tag' => 'featured' ] );
	check( 'archive: an ID, without its taxonomy', query_vars( 'archive', 3 ), [ 'tag' => 'featured' ] );
	check( 'archive: keys in any order', query_vars( 'archive', [ 'taxonomy' => 'category', 'id' => 1, 'type' => 'term' ] ), [ 'category_name' => 'news' ] );

	foreach ( [ '404', 'single-gone', 'single-post-gone', 'page-gone', 'author-gone', 'single-hidden', 'my-template', '' ] as $slug ) {
		check( "not previewed: '$slug'", query_vars( $slug ), null );
	}

	check(
		'context: what is shown, and whether it can be changed',
		TemplatePreview\resolve_template( 'category', [ 'type' => 'term', 'id' => 1 ] )['context'],
		[ 'type' => 'term', 'name' => 'News', 'taxonomy' => 'category', 'id' => 1, 'can_choose' => true ]
	);
	check( 'context: a specific template cannot be changed', TemplatePreview\resolve_template( 'category-news' )['context']['can_choose'], false );

	printf( "\n%d checks, %d failures\n", $checks, $failures );

	exit( $failures > 0 ? 1 : 0 );
}
