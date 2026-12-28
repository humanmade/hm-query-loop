<?php
/**
 * Tests for working out what a template preview shows.
 *
 * WordPress is stubbed out: resolve_template() only needs to know which
 * taxonomies, terms and post types exist.
 *
 * Usage: npm run test:php
 *
 * @package HM\QueryLoop
 */

namespace HM\QueryLoop\EditorPreview {

	// Unqualified calls in the file under test find these before WordPress's.

	const TERMS = [
		[ 'term_id' => 1, 'slug' => 'news', 'name' => 'News', 'taxonomy' => 'category', 'count' => 2 ],
		[ 'term_id' => 2, 'slug' => 'sport', 'name' => 'Sport', 'taxonomy' => 'category', 'count' => 9 ],
		[ 'term_id' => 3, 'slug' => 'featured', 'name' => 'Featured', 'taxonomy' => 'post_tag', 'count' => 1 ],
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
		return (object) [ 'query_var' => $query_vars[ $taxonomy ] ?? $taxonomy ];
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
		];
		return isset( $types[ $name ] )
			? (object) ( $types[ $name ] + [ 'name' => $name, 'labels' => (object) [ 'name' => ucfirst( $name ) ] ] )
			: null;
	}

	function is_post_type_viewable( object $type ): bool {
		return 'hidden' !== $type->name;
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

	class WP_Error {
		public $code;

		public function __construct( string $code ) {
			$this->code = $code;
		}
	}
}

namespace HM\QueryLoop\Tests\EditorPreviewTemplate {

	use function HM\QueryLoop\EditorPreview\resolve_template;

	require_once dirname( __DIR__, 2 ) . '/inc/editor-preview.php';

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
	 * @param string $slug    Template slug.
	 * @param int    $term_id Chosen term.
	 * @return array|string|null Query vars, error code, or null.
	 */
	function query_vars( string $slug, int $term_id = 0 ) {
		$resolved = resolve_template( $slug, $term_id ? [ 'type' => 'term', 'id' => $term_id ] : null );
		return $resolved instanceof \WP_Error ? $resolved->code : ( $resolved['query_vars'] ?? null );
	}

	check( 'category: the term with the most posts', query_vars( 'category' ), [ 'category_name' => 'sport' ] );
	check( 'category: the chosen term', query_vars( 'category', 1 ), [ 'category_name' => 'news' ] );
	check( 'category: a term of another taxonomy is refused', query_vars( 'category', 3 ), 'rest_term_invalid' );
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

	check( 'archive-{post_type}', query_vars( 'archive-product' ), [ 'post_type' => 'product' ] );
	check( 'archive-{post_type}: no archive', query_vars( 'archive-post' ), null );
	check( 'archive-{post_type}: not viewable', query_vars( 'archive-hidden' ), null );
	check( 'archive-{post_type}: no such type', query_vars( 'archive-gone' ), null );

	check( 'home', query_vars( 'home' ), [] );
	check( 'front page showing posts', query_vars( 'front-page' ), [] );
	$GLOBALS['options'] = [ 'show_on_front' => 'page', 'page_for_posts' => 7 ];
	check( 'home: the posts page', query_vars( 'home' ), [ 'pagename' => 'page-7' ] );
	check( 'front page showing a page', query_vars( 'front-page' ), null );
	$GLOBALS['options'] = [ 'show_on_front' => 'page' ];
	check( 'home: no posts page', query_vars( 'home' ), null );

	foreach ( [ 'search', 'date', 'author', 'single', 'page', 'my-template', '' ] as $slug ) {
		check( "not previewed: '$slug'", query_vars( $slug ), null );
	}

	check(
		'context: what is shown, and whether it can be changed',
		resolve_template( 'category', [ 'type' => 'term', 'id' => 1 ] )['context'],
		[ 'type' => 'term', 'name' => 'News', 'taxonomy' => 'category', 'id' => 1, 'can_choose' => true ]
	);
	check( 'context: a specific template cannot be changed', resolve_template( 'category-news' )['context']['can_choose'], false );

	printf( "\n%d checks, %d failures\n", $checks, $failures );

	exit( $failures > 0 ? 1 : 0 );
}
