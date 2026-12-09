<?php
/**
 * Tests for the editor preview's block and result handling.
 *
 * The endpoint itself renders blocks, which needs WordPress; the helpers that
 * prepare a loop for rendering and read back the posts it showed do not.
 *
 * Usage: npm run test:php
 *
 * @package HM\QueryLoop
 */

namespace HM\QueryLoop\Tests\EditorPreview {

	use function HM\QueryLoop\EditorPreview\get_posts_used_since;
	use function HM\QueryLoop\EditorPreview\strip_post_template_content;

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
	 * Build a parsed block.
	 *
	 * @param string $name         Block name.
	 * @param array  $inner_blocks Inner blocks.
	 * @return array Parsed block.
	 */
	function block( string $name, array $inner_blocks = [] ): array {
		return [
			'blockName'    => $name,
			'attrs'        => [],
			'innerBlocks'  => $inner_blocks,
			'innerHTML'    => '<div></div>',
			'innerContent' => array_merge( [ '<div>' ], array_fill( 0, count( $inner_blocks ), null ), [ '</div>' ] ),
		];
	}

	// Post Templates lose their content, wherever they are in the loop.
	$loop = strip_post_template_content(
		block(
			'core/query',
			[
				block( 'core/post-template', [ block( 'core/post-title' ) ] ),
				block( 'core/group', [ block( 'core/post-template', [ block( 'core/post-excerpt' ) ] ) ] ),
				block( 'core/query-pagination' ),
			]
		)
	);

	check( 'post template: inner blocks removed', $loop['innerBlocks'][0]['innerBlocks'], [] );
	check( 'post template: inner content removed', $loop['innerBlocks'][0]['innerContent'], [] );
	check( 'nested post template: inner blocks removed', $loop['innerBlocks'][1]['innerBlocks'][0]['innerBlocks'], [] );
	check( 'other blocks: kept', $loop['innerBlocks'][2]['blockName'], 'core/query-pagination' );
	check( 'loop markup: kept, so inner blocks still render', $loop['innerContent'], [ '<div>', null, null, null, '</div>' ] );

	// Posts used since the snapshot, in the order the loops showed them.
	check(
		'new loop: all of its posts',
		get_posts_used_since( [ 1 => [ 10, 11 ] ], [ 1 => [ 10, 11 ], 2 => [ 12, 13 ] ] ),
		[ 12, 13 ]
	);
	check(
		'order kept',
		get_posts_used_since( [], [ 4 => [ 30, 20, 25 ] ] ),
		[ 30, 20, 25 ]
	);
	check(
		'nested loop: its posts follow the outer loop\'s',
		get_posts_used_since( [], [ 4 => [ 30, 20 ], 5 => [ 40 ] ] ),
		[ 30, 20, 40 ]
	);
	check(
		'post shown by both: listed once',
		get_posts_used_since( [], [ 4 => [ 30, 20 ], 5 => [ 20, 40 ] ] ),
		[ 30, 20, 40 ]
	);
	check(
		'string IDs: cast to integers',
		get_posts_used_since( [], [ 'a' => [ '7', '8' ] ] ),
		[ 7, 8 ]
	);
	check( 'nothing new: empty', get_posts_used_since( [ 1 => [ 10 ] ], [ 1 => [ 10 ] ] ), [] );

	printf( "\n%d checks, %d failures\n", $checks, $failures );

	exit( $failures > 0 ? 1 : 0 );
}
